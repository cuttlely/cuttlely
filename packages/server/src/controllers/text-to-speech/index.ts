import { NextFunction, Request, Response } from 'express'
import { convertTextToSpeechStream } from '@cuttlely/components'
import { StatusCodes } from 'http-status-codes'
import { AppError } from '../../errors/appError'
import chatflowsService from '../../services/chatflows'
import credentialsService from '../../services/credentials'
import textToSpeechService from '../../services/text-to-speech'
import { databaseEntities } from '../../utils'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { isChatflowLockedFor, isChatflowPasswordProtected, sendPasswordRequired } from '../../utils/chatflowPassword'
import { probeFlowKeyAdmission } from '../../utils/validateKey'

const ttsAbortFlowIds = new Map<string, string>()

const generateTextToSpeech = async (req: Request, res: Response) => {
    try {
        const {
            chatId,
            chatflowId,
            chatMessageId,
            text,
            provider: bodyProvider,
            credentialId: bodyCredentialId,
            voice: bodyVoice,
            model: bodyModel
        } = req.body

        if (!text) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.generateTextToSpeech - text not provided!`)
        }

        let provider: string, credentialId: string, voice: string, model: string

        if (chatflowId) {
            let workspaceId = req.user?.activeWorkspaceId
            const isWorkspaceSession = Boolean(workspaceId && !req.user?.apiKeyId)
            let chatflow: Awaited<ReturnType<typeof chatflowsService.getChatflowById>>

            if (isWorkspaceSession) {
                chatflow = await chatflowsService.getChatflowById(chatflowId, workspaceId)
                if (isChatflowPasswordProtected(chatflow)) {
                    if (res.locals) res.locals.chatflowPasswordProtected = true
                }
            } else {
                // Public or API-key caller: verify key admission per target flow instead of trusting workspaceId alone.
                chatflow = await chatflowsService.getChatflowById(chatflowId)
                const keyAdmitted = await probeFlowKeyAdmission(req, chatflow)
                if (!chatflow.isPublic && !keyAdmitted) {
                    throw new AppError(
                        StatusCodes.UNAUTHORIZED,
                        `Error: textToSpeechController.generateTextToSpeech - unauthorized access to non-public chatflow!`
                    )
                }
                if (isChatflowPasswordProtected(chatflow)) {
                    if (isChatflowLockedFor(req, chatflow, { allowSession: false, verifiedKey: keyAdmitted })) {
                        sendPasswordRequired(res, chatflow)
                        return
                    }
                    if (res.locals) res.locals.chatflowPasswordProtected = true
                }
                workspaceId = chatflow.workspaceId
            }

            if (!workspaceId) {
                throw new AppError(StatusCodes.NOT_FOUND, `Error: textToSpeechController.generateTextToSpeech - workspace not found!`)
            }
            // Get TTS config from chatflow
            const ttsConfig = JSON.parse(chatflow.textToSpeech)

            // Find the provider with status: true
            const activeProviderKey = Object.keys(ttsConfig).find((key) => ttsConfig[key].status === true)
            if (!activeProviderKey) {
                throw new AppError(
                    StatusCodes.BAD_REQUEST,
                    `Error: textToSpeechController.generateTextToSpeech - no active TTS provider configured in chatflow!`
                )
            }

            const providerConfig = ttsConfig[activeProviderKey]
            provider = activeProviderKey
            credentialId = providerConfig.credentialId
            voice = providerConfig.voice
            model = providerConfig.model
        } else {
            // Whitelisted route: body credential must belong to the caller's workspace.
            provider = bodyProvider
            credentialId = bodyCredentialId
            voice = bodyVoice
            model = bodyModel

            const workspaceId = req.user?.activeWorkspaceId
            if (!workspaceId) {
                throw new AppError(
                    StatusCodes.UNAUTHORIZED,
                    `Error: textToSpeechController.generateTextToSpeech - unauthorized access, active workspace is required!`
                )
            }
            // Empty id is rejected below. Do not look one up.
            if (credentialId) {
                await credentialsService.assertCredentialInWorkspace(credentialId, workspaceId)
            }
        }

        if (!provider) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.generateTextToSpeech - provider not provided!`)
        }

        if (!credentialId) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.generateTextToSpeech - credentialId not provided!`)
        }

        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', res.locals?.chatflowPasswordProtected ? 'private, no-store' : 'no-cache')
        res.setHeader('Connection', 'keep-alive')

        const appServer = getRunningExpressApp()
        const options = {
            orgId: '',
            chatflowid: chatflowId || '',
            chatId: chatId || '',
            appDataSource: appServer.AppDataSource,
            databaseEntities: databaseEntities
        }

        const textToSpeechConfig = {
            name: provider,
            credentialId: credentialId,
            voice: voice,
            model: model
        }

        // Create and store AbortController
        const abortController = new AbortController()
        const ttsAbortId = `tts_${chatId}_${chatMessageId}`
        appServer.abortControllerPool.add(ttsAbortId, abortController)
        ttsAbortFlowIds.set(ttsAbortId, chatflowId || '')

        try {
            await convertTextToSpeechStream(
                text,
                textToSpeechConfig,
                options,
                abortController,
                (format: string) => {
                    const startResponse = {
                        event: 'tts_start',
                        data: { chatMessageId, format }
                    }
                    res.write('event: tts_start\n')
                    res.write(`data: ${JSON.stringify(startResponse)}\n\n`)
                },
                (chunk: Buffer) => {
                    const audioBase64 = chunk.toString('base64')
                    const clientResponse = {
                        event: 'tts_data',
                        data: { chatMessageId, audioChunk: audioBase64 }
                    }
                    res.write('event: tts_data\n')
                    res.write(`data: ${JSON.stringify(clientResponse)}\n\n`)
                },
                async () => {
                    const endResponse = {
                        event: 'tts_end',
                        data: { chatMessageId }
                    }
                    res.write('event: tts_end\n')
                    res.write(`data: ${JSON.stringify(endResponse)}\n\n`)
                    res.end()
                    // Clean up from pool on successful completion
                    appServer.abortControllerPool.remove(ttsAbortId)
                    ttsAbortFlowIds.delete(ttsAbortId)
                }
            )
        } catch (error) {
            // Clean up from pool on error
            appServer.abortControllerPool.remove(ttsAbortId)
            ttsAbortFlowIds.delete(ttsAbortId)
            throw error
        }
    } catch (error) {
        // Auth and validation errors happen before the stream starts. Return their status as JSON.
        if (!res.headersSent && error instanceof AppError) {
            res.status(error.statusCode).json({
                statusCode: error.statusCode,
                success: false,
                message: error.message
            })
            return
        }

        if (!res.headersSent) {
            res.setHeader('Content-Type', 'text/event-stream')
            res.setHeader('Cache-Control', res.locals?.chatflowPasswordProtected ? 'private, no-store' : 'no-cache')
            res.setHeader('Connection', 'keep-alive')
        }

        const errorResponse = {
            event: 'tts_error',
            data: { error: error instanceof Error ? error.message : 'TTS generation failed' }
        }
        res.write('event: tts_error\n')
        res.write(`data: ${JSON.stringify(errorResponse)}\n\n`)
        res.end()
    }
}

const abortTextToSpeech = async (req: Request, res: Response) => {
    try {
        const { chatId, chatMessageId, chatflowId } = req.body

        if (!chatId) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.abortTextToSpeech - chatId not provided!`)
        }

        if (!chatMessageId) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.abortTextToSpeech - chatMessageId not provided!`)
        }

        if (!chatflowId) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.abortTextToSpeech - chatflowId not provided!`)
        }

        const appServer = getRunningExpressApp()

        // Abort the TTS generation using existing pool
        const ttsAbortId = `tts_${chatId}_${chatMessageId}`
        const recordedFlowId = ttsAbortFlowIds.get(ttsAbortId)
        if (recordedFlowId) {
            if (recordedFlowId !== chatflowId) {
                res.status(500).json({ error: 'Chatflow mismatch for TTS stream' })
                return
            }
            const recordedFlow = await chatflowsService.getChatflowById(recordedFlowId)
            if (recordedFlow && isChatflowPasswordProtected(recordedFlow)) {
                const isWorkspaceSession = Boolean(req.user?.activeWorkspaceId && !req.user?.apiKeyId)
                const keyAdmitted = isWorkspaceSession ? false : await probeFlowKeyAdmission(req, recordedFlow)
                if (isChatflowLockedFor(req, recordedFlow, { allowSession: isWorkspaceSession, verifiedKey: keyAdmitted })) {
                    sendPasswordRequired(res, recordedFlow)
                    return
                }
                res.setHeader('Cache-Control', 'private, no-store')
            }
        }
        appServer.abortControllerPool.abort(ttsAbortId)
        ttsAbortFlowIds.delete(ttsAbortId)

        // Send abort event to client
        appServer.sseStreamer.streamTTSAbortEvent(chatId, chatMessageId)

        res.json({ message: 'TTS stream aborted successfully', chatId, chatMessageId })
    } catch (error) {
        res.status(500).json({
            error: error instanceof Error ? error.message : 'Failed to abort TTS stream'
        })
    }
}

const getVoices = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { provider, credentialId } = req.query

        if (!provider) {
            throw new AppError(StatusCodes.BAD_REQUEST, `Error: textToSpeechController.getVoices - provider not provided!`)
        }

        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: textToSpeechController.getVoices - workspace ${workspaceId} not found!`)
        }

        const voices = await textToSpeechService.getVoices(provider as any, credentialId as string, workspaceId)

        return res.json(voices)
    } catch (error) {
        next(error)
    }
}

export default {
    generateTextToSpeech,
    abortTextToSpeech,
    getVoices
}

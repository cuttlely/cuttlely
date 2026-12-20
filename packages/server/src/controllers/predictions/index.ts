import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import { accessContext } from '../../services/accessKeys/authorization'
import { Request, Response, NextFunction } from 'express'
import { RateLimiterManager } from '../../utils/rateLimit'
import chatflowsService from '../../services/chatflows'
import logger from '../../utils/logger'
import predictionsServices from '../../services/predictions'
import { AppError } from '../../errors/appError'
import { StatusCodes } from 'http-status-codes'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { getErrorMessage } from '../../errors/utils'
import { errorEventDetails } from '../../utils/predictionErrors'
import { bindRequestSession } from '../../utils/sessionOwnership'
import { MODE, type IHarnessCaller } from '../../Interface'
import { checkChatflowOrigin } from '../../utils/domainValidation'
import { onAbort, watchClientDisconnect } from '../../utils/clientAbort'
import { isStreamingRequest } from '../../utils/streaming'
import { validateFlowAPIKey } from '../../utils/validateKey'
import { flowHarnessCaller } from '../../utils/flowHarnessCaller'
import { runHarnessCanvasChat } from './runHarnessCanvasChat'
import { assertFlowRuntimeAvailable } from '../../utils/runtimeAvailability'

// Only a currently scoped public bearer can wait. Recheck the same public operation using a
// fresh Request identity so the authorization service reloads the key, without charging twice.
function signedCanvasAccessCheck(req: Request, chatflow: { id: string; workspaceId: string; name: string }, caller: IHarnessCaller) {
    const principal = accessContext(req)
    if (
        caller.via !== 'api_key' ||
        !principal ||
        principal.key.id !== caller.apiKeyId ||
        principal.harnessIds?.[chatflow.name] !== chatflow.id
    )
        return
    return async () => {
        const current = await chatflowsService.getChatflowById(chatflow.id, chatflow.workspaceId)
        const fresh: Request = Object.create(req)
        if (
            !current ||
            current.workspaceId !== chatflow.workspaceId ||
            current.name !== chatflow.name ||
            current.type !== 'HARNESS' ||
            !(await validateFlowAPIKey(fresh, current, false)) ||
            accessContext(fresh)?.key.id !== caller.apiKeyId ||
            accessContext(fresh)?.harnessIds?.[chatflow.name] !== chatflow.id
        )
            throw new AppError(StatusCodes.FORBIDDEN, 'The access key can no longer run this team.')
    }
}

// Send input message and get prediction result (External)
const createPrediction = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: predictionsController.createPrediction - id not provided!`)
        }
        if (!req.body) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: predictionsController.createPrediction - body not provided!`)
        }
        const workspaceId = req.user?.activeWorkspaceId

        const chatflow = await chatflowsService.getChatflowById(req.params.id, workspaceId)
        if (!chatflow) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${req.params.id} not found`)
        }
        assertPublishedFlow(chatflow)
        logger.info(`[server]: Request originated from ${req.headers.origin || 'UNKNOWN ORIGIN'}`)
        // authorizePrediction already applied this rule before multer; kept here so the controller stays safe on its own.
        const { allowed: isDomainAllowed, error: unauthorizedOriginError } = checkChatflowOrigin(chatflow.chatbotConfig, req.headers.origin)
        if (isDomainAllowed) {
            // flushHeaders() commits HTTP 200. A missing or wrong flow key has to fail here, before any SSE
            // header, because the same check inside utilBuildChatflow cannot change the status once the stream has started.
            if (!(await validateFlowAPIKey(req, chatflow))) {
                throw new AppError(StatusCodes.UNAUTHORIZED, 'Unauthorized')
            }
            await assertFlowRuntimeAvailable(chatflow, req.body?.overrideConfig, undefined, req.body?.question)
            // A harness canvas has no node.init. The in-app chat already hands it to the harness runtime.
            // Rate limit, origin and flow authorization above stay as they are.
            if (chatflow.type === 'HARNESS') {
                const { sessionToken } = bindRequestSession(req, { chatflow, isInternal: false })
                const principal = accessContext(req)
                const caller = await flowHarnessCaller(principal?.key.id || chatflow.apikeyid, chatflow.workspaceId, principal?.harnessIds)
                await runHarnessCanvasChat(req, res, chatflow, caller, {
                    canvas: 'live',
                    sessionToken,
                    recheckCanvasAccess: signedCanvasAccessCheck(req, chatflow, caller)
                })
                return
            }
            const streamable = await chatflowsService.checkIfChatflowIsValidForStreaming(req.params.id)
            if (streamable?.isStreaming && isStreamingRequest(req)) {
                const sseStreamer = getRunningExpressApp().sseStreamer

                // Register the SSE client on the bound id. A client-supplied session id is not used as the channel.
                const chatId = bindRequestSession(req, { chatflow, isInternal: false }).chatId
                const isQueueMode = process.env.MODE === MODE.QUEUE
                // A client that disconnects mid-stream aborts the run (utilBuildChatflow links this signal to the run's
                // controller) and stops the SSE writer, so nothing more is generated or written for it.
                const clientAbortSignal = watchClientDisconnect(res)
                const stopWatchingClient = onAbort(clientAbortSignal, () => sseStreamer.removeClient(chatId))
                try {
                    sseStreamer.addExternalClient(chatId, res)
                    res.setHeader('Content-Type', 'text/event-stream')
                    res.setHeader('Cache-Control', res.locals?.chatflowPasswordProtected ? 'private, no-store' : 'no-cache')
                    res.setHeader('Connection', 'keep-alive')
                    res.setHeader('X-Accel-Buffering', 'no') //nginx config: https://serverfault.com/a/801629
                    res.flushHeaders()

                    if (isQueueMode) {
                        await getRunningExpressApp().redisSubscriber.subscribe(chatId)
                    }

                    const apiResponse = await predictionsServices.buildChatflow(req)
                    sseStreamer.streamMetadataEvent(apiResponse.chatId, apiResponse, { sessionToken: true })
                } catch (error) {
                    if (chatId) {
                        sseStreamer.streamErrorEvent(chatId, getErrorMessage(error), errorEventDetails(error))
                    }
                    next(error)
                } finally {
                    stopWatchingClient()
                    if (isQueueMode && chatId) {
                        await getRunningExpressApp().redisSubscriber.unsubscribe(chatId)
                    }
                    sseStreamer.removeClient(chatId)
                }
            } else {
                const apiResponse = await predictionsServices.buildChatflow(req)
                return res.json(apiResponse)
            }
        } else {
            if (isStreamingRequest(req)) {
                return res.status(StatusCodes.FORBIDDEN).type('text/plain').send(unauthorizedOriginError)
            }
            throw new AppError(StatusCodes.FORBIDDEN, unauthorizedOriginError)
        }
    } catch (error) {
        next(error)
    }
}

const getRateLimiterMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return RateLimiterManager.getInstance().getRateLimiter()(req, res, next)
    } catch (error) {
        next(error)
    }
}

export default {
    createPrediction,
    getRateLimiterMiddleware
}

import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import { ApiKey } from '../../database/entities/ApiKey'
import { principalActive } from '../../services/accessKeys/credentials'
import { NextFunction, Request, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { QueryRunner } from 'typeorm'
import { ChatFlow, EnumChatflowType } from '../../database/entities/ChatFlow'
import { WorkspaceUserErrorMessage, WorkspaceUserService } from '../../identity/workspaceScope'
import { AppError } from '../../errors/appError'
import { hasAnyPermission } from '../../identity/rbac'
import { ChatflowType } from '../../Interface'
import { ScheduleBeat } from '../../schedule/ScheduleBeat'
import apiKeyService from '../../services/apikey'
import { actorFromUser } from '../../services/flow-versions/author'
import chatflowsService from '../../services/chatflows'
import { harnessAllowlist, harnessCallerFor } from '../../services/harnesses/apiAccess'
import scheduleService from '../../services/schedule'
import { bearerApiKey } from '../../utils/apiKey'
import { GeneralErrorMessage } from '../../utils/constants'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { getPageAndLimitParams } from '../../utils/pagination'
import { checkUsageLimit } from '../../utils/quotaUsage'
import { RateLimiterManager } from '../../utils/rateLimit'
import { publicChatflowSummary } from '../../utils/sanitizeFlowData'
import { stripProtectedFields } from '../../utils/stripProtectedFields'
import { isValidUUID } from '@cuttlely/components'
import {
    isChatflowLockedFor,
    isChatflowPasswordProtected,
    issueFreshGrantIfProtected,
    sanitizeChatflowResponse,
    sendPasswordRequired
} from '../../utils/chatflowPassword'
import { probeFlowKeyAdmission } from '../../utils/validateKey'

const checkIfChatflowIsValidForStreaming = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(
                StatusCodes.PRECONDITION_FAILED,
                `Error: chatflowsController.checkIfChatflowIsValidForStreaming - id not provided!`
            )
        }
        const apiResponse = await chatflowsService.checkIfChatflowIsValidForStreaming(req.params.id)
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const checkIfChatflowIsValidForUploads = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(
                StatusCodes.PRECONDITION_FAILED,
                `Error: chatflowsController.checkIfChatflowIsValidForUploads - id not provided!`
            )
        }
        let protectedFlow = false
        if (isValidUUID(req.params.id)) {
            try {
                const chatflow = await chatflowsService.getChatflowById(req.params.id)
                if (chatflow && !chatflow.cliUnpublished && isChatflowPasswordProtected(chatflow)) {
                    await probeFlowKeyAdmission(req, chatflow)
                    if (isChatflowLockedFor(req, chatflow, { allowSession: true })) {
                        return sendPasswordRequired(res, chatflow)
                    }
                    protectedFlow = true
                }
            } catch {
                // Missing flow keeps the service's existing error response.
            }
        }
        const apiResponse = await chatflowsService.checkIfChatflowIsValidForUploads(req.params.id)
        if (protectedFlow) res.setHeader('Cache-Control', 'private, no-store')
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const deleteChatflow = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.deleteChatflow - id not provided!`)
        }
        const orgId = req.user?.activeOrganizationId
        if (!orgId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.deleteChatflow - organization ${orgId} not found!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.deleteChatflow - workspace ${workspaceId} not found!`)
        }
        const userPermittedTypes: EnumChatflowType[] = []
        const permissions = req.user!.permissions
        if (req.user?.isOrganizationAdmin) {
            userPermittedTypes.push(EnumChatflowType.CHATFLOW)
            userPermittedTypes.push(EnumChatflowType.AGENTFLOW)
            userPermittedTypes.push(EnumChatflowType.MULTIAGENT)
            userPermittedTypes.push(EnumChatflowType.ASSISTANT)
            userPermittedTypes.push(EnumChatflowType.HARNESS)
            userPermittedTypes.push(EnumChatflowType.ETL)
        } else {
            if (permissions.includes(`chatflows:delete`))
                userPermittedTypes.push(EnumChatflowType.CHATFLOW, EnumChatflowType.HARNESS, EnumChatflowType.ETL)
            if (permissions.includes(`agentflows:delete`)) userPermittedTypes.push(EnumChatflowType.AGENTFLOW)
            if (permissions.includes(`agentflows:delete`)) userPermittedTypes.push(EnumChatflowType.MULTIAGENT)
            if (permissions.includes(`assistants:delete`)) userPermittedTypes.push(EnumChatflowType.ASSISTANT)
            if (userPermittedTypes.length === 0)
                throw new AppError(StatusCodes.FORBIDDEN, `You do not have permission to delete any chatflow types`)
        }
        const apiResponse = await chatflowsService.deleteChatflow(
            req.params.id,
            orgId,
            workspaceId,
            userPermittedTypes,
            actorFromUser(req.user)
        )
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const getAllChatflows = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { page, limit } = getPageAndLimitParams(req)

        const apiResponse = await chatflowsService.getAllChatflows(
            req.query?.type as ChatflowType,
            req.user?.activeWorkspaceId,
            page,
            limit,
            Array.isArray(res.locals.harnessCanvasScope) ? res.locals.harnessCanvasScope : undefined
        )
        return res.json(sanitizeChatflowResponse(apiResponse))
    } catch (error) {
        next(error)
    }
}

/** A lookup failure must not echo the bearer token into the error body. */
const withoutSuppliedKey = (error: unknown, suppliedKey: string | undefined): unknown => {
    if (!suppliedKey || !(error instanceof Error) || !error.message.includes(suppliedKey)) return error
    const message = error.message.split(suppliedKey).join('[redacted]')
    if (error instanceof AppError) return new AppError(error.statusCode, message)
    return new Error(message)
}

// Get specific chatflow via api key
const getChatflowByApiKey = async (req: Request, res: Response, next: NextFunction) => {
    const suppliedKey = bearerApiKey(req.headers?.authorization)
    try {
        if (!suppliedKey) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.getChatflowByApiKey - apikey not provided!`)
        }
        const apikey = await apiKeyService.getApiKey(suppliedKey)
        if (!apikey) {
            return res.status(401).send('Unauthorized')
        }
        const rows = await chatflowsService.getChatflowByApiKey(apikey.id, apikey.workspaceId)
        // A HARNESS canvas bound to this key is listed only when its name is on the key's own harness list.
        const allowed = harnessAllowlist(apikey.harnesses)
        const listed = rows.filter((row) => row.type !== 'HARNESS' || allowed.includes(row.name))
        // Every bound flow hidden reads like none bound, so the answer does not confirm a hidden harness canvas.
        if (rows.length && !listed.length) throw new AppError(StatusCodes.NOT_FOUND, `Chatflow not found in the database!`)
        return res.json(listed)
    } catch (error) {
        next(withoutSuppliedKey(error, suppliedKey))
    }
}

const getChatflowById = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.getChatflowById - id not provided!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.getChatflowById - workspace ${workspaceId} not found!`)
        }
        const apiResponse = await chatflowsService.getChatflowById(req.params.id, workspaceId)
        return res.json(sanitizeChatflowResponse(apiResponse))
    } catch (error) {
        next(error)
    }
}

async function legacyBindingTarget(req: Request, keyId: unknown, previousId?: string): Promise<string | undefined> {
    if (typeof keyId !== 'string' || !keyId || keyId === previousId) return undefined
    if (!req.user?.id) throw new AppError(403, 'Sign in to change a legacy flow binding.')
    const key = await getRunningExpressApp()
        .AppDataSource.getRepository(ApiKey)
        .findOneBy({ id: keyId, workspaceId: req.user.activeWorkspaceId })
    if (!key || !principalActive(key) || !key.accessPolicy?.legacy || (key.legacyRevokedAt && key.legacyRevokedAt.getTime() <= Date.now()))
        throw new AppError(403, 'Choose an active legacy key in this workspace, or enable scoped access-key enforcement.')
    return key.id
}

const saveChatflow = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.body) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.saveChatflow - body not provided!`)
        }
        const orgId = req.user?.activeOrganizationId
        if (!orgId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.saveChatflow - organization ${orgId} not found!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.saveChatflow - workspace ${workspaceId} not found!`)
        }
        const subscriptionId = req.user?.activeOrganizationSubscriptionId || ''
        const body = { ...req.body }
        const duplicateSourceId = body.duplicateSourceId
        delete body.duplicateSourceId
        if (duplicateSourceId !== undefined) {
            if (typeof duplicateSourceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(duplicateSourceId))
                throw new AppError(400, 'Choose a saved flow to duplicate.')
            const source = await chatflowsService.getChatflowById(duplicateSourceId, workspaceId)
            const permission = ['AGENTFLOW', 'MULTIAGENT'].includes(source.type || '') ? 'agentflows:view' : 'chatflows:view'
            if (!(await hasAnyPermission(req, permission))) throw new AppError(403, `Duplicating this flow needs ${permission}.`)
            assertPublishedFlow(source)
            // Grants are deliberate, stable-ID authority. A copy gets a new ID and starts closed.
            body.apiAccessMode = 'private'
            body.apikeyid = ''
        }
        const draftFlowData = body.draftFlowData
        delete body.draftFlowData
        delete body.retainIncompleteHarness
        delete body.publicPassword

        const existingChatflowCount = await chatflowsService.getAllChatflowsCountByOrganization(body.type, orgId)
        const newChatflowCount = 1
        await checkUsageLimit('flows', subscriptionId, getRunningExpressApp().usageCacheManager, existingChatflowCount + newChatflowCount)

        await legacyBindingTarget(req, body.apikeyid)
        const newChatFlow = new ChatFlow()
        Object.assign(newChatFlow, stripProtectedFields(body))

        newChatFlow.workspaceId = workspaceId
        const apiResponse = await chatflowsService.saveChatflow(
            newChatFlow,
            orgId,
            workspaceId,
            subscriptionId,
            getRunningExpressApp().usageCacheManager,
            actorFromUser(req.user),
            {
                caller: await harnessCallerFor(req),
                draftFlowData
            }
        )

        if (duplicateSourceId && apiResponse?.id) {
            const { copyUnapprovedQueryLabContract } = await import('../../services/query-lab/contracts')
            await copyUnapprovedQueryLabContract(duplicateSourceId, apiResponse.id, workspaceId)
        }
        const sanitizedResponse = sanitizeChatflowResponse(apiResponse)
        return res.json(
            duplicateSourceId
                ? {
                      ...sanitizedResponse,
                      accessNotice:
                          'Copy saved as Private. Access-key grants were not copied. Pick or create a key for this copy in API Endpoint.'
                  }
                : sanitizedResponse
        )
    } catch (error) {
        next(error)
    }
}

const updateChatflow = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.updateChatflow - id not provided!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.saveChatflow - workspace ${workspaceId} not found!`)
        }
        const chatflow = await chatflowsService.getChatflowById(req.params.id, workspaceId)
        if (!chatflow) {
            return res.status(404).send('Chatflow not found')
        }
        assertPublishedFlow(chatflow)
        const orgId = req.user?.activeOrganizationId
        if (!orgId) {
            throw new AppError(StatusCodes.NOT_FOUND, `Error: chatflowsController.saveChatflow - organization ${orgId} not found!`)
        }
        const subscriptionId = req.user?.activeOrganizationSubscriptionId || ''
        const body = { ...req.body }
        const hasPublicPasswordField = Object.prototype.hasOwnProperty.call(body, 'publicPassword')
        const publicPasswordInput = hasPublicPasswordField ? body.publicPassword : undefined
        const expectedLiveUpdatedDate = body.expectedLiveUpdatedDate
        delete body.publicPassword
        delete body.expectedLiveUpdatedDate
        delete body.retainIncompleteHarness
        await legacyBindingTarget(req, body.apikeyid, chatflow.apikeyid)
        const updateChatFlow = new ChatFlow()
        Object.assign(updateChatFlow, stripProtectedFields(body))

        updateChatFlow.id = chatflow.id
        const rateLimiterManager = RateLimiterManager.getInstance()
        await rateLimiterManager.updateRateLimiter(updateChatFlow)

        const apiResponse = await chatflowsService.updateChatflow(chatflow, updateChatFlow, orgId, workspaceId, subscriptionId, {
            actor: actorFromUser(req.user),
            caller: await harnessCallerFor(req),
            ...(typeof expectedLiveUpdatedDate === 'string' ? { expectedLiveUpdatedDate } : {}),
            ...(hasPublicPasswordField ? { publicPassword: publicPasswordInput } : {})
        })
        return res.json(sanitizeChatflowResponse(apiResponse))
    } catch (error) {
        next(error)
    }
}

const getSinglePublicChatflow = async (req: Request, res: Response, next: NextFunction) => {
    let queryRunner: QueryRunner | undefined
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.getSinglePublicChatflow - id not provided!`)
        }
        const chatflow = await chatflowsService.getChatflowById(req.params.id)
        if (!chatflow || chatflow.cliUnpublished) return res.status(StatusCodes.NOT_FOUND).json({ message: 'Chatflow not found' })
        if (chatflow.isPublic) {
            if (isChatflowLockedFor(req, chatflow, { allowSession: false })) {
                return sendPasswordRequired(res, chatflow)
            }
            if (isChatflowPasswordProtected(chatflow)) {
                res.setHeader('Cache-Control', 'private, no-store')
                const unlockToken = issueFreshGrantIfProtected(req, chatflow)
                return res.status(StatusCodes.OK).json({
                    ...publicChatflowSummary(chatflow),
                    passwordProtected: true,
                    ...(unlockToken ? { unlockToken } : {})
                })
            }
            return res.status(StatusCodes.OK).json(publicChatflowSummary(chatflow))
        }
        if (!req.user) return res.status(StatusCodes.UNAUTHORIZED).json({ message: GeneralErrorMessage.UNAUTHORIZED })
        if (typeof req.user.id !== 'string' || req.user.id.length === 0) {
            return res.status(StatusCodes.NOT_FOUND).json({ message: WorkspaceUserErrorMessage.WORKSPACE_USER_NOT_FOUND })
        }
        queryRunner = getRunningExpressApp().AppDataSource.createQueryRunner()
        const workspaceUserService = new WorkspaceUserService()
        const workspaceUser = await workspaceUserService.readWorkspaceUserByUserId(req.user.id, queryRunner)
        if (workspaceUser.length === 0)
            return res.status(StatusCodes.NOT_FOUND).json({ message: WorkspaceUserErrorMessage.WORKSPACE_USER_NOT_FOUND })
        const workspaceIds = workspaceUser.map((user) => user.workspaceId)
        if (!workspaceIds.includes(chatflow.workspaceId))
            return res.status(StatusCodes.BAD_REQUEST).json({ message: 'You are not in the workspace that owns this chatflow' })
        return res.status(StatusCodes.OK).json(sanitizeChatflowResponse(chatflow))
    } catch (error) {
        next(error)
    } finally {
        if (queryRunner) await queryRunner.release()
    }
}

const getSinglePublicChatbotConfig = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(
                StatusCodes.PRECONDITION_FAILED,
                `Error: chatflowsController.getSinglePublicChatbotConfig - id not provided!`
            )
        }
        let protectedFlow: ChatFlow | undefined
        if (isValidUUID(req.params.id)) {
            try {
                const chatflow = await chatflowsService.getChatflowById(req.params.id)
                if (chatflow && !chatflow.cliUnpublished && isChatflowPasswordProtected(chatflow)) {
                    await probeFlowKeyAdmission(req, chatflow)
                    if (isChatflowLockedFor(req, chatflow, { allowSession: false })) {
                        return sendPasswordRequired(res, chatflow)
                    }
                    protectedFlow = chatflow
                }
            } catch {
                // Missing flow keeps the service's existing 404.
            }
        }
        const apiResponse = await chatflowsService.getSinglePublicChatbotConfig(req.params.id)
        if (protectedFlow) {
            res.setHeader('Cache-Control', 'private, no-store')
            const unlockToken = issueFreshGrantIfProtected(req, protectedFlow)
            return res.json(unlockToken ? { ...apiResponse, unlockToken } : apiResponse)
        }
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const checkIfChatflowHasChanged = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (typeof req.params === 'undefined' || !req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.checkIfChatflowHasChanged - id not provided!`)
        }
        if (!req.params.lastUpdatedDateTime) {
            throw new AppError(
                StatusCodes.PRECONDITION_FAILED,
                `Error: chatflowsController.checkIfChatflowHasChanged - lastUpdatedDateTime not provided!`
            )
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(
                StatusCodes.NOT_FOUND,
                'Error: chatflowsController.checkIfChatflowHasChanged - active workspace ID not found!'
            )
        }
        const apiResponse = await chatflowsService.checkIfChatflowHasChanged(req.params.id, req.params.lastUpdatedDateTime, workspaceId)
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const setWebhookSecret = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.setWebhookSecret - id not provided!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.UNAUTHORIZED, `Error: chatflowsController.setWebhookSecret - workspace not found!`)
        }
        const apiResponse = await chatflowsService.setWebhookSecret(req.params.id, workspaceId)
        return res.json(apiResponse)
    } catch (error) {
        next(error)
    }
}

const clearWebhookSecret = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, `Error: chatflowsController.clearWebhookSecret - id not provided!`)
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.UNAUTHORIZED, `Error: chatflowsController.clearWebhookSecret - workspace not found!`)
        }
        await chatflowsService.clearWebhookSecret(req.params.id, workspaceId)
        return res.sendStatus(StatusCodes.NO_CONTENT)
    } catch (error) {
        next(error)
    }
}

const getScheduleStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params?.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, 'Error: chatflowsController.getScheduleStatus - id not provided!')
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, 'Error: chatflowsController.getScheduleStatus - workspace not found!')
        }
        const status = await scheduleService.getScheduleStatus(req.params.id, workspaceId)
        return res.json({
            enabled: status.record?.enabled ?? false,
            canEnable: status.canEnable,
            reason: status.reason,
            record: status.record
        })
    } catch (error) {
        next(error)
    }
}

const getScheduleTriggerLogs = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params?.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, 'Error: chatflowsController.getScheduleTriggerLogs - id not provided!')
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, 'Error: chatflowsController.getScheduleTriggerLogs - workspace not found!')
        }
        const page = req.query.page ? parseInt(String(req.query.page), 10) : undefined
        const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : undefined
        const statusRaw = req.query.status
        const status = Array.isArray(statusRaw) ? (statusRaw as any) : statusRaw ? (String(statusRaw) as any) : undefined
        const result = await scheduleService.getTriggerLogs(req.params.id, workspaceId, { page, limit, status })
        return res.json(result)
    } catch (error) {
        next(error)
    }
}

const deleteScheduleTriggerLogs = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params?.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, 'Error: chatflowsController.deleteScheduleTriggerLogs - id not provided!')
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, 'Error: chatflowsController.deleteScheduleTriggerLogs - workspace not found!')
        }
        const logIds: unknown = req.body?.logIds
        if (!Array.isArray(logIds) || logIds.some((x) => typeof x !== 'string')) {
            throw new AppError(StatusCodes.BAD_REQUEST, 'logIds must be a string[]')
        }
        const result = await scheduleService.deleteTriggerLogs(req.params.id, workspaceId, logIds as string[])
        return res.json(result)
    } catch (error) {
        next(error)
    }
}

const toggleScheduleEnabled = async (req: Request, res: Response, next: NextFunction) => {
    try {
        if (!req.params?.id) {
            throw new AppError(StatusCodes.PRECONDITION_FAILED, 'Error: chatflowsController.toggleScheduleEnabled - id not provided!')
        }
        const workspaceId = req.user?.activeWorkspaceId
        if (!workspaceId) {
            throw new AppError(StatusCodes.NOT_FOUND, 'Error: chatflowsController.toggleScheduleEnabled - workspace not found!')
        }
        const { enabled } = req.body
        if (typeof enabled !== 'boolean') {
            throw new AppError(StatusCodes.BAD_REQUEST, '"enabled" must be a boolean')
        }
        const record = await scheduleService.toggleScheduleEnabled(req.params.id, workspaceId, enabled)
        await ScheduleBeat.getInstance().onScheduleChanged(record.id, enabled ? 'upsert' : 'delete')
        return res.json(record)
    } catch (error) {
        next(error)
    }
}

export default {
    checkIfChatflowIsValidForStreaming,
    checkIfChatflowIsValidForUploads,
    deleteChatflow,
    getAllChatflows,
    getChatflowByApiKey,
    getChatflowById,
    saveChatflow,
    updateChatflow,
    getSinglePublicChatflow,
    getSinglePublicChatbotConfig,
    checkIfChatflowHasChanged,
    setWebhookSecret,
    clearWebhookSecret,
    getScheduleStatus,
    getScheduleTriggerLogs,
    deleteScheduleTriggerLogs,
    toggleScheduleEnabled
}

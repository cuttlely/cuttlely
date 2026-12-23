import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import {
    reconcileLegacyBoundTypeChange,
    saveFlowPreservingAccess,
    saveLegacyBoundFlow,
    withAccessKeyWrite
} from '../accessKeys/legacyBinding'
import { randomBytes } from 'crypto'
import { ICommonObject, removeFolderFromStorage, resolveShowToolEvents } from '@cuttlely/components'
import { StatusCodes } from 'http-status-codes'
import { In, IsNull, Not, QueryRunner, type DataSource, type EntityManager, type FindOptionsWhere } from 'typeorm'
import { validate as isValidUUID } from 'uuid'
import { ChatflowType, IHarnessCaller, IReactFlowObject, ScheduleInputMode, StartInputType } from '../../Interface'
import { FLOWISE_COUNTER_STATUS, FLOWISE_METRIC_COUNTERS } from '../../Interface.Metrics'
import { UsageCacheManager } from '../../UsageCacheManager'
import { ChatFlow, EnumChatflowType, EXPLICIT_LEGACY_PUBLIC } from '../../database/entities/ChatFlow'
import { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { Lead } from '../../database/entities/Lead'
import { ChatMessage } from '../../database/entities/ChatMessage'
import { ChatMessageFeedback } from '../../database/entities/ChatMessageFeedback'
import { ScheduleTriggerType } from '../../database/entities/ScheduleRecord'
import { UpsertHistory } from '../../database/entities/UpsertHistory'
import { Workspace } from '../../database/entities/identity'
import { OSS_PRODUCT_ID } from '../../identity/ossPlatform'
import { getWorkspaceSearchOptions } from '../../identity/workspaceScope'
import { AppError } from '../../errors/appError'
import { publicChatbotDisplayConfig } from '../../utils/sanitizeFlowData'
import { applyPublicLockConfig, stripReservedConfigKeyOnCreate } from '../../utils/chatflowPassword'
import { newLiveFlow, withoutFlowRevision } from '../../utils/flowRevision'
import { getErrorMessage } from '../../errors/utils'
import { ScheduleBeat } from '../../schedule/ScheduleBeat'
import documentStoreService from '../../services/documentstore'
import etlService, { orgIdForWorkspace } from '../../services/etl'
import harnessesService, { loadHarness } from '../../services/harnesses'
import { harnessCanvasDelete } from '../../services/harnesses/canvasDelete'
import {
    assertCallerMayUseHarnesses,
    assertHarnessReferencesWellFormed,
    INVALID_HARNESS_REFERENCE,
    referencedHarnessNames
} from '../../services/harnesses/apiAccess'
import scheduleService from '../../services/schedule'
import {
    constructGraphs,
    databaseEntities,
    decryptCredentialData,
    encryptCredentialData,
    getAppVersion,
    getEndingNodes,
    getTelemetryFlowObj,
    isFlowValidForStream
} from '../../utils'
import { containsBase64File, updateFlowDataWithFilePaths } from '../../utils/fileRepository'
import { sanitizeAllowedUploadMimeTypesFromConfig } from '../../utils/fileValidation'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { utilGetUploadsConfig } from '../../utils/getUploadsConfig'
import logger from '../../utils/logger'
import flowVersionsService from '../flow-versions'
import flowDraftsService, { withChatflowLock } from '../flow-drafts'
import { auditPinnedQuerySave, recordPinnedQueryTest } from './pinnedQueryAudit'
import { VersionActor } from '../flow-versions/author'
import { VersionKind } from '../flow-versions/store'
import { updateStorageUsage } from '../../utils/quotaUsage'
import { stampNodePack, withoutRemovedNodes } from '../../utils/nodePacks'
import { disableTransferredQueryLab, preserveStoredQueryLab } from '../query-lab/config'
import { deleteQueryLabContractsForHarness } from '../query-lab/contracts'
import { assertQueryLabCredentialVersions, assertQueryLabGraphTransition } from '../query-lab/graphAdmission'

export const enum ChatflowErrorMessage {
    INVALID_CHATFLOW_TYPE = 'Invalid Chatflow Type',
    INVALID_CHATFLOW_ID = 'Invalid Chatflow ID',
    WORKSPACE_ID_REQUIRED = 'Workspace ID is required'
}

export function validateChatflowType(type: ChatflowType | undefined) {
    if (!Object.values(EnumChatflowType).includes(type as EnumChatflowType))
        throw new AppError(StatusCodes.BAD_REQUEST, ChatflowErrorMessage.INVALID_CHATFLOW_TYPE)
}

// Check if chatflow valid for streaming
const checkIfChatflowIsValidForStreaming = async (chatflowId: string): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()
        //**
        const chatflow = await appServer.AppDataSource.getRepository(ChatFlow).findOneBy({
            id: chatflowId
        })
        if (!chatflow) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
        }

        /* Check for post-processing settings, if available isStreamValid is always false */
        let chatflowConfig: ICommonObject = {}
        if (chatflow.chatbotConfig) {
            chatflowConfig = JSON.parse(chatflow.chatbotConfig)
            if (chatflowConfig?.postProcessing?.enabled === true) {
                return { isStreaming: false }
            }
        }

        if (chatflow.type === 'AGENTFLOW') {
            return { isStreaming: true }
        }

        /*** Get Ending Node with Directed Graph  ***/
        const flowData = chatflow.flowData
        const parsedFlowData: IReactFlowObject = withoutRemovedNodes(JSON.parse(flowData))
        const nodes = parsedFlowData.nodes
        const edges = parsedFlowData.edges
        const { graph, nodeDependencies } = constructGraphs(nodes, edges)

        const endingNodes = getEndingNodes(nodeDependencies, graph, nodes)

        let isStreaming = false
        for (const endingNode of endingNodes) {
            const endingNodeData = endingNode.data
            const isEndingNode = endingNodeData?.outputs?.output === 'EndingNode'
            // Once custom function ending node exists, flow is always unavailable to stream
            if (isEndingNode) {
                return { isStreaming: false }
            }
            isStreaming = isFlowValidForStream(nodes, endingNodeData)
        }

        // If it is a Multi/Sequential Agents, always enable streaming
        if (endingNodes.filter((node) => node.data.category === 'Multi Agents' || node.data.category === 'Sequential Agents').length > 0) {
            return { isStreaming: true }
        }

        const dbResponse = { isStreaming: isStreaming }
        return dbResponse
    } catch (error) {
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.checkIfChatflowIsValidForStreaming - ${getErrorMessage(error)}`
        )
    }
}

// Check if chatflow valid for uploads
const checkIfChatflowIsValidForUploads = async (chatflowId: string): Promise<any> => {
    try {
        const dbResponse = await utilGetUploadsConfig(chatflowId)
        return dbResponse
    } catch (error) {
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.checkIfChatflowIsValidForUploads - ${getErrorMessage(error)}`
        )
    }
}

const deleteChatflow = async (
    chatflowId: string,
    orgId: string,
    workspaceId: string,
    userPermittedTypes: EnumChatflowType[],
    actor?: VersionActor
): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()

        const chatflow = await getChatflowById(chatflowId, workspaceId)
        if (!userPermittedTypes.includes(chatflow.type as EnumChatflowType))
            throw new AppError(StatusCodes.FORBIDDEN, `You do not have permission to delete this chatflow type`)

        // The flow row and the rows that hold what people typed into it (leads with name, email and phone, messages,
        // feedback, upsert history) go in one transaction: if any of them fails, the flow stays and nothing is half gone.
        // A HARNESS canvas takes its harness record (roster, specialists, playbooks) and its API key grants with it, inside
        // the same transaction: a failure rolls the canvas back, and a failed commit puts the record back. The schedule and
        // run history go after the commit.
        let harnessCascade: { names: string[]; restore: () => Promise<void>; commit: () => Promise<void> } | undefined
        let dbResponse
        try {
            dbResponse = await appServer.AppDataSource.transaction(async (manager) => {
                await manager.getRepository(Lead).delete({ chatflowid: chatflowId })
                await manager.getRepository(ChatMessageFeedback).delete({ chatflowid: chatflowId })
                await manager.getRepository(ChatMessage).delete({ chatflowid: chatflowId })
                await manager.getRepository(UpsertHistory).delete({ chatflowid: chatflowId })
                if (chatflow.type === EnumChatflowType.HARNESS) {
                    await deleteQueryLabContractsForHarness(chatflowId, workspaceId, manager)
                }
                const deleted = await manager.getRepository(ChatFlow).delete({ id: chatflowId })
                // Retire exact flow grants with the resource, including grants left under an earlier
                // flow type. Recreating an ID must require an explicit new grant. Other workspaces
                // and non-flow resource families cannot lose grants through an ID collision.
                const principals = manager
                    .getRepository(ApiKey)
                    .createQueryBuilder('principal')
                    // Existing Postgres apikey IDs are uuid; grant principal IDs are varchar.
                    // Cast the subquery value, leaving grant IDs and all other dialects unchanged.
                    .select(appServer.AppDataSource.options.type === 'postgres' ? 'CAST(principal.id AS text)' : 'principal.id')
                    .where('principal.workspaceId = :workspaceId', { workspaceId })
                await manager
                    .createQueryBuilder()
                    .delete()
                    .from(ApiKeyResource)
                    .where('resourceId = :chatflowId', { chatflowId })
                    .andWhere('resourceType IN (:...flowTypes)', { flowTypes: ['CHATFLOW', 'AGENTFLOW', 'HARNESS', 'HARNESS_REF'] })
                    .andWhere(`principalId IN (${principals.getQuery()})`)
                    .setParameters(principals.getParameters())
                    .execute()
                if (chatflow.type === EnumChatflowType.HARNESS) {
                    harnessCascade = await harnessesService.removeHarnessesForCanvas(chatflowId, workspaceId, manager)
                }
                return deleted
            })
        } catch (error) {
            if (harnessCascade) {
                await harnessCascade
                    .restore()
                    .catch((restoreError: unknown) =>
                        logger.error(`[server]: harness record restore for ${chatflowId} failed: ${getErrorMessage(restoreError)}`)
                    )
            }
            throw error
        }
        if (harnessCascade) await harnessCascade.commit()
        const deletedVersion = flowVersionsService.recordFlowDeletion(chatflow, actor)
        if (flowVersionsService.usesPostgresHistory()) await deletedVersion
        // The flow's draft and Publish instantly setting go with it. A leftover row is harmless, so a failure here
        // does not stop the delete.
        await flowDraftsService
            .deleteStateFor(chatflowId)
            .catch((error: unknown) => logger.warn(`[server]: draft cleanup for ${chatflowId} failed: ${getErrorMessage(error)}`))

        // Update document store usage
        await documentStoreService.updateDocumentStoreUsage(chatflowId, undefined, workspaceId)

        if (chatflow.type === EnumChatflowType.ETL) await etlService.deletePipeline(chatflowId)

        // delete schedules related to the chatflow if it's an agentflow
        if (chatflow.type === EnumChatflowType.AGENTFLOW) {
            const existingRecord = await scheduleService.deleteScheduleForTarget(chatflow.id, ScheduleTriggerType.AGENTFLOW, workspaceId)
            if (existingRecord) {
                await ScheduleBeat.getInstance().onScheduleChanged(existingRecord.id, 'delete')
            }
        }

        try {
            // Delete all uploads corresponding to this chatflow
            const { totalSize } = await removeFolderFromStorage(orgId, chatflowId)
            await updateStorageUsage(orgId, workspaceId, totalSize, appServer.usageCacheManager)
        } catch (e) {
            logger.error(`[server]: Error deleting file storage for chatflow ${chatflowId}`)
        }
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.deleteChatflow - ${getErrorMessage(error)}`)
    }
}

// The Agent Team card delete removes a harness with its canvas through this delete, so the cascade is the same either way.
harnessCanvasDelete.run = async (chatflowId: string, workspaceId: string) =>
    deleteChatflow(chatflowId, (await orgIdForWorkspace(workspaceId)) || '', workspaceId, [EnumChatflowType.HARNESS])

/**
 * `harnessScope` is an API key's harness list: HARNESS canvases with another name are left out of the rows and the total.
 * Undefined is a signed-in person, who sees every row in the team.
 */
const getAllChatflows = async (
    type?: ChatflowType,
    workspaceId?: string,
    page: number = -1,
    limit: number = -1,
    harnessScope?: string[]
) => {
    try {
        const appServer = getRunningExpressApp()

        const queryBuilder = appServer.AppDataSource.getRepository(ChatFlow)
            .createQueryBuilder('chat_flow')
            .orderBy('chat_flow.updatedDate', 'DESC')

        if (page > 0 && limit > 0) {
            queryBuilder.skip((page - 1) * limit)
            queryBuilder.take(limit)
        }
        if (type === 'MULTIAGENT') {
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'MULTIAGENT' })
        } else if (type === 'AGENTFLOW') {
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'AGENTFLOW' })
        } else if (type === 'ASSISTANT') {
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'ASSISTANT' })
        } else if (type === 'CHATFLOW') {
            // fetch all chatflows that are not agentflow
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'CHATFLOW' })
        } else if (type === 'HARNESS') {
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'HARNESS' })
        } else if (type === 'ETL') {
            queryBuilder.andWhere('chat_flow.type = :type', { type: 'ETL' })
        }
        if (workspaceId) queryBuilder.andWhere('chat_flow.workspaceId = :workspaceId', { workspaceId })
        if (harnessScope) {
            if (harnessScope.length) {
                queryBuilder.andWhere("(chat_flow.type IS NULL OR chat_flow.type != 'HARNESS' OR chat_flow.name IN (:...harnessScope))", {
                    harnessScope
                })
            } else {
                queryBuilder.andWhere("(chat_flow.type IS NULL OR chat_flow.type != 'HARNESS')")
            }
        }
        const [data, total] = await queryBuilder.getManyAndCount()

        if (page > 0 && limit > 0) {
            return { data, total }
        } else {
            return data
        }
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.getAllChatflows - ${getErrorMessage(error)}`)
    }
}

async function getAllChatflowsCountByOrganization(type: ChatflowType, organizationId: string): Promise<number> {
    try {
        const appServer = getRunningExpressApp()

        const workspaces = await appServer.AppDataSource.getRepository(Workspace).findBy({ organizationId })
        const workspaceIds = workspaces.map((workspace) => workspace.id)
        const chatflowsCount = await appServer.AppDataSource.getRepository(ChatFlow).countBy({
            type,
            workspaceId: In(workspaceIds)
        })

        return chatflowsCount
    } catch (error) {
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.getAllChatflowsCountByOrganization - ${getErrorMessage(error)}`
        )
    }
}

const getAllChatflowsCount = async (type?: ChatflowType, workspaceId?: string): Promise<number> => {
    try {
        const appServer = getRunningExpressApp()
        if (type) {
            const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow).countBy({
                type,
                ...getWorkspaceSearchOptions(workspaceId)
            })
            return dbResponse
        }
        const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow).countBy(getWorkspaceSearchOptions(workspaceId))
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.getAllChatflowsCount - ${getErrorMessage(error)}`)
    }
}

/** Fields an API-key holder may see. The canvas and other configuration stay off this route. */
export type ApiKeyChatflowListing = {
    id: string
    name: string
    deployed: boolean
    category: string | null
    type: string | null
}

export const toApiKeyChatflowListing = (row: {
    id: string
    name: string
    deployed?: boolean | null
    category?: string | null
    type?: string | null
}): ApiKeyChatflowListing => ({
    id: row.id,
    name: row.name,
    deployed: row.deployed === true,
    category: typeof row.category === 'string' && row.category.length > 0 ? row.category : null,
    type: typeof row.type === 'string' && row.type.length > 0 ? row.type : null
})

const getChatflowByApiKey = async (apiKeyId: string, workspaceId: string): Promise<ApiKeyChatflowListing[]> => {
    try {
        if (!apiKeyId || !workspaceId) {
            throw new AppError(StatusCodes.UNAUTHORIZED, `Unauthorized`)
        }
        const appServer = getRunningExpressApp()
        const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow)
            .createQueryBuilder('cf')
            .select(['cf.id', 'cf.name', 'cf.deployed', 'cf.category', 'cf.type', 'cf.apikeyid', 'cf.workspaceId'])
            .where('cf.workspaceId = :workspaceId', { workspaceId })
            .andWhere('cf.apikeyid = :apikeyid', { apikeyid: apiKeyId })
            .orderBy('cf.name', 'ASC')
            .getMany()
        const owned = dbResponse.filter((row) => row.apikeyid === apiKeyId && row.workspaceId === workspaceId)
        if (owned.length < 1) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow not found in the database!`)
        }
        return owned.map((row) => toApiKeyChatflowListing(row))
    } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.getChatflowByApiKey - ${getErrorMessage(error)}`)
    }
}

const getChatflowById = async (chatflowId: string, workspaceId?: string): Promise<any> => {
    try {
        if (!isValidUUID(chatflowId)) {
            throw new AppError(StatusCodes.BAD_REQUEST, ChatflowErrorMessage.INVALID_CHATFLOW_ID)
        }
        const appServer = getRunningExpressApp()
        const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow).findOne({
            where: {
                id: chatflowId,
                ...(workspaceId ? { workspaceId } : {})
            }
        })
        if (!dbResponse) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found in the database!`)
        }
        return dbResponse
    } catch (error) {
        if (error instanceof AppError) {
            throw error
        }
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.getChatflowById - ${getErrorMessage(error)}`)
    }
}

/** Resolves a chatflow only if it belongs to the given workspace; rejects when workspaceId is missing (prevents unscoped lookup). */
const getChatflowByIdForWorkspace = async (chatflowId: string, workspaceId: string | undefined): Promise<any> => {
    if (!workspaceId) {
        throw new AppError(StatusCodes.BAD_REQUEST, ChatflowErrorMessage.WORKSPACE_ID_REQUIRED)
    }
    return getChatflowById(chatflowId, workspaceId)
}

/** Ensures every id exists as a chatflow in workspaceId. One DB query; pass queryRunner when inside a transaction for consistent reads. */
const assertChatflowIdsInWorkspace = async (chatflowIds: string[], workspaceId: string, queryRunner?: QueryRunner): Promise<void> => {
    try {
        if (chatflowIds.length === 0) return
        for (const id of chatflowIds) {
            if (!isValidUUID(id)) {
                throw new AppError(StatusCodes.BAD_REQUEST, ChatflowErrorMessage.INVALID_CHATFLOW_ID)
            }
        }
        const appServer = getRunningExpressApp()
        const manager = queryRunner?.manager ?? appServer.AppDataSource.manager
        const found = await manager.getRepository(ChatFlow).find({
            where: { id: In(chatflowIds), workspaceId },
            select: ['id']
        })
        if (found.length !== chatflowIds.length) {
            throw new AppError(
                StatusCodes.NOT_FOUND,
                'Error: chatflowsService.assertChatflowIdsInWorkspace - one or more chatflows were not found in the workspace!'
            )
        }
    } catch (error) {
        if (error instanceof AppError) {
            throw error
        }
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.assertChatflowIdsInWorkspace - ${getErrorMessage(error)}`
        )
    }
}

const saveChatflow = async (
    newChatFlow: ChatFlow,
    orgId: string,
    workspaceId: string,
    subscriptionId: string,
    usageCacheManager: UsageCacheManager,
    actor?: VersionActor,
    // Promote labels the first version of a flow it creates, and gets the result of that record.
    // `caller` is who saves: a HARNESS canvas, or a canvas that names a harness, is refused without one.
    record?: Pick<UpdateChatflowOptions, 'versionRecord' | 'onVersionQueued' | 'caller' | 'draftFlowData'>
): Promise<any> => {
    if (newChatFlow.apiAccessMode !== undefined && !['public', 'private'].includes(newChatFlow.apiAccessMode || ''))
        throw new AppError(400, 'Invalid API access mode.')
    newChatFlow.apiAccessMode ??= newChatFlow.apikeyid ? 'private' : EXPLICIT_LEGACY_PUBLIC
    if (newChatFlow.chatbotConfig) {
        newChatFlow.chatbotConfig = stripReservedConfigKeyOnCreate(newChatFlow.chatbotConfig) as string
        newChatFlow.chatbotConfig = disableTransferredQueryLab(newChatFlow.chatbotConfig)
    }
    const initialDraft = newChatFlow.type === EnumChatflowType.HARNESS ? record?.draftFlowData : undefined
    if (typeof initialDraft === 'string' && !flowDraftsService.isDraftsEnabled()) {
        throw new AppError(
            StatusCodes.CONFLICT,
            'This harness is not ready to go Live, and drafts are off on this server. Finish the roster (credentials and unique specialist ids), then save again.'
        )
    }
    const saveInitialDraft = typeof initialDraft === 'string' && flowDraftsService.isDraftsEnabled()
    if (typeof newChatFlow.flowData === 'string') newChatFlow.flowData = stampNodePack(newChatFlow.flowData)
    validateChatflowType(newChatFlow.type)
    const skipHarnessSync = await validateHarnessCanvas(newChatFlow, record?.caller)
    await validateReferencedHarnesses(newChatFlow, record?.caller)
    await validateEtlCanvas(newChatFlow)
    const appServer = getRunningExpressApp()

    const repo = appServer.AppDataSource.getRepository(ChatFlow)
    const createRow = async () => {
        const chatflow = repo.create(newLiveFlow(newChatFlow))
        if (newChatFlow.apikeyid) return saveLegacyBoundFlow(appServer.AppDataSource, chatflow)
        if (!chatflow.id) return repo.save(chatflow)
        // Promotion can supply the ID. Never upsert over a concurrent creation or a private shell.
        await repo.insert(chatflow)
        return repo.findOneByOrFail({ id: chatflow.id, workspaceId })
    }
    let dbResponse: ChatFlow
    if (containsBase64File(newChatFlow)) {
        // we need a 2-step process, as we need to save the chatflow first and then update the file paths
        // this is because we need the chatflow id to create the file paths

        // step 1 - save with empty flowData
        const incomingFlowData = newChatFlow.flowData
        newChatFlow.flowData = JSON.stringify({})
        const step1Results = await createRow()

        // step 2 - convert base64 to file paths and update the chatflow
        const created = withoutFlowRevision(step1Results)
        created.flowData = stampNodePack(
            await updateFlowDataWithFilePaths(step1Results.id, incomingFlowData, orgId, workspaceId, subscriptionId, usageCacheManager)
        )
        await _checkAndUpdateDocumentStoreUsage(created, newChatFlow.workspaceId)
        dbResponse = await saveFlowPreservingAccess(appServer.AppDataSource, created, created)
    } else {
        dbResponse = await createRow()
    }
    dbResponse = withoutFlowRevision(dbResponse)
    // A taken harness name is refused before this insert. If the sync still fails, the new row is removed
    // before history or telemetry, so the caller does not keep a canvas for another team's harness.
    await keepHarnessCanvas(dbResponse, record?.caller, () => deleteChatflowRow(dbResponse.id), skipHarnessSync)
    if (saveInitialDraft) {
        try {
            const liveInstant = dbResponse.updatedDate ? new Date(dbResponse.updatedDate) : null
            const liveToken = liveInstant && !Number.isNaN(liveInstant.getTime()) ? liveInstant.toISOString() : undefined
            await flowDraftsService.saveDraft(dbResponse, initialDraft, {
                userId: actor?.id || null,
                orgId,
                subscriptionId,
                caller: record?.caller,
                expectedDraftHash: null,
                ...(liveToken ? { expectedLiveUpdatedDate: liveToken } : {})
            })
        } catch (error) {
            try {
                await flowDraftsService.deleteStateFor(dbResponse.id)
                await deleteChatflowRow(dbResponse.id)
            } catch (cleanupError) {
                logger.warn(`[server]: Could not remove an incomplete create for ${dbResponse.id}: ${getErrorMessage(cleanupError)}`)
            }
            throw error
        }
    }
    // Queued at the save so history keeps database save order.
    const recorded = flowVersionsService.recordFlowVersion(dbResponse, {
        ...(record?.versionRecord || {}),
        ...(actor ? { author: actor } : {})
    })
    record?.onVersionQueued?.(recorded)
    if (flowVersionsService.usesPostgresHistory()) await recorded
    // Live create only. A draft save does not come through here.
    await auditPinnedQuerySave({
        flowId: dbResponse.id,
        organizationId: orgId,
        workspaceId,
        actor,
        previousFlowData: '',
        nextFlowData: dbResponse.flowData
    })

    // Check if the flow is agentflow and if it has a schedule node, if yes then notify the beat to sync the schedule
    if (dbResponse.type === EnumChatflowType.AGENTFLOW) {
        /*** Get chatflows and prepare data  ***/
        const flowData = dbResponse.flowData
        const parsedFlowData: IReactFlowObject = JSON.parse(flowData)
        const nodes = (parsedFlowData.nodes || []).filter((node) => node.data.name !== 'stickyNoteAgentflow')
        const startNode = nodes.find((node) => node.data.name === 'startAgentflow')
        const startInputType = startNode?.data?.inputs?.startInputType as StartInputType | undefined
        if (startInputType === 'scheduleInput') {
            const scheduleInputMode = startNode?.data?.inputs?.scheduleInputMode as ScheduleInputMode | undefined
            if (!scheduleInputMode) {
                throw new AppError(
                    StatusCodes.BAD_REQUEST,
                    'Schedule Input Mode is required on the Start node when Start Input Type is Schedule.'
                )
            }
            const resolvedCron = scheduleService.resolveScheduleCron(startNode?.data?.inputs || {})
            const scheduleTimezone = startNode?.data?.inputs?.scheduleTimezone || 'UTC'
            const scheduleDefaultInput = startNode?.data?.inputs?.scheduleDefaultInput || ''
            const scheduleFormDefaultsRaw = startNode?.data?.inputs?.scheduleFormDefaults
            const scheduleFormDefaults =
                scheduleInputMode === 'form'
                    ? typeof scheduleFormDefaultsRaw === 'string'
                        ? scheduleFormDefaultsRaw
                        : JSON.stringify(scheduleFormDefaultsRaw ?? {})
                    : undefined
            const scheduleEndDate = startNode?.data?.inputs?.scheduleEndDate ? new Date(startNode.data.inputs.scheduleEndDate) : undefined
            const enabled = scheduleService.canScheduleEnable(startNode?.data?.inputs ?? {})
            const record = await scheduleService.createOrUpdateSchedule({
                triggerType: ScheduleTriggerType.AGENTFLOW,
                targetId: dbResponse.id,
                nodeId: startNode?.id,
                cronExpression: resolvedCron.cronExpression || '',
                timezone: scheduleTimezone,
                enabled: enabled,
                scheduleInputMode,
                defaultInput: scheduleInputMode === 'text' ? scheduleDefaultInput : '',
                defaultForm: scheduleFormDefaults,
                workspaceId,
                endDate: scheduleEndDate
            })
            if (enabled) {
                // Notify the beat to sync the schedule
                await ScheduleBeat.getInstance().onScheduleChanged(record.id, 'upsert')
            }
        }
    }

    const productId = OSS_PRODUCT_ID

    await appServer.telemetry.sendTelemetry(
        'chatflow_created',
        {
            version: await getAppVersion(),
            chatflowId: dbResponse.id,
            flowGraph: getTelemetryFlowObj(JSON.parse(dbResponse.flowData)?.nodes, JSON.parse(dbResponse.flowData)?.edges),
            productId,
            subscriptionId
        },
        orgId
    )

    appServer.metricsProvider?.incrementCounter(
        dbResponse?.type === 'MULTIAGENT' ? FLOWISE_METRIC_COUNTERS.AGENTFLOW_CREATED : FLOWISE_METRIC_COUNTERS.CHATFLOW_CREATED,
        { status: FLOWISE_COUNTER_STATUS.SUCCESS }
    )

    await syncEtlCanvas(dbResponse)
    return dbResponse
}

// Options for the history record of this one save. Restore labels its own save this way, and gets the
// result of that record, so another save of the same flow at the same moment is never mislabeled.
export interface UpdateChatflowOptions {
    versionRecord?: { kind: VersionKind; title?: string; titlePrefix?: string; promotedFrom?: string }
    onVersionQueued?: (recorded: Promise<string | null>) => void
    // The signed-in user who made this save, for version history. None for API keys and system saves.
    actor?: VersionActor
    // Who makes this save. A HARNESS canvas, or a canvas that names a harness, is refused without one,
    // and an API key needs every one of those harnesses on its own list.
    caller?: IHarnessCaller
    // Publish, and Roll back / Restore when they put a version Live: the conditional write matches this
    // canvas (and the type on the row). A Live update that lands after the check changes zero rows and
    // the save returns 409 instead of overwriting it. Publish writes only flowData. A version put Live
    // writes the whole row, still only while this canvas is the one stored.
    expectedFlowData?: string
    expectedLiveUpdatedDate?: string
    // A new harness can save its first canvas as a draft in this create operation while Live stays empty.
    draftFlowData?: unknown
    /** Optional public password mutation for shared chatflows (string to set/rotate, null/'' to remove, undefined to preserve). */
    publicPassword?: unknown
}

// Test seam. A race test updates Live or inserts a draft after the check and before the conditional write.
export const liveWriteHooks: {
    beforeLiveWrite: null | (() => Promise<void>)
    beforeConditionalWrite: null | (() => Promise<void>)
} = { beforeLiveWrite: null, beforeConditionalWrite: null }

const PUBLISH_CONFLICT = 'Live changed while publishing, so nothing was published. Try again.'
const SAVE_CONFLICT = 'Live changed while this was being saved, so nothing was changed. Try again.'
const TYPE_CONFLICT = "This flow has unpublished changes. Publish or discard them before changing the flow's type."

function hasManagedQueryLab(flowData: unknown): boolean {
    if (typeof flowData !== 'string') return false
    try {
        return JSON.parse(flowData).nodes.some(
            (node: any) => node?.data?.queryLab?.version === 1 || node?.data?.queryLabManaged?.version === 1
        )
    } catch {
        return false
    }
}

async function saveManagedLiveRevision(
    chatflowId: string,
    workspaceId: string,
    patch: ChatFlow,
    expectedUpdatedDate: string | undefined
): Promise<ChatFlow> {
    if (!expectedUpdatedDate) throw new AppError(StatusCodes.CONFLICT, 'A managed Query Lab save needs the Live version that was loaded.')
    return withChatflowLock(chatflowId, async (manager) => {
        const repo = manager.getRepository(ChatFlow)
        const current = await repo.findOneBy({ id: chatflowId, workspaceId })
        if (!current || new Date(current.updatedDate).toISOString() !== expectedUpdatedDate) {
            throw new AppError(StatusCodes.CONFLICT, SAVE_CONFLICT)
        }
        if (typeof patch.flowData === 'string') assertQueryLabGraphTransition(current.flowData, patch.flowData)
        if (typeof patch.flowData === 'string') await assertQueryLabCredentialVersions(patch.flowData, workspaceId)
        const saved = repo.merge(current, patch)
        saved.id = current.id
        saved.workspaceId = workspaceId
        saved.apikeyid = current.apikeyid
        saved.apiAccessMode = current.apiAccessMode
        return repo.save(saved)
    })
}

const ROW_KEYS = [
    'name',
    'flowData',
    'deployed',
    'isPublic',
    'chatbotConfig',
    'apiConfig',
    'analytic',
    'speechToText',
    'textToSpeech',
    'followUpPrompts',
    'category',
    'type',
    'workspaceId'
] as const

function rowPatch(flow: ChatFlow, updatedDate: Date, workspaceId: string): Partial<ChatFlow> {
    const patch: Partial<ChatFlow> = { updatedDate, workspaceId }
    for (const key of ROW_KEYS) {
        if (key === 'workspaceId') continue
        const value = flow[key]
        if (value !== undefined) (patch as Record<string, unknown>)[key] = value
    }
    return patch
}

async function inTransaction<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    const ds = getRunningExpressApp().AppDataSource
    if (typeof ds.transaction === 'function') return ds.transaction(fn)
    return fn(ds.manager)
}

function quote(ds: DataSource, name: string): string {
    return ds.driver?.escape ? ds.driver.escape(name) : `"${name}"`
}

// A type change is one statement: it lands only while no draft is stored. A draft inserted after the
// earlier read still makes this write change zero rows.
function noDraftClause(ds: DataSource): string {
    let table = 'flow_version_state'
    if (typeof ds.getMetadata === 'function') {
        try {
            table = ds.getMetadata(FlowVersionState).tableName
        } catch {
            // The unit-test data source has no metadata. The real one does.
        }
    }
    return `NOT EXISTS (SELECT 1 FROM ${quote(ds, table)} d WHERE d.${quote(ds, 'chatflowId')} = :id AND d.${quote(
        ds,
        'draftFlowData'
    )} IS NOT NULL)`
}

// Publish: one transaction. The read confirms the canvas the caller checked, then one UPDATE writes
// flowData only while that canvas and type are still stored. A Live update in between matches zero rows.
// Only flowData is written, so a concurrent change to another column is kept. The result is what this
// write stored, not a later read, so a later update cannot be recorded as this publish.
async function saveIfLiveUnchanged(flow: ChatFlow, workspaceId: string, expected: string, expectedType?: string | null): Promise<ChatFlow> {
    return inTransaction(async (manager) => {
        const repo = manager.getRepository(ChatFlow)
        const current = await repo.findOneBy({ id: flow.id, workspaceId })
        if (!current || current.flowData !== expected || (current.type ?? null) !== (expectedType ?? null)) {
            throw new AppError(StatusCodes.CONFLICT, PUBLISH_CONFLICT)
        }
        if (liveWriteHooks.beforeLiveWrite) await liveWriteHooks.beforeLiveWrite()
        const updatedDate = new Date()
        const result = await repo.update(
            { id: flow.id, workspaceId, cliUnpublished: false, flowData: expected, type: (expectedType ?? IsNull()) as any },
            { flowData: flow.flowData, updatedDate }
        )
        if (!result.affected) throw new AppError(StatusCodes.CONFLICT, PUBLISH_CONFLICT)
        return Object.assign(new ChatFlow(), flow, { type: expectedType ?? flow.type, updatedDate })
    })
}

// Roll back, Restore, and a type change: one conditional UPDATE. `expectedFlowData` keeps a version from
// overwriting a Live canvas that moved. A type change also requires that no draft is stored, in the same
// statement, so a draft saved after the earlier check still blocks it.
async function saveIfRowUnchanged(
    flow: ChatFlow,
    workspaceId: string,
    expectedType: string | null | undefined,
    requireNoDraft: boolean,
    expectedFlowData: string | undefined,
    conflictMessage: string
): Promise<ChatFlow> {
    const write = async (manager: EntityManager) => {
        if (liveWriteHooks.beforeConditionalWrite) await liveWriteHooks.beforeConditionalWrite()
        const ds = getRunningExpressApp().AppDataSource
        const previous = requireNoDraft ? await manager.getRepository(ChatFlow).findOneBy({ id: flow.id, workspaceId }) : null
        const updatedDate = new Date()
        const qb = manager.createQueryBuilder().update(ChatFlow).set(rowPatch(flow, updatedDate, workspaceId))
        qb.where(`${quote(ds, 'id')} = :id`, { id: flow.id })
        qb.andWhere(`${quote(ds, 'workspaceId')} = :workspaceId`, { workspaceId })
        qb.andWhere(`${quote(ds, 'cliUnpublished')} = :published`, { published: false })
        if (expectedType == null) qb.andWhere(`${quote(ds, 'type')} IS NULL`)
        else qb.andWhere(`${quote(ds, 'type')} = :expectedType`, { expectedType })
        if (expectedFlowData !== undefined) qb.andWhere(`${quote(ds, 'flowData')} = :expectedFlowData`, { expectedFlowData })
        if (requireNoDraft) qb.andWhere(noDraftClause(ds))
        const result = await qb.execute()
        if (!result.affected) {
            if (requireNoDraft) {
                const state = await manager.getRepository(FlowVersionState).findOneBy({ chatflowId: flow.id })
                if (state?.draftFlowData) throw new AppError(StatusCodes.CONFLICT, TYPE_CONFLICT)
            }
            throw new AppError(StatusCodes.CONFLICT, conflictMessage)
        }
        const saved = await manager.getRepository(ChatFlow).findOneByOrFail({ id: flow.id, workspaceId })
        if (requireNoDraft) await reconcileLegacyBoundTypeChange(manager, saved, expectedType as ChatFlow['type'], previous?.name)
        return Object.assign(new ChatFlow(), flow, saved, { updatedDate, workspaceId })
    }
    // The draft row and this type change share the chatflow row lock, so one commits before the other checks.
    if (requireNoDraft)
        return withAccessKeyWrite(() =>
            withChatflowLock(flow.id, (manager) => {
                const ds = getRunningExpressApp().AppDataSource
                // SQLite's per-flow lock serializes draft writers but does not open a transaction.
                return ['sqlite', 'better-sqlite3'].includes(ds.options?.type) ? ds.transaction(write) : write(manager)
            })
        )
    return inTransaction(write)
}

async function restoreDocumentStoreUsage(chatflowId: string, workspaceId: string): Promise<void> {
    try {
        const live = await getRunningExpressApp().AppDataSource.getRepository(ChatFlow).findOneBy({ id: chatflowId, workspaceId })
        if (live) await _checkAndUpdateDocumentStoreUsage(live, workspaceId)
    } catch (error) {
        logger.warn(`[server]: Could not restore document store usage for ${chatflowId}: ${getErrorMessage(error)}`)
    }
}

const updateChatflow = async (
    chatflow: ChatFlow,
    updateChatFlow: ChatFlow,
    orgId: string,
    workspaceId: string,
    subscriptionId: string,
    options: UpdateChatflowOptions = {}
): Promise<any> => {
    const appServer = getRunningExpressApp()
    assertPublishedFlow(chatflow)
    chatflow = withoutFlowRevision(chatflow)
    updateChatFlow = withoutFlowRevision(updateChatFlow)
    if ('cliUnpublished' in updateChatFlow) {
        updateChatFlow = { ...updateChatFlow }
        Reflect.deleteProperty(updateChatFlow, 'cliUnpublished')
    }
    if (updateChatFlow.apiAccessMode !== undefined && !['public', 'private'].includes(updateChatFlow.apiAccessMode || ''))
        throw new AppError(400, 'Invalid API access mode.')
    if (updateChatFlow.apikeyid && updateChatFlow.apikeyid !== chatflow.apikeyid && updateChatFlow.apiAccessMode === undefined)
        updateChatFlow.apiAccessMode = 'private'
    const rebinding = updateChatFlow.apikeyid !== undefined && (updateChatFlow.apikeyid ?? null) !== (chatflow.apikeyid ?? null)
    const managedLiveSave =
        typeof updateChatFlow.flowData === 'string' &&
        (hasManagedQueryLab(chatflow.flowData) || hasManagedQueryLab(updateChatFlow.flowData))
    if (managedLiveSave && rebinding) throw new AppError(400, 'Change API access separately from a managed Query Lab canvas.')
    const requestedType = typeof updateChatFlow.type === 'string' ? updateChatFlow.type : chatflow.type
    const typeChanging = (requestedType || 'CHATFLOW') !== (chatflow.type || 'CHATFLOW')
    const conditional = options.expectedFlowData !== undefined || typeChanging
    if ((rebinding || updateChatFlow.apiAccessMode !== undefined) && conditional)
        throw new AppError(400, 'Change API access separately from canvas restoration or type changes.')
    if (typeof updateChatFlow.flowData === 'string') updateChatFlow.flowData = stampNodePack(updateChatFlow.flowData)
    if (managedLiveSave) assertQueryLabGraphTransition(chatflow.flowData, updateChatFlow.flowData)
    if (managedLiveSave) await assertQueryLabCredentialVersions(updateChatFlow.flowData, workspaceId)
    if (updateChatFlow.flowData && containsBase64File(updateChatFlow)) {
        updateChatFlow.flowData = stampNodePack(
            await updateFlowDataWithFilePaths(
                chatflow.id,
                updateChatFlow.flowData,
                orgId,
                workspaceId,
                subscriptionId,
                appServer.usageCacheManager
            )
        )
    }
    if (updateChatFlow.type || updateChatFlow.type === '') {
        validateChatflowType(updateChatFlow.type)
    } else {
        updateChatFlow.type = chatflow.type
    }
    // A draft holds a canvas of the flow's current type. Changing the type under an open draft (through the API,
    // Restore or Roll back) would let Publish store that canvas as the wrong kind of flow, so it waits.
    if (
        (updateChatFlow.type || 'CHATFLOW') !== (chatflow.type || 'CHATFLOW') &&
        (await flowDraftsService.getState(chatflow.id))?.draftFlowData
    ) {
        throw new AppError(StatusCodes.CONFLICT, TYPE_CONFLICT)
    }
    if (updateChatFlow.chatbotConfig) {
        try {
            const parsed = JSON.parse(updateChatFlow.chatbotConfig) as ICommonObject
            if (parsed?.fullFileUpload?.allowedUploadFileTypes !== undefined) {
                const current = parsed.fullFileUpload.allowedUploadFileTypes
                const sanitized = sanitizeAllowedUploadMimeTypesFromConfig(typeof current === 'string' ? current : String(current ?? ''))
                parsed.fullFileUpload.allowedUploadFileTypes = sanitized
                updateChatFlow.chatbotConfig = JSON.stringify(parsed)
            }
        } catch (error) {
            const message = getErrorMessage(error)
            logger.error(`[server]: Invalid chatbotConfig JSON in updateChatflow: ${message}`)
            throw new AppError(StatusCodes.BAD_REQUEST, `Invalid chatbotConfig: ${message}`)
        }
    }
    const resultingIsPublic = updateChatFlow.isPublic !== undefined ? Boolean(updateChatFlow.isPublic) : Boolean(chatflow.isPublic)
    const protectedChatbotConfig = preserveStoredQueryLab(chatflow.chatbotConfig, updateChatFlow.chatbotConfig)
    const nextChatbotConfig = applyPublicLockConfig({
        existingChatbotConfig: chatflow.chatbotConfig,
        incomingChatbotConfig: protectedChatbotConfig,
        makePublic: resultingIsPublic,
        passwordInput: options.publicPassword
    })
    if (nextChatbotConfig !== undefined) {
        updateChatFlow.chatbotConfig = nextChatbotConfig
    }
    // merge writes into chatflow, so the type the row has now is read first: the type check and the conditional
    // write compare against the stored row, not the merged one.
    const storedType = chatflow.type
    const previousRow = Object.assign(new ChatFlow(), chatflow)
    const newDbChatflow = appServer.AppDataSource.getRepository(ChatFlow).merge(chatflow, updateChatFlow)
    newDbChatflow.workspaceId = workspaceId // defense-in-depth: use trusted param, not chatflow.workspaceId (merge mutates in-place)
    const skipHarnessSync = await validateHarnessCanvas(newDbChatflow, options.caller)
    // The caller's list applies when the canvas changes or the flow is rebound to another key (or to none), because the
    // stored cards then run under a different key. Another field alone, such as the category, does not need it.
    await validateReferencedHarnesses(newDbChatflow, options.caller, updateChatFlow.flowData !== undefined || rebinding)
    await validateEtlCanvas(newDbChatflow)
    let dbResponse: ChatFlow
    // Publish writes the canvas only. Putting a version Live also writes the name and type, still conditional
    // on the canvas that was checked. A type change is conditional on there being no draft.
    const canvasOnly = options.expectedFlowData !== undefined && !typeChanging && updateChatFlow.name == null
    // Document store usage is updated before the save on both paths, so a later save's update always lands last,
    // as between two ordinary saves.
    await _checkAndUpdateDocumentStoreUsage(newDbChatflow, workspaceId)
    try {
        if (managedLiveSave) {
            dbResponse = await saveManagedLiveRevision(chatflow.id, workspaceId, newDbChatflow, options.expectedLiveUpdatedDate)
        } else if (canvasOnly) {
            dbResponse = await saveIfLiveUnchanged(newDbChatflow, workspaceId, options.expectedFlowData as string, storedType)
        } else if (conditional) {
            dbResponse = await saveIfRowUnchanged(
                newDbChatflow,
                workspaceId,
                storedType,
                typeChanging,
                options.expectedFlowData,
                options.versionRecord?.kind === 'publish' ? PUBLISH_CONFLICT : SAVE_CONFLICT
            )
        } else {
            dbResponse = rebinding
                ? await saveLegacyBoundFlow(appServer.AppDataSource, newDbChatflow, previousRow)
                : await saveFlowPreservingAccess(appServer.AppDataSource, newDbChatflow, previousRow, updateChatFlow.apiAccessMode)
        }
    } catch (error) {
        if (conditional) await restoreDocumentStoreUsage(chatflow.id, workspaceId)
        throw error
    }
    dbResponse = withoutFlowRevision(dbResponse)
    // The name was checked before the write. If the sync still fails, this puts the stored row back.
    await keepHarnessCanvas(
        dbResponse,
        options.caller,
        async () => {
            if (rebinding) await saveLegacyBoundFlow(appServer.AppDataSource, previousRow, dbResponse)
            else
                await saveFlowPreservingAccess(
                    appServer.AppDataSource,
                    previousRow,
                    dbResponse,
                    updateChatFlow.apiAccessMode !== undefined ? previousRow.apiAccessMode || 'private' : undefined
                )
            await restoreDocumentStoreUsage(chatflow.id, workspaceId)
        },
        skipHarnessSync
    )
    // Queued at the save so history keeps database save order.
    const recorded = flowVersionsService.recordFlowVersion(dbResponse, {
        ...(options.versionRecord || {}),
        ...(options.actor ? { author: options.actor } : {})
    })
    options.onVersionQueued?.(recorded)
    if (flowVersionsService.usesPostgresHistory()) await recorded
    // Live update only. A draft save does not come through here.
    await auditPinnedQuerySave({
        flowId: dbResponse.id,
        organizationId: orgId,
        workspaceId,
        actor: options.actor,
        previousFlowData: previousRow.flowData,
        nextFlowData: dbResponse.flowData
    })

    // Check if the flow is agentflow and if it has a schedule node, if yes then notify the beat to sync the schedule
    if (dbResponse.type === EnumChatflowType.AGENTFLOW) {
        const flowData = dbResponse.flowData
        const parsedFlowData: IReactFlowObject = JSON.parse(flowData)
        const nodes = (parsedFlowData.nodes || []).filter((node) => node.data.name !== 'stickyNoteAgentflow')
        const startNode = nodes.find((node) => node.data.name === 'startAgentflow')
        const startInputType = startNode?.data?.inputs?.startInputType as StartInputType | undefined
        if (startInputType === 'scheduleInput') {
            const scheduleInputMode = startNode?.data?.inputs?.scheduleInputMode as ScheduleInputMode | undefined
            if (!scheduleInputMode) {
                throw new AppError(
                    StatusCodes.BAD_REQUEST,
                    'Schedule Input Mode is required on the Start node when Start Input Type is Schedule.'
                )
            }
            const resolvedCron = scheduleService.resolveScheduleCron(startNode?.data?.inputs || {})
            const scheduleTimezone = startNode?.data?.inputs?.scheduleTimezone || 'UTC'
            const scheduleDefaultInput = startNode?.data?.inputs?.scheduleDefaultInput || ''
            const scheduleFormDefaultsRaw = startNode?.data?.inputs?.scheduleFormDefaults
            const scheduleFormDefaults =
                scheduleInputMode === 'form'
                    ? typeof scheduleFormDefaultsRaw === 'string'
                        ? scheduleFormDefaultsRaw
                        : JSON.stringify(scheduleFormDefaultsRaw ?? {})
                    : undefined
            const scheduleEndDate = startNode?.data?.inputs?.scheduleEndDate ? new Date(startNode.data.inputs.scheduleEndDate) : undefined
            const canEnable = scheduleService.canScheduleEnable(startNode?.data?.inputs ?? {})
            const record = await scheduleService.createOrUpdateSchedule({
                triggerType: ScheduleTriggerType.AGENTFLOW,
                targetId: dbResponse.id,
                nodeId: startNode?.id,
                cronExpression: resolvedCron.cronExpression || '',
                timezone: scheduleTimezone,
                enabled: canEnable === false ? false : undefined, // automatically disable schedule if it cannot be enabled; otherwise preserve the existing enabled value
                scheduleInputMode,
                defaultInput: scheduleInputMode === 'text' ? scheduleDefaultInput : '',
                defaultForm: scheduleFormDefaults,
                workspaceId,
                endDate: scheduleEndDate
            })
            if (record.enabled) {
                // Notify the beat to sync the (enabled) schedule
                await ScheduleBeat.getInstance().onScheduleChanged(record.id, 'upsert')
            } else {
                // Schedule is disabled; ensure any existing scheduled job is removed
                await ScheduleBeat.getInstance().onScheduleChanged(record.id, 'delete')
            }
        } else {
            // If the start node is not scheduleInput, then we need to delete the existing schedule if it exists
            const existingRecord = await scheduleService.deleteScheduleForTarget(dbResponse.id, ScheduleTriggerType.AGENTFLOW, workspaceId)
            if (existingRecord) {
                await ScheduleBeat.getInstance().onScheduleChanged(existingRecord.id, 'delete')
            }
        }
    }

    await syncEtlCanvas(dbResponse)
    return dbResponse
}

async function deleteChatflowRow(id: string) {
    await inTransaction(async (manager) => {
        await manager.getRepository(ChatFlow).delete({ id })
    })
}

// Sync after the row is written. A failure removes a new row, or puts an updated row back, before the error returns.
async function keepHarnessCanvas(
    chatflow: ChatFlow,
    caller: IHarnessCaller | undefined,
    undo: () => Promise<void>,
    skipHarnessSync = false
) {
    if (skipHarnessSync) return
    try {
        await syncHarnessCanvas(chatflow, caller)
    } catch (error) {
        try {
            await undo()
        } catch (undoError) {
            logger.warn(`[harness] chatflow ${chatflow.id} could not be restored: ${getErrorMessage(undoError)}`)
        }
        throw error
    }
}

async function validateEtlCanvas(chatflow: ChatFlow) {
    if (chatflow.type !== EnumChatflowType.ETL) return
    await etlService.validatePipelineFlow(chatflow)
}

async function syncEtlCanvas(chatflow: ChatFlow) {
    if (chatflow.type !== EnumChatflowType.ETL) return
    await etlService.syncPipelineFromFlow(chatflow)
}

// Every harness the canvas names, at any depth: Harness cards, an Agent's harness tool, and any other harnessName.
// Each has to be in this flow's team. Every save path comes through here (create, Import JSON, update, Publish, Roll back,
// Restore), so it is also where the caller's list is enforced: an API key needs each name on its own list, and a save
// with no caller cannot name a harness at all. `checkKeyList: false` is an update that leaves the canvas and its key alone.
export async function validateReferencedHarnesses(
    chatflow: Pick<ChatFlow, 'flowData' | 'workspaceId'>,
    caller: IHarnessCaller | undefined,
    checkKeyList = true
) {
    if (checkKeyList) assertHarnessReferencesWellFormed(chatflow.flowData)
    const names = referencedHarnessNames(chatflow.flowData)
    if (!names.length) return
    if (checkKeyList) assertCallerMayUseHarnesses(caller, names)
    for (const name of names) {
        if (name === INVALID_HARNESS_REFERENCE) continue
        await harnessesService.assertNameAvailable(name, chatflow.workspaceId)
    }
}

async function validateHarnessCanvas(chatflow: ChatFlow, caller: IHarnessCaller | undefined): Promise<boolean> {
    if (chatflow.type !== EnumChatflowType.HARNESS) return false
    // Before any insert or update, so a refused key leaves no row behind. The sync checks the same caller again.
    assertCallerMayUseHarnesses(caller, [chatflow.name])
    const engine = await loadHarnessSync()
    // An empty canvas is how a new incomplete harness is stored as draft-only Live before it can run.
    // The id is still checked, and no harness file is written. If a harness file already exists, emptying
    // Live is refused so a rejected Publish leaves the prior Live unchanged.
    if (engine.harnessCanvasIsPlaceholder(chatflow.flowData)) {
        await assertPlaceholderHarnessName(chatflow, engine)
        return true
    }
    // The roster is read first so a new name is checked for leftovers under every profile name it compiles into;
    // a bad flow still answers only after the name check.
    let roster: { specialists?: Array<{ name?: unknown }> } | null = null
    let rosterError: unknown = null
    try {
        roster = engine.rosterFromFlow({
            name: chatflow.name,
            chatflowId: chatflow.id,
            flowData: chatflow.flowData,
            workspaceId: chatflow.workspaceId,
            componentNodes: getRunningExpressApp().nodesPool.componentNodes
        })
    } catch (error) {
        rosterError = error
    }
    // Before any insert or update. A name owned by another team is 409 and the canvas is not written.
    // Under the same locks as every save: what it claims or clears cannot interleave with another save's check.
    // A flow whose roster cannot be built gets the name check only, which claims and clears nothing.
    await harnessesService.withNameLock(chatflow.name, () =>
        harnessesService.withProfileLock(() =>
            harnessesService.assertNameAvailable(chatflow.name, chatflow.workspaceId, {
                claiming: true,
                readOnly: Boolean(rosterError),
                record: roster
            })
        )
    )
    if (rosterError) throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(rosterError))
    return false
}

// An empty canvas is stored before it can run. The name is still checked, including a file that has no team,
// and nothing is claimed or written. Publish sends the real canvas through the roster write.
async function assertPlaceholderHarnessName(
    chatflow: ChatFlow,
    engine: {
        assertSavedHarnessName: (name: string) => void
        harnessCanvasCanWaitForRoster: (flow: { name: string; flowData: string }) => boolean
    }
) {
    try {
        engine.assertSavedHarnessName(chatflow.name)
    } catch (error) {
        throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(error))
    }
    const where: FindOptionsWhere<ChatFlow> = {
        name: chatflow.name,
        workspaceId: chatflow.workspaceId,
        type: EnumChatflowType.HARNESS
    }
    if (chatflow.id) where.id = Not(chatflow.id)
    const canvas = await getRunningExpressApp().AppDataSource.getRepository(ChatFlow).findOneBy(where)
    if (canvas) {
        throw new AppError(
            StatusCodes.CONFLICT,
            `Harness name "${chatflow.name}" is already used by another agent team. Choose a different name.`
        )
    }
    await harnessesService.withNameLock(chatflow.name, () =>
        harnessesService.withProfileLock(async () => {
            await harnessesService.assertNameAvailable(chatflow.name, chatflow.workspaceId, {
                claiming: true,
                readOnly: true,
                record: { chatflowId: chatflow.id }
            })
            if (!engine.harnessCanvasCanWaitForRoster({ name: chatflow.name, flowData: chatflow.flowData })) {
                throw new AppError(
                    StatusCodes.BAD_REQUEST,
                    'This harness is not ready to go Live. Keep editing the draft until the roster can run. Live stays as it is.'
                )
            }
        })
    )
}

export async function syncHarnessCanvas(chatflow: ChatFlow, caller: IHarnessCaller | undefined) {
    if (chatflow.type !== EnumChatflowType.HARNESS) return
    const engine = await loadHarnessSync()
    // The placeholder row has no roster. Writing it would fail the credential and name checks and delete the canvas.
    // The name check still runs: a file with no team, or one owned by another team, is refused and left unchanged.
    if (engine.harnessCanvasIsPlaceholder(chatflow.flowData)) {
        await assertPlaceholderHarnessName(chatflow, engine)
        return
    }
    const appServer = getRunningExpressApp()
    const componentNodes = appServer.nodesPool.componentNodes
    let orgId: string | undefined
    try {
        orgId = await orgIdForWorkspace(chatflow.workspaceId)
    } catch (error) {
        logger.warn(`[harness] workspace org lookup failed: ${getErrorMessage(error)}`)
    }
    try {
        // A record deleted while this sync waited for the name is a new claim: what the delete left (profiles whose
        // runtime did not stop, their workspaces) is cleared for every profile name this roster compiles into, under the
        // same lock as the write, or the save is refused.
        let roster: { specialists?: Array<{ name?: unknown }> } | null = null
        try {
            roster = engine.rosterFromFlow({
                name: chatflow.name,
                chatflowId: chatflow.id,
                flowData: chatflow.flowData,
                workspaceId: chatflow.workspaceId,
                componentNodes
            })
        } catch {
            // The sync below reports a roster that cannot be built.
        }
        // The name check and the record write hold the name, so a pending delete of the same name cannot interleave.
        // A name that already belongs to another team, or one a pending delete still holds, is refused before the write.
        await harnessesService.syncUnderNameLock(chatflow.name, chatflow.workspaceId, roster, async () => {
            // Warnings are logged by the harness sync. The chatflow response has no warnings field.
            await engine.syncHarnessFromFlow({
                name: chatflow.name,
                chatflowId: chatflow.id,
                flowData: chatflow.flowData,
                workspaceId: chatflow.workspaceId,
                caller,
                componentNodes,
                flowOptions: {
                    appDataSource: appServer.AppDataSource,
                    databaseEntities,
                    logger,
                    componentNodes,
                    chatflowid: chatflow.id,
                    workspaceId: chatflow.workspaceId || undefined,
                    orgId,
                    baseURL: process.env.CUTTLELY_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`,
                    cachePool: appServer.cachePool
                }
            })
        })
    } catch (error) {
        if (error instanceof AppError) throw error
        const code = (error as { code?: string })?.code
        if (code === 'name_clash') throw new AppError(StatusCodes.CONFLICT, getErrorMessage(error))
        if (code === 'caller_required' || code === 'key_not_allowed') throw new AppError(StatusCodes.FORBIDDEN, getErrorMessage(error))
        throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(error))
    }
}

async function loadHarnessSync() {
    return loadHarness('sync-from-flow.mjs')
}

// Get specific chatflow chatbotConfig via id (PUBLIC endpoint, used to retrieve config for embedded chat).
// Any existing chatflow answers with the display fields the chat widget reads and the upload/speech flags
// computed here. It never carries the flow graph or other saved settings.
const getSinglePublicChatbotConfig = async (chatflowId: string): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()
        const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow).findOneBy({
            id: chatflowId
        })
        if (!dbResponse || dbResponse.cliUnpublished) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
        }
        const uploadsConfig = await utilGetUploadsConfig(chatflowId)
        // Public clients need the resolved default when this flow has no saved display settings.
        try {
            const parsedConfig = dbResponse.chatbotConfig ? JSON.parse(dbResponse.chatbotConfig) : {}
            const ttsConfig = typeof dbResponse.textToSpeech === 'string' ? JSON.parse(dbResponse.textToSpeech) : dbResponse.textToSpeech

            let isTTSEnabled = false
            if (ttsConfig) {
                Object.keys(ttsConfig).forEach((provider) => {
                    if (provider !== 'none' && ttsConfig?.[provider]?.status) {
                        isTTSEnabled = true
                    }
                })
            }
            return {
                ...publicChatbotDisplayConfig(parsedConfig),
                showToolEvents: { status: resolveShowToolEvents(parsedConfig, dbResponse.type) },
                uploads: uploadsConfig,
                isTTSEnabled
            }
        } catch (e) {
            throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error parsing Chatbot Config for Chatflow ${chatflowId}`)
        }
    } catch (error) {
        if (error instanceof AppError && error.statusCode === StatusCodes.NOT_FOUND) throw error
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.getSinglePublicChatbotConfig - ${getErrorMessage(error)}`
        )
    }
}

const _checkAndUpdateDocumentStoreUsage = async (chatflow: ChatFlow, workspaceId?: string) => {
    const parsedFlowData: IReactFlowObject = JSON.parse(chatflow.flowData)
    const nodes = parsedFlowData.nodes
    // from the nodes array find if there is a node with name == documentStore)
    const node = nodes.length > 0 && nodes.find((node) => node.data.name === 'documentStore')
    if (!node || !node.data || !node.data.inputs || node.data.inputs['selectedStore'] === undefined) {
        await documentStoreService.updateDocumentStoreUsage(chatflow.id, undefined, workspaceId)
    } else {
        await documentStoreService.updateDocumentStoreUsage(chatflow.id, node.data.inputs['selectedStore'], workspaceId)
    }
}

const checkIfChatflowHasChanged = async (chatflowId: string, lastUpdatedDateTime: string, workspaceId: string): Promise<any> => {
    try {
        const chatflow = await getChatflowByIdForWorkspace(chatflowId, workspaceId)
        if (!chatflow) {
            throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
        }
        return { hasChanged: chatflow.updatedDate.toISOString() !== lastUpdatedDateTime }
    } catch (error) {
        if (error instanceof AppError) {
            throw error
        }
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Error: chatflowsService.checkIfChatflowHasChanged - ${getErrorMessage(error)}`
        )
    }
}

const setWebhookSecret = async (chatflowId: string, workspaceId: string): Promise<{ webhookSecret: string }> => {
    try {
        const appServer = getRunningExpressApp()
        const repo = appServer.AppDataSource.getRepository(ChatFlow)
        const chatflow = await repo.findOne({ where: { id: chatflowId, workspaceId } })
        if (!chatflow) throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
        assertPublishedFlow(chatflow)
        const plaintext = randomBytes(32).toString('hex')
        chatflow.webhookSecret = await encryptCredentialData({ secret: plaintext }, ['chat-webhook', chatflowId])
        chatflow.webhookSecretConfigured = true
        const result = await repo.update(
            { id: chatflowId, workspaceId, cliUnpublished: false },
            { webhookSecret: chatflow.webhookSecret, webhookSecretConfigured: chatflow.webhookSecretConfigured }
        )
        if (!result.affected) throw new AppError(409, 'Flow changed. Reload before saving.')
        return { webhookSecret: plaintext }
    } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.setWebhookSecret - ${getErrorMessage(error)}`)
    }
}

const clearWebhookSecret = async (chatflowId: string, workspaceId: string): Promise<void> => {
    try {
        const appServer = getRunningExpressApp()
        const repo = appServer.AppDataSource.getRepository(ChatFlow)
        const chatflow = await repo.findOne({ where: { id: chatflowId, workspaceId } })
        if (!chatflow) throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
        assertPublishedFlow(chatflow)
        chatflow.webhookSecret = null
        chatflow.webhookSecretConfigured = false
        await repo.update(
            { id: chatflowId, workspaceId, cliUnpublished: false },
            { webhookSecret: chatflow.webhookSecret, webhookSecretConfigured: chatflow.webhookSecretConfigured }
        )
    } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.clearWebhookSecret - ${getErrorMessage(error)}`)
    }
}

const getWebhookSecret = async (chatflowId: string, workspaceId: string): Promise<string | null> => {
    try {
        const appServer = getRunningExpressApp()
        const dbResponse = await appServer.AppDataSource.getRepository(ChatFlow)
            .createQueryBuilder('chatflow')
            .select('chatflow.webhookSecret')
            .where('chatflow.id = :id', { id: chatflowId })
            .andWhere('chatflow.workspaceId = :workspaceId', { workspaceId })
            .getOne()
        const stored = dbResponse?.webhookSecret
        if (!stored) return null
        const decrypted = await decryptCredentialData(stored, undefined, undefined, ['chat-webhook', chatflowId])
        return (decrypted?.secret as string | undefined) ?? null
    } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: chatflowsService.getWebhookSecret - ${getErrorMessage(error)}`)
    }
}

export default {
    assertChatflowIdsInWorkspace,
    checkIfChatflowIsValidForStreaming,
    checkIfChatflowIsValidForUploads,
    deleteChatflow,
    getAllChatflows,
    getAllChatflowsCount,
    getChatflowByApiKey,
    getChatflowById,
    getChatflowByIdForWorkspace,
    saveChatflow,
    updateChatflow,
    recordPinnedQueryTest,
    getSinglePublicChatbotConfig,
    checkIfChatflowHasChanged,
    getAllChatflowsCountByOrganization,
    setWebhookSecret,
    clearWebhookSecret,
    getWebhookSecret
}

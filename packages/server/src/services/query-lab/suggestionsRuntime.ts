import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { resolveTeamAccess } from '../../identity/rbac'
import { safeRecordAudit } from '../../identity/auditLog'
import chatflowsService from '../chatflows'
import flowDraftsService from '../flow-drafts'
import { loadQueryLabCatalogSnapshotForSuggestions } from './catalog'
import { acquireQueryLabLease } from './rateLimit'
import { queryLabAuditDetail } from './audit'
import { QueryLabError as CoreQueryLabError } from './types'
import { QueryLabError } from './suggestionTypes'
import { SuggestionDeps } from './suggestions'

function toSuggestionError(error: unknown, requestId: string): QueryLabError {
    if (error instanceof QueryLabError) return error
    if (error instanceof CoreQueryLabError) {
        const code =
            error.code === 'QL_ADMISSION_UNAVAILABLE'
                ? 'QL_LIMITER_UNAVAILABLE'
                : error.code === 'QL_BUSY'
                ? 'QL_BUSY'
                : error.code === 'QL_NOT_FOUND'
                ? 'QL_NOT_FOUND'
                : error.code === 'QL_CREDENTIAL_CHANGED'
                ? 'QL_CREDENTIAL_CHANGED'
                : 'QL_CATALOG_STALE'
        return new QueryLabError(error.statusCode, code, error.message, {
            requestId,
            retryable: error.retryable,
            retryAfterSeconds: code === 'QL_BUSY' || code === 'QL_LIMITER_UNAVAILABLE' ? 2 : undefined
        })
    }
    return new QueryLabError(500, 'QL_MODEL_UNAVAILABLE', 'Unable to complete Query Lab suggestion request.', {
        requestId,
        retryable: true
    })
}

export function createProductionSuggestionDeps(): SuggestionDeps {
    return {
        getChatflowByIdForWorkspace: async (chatflowId, workspaceId) => {
            const flow = await chatflowsService.getChatflowByIdForWorkspace(chatflowId, workspaceId)
            return flow || null
        },
        resolveFlowData: async (flow) => {
            const status = await flowDraftsService.getDraftStatus(flow as any)
            const flowData = await flowDraftsService.flowDataForTestChat(flow as any)
            return { flowData, draftHash: status.draft?.hash ?? null }
        },
        hasWorkspacePermissions: async (actor, flow) => {
            if (!actor.userId || !actor.workspaceId || flow.workspaceId !== actor.workspaceId) return false
            const access = await resolveTeamAccess(actor.userId, actor.workspaceId)
            if (access.owner) return true
            if (!access.permissions) return false
            return ['chatflows:view', 'chatflows:update', 'credentials:view'].every((permission) =>
                access.permissions!.includes(permission)
            )
        },
        loadCatalogSnapshot: async (input) => {
            try {
                return await loadQueryLabCatalogSnapshotForSuggestions({
                    chatflowId: input.chatflowId,
                    workspaceId: input.workspaceId,
                    nodeId: input.nodeId,
                    credentialId: input.credentialId,
                    catalogId: input.catalogId,
                    actorKey: input.requestId
                })
            } catch (error) {
                throw toSuggestionError(error, input.requestId)
            }
        },
        limiter: {
            acquire: async ({ workspaceId, actorKey, chatflowId, requestId }) => {
                try {
                    const lease = await acquireQueryLabLease(getRunningExpressApp().AppDataSource, {
                        workspaceId,
                        actorKey: actorKey.startsWith('user:') ? actorKey : `user:${actorKey}`,
                        chatflowId,
                        kind: 'model',
                        workspaceCap: 4,
                        processCap: 4,
                        actorHarnessCap: 1
                    })
                    return { release: lease.release }
                } catch (error) {
                    throw toSuggestionError(error, requestId)
                }
            }
        },
        onAudit: async (event) => {
            if (!event.organizationId) return
            const { applicationSql } = await import('../../identity/production')
            await safeRecordAudit(applicationSql(), {
                type: 'query_lab_access',
                organizationId: event.organizationId,
                workspaceId: event.workspaceId,
                userId: event.userId,
                actorId: event.userId,
                summary: `Query Lab ${event.action}`,
                detail: queryLabAuditDetail({
                    chatflowId: event.chatflowId,
                    action: event.action,
                    revision: event.configRevision ?? null,
                    count: event.suggestionCount ?? event.candidateCount ?? null,
                    reason: event.reasonCode
                })
            })
        }
    }
}

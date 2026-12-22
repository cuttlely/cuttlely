import crypto from 'crypto'
import { NextFunction, Request, Response } from 'express'
import { QueryLabError, safeLogSummary } from '../../services/query-lab/suggestionTypes'
import { suggestQueryLabRelations, SuggestionActor, SuggestionDeps } from '../../services/query-lab/suggestions'

export interface SuggestionControllerLogger {
    error: (summary: { code: string; statusCode: number; requestId: string; retryable: boolean }) => void
}

function extractInteractiveActor(req: Request, requestId: string): SuggestionActor {
    const anyReq = req as any
    // API-key callers (legacy, scoped, or CLI keys) are explicitly denied (§5.2).
    if (anyReq.apiKey || anyReq.authType === 'apiKey' || anyReq.isApiKey === true) {
        throw new QueryLabError(403, 'QL_FORBIDDEN', 'Sign in to use Query Lab.', { requestId })
    }
    const user = anyReq.user
    if (!user || typeof user.id !== 'string' || !user.id) {
        throw new QueryLabError(401, 'QL_FORBIDDEN', 'Authentication required.', { requestId })
    }
    const workspaceId =
        typeof user.activeWorkspaceId === 'string' && user.activeWorkspaceId
            ? user.activeWorkspaceId
            : typeof anyReq.workspaceId === 'string' && anyReq.workspaceId
            ? anyReq.workspaceId
            : ''
    if (!workspaceId) {
        throw new QueryLabError(403, 'QL_FORBIDDEN', 'An active workspace is required to use Query Lab.', { requestId })
    }
    return {
        userId: user.id,
        workspaceId,
        organizationId: typeof user.activeOrganizationId === 'string' ? user.activeOrganizationId : undefined
    }
}

export function createQueryLabSuggestionsController(deps: SuggestionDeps, logger?: SuggestionControllerLogger) {
    return {
        suggest: async (req: Request, res: Response, _next: NextFunction) => {
            const requestId =
                typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
                    ? req.headers['x-request-id'].trim().slice(0, 120)
                    : crypto.randomUUID()

            const abortController = new AbortController()
            const onDisconnect = () => {
                if (!res.writableEnded) {
                    abortController.abort(new Error('client_disconnected'))
                }
            }
            res.on('close', onDisconnect)
            req.on('aborted', onDisconnect)

            try {
                const actor = extractInteractiveActor(req, requestId)
                const chatflowId = typeof req.params?.chatflowId === 'string' ? req.params.chatflowId.trim() : ''
                if (!chatflowId) {
                    throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Missing chatflowId parameter.', { requestId })
                }

                const result = await suggestQueryLabRelations({
                    chatflowId,
                    actor,
                    body: req.body,
                    deps,
                    signal: abortController.signal,
                    requestId
                })
                return res.status(200).json(result)
            } catch (error) {
                const qlError =
                    error instanceof QueryLabError
                        ? error
                        : new QueryLabError(500, 'QL_MODEL_UNAVAILABLE', 'Unable to complete Query Lab suggestion request.', {
                              requestId,
                              retryable: true
                          })
                logger?.error(safeLogSummary(qlError, requestId))
                if (qlError.retryAfterSeconds) {
                    res.setHeader('Retry-After', String(qlError.retryAfterSeconds))
                }
                return res.status(qlError.statusCode).json(qlError.toFailure())
            } finally {
                res.off('close', onDisconnect)
                req.off('aborted', onDisconnect)
            }
        }
    }
}

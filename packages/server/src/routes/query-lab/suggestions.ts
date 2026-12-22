import crypto from 'crypto'
import express, { NextFunction, Request, RequestHandler, Response } from 'express'
import { requirePermission } from '../../identity/rbac'
import { requireHarnessCanvasAccess } from '../../services/harnesses/apiAccess'
import { QueryLabError, safeLogSummary } from '../../services/query-lab/suggestionTypes'
import { SuggestionDeps } from '../../services/query-lab/suggestions'
import { createQueryLabSuggestionsController, SuggestionControllerLogger } from '../../controllers/query-lab/suggestions'

/**
 * Interactive-only guard for Query Lab (§5.2):
 * Rejects unauthenticated requests (401) and API-key callers (403 "Sign in to use Query Lab.").
 */
export function requireInteractiveQueryLabUser(req: Request, res: Response, next: NextFunction) {
    const anyReq = req as any
    const requestId =
        typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
            ? req.headers['x-request-id'].trim().slice(0, 120)
            : crypto.randomUUID()

    if (anyReq.apiKey || anyReq.authType === 'apiKey' || anyReq.isApiKey === true || Boolean(anyReq.user?.apiKeyId)) {
        const err = new QueryLabError(403, 'QL_FORBIDDEN', 'Sign in to use Query Lab.', { requestId })
        return res.status(403).json(err.toFailure())
    }
    if (!anyReq.user || typeof anyReq.user.id !== 'string' || !anyReq.user.id) {
        return res.status(401).json({ message: 'Authentication required.' })
    }
    return next()
}

export interface CreateSuggestionsRouterOptions {
    deps: SuggestionDeps
    logger?: SuggestionControllerLogger
    /** Optional middleware override for isolated unit/route tests. */
    authMiddleware?: RequestHandler[]
}

/**
 * Clean Express sub-router for POST /:chatflowId/suggestions (§5.1, §5.2, §5.3).
 * Mount into PR 1's packages/server/src/routes/query-lab/index.ts via:
 *   router.use(createQueryLabSuggestionsRouter({ deps }))
 */
export function createQueryLabSuggestionsRouter(options: CreateSuggestionsRouterOptions) {
    const router = express.Router()
    const controller = createQueryLabSuggestionsController(options.deps, options.logger)

    const authChain: RequestHandler[] = options.authMiddleware ?? [
        requireInteractiveQueryLabUser,
        requirePermission('chatflows:view', 'chatflows:update', 'credentials:view'),
        requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false, draft: true })
    ]

    router.post('/:chatflowId/suggestions', ...authChain, express.json({ limit: '2mb' }), controller.suggest)

    // Convert JSON parse / payload-too-large errors from express.json into safe QueryLabFailure envelopes.
    router.use((err: any, req: Request, res: Response, _next: NextFunction) => {
        const requestId =
            typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
                ? req.headers['x-request-id'].trim().slice(0, 120)
                : crypto.randomUUID()
        const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413
        const isSyntax = err instanceof SyntaxError && (err as any)?.status === 400
        const qlErr = isTooLarge
            ? new QueryLabError(413, 'QL_PAYLOAD_TOO_LARGE', 'Request payload exceeds the maximum allowed size.', { requestId })
            : isSyntax
            ? new QueryLabError(400, 'QL_BAD_REQUEST', 'Malformed JSON request body.', { requestId })
            : err instanceof QueryLabError
            ? err
            : new QueryLabError(500, 'QL_MODEL_UNAVAILABLE', 'Unable to process Query Lab request.', { requestId })
        options.logger?.error(safeLogSummary(qlErr, requestId))
        if (qlErr.retryAfterSeconds) {
            res.setHeader('Retry-After', String(qlErr.retryAfterSeconds))
        }
        return res.status(qlErr.statusCode).json(qlErr.toFailure())
    })

    return router
}

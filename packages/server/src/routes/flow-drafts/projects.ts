import express, { type Request } from 'express'
import { accessContext, completeAccessKeyAdmission } from '../../services/accessKeys/authorization'
import { AppError } from '../../services/accessKeys/errors'
import { projectRoute } from '../../services/accessKeys/projects'

type Action =
    | 'contract-export'
    | 'contract-diff'
    | 'contract-apply'
    | 'catalog'
    | 'create'
    | 'state'
    | 'discovery'
    | 'plan'
    | 'draft'
    | 'checks'
    | 'check'
    | 'publish'
    | 'trace'
    | 'lifecycle'
    | 'archive'
    | 'delete'
export const projectsRouter = express.Router({ caseSensitive: true, strict: true })

async function dispatch(req: Request, action: Action) {
    if (action === 'contract-export' || action === 'contract-diff' || action === 'contract-apply')
        return (await import('../../services/flow-drafts/projectContract')).projectContract(req, action)
    if (action === 'catalog' || action === 'create')
        return (await import('../../services/flow-drafts/projectCreate')).projectCreate(req, action)
    if (action === 'discovery') return (await import('../../services/flow-drafts/projectDiscovery')).projectDiscovery(req)
    if (action === 'trace') return (await import('../../services/harnesses/projectTrace')).projectTrace(req)
    if (req.params.kind === 'dashflow' && (action === 'lifecycle' || action === 'archive' || action === 'delete'))
        return (await import('../../services/dashflows/cliProject')).dashboardLifecycle(req, action)
    if (req.params.kind === 'dashflow')
        return (await import('../../services/dashflows/cliProject')).dashboardProject(req, action as 'state')
    if (action === 'lifecycle' || action === 'archive' || action === 'delete') throw new AppError(403, 'Project access denied.')
    if (action === 'checks' || action === 'check')
        return (await import('../../services/flow-drafts/projectChecks')).flowProjectCheck(req, action)
    return (await import('../../services/flow-drafts/projectFlow')).flowProject(req, action)
}

// Reject interactive sessions, legacy keys and a mismatched grant before any project work.
// Each adapter checks current authorization again inside the target transaction.
function endpoint(action: Action): express.RequestHandler {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store')
        try {
            const { operation, resource } = projectRoute(req.method, '/projects' + req.path)
            const ctx = accessContext(req)
            const grant = ctx?.routeAdmission
            if (
                !ctx ||
                !grant ||
                !req.user ||
                req.user.id ||
                req.user.apiKeyId !== ctx.key.id ||
                req.user.activeWorkspaceId !== ctx.key.workspaceId ||
                grant.workspaceId !== ctx.key.workspaceId ||
                grant.operation !== operation ||
                grant.resource?.resourceType !== resource?.resourceType ||
                grant.resource?.resourceId !== resource?.resourceId
            )
                throw new AppError(403, 'Project access denied.')
            if (
                Object.keys(req.query).length ||
                (req.method === 'GET' &&
                    req.body != null &&
                    (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length))
            )
                throw new AppError(400, 'Invalid project request.')
            await completeAccessKeyAdmission(req)
            res.json(await dispatch(req, action))
        } catch (error) {
            // Neither provider exceptions nor arbitrary validation text are part of this API.
            const status =
                error instanceof AppError && [400, 401, 403, 404, 409, 413, 422, 429, 503].includes(error.statusCode)
                    ? error.statusCode
                    : 500
            if (error instanceof AppError && error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds))
            const code =
                error instanceof AppError &&
                error.code &&
                [
                    'contract_scope_changed',
                    'contract_revision_changed',
                    'project_name_taken',
                    'project_request_conflict',
                    'project_creation_policy',
                    'invalid_binding',
                    'ambiguous_credential',
                    'missing_credential',
                    'DASHFLOW_SOURCE_BINDING',
                    'DASHFLOW_INVALID_DESIGN',
                    'DASHFLOW_STORE_REQUIRED',
                    'DASHFLOW_STALE_CHECK',
                    'DASHFLOW_STALE_REVISION',
                    'DASHFLOW_NOT_FOUND',
                    'DASHFLOW_NOT_ARCHIVED',
                    'DASHFLOW_DELETE_STALE',
                    'DASHFLOW_ARCHIVE_STALE',
                    'DASHFLOW_REQUEST'
                ].includes(error.code)
                    ? error.code
                    : 'project_unavailable'
            const lifecycle = ['DASHFLOW_NOT_FOUND', 'DASHFLOW_NOT_ARCHIVED', 'DASHFLOW_DELETE_STALE', 'DASHFLOW_ARCHIVE_STALE'].includes(
                code
            )
            res.status(status).json({
                code,
                message:
                    lifecycle && error instanceof AppError
                        ? error.message
                        : 'Review the project target, key grants, bindings and current revision.'
            })
        }
    }
}
projectsRouter.get('/:kind/catalog', endpoint('catalog'))
projectsRouter.post('/:kind/create', endpoint('create'))
projectsRouter.get('/:kind/:id/discovery', endpoint('discovery'))
projectsRouter.get('/:kind/:id/state', endpoint('state'))
projectsRouter.post('/:kind/:id/plan', endpoint('plan'))
projectsRouter.put('/:kind/:id/draft', endpoint('draft'))
projectsRouter.post('/:kind/:id/checks', endpoint('checks'))
projectsRouter.get('/:kind/:id/checks/:checkId', endpoint('check'))
projectsRouter.post('/:kind/:id/publish', endpoint('publish'))
projectsRouter.get('/:kind/:id/lifecycle', endpoint('lifecycle'))
projectsRouter.post('/:kind/:id/archive', endpoint('archive'))
projectsRouter.delete('/:kind/:id', endpoint('delete'))
projectsRouter.get('/:kind/:id/trace/:runId', endpoint('trace'))
projectsRouter.get('/:kind/:id/contract', endpoint('contract-export'))
projectsRouter.post('/:kind/:id/contract/diff', endpoint('contract-diff'))
projectsRouter.put('/:kind/:id/contract/draft', endpoint('contract-apply'))

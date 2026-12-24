import express from 'express'
import { requireOwner, requirePermission } from '../../identity/rbac'
import { requireWorkspaceIdFromReq } from '../../identity/workspaceScope'
import { QueryLabError } from '../../services/query-lab/types'
import { queryLabRateLimit, queryLabModelRateLimit } from '../../services/query-lab/rateLimit'
import { assertExactRequest, validateLlm } from '../../services/query-lab/validation'
import { readWorkspaceModel, saveWorkspaceModel } from '../../services/query-lab/workspaceModel'
import { testLabModel } from '../../services/query-lab/config'

const router = express.Router()
router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!req.user?.id || req.user.apiKeyId) return next(new QueryLabError(403, 'QL_FORBIDDEN', 'Sign in to the active workspace.'))
    next()
})
router.get('/availability', requirePermission('chatflows:config'), queryLabRateLimit('ql_conf', 30), async (req, res, next) => {
    try {
        const model = await readWorkspaceModel(requireWorkspaceIdFromReq(req))
        res.json({ configured: !!model })
    } catch (e) {
        next(e)
    }
})
router.use(requireOwner())
router.get('/', queryLabRateLimit('ql_conf', 30), async (req, res, next) => {
    try {
        const workspaceId = requireWorkspaceIdFromReq(req)
        res.json({ workspaceId, model: await readWorkspaceModel(workspaceId) })
    } catch (e) {
        next(e)
    }
})
function change(test: boolean): express.RequestHandler {
    return async (req, res, next) => {
        try {
            const workspaceId = requireWorkspaceIdFromReq(req)
            const body = assertExactRequest(req.body, ['workspaceId', 'model'])
            if (body.workspaceId !== workspaceId)
                throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Reload settings for the active workspace.')
            if (test) res.json(await testLabModel(validateLlm(body.model), workspaceId))
            else {
                await saveWorkspaceModel(workspaceId, body.model === null ? null : validateLlm(body.model))
                res.sendStatus(204)
            }
        } catch (e) {
            next(e)
        }
    }
}
router.put('/', queryLabRateLimit('ql_conf', 10), change(false))
router.post('/test', queryLabModelRateLimit, change(true))
export default router

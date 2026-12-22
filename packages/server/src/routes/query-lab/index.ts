import express from 'express'
import queryLabController from '../../controllers/query-lab'
import logger from '../../utils/logger'
import { createQueryLabSuggestionsRouter } from './suggestions'
import { createProductionSuggestionDeps } from '../../services/query-lab/suggestionsRuntime'
import { requirePermission } from '../../identity/rbac'
import { requireHarnessCanvasAccess } from '../../services/harnesses/apiAccess'
import { queryLabRateLimit, queryLabRefreshRateLimit } from '../../services/query-lab/rateLimit'

const router = express.Router()
const view = requirePermission('chatflows:view')
const update = requirePermission('chatflows:update')
const config = requirePermission('chatflows:config')
const credentialView = requirePermission('credentials:view')
const canvas = requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false, draft: true })

router.put('/:chatflowId/config', view, update, config, canvas, queryLabRateLimit('ql_conf', 10), queryLabController.saveConfig)
router.post(
    '/:chatflowId/config/test',
    view,
    update,
    config,
    credentialView,
    canvas,
    queryLabRateLimit('ql_model', 6),
    queryLabController.testConfig
)
router.post(
    '/:chatflowId/catalog',
    view,
    update,
    credentialView,
    canvas,
    queryLabRateLimit('ql_cat', 60),
    queryLabRefreshRateLimit,
    queryLabController.catalog
)
router.post(
    '/:chatflowId/catalog/relation',
    view,
    update,
    credentialView,
    canvas,
    queryLabRateLimit('ql_cat', 60),
    queryLabController.relation
)
router.post('/:chatflowId/preview-sync', view, update, canvas, queryLabRateLimit('ql_sync', 30), queryLabController.previewSync)
router.use('/:chatflowId/suggestions', queryLabRateLimit('ql_model', 6))
router.use(createQueryLabSuggestionsRouter({ deps: createProductionSuggestionDeps(), logger }))

export default router

import express from 'express'
import workspaceModel from './workspaceModel'
import queryLabController from '../../controllers/query-lab'
import logger from '../../utils/logger'
import { createQueryLabSuggestionsRouter } from './suggestions'
import { createProductionSuggestionDeps } from '../../services/query-lab/suggestionsRuntime'
import { requirePermission } from '../../identity/rbac'
import { requireHarnessCanvasAccess } from '../../services/harnesses/apiAccess'
import { queryLabModelRateLimit, queryLabRateLimit, queryLabRefreshRateLimit } from '../../services/query-lab/rateLimit'

const router = express.Router()
const view = requirePermission('chatflows:view')
const update = requirePermission('chatflows:update')
const config = requirePermission('chatflows:config')
const credentialView = requirePermission('credentials:view')
const canvas = requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false, draft: true })

router.use('/workspace-model', workspaceModel)
router.put('/:chatflowId/config', view, update, config, canvas, queryLabRateLimit('ql_conf', 10), queryLabController.saveConfig)
router.get('/:chatflowId/features', view, update, canvas, queryLabRateLimit('ql_conf', 30), queryLabController.features)
router.put('/:chatflowId/features', view, update, config, canvas, queryLabRateLimit('ql_conf', 10), queryLabController.saveFeatures)
router.get('/:chatflowId/contract', view, update, canvas, queryLabRateLimit('ql_conf', 30), queryLabController.readContract)
router.post('/:chatflowId/contract/validate', view, update, canvas, queryLabRateLimit('ql_conf', 20), queryLabController.validateContract)
router.put(
    '/:chatflowId/contract/draft',
    view,
    update,
    config,
    canvas,
    queryLabRateLimit('ql_conf', 10),
    queryLabController.saveContractDraft
)
router.post(
    '/:chatflowId/contract/propose',
    view,
    update,
    config,
    credentialView,
    canvas,
    queryLabModelRateLimit,
    queryLabController.proposeContract
)
router.post(
    '/:chatflowId/contract/approve',
    view,
    update,
    config,
    canvas,
    queryLabRateLimit('ql_conf', 10),
    queryLabController.approveContract
)
router.post(
    '/:chatflowId/contract/deactivate',
    view,
    update,
    config,
    canvas,
    queryLabRateLimit('ql_conf', 10),
    queryLabController.deactivateContract
)
router.post('/:chatflowId/config/test', view, update, config, credentialView, canvas, queryLabModelRateLimit, queryLabController.testConfig)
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
router.use('/:chatflowId/suggestions', queryLabModelRateLimit)
router.use(createQueryLabSuggestionsRouter({ deps: createProductionSuggestionDeps(), logger }))

export default router

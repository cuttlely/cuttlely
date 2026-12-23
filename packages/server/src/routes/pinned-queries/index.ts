import { limitEvaluations } from '../../services/query-lab'
import express from 'express'
import pinnedQueriesController from '../../controllers/pinned-queries'
import { requireAnyPermission, requirePermission } from '../../identity/rbac'
import { requireHarnessCanvasAccess } from '../../services/harnesses/apiAccess'

const router = express.Router()

// The flow id is in the path so an API key is checked against that canvas.
// Signed-in users pass the canvas check and are gated again on the flow type.
const gate = [
    requireAnyPermission('chatflows:update,agentflows:update'),
    requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false })
]

router.post('/:chatflowId/suggest', ...gate, pinnedQueriesController.suggest)
router.post('/:chatflowId/test', ...gate, pinnedQueriesController.test)
router.post('/:chatflowId/test-all/plan', ...gate, pinnedQueriesController.planBulk)
router.post('/:chatflowId/test-all', ...gate, pinnedQueriesController.startBulk)
router.get('/:chatflowId/test-all/:jobId', ...gate, pinnedQueriesController.bulkStatus)
router.post('/:chatflowId/test-all/:jobId/cancel', ...gate, pinnedQueriesController.cancelBulk)

router.post(
    '/:chatflowId/evaluate',
    requirePermission('chatflows:view'),
    requirePermission('chatflows:update'),
    requirePermission('chatflows:config'),
    requirePermission('credentials:view'),
    requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false, draft: true }),
    limitEvaluations,
    pinnedQueriesController.evaluate
)

export default router

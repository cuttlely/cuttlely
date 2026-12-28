import { requireInstanceOperator } from '../../identity/instanceOperator'
import { admitAccessKey } from '../../services/accessKeys/authorization'
import express from 'express'
import flowVersionsController from '../../controllers/flow-versions'
import flowPromoteController from '../../controllers/flow-promote'
import { requireAnyPermission, requireOwner } from '../../identity/rbac'
import { requireHarnessCanvasAccess } from '../../services/harnesses/apiAccess'

const router = express.Router()

// Copy history to GitHub: server-wide, so only the owner. Defined before /:chatflowId.
router.get('/github', requireOwner(), requireInstanceOperator(), flowVersionsController.getGithub)
router.put('/github', requireOwner(), requireInstanceOperator(), flowVersionsController.connectGithub)
router.delete('/github', requireOwner(), requireInstanceOperator(), flowVersionsController.disconnectGithub)
router.get('/github/review', requireOwner(), requireInstanceOperator(), flowVersionsController.reviewGithubFile)
router.post('/github/push', requireOwner(), requireInstanceOperator(), flowVersionsController.pushGithub)
router.post('/github/repos', requireOwner(), requireInstanceOperator(), flowVersionsController.listGithubRepos)
router.post('/github/branches', requireOwner(), requireInstanceOperator(), flowVersionsController.listGithubBranches)
router.post('/github/repos/new', requireOwner(), requireInstanceOperator(), flowVersionsController.createGithubRepo)
router.put('/environment', requireOwner(), requireInstanceOperator(), flowVersionsController.setEnvironment)
// Promote, on a server labeled Prod: new versions from Dev. Owner only, like the GitHub connection.
router.get('/incoming', requireOwner(), flowPromoteController.listIncoming)
router.get('/incoming/:chatflowId', requireOwner(), flowPromoteController.getIncoming)
router.post('/incoming/:chatflowId/promote', requireOwner(), flowPromoteController.promote)
router.get('/incoming/:chatflowId/check', requireOwner(), flowPromoteController.getCheckSetup)
router.post('/incoming/:chatflowId/check', requireOwner(), flowPromoteController.startCheck)
router.get('/incoming/:chatflowId/check/:checkId', requireOwner(), flowPromoteController.getCheck)
router.delete('/incoming/:chatflowId/check/:checkId', requireOwner(), flowPromoteController.stopCheck)
router.get('/status', requireAnyPermission('chatflows:view,agentflows:view'), flowVersionsController.getStatus)
// An API key needs a HARNESS canvas's name on its own list. A restored version's own name and cards are checked on the save.
const canvasOnly = requireHarnessCanvasAccess({ idParam: 'chatflowId', body: false })
router.get(
    '/:chatflowId',
    requireAnyPermission('chatflows:view,agentflows:view'),
    canvasOnly,
    admitAccessKey,
    flowVersionsController.listVersions
)
router.get(
    '/:chatflowId/:sha',
    requireAnyPermission('chatflows:view,agentflows:view'),
    canvasOnly,
    admitAccessKey,
    flowVersionsController.getVersion
)
router.get(
    '/:chatflowId/:sha/diff',
    requireAnyPermission('chatflows:view,agentflows:view'),
    canvasOnly,
    admitAccessKey,
    flowVersionsController.diffVersion
)
router.post(
    '/:chatflowId/:sha/restore',
    requireAnyPermission('chatflows:update,agentflows:update'),
    canvasOnly,
    flowVersionsController.restoreVersion
)

export default router

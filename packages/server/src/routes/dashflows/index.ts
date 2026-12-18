import { designerInstructions, designerInstructionVersion } from '../../services/dashflows/designerInstructions'
import { accessRollout } from '../../services/accessKeys/rollout'
import { accessContext, completeAccessKeyAdmission } from '../../services/accessKeys/authorization'
import { bearerDashboardReport, bearerDashboardResult } from '../../services/accessKeys/dashflowReports'
import express, { Request, Response, NextFunction } from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireOwner } from '../../identity/rbac'
import { listActiveWorkspaceMembers, readWorkspaceUserByUserId, requireWorkspaceIdFromReq } from '../../identity/workspaceScope'
import {
    actorFrom,
    canListDashboards,
    canReviewTeamDashboards,
    dashboardCapabilities,
    guardDashboard,
    guardRecord,
    recheckDashboardRead,
    authorizeDashboard,
    memberMayOwnPersonal,
    readPublication
} from '../../services/dashflows/policy'
import { harnessRateKey, harnessRunRateLimit } from '../../services/harnesses/apiAccess'
import { WorkspaceUserStatus } from '../../database/entities/identity/enums'
import { auditDashboard } from '../../services/dashflows/audit'
import {
    runtime,
    previewUpload,
    previewCard,
    saveDashboard,
    validateDashboardJson,
    sources,
    startDashboardRefresh
} from '../../services/dashflows'
import { dashFlowsEnabled } from '../../services/dashflows/enabled'
import harnessesService from '../../services/harnesses'
import { AppError } from '../../errors/appError'
import { publishedCardCsv } from '../../services/dashflows/export'
import { checkedModel, testDesigner, suggestFileDesign, proposeDashboard, suggestSource } from '../../services/dashflows/proposal'
import {
    listUploads,
    storeUpload,
    openUpload,
    removeUpload,
    datasetEditor,
    testDataset,
    datasetSchema
} from '../../services/dashflows/datasets'
import { dashFlowsBusy } from '../../services/dashflows/busy'

const router = express.Router()
// Team links require an interactive session; a harness API key cannot enumerate snapshots.
router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!dashFlowsEnabled()) return next(new AppError(403, 'Dashflows is off. Turn it on in Admin > Server Settings > Advanced.'))
    if (req.user?.apiKeyId ? accessRollout() !== 'on' || !accessContext(req) : !req.user?.id)
        return next(new AppError(403, 'Sign in to your team to use Dashflows.'))
    next()
})
const view = guardDashboard('view')
const viewRecord = guardRecord('published')
const edit = guardDashboard('edit')
const design = guardDashboard('design')
const workspaceDesigner = guardDashboard('workspace-design')
const editRecord = guardRecord('edit')
const reviewRecord = guardRecord('draft')
const publish = guardDashboard('publish')
const publishRecord = guardRecord('publish')
const share = guardDashboard('share')
const manageRecord = guardRecord('manage')
const refreshRecord = guardRecord('refresh')
const archiveRecord = guardRecord('archive')
const action =
    (fn: (req: Request, res: Response, workspace: string) => Promise<unknown>) =>
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const ws = requireWorkspaceIdFromReq(req)
            await fn(req, res, ws)
        } catch (error) {
            // A writer waiting behind the boot-time copy of dashflows.sqlite gets a retryable conflict, never a 503.
            if (dashFlowsBusy(error)) return next(new AppError(409, 'Dash Flows is busy. Try again.'))
            const mod = await runtime()
            next(error instanceof mod.DashFlowError ? new AppError((error as any).status, (error as Error).message) : error)
        }
    }
router.get(
    '/',
    action(async (req, res, ws) => {
        const actor = actorFrom(req)
        if (!(await canListDashboards(actor))) throw new AppError(403, 'Forbidden')
        const store = (await runtime()).dashStore()
        const admin = (await authorizeDashboard(actor, null, 'manage-access')).allowed
        const reviewsTeam = await canReviewTeamDashboards(actor)
        const source = admin && typeof store.listAll === 'function' ? await store.listAll(ws) : await store.list(ws, actor.id)
        const rows = []
        for (const row of source as Array<{ owner?: string | null; definition?: { visibility?: string } }>) {
            const personal = row.definition?.visibility === 'personal'
            if (!personal && !reviewsTeam && !admin) continue
            const subject = {
                workspace: ws,
                owner: typeof row.owner === 'string' ? row.owner : personal && !admin ? actor.id : null,
                visibility: personal ? 'personal' : 'team'
            }
            if (personal) {
                const viewDecision = await authorizeDashboard(actor, subject, 'view')
                const manageDecision = await authorizeDashboard(actor, subject, 'manage-access')
                if (!viewDecision.allowed && !manageDecision.allowed) continue
            }
            const { owner: _owner, ...listed } = row
            rows.push({ ...listed, can: await dashboardCapabilities(actor, subject) })
        }
        return res.json(rows)
    })
)
router.get(
    '/publications',
    view,
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to browse team publications.')
        const actor = actorFrom(req)
        const rows = await (await runtime()).dashStore().listPublications(ws, req.user!.id)
        const visible = []
        for (const row of rows as Array<{ owner?: string | null; visibility?: string; audience?: boolean | number }>) {
            const personal = row.visibility === 'personal'
            const subject = {
                workspace: ws,
                owner: row.owner ?? null,
                visibility: personal ? 'personal' : 'team',
                audience: !!row.audience
            }
            if (!(await authorizeDashboard(actor, subject, 'readPublication')).allowed) continue
            const { owner: _owner, visibility: _visibility, audience: _audience, ...listed } = row
            visible.push({ ...listed, can: await dashboardCapabilities(actor, subject) })
        }
        return res.json(visible)
    })
)
const sqlAuthor = guardDashboard('sql')
router.use(
    '/datasets',
    (req, res, next) => (req.user?.apiKeyId ? next(new AppError(403, 'Sign in to author SQL datasets.')) : next()),
    sqlAuthor
)
router.get(
    '/datasets',
    action(async (_req, res, ws) => {
        const records = await harnessesService.listHarnesses(ws)
        return res.json(records.filter((r) => !r.orphaned).map((r) => r.name))
    })
)
router.get(
    '/datasets/:name',
    action(async (req, res, ws) => res.json(await datasetEditor(await harnessesService.getHarness(req.params.name, ws), ws)))
)
router.get(
    '/datasets/:name/schema',
    harnessRunRateLimit('read'),
    action(async (req, res, ws) =>
        res.json(
            await datasetSchema(
                await harnessesService.getHarness(req.params.name, ws),
                ws,
                String(req.query.nodeId || ''),
                String(req.query.relation || '')
            )
        )
    )
)
router.post(
    '/datasets/:name/suggest',
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => res.json(await suggestSource(req.params.name, ws, req.body)))
)
for (const operation of ['preview', 'save']) {
    router.post(
        '/datasets/:name/' + operation,
        harnessRunRateLimit('start', 3),
        action(async (req, res, ws) => {
            const record = await harnessesService.getHarness(req.params.name, ws)
            return res.json(await testDataset(record, ws, req.user, req.body, operation === 'save'))
        })
    )
}
const interactive: express.RequestHandler = (req, _res, next) =>
    req.user?.apiKeyId ? next(new AppError(403, 'Sign in to the workspace.')) : next()
router.get(
    '/readers',
    interactive,
    publish,
    action(async (_req, res, ws) => res.json(await listActiveWorkspaceMembers(ws)))
)
// Only the active workspace owner can manage the credential reference.
// Designers can discover availability, never this reference via a public link.
router.get(
    '/designer-mode',
    interactive,
    edit,
    action(async (_req, res, ws) => {
        const settings = await (await runtime()).dashStore().designerSettings(ws)
        res.json({ configured: !!settings.designerModel })
    })
)
router.get(
    '/designer-model',
    interactive,
    requireOwner(),
    action(async (_req, res, ws) => {
        const settings = await (await runtime()).dashStore().designerSettings(ws)
        res.json({
            model: settings.designerModel ?? null,
            workspaceId: ws,
            instructions: designerInstructions,
            instructionVersion: designerInstructionVersion
        })
    })
)
router.put(
    '/designer-model',
    interactive,
    requireOwner(),
    action(async (req, res, ws) => {
        if (!req.body || req.body.workspaceId !== ws || Object.keys(req.body).some((k) => !['model', 'workspaceId'].includes(k)))
            throw new AppError(409, 'Reload the settings for the active workspace.')
        const designerModel = req.body.model === null ? null : await checkedModel(req.body.model, ws)
        await (await runtime()).dashStore().saveDesignerSettings(ws, { designerModel })
        await auditDashboard(req, ws, 'workspace-designer', designerModel ? 'set-designer-model' : 'reset-designer-model')
        res.sendStatus(204)
    })
)
router.post(
    '/designer-model/test',
    interactive,
    requireOwner(),
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => {
        if (req.body?.workspaceId !== ws) throw new AppError(409, 'Reload the settings for the active workspace.')
        await testDesigner(req.body.model, ws)
        res.sendStatus(204)
    })
)
router.put(
    '/designer-settings',
    interactive,
    rateLimit({
        windowMs: 60 * 1000,
        max: 30,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: harnessRateKey,
        message: { message: 'Too many designer setting changes. Try again in a minute.' }
    }),
    (req, res, next) => {
        void authorizeDashboard(actorFrom(req), null, 'manage-access')
            .then((decision) => (decision.allowed ? next() : next(new AppError(decision.status, decision.message))))
            .catch(next)
    },
    action(async (req, res, ws) => {
        const { name, label, description } = req.body
        if (
            typeof name !== 'string' ||
            !name ||
            typeof label !== 'string' ||
            !label.trim() ||
            label.length > 80 ||
            typeof description !== 'string' ||
            description.length > 300
        )
            throw new AppError(400, 'Choose a source and a short display name.')
        const record = await harnessesService.getHarness(name, ws)
        if (!record.chatflowId || record.orphaned) throw new AppError(422, 'Publish this harness before using it as a default.')
        await (await runtime())
            .dashStore()
            .saveDesignerSettings(ws, { canvasId: record.chatflowId, label: label.trim(), description: description.trim() })
        res.sendStatus(204)
    })
)
router.get(
    '/sources',
    edit,
    action(async (_req, res, ws) => {
        const records = await harnessesService.listHarnesses(ws)
        const prefs = await (await runtime()).dashStore().designerSettings(ws)
        return res.json(
            records
                .filter((record) => !record.orphaned)
                .map((record) => ({
                    name: record.name,
                    canvasId: record.chatflowId,
                    ...(prefs.canvasId && record.chatflowId === prefs.canvasId
                        ? { isDefault: true, label: prefs.label, description: prefs.description }
                        : {})
                }))
        )
    })
)
router.use(
    '/uploads',
    (req, res, next) => (req.user?.apiKeyId ? next(new AppError(403, 'Sign in to manage private datasets.')) : next()),
    design
)
router.get(
    '/uploads',
    action(async (req, res, ws) => res.json(await listUploads(ws, req.user?.id)))
)
router.post(
    '/uploads',
    harnessRunRateLimit('start'),
    action(async (req, res, ws) => res.json(await storeUpload(ws, req.user?.id, req.body)))
)
router.post(
    '/uploads/preview',
    harnessRunRateLimit('start'),
    action(async (req, res) => res.json(await previewUpload(req.body)))
)
router.post(
    '/uploads/design',
    harnessRunRateLimit('start'),
    action(async (req, res, ws) => res.json(await suggestFileDesign(req.body, ws)))
)
router.get(
    '/uploads/:fileId',
    action(async (req, res, ws) => {
        res.setHeader('Cache-Control', 'no-store')
        const { item, rows } = await openUpload(ws, req.user?.id, 'upload:' + req.params.fileId)
        return res.json({ item, rows })
    })
)
router.delete(
    '/uploads/:fileId',
    action(async (req, res, ws) => res.json(await removeUpload(ws, req.user?.id, req.params.fileId)))
)
router.get(
    '/sources/:name',
    edit,
    action(async (req, res, ws) => res.json(await sources(req.params.name, ws, req.user?.apiKeyId ? undefined : req.user?.id)))
)
router.post(
    '/',
    edit,
    action(async (req, res, ws) => res.json(await withCapabilities(req, ws, null, await saveDashboard(req, ws))))
)
router.post(
    '/proposal',
    design,
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to propose a dashboard card.')
        return res.json(await proposeDashboard(req.body, ws))
    })
)
router.post(
    '/preview',
    edit,
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to preview a dataset.')
        return res.json(await previewCard(req.body?.harness, req.body?.card, ws, req.user?.apiKeyId ? undefined : req.user?.id))
    })
)
router.post('/:id/accounts/:accountId/report', editRecord, harnessRunRateLimit('start', 3), bearerDashboardReport)
router.get('/:id/reports/:runId', viewRecord, harnessRunRateLimit('read'), bearerDashboardResult)
router.get(
    '/:id/published',
    action(async (req, res, ws) => {
        const result = await readPublication(actorFrom(req), ws, req.params.id)
        await harnessesService.getHarness(result.definition.harness, ws)
        await completeAccessKeyAdmission(req)
        res.setHeader('Cache-Control', 'no-store')
        return res.json(result)
    })
)
router.get(
    '/:id',
    reviewRecord,
    action(async (req, res, ws) => {
        res.setHeader('Cache-Control', 'no-store')
        const store = (await runtime()).dashStore()
        const row = await store.get(req.params.id, ws)
        await recheckDashboardRead(actorFrom(req), ws, row ? { id: req.params.id, ...row } : row, 'draft')
        return res.json(await withCapabilities(req, ws, req.params.id, row))
    })
)
router.get(
    '/:id/refresh-status',
    guardRecord('status'),
    action(async (req, res, ws) => {
        const status = await (await runtime()).dashStore().status(req.params.id, ws)
        await completeAccessKeyAdmission(req)
        return res.json(status)
    })
)
router.get(
    '/:id/cards/:cardId/export',
    (req, res, next) => (req.user?.apiKeyId ? next(new AppError(403, 'Sign in to export this card.')) : next()),
    guardDashboard('export'),
    action(async (req, res, ws) => {
        const publication = await readPublication(actorFrom(req), ws, req.params.id)
        await harnessesService.getHarness(publication.definition.harness, ws)
        const csv = publishedCardCsv(publication, req.params.cardId, req.query)
        await auditDashboard(req, ws, req.params.id, 'export')
        return res.attachment('dashboard-card.csv').type('text/csv').send(csv)
    })
)
router.get(
    '/:id/template',
    editRecord,
    action(async (req, res, ws) => {
        const mod = await runtime()
        const record = await mod.dashStore().get(req.params.id, ws)
        return res.json(mod.layoutTemplate(record.definition))
    })
)
router.post(
    '/validate-json',
    interactive,
    workspaceDesigner,
    action(async (req, res, ws) => res.json({ definition: await validateDashboardJson(req.body, ws) }))
)
router.post(
    '/from-template',
    edit,
    action(async (req, res, ws) => {
        const { template, harness, bindings } = req.body || {}
        if (typeof harness !== 'string' || !harness.trim()) throw new AppError(400, 'Choose a destination harness.')
        const catalog = await sources(harness, ws)
        const mod = await runtime()
        try {
            req.body = { definition: mod.bindLayoutTemplate(template, harness, bindings, catalog.sources) }
        } catch (error) {
            throw new AppError(422, (error as Error).message)
        }
        return res.json(await withCapabilities(req, ws, null, await saveDashboard(req, ws)))
    })
)
router.get(
    '/:id/history',
    reviewRecord,
    action(async (req, res, ws) => res.json(await (await runtime()).dashStore().history(req.params.id, ws)))
)
router.post(
    '/:id/owner',
    manageRecord,
    action(async (req, res, ws) => {
        const owner = req.body?.owner
        if (req.user?.apiKeyId || typeof owner !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner))
            throw new AppError(400, 'Choose a team member.')
        const membership = await readWorkspaceUserByUserId(owner)
        if (!membership.some((m) => m.workspaceId === ws && m.status === WorkspaceUserStatus.ACTIVE))
            throw new AppError(400, 'Choose an active member of this team.')
        if (!(await memberMayOwnPersonal(owner, ws))) throw new AppError(422, 'Choose a member who can use a personal dashboard.')
        const row = await (await runtime()).dashStore().transferOwner(req.params.id, ws, req.body.revision, owner)
        await auditDashboard(req, ws, req.params.id, 'transfer-owner')
        return res.json({ id: row?.id || req.params.id, revision: row?.revision, owner })
    })
)
router.post(
    '/:id/archive',
    archiveRecord,
    action(async (req, res, ws) => {
        if (typeof req.body?.archived !== 'boolean') throw new AppError(400, 'Select archive or restore.')
        const row = await (await runtime()).dashStore().archive(req.params.id, ws, req.body.revision, req.body.archived)
        await auditDashboard(req, ws, req.params.id, req.body.archived ? 'archive' : 'restore')
        return res.json({ id: row?.id || req.params.id, revision: row?.revision, archived: req.body.archived })
    })
)
router.put(
    '/:id',
    editRecord,
    action(async (req, res, ws) => res.json(await withCapabilities(req, ws, req.params.id, await saveDashboard(req, ws))))
)
router.post(
    '/:id/refresh',
    refreshRecord,
    harnessRunRateLimit('start'),
    action(async (req, res, ws) => {
        await completeAccessKeyAdmission(req)
        return res
            .status(202)
            .json(
                await startDashboardRefresh(
                    req.params.id,
                    ws,
                    req.body?.preferCache === true,
                    res.locals.accessKeyDashboardRevision,
                    res.locals.accessKeyDashboardHarnessId,
                    req.body?.ifStale === true
                )
            )
    })
)
router.post(
    '/:id/cancel-refresh',
    editRecord,
    action(async (req, res, ws) => res.json(await (await runtime()).dashStore().cancel(req.params.id, ws, req.body?.runId)))
)
router.post(
    '/:id/publish',
    publishRecord,
    (req, res, next) => (req.body?.public === true ? share(req, res, next) : next()),
    action(async (req, res, ws) => {
        const mod = await runtime()
        const audience = req.body.audience
        if (audience !== undefined) {
            if (req.user?.apiKeyId || req.body.public || !mod.validAudience(audience))
                throw new AppError(400, 'Choose readers in this workspace.')
            const active = new Set((await listActiveWorkspaceMembers(ws)).map((m) => m.id))
            if (audience.readers.some((r: { userId: string }) => !active.has(r.userId)))
                throw new AppError(403, 'Choose active workspace members.')
        }
        const row = await mod.dashStore().publish(req.params.id, ws, req.body.revision, req.body.public === true, {
            owner: req.user?.apiKeyId ? undefined : req.user?.id,
            audience,
            replaceAudience: !req.user?.apiKeyId && req.body.replaceAudience === true
        })
        await auditDashboard(req, ws, req.params.id, req.body.public === true ? 'publish-public' : 'publish-team')
        return res.json(row)
    })
)
router.delete(
    '/:id/publish',
    publishRecord,
    action(async (req, res, ws) => {
        await (await runtime()).dashStore().unpublish(req.params.id, ws)
        await auditDashboard(req, ws, req.params.id, 'unpublish')
        res.sendStatus(204)
    })
)
async function withCapabilities(
    req: Request,
    workspace: string,
    id: string | null,
    row: { id?: string; definition?: { visibility?: string }; owner?: string | null } | null
) {
    if (!row) return row
    const store = (await runtime()).dashStore()
    const recordId = id || row.id
    const record = recordId && typeof store.accessRecord === 'function' ? await store.accessRecord(recordId, workspace) : null
    const subject = {
        workspace,
        owner: record?.owner ?? row.owner ?? null,
        visibility: record?.visibility || row.definition?.visibility || 'team'
    }
    return { ...row, can: await dashboardCapabilities(actorFrom(req), subject) }
}

export default router

export { default as publicDashflowsRouter } from './public'

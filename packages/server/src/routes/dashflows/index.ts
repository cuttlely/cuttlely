import { designerInstructions, designerInstructionVersion } from '../../services/dashflows/designerInstructions'
import { accessRollout } from '../../services/accessKeys/rollout'
import { accessContext, completeAccessKeyAdmission } from '../../services/accessKeys/authorization'
import { bearerDashboardReport, bearerDashboardResult } from '../../services/accessKeys/dashflowReports'
import express, { Request, Response, NextFunction } from 'express'
import { requireAnyPermission, requireOwner } from '../../identity/rbac'
import { listActiveWorkspaceMembers, readWorkspaceUserByUserId, requireWorkspaceIdFromReq } from '../../identity/workspaceScope'
import { harnessRunRateLimit } from '../../services/harnesses/apiAccess'
import { WorkspaceUserStatus } from '../../database/entities/identity/enums'
import { auditDashboard } from '../../services/dashflows/audit'
import {
    runtime,
    previewUpload,
    previewCard,
    validateCard,
    saveDashboard,
    validateDashboardJson,
    sources,
    startDashboardRefresh
} from '../../services/dashflows'
import { dashFlowsEnabled } from '../../services/dashflows/enabled'
import harnessesService, { loadHarness } from '../../services/harnesses'
import { resolveCardSources } from '../../services/dashflows/sourceResolution'
import { filteredView, saveFilterDefaults } from '../../services/dashflows/filteredView'
import { privateDashboardEvidence } from '../../services/harnesses/pinLineage'
import { AppError } from '../../errors/appError'
import { publishedCardCsv } from '../../services/dashflows/export'
import { previewHarnessQueries } from '../../services/dashflows/queryPreviews'
import { listHarnessQueries } from '../../services/dashflows/queryCatalog'
import { checkedModel, testDesigner, suggestFileDesign, proposeDashboard, suggestSource } from '../../services/dashflows/proposal'
import {
    listUploads,
    storeUpload,
    openUpload,
    removeUpload,
    datasetEditor,
    testDataset,
    datasetSchema,
    privateSummary
} from '../../services/dashflows/datasets'
import { guideFields, guideQuery, checkedSummary } from '../../services/dashflows/databaseGuide'
import { dashFlowsBusy } from '../../services/dashflows/busy'

const router = express.Router()
router.use(async (_req, res, next) => {
    try {
        const mod = await runtime(),
            json = res.json.bind(res)
        res.json = (body) => json(typeof mod.externalDashflowPayload === 'function' ? mod.externalDashflowPayload(body) : body)
        next()
    } catch (error) {
        next(error)
    }
})
// Team links require an interactive session; a harness API key cannot enumerate snapshots.
router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!dashFlowsEnabled()) return next(new AppError(403, 'Dashflows is off. Turn it on in Admin > Server Settings > Advanced.'))
    if (req.user?.apiKeyId ? accessRollout() !== 'on' || !accessContext(req) : !req.user?.id)
        return next(new AppError(403, 'Sign in to your team to use Dashflows.'))
    next()
})
const view = requireAnyPermission('chatflows:view', 'dashflows:view')
const edit = requireAnyPermission('chatflows:update', 'dashflows:design')
const review = requireAnyPermission('chatflows:update', 'dashflows:design', 'dashflows:publish', 'dashflows:manage')
const publish = requireAnyPermission('chatflows:update', 'dashflows:publish')
const share = requireAnyPermission('chatflows:update', 'dashflows:share-public')
const action =
    (fn: (req: Request, res: Response, workspace: string) => Promise<unknown>) =>
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const ws = requireWorkspaceIdFromReq(req)
            if (req.params.id) {
                // Published snapshots have their own reader policy. The private draft remains owner-only.
                const publicationRead =
                    !req.user?.apiKeyId &&
                    ((req.method === 'GET' && ['/:id/published', '/:id/cards/:cardId/export'].includes(req.route.path)) ||
                        (req.method === 'POST' && req.route.path === '/:id/view'))
                if (!publicationRead)
                    await (await runtime()).dashStore().assertVisible(req.params.id, ws, req.user?.apiKeyId ? null : req.user?.id)
            }
            await fn(req, res, ws)
        } catch (error) {
            // A writer waiting behind the boot-time copy of dashflows.sqlite gets a retryable conflict, never a 503.
            if (dashFlowsBusy(error)) return next(new AppError(409, 'Dash Flows is busy. Try again.'))
            const mod = await runtime()
            if (error instanceof mod.DashFlowError) {
                const mapped = new AppError((error as any).status, (error as Error).message)
                if (Array.isArray((error as any).problems)) mapped.problems = (error as any).problems
                return next(mapped)
            }
            next(error)
        }
    }
router.get(
    '/',
    review,
    action(async (req, res, ws) => res.json(await (await runtime()).dashStore().list(ws, req.user!.id)))
)
router.get(
    '/publications',
    view,
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to browse team publications.')
        return res.json(await (await runtime()).dashStore().listPublications(ws, req.user!.id))
    })
)
const sqlAuthor = requireAnyPermission('dashflows:author-sql')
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
// Single-use summaries require a separate credential opt-in. They never add
// relations to a harness or turn a personal preview into a shared dataset.
for (const operation of ['catalog', 'preview']) {
    router.post(
        '/database/' + operation,
        interactive,
        requireOwner(),
        edit,
        sqlAuthor,
        harnessRunRateLimit('start', 3),
        action(async (req, res, ws) => res.json(await privateSummary(ws, req.user!.id || '', req.body, operation === 'preview')))
    )
}
router.post(
    '/datasets/:name/guide',
    edit,
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => {
        const { nodeId, relation, group, measure } = req.body || {}
        if (
            typeof nodeId !== 'string' ||
            typeof relation !== 'string' ||
            Object.keys(req.body).some((key) => !['nodeId', 'relation', 'measure', 'group'].includes(key))
        )
            throw new AppError(400, 'Choose an approved connection and table.')
        const record = await harnessesService.getHarness(req.params.name, ws)
        const schema = await datasetSchema(record, ws, nodeId, relation)
        if (group === undefined && measure === undefined) return res.json({ fields: guideFields(schema.typedColumns || []) })
        const sql = guideQuery(relation, schema.typedColumns || [], measure, group)
        const result = await testDataset(
            record,
            ws,
            req.user,
            { nodeId, sql, params: [], sampleValues: {}, title: 'Guided summary' },
            false,
            100
        )
        if (result.limited) throw new AppError(422, 'This result is incomplete. Choose a field with fewer groups or remove the breakdown.')
        return res.json({ sql, ...checkedSummary({ rows: result.rows, total: result.count }, group !== null) })
    })
)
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
    requireAnyPermission('dashflows:manage'),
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
    edit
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
router.get(
    '/sources/:name/queries',
    edit,
    harnessRunRateLimit('read'),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to browse saved queries.')
        res.setHeader('Cache-Control', 'no-store')
        return res.json(
            await listHarnessQueries(req.params.name, ws, {
                q: req.query.q,
                readyOnly: req.query.readyOnly,
                kind: req.query.kind,
                current: req.query.current
            })
        )
    })
)
router.post(
    '/sources/:name/query-previews',
    edit,
    harnessRunRateLimit('start', 12),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to preview saved queries.')
        res.setHeader('Cache-Control', 'no-store')
        const controller = new AbortController()
        const onClose = () => {
            if (!res.writableEnded) controller.abort()
        }
        req.on('close', onClose)
        try {
            return res.json(await previewHarnessQueries(req.params.name, req.body, ws, req.user?.id, { signal: controller.signal }))
        } finally {
            req.off('close', onClose)
        }
    })
)
router.post(
    '/',
    edit,
    action(async (req, res, ws) => res.json(await saveDashboard(req, ws)))
)
router.post(
    '/proposal',
    edit,
    harnessRunRateLimit('start', 3),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to propose a dashboard card.')
        return res.json(await proposeDashboard(req.body, ws))
    })
)
router.post(
    '/validate-card',
    interactive,
    edit,
    action(async (req, res, ws) => {
        res.setHeader('Cache-Control', 'no-store')
        return res.json(await validateCard(req.body?.harness, req.body?.card, ws, req.user?.id))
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
router.post('/:id/accounts/:accountId/report', edit, harnessRunRateLimit('start', 3), bearerDashboardReport)
const viewLimit = harnessRunRateLimit('start', 12)
const refreshViewLimit = harnessRunRateLimit('start', 3)
for (const draft of [false, true]) {
    router.post(
        draft ? '/:id/draft-view' : '/:id/view',
        draft ? edit : view,
        (req, _res, next) => (req.user?.apiKeyId ? next(new AppError(403, 'Sign in to filter this dashboard.')) : next()),
        (req, res, next) => (req.body?.refresh === true ? refreshViewLimit : viewLimit)(req, res, next),
        action(async (req, res, ws) => {
            const controller = new AbortController()
            const onClose = () => {
                if (!res.writableEnded) controller.abort()
            }
            const cleanup = () => {
                res.off('close', onClose)
                res.off('finish', cleanup)
            }
            res.on('close', onClose)
            res.on('finish', cleanup)
            try {
                return res.json(await filteredView(req, ws, { signal: controller.signal, draft }))
            } finally {
                cleanup()
            }
        })
    )
}
router.post(
    '/:id/filters/save-defaults',
    edit,
    action(async (req, res, ws) => res.json(await saveFilterDefaults(req, ws)))
)
router.get('/:id/reports/:runId', view, harnessRunRateLimit('read'), bearerDashboardResult)
router.get(
    '/:id/published',
    view,
    action(async (req, res, ws) => {
        const result = await (await runtime()).dashStore().published(req.params.id, ws)
        await harnessesService.getHarness(result.definition.harness, ws)
        await completeAccessKeyAdmission(req)
        res.setHeader('Cache-Control', 'no-store')
        if (result.definition.audience) {
            const scoped = (await runtime()).readerPublication(result, req.user?.apiKeyId ? null : req.user?.id)
            if (!scoped) throw new AppError(403, 'This account has no access to this publication.')
            return res.json(scoped)
        }
        return res.json(result)
    })
)
router.get(
    '/:id',
    review,
    action(async (req, res, ws) => {
        res.setHeader('Cache-Control', 'no-store')
        const draft = await (await runtime()).dashStore().get(req.params.id, ws)
        return res.json(await privateDashboardEvidence(req, ws, draft))
    })
)
router.get(
    '/:id/refresh-status',
    (req, res, next) => (req.user?.apiKeyId ? view : edit)(req, res, next),
    action(async (req, res, ws) => {
        const status = await (await runtime()).dashStore().status(req.params.id, ws)
        await completeAccessKeyAdmission(req)
        return res.json(status)
    })
)
router.get(
    '/:id/cards/:cardId/export',
    view,
    requireAnyPermission('dashflows:export'),
    action(async (req, res, ws) => {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to export this card.')
        const publication = await (await runtime()).dashStore().published(req.params.id, ws)
        await harnessesService.getHarness(publication.definition.harness, ws)
        const scoped = publication.definition.audience ? (await runtime()).readerPublication(publication, req.user!.id) : publication
        if (!scoped) throw new AppError(403, 'This account has no access to this publication.')
        const csv = publishedCardCsv(scoped, req.params.cardId, req.query)
        await auditDashboard(req, ws, req.params.id, 'export')
        return res.attachment('dashboard-card.csv').type('text/csv').send(csv)
    })
)
router.get(
    '/:id/template',
    edit,
    action(async (req, res, ws) => {
        const mod = await runtime()
        const record = await mod.dashStore().get(req.params.id, ws)
        return res.json(mod.layoutTemplate(record.definition))
    })
)
router.post(
    '/validate-json',
    interactive,
    edit,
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
        return res.json(await saveDashboard(req, ws))
    })
)
router.get(
    '/:id/history',
    review,
    action(async (req, res, ws) => res.json(await (await runtime()).dashStore().history(req.params.id, ws)))
)
router.post(
    '/:id/owner',
    requireAnyPermission('dashflows:manage'),
    action(async (req, res, ws) => {
        const owner = req.body?.owner
        if (req.user?.apiKeyId || typeof owner !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner))
            throw new AppError(400, 'Choose a team member.')
        const membership = await readWorkspaceUserByUserId(owner)
        if (!membership.some((m) => m.workspaceId === ws && m.status === WorkspaceUserStatus.ACTIVE))
            throw new AppError(400, 'Choose an active member of this team.')
        const row = await (await runtime()).dashStore().transferOwner(req.params.id, ws, req.body.revision, owner)
        await auditDashboard(req, ws, req.params.id, 'transfer-owner')
        return res.json(row)
    })
)
router.post(
    '/:id/archive',
    publish,
    action(async (req, res, ws) => {
        if (typeof req.body?.archived !== 'boolean') throw new AppError(400, 'Select archive or restore.')
        const row = await (await runtime()).dashStore().archive(req.params.id, ws, req.body.revision, req.body.archived)
        await auditDashboard(req, ws, req.params.id, req.body.archived ? 'archive' : 'restore')
        return res.json(row)
    })
)
router.put(
    '/:id',
    edit,
    action(async (req, res, ws) => res.json(await saveDashboard(req, ws)))
)
router.post(
    '/:id/refresh',
    edit,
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
    edit,
    action(async (req, res, ws) => res.json(await (await runtime()).dashStore().cancel(req.params.id, ws, req.body?.runId)))
)
router.post(
    '/:id/publish',
    publish,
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
        if (req.body.allowPublicCsvExport !== undefined && typeof req.body.allowPublicCsvExport !== 'boolean')
            throw new AppError(400, 'Invalid public CSV export setting.')
        let interactiveOptions = {}
        if (req.body.interactive !== undefined) {
            if (req.body.public === true) throw new AppError(400, 'Interactive filters need a signed-in team publication.')
            const store = mod.dashStore(),
                draft = await store.get(req.params.id, ws)
            const definition = draft.definition,
                snapshot = draft.snapshot
            const interactive = mod.validateInteractiveOption(req.body.interactive, definition)
            if (!snapshot) throw new AppError(409, 'Refresh the saved draft before publishing.')
            const resolution = await resolveCardSources(definition.harness, ws, {
                mode: 'metadata',
                actor: req.user?.id,
                cards: definition.cards,
                strictWorkspace: true
            })
            if (resolution.kind !== 'harness') throw new AppError(422, 'Filters need a tested harness source.')
            const { items, connectionFingerprints } = resolution
            const changed = () =>
                new AppError(
                    409,
                    'A tested source changed since this dashboard was refreshed. Select the source again, refresh, then publish.'
                )
            for (const card of definition.cards)
                for (const ref of [card, card.lookup].filter(Boolean)) {
                    if (items.find((i: any) => i.key === ref.source)?.hash !== ref.hash) throw changed()
                }
            const connections = await store.snapshotConnections(req.params.id, ws)
            if (connections.snapshot !== snapshot.id) throw new AppError(409, 'Refresh the saved draft before publishing.')
            for (const card of definition.cards) {
                const data = snapshot.cards.find((c: any) => c.cardId === card.id)
                if (data?.source?.hash !== card.hash || (card.lookup && data.source.lookup?.hash !== card.lookup.hash)) throw changed()
                for (const [ref, slot] of [
                    [card, 'source'],
                    [card.lookup, 'lookup']
                ] as const) {
                    if (!ref) continue
                    const item = items.find((i: any) => i.key === ref.source)!
                    const current = connectionFingerprints.get(`${item.specialist}:${item.bindingIndex}`)
                    if (!current || connections.cards[card.id]?.[slot] !== current)
                        throw new AppError(
                            422,
                            'Dashboard snapshot was refreshed against a different connection; refresh the dashboard before publishing interactively'
                        )
                }
            }
            const checked = {
                ...definition,
                cards: definition.cards.filter((c: any) =>
                    [c, c.lookup].filter(Boolean).every((r: any) => items.find((i: any) => i.key === r.source)?.columns?.length)
                )
            }
            const problems = [...mod.validateBindings(checked, items, { filters: false }), ...mod.validateFilters(definition, items)]
            if (problems.length) {
                const error = new AppError(422, 'Check the dashboard filters.')
                error.problems = problems
                throw error
            }
            const filterDescriptors = mod.resolveFilterDescriptors(definition, interactive.filters, items)
            const query = await loadHarness('./runtime/pinned-query.mjs')
            for (const filter of definition.filters.filter((f: any) => interactive.filters.includes(f.id)))
                for (const target of filter.targets) {
                    const card = definition.cards.find((c: any) => c.id === target.cardId)
                    const item = items.find((i: any) => i.key === card.source)!
                    const values = query.collectParamProblems(item.params, card.params).values
                    const saved = snapshot.cards.find((c: any) => c.cardId === card.id).source.params || {}
                    const recorded = query.collectParamProblems(
                        item.params,
                        Object.fromEntries(item.params.map((p: any) => [p.name, saved[p.name] ?? null]))
                    )
                    if (recorded.problems.length) throw changed()
                    for (const name of [target.param, target.endParam].filter(Boolean))
                        if ((values.get(name) ?? null) !== (recorded.values.get(name) ?? null)) throw changed()
                }
            interactiveOptions = { interactive, filterDescriptors, expectedSnapshot: snapshot.id }
        }
        const row = await mod.dashStore().publish(req.params.id, ws, req.body.revision, req.body.public === true, {
            owner: req.user?.apiKeyId ? undefined : req.user?.id,
            audience,
            replaceAudience: !req.user?.apiKeyId && req.body.replaceAudience === true,
            password: req.body.password,
            allowPublicCsvExport: req.body.public === true ? req.body.allowPublicCsvExport : false,
            ...interactiveOptions
        })
        await auditDashboard(
            req,
            ws,
            req.params.id,
            req.body.public === true ? 'publish-public' : req.body.interactive !== undefined ? 'publish-team-interactive' : 'publish-team'
        )
        return res.json(row)
    })
)
router.delete(
    '/:id/publish',
    publish,
    action(async (req, res, ws) => {
        await (await runtime()).dashStore().unpublish(req.params.id, ws)
        await auditDashboard(req, ws, req.params.id, 'unpublish')
        res.sendStatus(204)
    })
)
router.delete(
    '/:id',
    publish,
    action(async (req, res, ws) => {
        if (!Number.isSafeInteger(req.body?.revision) || req.body.revision < 1)
            throw new AppError(400, 'Reload this dashboard before deleting it.')
        const result = await (await runtime()).dashStore().remove(req.params.id, ws, req.body.revision)
        await auditDashboard(req, ws, req.params.id, 'delete')
        return res.json(result)
    })
)
export default router

export { default as publicDashflowsRouter } from './public'

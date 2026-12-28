import express, { Request } from 'express'
import request from 'supertest'
import { setTeamPermissionLookup } from '../../identity/rbac'
import * as scope from '../../identity/workspaceScope'
import { auditDashboard } from '../../services/dashflows/audit'
import { AppError } from '../../errors/appError'

jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }))

jest.mock('../../services/dashflows/audit', () => ({ auditDashboard: jest.fn() }))

const published = jest.fn((_id: string, workspace: string) => {
    if (workspace !== 'team-a') throw new AppError(404, 'Dashboard not found.')
    return { definition: { harness: 'synthetic-contract' }, snapshot: { id: 'stored-data' } }
})
const startRefresh = jest.fn(async (id: string, _workspace: string, _preferCache = false) => ({ id, refreshing: true }))
class mockDashFlowError extends Error {
    constructor(message: string, public status = 400) {
        super(message)
    }
}
const store = {
    designerSettings: jest.fn(),
    saveDesignerSettings: jest.fn(),
    assertVisible: jest.fn(),
    transferOwner: jest.fn(),
    listPublications: jest.fn(() => []),
    status: jest.fn(() => ({ refreshing: true, refreshProgress: { phase: 'views', completed: 12, total: 20 } })),
    cancel: jest.fn(() => ({ refreshing: false, refreshProgress: { status: 'cancelled' } })),
    published,
    get: jest.fn(),
    list: jest.fn(() => []),
    publish: jest.fn(),
    unpublish: jest.fn(),
    archive: jest.fn(),
    remove: jest.fn()
}
const mockValidateCard = jest.fn(async () => ({
    ok: true,
    problems: [],
    warnings: [],
    outputColumns: [],
    nested: false,
    compatibility: {}
}))
const mockValidateJson = jest.fn(async (body: unknown, _ws: string) => body)
jest.mock('../../services/dashflows', () => ({
    validateCard: (...args: unknown[]) => (mockValidateCard as Function)(...args),
    validateDashboardJson: (body: unknown, ws: string) => mockValidateJson(body, ws),
    runtime: async () => ({ dashStore: () => store, DashFlowError: mockDashFlowError, validAudience: () => true }),
    startDashboardRefresh: (id: string, workspace: string, preferCache: boolean) => startRefresh(id, workspace, preferCache),
    saveDashboard: jest.fn(),
    sources: jest.fn()
}))
const mockPreviewHarnessQueries = jest.fn(async (name: string, _body?: unknown, _ws?: string, _actor?: string, _opts?: unknown) => ({
    harness: name,
    total: 0,
    nextKeys: [],
    queries: []
}))
jest.mock('../../services/dashflows/queryPreviews', () => ({
    previewHarnessQueries: (name: string, body: unknown, ws: string, actor?: string, opts?: unknown) =>
        mockPreviewHarnessQueries(name, body, ws, actor, opts)
}))
const mockListHarnessQueries = jest.fn(async (name: string, _ws?: string, _params?: unknown) => ({
    harness: name,
    total: 0,
    readyCount: 0,
    untestedCount: 0,
    duplicatesRemoved: 0,
    queries: []
}))
jest.mock('../../services/dashflows/queryCatalog', () => ({
    listHarnessQueries: (name: string, ws: string, params?: unknown) => mockListHarnessQueries(name, ws, params)
}))
jest.mock('../../services/harnesses', () => ({ __esModule: true, default: { getHarness: jest.fn(async () => ({})) } }))
import router from '.'

function app(user?: object) {
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = user as Express.User
        next()
    })
    server.use('/dashflows', router)
    server.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    return server
}
const viewer = { id: 'viewer', activeWorkspaceId: 'team-a', activeOrganizationId: 'org' }
const editor = { ...viewer, id: 'editor' }
const previousDashFlows = process.env.CUTTLELY_DASH_FLOWS
beforeEach(() => {
    jest.clearAllMocks()
    process.env.CUTTLELY_DASH_FLOWS = 'true'
    setTeamPermissionLookup({
        accessFor: async (id) => ({
            owner: false,
            permissions: id === 'editor' ? ['chatflows:view', 'chatflows:update'] : ['chatflows:view']
        })
    })
})
afterEach(() => setTeamPermissionLookup(null))
afterAll(() => {
    if (previousDashFlows === undefined) delete process.env.CUTTLELY_DASH_FLOWS
    else process.env.CUTTLELY_DASH_FLOWS = previousDashFlows
})
it('refuses every Dashflows route when explicitly disabled', async () => {
    process.env.CUTTLELY_DASH_FLOWS = 'false'
    for (const response of [
        await request(app(editor)).get('/dashflows'),
        await request(app(viewer)).get('/dashflows/demo/published'),
        await request(app(editor)).post('/dashflows/demo/refresh')
    ]) {
        expect(response.status).toBe(403)
        expect(response.body.message).toContain('Advanced')
    }
    expect(store.list).not.toHaveBeenCalled()
    expect(startRefresh).not.toHaveBeenCalled()
})
it('requires a signed-in session even for published snapshots', async () => {
    expect((await request(app()).get('/dashflows/demo/published')).status).toBe(403)
    expect(
        (
            await request(app({ apiKeyId: 'key', activeWorkspaceId: 'team-a', permissions: ['chatflows:view'] })).get(
                '/dashflows/demo/published'
            )
        ).status
    ).toBe(403)
    expect(published).not.toHaveBeenCalled()
})
it('serves only stored published data to viewers without executing the source', async () => {
    const res = await request(app(viewer)).get('/dashflows/demo/published')
    expect(res.status).toBe(200)
    expect(res.body.snapshot.id).toBe('stored-data')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(startRefresh).not.toHaveBeenCalled()
})
it('keeps drafts, source catalog and writes unavailable to viewers', async () => {
    for (const endpoint of ['/dashflows', '/dashflows/demo', '/dashflows/demo/refresh-status', '/dashflows/sources/synthetic-contract'])
        expect((await request(app(viewer)).get(endpoint)).status).toBe(403)
    for (const endpoint of ['/dashflows/demo/refresh', '/dashflows/demo/publish', '/dashflows/demo/cancel-refresh'])
        expect((await request(app(viewer)).post(endpoint).send({})).status).toBe(403)
    expect((await request(app(viewer)).delete('/dashflows/demo/publish')).status).toBe(403)
    expect(startRefresh).not.toHaveBeenCalled()
    expect(store.get).not.toHaveBeenCalled()
})
it('scopes published access to the current team', async () => {
    expect((await request(app({ ...viewer, activeWorkspaceId: 'team-b' })).get('/dashflows/demo/published')).status).toBe(404)
    expect(published).toHaveBeenCalledWith('demo', 'team-b')
})
it('allows a builder to revoke publication with the workspace scope', async () => {
    expect((await request(app(editor)).delete('/dashflows/demo/publish')).status).toBe(204)
    expect(store.unpublish).toHaveBeenCalledWith('demo', 'team-a')
})
it('accepts a refresh without waiting for its background materialization', async () => {
    const res = await request(app(editor)).post('/dashflows/demo/refresh')
    expect(res.status).toBe(202)
    expect(res.body).toEqual({ id: 'demo', refreshing: true })
    expect(startRefresh).toHaveBeenCalledWith('demo', 'team-a', false)
})

it('only an explicit cache preference reuses source results for an authorized range change', async () => {
    await request(app(editor)).post('/dashflows/demo/refresh').send({ preferCache: true }).expect(202)
    expect(startRefresh).toHaveBeenLastCalledWith('demo', 'team-a', true)
    await request(app(editor)).post('/dashflows/demo/refresh').send({ preferCache: 'true' }).expect(202)
    expect(startRefresh).toHaveBeenLastCalledWith('demo', 'team-a', false)
})

it('returns scoped refresh progress without retransmitting dashboard snapshots', async () => {
    const response = await request(app(editor)).get('/dashflows/demo/refresh-status').expect(200)
    expect(store.status).toHaveBeenCalledWith('demo', 'team-a')
    expect(response.body.refreshProgress.completed).toBe(12)
    expect(response.body.snapshot).toBeUndefined()
    expect(startRefresh).not.toHaveBeenCalled()
})

it('cancels only the requested refresh in the builder workspace', async () => {
    await request(app(editor)).post('/dashflows/demo/cancel-refresh').send({ runId: 'current-run' }).expect(200)
    expect(store.cancel).toHaveBeenCalledWith('demo', 'team-a', 'current-run')
})
it('maps a SQLite busy error from the store to a retryable 409, never a 503', async () => {
    const busy = (errcode: number) => Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode })
    ;(store.list as jest.Mock).mockImplementationOnce(() => {
        throw busy(5)
    })
    const listed = await request(app(editor)).get('/dashflows')
    expect(listed.status).toBe(409)
    expect(listed.body.message).toBe('Dash Flows is busy. Try again.')
    ;(store.cancel as jest.Mock).mockImplementationOnce(() => Promise.reject(busy(517)))
    const cancelled = await request(app(editor)).post('/dashflows/demo/cancel-refresh').send({ runId: 'run' })
    expect(cancelled.status).toBe(409)
    expect(cancelled.body.message).toBe('Dash Flows is busy. Try again.')
    ;(store.get as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('another failure')))
    expect((await request(app(editor)).get('/dashflows/demo')).status).toBe(500)
})

it('answers 503 while Dash Flows storage is mid-move, instead of creating an empty store', async () => {
    ;(store.list as jest.Mock).mockImplementationOnce(() => {
        throw new mockDashFlowError('Dash Flows storage is mid-move; check the start log.', 503)
    })
    const listed = await request(app(editor)).get('/dashflows')
    expect(listed.status).toBe(503)
    expect(listed.body.message).toBe('Dash Flows storage is mid-move; check the start log.')
})

it('separates dashboard design, team publication and public sharing', async () => {
    const as = (permission: string) => setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: [permission] }) })
    as('dashflows:design')
    expect((await request(app(editor)).get('/dashflows')).status).toBe(200)
    expect((await request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1 })).status).toBe(403)
    as('dashflows:publish')
    expect((await request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1 })).status).toBe(200)
    expect((await request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1, public: true })).status).toBe(403)
    expect((await request(app(editor)).post('/dashflows').send({})).status).toBe(403)
})

it('separates design, publication and export grants for native roles', async () => {
    const grants: Record<string, string[]> = {
        design: ['dashflows:design'],
        view: ['dashflows:view'],
        release: ['dashflows:publish']
    }
    setTeamPermissionLookup({ accessFor: async (userId) => ({ owner: false, permissions: grants[userId] || [] }) })
    expect((await request(app({ ...viewer, id: 'view' })).get('/dashflows/demo/published')).status).toBe(200)
    expect((await request(app({ ...viewer, id: 'view' })).get('/dashflows/demo/cards/a/export')).status).toBe(403)
    expect(
        (
            await request(app({ ...viewer, id: 'design' }))
                .post('/dashflows/demo/publish')
                .send({ revision: 1 })
        ).status
    ).toBe(403)
    expect(
        (
            await request(app({ ...viewer, id: 'release' }))
                .post('/dashflows/demo/publish')
                .send({ revision: 1, public: true })
        ).status
    ).toBe(403)
    expect(
        (
            await request(app({ ...viewer, id: 'release' }))
                .post('/dashflows/demo/publish')
                .send({ revision: 1 })
        ).status
    ).toBe(200)
})

it('archives, restores and deletes with publish permission and records the audit actions', async () => {
    store.archive.mockResolvedValue({ id: 'demo', revision: 4, definition: { archived: true } })
    store.remove.mockResolvedValue({ id: 'demo', deleted: true })
    expect((await request(app(viewer)).post('/dashflows/demo/archive').send({ revision: 3, archived: true })).status).toBe(403)
    expect((await request(app(viewer)).delete('/dashflows/demo').send({ revision: 3 })).status).toBe(403)
    expect(store.archive).not.toHaveBeenCalled()
    expect(store.remove).not.toHaveBeenCalled()
    const editorApp = app(editor)
    expect((await request(editorApp).post('/dashflows/demo/archive').send({ revision: 3, archived: true })).status).toBe(200)
    expect(auditDashboard).toHaveBeenCalledWith(expect.anything(), 'team-a', 'demo', 'archive')
    store.archive.mockResolvedValue({ id: 'demo', revision: 5, definition: {} })
    expect((await request(editorApp).post('/dashflows/demo/archive').send({ revision: 4, archived: false })).status).toBe(200)
    expect(auditDashboard).toHaveBeenCalledWith(expect.anything(), 'team-a', 'demo', 'restore')
    expect((await request(editorApp).delete('/dashflows/demo').send({ revision: 3 })).status).toBe(200)
    expect(store.assertVisible).toHaveBeenCalledWith('demo', 'team-a', 'editor')
    expect(store.remove).toHaveBeenCalledWith('demo', 'team-a', 3)
    expect(auditDashboard).toHaveBeenCalledWith(expect.anything(), 'team-a', 'demo', 'delete')
    store.remove.mockRejectedValueOnce(new mockDashFlowError('Archive this dashboard before deleting it.', 409))
    const unarchived = await request(editorApp).delete('/dashflows/demo').send({ revision: 3 })
    expect(unarchived.status).toBe(409)
    expect(unarchived.body.message).toBe('Archive this dashboard before deleting it.')
    store.assertVisible.mockImplementationOnce(() => {
        throw new mockDashFlowError('Dashboard not found.', 404)
    })
    expect((await request(editorApp).delete('/dashflows/other').send({ revision: 3 })).status).toBe(404)
    store.assertVisible.mockImplementation((id: string, workspace: string) => {
        if (workspace !== 'team-a') throw new mockDashFlowError('Dashboard not found.', 404)
    })
    expect(
        (
            await request(app({ ...editor, activeWorkspaceId: 'team-b' }))
                .delete('/dashflows/demo')
                .send({ revision: 3 })
        ).status
    ).toBe(404)
})

it('lets viewers discover frozen publications under their authenticated team and identity', async () => {
    const res = await request(app(viewer)).get('/dashflows/publications')
    expect(res.status).toBe(200)
    expect(store.listPublications).toHaveBeenCalledWith('team-a', 'viewer')
    expect(store.list).not.toHaveBeenCalled()
})
it('requires the manage grant and an active member of this exact team to transfer a dashboard', async () => {
    const owner = '00000000-0000-4000-8000-000000000002'
    const transfer = () => request(app(editor)).post('/dashflows/demo/owner').send({ owner, revision: 4 })
    expect((await transfer()).status).toBe(403)
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:manage'] }) })
    const lookup = jest.spyOn(scope, 'readWorkspaceUserByUserId').mockResolvedValue([{ workspaceId: 'team-b', status: 'active' }] as never)
    try {
        expect((await transfer()).status).toBe(400)
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'disable' }] as never)
        expect((await transfer()).status).toBe(400)
        expect(store.transferOwner).not.toHaveBeenCalled()
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }] as never)
        store.transferOwner.mockResolvedValue({ id: 'demo', revision: 5 })
        expect((await transfer()).status).toBe(200)
        expect(store.transferOwner).toHaveBeenCalledWith('demo', 'team-a', 4, owner)
        expect(auditDashboard).toHaveBeenCalledWith(expect.anything(), 'team-a', 'demo', 'transfer-owner')
    } finally {
        lookup.mockRestore()
    }
})

it('requires the separate SQL-author grant and an interactive session to author datasets', async () => {
    for (const route of ['/dashflows/datasets', '/dashflows/datasets/example', '/dashflows/datasets/example/schema']) {
        expect((await request(app(editor)).get(route)).status).toBe(403)
    }
    expect((await request(app(editor)).post('/dashflows/datasets/example/save').send({})).status).toBe(403)
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:author-sql'] }) })
    expect(
        (
            await request(app({ ...editor, apiKeyId: 'key' }))
                .post('/dashflows/datasets/example/save')
                .send({})
        ).status
    ).toBe(403)
})

it('requires design access to request an assisted dashboard proposal', async () => {
    const denied = await request(app(viewer)).post('/dashflows/proposal').send({})
    expect(denied.status).toBe(403)
    const designer = await request(app(editor)).post('/dashflows/proposal').send({})
    expect(designer.status).toBe(400)
})

it('keeps private data and design endpoints behind signed-in editor access', async () => {
    for (const actor of [undefined, viewer, { ...editor, apiKeyId: 'key' }]) {
        const user = request(app(actor))
        for (const call of [
            user.get('/dashflows/uploads'),
            user.get('/dashflows/uploads/demo'),
            user.post('/dashflows/uploads'),
            user.post('/dashflows/uploads/design'),
            user.post('/dashflows/uploads/preview'),
            user.delete('/dashflows/uploads/demo')
        ]) {
            await call.expect(403)
        }
    }
})

it('requires a workspace manager for friendly defaults and an interactive publisher for reader discovery', async () => {
    await request(app(editor)).put('/dashflows/designer-settings').send({}).expect(403)
    await request(app(viewer)).get('/dashflows/readers').expect(403)
    await request(app({ ...editor, apiKeyId: 'key' }))
        .get('/dashflows/readers')
        .expect(403)
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:manage'] }) })
    await request(app(editor)).put('/dashflows/designer-settings').send({ name: 'Test', label: '', description: '' }).expect(400)
    await request(app(editor)).put('/dashflows/designer-settings').send({ name: 'Test', label: 'Sales', description: '' }).expect(422)
})

it('publishes only for named readers from the active workspace and refuses a public combination', async () => {
    const members = jest.spyOn(scope, 'listActiveWorkspaceMembers').mockResolvedValue([{ id: 'viewer', name: 'Local reader' }])
    try {
        const call = (userId: string, share = false) =>
            request(app(editor))
                .post('/dashflows/demo/publish')
                .send({ revision: 2, public: share, audience: { readers: [{ userId }] } })
        await call('visitor').expect(403)
        await call('viewer', true).expect(400)
        expect(store.publish).not.toHaveBeenCalled()
        await call('viewer').expect(200)
        expect(members).toHaveBeenCalledWith('team-a')
        expect(store.publish).toHaveBeenCalledWith(
            'demo',
            'team-a',
            2,
            false,
            expect.objectContaining({ owner: 'editor', audience: { readers: [{ userId: 'viewer' }] } })
        )
    } finally {
        members.mockRestore()
    }
})

it('keeps model details owner-only and never accepts a different active workspace', async () => {
    const model = { credential: 'ref', nodeName: 'example', modelName: 'demo' }
    store.designerSettings.mockResolvedValue({ designerModel: model })
    await request(app(editor)).get('/dashflows/designer-model').expect(403)
    await request(app(editor)).put('/dashflows/designer-model').send({ workspaceId: 'team-a', model: null }).expect(403)
    await request(app(editor)).post('/dashflows/designer-model/test').send({}).expect(403)
    await request(app(editor)).get('/dashflows/designer-mode').expect(200, { configured: true })
    setTeamPermissionLookup({ accessFor: async () => ({ owner: true, permissions: [] }) })
    const owner = { id: 'owner', activeWorkspaceId: 'team-a' }
    const result = await request(app(owner)).get('/dashflows/designer-model').expect(200)
    expect(result.body).toMatchObject({
        model,
        workspaceId: 'team-a',
        instructions: expect.stringContaining('packaged report'),
        instructionVersion: 2
    })
    await request(app(owner)).put('/dashflows/designer-model').send({ workspaceId: 'team-b', model: null }).expect(409)
    await request(app(owner))
        .put('/dashflows/designer-model')
        .send({ workspaceId: 'team-a', model: { ...model, inputs: { endpoint: 'bad' } } })
        .expect(422)
    expect(store.saveDesignerSettings).not.toHaveBeenCalled()
    await request(app(owner)).put('/dashflows/designer-model').send({ workspaceId: 'team-a', model: null }).expect(204)
    expect(store.saveDesignerSettings).toHaveBeenCalledWith('team-a', { designerModel: null })
})

it('allows only interactive designers to preflight dashboard JSON in their workspace without saving', async () => {
    const body = { title: 'Review', harness: 'sales', cards: [] }
    await request(app(viewer)).post('/dashflows/validate-json').send(body).expect(403)
    await request(app({ ...editor, apiKeyId: 'key' }))
        .post('/dashflows/validate-json')
        .send(body)
        .expect(403)
    const response = await request(app(editor)).post('/dashflows/validate-json').send(body).expect(200)
    expect(response.body).toEqual({ definition: body })
    expect(mockValidateJson).toHaveBeenCalledTimes(1)
    expect(mockValidateJson).toHaveBeenCalledWith(body, 'team-a')
    expect(startRefresh).not.toHaveBeenCalled()
    expect(store.publish).not.toHaveBeenCalled()
})

it('gates POST /sources/:name/query-previews to signed-in editors with no-store header', async () => {
    await request(app(viewer)).post('/dashflows/sources/sales/query-previews').send({}).expect(403)
    await request(app({ ...editor, apiKeyId: 'key' }))
        .post('/dashflows/sources/sales/query-previews')
        .send({})
        .expect(403)
    const response = await request(app(editor))
        .post('/dashflows/sources/sales/query-previews')
        .send({ keys: ['a:0:pq_1'] })
        .expect(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toEqual({ harness: 'sales', total: 0, nextKeys: [], queries: [] })
    expect(mockPreviewHarnessQueries).toHaveBeenCalledWith(
        'sales',
        { keys: ['a:0:pq_1'] },
        'team-a',
        'editor',
        expect.objectContaining({ signal: expect.any(Object) })
    )
})

it('gates GET /sources/:name/queries to signed-in editors with no-store header and passes q/readyOnly', async () => {
    await request(app(viewer)).get('/dashflows/sources/sales/queries').expect(403)
    await request(app({ ...editor, apiKeyId: 'key' }))
        .get('/dashflows/sources/sales/queries')
        .expect(403)
    const response = await request(app(editor)).get('/dashflows/sources/sales/queries?q=revenue&readyOnly=true').expect(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toEqual({
        harness: 'sales',
        total: 0,
        readyCount: 0,
        untestedCount: 0,
        duplicatesRemoved: 0,
        queries: []
    })
    expect(mockListHarnessQueries).toHaveBeenCalledWith('sales', 'team-a', {
        q: 'revenue',
        readyOnly: 'true',
        kind: undefined,
        current: undefined
    })
})

it('keeps summary connections owner-only and requires interactive SQL authoring for guided previews', async () => {
    for (const url of ['/dashflows/database/catalog', '/dashflows/database/preview', '/dashflows/datasets/demo/guide']) {
        expect((await request(app(editor)).post(url).send({})).status).toBe(403)
        expect(
            (
                await request(app({ ...editor, apiKeyId: 'key' }))
                    .post(url)
                    .send({})
            ).status
        ).toBe(403)
    }
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:author-sql', 'dashflows:design'] }) })
    expect((await request(app(editor)).post('/dashflows/database/catalog').send({})).status).toBe(403)
    expect((await request(app(editor)).post('/dashflows/datasets/demo/guide').send({ sql: 'SELECT 1' })).status).toBe(400)
})

it('requires an interactive editor for isolated validation and forwards card and workspace', async () => {
    const body = { harness: 'synthetic-harness', card: { id: 'synthetic-card', drilldown: { cardId: 'detail' } } }
    await request(app(viewer)).post('/dashflows/validate-card').send(body).expect(403)
    await request(app({ ...editor, apiKeyId: 'key' }))
        .post('/dashflows/validate-card')
        .send(body)
        .expect(403)
    const result = await request(app(editor)).post('/dashflows/validate-card').send(body).expect(200)
    expect(result.headers['cache-control']).toBe('no-store')
    expect(result.body).toMatchObject({ ok: true })
    expect(mockValidateCard).toHaveBeenCalledWith(body.harness, body.card, 'team-a', editor.id)
})

it('passes source picker kind and current to the catalog service', async () => {
    await request(app(editor)).get('/dashflows/sources/synthetic/queries?kind=bar&current=analyst%3A0%3Atotals').expect(200)
    expect(mockListHarnessQueries).toHaveBeenCalledWith('synthetic', 'team-a', {
        q: undefined,
        readyOnly: undefined,
        kind: 'bar',
        current: 'analyst:0:totals'
    })
})

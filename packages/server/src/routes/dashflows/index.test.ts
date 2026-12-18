import express, { Request } from 'express'
import request from 'supertest'
import { setTeamPermissionLookup } from '../../identity/rbac'
import { setAccessContext } from '../../services/accessKeys/authorization'
import * as scope from '../../identity/workspaceScope'
import { auditDashboard } from '../../services/dashflows/audit'
import { AppError } from '../../errors/appError'

jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }))

jest.mock('../../services/dashflows/audit', () => ({ auditDashboard: jest.fn() }))

const mockActiveMembers = jest.fn(async () => [
    { id: 'viewer', name: 'Viewer' },
    { id: 'editor', name: 'Editor' }
])
jest.mock('../../identity/workspaceScope', () => {
    const actual = jest.requireActual('../../identity/workspaceScope')
    return {
        ...actual,
        listActiveWorkspaceMembers: (...args: unknown[]) => mockActiveMembers(...(args as [])),
        readWorkspaceUserByUserId: jest.fn(async () => [{ workspaceId: 'team-a', status: 'active' }])
    }
})

const published = jest.fn(
    (
        _id: string,
        workspace: string
    ): {
        definition?: { harness?: string; audience?: unknown; visibility?: string; title?: string; cards?: unknown[] }
        snapshot?: { id?: string; secret?: string; cards?: unknown[] }
    } => {
        if (workspace !== 'team-a') throw new AppError(404, 'Dashboard not found.')
        return { definition: { harness: 'synthetic-contract' }, snapshot: { id: 'stored-data' } }
    }
)
const startRefresh = jest.fn(async (id: string, _workspace: string, _preferCache = false) => ({ id, refreshing: true }))
class mockDashFlowError extends Error {
    constructor(message: string, public status = 400) {
        super(message)
    }
}
type ListedDashboard = { id: string; owner?: string; definition?: { visibility?: string; title?: string; harness?: string } }
const saveBoard = jest.fn(async (..._args: unknown[]) => ({ id: 'demo', revision: 2 }))
const store = {
    designerSettings: jest.fn(),
    saveDesignerSettings: jest.fn(),
    assertVisible: jest.fn(),
    accessRecord: jest.fn(
        async (
            _id?: string,
            _workspace?: string
        ): Promise<{
            id: string
            workspace: string
            owner: string
            visibility: string
            audience?: boolean | { field?: string; readers?: Array<{ userId: string; values?: string[] }> }
        }> => ({
            id: 'demo',
            workspace: 'team-a',
            owner: 'someone',
            visibility: 'team'
        })
    ),
    archive: jest.fn(
        async (
            _id: string,
            _workspace: string,
            _revision: number,
            archived: boolean
        ): Promise<{ id: string; revision: number; archived: boolean; definition?: unknown; snapshot?: unknown }> => ({
            id: 'demo',
            revision: 2,
            archived
        })
    ),
    transferOwner: jest.fn(),
    listPublications: jest.fn(
        (): Array<{
            id: string
            owner?: string | null
            title?: string
            publishedAt?: string
            visibility?: string
            audience?: boolean | number
        }> => []
    ),
    status: jest.fn(() => ({ refreshing: true, refreshProgress: { phase: 'views', completed: 12, total: 20 } })),
    cancel: jest.fn(() => ({ refreshing: false, refreshProgress: { status: 'cancelled' } })),
    published,
    get: jest.fn(),
    history: jest.fn(async () => []),
    list: jest.fn((): ListedDashboard[] => []),
    listAll: jest.fn((): ListedDashboard[] => []),
    publish: jest.fn(async () => ({ id: 'demo' })),
    unpublish: jest.fn()
}
const mockValidateJson = jest.fn(async (body: unknown, _ws: string) => body)
jest.mock('../../services/dashflows', () => ({
    validateDashboardJson: (body: unknown, ws: string) => mockValidateJson(body, ws),
    runtime: async () => ({
        dashStore: () => store,
        DashFlowError: mockDashFlowError,
        validAudience: () => true,
        readerPublication: (
            publication: { definition?: { audience?: { readers?: Array<{ userId: string }> } } },
            userId: string | null
        ) => {
            const readers = publication.definition?.audience?.readers
            if (!readers) return publication
            return readers.some((reader) => reader.userId === userId) ? { ...publication, scoped: true } : null
        }
    }),
    startDashboardRefresh: (id: string, workspace: string, preferCache: boolean) => startRefresh(id, workspace, preferCache),
    saveDashboard: (...args: unknown[]) => saveBoard(...args),
    sources: async () => ({ sources: [] })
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
    published.mockImplementation((_id: string, workspace: string) => {
        if (workspace !== 'team-a') throw new AppError(404, 'Dashboard not found.')
        return { definition: { harness: 'synthetic-contract' }, snapshot: { id: 'stored-data' } }
    })
    mockActiveMembers.mockResolvedValue([
        { id: 'viewer', name: 'Viewer' },
        { id: 'editor', name: 'Editor' }
    ])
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
it('lets a view grant read a personal publication that names no readers', async () => {
    store.accessRecord.mockResolvedValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'publisher',
        visibility: 'personal'
    })
    published.mockReturnValue({
        definition: { harness: 'synthetic-contract', visibility: 'personal', title: 'Open personal' },
        snapshot: { id: 'personal-snapshot', cards: [{ cardId: 'total', rows: [{ amount: 1 }] }] }
    })
    try {
        const opened = await request(app(viewer)).get('/dashflows/demo/published')
        expect(opened.status).toBe(200)
        expect(opened.body.snapshot.id).toBe('personal-snapshot')
        expect(published).toHaveBeenCalled()
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:design'] }) })
        published.mockClear()
        const designOnly = await request(app(viewer)).get('/dashflows/demo/published')
        expect(designOnly.status).toBe(404)
        expect(published).not.toHaveBeenCalled()
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    }
})

it('refuses an access key a personal publication before the snapshot loads', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = { apiKeyId: 'key', activeWorkspaceId: 'team-a', permissions: ['chatflows:view'] } as Express.User
        setAccessContext(req, { id: 'key', workspaceId: 'team-a' } as never)
        next()
    })
    server.use('/dashflows', router)
    server.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    store.accessRecord.mockResolvedValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'publisher',
        visibility: 'personal'
    })
    published.mockClear()
    try {
        const refused = await request(server).get('/dashflows/demo/published')
        expect(refused.status).toBe(404)
        expect(published).not.toHaveBeenCalled()
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})

it('creates a personal public link only with update or the public-share grant', async () => {
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'editor', visibility: 'personal' })
    const publish = (permissions: string[]) => {
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions }) })
        return request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1, public: true })
    }
    try {
        expect((await publish(['dashflows:view'])).status).toBe(403)
        expect((await publish(['dashflows:publish'])).status).toBe(403)
        expect((await publish(['dashflows:share-public'])).status).toBe(403)
        expect(store.publish).not.toHaveBeenCalled()
        expect((await publish(['dashflows:publish', 'dashflows:share-public'])).status).toBe(200)
        expect(store.publish).toHaveBeenCalled()
        store.publish.mockClear()
        expect((await publish(['chatflows:update'])).status).toBe(200)
        expect(store.publish).toHaveBeenCalled()
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    }
})

it('serves only stored published data to viewers without executing the source', async () => {
    const res = await request(app(viewer)).get('/dashflows/demo/published')
    expect(res.status).toBe(200)
    expect(res.body.snapshot.id).toBe('stored-data')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(startRefresh).not.toHaveBeenCalled()
})
it('denies a named reader who is no longer active and one dropped from the audience', async () => {
    const audience = { readers: [{ userId: 'viewer' }] }
    store.accessRecord.mockResolvedValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'publisher',
        visibility: 'team',
        audience: true
    })
    published.mockReturnValue({
        definition: { harness: 'synthetic-contract', audience },
        snapshot: { id: 'stored-data' }
    })
    try {
        const active = await request(app(viewer)).get('/dashflows/demo/published')
        expect(active.status).toBe(200)
        expect(active.body.scoped).toBe(true)
        mockActiveMembers.mockResolvedValueOnce([])
        published.mockClear()
        const removed = await request(app(viewer)).get('/dashflows/demo/published')
        expect(removed.status).toBe(403)
        expect(removed.body.message).toBe('This account has no access to this publication.')
        expect(published).not.toHaveBeenCalled()
        published.mockReturnValueOnce({
            definition: { harness: 'synthetic-contract', audience: { readers: [{ userId: 'editor' }] } },
            snapshot: { id: 'stored-data' }
        })
        const dropped = await request(app(viewer)).get('/dashflows/demo/published')
        expect(dropped.status).toBe(403)
        expect(dropped.body.message).toBe('This account has no access to this publication.')
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    }
})
it('lets an access key read only a team publication with no audience', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    const key = {
        apiKeyId: 'key',
        activeWorkspaceId: 'team-a',
        permissions: ['chatflows:view']
    }
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = key as Express.User
        setAccessContext(req, { id: 'key', workspaceId: 'team-a' } as never)
        next()
    })
    server.use('/dashflows', router)
    server.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    try {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        const team = await request(server).get('/dashflows/demo/published')
        expect(team.status).toBe(200)
        expect(team.body.snapshot.id).toBe('stored-data')
        published.mockClear()
        store.accessRecord.mockResolvedValue({
            id: 'demo',
            workspace: 'team-a',
            owner: 'someone',
            visibility: 'personal'
        })
        const personal = await request(server).get('/dashflows/demo/published')
        expect(personal.status).toBe(404)
        expect(published).not.toHaveBeenCalled()
        store.accessRecord.mockResolvedValue({
            id: 'demo',
            workspace: 'team-a',
            owner: 'someone',
            visibility: 'team',
            audience: { readers: [{ userId: 'viewer' }] }
        })
        const named = await request(server).get('/dashflows/demo/published')
        expect(named.status).toBe(403)
        expect(published).not.toHaveBeenCalled()
        store.accessRecord.mockResolvedValue({
            id: 'demo',
            workspace: 'team-a',
            owner: 'someone',
            visibility: 'team',
            audience: { field: 'region', readers: [{ userId: 'viewer', values: ['North'] }] }
        })
        const fieldScoped = await request(server).get('/dashflows/demo/published')
        expect(fieldScoped.status).toBe(403)
        expect(published).not.toHaveBeenCalled()
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('refuses an access key when a republish adds an audience after the metadata check', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    const key = {
        apiKeyId: 'key',
        activeWorkspaceId: 'team-a',
        permissions: ['chatflows:view']
    }
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = key as Express.User
        setAccessContext(req, { id: 'key', workspaceId: 'team-a' } as never)
        next()
    })
    server.use('/dashflows', router)
    server.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    try {
        for (const audience of [
            { readers: [{ userId: 'viewer' }] },
            { field: 'region', readers: [{ userId: 'viewer', values: ['North'] }] }
        ]) {
            published.mockImplementation(() => ({
                definition: { harness: 'synthetic-contract', audience },
                snapshot: { id: 'restricted', secret: 'not-for-a-key' }
            }))
            const response = await request(server).get('/dashflows/demo/published')
            expect(response.status).toBe(403)
            expect(JSON.stringify(response.body)).not.toContain('not-for-a-key')
            expect(published).toHaveBeenCalled()
            published.mockClear()
        }
        published.mockImplementation(() => ({ snapshot: { id: 'unconfirmed', secret: 'not-for-a-key' } }))
        const unconfirmed = await request(server).get('/dashflows/demo/published')
        expect(unconfirmed.status).toBe(403)
        expect(JSON.stringify(unconfirmed.body)).not.toContain('not-for-a-key')
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('rechecks a session publication after it loads, including card export', async () => {
    setTeamPermissionLookup({
        accessFor: async () => ({ owner: false, permissions: ['chatflows:view', 'dashflows:export'] })
    })
    const secret = 'not-for-a-former-reader'
    const read = async (path: string) => request(app(viewer)).get(path)
    store.accessRecord.mockResolvedValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'publisher',
        visibility: 'personal',
        audience: true
    })
    try {
        for (const path of ['/dashflows/demo/published', '/dashflows/demo/cards/a/export']) {
            mockActiveMembers.mockResolvedValueOnce([{ id: 'viewer', name: 'Viewer' }]).mockResolvedValue([])
            published.mockImplementation(() => ({
                definition: {
                    harness: 'synthetic-contract',
                    visibility: 'team',
                    audience: { readers: [{ userId: 'viewer' }] }
                },
                snapshot: { id: 'restricted', secret }
            }))
            const named = await read(path)
            expect(named.status).toBe(403)
            expect(JSON.stringify(named.body)).not.toContain(secret)
            expect(published).toHaveBeenCalled()
            mockActiveMembers.mockResolvedValueOnce([{ id: 'viewer', name: 'Viewer' }]).mockResolvedValue([])
            published.mockClear()
            published.mockImplementation(() => ({
                definition: {
                    harness: 'synthetic-contract',
                    visibility: 'team',
                    audience: { field: 'region', readers: [{ userId: 'viewer', values: ['North'] }] }
                },
                snapshot: { id: 'restricted', secret }
            }))
            const fieldScoped = await read(path)
            expect(fieldScoped.status).toBe(403)
            expect(JSON.stringify(fieldScoped.body)).not.toContain(secret)
            mockActiveMembers.mockResolvedValue([
                { id: 'viewer', name: 'Viewer' },
                { id: 'editor', name: 'Editor' }
            ])
            published.mockClear()
            published.mockImplementation(() => ({
                definition: { harness: 'synthetic-contract', visibility: 'personal' },
                snapshot: { id: 'opened', secret }
            }))
            const opened = await read(path)
            if (path.endsWith('/published')) {
                expect(opened.status).toBe(200)
                expect(opened.body.snapshot.id).toBe('opened')
            } else {
                expect(opened.status).not.toBe(404)
                expect(JSON.stringify(opened.body)).not.toContain(secret)
            }
            expect(published).toHaveBeenCalled()
            published.mockClear()
        }
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        mockActiveMembers.mockResolvedValue([
            { id: 'viewer', name: 'Viewer' },
            { id: 'editor', name: 'Editor' }
        ])
    }
})
it('keeps drafts, source catalog and writes unavailable to viewers', async () => {
    store.list.mockReturnValueOnce([{ id: 'team-board', definition: { visibility: 'team', title: 'Team' } }])
    const listed = await request(app(viewer)).get('/dashflows')
    expect(listed.status).toBe(200)
    expect(listed.body).toEqual([])
    expect((await request(app(viewer)).get('/dashflows/sources/synthetic-contract')).status).toBe(200)
    for (const endpoint of ['/dashflows/demo', '/dashflows/demo/refresh-status'])
        expect((await request(app(viewer)).get(endpoint)).status).toBe(403)
    for (const endpoint of ['/dashflows/demo/refresh', '/dashflows/demo/publish', '/dashflows/demo/cancel-refresh'])
        expect((await request(app(viewer)).post(endpoint).send({})).status).toBe(403)
    expect((await request(app(viewer)).delete('/dashflows/demo/publish')).status).toBe(403)
    expect(startRefresh).not.toHaveBeenCalled()
    expect(store.get).not.toHaveBeenCalled()
})
it('scopes published access to the current team', async () => {
    published.mockClear()
    expect((await request(app({ ...viewer, activeWorkspaceId: 'team-b' })).get('/dashflows/demo/published')).status).toBe(404)
    expect(published).not.toHaveBeenCalled()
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

it('lists a named reader’s personal publication and a team audience publication', async () => {
    store.listPublications.mockReturnValueOnce([
        { id: 'legacy', owner: 'publisher', title: 'Private draft', publishedAt: '2026-01-01T00:00:00.000Z', visibility: 'personal' },
        {
            id: 'named',
            owner: 'publisher',
            title: 'For a reader',
            publishedAt: '2026-01-03T00:00:00.000Z',
            visibility: 'personal',
            audience: 1
        },
        {
            id: 'team-audience',
            owner: 'publisher',
            title: 'Team readers',
            publishedAt: '2026-01-04T00:00:00.000Z',
            visibility: 'team',
            audience: 1
        }
    ])
    const res = await request(app(viewer)).get('/dashflows/publications')
    expect(res.status).toBe(200)
    expect(res.body.map((row: { id: string }) => row.id)).toEqual(['legacy', 'named', 'team-audience'])
    expect(JSON.stringify(res.body)).not.toContain('publisher')
})

it('lists a personal publication with no reader list for a session viewer', async () => {
    store.listPublications.mockReturnValueOnce([
        { id: 'legacy', owner: 'publisher', title: 'Open personal', publishedAt: '2026-01-01T00:00:00.000Z', visibility: 'personal' },
        { id: 'shared', owner: 'publisher', title: 'Shared', publishedAt: '2026-01-02T00:00:00.000Z', visibility: 'team' }
    ])
    const res = await request(app(viewer)).get('/dashflows/publications')
    expect(res.status).toBe(200)
    expect(res.body.map((row: { id: string }) => row.id)).toEqual(['legacy', 'shared'])
    expect(JSON.stringify(res.body)).not.toContain('publisher')
    expect(res.body[1].can).toMatchObject({ view: true, publish: false })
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
    const lookup = scope.readWorkspaceUserByUserId as jest.Mock
    lookup.mockResolvedValue([{ workspaceId: 'team-b', status: 'active' }])
    try {
        expect((await transfer()).status).toBe(400)
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'disable' }] as never)
        expect((await transfer()).status).toBe(400)
        expect(store.transferOwner).not.toHaveBeenCalled()
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }] as never)
        setTeamPermissionLookup({
            accessFor: async (userId) => ({
                owner: false,
                permissions: userId === owner ? ['dashflows:publish'] : ['dashflows:manage']
            })
        })
        expect((await transfer()).status).toBe(422)
        expect(store.transferOwner).not.toHaveBeenCalled()
        setTeamPermissionLookup({
            accessFor: async (userId) => ({
                owner: false,
                permissions: userId === owner ? ['dashflows:view'] : ['dashflows:manage']
            })
        })
        store.transferOwner.mockResolvedValue({ id: 'demo', revision: 5 })
        expect((await transfer()).status).toBe(200)
        expect(store.transferOwner).toHaveBeenCalledWith('demo', 'team-a', 4, owner)
        expect(auditDashboard).toHaveBeenCalledWith(expect.anything(), 'team-a', 'demo', 'transfer-owner')
    } finally {
        lookup.mockReset()
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }])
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

it('lets a personal owner transfer and archive, and lets an admin archive, without returning the private definition', async () => {
    const ownerId = '00000000-0000-4000-8000-000000000002'
    const lookup = scope.readWorkspaceUserByUserId as jest.Mock
    lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }])
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'editor', visibility: 'personal' })
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:personal'] }) })
    store.transferOwner.mockResolvedValue({
        id: 'demo',
        revision: 5,
        definition: { title: 'Private', cards: [{ source: 'secret-source' }] },
        snapshot: { cards: [] }
    })
    try {
        const transferred = await request(app(editor)).post('/dashflows/demo/owner').send({ owner: ownerId, revision: 4 })
        expect(transferred.status).toBe(200)
        expect(transferred.body).toEqual({ id: 'demo', revision: 5, owner: ownerId })
        expect(JSON.stringify(transferred.body)).not.toContain('secret-source')
        const archived = await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 4 })
        expect(archived.status).toBe(200)
        expect(store.archive).toHaveBeenCalledWith('demo', 'team-a', 4, true)
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'personal' })
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:manage'] }) })
        store.archive.mockClear()
        expect((await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 4 })).status).toBe(200)
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:publish'] }) })
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'personal' })
        store.archive.mockClear()
        expect((await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 4 })).status).toBe(404)
        expect(store.archive).not.toHaveBeenCalled()
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:publish'] }) })
        expect((await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 4 })).status).toBe(200)
    } finally {
        lookup.mockReset()
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }])
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    }
})

it('returns only archive metadata for a personal dashboard an admin does not own', async () => {
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'personal' })
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:manage'] }) })
    const privateRow = {
        id: 'demo',
        revision: 4,
        definition: { title: 'Private', cards: [{ source: 'secret-source' }] },
        snapshot: { id: 'private-snapshot', cards: [{ rows: [{ amount: 1 }] }] }
    }
    try {
        store.archive.mockResolvedValue({ ...privateRow, archived: false })
        const unchanged = await request(app(editor)).post('/dashflows/demo/archive').send({ archived: false, revision: 4 })
        expect(unchanged.status).toBe(200)
        expect(store.archive).toHaveBeenCalledWith('demo', 'team-a', 4, false)
        expect(unchanged.body).toEqual({ id: 'demo', revision: 4, archived: false })
        expect(JSON.stringify(unchanged.body)).not.toContain('secret-source')
        expect(JSON.stringify(unchanged.body)).not.toContain('private-snapshot')
        store.archive.mockResolvedValue({ ...privateRow, revision: 5, archived: true, snapshot: null })
        const archived = await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 4 })
        expect(archived.status).toBe(200)
        expect(store.archive).toHaveBeenCalledWith('demo', 'team-a', 4, true)
        expect(archived.body).toEqual({ id: 'demo', revision: 5, archived: true })
        expect(JSON.stringify(archived.body)).not.toContain('secret-source')
        expect(JSON.stringify(archived.body)).not.toContain('private-snapshot')
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    }
})

it('answers 404 when an access key with no end user asks for a personal dashboard', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'personal' })
    const key = {
        apiKeyId: 'key',
        activeWorkspaceId: 'team-a',
        permissions: ['chatflows:view', 'chatflows:update', 'dashflows:view', 'dashflows:design']
    }
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = key as Express.User
        setAccessContext(req, { id: 'key', workspaceId: 'team-a' } as never)
        next()
    })
    server.use('/dashflows', router)
    server.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    try {
        const response = await request(server).get('/dashflows/demo')
        expect(response.status).toBe(404)
        expect(response.body.message).toBe('Dashboard not found.')
        expect(store.accessRecord).toHaveBeenCalledWith('demo', 'team-a')
        expect(store.get).not.toHaveBeenCalled()
    } finally {
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})

it('lets each personal-dashboard grant open, edit, refresh, archive and transfer that owner’s dashboard', async () => {
    const ownerId = 'editor'
    const recipient = '00000000-0000-4000-8000-000000000002'
    const lookup = scope.readWorkspaceUserByUserId as jest.Mock
    lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }])
    const personal = { id: 'demo', workspace: 'team-a', owner: ownerId, visibility: 'personal' }
    store.accessRecord.mockResolvedValue(personal)
    store.list.mockReturnValue([
        { id: 'demo', definition: { visibility: 'personal', title: 'Mine' } },
        { id: 'team-board', definition: { visibility: 'team', title: 'Team' } }
    ])
    store.get.mockResolvedValue({ id: 'demo', revision: 1, definition: { title: 'Mine', visibility: 'personal' }, snapshot: null })
    store.transferOwner.mockResolvedValue({ id: 'demo', revision: 3 })
    try {
        for (const grant of ['dashflows:personal', 'dashflows:view', 'chatflows:view', 'dashflows:design', 'chatflows:update']) {
            setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: [grant] }) })
            const user = request(app(editor))
            const listed = await user.get('/dashflows')
            expect(listed.status).toBe(200)
            const canPublish = grant === 'chatflows:update'
            const personalCan = {
                view: true,
                edit: true,
                refresh: true,
                publish: canPublish,
                publicShare: canPublish,
                manageAccess: true
            }
            const own = { id: 'demo', definition: { visibility: 'personal', title: 'Mine' }, can: personalCan }
            const teamCan =
                grant === 'chatflows:update'
                    ? { view: false, edit: true, refresh: true, publish: true, publicShare: true, manageAccess: false }
                    : { view: false, edit: true, refresh: true, publish: false, publicShare: false, manageAccess: false }
            const team = { id: 'team-board', definition: { visibility: 'team', title: 'Team' }, can: teamCan }
            const reviewsTeam = grant === 'dashflows:design' || grant === 'chatflows:update'
            expect(listed.body).toEqual(reviewsTeam ? [own, team] : [own])
            expect((await user.get('/dashflows/demo')).status).toBe(200)
            expect((await user.get('/dashflows/demo/history')).status).toBe(200)
            expect((await user.put('/dashflows/demo').send({ revision: 1 })).status).toBe(200)
            expect((await user.post('/dashflows/demo/refresh').send({})).status).toBe(202)
            expect((await user.post('/dashflows/demo/archive').send({ archived: true, revision: 1 })).status).toBe(200)
            const transferred = await user.post('/dashflows/demo/owner').send({ owner: recipient, revision: 1 })
            expect(transferred.status).toBe(200)
            const publishedOwn = await user.post('/dashflows/demo/publish').send({ revision: 1 })
            const sharedOwn = await user.post('/dashflows/demo/publish').send({ revision: 1, public: true })
            if (canPublish) {
                expect(publishedOwn.status).toBe(200)
                expect(sharedOwn.status).toBe(200)
            } else {
                expect(publishedOwn.status).toBe(403)
                expect(sharedOwn.status).toBe(403)
                expect(store.publish).not.toHaveBeenCalled()
            }
            store.publish.mockClear()
        }
        setTeamPermissionLookup({ accessFor: async () => ({ owner: true, permissions: [] }) })
        const workspaceOwner = request(app(editor))
        const personalCan = { view: true, edit: true, refresh: true, publish: true, publicShare: true, manageAccess: true }
        store.listAll.mockReturnValue([{ id: 'demo', owner: ownerId, definition: { visibility: 'personal', title: 'Mine' } }])
        const ownList = await workspaceOwner.get('/dashflows')
        expect(ownList.status).toBe(200)
        expect(ownList.body).toEqual([{ id: 'demo', definition: { visibility: 'personal', title: 'Mine' }, can: personalCan }])
        expect((await workspaceOwner.get('/dashflows/demo')).status).toBe(200)
        expect((await workspaceOwner.get('/dashflows/demo/history')).status).toBe(200)
        expect((await workspaceOwner.put('/dashflows/demo').send({ revision: 1 })).status).toBe(200)
        expect((await workspaceOwner.post('/dashflows/demo/refresh').send({})).status).toBe(202)
        expect((await workspaceOwner.post('/dashflows/demo/archive').send({ archived: true, revision: 1 })).status).toBe(200)
        expect((await workspaceOwner.post('/dashflows/demo/owner').send({ owner: recipient, revision: 1 })).status).toBe(200)
        expect((await workspaceOwner.post('/dashflows/demo/publish').send({ revision: 1 })).status).toBe(200)
        expect((await workspaceOwner.post('/dashflows/demo/publish').send({ revision: 1, public: true })).status).toBe(200)
        store.accessRecord.mockResolvedValue({ ...personal, owner: 'someone-else' })
        store.get.mockClear()
        saveBoard.mockClear()
        startRefresh.mockClear()
        store.listAll.mockReturnValue([{ id: 'demo', definition: { visibility: 'personal', title: 'Theirs' } }])
        const others = await workspaceOwner.get('/dashflows')
        expect(others.status).toBe(200)
        expect(JSON.stringify(others.body)).not.toContain('snapshot')
        published.mockClear()
        store.history.mockClear()
        expect((await workspaceOwner.get('/dashflows/demo')).status).toBe(404)
        expect((await workspaceOwner.get('/dashflows/demo/history')).status).toBe(404)
        expect((await workspaceOwner.get('/dashflows/demo/published')).status).toBe(200)
        expect((await workspaceOwner.put('/dashflows/demo').send({ revision: 1 })).status).toBe(404)
        expect((await workspaceOwner.post('/dashflows/demo/refresh').send({})).status).toBe(404)
        expect(store.get).not.toHaveBeenCalled()
        expect(store.history).not.toHaveBeenCalled()
        expect(published).toHaveBeenCalled()
        expect(saveBoard).not.toHaveBeenCalled()
        expect(startRefresh).not.toHaveBeenCalled()
        expect((await workspaceOwner.post('/dashflows/demo/archive').send({ archived: true, revision: 1 })).status).toBe(200)
        expect((await workspaceOwner.post('/dashflows/demo/owner').send({ owner: recipient, revision: 1 })).status).toBe(200)
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: [] }) })
        store.accessRecord.mockResolvedValue(personal)
        store.get.mockClear()
        saveBoard.mockClear()
        startRefresh.mockClear()
        expect((await request(app(editor)).get('/dashflows')).status).toBe(403)
        expect((await request(app(editor)).get('/dashflows/demo')).status).toBe(404)
        expect((await request(app(editor)).get('/dashflows/demo/history')).status).toBe(404)
        expect((await request(app(editor)).put('/dashflows/demo').send({})).status).toBe(404)
        expect((await request(app(editor)).post('/dashflows/demo/refresh').send({})).status).toBe(404)
        expect((await request(app(editor)).post('/dashflows/demo/archive').send({ archived: true, revision: 1 })).status).toBe(404)
        expect((await request(app(editor)).post('/dashflows/demo/owner').send({ owner: recipient, revision: 1 })).status).toBe(404)
        expect((await request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1 })).status).toBe(403)
        expect((await request(app(editor)).post('/dashflows/demo/publish').send({ revision: 1, public: true })).status).toBe(403)
        expect(store.get).not.toHaveBeenCalled()
        expect(saveBoard).not.toHaveBeenCalled()
        expect(startRefresh).not.toHaveBeenCalled()
    } finally {
        lookup.mockReset()
        lookup.mockResolvedValue([{ workspaceId: 'team-a', status: 'active' }])
        store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
        store.list.mockReturnValue([])
        store.listAll.mockReturnValue([])
    }
})

it('hides a personal dashboard from an owner who only holds dashflows:publish', async () => {
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:publish'] }) })
    store.list.mockReturnValue([
        { id: 'demo', definition: { visibility: 'personal', title: 'Mine', harness: 'Analyst' } },
        { id: 'team-board', definition: { visibility: 'team', title: 'Team', harness: 'Analyst' } }
    ])
    const listed = await request(app(editor)).get('/dashflows')
    expect(listed.status).toBe(200)
    expect(listed.body.map((row: { id: string }) => row.id)).toEqual(['team-board'])
    expect(JSON.stringify(listed.body)).not.toContain('Mine')
})

it('keeps team edit and refresh on the edit grants and hides unknown dashboards before loading data', async () => {
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:view'] }) })
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
    store.get.mockClear()
    saveBoard.mockClear()
    startRefresh.mockClear()
    const viewerOnly = { ...viewer, id: 'reader' }
    expect((await request(app(viewerOnly)).put('/dashflows/demo').send({ revision: 1 })).status).toBe(403)
    expect((await request(app(viewerOnly)).post('/dashflows/demo/refresh').send({})).status).toBe(403)
    expect(saveBoard).not.toHaveBeenCalled()
    expect(startRefresh).not.toHaveBeenCalled()
    expect(store.get).not.toHaveBeenCalled()
    store.accessRecord.mockImplementation(async (_id?: string, workspace?: string) => {
        if (workspace !== 'team-a') throw new mockDashFlowError('Dashboard not found.', 404)
        throw new mockDashFlowError('Dashboard not found.', 404)
    })
    store.get.mockClear()
    published.mockClear()
    expect((await request(app(viewerOnly)).get('/dashflows/missing')).status).toBe(404)
    expect((await request(app({ ...viewerOnly, activeWorkspaceId: 'team-b' })).get('/dashflows/demo')).status).toBe(404)
    expect(store.get).not.toHaveBeenCalled()
    expect(published).not.toHaveBeenCalled()
    store.accessRecord.mockResolvedValue({ id: 'demo', workspace: 'team-a', owner: 'someone', visibility: 'team' })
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

it('limits designer setting changes to thirty a minute for one signed-in person', async () => {
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:manage'] }) })
    const user = request(app({ ...editor, id: 'designer-limit' }))
    for (let attempt = 0; attempt < 30; attempt++) {
        expect((await user.put('/dashflows/designer-settings').send({})).status).toBe(400)
    }
    const blocked = await user.put('/dashflows/designer-settings').send({})
    expect(blocked.status).toBe(429)
    expect(blocked.body.message).toBe('Too many designer setting changes. Try again in a minute.')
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
    mockActiveMembers.mockResolvedValue([{ id: 'viewer', name: 'Local reader' }])
    try {
        const call = (userId: string, share = false) =>
            request(app(editor))
                .post('/dashflows/demo/publish')
                .send({ revision: 2, public: share, audience: { readers: [{ userId }] } })
        await call('visitor').expect(403)
        await call('viewer', true).expect(400)
        expect(store.publish).not.toHaveBeenCalled()
        await call('viewer').expect(200)
        expect(mockActiveMembers).toHaveBeenCalledWith('team-a')
        expect(store.publish).toHaveBeenCalledWith(
            'demo',
            'team-a',
            2,
            false,
            expect.objectContaining({ owner: 'editor', audience: { readers: [{ userId: 'viewer' }] } })
        )
    } finally {
        mockActiveMembers.mockResolvedValue([
            { id: 'viewer', name: 'Viewer' },
            { id: 'editor', name: 'Editor' }
        ])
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
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:personal'] }) })
    await request(app({ ...viewer, id: 'personal' }))
        .post('/dashflows/validate-json')
        .send(body)
        .expect(403)
    expect(mockValidateJson).not.toHaveBeenCalled()
    setTeamPermissionLookup({
        accessFor: async (id) => ({
            owner: false,
            permissions: id === 'editor' ? ['chatflows:view', 'chatflows:update'] : ['chatflows:view']
        })
    })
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

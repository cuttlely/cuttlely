import express, { Request } from 'express'
import request from 'supertest'
import { ApiKey } from '../../database/entities/ApiKey'
import { parsePolicy } from './policy'
const mockActorPermissions = new Set(['apikeys:update', 'chatflows:view', 'chatflows:update'])
let mockKey: ApiKey
let mockGrants: object[] = []
const mockTransaction = jest.fn(async () => ({ key: mockKey, secret: 'synthetic-once' }))
jest.mock('../../identity/rbac', () => ({
    hasAnyPermission: async (_req: Request, ...permissions: string[]) => permissions.some((p) => mockActorPermissions.has(p)),
    resolveTeamAccess: async () => ({ owner: false, permissions: [...mockActorPermissions] })
}))
jest.mock('./data', () => ({
    accessData: async () => ({
        transaction: mockTransaction,
        getRepository: (entity: { name: string }) => ({
            findOneBy: async () => (entity.name === 'ApiKey' ? mockKey : null),
            findBy: async () => mockGrants
        })
    })
}))
jest.mock('../apikey', () => ({ __esModule: true, default: { getAllApiKeys: async () => [mockKey] }, validatePermissions: jest.fn() }))
class MockDashFlowError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}
const mockOpenDashStore = jest.fn(() => ({ list: async () => [{ id: 'board', definition: { title: 'Board' } }] }))
jest.mock('../dashflows', () => ({ runtime: async () => ({ dashStore: () => mockOpenDashStore(), DashFlowError: MockDashFlowError }) }))
jest.mock('../dashflows/enabled', () => ({ dashFlowsEnabled: () => true }))
import { accessKeyOptions, createAccessKey, target, validateAccessKey } from './management'
const app = express()
app.use(express.json())
app.use((req, _res, next) => {
    req.user = { id: 'actor', activeWorkspaceId: 'workspace' } as Request['user']
    next()
})
app.post('/keys/:id/rotate', (req, res, next) => {
    void target(req).then((key) => res.json({ id: key.id }), next)
})
app.post('/keys', createAccessKey)
app.post('/keys/validate', validateAccessKey)
app.get('/keys/options', accessKeyOptions)
app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
    res.status(error.statusCode || 500).json({ message: error.message })
)
beforeEach(() => {
    mockKey = {
        id: 'key',
        workspaceId: 'workspace',
        permissions: ['chatflows:view'],
        accessPolicy: parsePolicy({ scopes: ['predict'] })
    } as ApiKey
    mockTransaction.mockClear()
    mockGrants = [{ principalId: 'key', resourceType: 'AGENTFLOW', resourceId: 'agent' }]
    mockActorPermissions.delete('apikeys:grant-all')
})
it('reauthorizes each granted resource family before lifecycle access', async () => {
    expect((await request(app).post('/keys/key/rotate')).status).toBe(403)
    mockGrants = [{ principalId: 'key', resourceType: 'CHATFLOW', resourceId: 'chat' }]
    expect((await request(app).post('/keys/key/rotate')).status).toBe(200)
})
it('reauthorizes both flow families before lifecycle access to a workspace-wide grant', async () => {
    mockActorPermissions.add('apikeys:grant-all')
    mockKey.accessPolicy = parsePolicy({ scopes: ['predict'], allResources: true })
    mockGrants = []
    expect((await request(app).post('/keys/key/rotate')).status).toBe(403)
})

it('refuses a deleted workspace before committing a one-time secret', async () => {
    const response = await request(app).post('/keys').send({ keyName: 'Fixture', permissions: [], resources: [] })
    expect(response.status).toBe(401)
    expect(mockTransaction).not.toHaveBeenCalled()
})

it('refuses an AGENTFLOW write scope the issuer cannot authorize for that family', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockActorPermissions.add('apikeys:create')
    mockActorPermissions.add('agentflows:view')
    // choices lists the agentflow via view, and api:write via chatflows:update OR
    const dataMock = jest.requireMock('./data')
    const previous = dataMock.accessData
    dataMock.accessData = async () => ({
        transaction: mockTransaction,
        getRepository: (entity: { name: string }) => ({
            findOneBy: async () => (entity.name === 'ApiKey' ? mockKey : entity.name === 'Workspace' ? { id: 'workspace' } : null),
            findBy: async () =>
                entity.name === 'ChatFlow'
                    ? [{ id: 'agent', name: 'Agent', type: 'AGENTFLOW', workspaceId: 'workspace', flowData: '{}' }]
                    : mockGrants
        })
    })
    try {
        const response = await request(app)
            .post('/keys')
            .send({
                keyName: 'Overreach',
                permissions: ['chatflows:update', 'agentflows:view'],
                resources: [{ resourceType: 'AGENTFLOW', resourceId: 'agent' }],
                accessPolicy: { scopes: ['api:write'] }
            })
        expect(response.status).toBe(403)
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        dataMock.accessData = previous
        mockActorPermissions.delete('apikeys:create')
        mockActorPermissions.delete('agentflows:view')
    }
})

it('refuses prediction policies missing view permission before minting a secret', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    const response = await request(app)
        .post('/keys')
        .send({ keyName: 'Incomplete', permissions: [], accessPolicy: { scopes: ['predict'] }, resources: [] })
    expect(response.status).toBe(400)
    expect(response.body.message).toContain('predict needs chatflows:view or agentflows:view')
    expect(response.body.message).toContain('https://cuttlely.com/docs/how-to/access-keys/')
    expect(mockTransaction).not.toHaveBeenCalled()
})

it('does not offer or accept the owner’s own personal dashboard as a key grant', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockActorPermissions.add('dashflows:view')
    mockActorPermissions.add('apikeys:create')
    mockOpenDashStore.mockImplementation(() => ({
        list: async () => [
            { id: 'board', owner: 'actor', definition: { title: 'Board', visibility: 'team' } },
            { id: 'mine', owner: 'actor', definition: { title: 'Mine', visibility: 'personal' } }
        ]
    }))
    try {
        const listed = await request(app).get('/keys/options')
        expect(listed.status).toBe(200)
        expect(
            listed.body.resources
                .filter((row: { resourceType: string }) => row.resourceType === 'DASHFLOW')
                .map((row: { resourceId: string }) => row.resourceId)
        ).toEqual(['board'])
        const saved = await request(app)
            .post('/keys')
            .send({
                keyName: 'Personal board',
                permissions: ['chatflows:view'],
                resources: [{ resourceType: 'DASHFLOW', resourceId: 'mine' }],
                accessPolicy: { scopes: ['dashflow:read'] }
            })
        expect(saved.status).toBe(403)
        expect(saved.body.message).toContain('cannot grant this resource')
        expect(mockTransaction).not.toHaveBeenCalled()
        mockActorPermissions.add('apikeys:grant-all')
        const expanded = await request(app)
            .post('/keys/validate')
            .send({
                keyName: 'Everything',
                permissions: ['chatflows:view'],
                resources: [],
                confirmAllResources: true,
                accessPolicy: { scopes: ['dashflow:read'], allResources: true }
            })
        expect(expanded.status).toBe(200)
        expect(JSON.stringify(expanded.body)).not.toContain('mine')
    } finally {
        mockOpenDashStore.mockReset()
        mockOpenDashStore.mockImplementation(() => ({ list: async () => [{ id: 'board', definition: { title: 'Board' } }] }))
        mockActorPermissions.delete('dashflows:view')
        mockActorPermissions.delete('apikeys:create')
        mockActorPermissions.delete('apikeys:grant-all')
        delete process.env.INBOUND_ACCESS_V2
    }
})

it('lists dashboards for a view grant and hides a personal dashboard from another member', async () => {
    mockActorPermissions.delete('chatflows:view')
    mockActorPermissions.add('dashflows:view')
    mockOpenDashStore.mockImplementationOnce(() => ({
        list: async () => [
            { id: 'board', definition: { title: 'Board' } },
            { id: 'private', definition: { title: 'Private', visibility: 'personal' } }
        ]
    }))
    const listed = await request(app).get('/keys/options')
    expect(listed.status).toBe(200)
    expect(listed.body.resources).toEqual([{ resourceType: 'DASHFLOW', resourceId: 'board', name: 'Board', requiredHarnesses: [] }])
    mockActorPermissions.delete('dashflows:view')
    mockOpenDashStore.mockImplementationOnce(() => ({ list: async () => [{ id: 'board', definition: { title: 'Board' } }] }))
    const hidden = await request(app).get('/keys/options')
    expect(hidden.body.resources).toEqual([])
    mockActorPermissions.add('chatflows:view')
})

it('lists the other resources and leaves Dash Flows out while its storage is mid-move', async () => {
    mockGrants = []
    const listed = await request(app).get('/keys/options')
    expect(listed.status).toBe(200)
    expect(listed.body.resources).toEqual([{ resourceType: 'DASHFLOW', resourceId: 'board', name: 'Board', requiredHarnesses: [] }])
    mockOpenDashStore.mockImplementationOnce(() => {
        throw new MockDashFlowError(503, 'Dash Flows storage is mid-move; check the start log.')
    })
    const midMove = await request(app).get('/keys/options')
    expect(midMove.status).toBe(200)
    expect(midMove.body.resources).toEqual([])
    expect(midMove.body.scopes.length).toBeGreaterThan(0)
    expect(listed.body.dashFlowsMidMove).toBe(false)
    expect(midMove.body.dashFlowsMidMove).toBe(true)
})

it('answers 503, not 403, when validating or saving a Dash Flows grant while its storage is mid-move', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockActorPermissions.add('apikeys:create')
    mockOpenDashStore.mockImplementation(() => {
        throw new MockDashFlowError(503, 'Dash Flows storage is mid-move; check the start log.')
    })
    const body = {
        keyName: 'Board key',
        permissions: ['chatflows:view'],
        resources: [{ resourceType: 'DASHFLOW', resourceId: 'board' }],
        accessPolicy: { scopes: ['predict'] }
    }
    const midMove = 'Dash Flows storage is mid-move; its grants are kept and can be edited after the next start.'
    try {
        const validated = await request(app).post('/keys/validate').send(body)
        expect(validated.status).toBe(503)
        expect(validated.body.message).toBe(midMove)
        const saved = await request(app).post('/keys').send(body)
        expect(saved.status).toBe(503)
        expect(saved.body.message).toBe(midMove)
        expect(mockTransaction).not.toHaveBeenCalled()
        // Any other unavailable resource is still refused as before.
        const other = await request(app)
            .post('/keys')
            .send({ ...body, resources: [{ resourceType: 'CHATFLOW', resourceId: 'gone' }] })
        expect(other.status).toBe(403)
    } finally {
        mockOpenDashStore.mockReset()
        mockOpenDashStore.mockImplementation(() => ({ list: async () => [{ id: 'board', definition: { title: 'Board' } }] }))
        mockActorPermissions.delete('apikeys:create')
    }
})

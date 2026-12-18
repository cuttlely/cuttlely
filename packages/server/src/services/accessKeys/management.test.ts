import express, { Request } from 'express'
import request from 'supertest'
import { ApiKey } from '../../database/entities/ApiKey'
import { parsePolicy } from './policy'
import * as resources from './resources'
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

it('offers draft:write only to Agentflow editors and never suggests a workspace-wide grant', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockGrants = [{ id: 'agent', name: 'Agent', type: 'AGENTFLOW', workspaceId: 'workspace', flowData: '{}' }]
    const body = {
        keyName: 'Draft author',
        permissions: ['agentflows:update'],
        resources: [{ resourceType: 'AGENTFLOW', resourceId: 'agent' }],
        accessPolicy: { scopes: ['draft:write'] }
    }
    mockActorPermissions.add('agentflows:view')
    try {
        expect((await request(app).get('/keys/options')).body.scopes).not.toContain('draft:write')
        mockActorPermissions.add('agentflows:update')
        expect((await request(app).get('/keys/options')).body.scopes).toContain('draft:write')
        const allowed = await request(app).post('/keys/validate').send(body)
        expect(allowed.body).toMatchObject({ valid: true, suggested: { permissions: ['agentflows:update'], resources: body.resources } })
        mockActorPermissions.add('apikeys:grant-all')
        for (const allResources of [false, true]) {
            const invalid = { ...body, resources: [], confirmAllResources: true, accessPolicy: { ...body.accessPolicy, allResources } }
            const preview = await request(app).post('/keys/validate').send(invalid)
            expect(preview.body).toMatchObject({ valid: false, canFix: false })
            expect(preview.body.missing.join(' ')).toContain('explicit Agentflow grant')
            const create = await request(app).post('/keys').send(invalid)
            expect(create.status).toBe(400)
            expect(create.body.message).toContain('explicit Agentflow grant')
        }
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        mockActorPermissions.delete('agentflows:update')
        mockActorPermissions.delete('agentflows:view')
        mockActorPermissions.delete('apikeys:grant-all')
    }
})

it('requires every draft:check permission during discovery, validation and issuance', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockGrants = [{ id: 'agent', name: 'Agent', type: 'AGENTFLOW', workspaceId: 'workspace', flowData: '{}' }]
    const permissions = ['agentflows:view', 'agentflows:update', 'datasets:view', 'evaluators:view']
    const body = {
        keyName: 'Check only',
        permissions,
        resources: [{ resourceType: 'AGENTFLOW', resourceId: 'agent' }],
        accessPolicy: { scopes: ['draft:check'] }
    }
    permissions.forEach((permission) => mockActorPermissions.add(permission))
    try {
        const options = await request(app).get('/keys/options')
        expect(options.body.scopes).toContain('draft:check')
        const allowed = await request(app).post('/keys/validate').send(body)
        expect(allowed.body).toMatchObject({ valid: true, suggested: { permissions, accessPolicy: body.accessPolicy } })
        const incomplete = await request(app)
            .post('/keys/validate')
            .send({ ...body, permissions: [] })
        expect(incomplete.body).toMatchObject({ valid: false, canFix: true })
        expect(incomplete.body.suggested.permissions.sort()).toEqual([...permissions].sort())
        for (const permission of permissions) {
            const denied = await request(app)
                .post('/keys')
                .send({ ...body, permissions: permissions.filter((p) => p !== permission) })
            expect(denied.status).toBe(400)
            expect(denied.body.message).toContain(permission)
            mockActorPermissions.delete(permission)
            expect((await request(app).get('/keys/options')).body.scopes).not.toContain('draft:check')
            expect((await request(app).post('/keys').send(body)).status).toBe(403)
            mockActorPermissions.add(permission)
        }
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        permissions.forEach((permission) => mockActorPermissions.delete(permission))
    }
})

it('permits an empty initial creator grant set and refuses mixed release and authoring scopes at preview and save', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockGrants = [{ id: 'agent', name: 'Agent', type: 'AGENTFLOW', workspaceId: 'workspace', flowData: '{}' }]
    const permissions = ['agentflows:view', 'agentflows:update', 'agentflows:create', 'datasets:view', 'evaluators:view']
    const creator = ['flow:create', 'api:read', 'draft:write', 'draft:check']
    const resources = [{ resourceType: 'AGENTFLOW', resourceId: 'agent' }]
    const body = { keyName: 'Creator', permissions, resources: [], accessPolicy: { scopes: creator } }
    permissions.forEach((permission) => mockActorPermissions.add(permission))
    try {
        const allowed = await request(app).post('/keys/validate').send(body)
        expect(allowed.body).toMatchObject({ valid: true, suggested: { resources: [] } })
        const incomplete = await request(app)
            .post('/keys/validate')
            .send({ ...body, permissions: [] })
        expect(incomplete.body).toMatchObject({ valid: false, canFix: true, suggested: { resources: [] } })
        expect(incomplete.body.suggested.permissions.sort()).toEqual([...permissions].sort())
        const release = await request(app)
            .post('/keys/validate')
            .send({ ...body, resources, accessPolicy: { scopes: ['draft:publish', 'api:read'] } })
        expect(release.body.valid).toBe(true)
        const noGrant = await request(app)
            .post('/keys/validate')
            .send({ ...body, accessPolicy: { scopes: ['draft:publish'] } })
        expect(noGrant.body).toMatchObject({ valid: false, canFix: false })
        for (const scopes of [
            ['flow:create'],
            [...creator, 'predict'],
            ['draft:publish', 'draft:check'],
            ['draft:write', 'draft:publish']
        ]) {
            const invalid = { ...body, resources, accessPolicy: { scopes } }
            const denied = await request(app).post('/keys/validate').send(invalid)
            expect(denied.body).toMatchObject({ valid: false, canFix: false })
            expect((await request(app).post('/keys').send(invalid)).status).toBe(400)
        }
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        permissions.forEach((permission) => mockActorPermissions.delete(permission))
    }
})

it('only offers explicit project targets and keeps private Harness references distinct from run and publish grants', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockActorPermissions.add('chatflows:update')
    const target = { id: 'chat', name: 'Chat', type: 'CHATFLOW', apiAccessMode: 'private', workspaceId: 'workspace', flowData: '{}' }
    mockGrants = [target, { ...target, id: 'team', name: 'Team', type: 'HARNESS' }, { ...target, id: 'shared', isPublic: true }]
    const body = {
        keyName: 'Project',
        resources: [{ resourceType: 'CHATFLOW', resourceId: 'chat' }],
        permissions: ['chatflows:view', 'chatflows:update'],
        accessPolicy: { scopes: ['project:publish'] }
    }
    const ref = { resourceType: 'HARNESS_REF', resourceId: 'team' }
    try {
        const options = (await request(app).get('/keys/options')).body
        expect(options.scopes).toContain('project:publish')
        expect(options.scopes).not.toContain('project:check')
        expect(options.resources).not.toContainEqual(expect.objectContaining(ref))
        expect(options.harnessReferences).toContainEqual(expect.objectContaining(ref))
        expect((await request(app).post('/keys/validate').send(body)).body.valid).toBe(true)
        for (const invalid of [
            { ...body, resources: [ref] },
            { ...body, resources: [{ resourceType: 'CHATFLOW', resourceId: 'shared' }] },
            { ...body, resources: [ref], accessPolicy: { scopes: ['harness:run'] } },
            { ...body, accessPolicy: { scopes: ['project:publish', 'project:write'] } }
        ]) {
            expect((await request(app).post('/keys/validate').send(invalid)).body).toMatchObject({ valid: false, canFix: false })
            expect((await request(app).post('/keys').send(invalid)).status).toBe(400)
        }
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        mockActorPermissions.delete('chatflows:update')
    }
})

it('requires a team dashboard grant and a separate private Harness reference without adding permissions implicitly', async () => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    const board = { id: 'board', definition: { title: 'Board', harness: 'Sales' }, publicToken: null as string | null }
    const harness = { id: 'h', name: 'Sales', type: 'HARNESS', apiAccessMode: 'private', workspaceId: 'workspace', flowData: '{}' }
    const resolve = jest.spyOn(resources, 'resolveHarnessFlow').mockResolvedValue(harness as resources.ChatFlow)
    const original = mockOpenDashStore.getMockImplementation()!
    mockOpenDashStore.mockImplementation(() => ({ list: async () => [board], get: async () => board }))
    mockGrants = [harness]
    const permissions = ['chatflows:view', 'dashflows:design', 'dashflows:publish']
    const direct = { resourceType: 'DASHFLOW', resourceId: 'board' }
    const dependency = { resourceType: 'HARNESS_REF', resourceId: harness.id }
    const body = { keyName: 'Board', permissions, resources: [direct, dependency], accessPolicy: { scopes: ['project:publish'] } }
    permissions.forEach((permission) => mockActorPermissions.add(permission))
    try {
        const missing = await request(app)
            .post('/keys/validate')
            .send({ ...body, resources: [direct] })
        expect(missing.body).toMatchObject({ valid: false, canFix: false, suggested: { resources: [direct] } })
        const preview = await request(app).post('/keys/validate').send(body)
        expect(preview.body).toMatchObject({ valid: true, suggested: { permissions, resources: body.resources } })
        expect(resolve).toHaveBeenCalledWith('Sales', 'workspace')
        board.publicToken = 'shared'
        expect((await request(app).post('/keys/validate').send(body)).body).toMatchObject({ valid: false, canFix: false })
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        mockActorPermissions.delete('dashflows:design')
        mockActorPermissions.delete('dashflows:publish')
        resolve.mockRestore()
        mockOpenDashStore.mockImplementation(original)
    }
})

it.each(['chatflow', 'harness', 'dashflow'])('validates a %s creator before any direct target exists', async (kind) => {
    process.env.INBOUND_ACCESS_V2 = 'on'
    const permissions =
        kind === 'dashflow'
            ? ['chatflows:view', 'dashflows:design']
            : ['chatflows:create', 'chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view']
    const references = kind === 'dashflow' ? [{ resourceType: 'HARNESS_REF', resourceId: 'team' }] : []
    const scopes = ['project:create:' + kind, 'project:read', 'project:write', 'project:check']
    const body = { keyName: 'create', permissions, resources: references, accessPolicy: { scopes } }
    mockGrants = [{ id: 'team', type: 'HARNESS', name: 'Team', workspaceId: 'workspace', apiAccessMode: 'private', flowData: '{}' }]
    const before = [...mockActorPermissions]
    permissions.forEach((p) => mockActorPermissions.add(p))
    try {
        expect((await request(app).get('/keys/options')).body.scopes).toContain(scopes[0])
        const valid = (await request(app).post('/keys/validate').send(body)).body
        expect(valid).toMatchObject({ valid: true, suggested: { resources: references, permissions } })
        if (kind === 'dashflow')
            expect(
                (
                    await request(app)
                        .post('/keys/validate')
                        .send({ ...body, resources: [] })
                ).body
            ).toMatchObject({ valid: false, canFix: false })
        mockActorPermissions.delete(kind === 'dashflow' ? 'dashflows:design' : 'chatflows:create')
        expect((await request(app).post('/keys').send(body)).status).toBe(403)
        expect(mockTransaction).not.toHaveBeenCalled()
    } finally {
        mockActorPermissions.clear()
        before.forEach((p) => mockActorPermissions.add(p))
    }
})

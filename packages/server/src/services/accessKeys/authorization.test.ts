import express, { Request } from 'express'
import request from 'supertest'
import { ApiKey } from '../../database/entities/ApiKey'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { OPERATIONS, parsePolicy } from './policy'
import { AccessKeyLimitError } from './errors'
import { rateLimit } from 'express-rate-limit'

const mockKeys = new Map<string, ApiKey>()
let mockKeyError: Error | undefined
let mockIdentityError: string | undefined
let mockHarnessError: Error | undefined
const mockFlows = new Map<string, any>()
const mockGrants = new Set<string>()
const mockStartReport = jest.fn(async () => ({ runId: 'report-run' }))
let mockPublishedAccount = true
class MockDashFlowError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}
const mockDashStore = {
    accessRecord: undefined as jest.Mock | undefined,
    status: jest.fn(() => ({ refreshing: false })),
    get: jest.fn(() => ({ revision: 1, definition: { harness: 'draft' } })),
    published: jest.fn(() => ({ definition: { harness: 'published' }, snapshot: { accounts: ['account'] } }))
}
const mockOpenDashStore = jest.fn(() => mockDashStore)
jest.mock('../dashflows', () => ({ runtime: async () => ({ dashStore: () => mockOpenDashStore(), DashFlowError: MockDashFlowError }) }))
jest.mock('../../routes/dashflows/public', () => ({
    __esModule: true,
    default: require('express').Router(),
    hasPublishedAccount: () => mockPublishedAccount
}))
const mockConsume = jest.fn(async () => undefined)
const mockMetadataUpdate = jest.fn(async (where: any, patch: any) => {
    const row = mockFlows.get(where.id)
    if (row?.workspaceId === where.workspaceId) Object.assign(row, patch)
    return { affected: row ? 1 : 0 }
})
let mockOwnerPermissions: string[] | null = ['chatflows:view', 'chatflows:update']
let mockOwnerStatus = 'active'
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: {
        startBackgroundRun: (...args: unknown[]) => (mockStartReport as any)(...args),
        getHarness: async (name: string) => {
            if (mockHarnessError) throw mockHarnessError
            const row = [...mockFlows.values()].find((flow) => flow.type === 'HARNESS' && flow.name === name)
            return row ? { chatflowId: row.id } : undefined
        }
    }
}))
jest.mock('../apikey', () => ({
    __esModule: true,
    default: {
        getApiKey: async (token: string) => {
            if (mockKeyError) throw mockKeyError
            return mockKeys.get(token)
        },
        getApiKeyById: async (id: string) => [...mockKeys.values()].find((candidate) => candidate.id === id)
    }
}))
jest.mock('./limiter', () => ({
    consume: (...args: unknown[]) => (mockConsume as any)(...args),
    assertCapacity: jest.fn(async () => undefined)
}))
jest.mock('./audit', () => ({ recordKeyUse: jest.fn(async () => undefined) }))
jest.mock('./data', () => ({
    accessData: async () => ({
        getRepository: (entity: { name: string }) => ({
            update: mockMetadataUpdate,
            create: (row: any) => row,
            save: async (row: any) => row,
            createQueryBuilder: () => {
                const query: any = { delete: () => query, where: () => query, execute: async () => undefined }
                return query
            },
            findBy: async (where: any) => {
                if (entity.name === 'ChatFlow')
                    return [...mockFlows.values()].filter((row) => Object.entries(where).every(([k, v]) => row[k] === v))
                if (entity.name === 'ApiKeyResource')
                    return [...mockGrants]
                        .map((value) => {
                            const [principalId, resourceType, resourceId] = value.split(':')
                            return { principalId, resourceType, resourceId }
                        })
                        .filter((row: any) => Object.entries(where).every(([k, v]) => row[k] === v))
                return []
            },
            findOneBy: async (where: any) => {
                if (entity.name === mockIdentityError) throw new Error('driver-private-detail')
                if (entity.name === 'Workspace') return { id: where.id, organizationId: 'org' }
                if (entity.name === 'Organization') return { id: where.id }
                if (entity.name === 'User') return { id: where.id, status: mockOwnerStatus }
                if (entity.name === 'ApiKeyResource')
                    return mockGrants.has(`${where.principalId}:${where.resourceType}:${where.resourceId}`) ? where : null
                if (entity.name === 'ChatFlow')
                    return [...mockFlows.values()].find((f) => Object.entries(where).every(([k, v]) => f[k] === v)) || null
                return null
            }
        })
    })
}))

import {
    accessContext,
    admitAccessKey,
    authorizeFlowKey,
    authorizeKey,
    authorizeNestedFlowKey,
    flowOperation,
    setAccessContext
} from './authorization'
import { accessKeyRouteGuard } from './routes'
import { accessKeyPreflight } from './preflight'
import { scopedFlowMetadataUpdate } from './managementBoundary'
import { setTeamPermissionLookup } from '../../identity/rbac'

const FLOW = '11111111-1111-4111-8111-111111111111'
const HARNESS = '22222222-2222-4222-8222-222222222222'
const TARGET = '33333333-3333-4333-8333-333333333333'
const flow = { id: FLOW, type: 'CHATFLOW', workspaceId: 'one', apiAccessMode: 'private', flowData: '{}' } as ChatFlow
function key(policy: object = {}): ApiKey {
    return {
        id: 'key',
        workspaceId: 'one',
        permissions: ['chatflows:view', 'chatflows:update'],
        accessPolicy: parsePolicy(policy)
    } as ApiKey
}
function req(token = 'fixture-token', body = {}): Request {
    return {
        headers: { authorization: `Bearer ${token}` },
        body,
        originalUrl: '/api/v1/prediction/' + FLOW,
        method: 'POST',
        ip: '192.0.2.4'
    } as Request
}
function grant(id = FLOW, type = 'CHATFLOW', principal = 'key') {
    mockGrants.add(`${principal}:${type}:${id}`)
}
// Use production's express-rate-limit middleware independently of mocked accepted-key quotas.
function predictionRoute(app: express.Express, target: ChatFlow, execute: express.RequestHandler): void {
    app.post(
        '/api/v1/prediction/:id',
        rateLimit({ windowMs: 60_000, max: 2, message: 'Fixture flow request limit reached.' }),
        (req, _res, next) => {
            void authorizeFlowKey(req, target).then(() => next(), next)
        },
        execute
    )
}
beforeEach(() => {
    mockKeys.clear()
    mockKeyError = undefined
    mockIdentityError = undefined
    mockHarnessError = undefined
    mockFlows.clear()
    mockGrants.clear()
    mockConsume.mockClear()
    mockPublishedAccount = true
    mockDashStore.accessRecord = undefined
    mockDashStore.get.mockClear()
    mockMetadataUpdate.mockClear()
    mockOwnerPermissions = ['chatflows:view', 'chatflows:update']
    mockOwnerStatus = 'active'
    mockFlows.set(FLOW, flow)
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: mockOwnerPermissions }) })
})
afterEach(() => setTeamPermissionLookup(null))

it('requires both an operation and an exact resource grant; workspace boundaries also constrain grant-all', async () => {
    mockKeys.set('fixture-token', key())
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 403 })
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 403 })
    grant()
    expect(await authorizeFlowKey(req(), flow)).toBe(true)
    mockKeys.set('fixture-token', key({ scopes: ['predict'], allResources: true }))
    await expect(authorizeFlowKey(req(), { ...flow, workspaceId: 'other' })).rejects.toMatchObject({ statusCode: 401 })
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it.each(['CHATFLOW', 'AGENTFLOW'])('rechecks an access key and its exact %s grant for a nested flow call', async (type) => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        const principal = key({ scopes: ['predict'] })
        principal.permissions = ['chatflows:view', 'agentflows:view']
        mockKeys.set('fixture-token', principal)
        grant(FLOW, 'CHATFLOW')
        grant(TARGET, type)
        const target = { ...flow, id: TARGET, type } as ChatFlow
        await expect(authorizeNestedFlowKey(principal.id, target)).resolves.toMatchObject({
            via: 'api_key',
            apiKeyId: principal.id
        })
        mockGrants.delete(`${principal.id}:${type}:${TARGET}`)
        await expect(authorizeNestedFlowKey(principal.id, target)).rejects.toMatchObject({
            statusCode: 403,
            message: expect.stringContaining(`${type} resource grant`)
        })
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})

it('requires prediction and Harness execution authority for a nested Harness target', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        const target = { ...flow, id: HARNESS, name: 'baker', type: 'HARNESS' } as ChatFlow
        mockFlows.set(HARNESS, target)
        const principal = key({ scopes: ['predict'] })
        mockKeys.set('fixture-token', principal)
        grant(HARNESS, 'HARNESS')
        await expect(authorizeNestedFlowKey(principal.id, target)).rejects.toMatchObject({
            statusCode: 403,
            message: expect.stringContaining('harness:run')
        })
        principal.accessPolicy = parsePolicy({ scopes: ['predict', 'harness:run'] })
        await expect(authorizeNestedFlowKey(principal.id, target)).resolves.toMatchObject({
            via: 'api_key',
            apiKeyId: principal.id,
            harnessIds: { baker: HARNESS }
        })
        mockGrants.delete(`${principal.id}:HARNESS:${HARNESS}`)
        await expect(authorizeNestedFlowKey(principal.id, target)).rejects.toMatchObject({
            statusCode: 403,
            message: expect.stringContaining('HARNESS resource grant')
        })
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})

it('refuses an unknown nested key and a target in another workspace', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        await expect(authorizeNestedFlowKey('missing', flow)).rejects.toMatchObject({ statusCode: 401 })
        const principal = key({ scopes: ['predict'], allResources: true })
        mockKeys.set('fixture-token', principal)
        await expect(authorizeNestedFlowKey(principal.id, { ...flow, workspaceId: 'other' })).rejects.toMatchObject({
            statusCode: 401
        })
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})

it('keeps referenced Harness scope and grant checks on an access-key nested call', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        const principal = key({ scopes: ['predict', 'harness:run'] })
        mockKeys.set('fixture-token', principal)
        const target = {
            ...flow,
            id: TARGET,
            flowData: JSON.stringify({ nodes: [{ data: { inputs: { harnessName: 'baker' } } }] })
        } as ChatFlow
        mockFlows.set(HARNESS, { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one' })
        grant(TARGET, 'CHATFLOW')
        await expect(authorizeNestedFlowKey(principal.id, target)).rejects.toMatchObject({ statusCode: 403 })
        grant(HARNESS, 'HARNESS')
        await expect(authorizeNestedFlowKey(principal.id, target)).resolves.toMatchObject({
            harnessIds: { baker: HARNESS }
        })
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('accepts many keys for the same resource and refuses a different resource or type', async () => {
    for (const id of ['first', 'second']) {
        mockKeys.set(id, { ...key({ scopes: ['predict'] }), id })
        grant(FLOW, 'CHATFLOW', id)
        expect(await authorizeFlowKey(req(id), flow)).toBe(true)
        await expect(authorizeFlowKey(req(id), { ...flow, type: 'AGENTFLOW' })).rejects.toMatchObject({ statusCode: 403 })
    }
})
it('never lets a stale migration grant override a replacement legacy binding', async () => {
    mockKeys.set('fixture-token', {
        ...key({ scopes: ['predict'] }),
        accessPolicy: { ...parsePolicy({ scopes: ['predict'] }), legacy: true }
    })
    grant()
    await expect(authorizeFlowKey(req(), { ...flow, apikeyid: 'replacement-key' })).rejects.toMatchObject({ statusCode: 401 })
    expect(mockConsume).not.toHaveBeenCalled()
})
it('applies the same replacement legacy binding rule on nested access-key calls', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        const principal = {
            ...key({ scopes: ['predict'] }),
            accessPolicy: { ...parsePolicy({ scopes: ['predict'] }), legacy: true }
        }
        mockKeys.set('fixture-token', principal)
        grant()
        await expect(authorizeNestedFlowKey(principal.id, { ...flow, apikeyid: 'replacement-key' })).rejects.toMatchObject({
            statusCode: 401
        })
        await expect(authorizeNestedFlowKey(principal.id, { ...flow, apikeyid: principal.id })).resolves.toMatchObject({
            via: 'api_key',
            apiKeyId: principal.id
        })
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('checks expiry, revoke and the owner’s current workspace membership and permissions', async () => {
    grant()
    const valid = key({ scopes: ['predict'] })
    for (const patch of [{ expiresAt: new Date(Date.now() - 1) }, { disabledAt: new Date() }]) {
        mockKeys.set('fixture-token', { ...valid, ...patch })
        await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 401 })
    }
    mockKeys.set('fixture-token', { ...valid, ownerUserId: 'creator' })
    mockOwnerPermissions = null
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 401 })
    mockOwnerPermissions = []
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 403 })
    mockOwnerStatus = 'disabled'
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 401 })
    expect(mockConsume).not.toHaveBeenCalled()
})
it('requires stream and upload independently, charges an admitted HTTP request once, and shares nested Harness grants', async () => {
    const nested = { ...flow, flowData: JSON.stringify({ nodes: [{ inputs: { harnessName: 'baker' } }] }) }
    mockFlows.set(HARNESS, { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one' })
    grant()
    mockKeys.set('fixture-token', key({ scopes: ['predict', 'stream', 'upload', 'harness:run'] }))
    await expect(authorizeFlowKey(req(), nested)).rejects.toMatchObject({ statusCode: 403 })
    grant(HARNESS, 'HARNESS')
    const streaming = req('fixture-token', { streaming: true })
    expect(await authorizeFlowKey(streaming, nested)).toBe(true)
    expect(await authorizeFlowKey(streaming, nested)).toBe(true)
    expect(mockConsume).toHaveBeenCalledTimes(1)
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    await expect(authorizeFlowKey(req('fixture-token', { streaming: true }), flow)).rejects.toMatchObject({ statusCode: 403 })
    const multipart = req()
    multipart.headers['content-type'] = 'multipart/form-data; boundary=fixture'
    await expect(authorizeFlowKey(multipart, flow)).rejects.toMatchObject({ statusCode: 403 })
})
it('checks multipart stream scope before charging even when the principal retains its legacy bearer value', async () => {
    grant()
    mockKeys.set('fixture-token', key({ scopes: ['predict', 'upload'] }))
    const multipart = req()
    multipart.headers['content-type'] = 'multipart/form-data; boundary=fixture'
    await expect(authorizeFlowKey(multipart, flow)).rejects.toMatchObject({ statusCode: 403 })
    expect(mockConsume).not.toHaveBeenCalled()
})
it.each(['principal permission', 'owner permission', 'legacy owner permission', 'run scope'])(
    'Harness prediction checks target %s before admission or SSE headers',
    async (missing) => {
        const harness: ChatFlow = { ...flow, id: HARNESS, type: 'HARNESS', name: 'baker' }
        mockFlows.set(HARNESS, harness)
        grant(HARNESS, 'HARNESS')
        const principal = key({ scopes: missing === 'run scope' ? ['predict', 'stream'] : ['predict', 'stream', 'harness:run'] })
        principal.permissions = missing === 'principal permission' ? [] : ['chatflows:view']
        if (missing.includes('owner')) {
            principal.ownerUserId = 'creator'
            mockOwnerPermissions = []
        }
        if (missing.startsWith('legacy')) principal.accessPolicy!.legacy = true
        mockKeys.set('fixture-token', principal)
        const execute = jest.fn((_req: Request, res: express.Response) => {
            res.setHeader('Content-Type', 'text/event-stream')
            res.send('data: started\n\n')
        })
        const app = express()
        app.use(express.json())
        predictionRoute(app, harness, execute)
        app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
            res.status(error.statusCode || 500).json({})
        )
        const denied = await request(app)
            .post('/api/v1/prediction/' + HARNESS)
            .set('Authorization', 'Bearer fixture-token')
            .send({ streaming: true })
        expect(denied.status).toBe(403)
        expect(denied.headers['content-type']).not.toContain('text/event-stream')
        expect(execute).not.toHaveBeenCalled()
        expect(mockConsume).not.toHaveBeenCalled()

        principal.permissions = ['chatflows:view', 'chatflows:update']
        principal.accessPolicy!.scopes.push('harness:run')
        mockOwnerPermissions = ['chatflows:view', 'chatflows:update']
        const accepted = await request(app)
            .post('/api/v1/prediction/' + HARNESS)
            .set('Authorization', 'Bearer fixture-token')
            .send({ streaming: true })
        expect(accepted.status).toBe(200)
        expect(accepted.headers['content-type']).toContain('text/event-stream')
        expect(execute).toHaveBeenCalledTimes(1)
        expect(mockConsume).toHaveBeenCalledTimes(1)
    }
)
it('applies HTTP legacy owner permissions to a nested Private target after an admitted agentflow', async () => {
    const previous = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    try {
        const principal = {
            ...key({ scopes: ['predict'] }),
            ownerUserId: 'creator',
            permissions: ['agentflows:view'],
            accessPolicy: { ...parsePolicy({ scopes: ['predict'] }), legacy: true }
        }
        const parent: ChatFlow = { ...flow, type: 'AGENTFLOW', apikeyid: principal.id }
        const target: ChatFlow = { ...flow, id: TARGET, apikeyid: principal.id }
        mockFlows.set(FLOW, parent)
        mockFlows.set(TARGET, target)
        mockKeys.set('fixture-token', principal)
        grant(FLOW, 'AGENTFLOW')
        grant(TARGET, 'CHATFLOW')
        mockOwnerPermissions = ['agentflows:view']

        await expect(authorizeFlowKey(req(), parent)).resolves.toBe(true)
        const refusal = { statusCode: 403, message: expect.stringContaining('The key owner needs chatflows:view for predict.') }
        await expect(authorizeFlowKey(req(), target)).rejects.toMatchObject(refusal)
        await expect(authorizeNestedFlowKey(principal.id, target)).rejects.toMatchObject(refusal)
        expect(mockConsume).toHaveBeenCalledTimes(1)

        mockOwnerPermissions.push('chatflows:view')
        await expect(authorizeFlowKey(req(), target)).resolves.toBe(true)
        await expect(authorizeNestedFlowKey(principal.id, target)).resolves.toMatchObject({
            via: 'api_key',
            apiKeyId: principal.id
        })
        expect(mockConsume).toHaveBeenCalledTimes(2)
    } finally {
        if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('refuses caller policies and never trusts forwarded headers directly', async () => {
    grant()
    mockKeys.set(
        'fixture-token',
        key({ scopes: ['predict'], origins: ['https://app.example'], allowNoOrigin: false, ips: ['198.51.100.0/24'] })
    )
    const r = req()
    r.headers.origin = 'https://app.example'
    r.headers['x-forwarded-for'] = '198.51.100.1'
    await expect(authorizeFlowKey(r, flow)).rejects.toMatchObject({ statusCode: 403 })
    expect(mockConsume).not.toHaveBeenCalled()
})
it('rejects unclassified APIs, workspace lists and scoped-key management; registered routes require their own scope', async () => {
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({ ok: true }))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    grant()
    for (const path of ['nodes', 'apikey', 'chatflows', `chatflows/${FLOW}`])
        expect(
            (
                await request(app)
                    .get('/api/v1/' + path)
                    .set('Authorization', 'Bearer fixture-token')
            ).status
        ).toBe(403)
    const listDenied = await request(app).get('/api/v1/chatflows').set('Authorization', 'Bearer fixture-token')
    expect(listDenied.status).toBe(403)
    expect(listDenied.body.message).toContain('Sign in for workspace-wide APIs')
    expect(listDenied.body.message).toContain('supported resource endpoint using its ID')
    expect(listDenied.body.message).toContain('https://cuttlely.com/docs/how-to/access-keys/')
    mockKeys.set('fixture-token', key({ scopes: ['api:read'] }))
    expect(
        (
            await request(app)
                .get('/api/v1/chatflows/' + FLOW)
                .set('Authorization', 'Bearer fixture-token')
        ).status
    ).toBe(200)
    expect(
        (
            await request(app)
                .put('/api/v1/chatflows/' + FLOW)
                .set('Authorization', 'Bearer fixture-token')
        ).status
    ).toBe(403)
    for (const path of [`import-verify/${FLOW}`, `import-verify/${FLOW}/cancel`])
        expect(
            (
                await request(app)
                    .post('/api/v1/' + path)
                    .set('Authorization', 'Bearer fixture-token')
                    .send({})
            ).status
        ).toBe(403)
    expect(
        (
            await request(app)
                .get('/api/v1/import-verify/' + FLOW)
                .set('Authorization', 'Bearer fixture-token')
        ).status
    ).toBe(403)
})
it('scoped list refusals retain 403 and explain the signed-in or resource-specific recovery path', async () => {
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    const incoming = Object.assign(req(), { method: 'GET', path: '/chatflows', originalUrl: '/api/v1/chatflows' })
    const error = await new Promise<any>((resolve) => accessKeyRouteGuard(incoming, {} as express.Response, resolve))
    expect(error.statusCode).toBe(403)
    expect(error.message).toContain('Sign in for workspace-wide APIs')
    expect(error.message).toContain('supported resource endpoint using its ID')
    expect(error.message).toContain('https://cuttlely.com/docs/how-to/access-keys/')
    expect(mockConsume).not.toHaveBeenCalled()
})
it('preflight refuses before JSON parsing and file storage; inactive and malformed credentials cannot create context', async () => {
    const app = express()
    let parsed = 0
    app.use(accessKeyPreflight)
    app.use((_req, _res, next) => {
        parsed++
        next()
    })
    app.use(express.json())
    app.post('/api/v1/prediction/:id', (_req, res) => res.json({ ok: true }))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const token = 'ctu_live_0123456789abcdef_' + 'a'.repeat(43)
    mockKeys.set(token, key({ scopes: ['predict'] }))
    const response = await request(app)
        .post('/api/v1/prediction/' + FLOW)
        .set('Authorization', 'Bearer ' + token)
        .set('Content-Type', 'application/json')
        .send('{invalid')
    expect(response.status).toBe(403)
    expect(parsed).toBe(0)
    mockKeys.delete(token)
    expect(
        (
            await request(app)
                .post('/api/v1/prediction/' + FLOW)
                .set('Authorization', 'Bearer ' + token)
                .send({})
        ).status
    ).toBe(401)
})
it('does not confuse a signed-in session with an API principal', async () => {
    const r = req()
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    setAccessContext(r, mockKeys.get('fixture-token')!)
    grant()
    await expect(authorizeKey(r, 'api:read', 'one', { resourceType: 'CHATFLOW', resourceId: FLOW })).rejects.toMatchObject({
        statusCode: 403
    })
})

it('off and shadow preserve legacy integration decisions but never admit new principals', async () => {
    const legacy = { ...key({ scopes: [] }), accessPolicy: { ...parsePolicy({ scopes: [], rpm: 0 }), legacy: true } }
    mockKeys.set('fixture-token', legacy)
    const bound = { ...flow, apikeyid: legacy.id }
    try {
        process.env.INBOUND_ACCESS_V2 = 'off'
        expect(await authorizeFlowKey(req(), bound)).toBe(true)
        mockKeys.set('new', key({ scopes: ['predict'], allResources: true }))
        await expect(authorizeFlowKey(req('new'), bound)).rejects.toMatchObject({ statusCode: 503 })
        process.env.INBOUND_ACCESS_V2 = 'shadow'
        expect(await authorizeFlowKey(req(), bound)).toBe(true)
        expect(mockConsume).not.toHaveBeenCalled()
        process.env.INBOUND_ACCESS_V2 = 'on'
        await expect(authorizeFlowKey(req(), bound)).rejects.toMatchObject({ statusCode: 401 })
    } finally {
        process.env.INBOUND_ACCESS_V2 = 'on'
    }
})

it('redacts execution transports and keeps canvas, publication and schedule mutations session-only', async () => {
    const app = express()
    app.use(express.json())
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) =>
        res.json({
            id: FLOW,
            mcpServerConfig: { token: 'fixture-transport' },
            webhookSecret: 'fixture-signature',
            nested: { mcpServerConfig: 'fixture' }
        })
    )
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    mockKeys.set('fixture-token', key({ scopes: ['api:read', 'api:write'] }))
    grant()
    const read = await request(app)
        .get('/api/v1/chatflows/' + FLOW)
        .set('Authorization', 'Bearer fixture-token')
    expect(read.status).toBe(200)
    expect(read.body.mcpServerConfig).toBeUndefined()
    expect(read.body.webhookSecret).toBeUndefined()
    expect(read.body.nested).toEqual({})
    for (const body of [{ mcpServerConfig: '{}' }, { flowData: '{"schedule":true}' }, { apiConfig: '{}' }])
        expect(
            (
                await request(app)
                    .put('/api/v1/chatflows/' + FLOW)
                    .set('Authorization', 'Bearer fixture-token')
                    .send(body)
            ).status
        ).toBe(403)
    for (const path of [`flow-drafts/${FLOW}/publish`, `flow-drafts/${FLOW}/rollback`, `flow-versions/${FLOW}/fixture/restore`])
        expect(
            (
                await request(app)
                    .post('/api/v1/' + path)
                    .set('Authorization', 'Bearer fixture-token')
                    .send({})
            ).status
        ).toBe(403)
    expect(
        (
            await request(app)
                .put('/api/v1/chatflows/' + FLOW)
                .set('Authorization', 'Bearer fixture-token')
                .send({ category: 'Fixture' })
        ).status
    ).toBe(200)
})
it('edits metadata without entering the canvas save path or changing an existing schedule', async () => {
    const canvasSave = jest.fn((_req: Request, res: express.Response) => res.json({ canvas: true }))
    const app = express()
    app.use(express.json())
    app.use('/api/v1', accessKeyRouteGuard)
    app.put('/api/v1/chatflows/:id', scopedFlowMetadataUpdate, canvasSave)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    mockKeys.set('fixture-token', key({ scopes: ['api:write'] }))
    grant()
    const scheduled = { ...flow, flowData: '{"existingSchedule":true}', mcpServerConfig: '{"enabled":true}' }
    mockFlows.set(FLOW, scheduled)
    const response = await request(app)
        .put('/api/v1/chatflows/' + FLOW)
        .set('Authorization', 'Bearer fixture-token')
        .send({ name: 'Updated name', category: 'Fixture' })
    expect(response.status).toBe(200)
    expect(canvasSave).not.toHaveBeenCalled()
    expect(mockMetadataUpdate).toHaveBeenCalledWith(
        { id: FLOW, workspaceId: 'one', type: 'CHATFLOW', cliUnpublished: false },
        { name: 'Updated name', category: 'Fixture' }
    )
    expect(scheduled.flowData).toBe('{"existingSchedule":true}')
    expect(response.body.mcpServerConfig).toBeUndefined()
})
it('attaches a downstream key identity for whitelisted lead and abort routes', async () => {
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (req, res) => res.json({ workspace: req.user?.activeWorkspaceId, key: req.user?.apiKeyId }))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    mockKeys.set('fixture-token', key({ scopes: ['feedback:read', 'feedback:write'] }))
    grant()
    for (const response of [
        await request(app)
            .get('/api/v1/leads/' + FLOW)
            .set('Authorization', 'Bearer fixture-token'),
        await request(app)
            .put('/api/v1/chatmessage/abort/' + FLOW + '/fixture-chat')
            .set('Authorization', 'Bearer fixture-token')
    ]) {
        expect(response.status).toBe(200)
        expect(response.body).toEqual({ workspace: 'one', key: 'key' })
    }
})
it('keeps legacy non-flow management bound to its own endpoint RBAC rather than unrelated flow permissions', async () => {
    const legacy = {
        ...key({ scopes: ['api:read'] }),
        ownerUserId: 'creator',
        permissions: ['credentials:view'],
        accessPolicy: { ...parsePolicy({ scopes: ['api:read'] }), legacy: true }
    }
    mockOwnerPermissions = ['credentials:view']
    mockKeys.set('fixture-token', legacy)
    await expect(authorizeKey(req(), 'api:read', 'one')).resolves.toMatchObject({ id: 'key', permissions: ['credentials:view'] })
})
it('checks external streaming before admission, even after the adapter clears req.body', async () => {
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    grant()
    for (const external of [{ stream: true }, { method: 'message/stream' }]) {
        const r = req() as Request & { orchestrate?: unknown }
        r.orchestrate = external
        await expect(authorizeFlowKey(r, flow)).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(mockConsume).not.toHaveBeenCalled()
})

it.each([
    { method: 'get', path: '/feedback', scope: 'feedback:read' },
    { method: 'post', path: '/feedback', scope: 'feedback:write' },
    { method: 'post', path: '/attachments/' + FLOW, scope: 'upload' },
    { method: 'get', path: '/get-upload-file', scope: 'upload' },
    { method: 'post', path: '/vector/upsert/' + FLOW, scope: 'upload' }
])('$method $path requires only $scope and its parent grant when the flow references a Harness', async ({ method, path, scope }) => {
    const parent = { ...flow, flowData: JSON.stringify({ nodes: [{ inputs: { harnessName: 'unavailable' } }] }) }
    mockKeys.set('fixture-token', key({ scopes: [scope] }))
    grant()
    const handle = jest.fn((_req: Request, res: express.Response) => res.json({ ok: true }))
    const app = express()
    app.use((req, _res, next) => {
        void authorizeFlowKey(req, parent).then(() => next(), next)
    })
    app.use(handle)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const send = () =>
        request(app)
            [method as 'get' | 'post']('/api/v1' + path)
            .set('Authorization', 'Bearer fixture-token')
    expect((await send()).status).toBe(200)
    expect(handle).toHaveBeenCalledTimes(1)
    expect(mockConsume).toHaveBeenCalledTimes(1)
    mockGrants.clear()
    expect((await send()).status).toBe(403)
    grant()
    mockKeys.set('fixture-token', key())
    expect((await send()).status).toBe(403)
    expect(handle).toHaveBeenCalledTimes(1)
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it('allows Harness status/result access with read scope alone and never turns it into run authority', async () => {
    const { keyHarnessNames } = await import('./resources')
    const reader = key({ scopes: ['harness:read'] })
    mockFlows.set(HARNESS, { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one' })
    grant(HARNESS, 'HARNESS')
    expect(await keyHarnessNames(reader, false)).toEqual(['baker'])
    expect(await keyHarnessNames(reader, true)).toEqual([])
})

it.each([null, [], ['other'], ['baker']].map((harnesses) => ({ harnesses })))(
    'preserves the migrated legacy Harness allowlist $harnesses in off/shadow',
    async ({ harnesses }) => {
        const { harnessCallerFor, harnessRefusedFor, setHarnessKeyLookup } = await import('../harnesses/apiAccess')
        const legacy = {
            ...key({ scopes: ['harness:run', 'harness:read'] }),
            accessPolicy: { ...parsePolicy({ scopes: ['harness:run', 'harness:read'] }), legacy: true },
            harnesses
        }
        // Migration derives a grant from apikeyid independently of the original Harness list.
        mockFlows.set(HARNESS, { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one', apikeyid: legacy.id })
        grant(HARNESS, 'HARNESS')
        setHarnessKeyLookup(async () => legacy)
        const previous = process.env.INBOUND_ACCESS_V2
        try {
            for (const mode of ['off', 'shadow', 'on']) {
                process.env.INBOUND_ACCESS_V2 = mode
                for (const method of ['POST', 'GET']) {
                    const r = req()
                    r.method = method
                    r.user = { apiKeyId: legacy.id, activeWorkspaceId: 'one' } as Request['user']
                    const caller = await harnessCallerFor(r)
                    expect(caller).toEqual({ via: 'api_key', apiKeyId: legacy.id, harnesses: mode === 'on' ? ['baker'] : harnesses || [] })
                    expect(harnessRefusedFor(caller, ['baker'])).toBe(mode === 'on' || harnesses?.includes('baker') ? null : 'baker')
                }
            }
        } finally {
            setHarnessKeyLookup(null)
            if (previous === undefined) delete process.env.INBOUND_ACCESS_V2
            else process.env.INBOUND_ACCESS_V2 = previous
        }
    }
)

it.each(['credential retired', 'principal revoked', 'principal expired', 'owner disabled', 'owner removed', 'owner permission removed'])(
    'revalidates %s after preflight and before charged execution',
    async (change) => {
        const token = 'ctu_live_0123456789abcdef_' + 'a'.repeat(43)
        mockKeys.set(token, { ...key({ scopes: ['predict'] }), ownerUserId: 'creator' })
        grant()
        const execute = jest.fn((_req: Request, res: express.Response) => res.json({ ok: true }))
        const app = express()
        app.use(accessKeyPreflight)
        // Model a lifecycle change while the body is arriving, after preflight cached authentication.
        app.use((_req, _res, next) => {
            if (change === 'credential retired') mockKeys.delete(token)
            if (change === 'principal revoked') mockKeys.set(token, { ...mockKeys.get(token)!, disabledAt: new Date() })
            if (change === 'principal expired') mockKeys.set(token, { ...mockKeys.get(token)!, expiresAt: new Date(0) })
            if (change === 'owner disabled') mockOwnerStatus = 'disabled'
            if (change === 'owner removed') mockOwnerPermissions = null
            if (change === 'owner permission removed') mockOwnerPermissions = []
            next()
        })
        app.use(express.json())
        predictionRoute(app, flow, execute)
        app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
            res.status(error.statusCode || 500).json({ message: error.message })
        )
        const response = await request(app)
            .post('/api/v1/prediction/' + FLOW)
            .set('Authorization', 'Bearer ' + token)
            .send({ question: 'Hi' })
        expect(response.status).toBe(change === 'owner permission removed' ? 403 : 401)
        expect(execute).not.toHaveBeenCalled()
        expect(mockConsume).not.toHaveBeenCalled()
    }
)

it('keeps admitted operations cached and charges once after a credential is retired', async () => {
    grant()
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    const r = req()
    expect(await authorizeFlowKey(r, flow)).toBe(true)
    mockKeys.delete('fixture-token')
    expect(await authorizeFlowKey(r, flow)).toBe(true)
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it('authorizes the published Harness for account reports and the editable Harness for refresh', async () => {
    const { bearerDashboardReport } = await import('./dashflowReports')
    const { setHarnessKeyLookup } = await import('../harnesses/apiAccess')
    const published = { id: HARNESS, name: 'published', type: 'HARNESS', workspaceId: 'one' }
    const draft = { ...published, id: '33333333-3333-4333-8333-333333333333', name: 'draft' }
    mockFlows.set(published.id, published)
    mockFlows.set(draft.id, draft)
    const principal = key({ scopes: ['dashflow:report', 'harness:run'] })
    mockKeys.set('fixture-token', principal)
    grant('dashboard', 'DASHFLOW')
    grant(published.id, 'HARNESS')
    mockStartReport.mockClear()
    mockDashStore.accessRecord = jest.fn(async () => ({
        id: 'dashboard',
        workspace: 'one',
        owner: 'owner',
        visibility: 'team'
    }))
    setHarnessKeyLookup(async () => principal)
    const refresh = jest.fn((_req: Request, res: express.Response) =>
        res.status(202).json({ refreshed: true, revision: res.locals.accessKeyDashboardRevision })
    )
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard)
    app.post('/api/v1/dashflows/:id/accounts/:accountId/report', bearerDashboardReport)
    app.post('/api/v1/dashflows/:id/refresh', refresh)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const report = () =>
        request(app).post('/api/v1/dashflows/dashboard/accounts/account/report').set('Authorization', 'Bearer fixture-token')
    const refreshRequest = () => request(app).post('/api/v1/dashflows/dashboard/refresh').set('Authorization', 'Bearer fixture-token')
    try {
        expect((await report()).status).toBe(202)
        expect(mockStartReport).toHaveBeenCalledWith(
            'published',
            expect.any(Object),
            expect.objectContaining({ workspaceId: 'one', expectedChatflowId: published.id })
        )
        expect((await refreshRequest()).status).toBe(403)
        expect(refresh).not.toHaveBeenCalled()
        mockGrants.delete(`key:HARNESS:${published.id}`)
        grant(draft.id, 'HARNESS')
        expect((await report()).status).toBe(403)
        expect(mockStartReport).toHaveBeenCalledTimes(1)
        const accepted = await refreshRequest()
        expect(accepted.status).toBe(202)
        expect(accepted.body.revision).toBe(1)
        expect(refresh).toHaveBeenCalledTimes(1)
    } finally {
        mockDashStore.accessRecord = undefined
        setHarnessKeyLookup(null)
    }
})

it('authorizes a team account report with the update grant and refuses the other key cases before loading', async () => {
    const { bearerDashboardReport } = await import('./dashflowReports')
    const { setHarnessKeyLookup } = await import('../harnesses/apiAccess')
    const published = { id: HARNESS, name: 'published', type: 'HARNESS', workspaceId: 'one' }
    mockFlows.set(published.id, published)
    grant('dashboard', 'DASHFLOW')
    grant(published.id, 'HARNESS')
    setHarnessKeyLookup(async () => mockKeys.get('fixture-token')!)
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard)
    app.post('/api/v1/dashflows/:id/accounts/:accountId/report', bearerDashboardReport)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const report = () =>
        request(app).post('/api/v1/dashflows/dashboard/accounts/account/report').set('Authorization', 'Bearer fixture-token')
    const record = (visibility: string, audience?: { field?: string; readers: Array<{ userId: string; values?: string[] }> }) => {
        mockDashStore.accessRecord = jest.fn(async () => ({
            id: 'dashboard',
            workspace: 'one',
            owner: 'owner',
            visibility,
            audience
        }))
    }
    try {
        mockKeys.set('fixture-token', {
            ...key({ scopes: ['dashflow:report', 'harness:run'] }),
            permissions: ['chatflows:update', 'agentflows:view']
        })
        record('team')
        mockDashStore.published.mockClear()
        mockStartReport.mockClear()
        expect((await report()).status).toBe(202)
        expect(mockDashStore.published).toHaveBeenCalled()
        expect(mockStartReport).toHaveBeenCalledTimes(1)
        mockKeys.set('fixture-token', { ...key({ scopes: ['dashflow:report', 'harness:run'] }), permissions: ['chatflows:view'] })
        mockDashStore.published.mockClear()
        mockStartReport.mockClear()
        const viewOnly = await report()
        expect(viewOnly.status).toBe(403)
        expect(mockDashStore.published).not.toHaveBeenCalled()
        expect(mockStartReport).not.toHaveBeenCalled()
        mockKeys.set('fixture-token', {
            ...key({ scopes: ['dashflow:report', 'harness:run'] }),
            permissions: ['dashflows:design', 'agentflows:view']
        })
        mockDashStore.published.mockClear()
        const designOnly = await report()
        expect(designOnly.status).toBe(403)
        expect(mockDashStore.published).not.toHaveBeenCalled()
        expect(mockStartReport).not.toHaveBeenCalled()
        mockKeys.set('fixture-token', { ...key({ scopes: ['dashflow:report', 'harness:run'] }), permissions: ['chatflows:update'] })
        for (const subject of [
            { visibility: 'personal' },
            { visibility: 'team', audience: { readers: [{ userId: 'reader' }] } },
            { visibility: 'team', audience: { field: 'region', readers: [{ userId: 'reader', values: ['North'] }] } }
        ]) {
            record(subject.visibility, subject.audience)
            mockDashStore.published.mockClear()
            const refused = await report()
            expect(refused.status).toBe(subject.visibility === 'personal' ? 404 : 403)
            expect(mockDashStore.published).not.toHaveBeenCalled()
            expect(mockStartReport).not.toHaveBeenCalled()
        }
    } finally {
        mockDashStore.accessRecord = undefined
        setHarnessKeyLookup(null)
    }
})

it.each(['run scope', 'owner run permission'])(
    'rechecks uncharged Harness prerequisites when %s changes before admission',
    async (removed) => {
        const harness: ChatFlow = { ...flow, id: HARNESS, type: 'HARNESS' }
        grant(HARNESS, 'HARNESS')
        const principal = { ...key({ scopes: ['predict', 'harness:run'] }), ownerUserId: 'creator' }
        mockKeys.set('fixture-token', principal)
        const r = req()
        expect(await authorizeFlowKey(r, harness, false)).toBe(true)
        if (removed === 'run scope') mockKeys.set('fixture-token', { ...principal, accessPolicy: parsePolicy({ scopes: ['predict'] }) })
        else mockOwnerPermissions = []
        await expect(authorizeFlowKey(r, harness)).rejects.toMatchObject({ statusCode: 403 })
        expect(mockConsume).not.toHaveBeenCalled()
    }
)

it.each(['off', 'shadow'])('keeps every Dashflows operation session-only in %s', async (mode) => {
    const previous = process.env.INBOUND_ACCESS_V2
    const legacy = { ...key(), accessPolicy: { ...parsePolicy({ scopes: ['api:read', 'api:write'] }), legacy: true }, harnesses: [] }
    mockKeys.set('fixture-token', legacy)
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({ reached: true }))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    try {
        process.env.INBOUND_ACCESS_V2 = mode
        for (const [method, path] of [
            ['get', ''],
            ['post', '/dashboard/publish'],
            ['post', '/dashboard/refresh'],
            ['post', '/dashboard/accounts/account/report']
        ]) {
            const response = await request(app)
                [method as 'get' | 'post']('/api/v1/dashflows' + path)
                .set('Authorization', 'Bearer fixture-token')
            expect(response.status).toBe(403)
        }
        expect(mockConsume).not.toHaveBeenCalled()
    } finally {
        process.env.INBOUND_ACCESS_V2 = previous
    }
})

it.each(['key', 'owner'])('rechecks route RBAC after %s permission removal during body parsing, before charging', async (removed) => {
    const token = 'ctu_live_0123456789abcdef_' + 'a'.repeat(43)
    const principal = {
        ...key({ scopes: ['feedback:write'] }),
        ownerUserId: 'creator',
        permissions: ['chatflows:view', 'chatflows:delete']
    }
    mockKeys.set(token, principal)
    mockOwnerPermissions = principal.permissions.slice()
    grant()
    const execute = jest.fn((_req: Request, res: express.Response) => res.json({ permissions: _req.user?.permissions }))
    const app = express()
    app.use(accessKeyPreflight)
    app.use((req, _res, next) => {
        req.user = { apiKeyId: principal.id, activeWorkspaceId: 'one', permissions: principal.permissions.slice() } as Request['user']
        if (removed === 'owner') mockOwnerPermissions = ['chatflows:view']
        else mockKeys.set(token, { ...principal, permissions: ['chatflows:view'] })
        next()
    })
    app.use(express.json())
    app.use('/api/v1', accessKeyRouteGuard)
    app.delete('/api/v1/chatmessage/:id', admitAccessKey, execute)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const response = await request(app)
        .delete('/api/v1/chatmessage/' + FLOW)
        .set('Authorization', 'Bearer ' + token)
        .send({})
    expect(response.status).toBe(403)
    expect(execute).not.toHaveBeenCalled()
    expect(mockConsume).not.toHaveBeenCalled()
})

it('synchronizes downstream API identity after admission refresh', async () => {
    grant()
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    const r = req()
    r.user = { apiKeyId: 'key', activeWorkspaceId: 'one', permissions: ['chatflows:view', 'chatflows:delete'] } as Request['user']
    await authorizeFlowKey(r, flow, false)
    await authorizeFlowKey(r, flow)
    expect(r.user?.permissions).toEqual(['chatflows:view', 'chatflows:update'])
    expect(accessContext(r)?.key.permissions).toEqual(r.user?.permissions)
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it('does not make a still-bound public flow anonymous when enforcement is enabled', async () => {
    const r = req()
    delete r.headers.authorization
    expect(await authorizeFlowKey(r, { ...flow, apiAccessMode: 'public', apikeyid: 'legacy' })).toBe(false)
    expect(await authorizeFlowKey(r, { ...flow, apiAccessMode: 'public', apikeyid: '' })).toBe(true)
    expect(mockConsume).not.toHaveBeenCalled()
})

it('preserves an authentication-store outage as unavailable rather than an invalid bearer', async () => {
    mockKeyError = new Error('fixture-store-failure')
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({ statusCode: 503 })
    expect(mockConsume).not.toHaveBeenCalled()
})

it('answers a malformed encoded Harness name as a client error before admission', async () => {
    mockKeys.set('fixture-token', key({ scopes: ['harness:read'] }))
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    expect((await request(app).get('/api/v1/harnesses/%ZZ/runs').set('Authorization', 'Bearer fixture-token')).status).toBe(400)
    expect(mockConsume).not.toHaveBeenCalled()
})

it.each(['Workspace', 'Organization', 'User'])('sanitizes %s authentication-store outages before parsing', async (entity) => {
    mockIdentityError = entity
    const token = 'ctu_live_0123456789abcdef_' + 'a'.repeat(43)
    mockKeys.set(token, { ...key({ scopes: ['predict'] }), ownerUserId: 'creator' })
    const app = express()
    const parsed = jest.fn((_req: Request, res: express.Response) => res.json({}))
    app.use(accessKeyPreflight, parsed)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const response = await request(app)
        .post('/api/v1/prediction/' + FLOW)
        .set('Authorization', 'Bearer ' + token)
    expect(response.status).toBe(503)
    expect(response.body.message).toBe('Access key verification is unavailable.')
    expect(parsed).not.toHaveBeenCalled()
})
it.each(['policy', 'scope', 'capacity'])('checks retained bearer %s before multipart storage', async (refusal) => {
    const { assertCapacity } = await import('./limiter')
    const principal = key({
        scopes: ['predict', 'upload', ...(refusal === 'scope' ? [] : ['stream'])],
        ...(refusal === 'policy' ? { origins: ['https://allowed.example'] } : {})
    })
    mockKeys.set('fixture-token', principal)
    grant()
    if (refusal === 'capacity') (assertCapacity as jest.Mock).mockRejectedValueOnce(new AccessKeyLimitError())
    const stored = jest.fn((_req: Request, res: express.Response) => res.json({}))
    const app = express()
    app.use(accessKeyPreflight, stored)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const response = await request(app)
        .post('/api/v1/prediction/' + FLOW)
        .set('Authorization', 'Bearer fixture-token')
        .set('Content-Type', 'multipart/form-data; boundary=fixture')
        .send('file bytes')
    expect(response.status).toBe(refusal === 'capacity' ? 429 : 403)
    expect(stored).not.toHaveBeenCalled()
    expect(mockConsume).not.toHaveBeenCalled()
    ;(assertCapacity as jest.Mock).mockReset().mockResolvedValue(undefined)
})
it.each(['orchestrate', 'a2a'])('checks X-API-Key caller policy and capacity before %s JSON parsing', async (adapter) => {
    const { assertCapacity } = await import('./limiter')
    const token = 'ctu_live_0123456789abcdef_' + 'a'.repeat(43)
    mockKeys.set(token, key({ scopes: ['predict'], origins: ['https://allowed.example'] }))
    const parsed = jest.fn((_req: Request, res: express.Response) => res.json({}))
    const app = express()
    app.use(accessKeyPreflight, parsed)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const call = () =>
        request(app)
            .post('/api/v1/' + adapter + '/' + FLOW)
            .set('X-API-Key', token)
            .set('Content-Type', 'application/json')
            .send('{bad json')
    expect((await call()).status).toBe(403)
    mockKeys.set(token, key({ scopes: ['predict'] }))
    ;(assertCapacity as jest.Mock).mockRejectedValueOnce(new AccessKeyLimitError())
    expect((await call()).status).toBe(429)
    expect(parsed).not.toHaveBeenCalled()
    ;(assertCapacity as jest.Mock).mockReset().mockResolvedValue(undefined)
})
it('does not log enforced denial events while serving a shadow-mode legacy call', async () => {
    const { recordKeyUse } = await import('./audit')
    ;(recordKeyUse as jest.Mock).mockClear()
    const previous = process.env.INBOUND_ACCESS_V2
    const legacy = { ...key(), accessPolicy: { ...parsePolicy({ scopes: [] }), legacy: true } }
    grant()
    mockKeys.set('fixture-token', legacy)
    try {
        process.env.INBOUND_ACCESS_V2 = 'shadow'
        expect(await authorizeFlowKey(req(), { ...flow, apikeyid: legacy.id })).toBe(true)
        await new Promise((resolve) => setImmediate(resolve))
        expect((recordKeyUse as jest.Mock).mock.calls.every((call) => call[4]?.shadowMismatch === true)).toBe(true)
    } finally {
        process.env.INBOUND_ACCESS_V2 = previous
    }
})
it('returns an unavailable error for a Harness lookup outage instead of a grant refusal', async () => {
    mockHarnessError = new Error('private-driver-detail')
    mockKeys.set('fixture-token', key({ scopes: ['harness:read'] }))
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const response = await request(app).get('/api/v1/harnesses/baker/runs').set('Authorization', 'Bearer fixture-token')
    expect(response.status).toBe(503)
    expect(response.body.message).not.toContain('private-driver-detail')
    expect(mockConsume).not.toHaveBeenCalled()
})

it('refuses key diagnostics before quota admission', async () => {
    const harness = { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one' }
    mockFlows.set(HARNESS, harness)
    mockKeys.set('fixture-token', key({ scopes: ['harness:read'] }))
    grant(HARNESS, 'HARNESS')
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    expect(
        (await request(app).get('/api/v1/harnesses/baker/runs/run/diagnostics').set('Authorization', 'Bearer fixture-token')).status
    ).toBe(403)
    expect(mockConsume).not.toHaveBeenCalled()
})
it('rejects an unpublished dashboard account before charging report admission', async () => {
    mockPublishedAccount = false
    mockFlows.set(HARNESS, { id: HARNESS, name: 'published', type: 'HARNESS', workspaceId: 'one' })
    mockKeys.set('fixture-token', key({ scopes: ['dashflow:report', 'harness:run'] }))
    grant('dashboard', 'DASHFLOW')
    grant(HARNESS, 'HARNESS')
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    expect(
        (await request(app).post('/api/v1/dashflows/dashboard/accounts/missing/report').set('Authorization', 'Bearer fixture-token')).status
    ).toBe(404)
    expect(mockConsume).not.toHaveBeenCalled()
})
it('maps a missing published dashboard without loading its draft or charging', async () => {
    mockKeys.set('fixture-token', key({ scopes: ['dashflow:read'] }))
    grant('dashboard', 'DASHFLOW')
    mockDashStore.get.mockClear()
    mockDashStore.published.mockImplementationOnce(() => {
        throw new MockDashFlowError(404, 'Dashboard not found.')
    })
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    expect((await request(app).get('/api/v1/dashflows/dashboard/published').set('Authorization', 'Bearer fixture-token')).status).toBe(404)
    expect(mockDashStore.get).not.toHaveBeenCalled()
    expect(mockConsume).not.toHaveBeenCalled()
})
it('accepts uppercase flow UUIDs from a lead body', async () => {
    const id = 'abcdef11-1111-4111-8111-111111111111'
    mockFlows.set(id, { ...flow, id })
    mockKeys.set('fixture-token', key({ scopes: ['feedback:write'] }))
    grant(id)
    const seen: string[] = []
    const app = express()
    app.use(express.json())
    app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (req, res) => {
        seen.push(String(req.body?.chatflowid))
        res.json({})
    })
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    expect(
        (await request(app).post('/api/v1/leads').set('Authorization', 'Bearer fixture-token').send({ chatflowid: id.toUpperCase() }))
            .status
    ).toBe(200)
    expect(seen).toEqual([id])
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it('answers 404 for a personal dashboard before reading it or resolving its harness', async () => {
    const previousRollout = process.env.INBOUND_ACCESS_V2
    process.env.INBOUND_ACCESS_V2 = 'on'
    mockDashStore.accessRecord = jest.fn(async () => ({
        id: 'dashboard',
        workspace: 'one',
        owner: 'person',
        visibility: 'personal'
    }))
    mockDashStore.get.mockClear()
    mockDashStore.published.mockClear()
    mockKeys.set('fixture-token', key({ scopes: ['dashflow:report', 'harness:run'], allResources: true }))
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({ ok: true }))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    try {
        const response = await request(app).post('/api/v1/dashflows/dashboard/refresh').set('Authorization', 'Bearer fixture-token')
        expect(response.status).toBe(404)
        expect(response.body.message).toBe('Dashboard not found.')
        expect(mockDashStore.get).not.toHaveBeenCalled()
        expect(mockDashStore.published).not.toHaveBeenCalled()
    } finally {
        mockDashStore.accessRecord = undefined
        if (previousRollout === undefined) delete process.env.INBOUND_ACCESS_V2
        else process.env.INBOUND_ACCESS_V2 = previousRollout
    }
})

it('lets an authorized key read refresh status with view permission alone', async () => {
    const previous = process.env.CUTTLELY_DASH_FLOWS
    process.env.CUTTLELY_DASH_FLOWS = 'true'
    mockKeys.set('fixture-token', { ...key({ scopes: ['dashflow:read'] }), permissions: ['chatflows:view'] })
    grant('dashboard', 'DASHFLOW')
    const router = (await import('../../routes/dashflows')).default
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard)
    app.use('/api/v1/dashflows', router)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    mockDashStore.accessRecord = jest.fn(async () => ({
        id: 'dashboard',
        workspace: flow.workspaceId,
        owner: 'owner',
        visibility: 'team'
    }))
    try {
        expect(
            (await request(app).get('/api/v1/dashflows/dashboard/refresh-status').set('Authorization', 'Bearer fixture-token')).status
        ).toBe(200)
        expect(mockDashStore.accessRecord).toHaveBeenCalledWith('dashboard', flow.workspaceId)
        expect(mockConsume).toHaveBeenCalledTimes(1)
    } finally {
        mockDashStore.accessRecord = undefined
        if (previous === undefined) delete process.env.CUTTLELY_DASH_FLOWS
        else process.env.CUTTLELY_DASH_FLOWS = previous
    }
})

it('classifies harness and dashflow routes before substring path tokens', () => {
    const op = (method: string, url: string) => flowOperation({ method, originalUrl: url } as Request)
    expect(op('POST', '/api/v1/harnesses/feedback-bot/runs')).toBe('harness:run')
    expect(op('POST', '/api/v1/harnesses/my-upload/runs')).toBe('harness:run')
    expect(op('GET', '/api/v1/harnesses/vector-db/runs/run-1')).toBe('harness:read')
    expect(op('POST', '/api/v1/dashflows/d1/accounts/upload/report')).toBe('dashflow:report')
    expect(op('POST', '/api/v1/dashflows/d1/refresh')).toBe('dashflow:report')
    expect(op('GET', '/api/v1/dashflows/d1/refresh-status')).toBe('dashflow:read')
    expect(op('POST', '/api/v1/prediction/' + FLOW + '/feedback')).toBe('feedback:write')
})

it('sanitizes a legacy grant-store outage at the flow authorization boundary', async () => {
    const previous = mockIdentityError
    mockIdentityError = 'ApiKeyResource'
    try {
        const legacy = {
            ...key({ scopes: ['predict'] }),
            accessPolicy: { ...parsePolicy({ scopes: ['predict'] }), legacy: true }
        }
        mockKeys.set('fixture-token', legacy)
        await expect(authorizeFlowKey(req(), { ...flow, apikeyid: legacy.id })).rejects.toMatchObject({
            statusCode: 503,
            message: 'Access key verification is unavailable.'
        })
        expect(mockConsume).not.toHaveBeenCalled()
    } finally {
        mockIdentityError = previous
    }
})

it('limits prediction authorization attempts before checking a key or starting application work', async () => {
    mockKeys.set('fixture-token', key({ scopes: ['predict'] }))
    grant()
    const execute = jest.fn((_req: Request, res: express.Response) => res.json({ ok: true }))
    const app = express()
    predictionRoute(app, flow, execute)
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode || 500).json({}))
    const call = (token: string) =>
        request(app)
            .post('/api/v1/prediction/' + FLOW)
            .set('Authorization', 'Bearer ' + token)
    expect((await call('invalid')).status).toBe(401)
    expect((await call('fixture-token')).status).toBe(200)
    expect((await call('fixture-token')).status).toBe(429)
    expect((await call('another-invalid')).status).toBe(429)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(mockConsume).toHaveBeenCalledTimes(1)
})

it('a prediction-only key runs a granted referenced Harness with view permission and no edit permission', async () => {
    const principal = key({ scopes: ['predict', 'harness:run'] })
    principal.permissions = ['chatflows:view']
    mockKeys.set('fixture-token', principal)
    mockFlows.set(HARNESS, { id: HARNESS, name: 'baker', type: 'HARNESS', workspaceId: 'one' })
    grant()
    grant(HARNESS, 'HARNESS')
    const chat = { ...flow, flowData: JSON.stringify({ nodes: [{ data: { inputs: { harnessName: 'baker' } } }] }) }
    await expect(authorizeFlowKey(req(), chat)).resolves.toBe(true)
    expect(mockConsume).toHaveBeenCalledTimes(1)
    mockConsume.mockClear()
    mockGrants.delete(`key:HARNESS:${HARNESS}`)
    await expect(authorizeFlowKey(req(), chat)).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringContaining('baker Harness')
    })
    expect(mockConsume).not.toHaveBeenCalled()
})

it('predict without its view permission names the exact missing permission and links to help', async () => {
    const principal = key({ scopes: ['predict'] })
    principal.permissions = []
    mockKeys.set('fixture-token', principal)
    grant()
    await expect(authorizeFlowKey(req(), flow)).rejects.toMatchObject({
        statusCode: 403,
        message: expect.stringMatching(/chatflows:view.*https:\/\/cuttlely.com\/docs\/how-to\/access-keys\//)
    })
    expect(mockConsume).not.toHaveBeenCalled()
})
it('answers 503 when Dash Flows storage is mid-move, without charging', async () => {
    // The caller sees 503 with the mid-move text, not 500 and not the generic unavailable text. Off and shadow never admit
    // a scoped key (see above).
    mockKeys.set('fixture-token', key({ scopes: ['dashflow:read'] }))
    grant('dashboard', 'DASHFLOW')
    mockOpenDashStore.mockImplementationOnce(() => {
        throw new MockDashFlowError(503, 'Dash Flows storage is mid-move; check the start log.')
    })
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, (_req, res) => res.json({}))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const response = await request(app).get('/api/v1/dashflows/dashboard/published').set('Authorization', 'Bearer fixture-token')
    expect(response.status).toBe(503)
    expect(response.body.message).toBe('Dash Flows storage is mid-move; check the start log.')
    expect(mockOpenDashStore).toHaveBeenCalled()
    expect(mockConsume).not.toHaveBeenCalled()
})

it('admits draft:write only for the exact private Agentflow on the dedicated PUT and charges once', async () => {
    const target = { ...flow, type: 'AGENTFLOW', isPublic: false }
    mockFlows.set(FLOW, target)
    mockOwnerPermissions = ['agentflows:update']
    const actor = { ...key({ scopes: ['draft:write'] }), ownerUserId: 'owner', permissions: ['agentflows:update'] }
    mockKeys.set('fixture-token', actor)
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (request, response) =>
        response.json({ operation: accessContext(request)?.routeAdmission?.operation })
    )
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const root = '/api/v1/flow-drafts/' + FLOW
    const write = (path = root + '/cli-draft') => request(app).put(path).set('Authorization', 'Bearer fixture-token')
    expect((await write()).status).toBe(403)
    grant(FLOW, 'AGENTFLOW')
    expect((await write(root)).status).toBe(403)
    expect((await write(root + '/cli-draft/extra')).status).toBe(403)
    expect(
        (
            await request(app)
                .post(root + '/publish')
                .set('Authorization', 'Bearer fixture-token')
        ).status
    ).toBe(403)
    for (const override of [
        { accessPolicy: parsePolicy({ scopes: ['api:write'] }) },
        { accessPolicy: { ...actor.accessPolicy, legacy: true } },
        { accessPolicy: { ...actor.accessPolicy, allResources: true } },
        { permissions: ['chatflows:update'] },
        { ownerUserId: null }
    ]) {
        mockKeys.set('fixture-token', { ...actor, ...override } as ApiKey)
        expect((await write()).status).toBe(403)
    }
    mockKeys.set('fixture-token', actor)
    for (const override of [{ type: 'MULTIAGENT' }, { type: 'HARNESS' }, { apiAccessMode: 'public' }, { isPublic: true }]) {
        mockFlows.set(FLOW, { ...target, ...override })
        expect((await write()).status).toBe(403)
    }
    mockFlows.set(FLOW, target)
    expect(mockConsume).not.toHaveBeenCalled()
    const response = await write()
    expect(response.status).toBe(200)
    expect(response.body.operation).toBe('draft:write')
    expect(mockConsume).toHaveBeenCalledTimes(1)
    expect(mockConsume.mock.calls[0]).toContain('draft:write')
})

it('admits only start, status and stop with a scoped draft:check grant and all four current permissions', async () => {
    const target = { ...flow, type: 'AGENTFLOW', isPublic: false }
    mockFlows.set(FLOW, target)
    const permissions = ['agentflows:update', 'agentflows:view', 'datasets:view', 'evaluators:view']
    mockOwnerPermissions = permissions
    const actor = { ...key({ scopes: ['draft:check'] }), ownerUserId: 'owner', permissions }
    mockKeys.set('fixture-token', actor)
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (request, response) =>
        response.json({ operation: accessContext(request)?.routeAdmission?.operation })
    )
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const root = '/api/v1/flow-drafts/' + FLOW
    const checks = root + '/cli-checks'
    const status = checks + '/5b58b413-d404-4418-b972-201807e22b7f'
    const post = (path: string) => request(app).post(path).set('Authorization', 'Bearer fixture-token')
    const get = (path: string) => request(app).get(path).set('Authorization', 'Bearer fixture-token')
    expect((await post(checks)).status).toBe(403)
    grant(FLOW, 'AGENTFLOW')
    for (const path of [checks, status + '/stop', checks + '/other', status + '/extra', root + '/gate']) {
        expect((await get(path)).status).toBe(403)
    }
    for (const path of [status, status + '/stop/extra', root + '/publish', root + '/checks', root + '/plan'])
        expect((await post(path)).status).toBe(403)
    expect(
        (
            await request(app)
                .put(root + '/cli-draft')
                .set('Authorization', 'Bearer fixture-token')
        ).status
    ).toBe(403)
    for (const permission of permissions) {
        const reduced = permissions.filter((p) => p !== permission)
        mockKeys.set('fixture-token', { ...actor, permissions: reduced })
        expect((await post(checks)).status).toBe(403)
        mockKeys.set('fixture-token', actor)
        mockOwnerPermissions = reduced
        expect((await get(status)).status).toBe(403)
        mockOwnerPermissions = permissions
    }
    for (const override of [
        { accessPolicy: parsePolicy({ scopes: ['api:read', 'api:write', 'draft:write'] }) },
        { accessPolicy: { ...actor.accessPolicy, legacy: true } },
        { accessPolicy: { ...actor.accessPolicy, allResources: true } },
        { ownerUserId: null }
    ]) {
        mockKeys.set('fixture-token', { ...actor, ...override } as ApiKey)
        expect((await get(status)).status).toBe(403)
        expect((await post(status + '/stop')).status).toBe(403)
        expect((await post(checks)).status).toBe(403)
    }
    mockKeys.set('fixture-token', actor)
    mockFlows.set(FLOW, { ...target, isPublic: true })
    expect((await post(checks)).status).toBe(403)
    mockFlows.set(FLOW, target)
    expect(mockConsume).not.toHaveBeenCalled()
    for (const response of [await post(checks), await get(status), await post(status + '/stop')]) {
        expect(response.status).toBe(200)
        expect(response.body.operation).toBe('draft:check')
    }
    expect(mockConsume).toHaveBeenCalledTimes(3)
})

it('reserves the resource-free create endpoint for an explicitly bound creator and publish for a separate grantee', async () => {
    const prior = process.env.CUTTLELY_CLI_CREATORS
    const permissions = ['agentflows:update', 'agentflows:view', 'agentflows:create', 'datasets:view', 'evaluators:view']
    const scopes = ['flow:create', 'draft:write', 'draft:check', 'api:read']
    const actor = { ...key({ scopes }), ownerUserId: 'owner', permissions }
    mockOwnerPermissions = permissions
    mockKeys.set('fixture-token', actor)
    mockFlows.set(FLOW, { ...flow, type: 'AGENTFLOW', isPublic: false })
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (request, response) => response.json(accessContext(request)?.routeAdmission))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const path = '/api/v1/flow-drafts/'
    const create = path + 'cli-create'
    const publish = path + FLOW + '/cli-publish'
    const post = (url: string) => request(app).post(url).set('Authorization', 'Bearer fixture-token')
    try {
        delete process.env.CUTTLELY_CLI_CREATORS
        expect((await post(create)).status).toBe(403)
        process.env.CUTTLELY_CLI_CREATORS = JSON.stringify([
            { workspaceId: 'one', principalId: 'key', datasetId: 'approved', evaluatorId: 'match' }
        ])
        for (const policy of [
            { scopes: scopes.slice(1) },
            { scopes: scopes.slice(0, 3) },
            { scopes: [...scopes, 'predict'] },
            { scopes: [...scopes, 'draft:publish'] },
            { scopes, allResources: true }
        ]) {
            mockKeys.set('fixture-token', { ...actor, accessPolicy: parsePolicy(policy) })
            expect((await post(create)).status).toBe(403)
        }
        mockKeys.set('fixture-token', actor)
        for (const url of [create + '/extra', path + FLOW + '/cli-create', '/api/v1/chatflows', publish])
            expect((await post(url)).status).toBe(403)
        expect(mockConsume).not.toHaveBeenCalled()
        const created = await post(create)
        expect(created.status).toBe(200)
        expect(created.body).toMatchObject({ workspaceId: 'one', operation: 'flow:create' })
        expect(created.body).not.toHaveProperty('resource')
        expect(mockConsume).toHaveBeenCalledTimes(1)
        const publisher = {
            ...actor,
            id: 'release',
            accessPolicy: parsePolicy({ scopes: ['draft:publish'] }),
            permissions: ['agentflows:update']
        }
        mockKeys.set('fixture-token', publisher)
        expect((await post(publish)).status).toBe(403)
        grant(FLOW, 'AGENTFLOW', 'release')
        expect((await post(create)).status).toBe(403)
        expect((await post(path + FLOW + '/publish')).status).toBe(403)
        expect((await post(path + FLOW + '/cli-checks')).status).toBe(403)
        expect((await post(publish + '/force')).status).toBe(403)
        expect((await request(app).get(publish).set('Authorization', 'Bearer fixture-token')).status).toBe(403)
        for (const accessPolicy of [
            parsePolicy({ scopes: ['draft:publish', 'draft:write'] }),
            parsePolicy({ scopes: ['draft:publish'], allResources: true }),
            { ...publisher.accessPolicy, legacy: true }
        ]) {
            mockKeys.set('fixture-token', { ...publisher, accessPolicy } as ApiKey)
            expect((await post(publish)).status).toBe(403)
        }
        mockKeys.set('fixture-token', publisher)
        const published = await post(publish)
        expect(published.status).toBe(200)
        expect(published.body).toMatchObject({ operation: 'draft:publish', resource: { resourceId: FLOW, resourceType: 'AGENTFLOW' } })
        expect(mockConsume).toHaveBeenCalledTimes(2)
    } finally {
        if (prior === undefined) delete process.env.CUTTLELY_CLI_CREATORS
        else process.env.CUTTLELY_CLI_CREATORS = prior
    }
})

it.each(['legacy', 'wildcard', 'explicit'])(
    'retains ordinary %s access when a client enumerates all operations without admitting CLI authoring',
    async (mode) => {
        const target = { ...flow, type: 'AGENTFLOW', isPublic: false }
        mockFlows.set(FLOW, target)
        const permissions = ['agentflows:view', 'agentflows:update', 'agentflows:create', 'datasets:view', 'evaluators:view']
        mockOwnerPermissions = permissions
        const actor = {
            ...key(),
            ownerUserId: 'owner',
            permissions,
            accessPolicy: {
                ...parsePolicy({ scopes: Object.keys(OPERATIONS), allResources: mode === 'wildcard' }),
                legacy: mode === 'legacy'
            }
        }
        mockKeys.set('fixture-token', actor)
        if (mode !== 'wildcard') grant(FLOW, 'AGENTFLOW')
        const app = express()
        app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (request, response) =>
            response.json(accessContext(request)?.routeAdmission)
        )
        app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
            res.status(error.statusCode || 500).json({ message: error.message })
        )
        const root = '/api/v1/flow-drafts/' + FLOW
        const get = await request(app).get(root).set('Authorization', 'Bearer fixture-token')
        expect(get.status).toBe(200)
        for (const path of ['/api/v1/flow-drafts/cli-create', root + '/cli-checks', root + '/cli-publish']) {
            expect((await request(app).post(path).set('Authorization', 'Bearer fixture-token')).status).toBe(403)
        }
        expect(
            (
                await request(app)
                    .put(root + '/cli-draft')
                    .set('Authorization', 'Bearer fixture-token')
            ).status
        ).toBe(403)
        expect(mockConsume).toHaveBeenCalledTimes(1)
    }
)

describe('scoped CLI projects', () => {
    const endpoint = (kind: string, id: string, action: string) => '/api/v1/projects/' + kind + '/' + id + '/' + action
    const app = express()
    app.use('/api/v1', accessKeyRouteGuard, admitAccessKey, (req, res) => res.json(accessContext(req)?.routeAdmission))
    app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    const run = (method: 'get' | 'put' | 'post' | 'delete' | 'head', path: string) =>
        request(app)[method](path).set('Authorization', 'Bearer fixture-token')
    function issue(scopes: string[], permissions = ['chatflows:view', 'chatflows:update']) {
        const actor = { ...key({ scopes }), permissions, ownerUserId: 'owner' }
        mockKeys.set('fixture-token', actor)
        mockOwnerPermissions = [...permissions]
        return actor
    }
    it.each(['chatflow', 'harness', 'dashflow'])(
        'keeps %s catalog and creation separate from targeted and generic API routes',
        async (kind) => {
            const path = '/api/v1/projects/' + kind
            const permissions =
                kind === 'dashflow'
                    ? ['chatflows:view', 'dashflows:design']
                    : ['chatflows:create', 'chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view']
            const operation = 'project:create:' + kind
            const scopes = [operation, 'project:read', 'project:write', 'project:check']
            issue(scopes, permissions)
            if (kind === 'dashflow') grant(HARNESS, 'HARNESS_REF')
            for (const [method, suffix] of [
                ['get', 'catalog'],
                ['post', 'create']
            ] as const) {
                const result = await run(method, path + '/' + suffix)
                expect(result.status).toBe(200)
                expect(result.body).toEqual({ operation, workspaceId: flow.workspaceId, harnessIds: {} })
            }
            expect((await run('post', path + '/catalog')).status).toBe(403)
            expect((await run('get', path + '/create')).status).toBe(403)
            expect((await run('post', path + '/' + FLOW + '/create')).status).toBe(403)
            expect((await run('post', '/api/v1/projects/' + (kind === 'dashflow' ? 'chatflow' : 'dashflow') + '/create')).status).toBe(403)
            issue(scopes, permissions.slice(1))
            expect((await run('post', path + '/create')).status).toBe(403)
            issue([...scopes, 'project:publish'], permissions)
            expect((await run('post', path + '/create')).status).toBe(403)
            expect(mockConsume).toHaveBeenCalledTimes(2)
        }
    )
    const methods = [
        ['get', 'discovery', 'project:read'],
        ['get', 'state', 'project:read'],
        ['post', 'plan', 'project:read'],
        ['put', 'draft', 'project:write'],
        ['post', 'checks', 'project:check'],
        ['get', 'checks/' + TARGET, 'project:check'],
        ['post', 'publish', 'project:publish']
    ] as const
    it.each(methods)('classifies %s %s and charges the exact operation once', async (method, action, operation) => {
        const permissions = ['chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view']
        const path = endpoint('chatflow', FLOW, action)
        issue([operation], permissions)
        expect((await run(method, path)).status).toBe(403)
        grant()
        issue(['api:read', 'api:write'], permissions)
        expect((await run(method, path)).status).toBe(403)
        issue([operation], permissions)
        const response = await run(method, path)
        expect(response.status).toBe(200)
        expect(response.body).toMatchObject({ operation, resource: { resourceType: 'CHATFLOW', resourceId: FLOW } })
        expect(mockConsume).toHaveBeenCalledTimes(1)
        expect(mockConsume.mock.calls[0]).toContain(operation)
    })
    it('refuses broad, mixed release, expired role, wrong route and cross-team requests without charging', async () => {
        const path = endpoint('chatflow', FLOW, 'publish')
        grant()
        const actor = issue(['project:publish'])
        for (const policy of [
            { ...actor.accessPolicy, legacy: true },
            { ...actor.accessPolicy, allResources: true },
            ...['project:check', 'project:write', 'harness:run', 'api:read', 'api:write', 'draft:publish'].map((scope) =>
                parsePolicy({ scopes: ['project:publish', scope] })
            )
        ]) {
            mockKeys.set('fixture-token', { ...actor, accessPolicy: policy } as ApiKey)
            expect((await run('post', path)).status).toBe(403)
        }
        issue(['project:publish'])
        for (const change of [
            { workspaceId: 'other' },
            { type: 'AGENTFLOW' },
            { isPublic: true },
            { apiAccessMode: 'public' },
            { cliUnpublished: true }
        ]) {
            mockFlows.set(FLOW, { ...flow, ...change })
            expect((await run('post', path)).status).toBe(403)
        }
        mockFlows.set(FLOW, flow)
        mockOwnerPermissions = ['chatflows:view']
        expect((await run('post', path)).status).toBe(403)
        issue(['project:read', 'project:publish'])
        for (const bad of [
            path + '/',
            path + '/force',
            path.replace('chatflow', 'CHATFLOW'),
            path.replace(FLOW, 'not-an-id'),
            path.replace('publish', 'cli-publish')
        ])
            expect((await run('post', bad)).status).toBe(403)
        expect((await run('get', path)).status).toBe(403)
        expect((await run('head', endpoint('chatflow', FLOW, 'state'))).status).toBe(403)
        expect(mockConsume).not.toHaveBeenCalled()
    })
    it('never allows an exact backing reference to act as a publication grant', async () => {
        mockFlows.set(FLOW, { ...flow, flowData: JSON.stringify({ nodes: [{ data: { inputs: { harnessName: 'demo' } } }] }) })
        mockFlows.set(HARNESS, { ...flow, name: 'demo', type: 'HARNESS', id: HARNESS })
        issue(['project:publish'])
        grant()
        const publish = endpoint('chatflow', FLOW, 'publish')
        expect((await run('post', publish)).status).toBe(403)
        grant(HARNESS, 'HARNESS_REF')
        const response = await run('post', publish)
        expect(response.status).toBe(200)
        expect(response.body.harnessIds).toEqual({ demo: HARNESS })
        expect((await run('post', endpoint('harness', HARNESS, 'publish'))).status).toBe(403)
        mockFlows.delete(HARNESS)
        mockFlows.set(TARGET, { ...flow, name: 'demo', type: 'HARNESS', id: TARGET })
        expect((await run('post', publish)).status).toBe(403)
    })
    it('admits trace only for the named Harness on a trace-enabled execution key', async () => {
        mockFlows.set(HARNESS, { ...flow, name: 'demo', type: 'HARNESS', id: HARNESS })
        const path = endpoint('harness', HARNESS, 'trace/run_abcde-1234')
        grant(HARNESS, 'HARNESS')
        issue(['harness:run', 'harness:read'])
        expect((await run('get', path)).status).toBe(403)
        issue(['project:trace', 'harness:run', 'harness:read'])
        expect((await run('get', path)).body).toMatchObject({ operation: 'project:trace', harnessIds: { demo: HARNESS } })
        expect((await run('get', path.replace('harness', 'chatflow'))).status).toBe(403)
        expect((await run('get', path + '/more')).status).toBe(403)
    })
    it('requires a nonpublic team dashboard, design and publish permissions, and pinned backing Harness', async () => {
        mockFlows.set(HARNESS, { ...flow, name: 'demo', type: 'HARNESS', id: HARNESS })
        grant(FLOW, 'DASHFLOW')
        const path = endpoint('dashflow', FLOW, 'publish')
        const board = { id: FLOW, revision: 1, definition: { harness: 'demo' }, publicToken: null }
        const publish = (patch = {}) => {
            mockDashStore.get.mockReturnValueOnce({ ...board, ...patch })
            return run('post', path)
        }
        issue(['project:publish'], ['chatflows:view', 'dashflows:design', 'dashflows:publish'])
        expect((await publish()).status).toBe(403)
        grant(HARNESS, 'HARNESS_REF')
        expect((await publish({ publicToken: 'public' })).status).toBe(403)
        expect((await publish({ definition: { harness: 'demo', visibility: 'personal' } })).status).toBe(403)
        expect((await publish()).body).toMatchObject({ operation: 'project:publish', harnessIds: { demo: HARNESS } })
        issue(['project:publish'], ['chatflows:view', 'dashflows:design'])
        expect((await run('post', path)).status).toBe(403)
    })
})

import { createHash, randomUUID } from 'node:crypto'
import { projectCreate } from './projectCreate'
import { AppError } from '../accessKeys/errors'

jest.mock('./index', () => ({
    isDraftsEnabled: () => true,
    isUniqueViolation: () => false,
    canvasHash: (v: string) => require('node:crypto').createHash('sha256').update(v).digest('hex')
}))
jest.mock('../../settings/runtime', () => ({ publishCheckEnabled: () => true }))
jest.mock('../accessKeys/authorization', () => ({ accessContext: () => ({ key: { workspaceId: 'team' } }) }))
jest.mock('../accessKeys/data', () => ({ accessData: async () => mockDb }))
jest.mock('../accessKeys/resources', () => ({ ChatFlow: class ChatFlow {} }))
jest.mock('../accessKeys/projects', () => ({
    recheckProjectCreation: () => mockCheck(),
    projectCreationReferences: () => mockRefs,
    grantCreatedProject: (_req: any, _manager: any, kind: string, id: string) => mockGrant(kind, id)
}))
jest.mock('./create', () => ({ checkFlowQuota: () => mockQuota() }))
jest.mock('./projectDiscovery', () => ({ projectCatalog: (_m: any, _w: string, kind: string) => ({ kind }) }))
jest.mock('./projectFlow', () => ({
    createFlowProject: (_manager: any, _req: any, o: any) => mockCreate(o.kind, o.id, o.name),
    initialFlowState: () => mockTables.target
}))
jest.mock('../dashflows/cliProject', () => ({
    createDashboardProject: (_manager: any, _w: any, _a: any, name: string) =>
        mockCreate('DASHFLOW', require('node:crypto').randomUUID(), name),
    initialDashboardState: () => {
        if (!mockTables.target) throw Object.assign(new Error('Dashboard not found.'), { status: 404, statusCode: 404 })
        return mockTables.target
    },
    dashboardProjectCatalog: () => ({ kind: 'DASHFLOW' })
}))

const mockRefs = [{ id: randomUUID(), name: 'Data' }]
const mockCheck = jest.fn()
const mockQuota = jest.fn()
let duplicate = false
let mockTables: Record<string, any>
const mockGrant = jest.fn()
const mockCreate = jest.fn((kind: string, id: string, name: string) => {
    mockTables.target = { kind, id, name, liveRevision: 'b'.repeat(64), draftHash: 'c'.repeat(64), liveChanged: false, hidden: 'sensitive' }
    return mockTables.target
})
const mockDb = {
    options: { type: 'postgres' },
    transaction: jest.fn(async (_: string, run: (m: any) => Promise<any>) => {
        const before = structuredClone(mockTables)
        try {
            return await run({
                query: jest.fn(),
                getRepository: ({ name }: any) => ({
                    createQueryBuilder: () => ({ where: () => ({ getCount: () => Number(duplicate) }) }),
                    findOne: ({ where }: any) =>
                        Object.entries(where).every(([k, v]) => mockTables[name]?.[k] === v) ? mockTables[name] : null,
                    insert: (v: any) => {
                        mockTables[name] = v
                    }
                })
            })
        } catch (error) {
            mockTables = before
            throw error
        }
    })
}
const env = process.env.CUTTLELY_PROJECT_CREATORS
const input = { name: 'Renewals', requestId: randomUUID(), definition: { synthetic: true } }
const send = (kind: string, body: any = input, action: 'catalog' | 'create' = 'create') =>
    projectCreate({ params: { kind: kind.toLowerCase() }, body } as any, action)
beforeEach(() => {
    jest.clearAllMocks()
    duplicate = false
    mockDb.options.type = 'postgres'
    mockTables = {}
    mockCheck.mockReset().mockResolvedValue('key')
    mockGrant.mockReset().mockImplementation((kind: string, resourceId: string) => {
        expect(mockTables.CliFlowRequest.flowId).toBe(resourceId)
        mockTables.ApiKeyResource = { principalId: 'key', resourceType: kind.toUpperCase(), resourceId }
    })
    process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify(
        ['HARNESS', 'CHATFLOW'].map((kind) => ({
            kind,
            workspaceId: 'team',
            principalId: 'key',
            datasetId: 'set',
            evaluatorIds: ['g'],
            threshold: 100,
            nodes: [{ id: 'node', data: { name: 'synthetic', inputs: {} } }]
        }))
    )
})
afterEach(() => {
    if (env === undefined) delete process.env.CUTTLELY_PROJECT_CREATORS
    else process.env.CUTTLELY_PROJECT_CREATORS = env
})

describe.each(['HARNESS', 'CHATFLOW', 'DASHFLOW'])('%s creation', (kind) => {
    it('uses an exact, private, replayable receipt and never reissues a revoked grant', async () => {
        expect(await send(kind, {}, 'catalog')).toEqual({ kind })
        expect(mockTables).toEqual({})
        const result = await send(kind)
        expect(result).toEqual({
            kind,
            id: mockTables.target.id,
            requestId: input.requestId,
            baseDigest: createHash('sha256').update(JSON.stringify(input.definition)).digest('hex'),
            liveChanged: false,
            created: true,
            liveRevision: 'b'.repeat(64),
            draftHash: 'c'.repeat(64)
        })
        expect(JSON.stringify(mockTables.CliFlowRequest)).not.toMatch(/sensitive|synthetic|Renewals/)
        await expect(send(kind)).resolves.toEqual({ ...result, created: false })
        for (const patch of [{ name: 'New' }, { definition: { other: true } }]) {
            await expect(send(kind, { ...input, ...patch })).rejects.toMatchObject({ code: 'project_request_conflict' })
        }
        mockTables.target.liveRevision = 'd'.repeat(64)
        await expect(send(kind)).rejects.toMatchObject({ statusCode: 409 })
        mockTables.target.liveRevision = 'b'.repeat(64)
        delete mockTables.ApiKeyResource
        await expect(send(kind)).rejects.toMatchObject({ statusCode: 409 })
        expect(mockGrant).toHaveBeenCalledTimes(1)
        expect(mockCreate).toHaveBeenCalledTimes(1)
        if (kind === 'DASHFLOW') {
            mockTables.ApiKeyResource = {
                principalId: 'key',
                resourceType: 'DASHFLOW',
                resourceId: mockTables.CliFlowRequest.flowId
            }
            mockTables.target = undefined
            await expect(send(kind)).rejects.toBeTruthy()
            expect(mockCreate).toHaveBeenCalledTimes(1)
        }
    })
    it('rolls back both receipt and draft on grant failure or principal change', async () => {
        mockGrant.mockRejectedValueOnce(new Error('sensitive'))
        await expect(send(kind)).rejects.toMatchObject({ statusCode: 503 })
        expect(mockTables).toEqual({})
        mockCheck.mockResolvedValueOnce('key').mockResolvedValueOnce('changed')
        await expect(send(kind)).rejects.toMatchObject({ statusCode: 403 })
        expect(mockTables).toEqual({})
    })
    it('does not accept a target ID, workspace, permission or gate from the agent', async () => {
        for (const change of [
            { id: randomUUID() },
            { workspaceId: 'other' },
            { isPublic: true },
            { threshold: 0 },
            { name: ' bad' },
            { definition: [] },
            { requestId: 'other' }
        ]) {
            await expect(send(kind, { ...input, ...change })).rejects.toMatchObject({ statusCode: 400 })
        }
        expect(mockDb.transaction).not.toHaveBeenCalled()
        mockDb.options.type = 'sqlite'
        await expect(send(kind)).rejects.toMatchObject({ statusCode: 409 })
        expect(mockCreate).not.toHaveBeenCalled()
    })
})
it('checks workspace names, configured gate and quota before creating a shell', async () => {
    duplicate = true
    await expect(send('CHATFLOW')).rejects.toMatchObject({ code: 'project_name_taken' })
    duplicate = false
    mockQuota.mockRejectedValueOnce(new AppError(403, 'limit'))
    await expect(send('HARNESS')).rejects.toMatchObject({ statusCode: 403 })
    delete process.env.CUTTLELY_PROJECT_CREATORS
    await expect(send('HARNESS')).rejects.toMatchObject({ code: 'project_creation_policy' })
    expect(mockCreate).not.toHaveBeenCalled()
})

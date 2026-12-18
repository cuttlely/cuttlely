import { randomUUID } from 'node:crypto'
import type { Request } from 'express'
import { projectDiscovery, resolveProjectBindings, projectDependencyHash, projectCredentialHash } from './projectDiscovery'
import { pins, restoreQueries } from './projectPins'

jest.mock('./index', () => ({
    draftNodeRegistry: () => mockRegistry,
    portableSnapshot: async () => ({ flow: mockFlow })
}))
jest.mock('../accessKeys/authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock('../accessKeys/data', () => ({ accessData: async () => ({ transaction: (fn: any) => fn(mockManager) }) }))
jest.mock('../accessKeys/projects', () => ({ recheckProject: (...args: any[]) => mockAuth(...args) }))
jest.mock('../dashflows/cliProject', () => ({ lockDashboardProject: () => ({ target: mockDashboard }) }), { virtual: true })
jest.mock('../dashflows/datasets', () => ({
    withDatasetVersions: (record: any) => record,
    datasetSourceVerifier: (workspace: string) => (pin: any, _inputs: any, cred: string) =>
        pin.testedStamp === 'local-proof' && workspace === workspaceId && cred === dbId
}))
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: async () => mockRecord },
    loadHarness: async () => ({ catalogAsync: () => mockSources })
}))

const id = randomUUID(),
    dbId = randomUUID(),
    modelId = randomUUID(),
    workspaceId = randomUUID()
const mockAuth = jest.fn()
const mockRegistry = {
    chatExample: { name: 'chatExample', category: 'Chat Models', label: 'Example Model', credential: { credentialNames: ['exampleApi'] } },
    postgreSQLMCP: { name: 'postgreSQLMCP', credential: { credentialNames: ['PostgresUrl'] } }
}
const mockDashboard = { id, workspaceId, definition: { harness: 'approved' } }
const mockManager: any = {
    queryRunner: { isTransactionActive: true },
    connection: { options: { type: 'postgres' } },
    getRepository: (entity: any) => ({
        find: ({ where, lock }: any) => {
            expect(lock).toEqual({ mode: 'pessimistic_read' })
            if (entity.name === 'WorkspaceShared') return mockShares.map((sharedItemId) => ({ sharedItemId }))
            return mockRows.filter((row) =>
                where.some((clause: any) =>
                    Object.entries(clause).every(([k, v]: [string, any]) =>
                        typeof v === 'string' ? row[k] === v : v.value.includes(row[k])
                    )
                )
            )
        }
    })
}
const pin = {
    id: 'first',
    name: 'pq_total',
    version: 1,
    sql: 'SELECT 42 AS amount',
    testedBy: 'local-user',
    testedStamp: 'local-proof',
    testedColumns: [{ name: 'amount', type: 'integer' }]
}
const model = { name: 'chatExample', credential: modelId, inputs: { modelName: 'sample-1' } }
const db = { name: 'postgreSQLMCP', credential: dbId, inputs: { analystRelations: 'public.orders', pinnedQueries: JSON.stringify([pin]) } }
const native = {
    nodes: [
        { id: 'model', data: model },
        { id: 'db', data: db }
    ],
    edges: []
}
const portable = () =>
    ({
        nodes: [
            { id: 'model', data: { ...model, credential: { $credential: { name: 'Writing', credentialName: 'exampleApi' } } } },
            {
                id: 'clone',
                data: {
                    ...db,
                    credential: { $credential: { name: 'Analytics', credentialName: 'PostgresUrl' } },
                    inputs: {
                        ...db.inputs,
                        pinnedQueries: [{ ...pin, testedStamp: 'foreign', needsRetest: true, importedVerification: 'untrusted' }]
                    }
                }
            }
        ],
        edges: [],
        importVerification: 'unverified'
    } as any)
const mockFlow: any = {
    id,
    workspaceId,
    name: 'sample',
    type: 'CHATFLOW',
    flowData: JSON.stringify(native),
    apiAccessMode: 'private',
    isPublic: false
}
const options = { manager: mockManager, flow: mockFlow }
const backing = randomUUID()
const mockRecord = {
    workspaceId,
    name: 'approved',
    chatflowId: backing,
    specialists: [{ name: 'sales', modules: [{ ...db, nodeName: 'postgreSQLMCP' }] }]
}
const mockSources = [
    {
        key: 'sales:0:first',
        name: 'pq_total',
        hash: 'a'.repeat(64),
        columns: pin.testedColumns,
        params: [{ name: 'region', type: 'text', default: 'hidden', required: true }],
        purpose: 'hidden'
    }
]
let mockRows: any[], mockShares: string[]
function request(kind = 'chatflow') {
    return {
        params: { kind, id },
        context: {
            admitted: new Set(['charged']),
            key: { workspaceId },
            routeAdmission: {
                operation: 'project:read',
                workspaceId,
                resource: { resourceId: id, resourceType: kind.toUpperCase() },
                harnessIds: { approved: backing }
            }
        }
    } as unknown as Request
}

beforeEach(() => {
    mockAuth.mockReset().mockResolvedValue('author')
    mockRows = [
        { id: modelId, workspaceId, credentialName: 'exampleApi', name: 'Writing', encryptedData: 'cipher' },
        { id: dbId, workspaceId, credentialName: 'PostgresUrl', name: 'Analytics', encryptedData: 'cipher' }
    ]
    mockShares = []
})

test('discovery rechecks the exact target and only returns permitted names, types and Live models', async () => {
    mockRows.push({ ...mockRows[0], id: randomUUID(), name: 'Unrelated' })
    const output = await projectDiscovery(request())
    expect(mockAuth).toHaveBeenCalledWith(expect.anything(), mockManager, 'project:read', mockFlow)
    expect(output).toEqual({
        kind: 'CHATFLOW',
        id,
        models: [{ name: 'chatExample', label: 'Example Model', credentialNames: ['exampleApi'], modelNames: ['sample-1'] }],
        sources: [],
        credentials: [
            { name: 'Writing', credentialName: 'exampleApi' },
            { name: 'Analytics', credentialName: 'PostgresUrl' }
        ]
    })
    const wrong = request()
    wrong.params.id = randomUUID()
    await expect(projectDiscovery(wrong)).rejects.toMatchObject({ code: 'permissions' })
    mockAuth.mockRejectedValueOnce(Error('revoked'))
    await expect(projectDiscovery(request())).rejects.toThrow('revoked')
})

test('only approved dashboard sources from the exact backing Harness are projected, with no records or defaults', async () => {
    const out = await projectDiscovery(request('dashflow'))
    expect(out.sources).toEqual([
        {
            key: 'sales:0:first',
            name: 'pq_total',
            hash: 'a'.repeat(64),
            columns: pin.testedColumns,
            params: [{ name: 'region', type: 'text', required: false }]
        }
    ])
    expect(JSON.stringify(out)).not.toMatch(/hidden|cipher|SELECT|local-user|local-proof/)
    const wrong = request('dashflow')
    ;(wrong as any).context.routeAdmission.harnessIds.approved = randomUUID()
    await expect(projectDiscovery(wrong)).rejects.toMatchObject({ code: 'permissions' })
})

test('named bindings use the assigned workspace, exact component type and destination approval on clones', async () => {
    const candidate = portable()
    const bound = await resolveProjectBindings(request(), candidate, options)
    expect(bound.nodes[0].data).toEqual(model)
    expect(bound.nodes[1].data).toEqual(db)
    expect(bound.importVerification).toBeUndefined()
    expect(candidate.nodes[1].data.inputs.pinnedQueries[0].testedStamp).toBe('foreign')
    await expect(resolveProjectBindings(request(), bound, options)).rejects.toMatchObject({ code: 'invalid_binding' })
    await expect(resolveProjectBindings(request(), bound, { ...options, allowBoundIds: true })).resolves.toEqual(bound)
    const before = await projectDependencyHash(request(), bound, mockManager, mockFlow)
    mockRows[0].encryptedData = 'rotated'
    expect(await projectDependencyHash(request(), bound, mockManager, mockFlow)).not.toBe(before)
})

test('credentials outside the target, workspace, unique name or server-declared slot cannot be reused', async () => {
    mockRows[0].workspaceId = 'other'
    await expect(resolveProjectBindings(request(), portable(), options)).rejects.toMatchObject({ code: 'missing_credential' })
    mockShares.push(modelId)
    await expect(resolveProjectBindings(request(), portable(), options)).resolves.toBeDefined()
    const wrongType = portable()
    wrongType.nodes[1].data.credential.$credential.credentialName = 'postgresUrl'
    await expect(resolveProjectBindings(request(), wrongType, options)).rejects.toMatchObject({ code: 'missing_credential' })
    const swapped = portable()
    swapped.nodes[0].data.credential = swapped.nodes[1].data.credential
    await expect(resolveProjectBindings(request(), swapped, options)).rejects.toMatchObject({ code: 'missing_credential' })
    const unrelated = portable()
    unrelated.nodes[0].data.credential.$credential.name = 'Other'
    mockRows.push({ ...mockRows[0], workspaceId, id: randomUUID(), name: 'Other' })
    await expect(resolveProjectBindings(request(), unrelated, options)).rejects.toMatchObject({ code: 'missing_credential' })
    mockRows.push({ ...mockRows[0], workspaceId, id: randomUUID() })
    await expect(resolveProjectBindings(request(), portable(), options)).rejects.toMatchObject({ code: 'ambiguous_credential' })
})

test('changed SQL, settings, duplicate or unsigned pins cannot retain an approval', async () => {
    for (const edit of [
        (input: any) => (input.analystRelations = 'other'),
        (input: any) => (input.pinnedQueries[0].sql = 'SELECT 1'),
        (input: any) => input.pinnedQueries.push(pin)
    ]) {
        const proposal = portable()
        edit(proposal.nodes[1].data.inputs)
        await expect(resolveProjectBindings(request(), proposal, options)).rejects.toMatchObject({ code: 'source_changed' })
    }
    expect(() => restoreQueries(structuredClone(db), [db], () => false)).toThrow()
    expect(() => pins('[{"id":"source","i\\u0064":"second"}]')).toThrow()
    expect(() => pins('[null]')).toThrow()
})

test('pins reject duplicate object keys and keep nested and escaped string cases', () => {
    expect(() => pins('[{"id":"a","id":"b"}]')).toThrow()
    expect(() => pins('[{"id":"source","i\\u0064":"second"}]')).toThrow()
    expect(() => pins('[{"id":"a","x":{"k":1,"k":2},"name":"pq_a"}]')).toThrow()

    expect(pins('[{"id":"a","name":"pq_a"},{"id":"b","name":"pq_b"}]')).toEqual([
        { id: 'a', name: 'pq_a' },
        { id: 'b', name: 'pq_b' }
    ])
    expect(pins('[{"id":"a","x":{"k":1},"y":{"k":2},"name":"pq_a"}]')).toEqual([{ id: 'a', x: { k: 1 }, y: { k: 2 }, name: 'pq_a' }])
    const withEscapes = JSON.stringify([{ id: 'a', sql: 'say "id": 1 and {"id": 2}', name: 'pq_a' }])
    expect(pins(withEscapes)).toEqual([{ id: 'a', sql: 'say "id": 1 and {"id": 2}', name: 'pq_a' }])
    expect(pins('[{"id":"a","sql":"backslash \\\\","name":"pq_a"}]')).toEqual([{ id: 'a', sql: 'backslash \\', name: 'pq_a' }])
    expect(pins('[{"id":"a" , "name" : "pq_a"}]')).toEqual([{ id: 'a', name: 'pq_a' }])
})

test('pins duplicate-key scan stays linear on large valid input', () => {
    const big = 'x'.repeat(1_000_000)
    const payload = JSON.stringify([{ id: 'a', name: 'pq_a', sql: big }])
    const started = performance.now()
    expect(pins(payload)).toEqual([{ id: 'a', name: 'pq_a', sql: big }])
    expect(performance.now() - started).toBeLessThan(1000)

    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `id_${i}`, name: `pq_${i}` }))
    const arrayPayload = JSON.stringify(many)
    const arrayStarted = performance.now()
    expect(pins(arrayPayload)).toEqual(many)
    expect(performance.now() - arrayStarted).toBeLessThan(1000)
})

test('the background checker retains only its original grant after Express clears request params', async () => {
    const req = request()
    ;(req as any).context.routeAdmission.operation = 'project:check'
    req.params = {}
    await expect(projectDependencyHash(req, native, mockManager, mockFlow)).resolves.toMatch(/^[0-9a-f]{64}$/)
    await expect(projectDependencyHash(req, native, mockManager, { ...mockFlow, id: randomUUID() })).rejects.toMatchObject({
        code: 'permissions'
    })
    ;(req as any).context.routeAdmission.operation = 'project:read'
    await expect(projectDependencyHash(req, native, mockManager, mockFlow)).rejects.toMatchObject({ code: 'permissions' })
})

test('a dashboard dependency tracks only the approved Harness SQL credentials and rejects a changed workspace', async () => {
    const before = await projectCredentialHash(mockManager, workspaceId, mockRecord)
    mockRows[0].encryptedData = 'rotated unused'
    expect(await projectCredentialHash(mockManager, workspaceId, mockRecord)).toBe(before)
    mockRows[1].encryptedData = 'rotated database'
    expect(await projectCredentialHash(mockManager, workspaceId, mockRecord)).not.toBe(before)
    await expect(projectCredentialHash(mockManager, 'other', mockRecord)).rejects.toMatchObject({ code: 'permissions' })
})

test('dashboard dependency checks both primary and lookup source seals', async () => {
    const valid = { source: 'sales:0:first', hash: 'a'.repeat(64) }
    await expect(projectCredentialHash(mockManager, workspaceId, mockRecord, [valid])).resolves.toMatch(/^[0-9a-f]{64}$/)
    for (const bad of [
        { ...valid, hash: 'b'.repeat(64) },
        { ...valid, lookup: { ...valid, source: 'sales:0:missing' } }
    ]) {
        await expect(projectCredentialHash(mockManager, workspaceId, mockRecord, [bad])).rejects.toMatchObject({ code: 'source_changed' })
    }
    const stale = structuredClone(mockRecord)
    stale.specialists[0].modules[0].inputs.pinnedQueries = JSON.stringify([{ ...pin, testedStamp: 'foreign' }])
    await expect(projectCredentialHash(mockManager, workspaceId, stale, [valid])).rejects.toMatchObject({ code: 'source_changed' })
})

test('standalone resolution repeats authorization and never resolves raw IDs or ambiguous metadata', async () => {
    await expect(resolveProjectBindings(request(), portable())).resolves.toHaveProperty('nodes.0.data.credential', modelId)
    expect(mockAuth).toHaveBeenCalledWith(expect.anything(), mockManager, 'project:read', mockFlow)
    const mixed = portable()
    mixed.nodes[0].data.inputs.FLOWISE_CREDENTIAL_ID = modelId
    await expect(resolveProjectBindings(request(), mixed)).rejects.toMatchObject({ code: 'invalid_binding' })
    mockRows[0].name = 'api_key=synthetic'
    await expect(projectDiscovery(request())).rejects.toMatchObject({ code: 'invalid_binding' })
})

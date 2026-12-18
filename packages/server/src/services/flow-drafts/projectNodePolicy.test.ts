import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { realParts } from '../builder/testRealParts'
import { classicCard } from '../builder/classic'
import { validateProjectCanvas } from './projectAuthority'
import { projectCatalog, projectDependencyHash, resolveProjectBindings, projectDiscovery } from './projectDiscovery'

jest.mock('./index', () => ({
    draftNodeRegistry: () => mockRegistry,
    portableSnapshot: async () => ({ flow: mockShell })
}))
jest.mock('../accessKeys/authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock('../accessKeys/data', () => ({ accessData: async () => ({ transaction: (fn: any) => fn(mockManager) }) }))
jest.mock('../accessKeys/projects', () => ({ recheckProject: jest.fn() }))
jest.mock('./projectPolicy', () => ({ initialProjectPolicy: () => mockPolicy() }))
jest.mock('./projectHarness', () => ({ checkHarnessRoster: jest.fn() }))
jest.mock('../../utils/credentialSource', () => ({ workspaceCredentialBindings: () => ({ granted: mockRows, visible: mockRows }) }))
jest.mock('../dashflows/datasets', () => ({
    datasetSourceVerifier: () => (pin: any, _inputs: any, credential: string) => pin.testedStamp === 'local-proof' && credential === db
}))

const file = (kind: string) =>
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/' + kind + '.json'), 'utf8'))
const mockPolicy = jest.fn()
const id = randomUUID(),
    workspaceId = randomUUID(),
    db = randomUUID()
const mockShell: any = {
    id,
    workspaceId,
    type: 'HARNESS',
    flowData: '{"nodes":[],"edges":[]}',
    cliUnpublished: true,
    apiAccessMode: 'private',
    isPublic: false,
    deployed: false
}
const mockManager: any = { queryRunner: { isTransactionActive: true } }
const mockRegistry = realParts([
    ...new Set<string>([...file('chatflow').nodes, ...file('harness').nodes].map((n) => n.data.name)),
    'postgreSQLMCP',
    'harness'
])
const mockRows = [{ id: db, workspaceId, name: 'Analytics', credentialName: mockRegistry.postgreSQLMCP.credential!.credentialNames[0] }]
function request(kind = 'harness', create = true): any {
    return {
        params: { kind, ...(create ? {} : { id }) },
        context: {
            key: { workspaceId },
            admitted: new Set(['charged']),
            routeAdmission: {
                operation: create ? 'project:create:' + kind : 'project:read',
                workspaceId,
                resource: create ? undefined : { resourceType: kind.toUpperCase(), resourceId: id }
            }
        }
    }
}
const approved = () => file('harness').nodes.filter((n: any) => ['chatOllama', 'calculator'].includes(n.data.name))
const run = async (input: any, nodes: any[], flow = mockShell) => {
    const bound = await resolveProjectBindings(request(flow.type.toLowerCase()), input, {
        manager: mockManager,
        flow,
        approvedNodes: nodes
    })
    await validateProjectCanvas(flow, JSON.stringify(bound), nodes)
    return bound
}

test('new Harness can compose roles, write instructions and wire approved models and tools without any existing Live canvas', async () => {
    const value = file('harness')
    value.nodes[2].data.inputs.specialistName = 'finance'
    value.nodes[2].data.inputs.instructions = 'Explain the calculations.'
    await expect(run(value, approved())).resolves.toEqual(value)
    for (const change of [
        (v: any) => (v.nodes[0].data.inputs.baseUrl = 'https://changed.invalid'),
        (v: any) => (v.nodes[0].data.inputs.modelName = 'other'),
        (v: any) => (v.nodes[0].data.inputs.temperature = 1),
        (v: any) => (v.nodes[2].data.inputs.enableShell = true),
        (v: any) => (v.nodes[2].data.inputs.instructions = '{{$vars.private}}'),
        (v: any) => (v.nodes[2].data.enableShell = true)
    ]) {
        const copy = structuredClone(value)
        change(copy)
        await expect(run(copy, approved())).rejects.toThrow()
    }
    await expect(run(value, approved().slice(0, 1))).rejects.toThrow()
    await expect(run(value, approved().slice(1))).rejects.toThrow()
    await expect(run(value, approved(), { ...mockShell, cliUnpublished: false })).rejects.toThrow()
    await expect(run(value, approved(), { ...mockShell, apiAccessMode: 'public' })).rejects.toThrow()
    await expect(run(value, approved(), { ...mockShell, deployed: true })).rejects.toThrow()
})

test('editable instructions reject base64 data URIs with a linear-time check', async () => {
    const value = file('harness')
    value.nodes[2].data.inputs.specialistName = 'finance'
    value.nodes[2].data.inputs.instructions = 'Explain the calculations.'
    await expect(run(value, approved())).resolves.toEqual(value)

    for (const instructions of ['data:image/png;base64,iVBORw0KGgo=', 'data:text/plain;p=a:b;base64,AAAA', 'DATA:IMAGE/PNG;BASE64,AAAA']) {
        const copy = structuredClone(value)
        copy.nodes[2].data.inputs.instructions = instructions
        await expect(run(copy, approved())).rejects.toThrow()
    }

    const separated = 'data:text/plain,hello;base64,'
    const allowed = structuredClone(value)
    allowed.nodes[2].data.inputs.instructions = separated
    await expect(run(allowed, approved())).resolves.toEqual(allowed)

    // A pure 'data:' repeat has no comma and no ';base64,', so it is allowed. The same input
    // with ';base64,' appended is rejected. Both checks must finish quickly on a 200 KB input.
    const longOk = 'data:'.repeat(40000)
    const timedOk = structuredClone(value)
    timedOk.nodes[2].data.inputs.instructions = longOk
    const t0 = performance.now()
    await expect(run(timedOk, approved())).resolves.toEqual(timedOk)
    expect(performance.now() - t0).toBeLessThan(1000)

    const longDeny = longOk + ';base64,'
    const timedDeny = structuredClone(value)
    timedDeny.nodes[2].data.inputs.instructions = longDeny
    const t1 = performance.now()
    await expect(run(timedDeny, approved())).rejects.toThrow()
    expect(performance.now() - t1).toBeLessThan(1000)
})

test('profile examples omit operator inputs and bind only the approved settings on creation and subsequent checks', async () => {
    const nodes = file('chatflow').nodes
    const privateHost = 'https://internal-model.invalid'
    nodes[0].data.inputs.baseUrl = privateHost
    nodes[2].data.inputs.systemMessagePrompt = 'Restricted operator notes'
    const catalog = await projectCatalog(mockManager, workspaceId, 'CHATFLOW', nodes)
    expect(JSON.stringify(catalog)).not.toMatch(/internal-model|Restricted operator notes/)
    const graph = file('chatflow')
    graph.nodes[0] = catalog.nodes[0].example
    graph.nodes[2] = catalog.nodes[2].example
    graph.nodes[2].data.inputs.systemMessagePrompt = 'Writer instructions'
    const shell = { ...mockShell, type: 'CHATFLOW' }
    const bound = await run(graph, nodes, shell)
    expect(bound.nodes[2].data.inputs.systemMessagePrompt).toBe('Writer instructions')
    expect(bound.nodes[0].data.inputs.baseUrl).toBe(privateHost)
    expect(bound.nodes[0].data.approvedProfile).toBe(nodes[0].id)
    await expect(projectDependencyHash(request('chatflow', false), bound, mockManager, shell, nodes)).resolves.toMatch(/^[a-f0-9]{64}$/)
    graph.nodes[0].data.inputs.baseUrl = 'https://changed.invalid'
    await expect(run(graph, nodes, shell)).rejects.toThrow()
    graph.nodes[0].data.approvedProfile = 'unknown'
    await expect(run(graph, nodes, shell)).rejects.toThrow()
})

test('the same file remains editable after publication using its unique Live profile, with no fallback to an operator grant', async () => {
    const node = file('chatflow').nodes[0]
    node.data.inputs.baseUrl = 'https://private.invalid'
    const catalog = await projectCatalog(mockManager, workspaceId, 'CHATFLOW', [node])
    const graph = file('chatflow')
    graph.nodes[0] = catalog.nodes[0].example
    const shell = { ...mockShell, type: 'CHATFLOW' }
    const bound = await run(graph, [node], shell)
    const live = { ...shell, cliUnpublished: false, flowData: JSON.stringify(bound) }
    const next = () => resolveProjectBindings(request('chatflow', false), graph, { manager: mockManager, flow: live })
    expect(await next()).toEqual(bound)
    graph.nodes[2].data.inputs.systemMessagePrompt = 'New instructions'
    const edited = await next()
    expect(edited.nodes[0].data.inputs.baseUrl).toBe(node.data.inputs.baseUrl)
    await validateProjectCanvas(live, JSON.stringify(edited))
    await expect(projectDependencyHash(request('chatflow', false), edited, mockManager, live)).resolves.toMatch(/^[a-f0-9]{64}$/)
    const changed = structuredClone(bound)
    changed.nodes[0].data.inputs.baseUrl = 'https://different.invalid'
    await expect(projectDependencyHash(request('chatflow', false), changed, mockManager, shell, [node])).rejects.toThrow()
    changed.nodes[0].data.id = 'other'
    live.flowData = JSON.stringify({ ...bound, nodes: [...bound.nodes, changed.nodes[0]] })
    await expect(next()).rejects.toThrow()
    live.flowData = JSON.stringify(file('chatflow'))
    await expect(next()).rejects.toThrow()
})

test('catalog binding checks credentials and stored SQL stamps without returning raw approvals, SQL, private inputs or credential IDs', async () => {
    const profile = 'billing'
    const data = classicCard(mockRegistry.postgreSQLMCP, profile)
    data.credential = db
    data.inputs.analystRelations = 'private.billing'
    const pin = {
        id: 'first',
        name: 'pq_total',
        version: 1,
        sql: 'SELECT 42 AS amount',
        testedBy: 'local-user',
        testedStamp: 'local-proof',
        testedColumns: [{ name: 'amount', type: 'integer' }]
    }
    data.inputs.pinnedQueries = JSON.stringify([pin])
    const nodes = [{ id: profile, type: 'customNode', position: { x: 10, y: 10 }, data }]
    const catalog = await projectCatalog(mockManager, workspaceId, 'HARNESS', nodes)
    expect(JSON.stringify(catalog)).not.toContain(db)
    expect(JSON.stringify(catalog)).not.toMatch(/private.billing|local-user|local-proof|SELECT 42/)
    const example = catalog.nodes[0].example
    expect(example.data.inputs.FLOWISE_CREDENTIAL_ID).toEqual({
        $credential: { name: 'Analytics', credentialName: mockRows[0].credentialName }
    })
    const resolve = () =>
        resolveProjectBindings(request(), { nodes: [example], edges: [] }, { manager: mockManager, flow: mockShell, approvedNodes: nodes })
    const bound = await resolve()
    expect(bound.nodes[0].data.credential).toBe(db)
    expect(bound.nodes[0].data.inputs.pinnedQueries).toBe(data.inputs.pinnedQueries)
    example.data.inputs.FLOWISE_CREDENTIAL_ID.$credential.name = 'Other'
    await expect(resolve()).rejects.toThrow()
    example.data.inputs.FLOWISE_CREDENTIAL_ID.$credential.name = 'Analytics'
    data.inputs.pinnedQueries = JSON.stringify([{ ...pin, testedStamp: 'expired' }])
    await expect(resolve()).rejects.toThrow()
    await expect(projectCatalog(mockManager, workspaceId, 'HARNESS', nodes)).rejects.toThrow()
})

test('unpublished discovery uses only the locked active policy and creation cannot reuse another route or workspace', async () => {
    const nodes = approved()
    mockPolicy.mockResolvedValueOnce({ nodes, kind: 'HARNESS' })
    expect(await projectDiscovery(request('harness', false))).toMatchObject({
        id,
        kind: 'HARNESS',
        nodes: [{ name: 'chatOllama' }, { name: 'calculator' }]
    })
    mockPolicy.mockRejectedValueOnce(Error('revoked'))
    await expect(projectDiscovery(request('harness', false))).rejects.toThrow('revoked')
    for (const route of [{ workspaceId: 'other' }, { operation: 'project:read' }, { resource: { resourceId: id } }]) {
        const req = request()
        Object.assign(req.context.routeAdmission, route)
        await expect(
            resolveProjectBindings(req, file('harness'), { manager: mockManager, flow: mockShell, approvedNodes: nodes })
        ).rejects.toThrow()
    }
})

test('a standalone Chatflow can use a named Harness only when policy and the locked HARNESS_REF grant both authorize it', async () => {
    const profile = 'summary'
    const data = classicCard(mockRegistry.harness, profile)
    data.inputs.harnessName = 'FinanceTeam'
    const nodes = [{ id: profile, type: 'customNode', position: { x: 20, y: 10 }, data }]
    const catalog = await projectCatalog(mockManager, workspaceId, 'CHATFLOW', nodes)
    expect(JSON.stringify(catalog)).not.toContain('FinanceTeam')
    const graph = { nodes: [catalog.nodes[0].example], edges: [] }
    const flow = { ...mockShell, type: 'CHATFLOW' }
    const req = request('chatflow')
    const resolve = () => resolveProjectBindings(req, graph, { manager: mockManager, flow, approvedNodes: nodes })
    await expect(resolve()).rejects.toThrow()
    req.context.routeAdmission.harnessIds = { FinanceTeam: randomUUID() }
    const bound = await resolve()
    expect(bound.nodes[0].data.inputs.harnessName).toBe('FinanceTeam')
    await validateProjectCanvas(flow, JSON.stringify(bound), nodes)
    graph.nodes[0].data.inputs.harnessName = 'Other'
    await expect(resolve()).rejects.toThrow()
    bound.nodes[0].data.inputs.harnessName = 'Other'
    await expect(validateProjectCanvas(flow, JSON.stringify(bound), nodes)).rejects.toThrow()
    data.inputs.harnessName = ''
    await expect(projectCatalog(mockManager, workspaceId, 'CHATFLOW', nodes)).rejects.toThrow()
})

test('an approved specialist may be renamed but cannot add grants, hidden bindings or dynamic model hosts', async () => {
    const source = file('harness')
    source.nodes[2].data.inputs.enableBrowser = true
    const nodes = [...approved(), source.nodes[2]]
    const policy = await projectCatalog(mockManager, workspaceId, 'HARNESS', nodes)
    const graph = file('harness')
    const role = policy.nodes[2].example
    role.data.inputs.specialistName = 'analyst'
    role.data.inputs.attached = graph.nodes[2].data.inputs.attached
    graph.nodes[2] = role
    const bound = await run(graph, nodes)
    expect(bound.nodes[2].data.inputs).toMatchObject({ specialistName: 'analyst', enableBrowser: true, enableShell: false })
    role.data.inputs.enableShell = true
    await expect(run(graph, nodes)).rejects.toThrow()
    nodes[2].data.inputs.modules = '[{"nodeName":"customTool","credential":"other"}]'
    await expect(projectCatalog(mockManager, workspaceId, 'HARNESS', nodes)).rejects.toThrow()
    const dynamic = approved()
    dynamic[0].data.inputs.baseUrl = '{{$vars.redirect}}'
    await expect(projectCatalog(mockManager, workspaceId, 'HARNESS', dynamic)).rejects.toThrow()
})

import { createHash } from 'node:crypto'
import type { Request } from 'express'
import { CLI_SESSION_SERVICE } from '../accessKeys/credentials'
import { projectContract } from './projectContract'

const mockUpdate = jest.fn()
const mockManager = {
    getRepository: () => ({ update: mockUpdate }),
    queryRunner: { isTransactionActive: true },
    connection: { options: { type: 'postgres' } }
}
const mockRead = jest.fn()
const mockSave = jest.fn()
const mockValidate = jest.fn()
const mockAuth = jest.fn()
const mockSnapshot = jest.fn()
const mockTarget = jest.fn()
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
jest.mock('../accessKeys/authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock('../accessKeys/projects', () => ({ recheckProject: (...args: any[]) => mockAuth(...args) }))
jest.mock('../query-lab/contracts', () => ({
    readProjectContract: (...args: any[]) => mockRead(...args),
    validateProjectContractDraft: (...args: any[]) => mockValidate(...args),
    saveProjectContractDraft: (...args: any[]) => mockSave(...args)
}))
const mockNarrow = jest.fn()
jest.mock('../query-lab/sync', () => ({ narrowManagedDraft: (...args: any[]) => mockNarrow(...args) }))
jest.mock('./index', () => ({
    withChatflowLock: (id: string, run: any, isolated: boolean) => {
        expect(isolated).toBe(true)
        expect(id).toBe('target')
        return run(mockManager)
    },
    draftWrite: (data: unknown) => data,
    portableSnapshot: (...args: any[]) => mockSnapshot(...args),
    canvasHash: (raw: string) => hash(raw)
}))
jest.mock('./projectFlow', () => ({
    projectRevisions: (_: unknown, state: any) =>
        state?.draftGeneration === 8
            ? { live: '3'.repeat(64), draft: hash(state.draftFlowData) }
            : { live: '1'.repeat(64), draft: '2'.repeat(64) },
    assertProjectTarget: (...args: any[]) => mockTarget(...args)
}))

const workspace = 'team-1'
const flow = { id: 'target', workspaceId: workspace, type: 'HARNESS', flowData: '{"nodes":[]}', cliUnpublished: false }
const state = {
    draftFlowData: JSON.stringify({
        nodes: [
            {
                id: 'seller',
                data: {
                    name: 'harnessSpecialist',
                    queryLab: {
                        version: 1,
                        bindings: [
                            {
                                postgresNodeId: 'pg',
                                mode: 'inherit',
                                relations: [{ name: 'sales.orders', catalogId: 'never-export' }],
                                provenance: ['never-export']
                            }
                        ]
                    }
                }
            },
            { id: 'pg', data: { name: 'postgreSQLMCP', credential: 'never-export', inputs: { pinnedQueries: 'never-export' } } }
        ]
    })
}
const draft = { schemaVersion: 1, ownerId: 'owner', terms: [], metrics: [], joins: [] }
const canvas = { flow, draftFlowData: state.draftFlowData, draftHash: '2'.repeat(64) }
const snapshot = { draft, draftRevision: 4, stateRevision: 2 }
const request = (body: unknown = {}, accessPolicy = {}) =>
    ({ params: { id: 'target', kind: 'harness' }, context: { key: { workspaceId: workspace, accessPolicy } }, body } as unknown as Request)
const edited = async () => ({
    ...(await projectContract(request(), 'contract-export')),
    contract: { ...draft, ownerId: 'second' }
})
const apply = (definition: any, expectDigest = hash(JSON.stringify(definition))) =>
    projectContract(request({ definition, expectDigest }), 'contract-apply')

beforeEach(() => {
    jest.resetAllMocks()
    mockAuth.mockResolvedValue('principal')
    mockRead.mockResolvedValue(snapshot)
    mockSnapshot.mockResolvedValue({ flow, state })
    mockSave.mockResolvedValue({ draftRevision: 5 })
})
it('uses the saved canvas draft for a sanitized scope snapshot and never leaks the graph or operational metadata', async () => {
    const file = await projectContract(request(), 'contract-export')
    expect(mockSnapshot).toHaveBeenCalledWith(workspace, 'target', mockManager)
    expect(mockTarget).toHaveBeenCalledWith(flow, state, 'HARNESS')
    expect(mockAuth).toHaveBeenCalledWith(expect.anything(), mockManager, 'project:contract:read', flow, state.draftFlowData)
    expect(mockRead).toHaveBeenCalledWith(mockManager, canvas, workspace)
    expect(file).toMatchObject({
        version: 1,
        kind: 'HARNESS',
        id: 'target',
        draftRevision: 4,
        stateRevision: 2,
        contract: draft,
        specialistScopes: [{ specialistId: 'seller', connectionAlias: 'pg', mode: 'inherit', relations: ['sales.orders'] }]
    })
    expect(JSON.stringify(file)).not.toContain('never-export')
    expect(mockSave).not.toHaveBeenCalled()
})
it('compares without writing, then saves the reviewed draft under the same transaction and current principal', async () => {
    const definition = await edited()
    const digest = hash(JSON.stringify(definition))
    const diff = await projectContract(request({ definition }), 'contract-diff')
    expect(diff).toMatchObject({ changed: ['ownerId'], readOnly: true, baseDigest: digest })
    expect(diff).not.toHaveProperty('contract')
    expect(mockValidate).toHaveBeenCalledWith(mockManager, canvas, workspace, definition.contract)
    expect(mockSave).not.toHaveBeenCalled()
    expect(await apply(definition, digest)).toMatchObject({ draftRevision: 5, liveChanged: false, baseDigest: digest })
    expect(mockAuth).toHaveBeenLastCalledWith(expect.anything(), mockManager, 'project:contract:write', flow, state.draftFlowData)
    expect(mockSave).toHaveBeenCalledWith(mockManager, canvas, workspace, definition.contract, 4, 2, 'principal')
})
it('refuses retargeting, stale revisions, changed mappings, approval fields and unreviewed or unchanged saves', async () => {
    const file = await edited()
    for (const patch of [
        { id: 'other' },
        { kind: 'CHATFLOW' },
        { version: 2 },
        { liveRevision: 'old' },
        { draftHash: null },
        { draftRevision: 3 },
        { stateRevision: 1 },
        { specialistScopes: [] },
        { approve: true },
        { contract: draft }
    ])
        await expect(apply({ ...file, ...patch })).rejects.toMatchObject({ statusCode: 409 })
    await expect(apply(file, 'other')).rejects.toMatchObject({ statusCode: 409 })
    await expect(apply({ ...file, contract: { ...draft, approved: true } })).rejects.toMatchObject({ statusCode: 422 })
    await expect(projectContract(request({ definition: file, publish: true }), 'contract-diff')).rejects.toMatchObject({ statusCode: 422 })
    expect(mockSave).not.toHaveBeenCalled()
})
it('refuses ambient sessions, revoked permissions and unavailable private targets before reading contracts', async () => {
    for (const policy of [{ legacy: true }, { service: CLI_SESSION_SERVICE }])
        await expect(projectContract(request({}, policy), 'contract-export')).rejects.toMatchObject({ statusCode: 403 })
    mockAuth.mockRejectedValueOnce(new Error('revoked'))
    await expect(projectContract(request(), 'contract-export')).rejects.toThrow('revoked')
    mockTarget.mockImplementationOnce(() => {
        throw new Error('public')
    })
    await expect(projectContract(request(), 'contract-export')).rejects.toThrow('public')
    expect(mockRead).not.toHaveBeenCalled()
    expect(mockSave).not.toHaveBeenCalled()
})

it('refuses to export or save credentials embedded in contract example text', async () => {
    const file = await edited()
    const contract = {
        ...draft,
        terms: [{ id: 'term', label: 'Sample', definition: 'password=synthetic-example', specialistIds: ['seller'] }]
    }
    mockRead.mockResolvedValueOnce({ ...snapshot, draft: contract })
    await expect(projectContract(request(), 'contract-export')).rejects.toMatchObject({ statusCode: 422 })
    await expect(apply({ ...file, contract })).rejects.toMatchObject({ statusCode: 422 })
    expect(mockSave).not.toHaveBeenCalled()
})

it('refuses to issue a diff receipt if the real contract validator rejects the candidate', async () => {
    const definition = await edited()
    mockValidate.mockRejectedValueOnce(new Error('unresolved specialist'))
    await expect(projectContract(request({ definition }), 'contract-diff')).rejects.toThrow('unresolved specialist')
    expect(mockSave).not.toHaveBeenCalled()
})

it('saves reviewed scope removals and a draft atomically only under the additional grant and current draft generation', async () => {
    const graph = JSON.parse(state.draftFlowData)
    graph.nodes[0].data.queryLab.bindings[0].relations.push({ name: 'sales.events' })
    const original = JSON.stringify(graph)
    mockSnapshot.mockResolvedValue({ flow, state: { ...state, id: 'state', draftGeneration: 7, draftFlowData: original } })
    const file = (await projectContract(request(), 'contract-export')) as any
    file.specialistScopes[0].relations.pop()
    mockNarrow.mockResolvedValue(state.draftFlowData)
    const diff = await projectContract(request({ definition: file }), 'contract-diff')
    expect(diff).toMatchObject({ changed: ['specialistScopes'], readOnly: true })
    expect(mockUpdate).not.toHaveBeenCalled()
    const metric = {
        id: 'events',
        label: 'Events',
        definition: 'Event count',
        specialistIds: ['seller'],
        connectionAlias: 'pg',
        dialect: 'postgres',
        relations: [{ catalog: null, schema: 'sales', name: 'events' }],
        expression: 'COUNT(id)',
        filters: [],
        grain: { entityKeys: ['id'], dimensions: [], timeZone: 'UTC' },
        unit: 'events',
        nullPolicy: 'no nulls',
        allowedJoinIds: []
    }
    await expect(apply({ ...file, contract: { ...draft, metrics: [metric] } })).rejects.toThrow('Update metrics and joins')
    expect(mockUpdate).not.toHaveBeenCalled()
    mockUpdate.mockResolvedValueOnce({ affected: 0 })
    await expect(apply(file)).rejects.toMatchObject({ statusCode: 409 })
    expect(mockSave).not.toHaveBeenCalled()
    mockUpdate.mockResolvedValueOnce({ affected: 1 })
    mockSnapshot
        .mockResolvedValueOnce({ flow, state: { ...state, id: 'state', draftGeneration: 7, draftFlowData: original } })
        .mockResolvedValueOnce({
            flow,
            state: { ...state, id: 'state', draftGeneration: 8, cliDraftPrincipalId: null, publishGateResult: null }
        })
    await expect(apply(file)).resolves.toMatchObject({
        liveRevision: '3'.repeat(64),
        draftHash: hash(state.draftFlowData),
        liveChanged: false
    })
    expect(mockAuth).toHaveBeenLastCalledWith(expect.anything(), mockManager, 'project:contract:write', flow, original, true)
    expect(mockUpdate).toHaveBeenLastCalledWith(
        expect.objectContaining({ workspaceId: workspace, draftGeneration: 7, publishInstantly: false }),
        expect.objectContaining({ draftFlowData: state.draftFlowData, publishGateResult: null, cliDraftPrincipalId: null })
    )
    expect(mockSave).toHaveBeenCalledTimes(1)
})

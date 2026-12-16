import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Request } from 'express'
import { realParts } from '../builder/testRealParts'
import { canvasHash, draftBase } from './index'
import { createFlowProject, flowProject, initialFlowState, projectRevisions } from './projectFlow'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => mockApp }))
jest.mock('../harnesses', () => ({
    loadHarness: (file: string) => mockHarness[file],
    withProfileLock: (run: () => Promise<void>) => run(),
    assertNameAvailable: jest.fn(),
    assertHarnessAvailable: jest.fn(),
    acquireNameLock: async () => mockRelease
}))
const mockHarness: Record<string, any> = {}
const mockRelease = jest.fn()
jest.mock('../schedule', () => ({ resolveScheduleCron: jest.fn() }))
jest.mock('../accessKeys/authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock(
    '../accessKeys/projects',
    () => ({
        recheckProject: (...args: any[]) => mockAuth(...args),
        recheckProjectContributor: (...args: any[]) => mockContributor(...args)
    }),
    { virtual: true }
)
jest.mock('./projectDiscovery', () => ({ resolveProjectBindings: (_r: any, canvas: any) => canvas }), { virtual: true })
jest.mock('./projectChecks', () => ({ verifyProjectCheck: (...args: any[]) => mockVerify(...args) }), { virtual: true })
jest.mock('@cuttlely/versioning', () => ({
    ...jest.requireActual('@cuttlely/versioning'),
    isVersioningEnabled: () => true,
    stageProjectPublication: (...args: any[]) => mockStage(...args)
}))

jest.mock('./projectPolicy', () => ({ initialProjectPolicy: (...args: any[]) => mockPolicy(...args) }), { virtual: true })
jest.mock('./checkInputs', () => ({ loadProjectInputs: (...args: any[]) => mockInputs(...args) }))
const mockPolicy = jest.fn()
const mockInputs = jest.fn()
const mockAuth = jest.fn()
const mockContributor = jest.fn()
const mockVerify = jest.fn()
const mockStage = jest.fn()
const refresh = jest.fn()
const id = randomUUID()
const checkId = randomUUID()
const workspaceId = 'synthetic-team'
const file = (kind: string) =>
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/' + kind + '.json'), 'utf8'))
const live = file('chatflow')
const proposal = file('chatflow')
proposal.nodes[2].data.inputs.systemMessagePrompt = 'Ask for a deadline.'
const registry = realParts([...new Set<string>([...live.nodes, ...file('harness').nodes].map((n: any) => n.data.name))])
let flow: any
let state: any
let failCommit = false
const request = (body: any = {}, kind = 'chatflow') =>
    ({ params: { id, kind }, body, context: { key: { workspaceId } } } as unknown as Request)
const revisions = () => {
    const { live, draft } = projectRevisions(flow, state)
    return { expectLive: live, expectDraft: draft }
}
function repo(entity: { name: string }) {
    const live = entity.name === 'ChatFlow'
    return {
        createQueryBuilder: () => ({
            setLock() {
                return this
            },
            where() {
                return this
            },
            addSelect() {
                return this
            },
            async getOne() {
                return structuredClone(live ? flow : state)
            }
        }),
        async update(where: any, patch: any) {
            const row = live ? flow : state
            if (Object.entries(where).some(([key, value]) => row[key] !== value)) return { affected: 0 }
            const column = live ? 'liveGeneration' : 'draftGeneration'
            Object.assign(row, patch, { [column]: row[column] + 1 })
            return { affected: 1 }
        },
        async insert(row: any) {
            if (live) flow = { liveGeneration: 1, ...row }
            else state = { id: randomUUID(), draftGeneration: 1, ...row }
        }
    }
}
const mockApp = {
    nodesPool: { componentNodes: registry },
    AppDataSource: {
        options: { type: 'postgres' },
        createQueryRunner() {
            const before = structuredClone({ flow, state })
            return {
                connect: async () => {},
                startTransaction: async () => {},
                release: async () => {},
                isTransactionActive: true,
                commitTransaction: async () => {
                    if (failCommit) throw Error('synthetic commit failure')
                },
                rollbackTransaction: async () => {
                    flow = before.flow
                    state = before.state
                },
                manager: { connection: { options: { type: 'postgres' } }, queryRunner: { isTransactionActive: true }, getRepository: repo }
            }
        }
    }
}

beforeEach(() => {
    jest.clearAllMocks()
    failCommit = false
    flow = {
        id,
        name: 'sample',
        type: 'CHATFLOW',
        apiAccessMode: 'private',
        isPublic: false,
        cliUnpublished: false,
        workspaceId,
        liveGeneration: 1,
        liveIncarnation: randomUUID(),
        flowData: JSON.stringify(live)
    }
    state = { id: randomUUID(), workspaceId, chatflowId: id, publishGate: true, publishInstantly: false, draftGeneration: 1 }
    mockPolicy.mockImplementation((_manager, current) => ({
        principalId: 'author',
        nodes: file(current.type.toLowerCase()).nodes,
        policyHash: 'approved'
    }))
    mockAuth.mockImplementation((_req, _manager, operation) => (operation === 'project:publish' ? 'release' : 'author'))
    mockVerify.mockResolvedValue('checker')
    mockStage.mockResolvedValue({ sha: 'a'.repeat(40), refreshAfterCommit: refresh })
})

test('state and plan reveal no content, draft CAS protects Live, stale writers and identical ABA changes', async () => {
    const start = revisions()
    const before = structuredClone({ flow, state })
    const status = await flowProject(request(), 'state')
    const plan = await flowProject(request({ definition: proposal }), 'plan')
    expect(plan).toMatchObject({ ...status, changed: true })
    expect(JSON.stringify(plan)).not.toContain('deadline')
    expect({ flow, state }).toEqual(before)
    const save = request({ ...start, definition: proposal })
    const result = await flowProject(save, 'draft')
    expect(result).toMatchObject({
        kind: 'CHATFLOW',
        id,
        liveChanged: false,
        draftHash: canvasHash(state.draftFlowData),
        baseDigest: canvasHash(JSON.stringify(proposal))
    })
    expect(flow).toEqual(before.flow)
    expect(state).toMatchObject({
        draftGeneration: 2,
        cliDraftPrincipalId: 'author',
        publishGateResult: null,
        draftBaseHash: draftBase(flow)
    })
    await expect(flowProject(save, 'draft')).rejects.toMatchObject({ statusCode: 409 })
    const seen = revisions()
    state.draftGeneration++
    await expect(flowProject(request({ ...seen, definition: proposal }), 'draft')).rejects.toMatchObject({ statusCode: 409 })
})

test('publish verifies gate and independent contributors again after staging, then clears the exact draft', async () => {
    await flowProject(request({ ...revisions(), definition: proposal }), 'draft')
    const candidate = state.draftFlowData
    const release = request({ ...revisions(), checkId })
    const result = await flowProject(release, 'publish')
    expect(mockVerify).toHaveBeenCalledTimes(2)
    expect(mockContributor).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'checker', 'project:check', 'release')
    expect(mockContributor).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'author', 'project:write', 'release')
    expect(flow.flowData).toBe(candidate)
    expect(state.draftFlowData).toBeNull()
    expect(result).toMatchObject({ liveChanged: true, draftHash: null, version: 'a'.repeat(40) })
    expect(refresh).toHaveBeenCalled()
    await expect(flowProject(release, 'publish')).rejects.toMatchObject({ statusCode: 409 })
})

test('reject stale check, extra overrides, public, wrong-kind, stale-base and instant-publish targets', async () => {
    await flowProject(request({ ...revisions(), definition: proposal }), 'draft')
    const before = structuredClone({ flow, state })
    mockVerify.mockResolvedValueOnce('checker').mockRejectedValueOnce(new Error('changed'))
    await expect(flowProject(request({ ...revisions(), checkId }), 'publish')).rejects.toThrow()
    expect({ flow, state }).toEqual(before)
    expect(refresh).not.toHaveBeenCalled()
    await expect(flowProject(request({ ...revisions(), definition: proposal, force: true }), 'draft')).rejects.toMatchObject({
        statusCode: 400
    })
    for (const change of [{ isPublic: true }, { apiAccessMode: 'public' }, { type: 'HARNESS' }, { cliUnpublished: true }]) {
        flow = { ...before.flow, ...change }
        await expect(flowProject(request(), 'state')).rejects.toThrow()
    }
    flow = before.flow
    for (const change of [{ workspaceId: 'other' }, { publishInstantly: true }, { importVerify: 'pending' }, { draftBaseHash: 'stale' }]) {
        state = { ...before.state, ...change }
        await expect(flowProject(request(), 'state')).rejects.toThrow()
    }
})

test('forged components, model routes, hidden capabilities, and broken handles cannot reach storage', async () => {
    for (const change of [
        (v: any) => (v.nodes[0].data.inputs.baseUrl = 'https://other.invalid'),
        (v: any) => (v.nodes[0].data.inputs.modelName = 'unapproved'),
        (v: any) => (v.nodes[1].data.name = 'unknownPlugin'),
        (v: any) => (v.nodes[2].data.inputs.messageHistoryCode = 'unapproved'),
        (v: any) => (v.edges[0].sourceHandle = 'wrong'),
        (v: any) => (v.nodes[0].data.category = 'Tools'),
        (v: any) => (v.nodes[0].data.nodePack = 'forged'),
        (v: any) => (v.nodes[0].data.credentialData = { opaque: 'sample' }),
        (v: any) => (v.nodes[3].data.inputAnchors[0].type = 'Tool'),
        (v: any) => (v.nodes[3].data.inputParams = []),
        (v: any) => (v.nodes[2].data.inputs.systemMessagePrompt = 'Bearer synthetic-placeholder'),
        (v: any) => (v.nodes[3].data.outputs = { injected: 'other' }),
        (v: any) => (v.nodes[2].data.inputs.systemMessagePrompt = '{{$vars.hidden}}'),
        (v: any) => (v.nodes[2].data.inputs.systemMessagePrompt = '{{chatOllama_0.data.instance}}')
    ]) {
        const definition = structuredClone(proposal)
        change(definition)
        await expect(flowProject(request({ definition, ...revisions() }), 'draft')).rejects.toThrow()
        expect(state.draftFlowData).toBeUndefined()
    }
})

test('Harness drafts keep the roster unchanged, native sync failures and failed SQL commits restore exact previous bytes', async () => {
    const original = file('harness')
    flow = { ...flow, type: 'HARNESS', flowData: JSON.stringify(original) }
    const definition = structuredClone(original)
    const chief = definition.nodes.find((n: any) => n.data.name === 'harnessChief')
    chief.data.inputs.instructions = 'Compare the two reports.'
    const previous = {
        name: flow.name,
        chatflowId: id,
        workspaceId,
        chief: { instructions: 'Previous' },
        specialists: [{ name: 'analyst' }]
    }
    let raw = JSON.stringify(previous)
    const next = { ...previous, chief: { instructions: 'Compare the two reports.' } }
    const rosterFromFlow = jest.fn(() => next)
    const compileProfile = jest.fn()
    let failSync = false
    const syncHarnessFromFlow = jest.fn(async ({ caller }: any, recorded: (bytes: string) => void) => {
        expect(caller).toEqual({ via: 'api_key', apiKeyId: 'release', harnesses: [flow.name], harnessIds: { [flow.name]: id } })
        raw = JSON.stringify(next)
        recorded(raw)
        if (failSync) throw new Error('simulated compiler failure')
        return next
    })
    Object.assign(mockHarness, {
        'sync-from-flow.mjs': { assertSavedHarnessName: jest.fn(), rosterFromFlow, syncHarnessFromFlow },
        'store.mjs': { assertRosterLimits: jest.fn() },
        'pinned-names.mjs': { assertPinnedQueryRoster: jest.fn() },
        'profile.mjs': { compileProfile },
        'record-files.mjs': {
            readRecord: () => raw,
            writeRecord: (_name: string, bytes: string, expected: string) => {
                expect(raw).toBe(expected)
                raw = bytes
            }
        }
    })
    const attempt = async () => flowProject(request({ ...revisions(), definition }, 'harness'), 'draft')
    const specialist = definition.nodes.find((n: any) => n.data.name === 'harnessSpecialist')
    specialist.data.inputs.enableShell = true
    await expect(attempt()).rejects.toMatchObject({ statusCode: 403 })
    specialist.data.inputs.enableShell = false
    await attempt()
    expect(syncHarnessFromFlow).not.toHaveBeenCalled()
    const publish = async () => flowProject(request({ ...revisions(), checkId }, 'harness'), 'publish')
    for (const fail of ['sync', 'commit']) {
        failSync = fail === 'sync'
        failCommit = fail === 'commit'
        await expect(publish()).rejects.toThrow()
        expect(raw).toBe(JSON.stringify(previous))
        expect(compileProfile).toHaveBeenCalledWith(previous)
        expect(flow.flowData).toBe(JSON.stringify(original))
        expect(state.draftFlowData).toBeTruthy()
    }
    failCommit = false
    await publish()
    expect(mockRelease).toHaveBeenCalledTimes(3)
    expect(raw).toBe(JSON.stringify(next))
    expect(refresh).toHaveBeenCalledTimes(1)
})

function createDraft(kind: 'CHATFLOW' | 'HARNESS', definition: any) {
    return createFlowProject(mockApp.AppDataSource.createQueryRunner().manager as any, request({}, kind.toLowerCase()), {
        id,
        workspaceId,
        kind,
        name: 'sample',
        principalId: 'author',
        definition,
        datasetId: 'sample-dataset',
        evaluatorIds: ['sample-evaluator'],
        threshold: 100,
        liveIncarnation: randomUUID(),
        stateId: randomUUID(),
        approvedNodes: file(kind.toLowerCase()).nodes
    })
}

test('private creation stores only a bound draft, retries are tied to its identity and the active policy', async () => {
    const result = await createDraft('CHATFLOW', proposal)
    expect(result).toMatchObject({ id, kind: 'CHATFLOW', liveChanged: false, draftHash: canvasHash(state.draftFlowData) })
    expect(flow).toMatchObject({
        flowData: '{"nodes":[],"edges":[]}',
        deployed: false,
        isPublic: false,
        apiAccessMode: 'private',
        cliUnpublished: true
    })
    expect(state).toMatchObject({
        publishGate: true,
        publishGateThreshold: 100,
        publishGateDatasetId: 'sample-dataset',
        publishGateEvaluatorIds: '["sample-evaluator"]',
        cliDraftPrincipalId: 'author',
        draftBaseHash: draftBase(flow)
    })
    expect(JSON.parse(state.draftFlowData).nodes.map((node: any) => node.data.name)).toContain('bufferMemory')
    expect(mockInputs).toHaveBeenCalledWith(expect.anything(), workspaceId, id, {}, 'sample-dataset', ['sample-evaluator'], true)
    expect(mockStage).not.toHaveBeenCalled()
    const manager = mockApp.AppDataSource.createQueryRunner().manager as any
    const retry = (incarnation = flow.liveIncarnation, initial = state.id) =>
        initialFlowState(manager, workspaceId, 'author', id, incarnation, initial)
    await expect(retry()).resolves.toMatchObject({ liveRevision: result.liveRevision, draftHash: result.draftHash })
    await expect(retry(randomUUID())).rejects.toThrow()
    await expect(retry(undefined, randomUUID())).rejects.toThrow()
    mockPolicy.mockRejectedValueOnce(Error('revoked'))
    await expect(flowProject(request(), 'state')).rejects.toThrow('revoked')
    await flowProject(request({ ...revisions(), definition: live }), 'draft')
    await expect(retry()).rejects.toThrow()
    const publish = () => flowProject(request({ ...revisions(), checkId }), 'publish')
    mockPolicy.mockResolvedValueOnce({ nodes: live.nodes, policyHash: 'old' }).mockRejectedValueOnce(Error('revoked'))
    await expect(publish()).rejects.toThrow()
    expect(flow.cliUnpublished).toBe(true)
    await publish()
    expect(flow).toMatchObject({ cliUnpublished: false, deployed: false, apiAccessMode: 'private', isPublic: false })
    await expect(retry()).rejects.toThrow()
})

test('invalid creation inputs or authority fail before either row is inserted', async () => {
    const before = structuredClone({ flow, state })
    mockInputs.mockRejectedValueOnce(Error('unavailable'))
    await expect(createDraft('CHATFLOW', proposal)).rejects.toThrow('unavailable')
    const invalid = structuredClone(proposal)
    invalid.nodes[0].data.inputs.modelName = 'unapproved'
    await expect(createDraft('CHATFLOW', invalid)).rejects.toThrow()
    expect({ flow, state }).toEqual(before)
})

test('first Harness publish claims an absent roster only, removes its own writes on rollback and can retry', async () => {
    let raw: string | null = null
    let staged: string | null = null
    const roster = { name: 'sample', chatflowId: id, workspaceId, specialists: [] }
    const removeHarnessProfiles = jest.fn(async () => {
        expect(raw).toBeNull()
        expect(staged).toBeNull()
        return { kept: [] }
    })
    const restoreSettings = jest.fn(() => true)
    const syncHarnessFromFlow = jest.fn(async ({ createOnly }: any, recorded: (bytes: string, restore: () => boolean) => void) => {
        expect(createOnly).toBe(true)
        expect(raw).toBeNull()
        raw = JSON.stringify(roster)
        recorded(raw, restoreSettings)
    })
    Object.assign(mockHarness, {
        'sync-from-flow.mjs': { assertSavedHarnessName: jest.fn(), rosterFromFlow: () => roster, syncHarnessFromFlow },
        'store.mjs': { assertRosterLimits: jest.fn() },
        'pinned-names.mjs': { assertPinnedQueryRoster: jest.fn() },
        'cleanup.mjs': { removeHarnessProfiles },
        'record-files.mjs': {
            readRecord: () => raw,
            stageRecord: (name: string, expected: any) => {
                expect(name).toBe('sample')
                expect(JSON.parse(raw!)).toEqual(expected)
                staged = raw
                raw = null
            },
            removeRecord: (entry: string) => {
                expect(entry).toBe('sample.json.deleting')
                staged = null
            }
        }
    })
    await createDraft('HARNESS', file('harness'))
    expect(raw).toBeNull()
    expect(state.publishGateEvaluatorIds).toBe('{"projectOnly":true,"evaluatorIds":["sample-evaluator"]}')
    const publish = () => flowProject(request({ ...revisions(), checkId }, 'harness'), 'publish')
    raw = JSON.stringify({ ...roster, chatflowId: 'another' })
    await expect(publish()).rejects.toThrow()
    expect(syncHarnessFromFlow).not.toHaveBeenCalled()
    raw = null
    failCommit = true
    await expect(publish()).rejects.toThrow('synthetic commit failure')
    expect(raw).toBeNull()
    expect(staged).toBeNull()
    expect(removeHarnessProfiles).toHaveBeenCalled()
    expect(restoreSettings).toHaveBeenCalledTimes(1)
    expect(flow.cliUnpublished).toBe(true)
    restoreSettings.mockImplementationOnce(() => {
        throw Error('simulated storage failure')
    })
    await expect(publish()).rejects.toMatchObject({ statusCode: 503 })
    expect(raw).toBeNull()
    expect(staged).toBeNull()
    expect(removeHarnessProfiles).toHaveBeenCalledTimes(2)
    failCommit = false
    await publish()
    expect(raw).toBe(JSON.stringify(roster))
    expect(flow.cliUnpublished).toBe(false)
})

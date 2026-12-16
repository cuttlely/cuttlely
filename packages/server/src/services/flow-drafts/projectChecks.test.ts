import type { Request } from 'express'
import { createHash } from 'node:crypto'
import { AppError } from '../accessKeys/errors'
import { checks, getCheck, priceHooks, replayHooks } from '../flow-check'
import { gateEvaluatorRecord, parseGateInput, readGateResult } from './gate'
import { flowProjectCheck, verifyProjectCheck } from './projectChecks'
import { projectCreationPolicy } from './projectPolicy'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: mockManager }) }))
jest.mock('../../utils/buildChatflow', () => ({ executeFlow: jest.fn() }))
jest.mock('../../database/entities/ChatMessage', () => ({ ChatMessage: class ChatMessage {} }))
jest.mock('../../database/entities/identity', () => ({ Workspace: class Workspace {}, Organization: class Organization {} }))
jest.mock('@cuttlely/components', () => ({ EvaluationRunner: { metrics: new Map() } }))
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { error: jest.fn(), debug: jest.fn() } }))
jest.mock('../accessKeys/authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock('../accessKeys/projects', () => ({ recheckProject: (...args: any[]) => mockAuth(...args) }))
jest.mock('./projectDiscovery', () => ({ projectDependencyHash: () => mockDependency }))
jest.mock('./projectAuthority', () => ({ validateProjectCanvas: (...args: any[]) => mockValidate(...args) }))
jest.mock('./projectFlow', () => ({ projectRevisions: () => mockRevisions(), assertProjectTarget: jest.fn() }))
jest.mock('./index', () => ({
    __esModule: true,
    default: { isDraftsEnabled: () => true, getState: async () => mockState },
    canvasHash: (s: string) => mockDigest(s),
    isDraftsEnabled: () => true,
    withChatflowLock: async (_id: string, fn: any) => fn(mockManager),
    portableSnapshot: async () => structuredClone({ flow: mockFlow, state: mockState })
}))

const id = 'd4fca89e-aba0-49f7-a65e-8b81095adee6'
const workspaceId = 'synthetic'
const mockDigest = (value: string) => createHash('sha256').update(value).digest('hex')
const mockRevisions = () => ({
    live: mockDigest(mockFlow.flowData + mockState.draftGeneration),
    draft: mockDigest(mockState.draftFlowData)
})
const canvas = (label: string) =>
    JSON.stringify({ nodes: [{ id: 'm', data: { name: 'chatOpenAI', label, category: 'Chat Models', inputs: {} } }], edges: [] })
const mockAuth = jest.fn()
const mockValidate = jest.fn()
let mockFlow: any, mockState: any, mockDependency: string
let db: Record<string, any[]>
const mockManager: any = {
    connection: { options: { type: 'postgres' } },
    queryRunner: { isTransactionActive: true },
    query: jest.fn(),
    getRepository({ name }: { name: string }) {
        const matches = (where: any) => (row: any) => Object.entries(where).every(([k, v]) => row[k] === v)
        return {
            async findOne({ where }: any) {
                return db[name].find(matches(where))
            },
            async findOneBy(where: any) {
                return db[name].find(matches(where))
            },
            async find({ where }: any) {
                return db[name].filter(matches(where))
            },
            async update(where: any, patch: any) {
                if (name !== 'FlowVersionState' || !matches(where)(mockState)) return { affected: 0 }
                Object.assign(mockState, patch)
                return { affected: 1 }
            },
            createQueryBuilder() {
                let records = db[name]
                return {
                    select() {
                        return this
                    },
                    take() {
                        return this
                    },
                    orderBy() {
                        return this
                    },
                    addOrderBy() {
                        return this
                    },
                    setLock() {
                        return this
                    },
                    setOnLocked() {
                        return this
                    },
                    addSelect() {
                        return this
                    },
                    where(where: any) {
                        records = records.filter(matches(where))
                        return this
                    },
                    andWhere(_sql: string, { ids }: any) {
                        records = records.filter((row) => ids.includes(row.id))
                        return this
                    },
                    async getRawAndEntities() {
                        return { entities: records, raw: records.map((r) => ({ write_id: r.version || '1' })) }
                    }
                }
            }
        }
    }
}
function request(checkId?: string, body?: any) {
    const { live, draft } = mockRevisions()
    return {
        params: { id, kind: mockFlow.type.toLowerCase(), checkId },
        context: { key: { workspaceId }, routeAdmission: { harnessIds: mockFlow.type === 'HARNESS' ? { synthetic: id } : {} } },
        body: body ?? (checkId ? {} : { expectLive: live, expectDraft: draft })
    } as unknown as Request
}
const start = () => flowProjectCheck(request(), 'checks')
const read = (checkId: string) => flowProjectCheck(request(checkId), 'check')
const verify = (checkId: string) => verifyProjectCheck(mockManager, mockFlow, mockState, mockRevisions(), checkId, request(checkId))
async function finish(checkId: string) {
    for (let i = 0; i < 120 && checks.get(id)?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 4))
    return read(checkId)
}
const mockReplay = jest.fn()
beforeEach(() => {
    jest.clearAllMocks()
    checks.clear()
    mockAuth.mockResolvedValue('checker')
    mockDependency = 'approved-model'
    mockFlow = { id, workspaceId, type: 'CHATFLOW', apiAccessMode: 'private', isPublic: false, flowData: canvas('Live'), name: 'synthetic' }
    mockState = {
        id: 'state',
        chatflowId: id,
        workspaceId,
        draftFlowData: canvas('Draft'),
        draftGeneration: 1,
        publishInstantly: false,
        cliDraftPrincipalId: 'author',
        publishGate: true,
        publishGateDatasetId: 'set',
        publishGateEvaluatorIds: '["grade"]',
        publishGateThreshold: 100
    }
    db = {
        Dataset: [{ workspaceId, id: 'set' }],
        Evaluator: [
            {
                workspaceId,
                id: 'grade',
                type: 'text',
                name: 'private evaluator',
                config: JSON.stringify({ operator: 'StartsWith', value: 'yes' })
            }
        ],
        DatasetRow: [{ id: 'row', datasetId: 'set', input: 'private question', output: 'yes private answer', sequenceNo: 1 }]
    }
    mockReplay.mockReset().mockResolvedValue({ text: 'yes private reply', metrics: [] })
    replayHooks.run = mockReplay
    priceHooks.load = null
})
afterEach(() => {
    checks.clear()
    replayHooks.run = null
})

it.each(['CHATFLOW', 'HARNESS'])(
    'runs Anchor with exact %s caller, emits only a separate verdict and verifies after memory eviction',
    async (kind) => {
        mockFlow.type = kind
        if (kind === 'HARNESS')
            mockState.publishGateEvaluatorIds = gateEvaluatorRecord(
                parseGateInput({ enabled: true, projectOnly: true, datasetId: 'set', evaluatorIds: ['grade'] })
            )
        const { checkId } = await start()
        const done = await finish(checkId)
        expect(done).toMatchObject({ kind, status: 'passed', completed: 1, passed: 1, failed: 0, errored: 0, failures: [] })
        expect(mockReplay).toHaveBeenCalledTimes(2)
        expect(mockReplay.mock.calls.map(([args]) => args.flowData)).toEqual([mockFlow.flowData, mockState.draftFlowData])
        expect(mockReplay.mock.calls[1][0].caller).toEqual({
            via: 'api_key',
            apiKeyId: 'checker',
            harnesses: kind === 'HARNESS' ? ['synthetic'] : [],
            ...(kind === 'HARNESS' ? { harnessIds: { synthetic: id } } : {})
        })
        expect(JSON.stringify([done, mockState.publishGateResult])).not.toMatch(/private|question|reply/)
        expect(readGateResult(mockState.publishGateResult)).toBeNull()
        expect(readGateResult(mockState.publishGateResult, 'portable')).toBeNull()
        await expect(getCheck(mockFlow, checkId)).rejects.toMatchObject({ statusCode: 404 })
        checks.clear()
        await expect(read(checkId)).resolves.toEqual(done)
        await expect(verify(checkId)).resolves.toBe('checker')
        expect(mockManager.query).toHaveBeenCalledWith('LOCK TABLE dataset_row IN SHARE MODE NOWAIT')
    }
)

it.each(['evaluation_failed', 'replay_error'])('reports %s without private row content, errors or traces', async (code) => {
    mockReplay.mockResolvedValueOnce({ text: 'yes', metrics: [] })
    if (code === 'replay_error') mockReplay.mockRejectedValueOnce(new Error('private provider response'))
    else mockReplay.mockResolvedValueOnce({ text: 'wrong private content', metrics: [] })
    const { checkId } = await start()
    const done = await finish(checkId)
    expect(done).toMatchObject({ status: 'failed', failures: [{ caseIndex: 0, code, repair: expect.any(String) }] })
    expect(JSON.stringify([done, mockState.publishGateResult])).not.toContain('private')
    await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
})
it.each(['Live', 'draft', 'ABA', 'credentials', 'evaluator', 'row', 'added case', 'threshold'])(
    'invalidates a pass on changed %s',
    async (what) => {
        const { checkId } = await start()
        expect((await finish(checkId)).status).toBe('passed')
        if (what === 'Live') mockFlow.flowData = canvas('changed')
        if (what === 'draft') mockState.draftFlowData = canvas('changed')
        if (what === 'ABA') mockState.draftGeneration += 2
        if (what === 'credentials') mockDependency = 'rotated'
        if (what === 'evaluator') db.Evaluator[0].version = '2'
        if (what === 'row') db.DatasetRow[0].input = 'new private question'
        if (what === 'added case') db.DatasetRow.push({ ...db.DatasetRow[0], sequenceNo: 2, id: 'extra' })
        if (what === 'threshold') mockState.publishGateThreshold = 75
        expect((await read(checkId)).status).toBe('stale')
        await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
    }
)
it('revocation during the first callback prevents the next dispatch and any publish receipt', async () => {
    mockReplay.mockImplementationOnce(async () => {
        mockAuth.mockRejectedValue(new AppError(403, 'revoked'))
        return { text: 'yes', metrics: [] }
    })
    const { checkId } = await start()
    await expect(finish(checkId)).rejects.toMatchObject({ statusCode: 403 })
    expect(mockReplay).toHaveBeenCalledTimes(1)
    await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
})
it('refuses another workspace, extra inputs, stale revisions, ignored legacy harness settings and public targets before execution', async () => {
    await expect(flowProjectCheck(request(undefined, { ...request().body, includeRiskySteps: true }), 'checks')).rejects.toMatchObject({
        statusCode: 400
    })
    await expect(flowProjectCheck(request(undefined, { ...request().body, expectLive: 'b'.repeat(64) }), 'checks')).rejects.toMatchObject({
        statusCode: 409
    })
    db.Dataset[0].workspaceId = 'other'
    await expect(start()).rejects.toMatchObject({ statusCode: 409 })
    mockFlow.type = 'HARNESS'
    db.Dataset[0].workspaceId = workspaceId
    await expect(start()).rejects.toMatchObject({ statusCode: 409 })
    mockFlow.isPublic = true
    await expect(start()).rejects.toMatchObject({ statusCode: 404 })
    expect(mockReplay).not.toHaveBeenCalled()
})
it('a separate key cannot claim a result, and a new run supersedes an earlier pass', async () => {
    const { checkId } = await start()
    await finish(checkId)
    mockAuth.mockResolvedValue('other')
    await expect(read(checkId)).rejects.toMatchObject({ statusCode: 404 })
    const next = await start()
    await finish(next.checkId)
    await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
    await expect(verify(next.checkId)).resolves.toBe('other')
})

it('uses the configured Anchor threshold on all evaluator outcomes, without requiring exact answer equality', async () => {
    mockState.publishGateThreshold = 50
    mockState.publishGateEvaluatorIds = '["grade","second"]'
    db.Evaluator.push({ ...db.Evaluator[0], id: 'second', config: JSON.stringify({ operator: 'StartsWith', value: 'other' }) })
    const { checkId } = await start()
    expect(await finish(checkId)).toMatchObject({
        status: 'passed',
        passed: 1,
        failed: 1,
        errored: 0,
        total: 1,
        failures: [{ code: 'evaluation_failed', caseIndex: 0 }]
    })
    await expect(verify(checkId)).resolves.toBe('checker')
})
it('refuses a pass on evaluator errors even when configured threshold would allow it', async () => {
    mockState.publishGateThreshold = 50
    mockState.publishGateEvaluatorIds = '["grade","second"]'
    db.Evaluator.push({
        ...db.Evaluator[0],
        id: 'second',
        type: 'numeric',
        config: JSON.stringify({ measure: 'unavailable', operator: 'gt', value: 1 })
    })
    const { checkId } = await start()
    expect(await finish(checkId)).toMatchObject({ status: 'failed', errored: 1, failures: [{ code: 'evaluation_error', caseIndex: 0 }] })
    await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
})
it('invalidates a pass after a linked harness changes and carries only its admitted identity', async () => {
    db.ChatFlow = [
        {
            type: 'HARNESS',
            id: 'ref',
            name: 'support',
            workspaceId,
            apiAccessMode: 'private',
            liveGeneration: 1,
            cliUnpublished: true,
            liveIncarnation: 'ref-incarnation'
        }
    ]
    const linked = (checkId?: string) => {
        const req: any = request(checkId)
        req.context.routeAdmission.harnessIds = { support: 'ref' }
        return req
    }
    await expect(flowProjectCheck(linked(), 'checks')).rejects.toMatchObject({ statusCode: 409 })
    db.ChatFlow[0].cliUnpublished = false
    db.ChatFlow[0].isPublic = true
    await expect(flowProjectCheck(linked(), 'checks')).rejects.toMatchObject({ statusCode: 409 })
    expect(mockReplay).not.toHaveBeenCalled()
    db.ChatFlow[0].isPublic = false
    const { checkId } = await flowProjectCheck(linked(), 'checks')
    for (let i = 0; i < 120 && checks.get(id)?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 4))
    expect((await flowProjectCheck(linked(checkId), 'check')).status).toBe('passed')
    expect(mockReplay.mock.calls[1][0].caller).toMatchObject({ harnesses: ['support'], harnessIds: { support: 'ref' } })
    db.ChatFlow[0].liveGeneration++
    await expect(verifyProjectCheck(mockManager, mockFlow, mockState, mockRevisions(), checkId, linked(checkId))).rejects.toMatchObject({
        statusCode: 409
    })
})

describe('first private project', () => {
    const original = process.env.CUTTLELY_PROJECT_CREATORS
    const file = process.env.CUTTLELY_PROJECT_CREATORS_FILE
    afterEach(() => {
        if (original === undefined) delete process.env.CUTTLELY_PROJECT_CREATORS
        else process.env.CUTTLELY_PROJECT_CREATORS = original
        if (file === undefined) delete process.env.CUTTLELY_PROJECT_CREATORS_FILE
        else process.env.CUTTLELY_PROJECT_CREATORS_FILE = file
    })
    async function prepare(kind: 'CHATFLOW' | 'HARNESS') {
        Object.assign(mockFlow, {
            type: kind,
            cliUnpublished: true,
            deployed: false,
            flowData: '{"nodes":[],"edges":[]}',
            liveIncarnation: 'fresh'
        })
        const grant = {
            workspaceId,
            principalId: 'author',
            kind,
            datasetId: 'set',
            threshold: 100,
            evaluatorIds: ['grade'],
            nodes: JSON.parse(canvas('approved')).nodes
        }
        if (kind === 'HARNESS') mockState.publishGateEvaluatorIds = JSON.stringify({ projectOnly: true, evaluatorIds: grant.evaluatorIds })
        delete process.env.CUTTLELY_PROJECT_CREATORS_FILE
        process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify([grant])
        const { policyHash } = await projectCreationPolicy(workspaceId, grant.principalId, kind)
        db.CliFlowRequest = [
            { id: 'state', workspaceId, flowId: id, liveIncarnation: 'fresh', operation: kind, principalId: grant.principalId, policyHash }
        ]
        return grant
    }
    it.each(['CHATFLOW', 'HARNESS'] as const)('checks only the approved %s draft and requires its grant again at publish', async (kind) => {
        const grant = await prepare(kind)
        const { checkId } = await start()
        await expect(finish(checkId)).resolves.toMatchObject({ status: 'passed', passed: 1, completed: 1 })
        expect(mockReplay).toHaveBeenCalledTimes(1)
        const input = mockReplay.mock.calls[0][0]
        expect(input.flow).not.toHaveProperty('cliUnpublished')
        expect(input.flowData).toBe(mockState.draftFlowData)
        expect(Boolean(input.recheckFirstDraft)).toBe(kind === 'HARNESS')
        expect(mockFlow.cliUnpublished).toBe(true)
        expect(mockValidate).toHaveBeenCalledWith(mockFlow, mockState.draftFlowData, grant.nodes)
        checks.clear()
        await expect(verify(checkId)).resolves.toBe('checker')
        process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify([{ ...grant, nodes: JSON.parse(canvas('rotated')).nodes }])
        await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 403 })
    })
    it('respects a failing first score without ever executing Live', async () => {
        await prepare('CHATFLOW')
        mockReplay.mockResolvedValueOnce({ text: 'incorrect' })
        const { checkId } = await start()
        await expect(finish(checkId)).resolves.toMatchObject({ status: 'failed', failures: [{ code: 'evaluation_failed' }] })
        await expect(verify(checkId)).rejects.toMatchObject({ statusCode: 409 })
        expect(mockReplay).toHaveBeenCalledTimes(1)
    })
    it('refuses unapproved, mismatched and occupied initial shells before any replay', async () => {
        await prepare('HARNESS')
        mockFlow.deployed = true
        await expect(start()).rejects.toMatchObject({ statusCode: 409 })
        mockFlow.deployed = false
        mockFlow.flowData = canvas('Live')
        await expect(start()).rejects.toMatchObject({ statusCode: 409 })
        mockFlow.flowData = '{"nodes":[],"edges":[]}'
        mockState.publishGateThreshold = 75
        await expect(start()).rejects.toMatchObject({ statusCode: 403 })
        mockState.publishGateThreshold = 100
        db.CliFlowRequest = []
        await expect(start()).rejects.toMatchObject({ statusCode: 403 })
        expect(mockReplay).not.toHaveBeenCalled()
    })
})

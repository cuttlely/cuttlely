// The publish check runner: limits, stopping, and that it never writes chat history or Live.
const states = new Map<string, any>()
let draftsOn = true
const recordPublishGateResult: jest.Mock = jest.fn(async () => undefined)
const clearPublishGateResult: jest.Mock = jest.fn(async () => undefined)
const noteGateCheck: jest.Mock = jest.fn()
const clearGateCheckNote: jest.Mock = jest.fn()
const settlePublishGateCheck: jest.Mock = jest.fn(async (flow: { id?: string }, input: { checkId?: string }) => {
    try {
        const outcome = await recordPublishGateResult(flow, input)
        const noted = noteGateCheck.mock.calls.filter((call) => call[0] === flow?.id).at(-1)?.[1]
        if (outcome === 'stored' || (input?.checkId && noted === input.checkId)) clearGateCheckNote(flow?.id)
        return outcome === 'ignored' ? 'ignored' : 'stored'
    } catch (error) {
        noteGateCheck(flow?.id, input?.checkId)
        try {
            await clearPublishGateResult(flow)
        } catch {
            // The note stays when the clear also throws.
        }
        throw error
    }
})
jest.mock('../flow-drafts', () => ({
    __esModule: true,
    default: {
        getState: async (id: string) => states.get(id) || null,
        isDraftsEnabled: () => draftsOn,
        recordPublishGateResult: (...args: unknown[]) => recordPublishGateResult(...args),
        clearPublishGateResult: (...args: unknown[]) => clearPublishGateResult(...args),
        noteGateCheck: (...args: unknown[]) => noteGateCheck(...args),
        clearGateCheckNote: (...args: unknown[]) => clearGateCheckNote(...args),
        settlePublishGateCheck: (...args: unknown[]) => settlePublishGateCheck(...args)
    },
    canvasHash: (flowData: string) => `hash:${flowData}`
}))
const messages: any[] = []
const datasets = new Map<string, any>()
const datasetRows: any[] = []
const evaluatorRows = new Map<string, any>()
const datasetHooks: { onLoad: null | (() => void) } = { onLoad: null }
const executions: any[] = []
const queryState = { take: undefined as number | undefined, skip: 0 }
const queryBuilder: any = {
    select: () => queryBuilder,
    where: () => queryBuilder,
    andWhere: () => queryBuilder,
    leftJoinAndSelect: () => queryBuilder,
    orderBy: () => queryBuilder,
    addOrderBy: () => queryBuilder,
    take: (n: number) => {
        queryState.take = n
        return queryBuilder
    },
    skip: (n: number) => {
        queryState.skip = n
        return queryBuilder
    },
    getMany: async () => {
        const start = queryState.skip || 0
        const end = queryState.take == null ? undefined : start + queryState.take
        return messages.slice(start, end)
    },
    getManyAndCount: async () => {
        const ordered = [...executions].sort((a, b) => {
            const ta = new Date(a.updatedDate || a.createdDate || 0).getTime()
            const tb = new Date(b.updatedDate || b.createdDate || 0).getTime()
            if (tb !== ta) return tb - ta
            return String(b.id).localeCompare(String(a.id))
        })
        const start = queryState.skip || 0
        const end = queryState.take == null ? undefined : start + queryState.take
        return [ordered.slice(start, end), ordered.length]
    }
}
const writes = { save: jest.fn(), insert: jest.fn(), update: jest.fn() }
function repository(entity: { name?: string }) {
    const name = entity?.name
    if (name === 'Dataset') {
        return {
            ...writes,
            findOneBy: async (where: { id?: string; workspaceId?: string }) => {
                datasetHooks.onLoad?.()
                const row = where?.id ? datasets.get(where.id) : null
                if (!row || row.workspaceId !== where.workspaceId) return null
                return row
            }
        }
    }
    if (name === 'DatasetRow') {
        return {
            ...writes,
            find: async (opts: { where?: { datasetId?: string } }) =>
                datasetRows
                    .filter((row) => row.datasetId === opts?.where?.datasetId)
                    .slice()
                    .sort((a, b) => Number(a.sequenceNo) - Number(b.sequenceNo) || String(a.id).localeCompare(String(b.id)))
        }
    }
    if (name === 'Workspace') return { ...writes, findOneBy: async ({ id }: { id: string }) => ({ id, organizationId: 'org-1' }) }
    if (name === 'Organization') return { ...writes, findOneBy: async ({ id }: { id: string }) => ({ id, subscriptionId: 'sub-1' }) }
    if (name === 'Evaluator') {
        return {
            ...writes,
            findOneBy: async (where: { id?: string; workspaceId?: string }) => {
                const row = where?.id ? evaluatorRows.get(where.id) : null
                if (!row || row.workspaceId !== where.workspaceId) return null
                return row
            }
        }
    }
    return { createQueryBuilder: () => queryBuilder, ...writes }
}
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({
        AppDataSource: { getRepository: (entity: { name?: string }) => repository(entity) },
        nodesPool: { componentNodes: mockPortableParts }
    })
}))
const mockExecuteFlow = jest.fn()
jest.mock('../../utils/buildChatflow', () => ({ executeFlow: (...args: unknown[]) => mockExecuteFlow(...args) }))
jest.mock('../../database/entities/ChatMessage', () => ({ ChatMessage: class ChatMessage {} }))
jest.mock('../../database/entities/identity', () => ({ Workspace: class Workspace {}, Organization: class Organization {} }))
jest.mock('@cuttlely/components', () => ({ EvaluationRunner: { metrics: new Map() } }))
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { error: jest.fn(), debug: jest.fn() } }))

import fs from 'fs'
import os from 'os'
import path from 'path'
import { realParts } from '../builder/testRealParts'
import { settingFor } from '../../settings/registry'
import { resetRuntimeLimitsForTests } from '../../settings/runtime'
import { writeSettingsFile } from '../../settings/store'
import {
    checks,
    DEFAULT_CHECK_CONCURRENCY,
    getCheck,
    getCheckSetup,
    getPortableCheck,
    stopPortableCheck,
    MAX_CHECK_CONCURRENCY,
    priceHooks,
    replayHooks,
    startCheck,
    stopCheck
} from './index'
import { historyHooks } from './history'
import { BadQuestionIdsError } from './question-ids-error'
import { NEEDS_EXPECTED_ANSWER, currentTestSetHash, scoreHooks } from './score'
import { noteGraderTokens } from '../evaluations/LLMEvaluationRunner'

const canvas = (word: string, extra: any[] = []) =>
    JSON.stringify({
        nodes: [{ id: 'chatOpenAI_0', data: { name: 'chatOpenAI', category: 'Chat Models', label: word } }, ...extra],
        edges: []
    })
const LIVE = canvas('MANGO')
const DRAFT = canvas('PAPAYA')
// An agentflow: a model step first (its label is the answer in these tests), then the Start step.
const agentCanvas = (word: string, startInputType = 'chatInput', extra: any[] = []) =>
    JSON.stringify({
        nodes: [
            { id: 'llmAgentflow_0', data: { name: 'llmAgentflow', category: 'Agent Flows', label: word } },
            {
                id: 'startAgentflow_0',
                data: { name: 'startAgentflow', category: 'Agent Flows', label: 'Start', inputs: { startInputType } }
            },
            ...extra
        ],
        edges: []
    })
const flow = (overrides: any = {}) => ({ id: 'flow-1', type: 'CHATFLOW', flowData: LIVE, workspaceId: 'team-a', ...overrides })
const wordOf = (flowData: string) => JSON.parse(flowData).nodes[0].data.label

async function settle(id = 'flow-1') {
    for (let i = 0; i < 200 && checks.get(id)?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5))
}

beforeEach(() => {
    checks.clear()
    states.clear()
    messages.length = 0
    datasets.clear()
    datasetRows.length = 0
    evaluatorRows.clear()
    datasetHooks.onLoad = null
    scoreHooks.gradeLlm = null
    executions.length = 0
    queryState.take = undefined
    queryState.skip = 0
    draftsOn = true
    delete process.env.CUTTLELY_CHECK_MAX_TOKENS
    delete process.env.CUTTLELY_CHECK_MAX_SECONDS
    delete process.env.CUTTLELY_CHECK_CONCURRENCY
    delete process.env.CUTTLELY_PUBLISH_CHECK
    resetRuntimeLimitsForTests()
    states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: DRAFT, publishInstantly: false })
    replayHooks.run = async ({ flowData }) => ({ text: wordOf(flowData), metrics: [JSON.stringify({ totalTokens: 50 })] })
    priceHooks.load = null
    historyHooks.loadUserMessages = null
    jest.clearAllMocks()
})

describe('the publish check switch', () => {
    test('turning it off refuses a run and does not replay questions', async () => {
        messages.push({ content: 'What is the code word?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        process.env.CUTTLELY_PUBLISH_CHECK = 'false'
        resetRuntimeLimitsForTests()
        const ran = jest.fn()
        replayHooks.run = ran
        const setup = await getCheckSetup(flow())
        expect(setup.publishCheck).toBe(false)
        expect(setup.unavailable).toEqual({
            code: 'disabled',
            message: 'The publish check is turned off on this server.'
        })
        expect(setup.questions).toEqual([])
        expect(setup.check).toBeNull()
        await expect(startCheck(flow(), { count: 1 }, 'http://127.0.0.1', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409,
            message: 'The publish check is turned off on this server.'
        })
        await expect(getCheck(flow(), 'missing')).rejects.toMatchObject({ statusCode: 404 })
        await expect(stopCheck(flow(), 'missing')).rejects.toMatchObject({ statusCode: 404 })
        expect(ran).not.toHaveBeenCalled()
        expect(checks.size).toBe(0)
        delete process.env.CUTTLELY_PUBLISH_CHECK
        resetRuntimeLimitsForTests()
        const back = await getCheckSetup(flow())
        expect(back.publishCheck).toBeUndefined()
        expect(back.unavailable).toBeNull()
        expect(back.questions).toEqual([{ text: 'What is the code word?', date: '2026-10-08T10:00:00.000Z' }])
    })

    test('turning it off while a check is running still stops that check and returns its status', async () => {
        let release: () => void = () => {}
        replayHooks.run = ({ signal }) =>
            new Promise((resolve, reject) => {
                release = () => resolve({ text: 'late' })
                signal.signal.addEventListener('abort', () => reject(new Error('aborted')))
            })
        const started = await startCheck(flow() as any, { questions: ['a'] }, 'http://x', { caller: { via: 'session' } })
        await new Promise((r) => setTimeout(r, 10))
        expect(started.status).toBe('running')
        process.env.CUTTLELY_PUBLISH_CHECK = 'false'
        resetRuntimeLimitsForTests()
        const setup = await getCheckSetup(flow())
        expect(setup.publishCheck).toBe(false)
        expect(setup.unavailable).toEqual({
            code: 'disabled',
            message: 'The publish check is turned off on this server.'
        })
        expect(setup.questions).toEqual([])
        expect(setup.check).toMatchObject({ id: started.id, status: 'running' })
        const stopped = await stopCheck(flow(), started.id)
        expect(stopped.id).toBe(started.id)
        await settle()
        release()
        const read = await getCheck(flow(), started.id)
        expect(read.status).toBe('stopped')
        expect(read.stopReason).toBe('stopped')
        await expect(startCheck(flow() as any, { questions: ['b'] }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409,
            message: 'The publish check is turned off on this server.'
        })
    })

    test('a completed check is left off the setup when the switch is off', async () => {
        const started = await startCheck(flow() as any, { questions: ['a'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        expect((await getCheck(flow(), started.id)).status).toBe('done')
        process.env.CUTTLELY_PUBLISH_CHECK = 'false'
        resetRuntimeLimitsForTests()
        const setup = await getCheckSetup(flow())
        expect(setup.publishCheck).toBe(false)
        expect(setup.unavailable?.code).toBe('disabled')
        expect(setup.check).toBeNull()
    })
})

describe('setup', () => {
    test('recent questions, newest first, without file uploads, plus the limits', async () => {
        messages.push(
            { content: 'What is the code word?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null },
            { content: 'what is the code word? ', createdDate: new Date('2026-10-08T09:00:00Z'), fileUploads: null },
            { content: 'Read this file', createdDate: new Date('2026-10-08T08:00:00Z'), fileUploads: '[{"name":"a.pdf"}]' }
        )
        const setup = await getCheckSetup(flow())
        expect(setup.unavailable).toBeNull()
        expect(setup.questions).toEqual([{ text: 'What is the code word?', date: '2026-10-08T10:00:00.000Z' }])
        expect(setup.riskySteps).toEqual([])
        expect(setup.pastCount).toBe(1)
        expect(setup.pastTruncated).toBe(false)
        expect(setup.replayInputs).toBe(false)
        expect(setup.limits).toEqual({
            maxQuestions: 100,
            defaultQuestions: 4,
            counts: [4, 10, 25, 50, 100],
            maxQuestionChars: 2000,
            maxTokens: 100000,
            maxSeconds: 180,
            concurrency: 2
        })
        expect(setup.check).toBeNull()
    })

    test('the starter questions fill the list after the recent questions', async () => {
        const chatbotConfig = JSON.stringify({
            starterPrompts: { 0: { prompt: 'What is the code word?' }, 1: { prompt: ' Spell it ' }, 2: { prompt: '' } }
        })
        const setup = await getCheckSetup(flow({ chatbotConfig }))
        expect(setup.questions).toEqual([
            { text: 'What is the code word?', date: '', starter: true },
            { text: 'Spell it', date: '', starter: true }
        ])
        messages.push(
            { content: 'A real question', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null },
            { content: 'spell it', createdDate: new Date('2026-10-08T09:00:00Z'), fileUploads: null }
        )
        expect((await getCheckSetup(flow({ chatbotConfig }))).questions).toEqual([
            { text: 'A real question', date: '2026-10-08T10:00:00.000Z' },
            { text: 'spell it', date: '2026-10-08T09:00:00.000Z' },
            { text: 'What is the code word?', date: '', starter: true }
        ])
        messages.length = 0
        expect((await getCheckSetup(flow({ chatbotConfig: 'not json' }))).questions).toEqual([])
    })

    test('a flow saved only as a draft says Live is empty, and its check asks only the draft', async () => {
        const EMPTY = JSON.stringify({ nodes: [], edges: [] })
        expect((await getCheckSetup(flow())).liveEmpty).toBe(false)
        expect((await getCheckSetup(flow({ flowData: EMPTY }))).liveEmpty).toBe(true)
        const asked: string[] = []
        replayHooks.run = async ({ flowData }) => {
            asked.push(wordOf(flowData))
            return { text: wordOf(flowData), metrics: [JSON.stringify({ totalTokens: 50 })] }
        }
        await startCheck(flow({ flowData: EMPTY }), { questions: ['One?', 'Two?'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow({ flowData: EMPTY }), checks.get('flow-1')!.id)
        expect(asked).toEqual(['PAPAYA', 'PAPAYA'])
        expect(done.status).toBe('done')
        expect(done.liveEmpty).toBe(true)
        expect(done.completed).toBe(2)
        expect(done.cases.map((c) => [c.live, c.draft?.text, c.same])).toEqual([
            [null, 'PAPAYA', null],
            [null, 'PAPAYA', null]
        ])
        expect(done.summary).toMatchObject({ ran: 2, same: 0, changed: 0, errors: 0, liveTokens: 0, draftTokens: 100 })
    })

    test('says why the check is not available', async () => {
        expect((await getCheckSetup(flow({ type: 'MULTIAGENT' }))).unavailable?.code).toBe('type')
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'formInput'), publishInstantly: false })
        expect((await getCheckSetup(flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO') }))).unavailable?.code).toBe('start')
        states.clear()
        expect((await getCheckSetup(flow())).unavailable?.code).toBe('no-draft')
        draftsOn = false
        expect((await getCheckSetup(flow())).unavailable?.code).toBe('off')
    })

    test('the limits can be changed in the environment, within bounds', async () => {
        expect(settingFor('CUTTLELY_CHECK_CONCURRENCY')).toMatchObject({
            defaultValue: String(DEFAULT_CHECK_CONCURRENCY),
            min: 1,
            max: MAX_CHECK_CONCURRENCY,
            runtime: true
        })
        process.env.CUTTLELY_CHECK_MAX_TOKENS = '5000'
        process.env.CUTTLELY_CHECK_MAX_SECONDS = '20'
        process.env.CUTTLELY_CHECK_CONCURRENCY = '3'
        expect((await getCheckSetup(flow())).limits).toMatchObject({ maxTokens: 5000, maxSeconds: 20, concurrency: 3 })
        process.env.CUTTLELY_CHECK_MAX_SECONDS = '5'
        process.env.CUTTLELY_CHECK_CONCURRENCY = '99'
        expect((await getCheckSetup(flow())).limits).toMatchObject({ maxTokens: 5000, maxSeconds: 180, concurrency: 2 })
        process.env.CUTTLELY_CHECK_CONCURRENCY = '0'
        expect((await getCheckSetup(flow())).limits.concurrency).toBe(2)
    })

    test('a saved limit applies to the next check without a restart', async () => {
        const previous = process.env.CUTTLELY_DATA_DIR
        const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-check-limit-'))
        process.env.CUTTLELY_DATA_DIR = data
        resetRuntimeLimitsForTests()
        try {
            expect((await getCheckSetup(flow())).limits.maxTokens).toBe(100000)
            writeSettingsFile(
                path.join(data, 'settings'),
                { CUTTLELY_CHECK_MAX_TOKENS: '5000' },
                { key: 'test-key-not-a-real-secret-0123456789abcdef' }
            )
            expect((await getCheckSetup(flow())).limits.maxTokens).toBe(5000)
        } finally {
            if (previous === undefined) delete process.env.CUTTLELY_DATA_DIR
            else process.env.CUTTLELY_DATA_DIR = previous
            resetRuntimeLimitsForTests()
        }
    })

    test('the question cap above and below 100 changes the picker counts and the refusal', async () => {
        messages.push({ content: 'When is the rye ready?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        process.env.CUTTLELY_CHECK_COUNT_MAX = '40'
        process.env.CUTTLELY_CHECK_COUNT_DEFAULT = '4'
        resetRuntimeLimitsForTests()
        try {
            expect((await getCheckSetup(flow())).limits).toMatchObject({
                maxQuestions: 40,
                defaultQuestions: 4,
                counts: [4, 10, 25, 40]
            })
            await expect(startCheck(flow() as any, { count: 4.5 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
                statusCode: 400,
                message: 'count must be a whole number from 1 to 40.'
            })
            const wide = await startCheck(flow() as any, { count: 250 }, 'http://x', { caller: { via: 'session' } })
            expect(wide.selection).toMatchObject({ requested: 40, available: 1, used: 1 })
            await settle()
            checks.clear()
            const typed = Array.from({ length: 41 }, (_, index) => `typed loaf ${index}`)
            await expect(
                startCheck(flow() as any, { questionIds: [], questions: typed }, 'http://x', { caller: { via: 'session' } })
            ).rejects.toMatchObject({
                statusCode: 400,
                message: 'The check runs at most 40 questions.'
            })
            const under = await startCheck(flow() as any, { questionIds: [], questions: typed.slice(0, 11) }, 'http://x', {
                caller: { via: 'session' }
            })
            expect(under.cases).toHaveLength(11)
            await settle()
            checks.clear()

            process.env.CUTTLELY_CHECK_COUNT_MAX = '200'
            process.env.CUTTLELY_CHECK_COUNT_DEFAULT = '4'
            resetRuntimeLimitsForTests()
            expect((await getCheckSetup(flow())).limits).toMatchObject({
                maxQuestions: 200,
                defaultQuestions: 4,
                counts: [4, 10, 25, 50, 100, 200]
            })
            await expect(startCheck(flow() as any, { count: 4.5 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
                statusCode: 400,
                message: 'count must be a whole number from 1 to 200.'
            })
            const higher = await startCheck(flow() as any, { count: 250 }, 'http://x', { caller: { via: 'session' } })
            expect(higher.selection).toMatchObject({ requested: 200, available: 1, used: 1 })
            await settle()
            checks.clear()
            const many = Array.from({ length: 101 }, (_, index) => `raised loaf ${index}`)
            const raised = await startCheck(flow() as any, { questionIds: [], questions: many }, 'http://x', { caller: { via: 'session' } })
            expect(raised.cases).toHaveLength(101)
            await settle()
            checks.clear()
            await expect(
                startCheck(
                    flow() as any,
                    { questionIds: [], questions: Array.from({ length: 201 }, (_, index) => `over loaf ${index}`) },
                    'http://x',
                    { caller: { via: 'session' } }
                )
            ).rejects.toMatchObject({
                statusCode: 400,
                message: 'The check runs at most 200 questions.'
            })
        } finally {
            delete process.env.CUTTLELY_CHECK_COUNT_MAX
            delete process.env.CUTTLELY_CHECK_COUNT_DEFAULT
            resetRuntimeLimitsForTests()
        }
    })
})

describe('running', () => {
    test('replays each question against Live and the draft and compares them', async () => {
        const started = await startCheck(flow() as any, { questions: ['What is the code word?', 'Say it again'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.status).toBe('running')
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('done')
        expect(done.cases.map((c) => [c.live?.text, c.draft?.text, c.same])).toEqual([
            ['MANGO', 'PAPAYA', false],
            ['MANGO', 'PAPAYA', false]
        ])
        expect(done.summary).toMatchObject({ ran: 2, changed: 2, same: 0, errors: 0, liveTokens: 100, draftTokens: 100 })
        expect(done.cases[0].live?.price).toBe('no price')
        expect(done.cases[0].live?.estimatedCostUsd).toBeNull()
        expect(done.draftChanged).toBe(false)
    })

    test('prices each side from the model tokens, and an unknown model is not zero', async () => {
        priceHooks.load = async () => ({
            unit: 'usd_per_million_tokens',
            rateFor(model: string) {
                if (model === 'gpt-4.1-mini') return { inputUsdPerMillion: 0.4, outputUsdPerMillion: 1.6 }
                return null
            }
        })
        replayHooks.run = async ({ flowData }) => ({
            text: wordOf(flowData),
            metrics: [
                JSON.stringify({ model: 'gpt-4.1-mini', promptTokens: 1000, completionTokens: 500, totalTokens: 1500 }),
                JSON.stringify({ model: 'custom-bakery', promptTokens: 100, completionTokens: 50, totalTokens: 150 })
            ]
        })
        const started = await startCheck(flow() as any, { questions: ['How much is a loaf?'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow(), started.id)
        // 1000 * $0.40 / 1,000,000 + 500 * $1.60 / 1,000,000 = $0.0012. custom-bakery is not priced at zero.
        expect(done.cases[0].live).toMatchObject({
            tokens: 1650,
            estimatedCostUsd: 0.0012,
            price: 'partial',
            unpricedModels: ['custom-bakery']
        })
        expect(done.cases[0].draft).toMatchObject({ estimatedCostUsd: 0.0012, price: 'partial' })
        expect(done.summary.liveEstimatedCostUsd).toBe(0.0012)
        expect(done.summary.draftEstimatedCostUsd).toBe(0.0012)
        expect(done.summary.livePrice).toBe('partial')
    })

    test('a chatflow prices the named sink, and an unnamed tracer count is not a second model', async () => {
        priceHooks.load = async () => ({
            unit: 'usd_per_million_tokens',
            rateFor(model: string) {
                if (model === 'gpt-4.1-mini') return { inputUsdPerMillion: 0.4, outputUsdPerMillion: 1.6 }
                return null
            }
        })
        // The tracer's named row is a tokenizer estimate. The unnamed row is the provider count.
        // The lines are what the usage write keeps: 1000 in and 500 out on gpt-4.1-mini.
        replayHooks.run = async ({ flowData }) => ({
            text: wordOf(flowData),
            metrics: [
                JSON.stringify({ model: 'gpt-4.1-mini', promptTokens: 800, completionTokens: 400, totalTokens: 1200 }),
                { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 }
            ],
            lines: [{ model: 'gpt-4.1-mini', inputTokens: 1000, outputTokens: 500 }]
        })
        const started = await startCheck(flow() as any, { questions: ['How much is a loaf?'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.cases[0].live).toMatchObject({
            estimatedCostUsd: 0.0012,
            price: 'known',
            unpricedModels: []
        })
        expect(done.cases[0].draft).toMatchObject({ estimatedCostUsd: 0.0012, price: 'known', unpricedModels: [] })
        expect(done.summary.liveEstimatedCostUsd).toBe(0.0012)
        expect(done.summary.livePrice).toBe('known')
        expect(done.summary.draftPrice).toBe('known')
    })

    test('writes nothing: no chat messages, no state, no Live save', async () => {
        const started = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        expect((await getCheck(flow(), started.id)).status).toBe('done')
        expect(writes.save).not.toHaveBeenCalled()
        expect(writes.insert).not.toHaveBeenCalled()
        expect(writes.update).not.toHaveBeenCalled()
        expect(states.get('flow-1').draftFlowData).toBe(DRAFT)
    })

    test('stops at the token limit and says so', async () => {
        process.env.CUTTLELY_CHECK_CONCURRENCY = '1'
        process.env.CUTTLELY_CHECK_MAX_TOKENS = '1000'
        replayHooks.run = async ({ flowData }) => ({ text: wordOf(flowData), metrics: [JSON.stringify({ totalTokens: 400 })] })
        const started = await startCheck(flow() as any, { questions: ['a', 'b', 'c', 'd'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('tokens')
        expect(done.completed).toBe(1)
        expect(done.cases[1].live).toBeNull()
    })

    test('a failed run is shown as an error, and the check goes on', async () => {
        replayHooks.run = async ({ flowData, question }) => {
            if (question === 'bad' && wordOf(flowData) === 'PAPAYA') throw new Error('Model said no')
            return { text: wordOf(flowData) }
        }
        const started = await startCheck(flow() as any, { questions: ['bad', 'good'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.cases[0].draft).toMatchObject({ text: null, error: 'Model said no', tokens: null })
        expect(done.summary).toMatchObject({ ran: 2, errors: 1, changed: 1 })
    })

    test('Stop ends the check and drops the half-run question', async () => {
        let release: () => void = () => {}
        replayHooks.run = ({ signal }) =>
            new Promise((resolve, reject) => {
                release = () => resolve({ text: 'late' })
                signal.signal.addEventListener('abort', () => reject(new Error('aborted')))
            })
        const started = await startCheck(flow() as any, { questions: ['a', 'b'] }, 'http://x', { caller: { via: 'session' } })
        await new Promise((r) => setTimeout(r, 10))
        const stopping = await stopCheck(flow(), started.id)
        expect(stopping.id).toBe(started.id)
        await settle()
        release()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('stopped')
        expect(done.completed).toBe(0)
    })

    test('a draft saved after the check started is flagged', async () => {
        const started = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: canvas('KIWI'), publishInstantly: false })
        expect((await getCheck(flow(), started.id)).draftChanged).toBe(true)
    })
})

describe('refusals', () => {
    test('bad question lists', async () => {
        for (const questions of [undefined, 'Q', [], [''], [42], ['x'.repeat(2001)], Array.from({ length: 11 }, (_, i) => `q${i}`)]) {
            await expect(startCheck(flow() as any, { questions }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
                statusCode: 400
            })
        }
        await expect(
            startCheck(flow() as any, { questions: ['Q'], includeRiskySteps: 'yes' }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
    })

    test('no draft, a legacy multi-agent flow, an agentflow with a form start, or drafts off', async () => {
        await expect(
            startCheck(flow({ type: 'MULTIAGENT' }) as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 409
        })
        const formStart = flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'formInput') })
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA'), publishInstantly: false })
        await expect(startCheck(formStart as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409,
            message: 'The check asks questions, so it works on agentflows that start with a chat message.'
        })
        states.clear()
        await expect(startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409
        })
    })

    test('risky steps need includeRiskySteps', async () => {
        states.set('flow-1', {
            chatflowId: 'flow-1',
            draftFlowData: canvas('PAPAYA', [
                { id: 'requestsPost_0', data: { name: 'requestsPost', category: 'Tools', label: 'Post the order' } }
            ]),
            publishInstantly: false
        })
        await expect(startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringContaining('Post the order')
        })
        const started = await startCheck(flow() as any, { questions: ['Q'], includeRiskySteps: true }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.includeRiskySteps).toBe(true)
        await settle()
    })

    test('one check at a time per flow, and an unknown check id is 404', async () => {
        replayHooks.run = () => new Promise(() => {})
        await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        await expect(startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409
        })
        await expect(getCheck(flow(), 'nope')).rejects.toMatchObject({ statusCode: 404 })
        checks.clear()
    })
})

describe('agentflows', () => {
    const agentflow = (overrides: any = {}) => flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO'), ...overrides })

    beforeEach(() => {
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA'), publishInstantly: false })
    })

    test('an agentflow that starts with a chat message can be checked; the setup has its questions', async () => {
        messages.push({ content: 'When is the rye ready?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        const setup = await getCheckSetup(agentflow())
        expect(setup.unavailable).toBeNull()
        expect(setup.questions.map((q) => q.text)).toEqual(['When is the rye ready?'])
        expect(setup.riskySteps).toEqual([])
    })

    test('replays Live and the draft and compares the answers, writing nothing', async () => {
        const seen: string[] = []
        replayHooks.run = async ({ flow: f, flowData }) => {
            seen.push(f.type as string)
            return { text: wordOf(flowData), metrics: [{ totalTokens: 21 }] }
        }
        const started = await startCheck(agentflow() as any, { questions: ['When is the rye ready?'] }, 'http://x', {
            caller: { via: 'session' }
        })
        await settle()
        const done = await getCheck(agentflow(), started.id)
        expect(done.status).toBe('done')
        expect(done.cases[0]).toMatchObject({ live: { text: 'MANGO', tokens: 21 }, draft: { text: 'PAPAYA', tokens: 21 }, same: false })
        expect(seen).toEqual(['AGENTFLOW', 'AGENTFLOW'])
        expect(writes.save).not.toHaveBeenCalled()
        expect(writes.insert).not.toHaveBeenCalled()
        expect(writes.update).not.toHaveBeenCalled()
    })

    test('chat-started behavior is unchanged when the flow also has no executions', async () => {
        messages.push({ content: 'When is the rye ready?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        const setup = await getCheckSetup(agentflow())
        expect(setup.replayInputs).toBe(false)
        expect(setup.replaySource).toBeNull()
        expect(setup.questions[0].source).toBeUndefined()
        expect(setup.questions.map((q) => q.text)).toEqual(['When is the rye ready?'])
        const started = await startCheck(agentflow() as any, { questions: ['When is the rye ready?'] }, 'http://x', {
            caller: { via: 'session' }
        })
        await settle()
        expect((await getCheck(agentflow(), started.id)).cases[0].question).toBe('When is the rye ready?')
    })

    test('agentflow steps that act for real need includeRiskySteps', async () => {
        states.set('flow-1', {
            chatflowId: 'flow-1',
            draftFlowData: agentCanvas('PAPAYA', 'chatInput', [
                { id: 'httpAgentflow_0', data: { name: 'httpAgentflow', category: 'Agent Flows', label: 'Send the order' } }
            ]),
            publishInstantly: false
        })
        expect((await getCheckSetup(agentflow())).riskySteps).toEqual([{ id: 'httpAgentflow_0', label: 'Send the order' }])
        await expect(
            startCheck(agentflow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringContaining('Send the order')
        })
    })
})

describe('form, webhook and schedule starts', () => {
    const webhookOutput = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
        webhook: { body, headers: { 'x-bakery': '1' }, query: {}, ...extra }
    })
    const execution = (output: unknown, iso: string, id: string) =>
        executions.push({
            id,
            executionData: JSON.stringify([
                { nodeId: 'startAgentflow_0', nodeLabel: 'Start', data: { name: 'startAgentflow', output }, status: 'FINISHED' }
            ]),
            createdDate: new Date(iso),
            updatedDate: new Date(iso)
        })
    const webhookFlow = () => flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'webhookTrigger') })

    beforeEach(() => {
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'webhookTrigger'), publishInstantly: false })
    })

    test('a webhook-started flow replays the newest distinct recorded payloads and writes nothing', async () => {
        execution(webhookOutput({ event: 'bake', loaf: 'rye' }), '2026-10-08T09:00:00Z', 'older')
        // Same payload, keys in another order: one input, and the newer copy is the one kept.
        execution(
            { webhook: { query: {}, headers: { 'x-bakery': '1' }, body: { loaf: 'rye', event: 'bake' } } },
            '2026-10-08T10:00:00Z',
            'same-payload'
        )
        execution(webhookOutput({ event: 'close' }), '2026-10-08T11:00:00Z', 'newer')
        const seen: string[] = []
        replayHooks.run = async ({ flow: f, question }) => {
            seen.push(`${f.type}:${JSON.parse(question).webhook.body.event}`)
            return { text: 'ok', metrics: [{ totalTokens: 8 }] }
        }
        const setup = await getCheckSetup(webhookFlow())
        expect(setup.unavailable).toBeNull()
        expect(setup.replayInputs).toBe(true)
        expect(setup.replaySource).toBe('webhook')
        expect(setup.pastCount).toBe(2)
        expect(setup.questions.map((q) => JSON.parse(q.text).webhook.body.event)).toEqual(['close', 'bake'])
        expect(setup.questions[0]).toMatchObject({ source: 'webhook', date: '2026-10-08T11:00:00.000Z' })
        expect(setup.questions[1]).toMatchObject({ source: 'webhook', date: '2026-10-08T10:00:00.000Z' })
        const started = await startCheck(webhookFlow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })
        expect(started.cases[0]).toMatchObject({ source: 'webhook', date: '2026-10-08T11:00:00.000Z' })
        expect(started.selection).toMatchObject({ requested: 4, available: 2, used: 2 })
        await settle()
        const done = await getCheck(webhookFlow(), started.id)
        expect(done.status).toBe('done')
        expect(done.cases.map((c) => JSON.parse(c.question).webhook.body.event)).toEqual(['close', 'bake'])
        expect(done.cases[0]).toMatchObject({ live: { text: 'ok' }, draft: { text: 'ok' }, same: true })
        expect(seen.filter((item) => item === 'AGENTFLOW:close')).toHaveLength(2)
        expect(seen.filter((item) => item === 'AGENTFLOW:bake')).toHaveLength(2)
        expect(writes.save).not.toHaveBeenCalled()
        expect(writes.insert).not.toHaveBeenCalled()
        expect(writes.update).not.toHaveBeenCalled()
    })

    test('volatile webhook headers collapse, and the response masks secrets while showing a real difference', async () => {
        const body = { event: 'bake' }
        execution(
            {
                webhook: {
                    body,
                    query: { page: '1' },
                    headers: { 'x-github-event': 'push', date: 'Mon', 'x-request-id': 'req-a', authorization: 'Bearer first-secret' }
                }
            },
            '2026-10-08T09:00:00Z',
            'noisy-old'
        )
        execution(
            {
                webhook: {
                    body,
                    query: { page: '1' },
                    headers: {
                        'x-github-event': 'push',
                        date: 'Tue',
                        'x-request-id': 'req-b',
                        'user-agent': 'Hookshot',
                        authorization: 'Bearer first-secret'
                    }
                }
            },
            '2026-10-08T10:00:00Z',
            'noisy-new'
        )
        execution(
            {
                webhook: {
                    body,
                    query: { page: '2', token: 'query-secret' },
                    headers: { 'x-github-event': 'release', authorization: 'Bearer second-secret' }
                }
            },
            '2026-10-08T11:00:00Z',
            'other-query'
        )
        const setup = await getCheckSetup(webhookFlow())
        expect(setup.pastCount).toBe(2)
        const shown = JSON.stringify(setup.questions)
        for (const secret of ['first-secret', 'second-secret', 'query-secret', 'Hookshot', 'req-a', 'req-b']) {
            expect(shown).not.toContain(secret)
        }
        expect(setup.questions.map((q) => q.preview)).toEqual([
            expect.stringContaining('query {"page":"2","token":"[REDACTED]"}'),
            expect.stringContaining('query {"page":"1"}')
        ])
        expect(setup.questions[0].preview).toContain('authorization: [REDACTED]')
        expect(setup.questions[0].preview).toContain('x-github-event: release')
        const started = await startCheck(webhookFlow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })
        expect(JSON.stringify(started.cases)).not.toContain('second-secret')
        expect(started.cases[0].preview).toContain('x-github-event: release')
        await settle()
    })

    test('a stored form string from a real run is replayed, including a schedule form', async () => {
        execution({ form: 'loaf: millet' }, '2026-10-08T10:00:00Z', 'form-run')
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'formInput'), publishInstantly: false })
        const formFlow = () => flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'formInput') })
        const setup = await getCheckSetup(formFlow())
        expect(setup.pastCount).toBe(1)
        expect(JSON.parse(setup.questions[0].text)).toEqual({ form: { loaf: 'millet' } })
        const started = await startCheck(formFlow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })
        expect(started.cases.map((c) => c.question)).toEqual([setup.questions[0].text])
        await settle()

        executions.length = 0
        execution({ form: 'team: bakery' }, '2026-10-08T11:00:00Z', 'schedule-form')
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'scheduleInput'), publishInstantly: false })
        const scheduleFlow = () => flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'scheduleInput') })
        const schedule = await getCheckSetup(scheduleFlow())
        expect(schedule.pastCount).toBe(1)
        expect(JSON.parse(schedule.questions[0].text)).toEqual({ form: { team: 'bakery' } })
    })

    test('rows that share one timestamp are paged without repeats or gaps', async () => {
        const stamp = '2026-10-08T10:00:00Z'
        for (let i = 1; i <= 60; i++) {
            const id = `e-${String(i).padStart(2, '0')}`
            execution(webhookOutput({ event: id }), stamp, id)
        }
        const setup = await getCheckSetup(webhookFlow())
        expect(setup.pastCount).toBe(60)
        expect(setup.pastTruncated).toBe(false)
        const events = setup.questions.map((q) => JSON.parse(q.text).webhook.body.event)
        expect(new Set(events).size).toBe(60)
        expect(events.slice(0, 3)).toEqual(['e-60', 'e-59', 'e-58'])
        expect(events[59]).toBe('e-01')
    })

    test('two calls that differ only by Authorization are one recorded input', async () => {
        const body = { event: 'bake', loaf: 'rye' }
        const stored = (id: string, iso: string) =>
            execution(
                {
                    webhook: {
                        body,
                        query: {},
                        // The webhook route stores Authorization as this placeholder before the execution is saved.
                        headers: { authorization: '[REDACTED]', 'content-type': 'application/json' }
                    }
                },
                iso,
                id
            )
        stored('auth-older', '2026-10-08T09:00:00Z')
        stored('auth-newer', '2026-10-08T10:00:00Z')
        const setup = await getCheckSetup(webhookFlow())
        expect(setup.pastCount).toBe(1)
        expect(setup.questions[0].preview).toBe('{"event":"bake","loaf":"rye"}')
        expect(setup.questions[0].preview).not.toContain('authorization')
        expect(JSON.stringify(setup.questions)).not.toContain('Bearer')
    })

    test('a kept non-sensitive header still splits two deliveries that share a body', async () => {
        const body = { event: 'bake', loaf: 'rye' }
        const stored = (oven: string, iso: string, id: string) =>
            execution(
                {
                    webhook: {
                        body,
                        query: {},
                        headers: { authorization: '[REDACTED]', 'x-bakery': oven }
                    }
                },
                iso,
                id
            )
        stored('oven-a', '2026-10-08T09:00:00Z', 'oven-a')
        stored('oven-b', '2026-10-08T10:00:00Z', 'oven-b')
        const setup = await getCheckSetup(webhookFlow())
        expect(setup.pastCount).toBe(2)
        expect(setup.questions.map((q) => q.preview)).toEqual([
            '{"event":"bake","loaf":"rye"} headers x-bakery: oven-b',
            '{"event":"bake","loaf":"rye"} headers x-bakery: oven-a'
        ])
        expect(JSON.stringify(setup.questions)).not.toContain('Bearer')
    })

    test('questions sent with count are refused for a webhook start', async () => {
        execution(webhookOutput({ event: 'bake' }), '2026-10-08T10:00:00Z', 'one')
        await expect(
            startCheck(webhookFlow() as any, { count: 4, questions: ['hello'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'Questions are not used for a form, webhook or schedule start. Send count on its own.'
        })
    })

    test('no past executions names how to create one, and does not refuse the flow', async () => {
        const starts = [
            ['webhookTrigger', 'webhook', 'No past runs exist yet. Call the webhook once, then check again.'],
            ['formInput', 'form', 'No past runs exist yet. Submit the form once, then check again.'],
            ['scheduleInput', 'schedule', 'No past runs exist yet. Wait for the schedule, or trigger it once, then check again.']
        ] as const
        for (const [start, source, message] of starts) {
            checks.clear()
            states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', start), publishInstantly: false })
            const row = flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', start) })
            const setup = await getCheckSetup(row)
            expect(setup.unavailable).toBeNull()
            expect(setup.replayInputs).toBe(true)
            expect(setup.replaySource).toBe(source)
            expect(setup.questions).toEqual([])
            await expect(startCheck(row as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
                statusCode: 400,
                message
            })
        }
    })

    test('a risky step on a webhook-started flow is blocked the same way as a chat-started flow', async () => {
        execution(webhookOutput({ event: 'bake' }), '2026-10-08T10:00:00Z', 'one')
        states.set('flow-1', {
            chatflowId: 'flow-1',
            draftFlowData: agentCanvas('PAPAYA', 'webhookTrigger', [
                { id: 'httpAgentflow_0', data: { name: 'httpAgentflow', category: 'Agent Flows', label: 'Send the order' } }
            ]),
            publishInstantly: false
        })
        expect((await getCheckSetup(webhookFlow())).riskySteps).toEqual([{ id: 'httpAgentflow_0', label: 'Send the order' }])
        let ran = false
        replayHooks.run = async () => {
            ran = true
            return { text: 'should-not-run' }
        }
        await expect(startCheck(webhookFlow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringContaining('Send the order')
        })
        expect(ran).toBe(false)
        replayHooks.run = async ({ flowData }) => ({ text: wordOf(flowData), metrics: [JSON.stringify({ totalTokens: 50 })] })
        const started = await startCheck(webhookFlow() as any, { count: 4, includeRiskySteps: true }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.includeRiskySteps).toBe(true)
        await settle()
        expect((await getCheck(webhookFlow(), started.id)).status).toBe('done')
    })
})

describe('a version from Dev as the candidate (Promote)', () => {
    const FROM_DEV = canvas('KIWI')
    const candidate = (overrides: any = {}) => ({ key: 'flow-1:promote', canvas: FROM_DEV, unavailable: null, ...overrides })

    test('replays each question against Live and the version from Dev, in a check of its own beside a draft check', async () => {
        const draftCheck = await startCheck(flow(), { questions: ['code word?'] }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const started = await startCheck(flow(), { questions: ['code word?'] }, 'http://x', {
            caller: { via: 'session' },
            given: candidate()
        })
        for (let i = 0; i < 200 && checks.get('flow-1:promote')?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 5))
        const done = await getCheck(flow(), started.id, candidate())
        expect(done.cases[0]).toMatchObject({ live: { text: 'MANGO' }, draft: { text: 'KIWI' }, same: false })
        expect(done.draftChanged).toBe(false)
        // The draft check is still there, under the flow's own key.
        expect((await getCheck(flow(), draftCheck.id)).cases[0].draft?.text).toBe('PAPAYA')
        await expect(getCheck(flow(), draftCheck.id, candidate())).rejects.toMatchObject({ statusCode: 404 })
        expect(writes.save).not.toHaveBeenCalled()
    })

    test('runs with drafts off, and says why it cannot run', async () => {
        draftsOn = false
        expect((await getCheckSetup(flow(), candidate())).unavailable).toBeNull()
        const missing = candidate({ canvas: null, unavailable: { code: 'credentials', message: 'Add the missing credentials first.' } })
        expect((await getCheckSetup(flow(), missing)).unavailable?.code).toBe('credentials')
        await expect(
            startCheck(flow(), { questions: ['q'] }, 'http://x', { caller: { via: 'session' }, given: missing })
        ).rejects.toMatchObject({ statusCode: 409 })
        expect((await getCheckSetup(flow({ type: 'MULTIAGENT' }), candidate())).unavailable?.code).toBe('type')
        expect((await getCheckSetup(flow({ type: 'MULTIAGENT' }), candidate())).unavailable?.message).toBe(
            'The check works on chatflows and agentflows.'
        )
    })

    test('a webhook-started flow replays executions recorded on this server', async () => {
        const live = agentCanvas('MANGO', 'webhookTrigger')
        const fromDev = agentCanvas('KIWI', 'webhookTrigger')
        executions.push({
            id: 'prod-run',
            executionData: JSON.stringify([
                {
                    nodeId: 'startAgentflow_0',
                    data: {
                        name: 'startAgentflow',
                        output: {
                            webhook: { body: { event: 'bake', loaf: 'rye' }, headers: { authorization: 'Bearer sekret' }, query: {} }
                        }
                    }
                }
            ]),
            createdDate: new Date('2026-10-08T11:00:00Z'),
            updatedDate: new Date('2026-10-08T11:00:00Z')
        })
        const row = flow({ type: 'AGENTFLOW', flowData: live, workspaceId: 'team-a' })
        const incoming = candidate({ canvas: fromDev })
        const wheres: Array<[string, unknown]> = []
        const previous = queryBuilder.andWhere
        queryBuilder.andWhere = (clause: string, params: unknown) => {
            wheres.push([clause, params])
            return queryBuilder
        }
        try {
            const setup = await getCheckSetup(row, incoming)
            expect(wheres).toEqual(
                expect.arrayContaining([
                    ['execution.agentflowId = :agentflowId', { agentflowId: 'flow-1' }],
                    ['execution.workspaceId = :workspaceId', { workspaceId: 'team-a' }]
                ])
            )
            expect(setup.unavailable).toBeNull()
            expect(setup.replayInputs).toBe(true)
            expect(setup.replaySource).toBe('webhook')
            expect(setup.questions).toHaveLength(1)
            expect(setup.questions[0]).toMatchObject({ source: 'webhook', date: '2026-10-08T11:00:00.000Z' })
            expect(setup.questions[0].text).toContain('authorization":"[REDACTED]"')
            expect(JSON.stringify(setup.questions)).not.toContain('sekret')
            const started = await startCheck(row as any, { count: 4 }, 'http://x', { caller: { via: 'session' }, given: incoming })
            expect(started.cases[0]).toMatchObject({ source: 'webhook', date: '2026-10-08T11:00:00.000Z' })
            await settle('flow-1:promote')
            const done = await getCheck(row, started.id, incoming)
            expect(done.status).toBe('done')
            expect(done.cases[0]).toMatchObject({ live: { text: 'MANGO' }, draft: { text: 'KIWI' }, same: false, source: 'webhook' })
        } finally {
            queryBuilder.andWhere = previous
        }
    })

    test('a webhook-started flow with no executions on this server says how to call the webhook', async () => {
        const live = agentCanvas('MANGO', 'webhookTrigger')
        const fromDev = agentCanvas('KIWI', 'webhookTrigger')
        const row = flow({ type: 'AGENTFLOW', flowData: live })
        const incoming = candidate({ canvas: fromDev })
        const setup = await getCheckSetup(row, incoming)
        expect(setup.unavailable).toBeNull()
        expect(setup.replayInputs).toBe(true)
        expect(setup.replaySource).toBe('webhook')
        expect(setup.questions).toEqual([])
        await expect(
            startCheck(row as any, { count: 4 }, 'http://x', { caller: { via: 'session' }, given: incoming })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'No past runs exist yet. Call the webhook once, then check again.'
        })
    })

    test('a chat-started agentflow still replays questions when promoted, and ignores executions', async () => {
        messages.push({ content: 'When is the rye ready?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null, id: 'q1' })
        executions.push({
            id: 'ignored',
            executionData: JSON.stringify([
                { nodeId: 'startAgentflow_0', data: { name: 'startAgentflow', output: { webhook: { body: { event: 'bake' } } } } }
            ]),
            createdDate: new Date('2026-10-08T11:00:00Z'),
            updatedDate: new Date('2026-10-08T11:00:00Z')
        })
        const row = flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'chatInput') })
        const incoming = candidate({ canvas: agentCanvas('KIWI', 'chatInput') })
        const setup = await getCheckSetup(row, incoming)
        expect(setup.replayInputs).toBe(false)
        expect(setup.replaySource).toBeNull()
        expect(setup.questions.map((q) => q.text)).toEqual(['When is the rye ready?'])
        expect(setup.questions[0].source).toBeUndefined()
        expect(JSON.stringify(setup.questions)).not.toContain('bake')
    })
})

const asked = (text: string, iso: string, id: string, fileUploads: string | null = null) =>
    messages.push({ content: text, createdDate: new Date(iso), fileUploads, id })

describe('count', () => {
    test('picks the newest distinct questions, drops repeats, and clamps the count', async () => {
        asked('  Newest ', '2026-10-08T12:00:00Z', '4')
        asked('newest', '2026-10-08T11:00:00Z', '3')
        asked('Middle', '2026-10-08T10:00:00Z', '2')
        asked('Oldest', '2026-10-08T09:00:00Z', '1')
        asked('With a file', '2026-10-08T13:00:00Z', '5', '[{"name":"a.pdf"}]')
        const started = await startCheck(flow() as any, { count: 2 }, 'http://x', { caller: { via: 'session' } })
        expect(started.selection).toEqual({ requested: 2, available: 3, used: 2, truncated: false })
        expect(started.cases.map((c) => c.question)).toEqual(['Newest', 'Middle'])
        await settle()
        checks.clear()
        const again = await startCheck(flow() as any, { count: 2 }, 'http://x', { caller: { via: 'session' } })
        expect(again.cases.map((c) => c.question)).toEqual(['Newest', 'Middle'])
        await settle()
        checks.clear()
        const wide = await startCheck(flow() as any, { count: 250 }, 'http://x', { caller: { via: 'session' } })
        expect(wide.selection).toMatchObject({ requested: 100, available: 3, used: 3 })
        expect(wide.cases.map((c) => c.question)).toEqual(['Newest', 'Middle', 'Oldest'])
        await settle()
        checks.clear()
        const narrow = await startCheck(flow() as any, { count: 0 }, 'http://x', { caller: { via: 'session' } })
        expect(narrow.selection).toMatchObject({ requested: 1, used: 1 })
        expect(narrow.cases.map((c) => c.question)).toEqual(['Newest'])
    })

    test('a missing count still uses the question list, capped at 10', async () => {
        await expect(startCheck(flow() as any, { count: 4.5 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400
        })
        await expect(startCheck(flow() as any, { count: '4' }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400
        })
        await expect(startCheck(flow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400,
            message: 'No past questions to compare. Add a question to check.'
        })
        await expect(
            startCheck(flow() as any, { questions: Array.from({ length: 11 }, (_, i) => `q${i}`) }, 'http://x', {
                caller: { via: 'session' }
            })
        ).rejects.toMatchObject({ statusCode: 400 })
    })

    test('extra questions are added after the past ones, and one failure does not stop the rest', async () => {
        asked('From history', '2026-10-08T10:00:00Z', '1')
        replayHooks.run = async ({ question }) => {
            if (question === 'Added') throw new Error('Model said no')
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 4 })] }
        }
        const started = await startCheck(flow() as any, { count: 4, questions: ['Added', 'added'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.cases.map((c) => c.question)).toEqual(['From history', 'Added'])
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('done')
        expect(done.cases[1].draft).toMatchObject({ error: 'Model said no' })
        expect(done.cases[0].same).toBe(true)
        expect(done.summary.ran).toBe(2)
    })

    test('pages the history until it has enough different questions', async () => {
        for (let i = 0; i < 200; i++) asked('same question', new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), `s${i}`)
        asked('the other one', '2026-10-09T00:00:00Z', 'other')
        const setup = await getCheckSetup(flow())
        expect(setup.pastCount).toBe(2)
        expect(setup.pastTruncated).toBe(false)
        expect(setup.questions.map((q) => q.text)).toEqual(['same question', 'the other one'])
    })

    test('says when the scan stopped before the history ended', async () => {
        for (let i = 0; i < 2000; i++) asked('same question', new Date(Date.UTC(2026, 0, 1) + i).toISOString(), `s${i}`)
        const setup = await getCheckSetup(flow())
        expect(setup.pastCount).toBe(1)
        expect(setup.pastTruncated).toBe(true)
    })

    test('stops the message scan at the scan cap, including a short last page', async () => {
        process.env.CUTTLELY_CHECK_SCAN_CAP = '500'
        resetRuntimeLimitsForTests()
        const takes: number[] = []
        const take = queryBuilder.take
        queryBuilder.take = (n: number) => {
            takes.push(n)
            return take(n)
        }
        try {
            for (let i = 0; i < 600; i++) asked('same question', new Date(Date.UTC(2026, 0, 1) + i).toISOString(), `s${i}`)
            const setup = await getCheckSetup(flow())
            expect(takes).toEqual([200, 200, 100])
            expect(setup.pastCount).toBe(1)
            expect(setup.pastTruncated).toBe(true)
        } finally {
            queryBuilder.take = take
            delete process.env.CUTTLELY_CHECK_SCAN_CAP
            resetRuntimeLimitsForTests()
        }
    })

    test('runs a few questions at a time, and Stop keeps the ones that finished', async () => {
        process.env.CUTTLELY_CHECK_CONCURRENCY = '2'
        let active = 0
        let maxActive = 0
        const gate: { release: () => void } = { release: () => {} }
        asked('q1', '2026-10-08T12:00:00Z', '4')
        asked('q2', '2026-10-08T11:00:00Z', '3')
        asked('q3', '2026-10-08T10:00:00Z', '2')
        asked('q4', '2026-10-08T09:00:00Z', '1')
        replayHooks.run = ({ question, signal }) => {
            active += 1
            maxActive = Math.max(maxActive, active)
            if (question === 'q1') {
                active -= 1
                return Promise.resolve({ text: 'done', metrics: [JSON.stringify({ totalTokens: 3 })] })
            }
            return new Promise((resolve, reject) => {
                const finish = () => {
                    active -= 1
                    resolve({ text: 'later' })
                }
                gate.release = finish
                signal.signal.addEventListener('abort', () => {
                    active -= 1
                    reject(new Error('aborted'))
                })
            })
        }
        const started = await startCheck(flow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })
        await new Promise((r) => setTimeout(r, 30))
        expect(maxActive).toBeLessThanOrEqual(2)
        await stopCheck(flow(), started.id)
        await settle()
        gate.release()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('stopped')
        expect(done.cases[0]).toMatchObject({ question: 'q1', live: { text: 'done' }, draft: { text: 'done' } })
        expect(done.completed).toBe(1)
        expect(done.cases.filter((c) => c.question !== 'q1').every((c) => c.live === null && c.draft === null)).toBe(true)
    })
})

const saveEvaluator = (id: string, type: string, config: object, workspaceId = 'team-a', name = id) => {
    evaluatorRows.set(id, {
        id,
        name,
        type,
        config: JSON.stringify(config),
        workspaceId,
        createdDate: new Date('2026-10-01T00:00:00Z'),
        updatedDate: new Date('2026-10-01T00:00:00Z')
    })
}

describe('a dataset and evaluators', () => {
    const modelCanvas = (word: string) =>
        JSON.stringify({
            nodes: [
                {
                    id: 'chatOpenAI_0',
                    data: {
                        name: 'chatOpenAI',
                        category: 'Chat Models',
                        label: word,
                        credential: 'cred-team-a',
                        inputs: { modelName: 'gpt-test' }
                    }
                }
            ],
            edges: []
        })

    beforeEach(() => {
        datasets.set('ds-1', { id: 'ds-1', name: 'Bakery questions', workspaceId: 'team-a' })
        datasetRows.push(
            { id: 'r2', datasetId: 'ds-1', input: 'Second?', output: 'two', sequenceNo: 2 },
            { id: 'r1', datasetId: 'ds-1', input: 'First?', output: 'one', sequenceNo: 1 },
            { id: 'r3', datasetId: 'ds-1', input: 'First?', output: 'one again', sequenceNo: 3 },
            { id: 'r4', datasetId: 'ds-1', input: '   ', output: 'blank', sequenceNo: 0 }
        )
    })

    test('replays dataset rows in sequence order, and keeps the expected answer', async () => {
        const started = await startCheck(flow() as any, { datasetId: 'ds-1' }, 'http://x', { caller: { via: 'session' } })
        expect(started.selection).toBeNull()
        expect(started.cases.map((c) => [c.question, c.expected])).toEqual([
            ['First?', 'one'],
            ['Second?', 'two'],
            ['First?', 'one again']
        ])
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.cases.map((c) => c.live?.text)).toEqual(['MANGO', 'MANGO', 'MANGO'])
        expect(done.cases[0].live?.scores).toBeUndefined()
        expect(done.summary.scores).toBeUndefined()
        expect(writes.save).not.toHaveBeenCalled()
        expect(writes.insert).not.toHaveBeenCalled()
        expect(writes.update).not.toHaveBeenCalled()
    })

    test('reports a draft verdict against the threshold, and refuses a threshold that is not 0 to 100', async () => {
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', threshold: 0 }, 'http://x', { caller: { via: 'session' } })
        expect(started.verdict).toBeNull()
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.verdict).toEqual({ result: 'failed', threshold: 0, passed: 0, failed: 0, errored: 0, passRate: null })
        expect(recordPublishGateResult).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'flow-1' }),
            expect.objectContaining({ threshold: 0, verdict: 'failed', datasetId: 'ds-1' })
        )
        const stored = JSON.stringify((recordPublishGateResult.mock.calls.at(-1) as unknown[] | undefined)?.[1])
        expect(stored).not.toContain('First?')
        expect(stored).not.toContain('"one"')
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1', threshold: 101 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1', threshold: -1 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({ statusCode: 400 })
        await expect(
            startCheck(flow() as any, { questions: ['Hi'], threshold: 80 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'threshold is only used with a dataset.'
        })
    })

    test('a failed gate write clears the stored result and fails the check', async () => {
        recordPublishGateResult.mockRejectedValueOnce(new Error('disk full'))
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', threshold: 0 }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const failed = await getCheck(flow(), started.id)
        expect(failed.status).toBe('failed')
        expect(failed.error).toBe('The test set result could not be saved.')
        expect(failed.error).not.toContain('disk full')
        expect(failed.verdict).toBeNull()
        expect(clearPublishGateResult).toHaveBeenCalledWith(expect.objectContaining({ id: 'flow-1' }))
        expect(recordPublishGateResult).toHaveBeenCalled()
        expect(noteGateCheck).toHaveBeenCalledWith('flow-1', started.id)
    })

    test('a failed gate write still fails the check when clearing the old pass also throws', async () => {
        recordPublishGateResult.mockRejectedValueOnce(new Error('disk full'))
        clearPublishGateResult.mockRejectedValueOnce(new Error('still full'))
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', threshold: 0 }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const failed = await getCheck(flow(), started.id)
        expect(failed.status).toBe('failed')
        expect(failed.error).toBe('The test set result could not be saved.')
        expect(failed.error).not.toContain('still full')
        expect(noteGateCheck).toHaveBeenCalledWith('flow-1', started.id)
        expect(clearPublishGateResult).toHaveBeenCalledWith(expect.objectContaining({ id: 'flow-1' }))
    })

    test('a check that does not match the gate is ignored and does not note a failed save', async () => {
        recordPublishGateResult.mockResolvedValueOnce('ignored')
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', threshold: 0 }, 'http://x', { caller: { via: 'session' } })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.status).toBe('done')
        expect(noteGateCheck).not.toHaveBeenCalled()
        expect(clearGateCheckNote).not.toHaveBeenCalled()
    })

    test('a dataset check matches the passing test set only when the settings are the same', async () => {
        const current = states.get('flow-1')
        states.set('flow-1', {
            ...current,
            publishGate: true,
            publishGateDatasetId: 'ds-1',
            publishGateEvaluatorIds: '[]',
            publishGateThreshold: 0
        })
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', threshold: 0 }, 'http://x', { caller: { via: 'session' } })
        const setup = await getCheckSetup(flow() as any)
        expect(setup.check?.id).toBe(started.id)
        expect(setup.check?.matchesPublishGate).toBe(true)
        states.get('flow-1').publishGateDatasetId = 'ds-other'
        expect((await getCheckSetup(flow() as any)).check?.matchesPublishGate).toBe(false)
    })

    test('a write during scoring cannot pair a pass with the new test set hash', async () => {
        datasetRows.length = 0
        datasetRows.push({ id: 'r1', datasetId: 'ds-1', input: 'First?', output: 'one', sequenceNo: 1 })
        saveEvaluator('text-1', 'text', { operator: 'ContainsAny', value: 'mango' })
        const before = await currentTestSetHash('ds-1', ['text-1'], 'team-a')
        replayHooks.run = async () => {
            datasetRows[0].output = 'changed-after-the-score-started'
            evaluatorRows.get('text-1').config = JSON.stringify({ operator: 'ContainsAny', value: 'nope' })
            return { text: 'mango pie', metrics: [JSON.stringify({ totalTokens: 50 })] }
        }
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', evaluatorIds: ['text-1'], threshold: 100 }, 'http://x', {
            caller: { via: 'session' }
        })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.verdict?.result).toBe('passed')
        const stored = (recordPublishGateResult.mock.calls.at(-1) as unknown[] | undefined)?.[1] as { contentHash?: string }
        const after = await currentTestSetHash('ds-1', ['text-1'], 'team-a')
        expect(after).not.toBe(before)
        expect(stored.contentHash).toBe(before)
        expect(stored.contentHash).not.toBe(after)
    })

    test('scores text, json, numeric and llm evaluators, and an errored answer is Error', async () => {
        saveEvaluator('text-1', 'text', { operator: 'ContainsAny', value: 'mango' }, 'team-a', 'Mentions mango')
        saveEvaluator('json-1', 'json', { operator: 'IsValidJSON' }, 'team-a', 'Valid JSON')
        saveEvaluator('num-1', 'numeric', { operator: 'greaterThan', measure: 'totalTokens', value: '10' }, 'team-a', 'Enough tokens')
        saveEvaluator('llm-1', 'llm', { prompt: 'Grade {actualOutput} against {expectedOutput}', outputSchema: [] }, 'team-a', 'Graded')
        const graded: any[] = []
        scoreHooks.gradeLlm = async (data, actual) => {
            graded.push({
                workspaceId: data.workspaceId,
                credentialId: data.llmConfig.credentialId,
                question: data.input,
                expected: data.expectedOutput,
                actual: actual[0]
            })
            return [{ pass: String(actual[0]).startsWith('{') }]
        }
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: modelCanvas('PAPAYA'), publishInstantly: false })
        replayHooks.run = async ({ flowData }) => ({
            text: flowData.includes('MANGO') ? 'mango {"ok":true}' : '{"ok":true}',
            metrics: [JSON.stringify({ totalTokens: 50 })]
        })
        const started = await startCheck(
            flow({ flowData: modelCanvas('MANGO') }) as any,
            { datasetId: 'ds-1', evaluatorIds: ['llm-1', 'text-1', 'json-1', 'num-1', 'text-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: modelCanvas('MANGO') }), started.id)
        const live = done.cases[0].live?.scores || []
        const draft = done.cases[0].draft?.scores || []
        expect(live.map((score) => score.name)).toEqual(['Graded', 'Mentions mango', 'Valid JSON', 'Enough tokens'])
        expect(live.map((score) => score.result)).toEqual(['Fail', 'Pass', 'Fail', 'Pass'])
        expect(draft.map((score) => score.result)).toEqual(['Pass', 'Fail', 'Pass', 'Pass'])
        expect(done.summary.scores?.live).toEqual({ passed: 6, failed: 6, errored: 0, passRate: 50 })
        expect(done.summary.scores?.draft).toEqual({ passed: 9, failed: 3, errored: 0, passRate: 75 })
        expect(done.verdict).toMatchObject({ result: 'failed', threshold: 100, passRate: 75, passed: 9, failed: 3, errored: 0 })
        expect(graded[0]).toMatchObject({ workspaceId: 'team-a', credentialId: 'cred-team-a', question: 'First?', expected: 'one' })
        expect(writes.save).not.toHaveBeenCalled()

        checks.clear()
        replayHooks.run = async () => {
            throw new Error('Model said no')
        }
        const failed = await startCheck(
            flow({ flowData: modelCanvas('MANGO') }) as any,
            { datasetId: 'ds-1', evaluatorIds: ['text-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const errored = await getCheck(flow({ flowData: modelCanvas('MANGO') }), failed.id)
        expect(errored.cases[0].draft?.error).toBe('Model said no')
        expect(errored.cases[0].draft?.scores).toEqual([{ id: 'text-1', name: 'Mentions mango', result: 'Error' }])
        expect(errored.summary.scores?.draft?.errored).toBe(3)
        expect(errored.summary.scores?.draft?.failed).toBe(0)
    })

    test('a row with no expected answer scores model evaluators as Error and still runs the others', async () => {
        datasets.set('ds-empty', { id: 'ds-empty', name: 'Needs answers', workspaceId: 'team-a' })
        datasetRows.push(
            { id: 'filled', datasetId: 'ds-empty', input: 'Where is the rye?', output: 'In the back.', sequenceNo: 0 },
            { id: 'blank', datasetId: 'ds-empty', input: 'Why was the loaf late?', output: '', sequenceNo: 1 }
        )
        saveEvaluator('text-1', 'text', { operator: 'ContainsAny', value: 'mango' }, 'team-a', 'Mentions mango')
        saveEvaluator('num-1', 'numeric', { operator: 'greaterThan', measure: 'totalTokens', value: '10' }, 'team-a', 'Enough tokens')
        saveEvaluator('llm-1', 'llm', { prompt: 'Grade {actualOutput} against {expectedOutput}', outputSchema: [] }, 'team-a', 'Graded')
        const graded: Array<{ question: string }> = []
        scoreHooks.gradeLlm = async (data) => {
            graded.push({ question: data.input })
            return [{ pass: true }]
        }
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: modelCanvas('PAPAYA'), publishInstantly: false })
        const started = await startCheck(
            flow({ flowData: modelCanvas('MANGO') }) as any,
            { datasetId: 'ds-empty', evaluatorIds: ['llm-1', 'text-1', 'num-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: modelCanvas('MANGO') }), started.id)
        expect(done.cases.map((item) => item.expected)).toEqual(['In the back.', ''])
        expect(done.cases[0].live?.scores?.map((score) => score.result)).toEqual(['Pass', 'Pass', 'Pass'])
        expect(done.cases[1].live?.scores).toEqual([
            { id: 'llm-1', name: 'Graded', result: 'Error', message: NEEDS_EXPECTED_ANSWER },
            { id: 'text-1', name: 'Mentions mango', result: 'Pass' },
            { id: 'num-1', name: 'Enough tokens', result: 'Pass' }
        ])
        expect(done.cases[1].draft?.scores?.map((score) => score.result)).toEqual(['Error', 'Fail', 'Pass'])
        expect(graded.map((item) => item.question)).toEqual(['Where is the rye?', 'Where is the rye?'])
        expect(writes.save).not.toHaveBeenCalled()
    })

    test('a dataset or evaluator from another workspace is 404 and starts nothing', async () => {
        datasets.set('ds-b', { id: 'ds-b', workspaceId: 'team-b' })
        saveEvaluator('ev-b', 'text', { operator: 'ContainsAny', value: 'x' }, 'team-b')
        await expect(startCheck(flow() as any, { datasetId: 'ds-b' }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 404,
            message: 'Dataset ds-b not found'
        })
        await expect(startCheck(flow() as any, { datasetId: 'missing' }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject(
            { statusCode: 404 }
        )
        await expect(
            startCheck(flow() as any, { questions: ['Hi'], evaluatorIds: ['ev-b'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 404,
            message: 'Evaluator ev-b not found'
        })
        await expect(
            startCheck(flow() as any, { questions: ['Hi'], evaluatorIds: ['missing'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 404
        })
        expect(checks.size).toBe(0)
        expect(writes.save).not.toHaveBeenCalled()
    })

    test('mixing a dataset with questions, count, or questionIds is 400, and so is a non-chat start', async () => {
        const alone = {
            statusCode: 400,
            message: 'Send a datasetId on its own. Do not send questions, count, or questionIds with it.'
        }
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1', questions: ['Hi'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject(alone)
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1', count: 4 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject(alone)
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1', questionIds: ['chat:1'] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject(alone)
        datasets.set('empty', { id: 'empty', workspaceId: 'team-a' })
        datasetRows.push({ id: 'long', datasetId: 'empty', input: 'x'.repeat(2001), output: 'no', sequenceNo: 1 })
        await expect(startCheck(flow() as any, { datasetId: 'empty' }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400,
            message: 'This dataset has no questions the check can ask.'
        })
        await expect(startCheck(flow() as any, { datasetId: '' }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400
        })
        await expect(
            startCheck(flow() as any, { questions: ['Hi'], evaluatorIds: 'text-1' }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'formInput'), publishInstantly: false })
        await expect(
            startCheck(
                flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'webhookTrigger') }) as any,
                { datasetId: 'ds-1' },
                'http://x',
                { caller: { via: 'session' } }
            )
        ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('webhook') })
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: agentCanvas('PAPAYA', 'scheduleInput'), publishInstantly: false })
        await expect(
            startCheck(
                flow({ type: 'AGENTFLOW', flowData: agentCanvas('MANGO', 'scheduleInput') }) as any,
                { datasetId: 'ds-1' },
                'http://x',
                { caller: { via: 'session' } }
            )
        ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('schedule') })
        expect(checks.size).toBe(0)
    })

    test('an abort during dataset loading leaves no check running', async () => {
        let dropped = false
        datasetHooks.onLoad = () => {
            dropped = true
        }
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1' }, 'http://x', { caller: { via: 'session' }, watch: { closed: () => dropped } })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'The check was cancelled before it started.'
        })
        expect(checks.get('flow-1')).toBeUndefined()
        datasetHooks.onLoad = null
        const again = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        expect(again.status).toBe('running')
        expect(checks.get('flow-1')?.status).toBe('running')
    })

    test('an aborted dataset load does not stop a check already running on this flow', async () => {
        replayHooks.run = () => new Promise(() => {})
        const dialog = await startCheck(flow() as any, { questions: ['Keep this'] }, 'http://x', { caller: { via: 'session' } })
        let dropped = false
        datasetHooks.onLoad = () => {
            dropped = true
        }
        await expect(
            startCheck(flow() as any, { datasetId: 'ds-1' }, 'http://x', { caller: { via: 'session' }, watch: { closed: () => dropped } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
        expect(checks.get('flow-1')?.id).toBe(dialog.id)
        expect(checks.get('flow-1')?.status).toBe('running')
        expect(checks.get('flow-1')?.stopRequested).toBe(false)
    })

    test('a disconnect after a dataset record is stored stops that record', async () => {
        const started = await startCheck(flow() as any, { datasetId: 'ds-1' }, 'http://x', {
            caller: { via: 'session' },
            watch: {
                closed: () => Boolean(checks.get('flow-1'))
            }
        })
        expect(started.status).toBe('stopped')
        expect(checks.get('flow-1')?.status).toBe('stopped')
        const again = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        expect(again.status).toBe('running')
    })

    test('a count request is unchanged: no expected answer and no scores', async () => {
        asked('From history', '2026-10-08T10:00:00Z', '1')
        const started = await startCheck(flow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' } })
        expect(started.cases.map((c) => c.question)).toEqual(['From history'])
        expect(started.cases[0].expected).toBeNull()
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.cases[0].live?.scores).toBeUndefined()
        expect(done.summary.scores).toBeUndefined()
        expect(done.summary).toMatchObject({ ran: 1, same: 0, changed: 1 })
    })

    test('a viewer without dataset or evaluator permission sees no row inputs, expected outputs, or evaluator names', async () => {
        saveEvaluator('text-1', 'text', { operator: 'ContainsAny', value: 'mango' }, 'team-a', 'Mentions mango')
        replayHooks.run = async () => ({ text: 'mango', metrics: [JSON.stringify({ totalTokens: 4 })] })
        const started = await startCheck(flow() as any, { datasetId: 'ds-1', evaluatorIds: ['text-1'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.cases[0].question).toBe('First?')
        expect(started.cases[0].expected).toBe('one')
        await settle()
        const hidden = { datasets: false, evaluators: false }
        const read = await getCheck(flow(), started.id, undefined, hidden)
        const setup = await getCheckSetup(flow(), undefined, hidden)
        const body = JSON.stringify({ read, check: setup.check })
        expect(body).not.toContain('First?')
        expect(body).not.toContain('Second?')
        expect(body).not.toContain('"one"')
        expect(body).not.toContain('Mentions mango')
        expect(body).not.toContain('text-1')
        expect(read.cases[0].question).toBe('')
        expect(read.cases[0].expected).toBeNull()
        expect(read.cases[0].live?.scores?.[0]).toEqual({ result: 'Pass' })
        expect(setup.check?.cases[0].question).toBe('')
        const shown = { datasets: true, evaluators: true }
        const full = await getCheck(flow(), started.id, undefined, shown)
        const fullSetup = await getCheckSetup(flow(), undefined, shown)
        expect(full.cases.map((item) => [item.question, item.expected])).toEqual([
            ['First?', 'one'],
            ['Second?', 'two'],
            ['First?', 'one again']
        ])
        expect(full.cases[0].live?.scores?.[0]).toEqual({ id: 'text-1', name: 'Mentions mango', result: 'Pass' })
        expect(fullSetup.check?.cases[0].question).toBe('First?')
        expect(fullSetup.check?.cases[0].expected).toBe('one')
    })

    test('a recent question stays visible without dataset permission', async () => {
        const started = await startCheck(flow() as any, { questions: ['What time do you open?'] }, 'http://x', {
            caller: { via: 'session' }
        })
        await settle()
        const read = await getCheck(flow(), started.id, undefined, { datasets: false, evaluators: false })
        expect(read.cases[0].question).toBe('What time do you open?')
        expect(read.cases[0].expected).toBeNull()
    })
})

describe('a start the client abandons', () => {
    const originalGetMany = queryBuilder.getMany
    const page = () => {
        const start = queryState.skip || 0
        const end = queryState.take == null ? undefined : start + queryState.take
        return messages.slice(start, end)
    }
    afterEach(() => {
        queryBuilder.getMany = originalGetMany
    })

    test('an abort during the question scan leaves no check running', async () => {
        messages.push({ content: 'What time do you open?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        let dropped = false
        queryBuilder.getMany = async () => {
            dropped = true
            return page()
        }
        await expect(
            startCheck(flow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' }, watch: { closed: () => dropped } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
        expect(checks.get('flow-1')).toBeUndefined()
        queryBuilder.getMany = originalGetMany
        const again = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        expect(again.status).toBe('running')
        expect(checks.get('flow-1')?.status).toBe('running')
    })

    test('an aborted start does not stop a check the dialog already started on this flow', async () => {
        replayHooks.run = () => new Promise(() => {})
        const dialog = await startCheck(flow() as any, { questions: ['Keep this'] }, 'http://x', { caller: { via: 'session' } })
        messages.push({ content: 'What time do you open?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        let dropped = false
        queryBuilder.getMany = async () => {
            dropped = true
            return page()
        }
        await expect(
            startCheck(flow() as any, { count: 4 }, 'http://x', { caller: { via: 'session' }, watch: { closed: () => dropped } })
        ).rejects.toMatchObject({
            statusCode: 400
        })
        expect(checks.get('flow-1')?.id).toBe(dialog.id)
        expect(checks.get('flow-1')?.status).toBe('running')
        expect(checks.get('flow-1')?.stopRequested).toBe(false)
    })

    test('a disconnect after the record is stored stops that record and leaves another flow running', async () => {
        states.set('flow-2', { chatflowId: 'flow-2', draftFlowData: DRAFT, publishInstantly: false })
        replayHooks.run = () => new Promise(() => {})
        const other = await startCheck(flow({ id: 'flow-2' }) as any, { questions: ['Stay'] }, 'http://x', { caller: { via: 'session' } })
        messages.push({ content: 'What time do you open?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        queryBuilder.getMany = async () => page()
        const started = await startCheck(flow() as any, { count: 4 }, 'http://x', {
            caller: { via: 'session' },
            watch: {
                closed: () => Boolean(checks.get('flow-1'))
            }
        })
        expect(started.id).not.toBe(other.id)
        expect(checks.get('flow-1')?.status).toBe('stopped')
        expect(checks.get('flow-2')?.id).toBe(other.id)
        expect(checks.get('flow-2')?.status).toBe('running')
        expect(checks.get('flow-2')?.stopRequested).toBe(false)
        const again = await startCheck(flow() as any, { questions: ['Q'] }, 'http://x', { caller: { via: 'session' } })
        expect(again.status).toBe('running')
    })
})

const gradedCanvas = (word: string) =>
    JSON.stringify({
        nodes: [
            {
                id: 'chatOpenAI_0',
                data: {
                    name: 'chatOpenAI',
                    category: 'Chat Models',
                    label: word,
                    credential: 'cred-team-a',
                    inputs: { modelName: 'gpt-test' }
                }
            }
        ],
        edges: []
    })

describe('grading limits', () => {
    beforeEach(() => {
        saveEvaluator('llm-1', 'llm', { prompt: 'Grade {actualOutput}', outputSchema: [] }, 'team-a', 'Graded')
        states.set('flow-1', { chatflowId: 'flow-1', draftFlowData: gradedCanvas('PAPAYA'), publishInstantly: false })
    })

    test('a missing prompt, completion, or total token count scores Error, not Fail', async () => {
        saveEvaluator('prompt', 'numeric', { operator: 'lessThan', measure: 'promptTokens', value: '5' }, 'team-a', 'Prompt')
        saveEvaluator('completion', 'numeric', { operator: 'lessThan', measure: 'completionTokens', value: '5' }, 'team-a', 'Completion')
        saveEvaluator('total', 'numeric', { operator: 'lessThan', measure: 'totalTokens', value: '5' }, 'team-a', 'Total')
        saveEvaluator('length', 'numeric', { operator: 'greaterThan', measure: 'responseLength', value: '1' }, 'team-a', 'Length')
        replayHooks.run = async () => ({ text: 'ok', metrics: [JSON.stringify({ totalTokens: 50 })] })
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q'], evaluatorIds: ['prompt', 'completion', 'total', 'length'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(done.cases[0].live?.scores?.map((score) => score.result)).toEqual(['Error', 'Error', 'Fail', 'Pass'])
        expect(done.summary.scores?.live).toMatchObject({ failed: 1, errored: 2 })

        checks.clear()
        replayHooks.run = async () => ({ text: 'ok', metrics: [] })
        const missing = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q'], evaluatorIds: ['total'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const noTotal = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), missing.id)
        expect(noTotal.cases[0].draft?.scores).toEqual([{ id: 'total', name: 'Total', result: 'Error' }])
        expect(noTotal.summary.scores?.draft).toMatchObject({ failed: 0, errored: 1 })
    })

    test('Stop during grading ends the check as stopped', async () => {
        scoreHooks.gradeLlm = () => new Promise(() => undefined)
        replayHooks.run = async () => ({ text: 'ok', metrics: [JSON.stringify({ totalTokens: 4 })] })
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q'], evaluatorIds: ['llm-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await new Promise((resolve) => setTimeout(resolve, 30))
        await stopCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        await settle()
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('stopped')
        const again = await startCheck(flow({ flowData: gradedCanvas('MANGO') }) as any, { questions: ['Next'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(again.status).toBe('running')
    })

    test('a grader that never resolves times out and frees the check', async () => {
        process.env.CUTTLELY_CHECK_MAX_SECONDS = '10'
        // Timers run on the monotonic clock and the deadline is in Date.now() time, so the grader's timer can fire
        // while Date.now() is still short of the deadline (millisecond rounding, a wall clock step). Running
        // Date.now() ahead only while that timer is armed makes it fire early every time.
        const realNow = Date.now.bind(Date)
        let skew = 0
        const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + skew)
        scoreHooks.gradeLlm = () => {
            skew = 0
            return new Promise(() => undefined)
        }
        replayHooks.run = async () => {
            skew = 50
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 4 })] }
        }
        let done
        try {
            const started = await startCheck(
                flow({ flowData: gradedCanvas('MANGO') }) as any,
                { questions: ['Q'], evaluatorIds: ['llm-1'] },
                'http://x',
                { caller: { via: 'session' } }
            )
            for (let i = 0; i < 160 && checks.get('flow-1')?.status === 'running'; i++)
                await new Promise((resolve) => setTimeout(resolve, 250))
            done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        } finally {
            nowSpy.mockRestore()
        }
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('time')
        scoreHooks.gradeLlm = null
        const again = await startCheck(flow({ flowData: gradedCanvas('MANGO') }) as any, { questions: ['Next'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(again.status).toBe('running')
    }, 60000)

    // Pulls the deadline in to 600 ms after the first answer, and runs Date.now() 300 ms ahead while the grader
    // timer for the chosen side is armed. That timer then fires at the deadline while Date.now() is short of it.
    async function cutOffEarly(cut: 'live' | 'draft', input: Record<string, unknown>) {
        const realNow = Date.now.bind(Date)
        let skew = 0
        const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + skew)
        const asked: string[] = []
        replayHooks.run = async ({ flowData }) => {
            const side = flowData.includes('MANGO') ? 'live' : 'draft'
            asked.push(side)
            const record = checks.get('flow-1') as any
            if (asked.length === 1) record.startedAt = realNow() - record.limits.maxSeconds * 1000 + 600
            if (side === cut) skew = 300
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 4 })] }
        }
        scoreHooks.gradeLlm = async () => {
            if (skew === 0) return [{ pass: true }]
            skew = 0
            return new Promise(() => undefined)
        }
        try {
            const started = await startCheck(flow({ flowData: gradedCanvas('MANGO') }) as any, input, 'http://x', {
                caller: { via: 'session' }
            })
            for (let i = 0; i < 300 && checks.get('flow-1')?.status === 'running'; i++) await new Promise((r) => setTimeout(r, 10))
            const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
            return { started, done, asked }
        } finally {
            nowSpy.mockRestore()
        }
    }

    test('a Live grader cut off at the deadline stops the check before the draft runs', async () => {
        const { done, asked } = await cutOffEarly('live', { questions: ['Q'], evaluatorIds: ['llm-1'] })
        expect(asked).toEqual(['live'])
        expect(done.cases[0].live).toBeNull()
        expect(done.cases[0].draft).toBeNull()
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('time')
    })

    test('the last question cut off at the deadline ends the check stopped for time, not done', async () => {
        const { done, asked } = await cutOffEarly('draft', { questions: ['Q'], evaluatorIds: ['llm-1'] })
        expect(asked).toEqual(['live', 'draft'])
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('time')
    })

    test('a dataset check whose last question is cut off at the deadline stores no publish gate result', async () => {
        datasets.set('ds-1', { id: 'ds-1', name: 'Bakery questions', workspaceId: 'team-a' })
        datasetRows.push({ id: 'r1', datasetId: 'ds-1', input: 'First?', output: 'one', sequenceNo: 1 })
        const { started, done, asked } = await cutOffEarly('draft', { datasetId: 'ds-1', evaluatorIds: ['llm-1'], threshold: 0 })
        expect(asked).toEqual(['live', 'draft'])
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('time')
        const forThisCheck = (mock: jest.Mock) => mock.mock.calls.filter((call) => call[1]?.checkId === started.id)
        expect(forThisCheck(settlePublishGateCheck)).toEqual([])
        expect(forThisCheck(recordPublishGateResult)).toEqual([])
    })

    test('grader tokens push the check over the cap before the next question', async () => {
        process.env.CUTTLELY_CHECK_MAX_TOKENS = '1000'
        process.env.CUTTLELY_CHECK_CONCURRENCY = '1'
        const asked: string[] = []
        replayHooks.run = async ({ question }) => {
            asked.push(question)
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 600 })] }
        }
        scoreHooks.gradeLlm = async () => ({ grades: [{ pass: true }], tokens: 500 })
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q1', 'Q2'], evaluatorIds: ['llm-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('tokens')
        expect(asked).toEqual(['Q1'])
    })

    test('a grader that reports usage only via estimatedTokenUsage still hits the token cap', async () => {
        process.env.CUTTLELY_CHECK_MAX_TOKENS = '1000'
        process.env.CUTTLELY_CHECK_CONCURRENCY = '1'
        const asked: string[] = []
        replayHooks.run = async ({ question }) => {
            asked.push(question)
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 600 })] }
        }
        scoreHooks.gradeLlm = async () => {
            let tokens = 0
            noteGraderTokens({ llmOutput: { estimatedTokenUsage: { totalTokens: 500 } } }, (count) => {
                tokens += count
            })
            return { grades: [{ pass: true }], tokens }
        }
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q1', 'Q2'], evaluatorIds: ['llm-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('tokens')
        expect(asked).toEqual(['Q1'])
    })

    test('a grading model that cannot start leaves the other scores', async () => {
        saveEvaluator('text-1', 'text', { operator: 'ContainsAny', value: 'ok' }, 'team-a', 'Contains ok')
        saveEvaluator('num-1', 'numeric', { operator: 'greaterThan', measure: 'totalTokens', value: '1' }, 'team-a', 'Has tokens')
        scoreHooks.gradeLlm = async () => {
            throw new Error('Error creating LLM')
        }
        replayHooks.run = async () => ({ text: 'ok', metrics: [JSON.stringify({ totalTokens: 20 })] })
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q'], evaluatorIds: ['text-1', 'llm-1', 'num-1'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        await settle()
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(done.cases[0].live?.scores).toEqual([
            { id: 'text-1', name: 'Contains ok', result: 'Pass' },
            { id: 'llm-1', name: 'Graded', result: 'Error', message: 'The grading model could not be started.' },
            { id: 'num-1', name: 'Has tokens', result: 'Pass' }
        ])
        expect(done.cases[0].draft?.scores?.[1].message).toBe('The grading model could not be started.')
        expect(done.status).toBe('done')
    })

    test('a per-grade abort keeps the first evaluator usage and the cap stops the next question', async () => {
        process.env.CUTTLELY_CHECK_MAX_TOKENS = '1000'
        process.env.CUTTLELY_CHECK_CONCURRENCY = '1'
        saveEvaluator('llm-2', 'llm', { prompt: 'Grade {actualOutput}', outputSchema: [] }, 'team-a', 'Second')
        const asked: string[] = []
        const startedEvaluators: string[] = []
        replayHooks.run = async ({ question }) => {
            asked.push(question)
            return { text: 'ok', metrics: [JSON.stringify({ totalTokens: 600 })] }
        }
        scoreHooks.gradeLlm = async (_data, _actual, _errors, map, run) => {
            for (const item of map) {
                if (run.signal.aborted) break
                startedEvaluators.push(item.evaluatorId)
                if (startedEvaluators.length === 1) {
                    run.addTokens?.(500)
                    continue
                }
                await new Promise((_resolve, reject) => {
                    if (run.signal.aborted) {
                        reject(new Error('aborted'))
                        return
                    }
                    run.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
                })
            }
            return { grades: [], tokens: null }
        }
        const started = await startCheck(
            flow({ flowData: gradedCanvas('MANGO') }) as any,
            { questions: ['Q1', 'Q2'], evaluatorIds: ['llm-1', 'llm-2'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        for (let i = 0; i < 80 && checks.get('flow-1')?.status === 'running'; i++) await new Promise((resolve) => setTimeout(resolve, 1000))
        const done = await getCheck(flow({ flowData: gradedCanvas('MANGO') }), started.id)
        expect(startedEvaluators).toEqual(['llm-1', 'llm-2'])
        expect(done.status).toBe('stopped')
        expect(done.stopReason).toBe('tokens')
        expect(asked).toEqual(['Q1'])
    }, 90000)
})

describe('hand-picked questions', () => {
    const ID_A = '11111111-1111-4111-8111-111111111111'
    const ID_B = '22222222-2222-4222-8222-222222222222'
    const asked = (id: string, content: string, extra: Record<string, unknown> = {}) => ({
        id,
        content,
        createdDate: new Date('2026-10-08T10:00:00.000Z'),
        fileUploads: null,
        chatType: 'INTERNAL',
        role: 'userMessage',
        chatflowid: 'flow-1',
        ...extra
    })

    test('runs picked ids in order, then typed questions, and leaves the old shape alone', async () => {
        historyHooks.loadUserMessages = async () => [asked(ID_B, 'beta loaf'), asked(ID_A, 'alpha loaf')]
        const ran: string[] = []
        replayHooks.run = async ({ question, flowData }) => {
            ran.push(question)
            return { text: wordOf(flowData), metrics: [JSON.stringify({ totalTokens: 50 })] }
        }
        const started = await startCheck(
            flow() as any,
            { questionIds: [`chat:${ID_B}`, `chat:${ID_A}`], questions: ['gamma loaf'] },
            'http://x',
            { caller: { via: 'session' } }
        )
        expect(started.cases.map((item) => item.question)).toEqual(['beta loaf', 'alpha loaf', 'gamma loaf'])
        expect(started.skipped).toEqual({ count: 0, ids: [] })
        expect(started.selection).toBeNull()
        await settle()
        // Two questions run at once, and each question runs on Live and on the draft.
        // The first time each question is asked is the picked order.
        expect(ran.filter((question, index) => ran.indexOf(question) === index)).toEqual(['beta loaf', 'alpha loaf', 'gamma loaf'])

        historyHooks.loadUserMessages = null
        messages.push({ content: 'When is the rye ready?', createdDate: new Date('2026-10-08T10:00:00Z'), fileUploads: null })
        const listed = await startCheck(flow() as any, { questions: ['When is the rye ready?'] }, 'http://x', {
            caller: { via: 'session' }
        })
        await settle()
        const counted = await startCheck(flow({ id: 'flow-1' }) as any, { count: 1 }, 'http://x', { caller: { via: 'session' } })
        expect(listed.skipped).toBeUndefined()
        expect(counted.skipped).toBeUndefined()
        expect(Object.keys(listed)).not.toContain('skipped')
        expect(listed.cases[0].question).toBe('When is the rye ready?')
    })

    test('drops an id deleted before the run and reports it without the question', async () => {
        let reads = 0
        historyHooks.loadUserMessages = async () => {
            reads += 1
            const both = [asked(ID_A, 'alpha loaf'), asked(ID_B, 'beta loaf')]
            return reads === 1 ? both : [both[0]]
        }
        const started = await startCheck(flow() as any, { questionIds: [`chat:${ID_A}`, `chat:${ID_B}`] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(started.cases.map((item) => item.question)).toEqual(['alpha loaf'])
        expect(started.skipped).toEqual({ count: 1, ids: [`chat:${ID_B}`] })
        expect(JSON.stringify(started.skipped)).not.toContain('beta loaf')
    })

    test('refuses file messages, foreign ids, duplicates, both count and ids, and a list past the cap', async () => {
        const secret = 'file question secret loaf'
        historyHooks.loadUserMessages = async () => [
            asked(ID_A, secret, { fileUploads: '[{"name":"/tmp/secret-scan.pdf"}]' }),
            asked(ID_B, 'foreign loaf', { chatflowid: 'flow-other' })
        ]
        const refused = await startCheck(flow() as any, { questionIds: [`chat:${ID_A}`] }, 'http://x', {
            caller: { via: 'session' }
        }).catch((error) => error)
        expect(refused).toBeInstanceOf(BadQuestionIdsError)
        expect(refused).toMatchObject({ badCount: 1, message: 'CHECK_BAD_QUESTION_IDS' })
        expect(`${refused.message} ${JSON.stringify(refused)}`).not.toContain(secret)
        expect(`${refused.message} ${JSON.stringify(refused)}`).not.toContain('secret-scan')
        const foreign = await startCheck(flow() as any, { questionIds: [`chat:${ID_B}`] }, 'http://x', {
            caller: { via: 'session' }
        }).catch((error) => error)
        expect(foreign).toMatchObject({ badCount: 1 })
        expect(`${foreign.message} ${JSON.stringify(foreign)}`).not.toContain('foreign loaf')
        await expect(
            startCheck(flow() as any, { questionIds: [`chat:${ID_A}`, `chat:${ID_A}`] }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'questionIds must be unique.'
        })
        await expect(
            startCheck(flow() as any, { questionIds: [`chat:${ID_A}`], count: 4 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'Send questionIds or count, not both.'
        })
        const plain = await startCheck(flow() as any, { questionIds: null, questions: ['A null list is absent'] }, 'http://x', {
            caller: { via: 'session' }
        })
        expect(plain.cases.map((item) => item.question)).toEqual(['A null list is absent'])
        const many = Array.from({ length: 100 }, (_, index) => {
            const id = `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`
            return { id, text: `loaf ${index}` }
        })
        historyHooks.loadUserMessages = async () => many.map((item) => asked(item.id, item.text))
        await expect(
            startCheck(flow() as any, { questionIds: many.map((item) => `chat:${item.id}`), questions: ['extra rye secret'] }, 'http://x', {
                caller: { via: 'session' }
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'The check runs at most 100 questions.' })
        process.env.CUTTLELY_CHECK_COUNT_MAX = '2'
        process.env.CUTTLELY_CHECK_COUNT_DEFAULT = '2'
        resetRuntimeLimitsForTests()
        const third = '44444444-4444-4444-8444-444444444444'
        await expect(
            startCheck(flow() as any, { questionIds: [`chat:${ID_A}`, `chat:${ID_B}`, `chat:${third}`] }, 'http://x', {
                caller: { via: 'session' }
            })
        ).rejects.toMatchObject({ statusCode: 400, message: 'questionIds must list 1 to 2 ids.' })
        delete process.env.CUTTLELY_CHECK_COUNT_MAX
        delete process.env.CUTTLELY_CHECK_COUNT_DEFAULT
        resetRuntimeLimitsForTests()
        await expect(
            startCheck(flow({ type: 'HARNESS', name: 'bakery' }) as any, { questionIds: [`turn:${ID_A}`] }, 'http://x', {
                caller: { via: 'session' }
            })
        ).rejects.toMatchObject({
            statusCode: 409
        })
        process.env.CUTTLELY_CHECK_COUNT_MAX = '40'
        resetRuntimeLimitsForTests()
        try {
            await expect(
                startCheck(flow() as any, { questionIds: Array.from({ length: 41 }, () => `chat:${ID_A}`) }, 'http://x', {
                    caller: { via: 'session' }
                })
            ).rejects.toMatchObject({
                statusCode: 400,
                message: 'questionIds must list 1 to 40 ids.'
            })
            process.env.CUTTLELY_CHECK_COUNT_MAX = '200'
            resetRuntimeLimitsForTests()
            const ids = Array.from({ length: 101 }, (_, index) => `55555555-5555-4555-8555-${String(index).padStart(12, '0')}`)
            historyHooks.loadUserMessages = async () => ids.map((id, index) => asked(id, `loaf ${index}`))
            const started = await startCheck(flow() as any, { questionIds: ids.map((id) => `chat:${id}`) }, 'http://x', {
                caller: { via: 'session' }
            })
            expect(started.cases).toHaveLength(101)
            await settle()
            checks.clear()
            await expect(
                startCheck(
                    flow() as any,
                    {
                        questionIds: Array.from(
                            { length: 201 },
                            (_, index) => `chat:66666666-6666-4666-8666-${String(index).padStart(12, '0')}`
                        )
                    },
                    'http://x',
                    { caller: { via: 'session' } }
                )
            ).rejects.toMatchObject({
                statusCode: 400,
                message: 'questionIds must list 1 to 200 ids.'
            })
        } finally {
            delete process.env.CUTTLELY_CHECK_COUNT_MAX
            resetRuntimeLimitsForTests()
        }
    })

    test('an empty id list runs typed questions up to the question cap, and the older list stays at 10', async () => {
        const typed = Array.from({ length: 11 }, (_, index) => `typed loaf ${index}`)
        replayHooks.run = async () => ({ text: 'ok', metrics: [] })
        const started = await startCheck(flow() as any, { questionIds: [], questions: typed }, 'http://x', { caller: { via: 'session' } })
        expect(started.cases.map((item) => item.question)).toEqual(typed)
        expect(started.skipped).toEqual({ count: 0, ids: [] })
        await expect(startCheck(flow() as any, { questions: typed }, 'http://x', { caller: { via: 'session' } })).rejects.toMatchObject({
            statusCode: 400,
            message: 'The check runs at most 10 questions.'
        })
        await expect(
            startCheck(flow() as any, { questionIds: [], count: 4 }, 'http://x', { caller: { via: 'session' } })
        ).rejects.toMatchObject({
            statusCode: 400,
            code: 'CHECK_QUESTION_IDS_EXCLUSIVE'
        })
        await settle()
        checks.clear()
        const { harnessCheckHooks, harnessReplayHooks } = await import('./harness')
        harnessCheckHooks.inWorkspace = async () => true
        harnessReplayHooks.run = async () => ({ text: 'ok' })
        try {
            const harnessTyped = await startCheck(
                flow({ type: 'HARNESS', name: 'bakery' }) as any,
                { questionIds: [], questions: ['one loaf'] },
                'http://x',
                { caller: { via: 'session' } }
            )
            expect(harnessTyped.cases.map((item) => item.question)).toEqual(['one loaf'])
            expect(harnessTyped.skipped).toBeUndefined()
            await expect(
                startCheck(flow({ type: 'HARNESS', name: 'bakery' }) as any, { questionIds: [`turn:${ID_A}`] }, 'http://x', {
                    caller: { via: 'session' }
                })
            ).rejects.toMatchObject({
                statusCode: 409,
                message: 'Choosing questions by id is not available for this flow yet.'
            })
        } finally {
            harnessCheckHooks.inWorkspace = null
            harnessReplayHooks.run = null
        }
    })
})

describe('a chatflow replay', () => {
    test('runs each side through executeFlow for the caller that started the check', async () => {
        replayHooks.run = null
        mockExecuteFlow.mockImplementation(async ({ chatflow }: { chatflow: { flowData: string } }) => ({
            text: wordOf(chatflow.flowData)
        }))
        const keyCaller = { via: 'api_key' as const, apiKeyId: 'key-1', harnesses: ['bakery'] }
        const started = await startCheck(flow(), { questions: ['Hi'] }, 'http://127.0.0.1', { caller: keyCaller })
        await settle()
        const done = await getCheck(flow(), started.id)
        expect(done.cases[0]).toMatchObject({ live: { error: null }, draft: { error: null } })
        expect(mockExecuteFlow).toHaveBeenCalledTimes(2)
        for (const [params] of mockExecuteFlow.mock.calls) expect(params.harnessCaller).toEqual(keyCaller)
    })
})

const mockPortableParts = realParts(['startAgentflow', 'directReplyAgentflow'])

describe('restricted Anchor checks', () => {
    const caller = { via: 'api_key' as const, apiKeyId: 'tester', harnesses: [] }
    const target = flow({ type: 'AGENTFLOW', flowData: '{"nodes":[],"edges":[]}', apiAccessMode: 'private', isPublic: false })
    const template = fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
    const expected = JSON.parse(template).nodes[1].data.inputs.directReplyMessage
    const run = jest.fn()
    const portable = {
        draftHash: 'hash:' + template,
        firstPublication: true,
        datasetId: 'approved',
        evaluatorId: 'static',
        contentHash: '',
        claim: jest.fn(),
        recheck: jest.fn(),
        settle: jest.fn()
    }
    const start = () => startCheck(target, {}, 'http://x', { caller, portable })
    const read = async (id: string) => {
        await settle()
        return getPortableCheck(target, id, caller.apiKeyId)
    }
    const refreshHash = async () => {
        portable.contentHash = (await currentTestSetHash('approved', ['static'], 'team-a'))!
    }

    beforeEach(async () => {
        states.get(target.id).draftFlowData = template
        datasets.set('approved', { id: 'approved', workspaceId: 'team-a' })
        datasetRows.push({ id: 'one', datasetId: 'approved', input: 'Hello?', output: expected, sequenceNo: 1 })
        saveEvaluator('static', 'text', { operator: 'StartsWith', value: expected })
        await refreshHash()
        run.mockReset().mockResolvedValue({ text: expected })
        replayHooks.run = run
        for (const callback of [portable.claim, portable.recheck, portable.settle]) callback.mockReset().mockResolvedValue(undefined)
    })

    test('only the reauthorized candidate can execute while the shell stays unpublished', async () => {
        const shell = { ...target, cliUnpublished: true, deployed: false }
        await expect(startCheck(shell, {}, 'http://x', { caller })).rejects.toMatchObject({ statusCode: 409 })
        expect(run).not.toHaveBeenCalled()
        const { id } = await startCheck(shell, {}, 'http://x', { caller, portable })
        await read(id)
        expect(run).toHaveBeenCalledTimes(1)
        expect(portable.recheck.mock.invocationCallOrder[0]).toBeLessThan(run.mock.invocationCallOrder[0])
        expect(run.mock.calls[0][0].flowData).toBe(template)
        expect(run.mock.calls[0][0].flow.cliUnpublished).toBeFalsy()
        expect(shell.cliUnpublished).toBe(true)
    })

    test('a first publication replays only the draft and awaits its own complete verdict', async () => {
        let release!: () => void
        portable.settle.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve
                })
        )
        const started = await start()
        expect(started.cases).toEqual([])
        for (let i = 0; i < 100 && !release; i++) await new Promise((resolve) => setTimeout(resolve, 5))
        expect(portable.claim).toHaveBeenCalledWith(started.id)
        expect(portable.claim.mock.invocationCallOrder[0]).toBeLessThan(run.mock.invocationCallOrder[0])
        expect(portable.recheck).toHaveBeenCalledTimes(2)
        expect(run).toHaveBeenCalledTimes(1)
        expect(run).toHaveBeenCalledWith(expect.objectContaining({ flowData: template, question: 'Hello?' }))
        expect(portable.settle).toHaveBeenCalledWith(
            expect.objectContaining({
                checkId: started.id,
                draftHash: portable.draftHash,
                contentHash: portable.contentHash,
                datasetId: 'approved',
                evaluatorIds: ['static'],
                threshold: 100,
                total: 1,
                passed: 1,
                failed: 0,
                errored: 0,
                verdict: 'passed'
            })
        )
        expect((await getPortableCheck(target, started.id, caller.apiKeyId)).status).toBe('running')
        await expect(stopPortableCheck(target, started.id, caller.apiKeyId)).rejects.toMatchObject({ statusCode: 409 })
        release()
        expect(await read(started.id)).toMatchObject({ status: 'done', liveEmpty: true, cases: [], verdict: { result: 'passed' } })
        expect(settlePublishGateCheck).not.toHaveBeenCalled()
        states.get(target.id).draftFlowData = 'changed'
        expect(await read(started.id)).toMatchObject({ draftChanged: true, verdict: null })
    })

    test('a caller cannot select questions, settings, runtime options, a candidate or a session in restricted mode', async () => {
        for (const body of [{ questions: ['client question'] }, { datasetId: 'approved' }, { includeRiskySteps: true }, { threshold: 0 }])
            await expect(startCheck(target, body, 'http://x', { caller, portable })).rejects.toMatchObject({ statusCode: 400 })
        await expect(
            startCheck(target, {}, 'http://x', { caller, portable, given: { key: 'other', canvas: template } })
        ).rejects.toMatchObject({ statusCode: 400 })
        await expect(startCheck(target, {}, 'http://x', { caller: { via: 'session' }, portable })).rejects.toMatchObject({
            statusCode: 403
        })
        expect(checks.size).toBe(0)
    })

    test('the gate refuses stale, unsafe, misbound or nonportable inputs before claiming', async () => {
        for (const other of [{ draftHash: 'changed' }, { firstPublication: false }, { contentHash: '0'.repeat(64) }])
            await expect(startCheck(target, {}, 'http://x', { caller, portable: { ...portable, ...other } })).rejects.toThrow()
        for (const change of [
            { flowData: '{}' },
            { isPublic: true },
            { apiConfig: '{}' },
            { chatbotConfig: '{"postProcessing":{}}' },
            { apiAccessMode: 'public' },
            { flowData: agentCanvas('Live') }
        ])
            await expect(startCheck({ ...target, ...change }, {}, 'http://x', { caller, portable })).rejects.toThrow()
        const unsafe = agentCanvas('Model')
        states.get(target.id).draftFlowData = unsafe
        await expect(
            startCheck(target, {}, 'http://x', { caller, portable: { ...portable, draftHash: 'hash:' + unsafe } })
        ).rejects.toThrow()
        expect(portable.claim).not.toHaveBeenCalled()
        expect(run).not.toHaveBeenCalled()
    })

    test('skipping, clipping and non-static grading are forbidden even if the comparison hash matches', async () => {
        for (const change of [
            { needsExpectedAnswer: true },
            { input: ' ' },
            { input: 'x'.repeat(2001) },
            { output: '' },
            { output: 'a'.repeat(4001) },
            { output: 'other' }
        ]) {
            datasetRows.push({ ...datasetRows[0], id: 'two', ...change })
            await refreshHash()
            await expect(start()).rejects.toThrow()
            datasetRows.pop()
        }
        for (const type of ['llm', 'text']) {
            saveEvaluator('static', type, { operator: 'ContainsAny', value: expected })
            await refreshHash()
            await expect(start()).rejects.toThrow()
        }
        expect(portable.claim).not.toHaveBeenCalled()
        expect(run).not.toHaveBeenCalled()
    })

    test('prefix matches and execution errors cannot pass a gated run', async () => {
        datasetRows.push({ ...datasetRows[0], id: 'two', sequenceNo: 2 })
        await refreshHash()
        run.mockResolvedValueOnce({ text: expected + ' extra' }).mockRejectedValueOnce(new Error('failure'))
        const done = await read((await start()).id)
        expect(done.verdict).toMatchObject({ result: 'failed', failed: 1, errored: 1 })
        expect(portable.settle).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'failed', total: 2, failed: 1, errored: 1 }))
    })

    test('an aborted replay cannot pass even if it returns an answer', async () => {
        replayHooks.run = async ({ signal }) => {
            signal.abort()
            return { text: expected }
        }
        const done = await read((await start()).id)
        expect(done.verdict).toMatchObject({ result: 'failed', errored: 1 })
        expect(portable.settle).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'failed', errored: 1 }))
    })

    test('only the initiating principal in this workspace can see or stop a check', async () => {
        let release!: () => void
        portable.recheck.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve
                })
        )
        const { id } = await start()
        expect((await getCheckSetup(target)).check).toBeNull()
        for (const action of [
            getCheck(target, id),
            stopCheck(target, id),
            getPortableCheck(target, id, 'other'),
            stopPortableCheck(target, id, 'other'),
            getPortableCheck({ ...target, workspaceId: 'other' }, id, caller.apiKeyId)
        ])
            await expect(action).rejects.toMatchObject({ statusCode: 404 })
        await stopPortableCheck(target, id, caller.apiKeyId)
        release()
        expect((await read(id)).status).toBe('stopped')
        expect(run).not.toHaveBeenCalled()
        expect(portable.settle).not.toHaveBeenCalled()
    })

    test('a rejected claim, recheck or settlement never yields a pass or uses legacy persistence', async () => {
        portable.claim.mockRejectedValueOnce(new Error('lost claim'))
        await expect(start()).rejects.toThrow('lost claim')
        portable.recheck.mockRejectedValueOnce(new Error('revoked'))
        expect(await read((await start()).id)).toMatchObject({ status: 'failed', verdict: null })
        expect(run).not.toHaveBeenCalled()
        portable.recheck.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('gate changed'))
        expect(await read((await start()).id)).toMatchObject({ status: 'failed', verdict: null })
        expect(portable.settle).not.toHaveBeenCalled()
        portable.settle.mockRejectedValueOnce(new Error('lost race'))
        expect(await read((await start()).id)).toMatchObject({ status: 'failed', verdict: null })
        expect(settlePublishGateCheck).not.toHaveBeenCalled()
    })

    test('an existing Live canvas is validated and reauthorized separately from the draft', async () => {
        const live = { ...target, flowData: template }
        const options = { caller, portable: { ...portable, firstPublication: false } }
        run.mockResolvedValueOnce({ text: 'old answer' })
        const { id } = await startCheck(live, {}, 'http://x', options)
        expect(await read(id)).toMatchObject({ status: 'done', liveEmpty: false, verdict: { result: 'passed' } })
        expect(portable.recheck).toHaveBeenCalledTimes(3)
        expect(run).toHaveBeenCalledTimes(2)
        run.mockRejectedValueOnce(new Error('failure'))
        expect(await read((await startCheck(live, {}, 'http://x', options)).id)).toMatchObject({ status: 'failed', verdict: null })
        expect(portable.settle).toHaveBeenCalledTimes(1)
    })
})

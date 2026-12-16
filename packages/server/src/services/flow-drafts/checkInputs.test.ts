jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { DataSource } from 'typeorm'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { Dataset } from '../../database/entities/Dataset'
import { DatasetRow } from '../../database/entities/DatasetRow'
import { Evaluator } from '../../database/entities/Evaluator'
import { loadTestSet } from '../flow-check/score'
import { compareCountMax } from '../flow-check/compare'
import { loadCheckInputs, loadProjectInputs } from './checkInputs'

let mockDb: DataSource
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: mockDb }) }))

const flow = { id: 'flow', workspaceId: 'team', type: 'AGENTFLOW' } as ChatFlow
const state = {
    chatflowId: flow.id,
    workspaceId: flow.workspaceId,
    publishInstantly: false,
    publishGate: true,
    publishGateThreshold: 100,
    publishGateDatasetId: 'set',
    publishGateEvaluatorIds: '["evaluator"]'
} as FlowVersionState
const row = { datasetId: 'set', input: 'private question', output: 'private answer', sequenceNo: 1 }
const config = JSON.stringify({ operator: 'StartsWith', value: row.output })
const load = (gate: Partial<FlowVersionState> = {}, target: Partial<ChatFlow> = {}, publication = false) =>
    mockDb.transaction((manager) => loadCheckInputs(manager, { ...flow, ...target }, { ...state, ...gate }, publication))
beforeEach(async () => {
    mockDb = await new DataSource({
        type: 'sqlite',
        database: ':memory:',
        entities: [Dataset, DatasetRow, Evaluator],
        synchronize: true
    }).initialize()
    await mockDb.getRepository(Dataset).insert({ id: 'set', name: 'Synthetic', description: 'Test', workspaceId: 'team' })
    await mockDb.getRepository(Evaluator).insert({ id: 'evaluator', type: 'text', name: 'Constant', config, workspaceId: 'team' })
    await mockDb.getRepository(DatasetRow).insert([
        { id: 'case-2', ...row },
        { id: 'case-1', ...row, input: 'First' }
    ])
})
afterEach(async () => {
    await mockDb.destroy()
})

it('pins every case in Anchor order, returns no answers and keeps a read-only snapshot stable', async () => {
    const result = await load()
    const scored = await loadTestSet('set', ['evaluator'], 'team', result.contentHash)
    expect(result).toEqual({
        datasetId: 'set',
        evaluatorId: 'evaluator',
        contentHash: scored.contentHash,
        dependencyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        total: 2
    })
    expect(scored.cases.map((c) => c.question)).toEqual(['First', row.input])
    expect(await load()).toEqual(result)
    const post = await load({}, { chatbotConfig: JSON.stringify({ postProcessing: { enabled: false } }) })
    expect(post.dependencyHash).not.toBe(result.dependencyHash)
    await mockDb.getRepository(DatasetRow).update('case-2', { updatedDate: new Date('2021-01-01') })
    const edit = await load()
    expect(edit.contentHash).toBe(result.contentHash)
    expect(edit.dependencyHash).not.toBe(result.dependencyHash)
    await mockDb.getRepository(DatasetRow).update('case-2', { id: 'case-3', updatedDate: new Date('2021-01-01') })
    const replaced = await load()
    expect(replaced.contentHash).toBe(result.contentHash)
    expect(replaced.dependencyHash).not.toBe(edit.dependencyHash)
    await mockDb.getRepository(Evaluator).update('evaluator', { updatedDate: new Date('2021-01-01') })
    const evaluatorChanged = await load()
    expect(evaluatorChanged.dependencyHash).not.toBe(replaced.dependencyHash)
    await mockDb.getRepository(Dataset).update('set', { updatedDate: new Date('2021-01-01') })
    expect((await load()).dependencyHash).not.toBe(evaluatorChanged.dependencyHash)
})

it('requires an active transaction, a matching gate and a supported publication lock', async () => {
    await expect(loadCheckInputs(mockDb.manager, flow, state)).rejects.toMatchObject({ statusCode: 409 })
    await expect(load({}, {}, true)).rejects.toMatchObject({ statusCode: 409 })
    for (const patch of [
        { publishGate: false },
        { publishInstantly: true },
        { publishGateThreshold: 99 },
        { workspaceId: 'other' },
        { chatflowId: 'other' },
        { publishGateDatasetId: null },
        { publishGateDatasetId: 'missing' },
        ...['[]', '["evaluator","evaluator"]', '["evaluator",null]', '[" evaluator"]', '{}', '{'].map((publishGateEvaluatorIds) => ({
            publishGateEvaluatorIds
        }))
    ])
        await expect(load(patch)).rejects.toMatchObject({ statusCode: 409 })
    for (const chatbotConfig of ['{', 'null', '{"postProcessing":{"enabled":true}}', '{"postProcessing":"code"}'])
        await expect(load({}, { chatbotConfig })).rejects.toMatchObject({ statusCode: 409 })
})

it('refuses another workspace’s dataset or evaluator, without echoing private values', async () => {
    const datasets = mockDb.getRepository(Dataset)
    await datasets.update('set', { workspaceId: 'other' })
    await expect(load()).rejects.toMatchObject({ statusCode: 409 })
    await datasets.update('set', { workspaceId: 'team' })
    await mockDb.getRepository(Evaluator).update('evaluator', { workspaceId: 'other' })
    await expect(load()).rejects.toMatchObject({ statusCode: 409 })
    await mockDb.getRepository(Evaluator).update('evaluator', { workspaceId: 'team', config: 'private-invalid-config' })
    await expect(load()).rejects.toThrow(
        /^The approved test set is unavailable, incomplete or changing\. Check the publish gate and try again\.$/
    )
})

it('rejects unsafe or ambiguous evaluator configurations', async () => {
    await mockDb.getRepository(Evaluator).update('evaluator', { config: JSON.stringify(JSON.parse(config), null, 2) })
    expect((await load()).total).toBe(2)
    for (const patch of [
        { type: 'llm', config },
        { type: 'text', config: JSON.stringify({ operator: 'Contains', value: row.output }) },
        { type: 'text', config: JSON.stringify({ operator: 'StartsWith', value: 'private' }) },
        { type: 'text', config: JSON.stringify({ operator: 'StartsWith', value: row.output, extra: true }) },
        { type: 'text', config: '{"operator":"Contains","operator":"StartsWith","value":"private answer"}' }
    ]) {
        await mockDb.getRepository(Evaluator).update('evaluator', patch)
        await expect(load()).rejects.toMatchObject({ statusCode: 409 })
    }
})

it('refuses blank, skipped, incomplete, clipped, excessive or empty test sets', async () => {
    const cases = mockDb.getRepository(DatasetRow)
    for (const patch of [
        { input: ' ' },
        { input: ' padded' },
        { input: 'q'.repeat(2001) },
        { output: '' },
        { output: 'x'.repeat(4001) },
        { needsExpectedAnswer: true }
    ]) {
        await cases.update('case-2', { ...row, ...patch })
        await expect(load()).rejects.toMatchObject({ statusCode: 409 })
    }
    await cases.clear()
    await expect(load()).rejects.toMatchObject({ statusCode: 409 })
    await cases.insert(Array.from({ length: compareCountMax() + 1 }, (_, index) => ({ ...row, id: 'case-' + index })))
    await expect(load()).rejects.toMatchObject({ statusCode: 409 })
})

it('loads every rich project Anchor row through SQLite, rejecting mismatched, incomplete and clipped sets', async () => {
    const checked = (workspace = 'team') =>
        mockDb.transaction((manager) => loadProjectInputs(manager, workspace, 'flow', {}, 'set', ['evaluator'], false))
    const input = await checked()
    expect(input.total).toBe(2)
    expect(input.contentHash).toBe((await loadTestSet('set', ['evaluator'], 'team')).contentHash)
    expect(JSON.stringify(input)).not.toContain('private')
    await expect(checked('other')).rejects.toMatchObject({ statusCode: 409 })
    await mockDb.getRepository(DatasetRow).update({ id: 'case-1' }, { output: 'z'.repeat(4001) })
    await expect(checked()).rejects.toMatchObject({ statusCode: 409 })
    await mockDb.getRepository(DatasetRow).update({ id: 'case-1' }, { output: 'repair', input: ' ' })
    await expect(checked()).rejects.toMatchObject({ statusCode: 409 })
})

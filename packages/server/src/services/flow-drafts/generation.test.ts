jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { randomUUID } from 'crypto'
import { DataSource } from 'typeorm'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AddFlowGenerations1801900000000 } from '../../database/migrations/AddFlowGenerations'
import {
    afterLiveSet,
    canvasHash,
    clearDraftIfStill,
    clearPublishGateResult,
    discardDraft,
    getState,
    recordPublishGateResult,
    saveDraft,
    setPublishInstantly
} from './index'

let mockDb: DataSource
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: mockDb }) }))
jest.mock('../../utils/fileRepository', () => ({ containsBase64File: () => false }))

const canvas = (label: string) => JSON.stringify({ nodes: [{ id: 'chatOpenAI_0', data: { label } }], edges: [] })
const flow = { id: 'flow', name: 'Example', workspaceId: 'team', flowData: canvas('Live'), type: 'CHATFLOW' as const }
const context = { orgId: 'org', subscriptionId: 'sub', userId: 'author' }
const draft = () => mockDb.getRepository(FlowVersionState).createQueryBuilder('state').addSelect('state.draftGeneration').getOneOrFail()
const live = () =>
    mockDb.getRepository(ChatFlow).createQueryBuilder('flow').addSelect(['flow.liveGeneration', 'flow.liveIncarnation']).getOneOrFail()

beforeEach(async () => {
    mockDb = await new DataSource({ type: 'sqlite', database: ':memory:', entities: [ChatFlow, FlowVersionState] }).initialize()
})
afterEach(async () => {
    await mockDb.destroy()
})

it('upgrades existing flows and drafts without changing timestamps or expression indexes, and reverses cleanly', async () => {
    const runner = mockDb.createQueryRunner()
    await runner.query('CREATE TABLE chat_flow (id TEXT PRIMARY KEY, updatedDate TEXT)')
    await runner.query('CREATE INDEX original_index ON chat_flow (lower(id))')
    await runner.query("INSERT INTO chat_flow VALUES ('a','2020-01-01'),('b','2020-01-02')")
    await runner.query('CREATE TABLE flow_version_state (draftFlowData TEXT)')
    await runner.query("INSERT INTO flow_version_state VALUES ('saved')")
    const migration = new AddFlowGenerations1801900000000()
    await migration.up(runner)
    const rows = await runner.query('SELECT * FROM chat_flow ORDER BY id')
    expect(rows[0]).toMatchObject({
        liveGeneration: 1,
        updatedDate: '2020-01-01',
        liveIncarnation: expect.stringMatching(/^[a-f0-9-]{36}$/)
    })
    expect(rows[1].liveIncarnation).not.toBe(rows[0].liveIncarnation)
    expect(await runner.query('SELECT * FROM flow_version_state')).toEqual([{ draftFlowData: 'saved', draftGeneration: 1 }])
    await migration.up(runner)
    expect(await runner.query('SELECT * FROM chat_flow ORDER BY id')).toEqual(rows)
    await migration.down(runner)
    expect(await runner.query('SELECT * FROM flow_version_state')).toEqual([{ draftFlowData: 'saved' }])
    expect(await runner.query("SELECT * FROM chat_flow WHERE id='a'")).toEqual([{ id: 'a', updatedDate: '2020-01-01' }])
    expect(await runner.query("SELECT name FROM sqlite_master WHERE name='original_index'")).toHaveLength(1)
    await runner.release()
})

describe('internal generations', () => {
    const incarnation = randomUUID()
    beforeEach(async () => {
        await mockDb.synchronize()
        await mockDb.getRepository(ChatFlow).insert({ ...flow, liveIncarnation: incarnation, liveGeneration: 123 })
    })
    it('advances Live inside each successful write and hides the identity and count on ordinary reads', async () => {
        const flows = mockDb.getRepository(ChatFlow)
        const stale = await flows.findOneByOrFail({ id: flow.id })
        expect(stale.liveGeneration).toBeUndefined()
        expect(stale.liveIncarnation).toBeUndefined()
        expect(await live()).toMatchObject({ liveGeneration: 1, liveIncarnation: incarnation })
        await flows.update(flow.id, { flowData: canvas('other'), liveGeneration: 99, liveIncarnation: randomUUID() })
        expect(await live()).toMatchObject({ liveGeneration: 2, liveIncarnation: incarnation })
        await flows.save(stale)
        await flows.createQueryBuilder().update().set({ flowData: flow.flowData }).where({ id: flow.id, flowData: 'stale' }).execute()
        expect(await live()).toMatchObject({ liveGeneration: 3, liveIncarnation: incarnation, flowData: flow.flowData })
        await flows.createQueryBuilder().update().set({ flowData: flow.flowData }).where({ id: flow.id }).execute()
        expect((await live()).liveGeneration).toBe(4)
    })
    it('detects restored bytes, rebase, discard, publish, and policy flips while ignoring failed clears', async () => {
        const status = await saveDraft(flow, canvas('A'), context)
        expect(JSON.stringify(status)).not.toContain('draftGeneration')
        expect((await getState(flow.id))?.draftGeneration).toBeUndefined()
        const first = await draft()
        expect(first.draftGeneration).toBe(1)
        await saveDraft(flow, canvas('B'), context)
        await saveDraft(flow, canvas('A'), context)
        await clearDraftIfStill(flow, canvas('B'))
        expect(await draft()).toMatchObject({ id: first.id, draftGeneration: 3, draftFlowData: first.draftFlowData })
        await afterLiveSet({ ...flow, flowData: canvas('restored') }, null)
        expect((await draft()).draftGeneration).toBe(4)
        await clearDraftIfStill(flow, first.draftFlowData!)
        expect(await draft()).toMatchObject({ draftGeneration: 5, draftFlowData: null })
        await saveDraft(flow, canvas('A'), context)
        await discardDraft(flow)
        await saveDraft(flow, canvas('A'), context)
        await afterLiveSet(flow, null, first.draftFlowData!)
        expect(await draft()).toMatchObject({ id: first.id, draftGeneration: 9, draftFlowData: null })
        await setPublishInstantly(flow, true)
        await setPublishInstantly(flow, false)
        expect(await draft()).toMatchObject({ draftGeneration: 11, publishInstantly: false })
        expect((await live()).liveGeneration).toBe(1)
    })
    it.each(['postgres', 'mysql', 'mariadb'] as const)('quotes both increment expressions for %s without connecting', async (type) => {
        const db = new DataSource({ type, database: 'fixture', entities: [ChatFlow, FlowVersionState] })
        await (db as any).buildMetadatas()
        const stateRepo = mockDb.getRepository(FlowVersionState)
        await saveDraft(flow, canvas('draft'), context)
        const write = jest.spyOn(stateRepo, 'update')
        await discardDraft(flow)
        const patch = write.mock.calls[0][1]
        write.mockRestore()
        const sql = db.createQueryBuilder().update(FlowVersionState).set(patch).getSql()
        const liveSql = db.createQueryBuilder().update(ChatFlow).set({ flowData: 'changed', liveGeneration: 99 }).getSql()
        const draftColumn = db.driver.escape('draftGeneration')
        const liveColumn = db.driver.escape('liveGeneration')
        expect(sql).toContain(`${draftColumn} = ${draftColumn} + 1`)
        expect(liveSql).toContain(`${liveColumn} = ${liveColumn} + 1`)
    })
    it('keeps a publish check valid through storing and clearing its own evidence', async () => {
        const data = canvas('check')
        await mockDb.getRepository(FlowVersionState).insert({
            chatflowId: flow.id,
            workspaceId: flow.workspaceId,
            draftFlowData: data,
            draftGeneration: 99,
            publishGate: true,
            publishGateDatasetId: 'set',
            publishGateEvaluatorIds: '["score"]',
            publishGateThreshold: 80
        })
        const result = await recordPublishGateResult(flow, {
            draftHash: canvasHash(data),
            datasetId: 'set',
            evaluatorIds: ['score'],
            threshold: 80,
            passRate: 100,
            passed: 1,
            failed: 0,
            errored: 0,
            verdict: 'passed'
        })
        expect(result).toBe('stored')
        expect(await draft()).toMatchObject({ draftGeneration: 1, publishGateResult: expect.any(String) })
        await clearPublishGateResult(flow)
        expect(await draft()).toMatchObject({ draftGeneration: 1, publishGateResult: null })
    })
})

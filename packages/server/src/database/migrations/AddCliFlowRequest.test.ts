jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataSource } from 'typeorm'
import { ChatFlow } from '../entities/ChatFlow'
import { FlowVersionState } from '../entities/FlowVersionState'
import { CliFlowRequest } from '../entities/CliFlowRequest'
import { AddCliFlowRequest1802000000000 } from './AddCliFlowRequest'

const workspaceId = randomUUID()
const request = {
    principalId: randomUUID(),
    workspaceId,
    requestId: randomUUID(),
    operation: 'import',
    digest: 'd'.repeat(64),
    flowId: randomUUID(),
    liveIncarnation: randomUUID(),
    policyHash: 'a'.repeat(64)
}
const flow = { name: 'Example', workspaceId, flowData: '{}', type: 'AGENTFLOW' as const }
let directory: string
let db: DataSource

function connect() {
    return new DataSource({
        type: 'sqlite',
        database: join(directory, 'test.db'),
        entities: [ChatFlow, FlowVersionState, CliFlowRequest],
        migrations: [AddCliFlowRequest1802000000000]
    }).initialize()
}
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'cli-request-'))
    db = await connect()
    await db.synchronize()
    // Build the pre-migration shape and an existing Live canvas.
    await db.query('DROP TABLE cli_flow_request')
    await db.query('ALTER TABLE flow_version_state DROP COLUMN cliDraftPrincipalId')
    await db.query('ALTER TABLE chat_flow DROP COLUMN cliUnpublished')
    await db.query('CREATE INDEX original_index ON chat_flow (lower(name))')
    await db.query('INSERT INTO chat_flow (id,name,workspaceId,flowData) VALUES (?,?,?,?)', [
        randomUUID(),
        flow.name,
        workspaceId,
        flow.flowData
    ])
    expect(await db.runMigrations()).toHaveLength(1)
})
afterEach(async () => {
    if (db?.isInitialized) await db.destroy()
    await rm(directory, { recursive: true, force: true })
})

it('leaves old and ordinary flows executable, selects the marker on normal reads and preserves expression indexes', async () => {
    const flows = db.getRepository(ChatFlow)
    expect(await flows.findOneByOrFail({ name: flow.name })).toMatchObject({ cliUnpublished: false, flowData: '{}' })
    const id = randomUUID()
    await flows.insert({ ...flow, id })
    expect((await flows.findOneByOrFail({ id })).cliUnpublished).toBe(false)
    await db.undoLastMigration()
    expect(await db.query("SELECT name FROM sqlite_master WHERE name='original_index'")).toHaveLength(1)
    expect(await db.runMigrations()).toHaveLength(1)
    await flows.insert({ ...flow, id: request.flowId, liveIncarnation: request.liveIncarnation, cliUnpublished: true })
    expect((await flows.findOneByOrFail({ id: request.flowId })).cliUnpublished).toBe(true)
    await expect(db.undoLastMigration()).rejects.toThrow(/publication safeguards/)
})

it('retains a unique creation record after deletion and restart, without storing request or response content', async () => {
    await db.transaction(async (manager) => {
        await manager.insert(ChatFlow, { ...flow, id: request.flowId, liveIncarnation: request.liveIncarnation, cliUnpublished: true })
        await manager.insert(CliFlowRequest, { ...request })
    })
    await db.getRepository(ChatFlow).delete(request.flowId)
    await db.destroy()
    db = await connect()
    expect(await db.runMigrations()).toHaveLength(0)
    const requests = db.getRepository(CliFlowRequest)
    const saved = await requests.findOneByOrFail({ requestId: request.requestId })
    expect(saved).toEqual({ ...request, id: expect.stringMatching(/^[a-f0-9-]{36}$/), createdDate: expect.any(Date) })
    expect(await db.query('PRAGMA table_info(cli_flow_request)')).toHaveLength(10)
    await expect(requests.insert({ ...request, flowId: randomUUID(), operation: 'create' })).rejects.toThrow(/UNIQUE.*requestId/)
    await expect(requests.insert({ ...request, requestId: randomUUID() })).rejects.toThrow(/UNIQUE.*liveIncarnation/)
    await requests.insert({ ...request, principalId: randomUUID(), liveIncarnation: randomUUID() })
    await requests.insert({ ...request, workspaceId: randomUUID(), flowId: randomUUID() })
    expect(await requests.count()).toBe(3)
    await expect(db.undoLastMigration()).rejects.toThrow(/publication safeguards/)
})

it('keeps the key principal private and preserves its identity for release checks', async () => {
    const states = db.getRepository(FlowVersionState)
    const chatflowId = randomUUID()
    await states.insert({ workspaceId, chatflowId, cliDraftPrincipalId: request.principalId })
    expect((await states.findOneByOrFail({ chatflowId })).cliDraftPrincipalId).toBeUndefined()
    const state = await states.createQueryBuilder('state').addSelect('state.cliDraftPrincipalId').where({ chatflowId }).getOneOrFail()
    expect(state.cliDraftPrincipalId).toBe(request.principalId)
    await expect(db.undoLastMigration()).rejects.toThrow(/publication safeguards/)
})

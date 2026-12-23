jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataSource } from 'typeorm'
import { QueryLabState } from '../entities/QueryLabState'
import { QueryLabContract } from '../entities/QueryLabContract'
import { QueryLabContractRevision } from '../entities/QueryLabContractRevision'
import { AddQueryLabContracts1802100000000 } from './AddQueryLabContracts'

let directory: string
let db: DataSource

function connect() {
    return new DataSource({
        type: 'sqlite',
        database: join(directory, 'test.db'),
        entities: [QueryLabState, QueryLabContract, QueryLabContractRevision],
        migrations: [AddQueryLabContracts1802100000000]
    }).initialize()
}

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ql-contract-mig-'))
    db = await connect()
})

afterEach(async () => {
    if (db?.isInitialized) await db.destroy()
    await rm(directory, { recursive: true, force: true })
})

it('creates empty contract tables on SQLite and leaves no default-on state', async () => {
    expect(await db.runMigrations()).toHaveLength(1)
    expect(await db.query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'query_lab_%'")).toEqual(
        expect.arrayContaining([{ name: 'query_lab_state' }, { name: 'query_lab_contract' }, { name: 'query_lab_contract_revision' }])
    )
    expect(await db.getRepository(QueryLabState).count()).toBe(0)
    await db.getRepository(QueryLabState).insert({
        id: 'state-1',
        workspaceId: 'ws-1',
        chatflowId: 'flow-1',
        revision: 1,
        contractEnabled: false,
        advisoryChecksEnabled: false,
        expectedResultsEnabled: false,
        lineageEnabled: false,
        activeContractId: null,
        activeRevision: null
    })
    const row = await db.getRepository(QueryLabState).findOneByOrFail({ id: 'state-1' })
    expect(Boolean(row.contractEnabled)).toBe(false)
    await db.undoLastMigration()
    expect(await db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='query_lab_state'")).toHaveLength(0)
})

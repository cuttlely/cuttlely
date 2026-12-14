jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { DataSource } from 'typeorm'
import { DashDatasetVersion } from '../../database/entities/DashDatasetVersion'
import { AddDashDatasetVersion1801600000000 } from '../../database/migrations/AddDashDatasetVersion'
import { DashUpload } from '../../database/entities/DashUpload'
import { AddDashUpload1801800000000 } from '../../database/migrations/AddDashUpload'
import { fileSnapshot } from './uploadedData'
import {
    storeUpload,
    listUploads,
    openUpload,
    removeUpload,
    sameDatasetConnection,
    datasetEditor,
    testDataset,
    withDatasetVersions
} from './datasets'

let mockDb: DataSource
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: mockDb }) }))
jest.mock('../harnesses', () => ({
    loadHarness: async () => ({ sourceObservation: () => null, dashStore: () => ({ list: async () => [] }) })
}))
// This suite exercises storage, source grants and concurrency. Guarded SQL execution has a PostgreSQL integration check.
jest.mock('../pinned-queries', () => ({
    ...jest.requireActual('../pinned-queries'),
    datasetCredentialReadable: async () => true,
    testDatasetPin: async (_target: any, { entry }: any) => ({
        entry: { ...entry, testedStamp: 'fixture', testedColumns: [{ name: 'volume', type: 'int8' }] },
        rows: [{ volume: '2' }],
        rowCount: 1,
        columns: [{ name: 'volume', type: 'int8' }]
    })
}))
const user = { id: 'author', activeWorkspaceId: 'A' } as any
const record = {
    workspaceId: 'A',
    chatflowId: 'harness-a',
    specialists: [
        {
            name: 'analyst',
            modules: [
                {
                    nodeId: 'reader',
                    nodeName: 'postgreSQLMCP',
                    credential: 'approved',
                    inputs: { allowDashflowDatasets: true, analystRelations: ['example.deals'] }
                }
            ]
        }
    ]
}
const body = { title: 'Deals', nodeId: 'reader', sql: 'SELECT count(*) AS volume FROM example.deals LIMIT 1' }
beforeEach(async () => {
    mockDb = new DataSource({
        type: 'sqlite',
        database: ':memory:',
        entities: [DashDatasetVersion, DashUpload],
        migrations: [AddDashDatasetVersion1801600000000, AddDashUpload1801800000000]
    })
    await mockDb.initialize()
    await mockDb.runMigrations()
})
afterEach(async () => {
    await mockDb.destroy()
})
it('pins immutable revisions, checks the publishing workspace and refuses stale edits', async () => {
    const preview = await testDataset(record, 'A', user, body, false)
    expect(preview.rows).toHaveLength(1)
    expect((await datasetEditor(record, 'A')).versions).toHaveLength(0)
    const v1 = await testDataset(record, 'A', user, body, true)
    const update = { ...body, datasetId: v1.datasetId, baseVersion: 1, sql: body.sql.replace('count(*)', 'count(1)') }
    const attempts = await Promise.allSettled([testDataset(record, 'A', user, update, true), testDataset(record, 'A', user, update, true)])
    expect(attempts.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect((await datasetEditor(record, 'A')).versions.map((v) => v.version)).toEqual([2, 1])
    const expanded = await withDatasetVersions(record, 'A')
    expect(
        expanded.specialists
            .slice(1)
            .map((s: any) => s.modules[0].inputs.pinnedQueries[0].sql)
            .sort()
    ).toEqual([body.sql, update.sql].sort())
    expect(record.specialists).toHaveLength(1)
    const other = { ...record, workspaceId: 'B', chatflowId: 'harness-b' }
    expect((await withDatasetVersions(other, 'B')).specialists).toHaveLength(1)
    await expect(testDataset(other, 'B', { ...user, activeWorkspaceId: 'B' }, update, true)).rejects.toMatchObject({ statusCode: 404 })
    await expect(withDatasetVersions(record, 'B')).rejects.toMatchObject({ statusCode: 404 })
})
it('revokes discovery and execution when a connection grant is removed or changes', async () => {
    await testDataset(record, 'A', user, body, true)
    const revoked = structuredClone(record)
    revoked.specialists[0].modules[0].inputs.allowDashflowDatasets = false
    expect((await datasetEditor(revoked, 'A')).versions).toEqual([])
    expect((await withDatasetVersions(revoked, 'A')).specialists).toHaveLength(1)
    await expect(testDataset(revoked, 'A', user, body, true)).rejects.toMatchObject({ statusCode: 403 })
    const changed = structuredClone(record)
    changed.specialists[0].modules[0].inputs.analystRelations = ['example.other']
    expect((await withDatasetVersions(changed, 'A')).specialists).toHaveLength(1)
})

it('validates declared keys and units against the tested output', async () => {
    await expect(testDataset(record, 'A', user, { ...body, metadata: null }, true)).rejects.toMatchObject({ statusCode: 422 })
    const metadata = { grain: 'One row per cohort', keys: ['volume'], measures: [{ field: 'volume', unit: 'count' }] }
    await testDataset(record, 'A', user, { ...body, metadata }, true)
    expect((await datasetEditor(record, 'A')).versions[0].metadata).toEqual(metadata)
    await expect(testDataset(record, 'A', user, { ...body, metadata: { keys: ['missing_column'] } }, true)).rejects.toMatchObject({
        statusCode: 422
    })
})

describe('Private file datasets', () => {
    const upload = {
        title: 'Review',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'acv', type: 'numeric' }
        ],
        rows: [
            ['North', '1.25'],
            ['South', 0],
            ['West', null]
        ]
    }
    it('keeps data private across owners and workspaces, even with a known key', async () => {
        const item = await storeUpload('A', 'person', upload)
        const [saved] = await listUploads('A', 'person')
        expect(saved.rowCount).toBe(3)
        expect(saved.content).toBeUndefined()
        expect((await openUpload('A', 'person', item.key)).rows.map((r) => r.acv)).toEqual(['1.25', '0', null])
        for (const [workspace, actor] of [
            ['A', 'other'],
            ['B', 'person']
        ]) {
            expect(await listUploads(workspace, actor)).toEqual([])
            await expect(openUpload(workspace, actor, item.key)).rejects.toMatchObject({ statusCode: 404 })
            await expect(removeUpload(workspace, actor, saved.id)).rejects.toMatchObject({ statusCode: 404 })
        }
        await expect(openUpload('A', undefined, item.key)).rejects.toMatchObject({ statusCode: 403 })
        await removeUpload('A', 'person', saved.id)
        expect(await listUploads('A', 'person')).toEqual([])
    })
    it('blocks mixed, stale, shared or scheduled file bindings', async () => {
        const item = await storeUpload('A', 'person', upload)
        const data = await openUpload('A', 'person', item.key)
        const card = { id: 'one', kind: 'table', source: item.key, hash: item.hash, params: {} }
        const definition = { visibility: 'personal', harness: item.key, cards: [card], intervalSeconds: 0 }
        const run = (patch: object) => fileSnapshot({ ...definition, ...patch }, data, { validateBindings: () => [] }, {})
        expect(run({}).cards[0].rows).toHaveLength(3)
        for (const patch of [
            { visibility: 'team' },
            { intervalSeconds: 604800 },
            { cards: [{ ...card, hash: 'old' }] },
            { cards: [card, { ...card, source: 'other' }] },
            { cards: [{ ...card, lookup: {} }] }
        ])
            expect(() => run(patch)).toThrow()
    })
    it('rejects malformed, nested and oversized input before persistence', async () => {
        for (const patch of [
            { columns: [{ name: 'constructor', type: 'text' }] },
            { rows: [['North', 'not a number']] },
            { rows: [['x', {}]] },
            { columns: [upload.columns[0], upload.columns[0]] },
            { rows: [['North']] },
            { rows: Array(5001).fill(['West', null]) },
            { rows: Array(400).fill(['x'.repeat(1600), null]) }
        ])
            await expect(storeUpload('A', 'person', { ...upload, ...patch })).rejects.toMatchObject({ statusCode: 422 })
        expect(await listUploads('A', 'person')).toEqual([])
    })
})

it('shares the same table only for the same approved credential and keeps credentials out of the editor', async () => {
    const first = record.specialists[0].modules[0]
    const selected = { ...record, specialists: [{ modules: [first, { ...first, nodeId: 'other', label: 'Sales reader' }] }] }
    const pair = ['reader', 'other']
    expect(sameDatasetConnection(selected, pair)).toBe(true)
    expect(sameDatasetConnection(selected, ['reader', 'absent'])).toBe(false)
    expect((await datasetEditor(selected, 'A')).connections[1]).toEqual({
        nodeId: 'other',
        label: 'Sales reader',
        relations: ['example.deals']
    })
    selected.specialists[0].modules[1].credential = 'separate'
    expect(sameDatasetConnection(selected, pair)).toBe(false)
})

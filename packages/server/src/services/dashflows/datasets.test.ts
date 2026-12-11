jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { DataSource } from 'typeorm'
import { DashDatasetVersion } from '../../database/entities/DashDatasetVersion'
import { AddDashDatasetVersion1801600000000 } from '../../database/migrations/AddDashDatasetVersion'
import { datasetEditor, testDataset, withDatasetVersions } from './datasets'

let mockDb: DataSource
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: mockDb }) }))
jest.mock('../harnesses', () => ({ loadHarness: async () => ({ sourceObservation: () => null }) }))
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
        entities: [DashDatasetVersion],
        migrations: [AddDashDatasetVersion1801600000000]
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

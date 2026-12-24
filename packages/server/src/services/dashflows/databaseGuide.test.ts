import { checkedSummary, guideFields, guideQuery } from './databaseGuide'
import { privateSummary } from './datasets'
jest.mock('../credentials', () => ({}))
jest.mock('../flow-drafts', () => ({}))
jest.mock('../pinned-queries', () => ({}))

const findOneBy = jest.fn()
const decrypt = jest.fn()
const read = jest.fn()
const execute = jest.fn()
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ AppDataSource: { getRepository: () => ({ findOneBy }) } })
}))
jest.mock('../../utils', () => ({ decryptCredentialData: (...args: any[]) => decrypt(...args) }))
jest.mock('../query-lab/catalogAdapter', () => ({
    postgresCatalog: { resolve: async () => 'fixture', read: (...args: any[]) => read(...args) }
}))
jest.mock('../query-lab/rateLimit', () => ({ withQueryLabLease: (_: unknown, __: unknown, fn: () => unknown) => fn() }))
jest.mock('../pinned-queries/sql', () => ({ pinnedQueriesEnabled: () => true }))
jest.mock('../harnesses', () => ({ loadHarness: async () => ({ queryAnalystUrl: execute }) }))
const columns = [
    { name: 'Net', type: 'numeric(16,2)' },
    { name: 'region', type: 'text' },
    { name: 'day', type: 'date' },
    { name: 'secret', type: 'bytea' }
]
const credentialId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const credential = { workspaceId: 'A', id: credentialId, credentialName: 'PostgresUrl', encryptedData: 'sealed' }
const relation = 'report.orders'
const catalog = { fingerprint: 'first', relations: [{ name: relation }], details: new Map([[relation, { columns }]]) }

beforeEach(() => {
    jest.clearAllMocks()
    findOneBy.mockResolvedValue(credential)
    decrypt.mockResolvedValue({ allowDashboardSummaries: true })
    read.mockResolvedValue(catalog)
    execute.mockResolvedValue({ rows: [{ category: 'East', result_value: '12.25' }] })
})
it('generates only the selected aggregate from typed catalog fields', () => {
    expect(guideFields(columns).map((f) => f.name)).toEqual(['Net', 'region', 'day'])
    expect(guideQuery(relation, columns, null, null)).toEqual('SELECT COUNT(*) AS result_value FROM "report"."orders" LIMIT 2')
    expect(guideQuery(relation, columns, 'Net', 'day')).toContain('CAST("day" AS date) AS category, SUM("Net")')
    expect(() => guideQuery('wrong table', columns, null, null)).toThrow()
    expect(() => guideQuery(relation, columns, 'Net) AS x', null)).toThrow()
    expect(() => guideQuery(relation, columns, 'day', 'Net')).toThrow()
    expect(() => guideQuery(relation, columns, null, 'secret')).toThrow()
})
it('rejects missing and incomplete results and keeps a genuine zero', () => {
    const rows = [{ result_value: '0' }]
    expect(checkedSummary({ rows }, false)).toEqual({ rows, count: 1 })
    for (const result of [
        { rows: [] },
        { rows: [{ result_value: null }] },
        { rows, total: 2 },
        { rows, truncated: true },
        { rows, possiblyTruncated: true },
        { rows, cursor: 'more' },
        { rows: Array(101).fill(rows[0]) }
    ])
        expect(() => checkedSummary(result, false)).toThrow()
    expect(() => checkedSummary({ rows }, true)).toThrow()
})
it('requires local ownership of the credential and a strict opt-in before reading metadata', async () => {
    const inspect = () => privateSummary('A', 'user', { credentialId }, false)
    findOneBy.mockResolvedValueOnce({ ...credential, workspaceId: 'B' })
    await expect(inspect()).rejects.toMatchObject({ statusCode: 403 })
    expect(decrypt).not.toHaveBeenCalled()
    decrypt.mockResolvedValueOnce({ allowDashboardSummaries: 'true' })
    await expect(inspect()).rejects.toMatchObject({ statusCode: 403 })
    await expect(privateSummary('A', 'user', { credentialId, sql: 'anything' }, false)).rejects.toMatchObject({ statusCode: 400 })
    expect(read).not.toHaveBeenCalled()
})
it('rechecks the scope and schema before executing and returns only the requested summary', async () => {
    const { revision } = (await privateSummary('A', 'user', { credentialId }, false)) as any
    const input = { credentialId, revision, relation, measure: 'Net', group: 'region' }
    expect(execute).not.toHaveBeenCalled()
    read.mockResolvedValueOnce({ ...catalog, fingerprint: 'changed' })
    await expect(privateSummary('A', 'user', input, true)).rejects.toMatchObject({ statusCode: 409 })
    await expect(privateSummary('A', 'user', { ...input, relation: 'other.orders' }, true)).rejects.toMatchObject({ statusCode: 422 })
    expect(execute).not.toHaveBeenCalled()
    expect(await privateSummary('A', 'user', input, true)).toEqual({ count: 1, rows: [{ category: 'East', result_value: '12.25' }] })
    expect(execute).toHaveBeenCalledWith(
        'fixture',
        guideQuery(relation, columns, 'Net', 'region'),
        expect.objectContaining({ relations: [relation], readOnlySql: true })
    )
    execute.mockRejectedValueOnce(Error('private error'))
    await expect(privateSummary('A', 'user', input, true)).rejects.toThrow('The read-only summary failed')
})

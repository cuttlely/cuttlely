import harnessesService from '../harnesses'
import { withDatasetVersions } from './datasets'
import { runtime } from './index'
import { canonicalQueryKey, dedupeCatalog, listHarnessQueries, matchesCatalogQuery } from './queryCatalog'

jest.mock('./sourceMetadata', () => ({ sourceMetadata: async (items: any[]) => items }))
jest.mock('../pinned-queries', () => ({}))
jest.mock('../../utils/getRunningExpressApp', () => ({}))

jest.mock('../harnesses', () => ({
    __esModule: true,
    default: {
        getHarness: jest.fn()
    }
}))

jest.mock('./datasets', () => ({
    withDatasetVersions: jest.fn(async (team: any) => team)
}))

jest.mock('./index', () => ({
    runtime: jest.fn()
}))

class MockDashFlowError extends Error {
    constructor(message: string, public status = 400) {
        super(message)
    }
}

const mockGetHarness = harnessesService.getHarness as jest.Mock
const mockWithDatasetVersions = withDatasetVersions as jest.Mock
const mockRuntime = runtime as jest.Mock

function makeCatalogItem(overrides: Record<string, any> = {}) {
    return {
        key: 'analyst:0:pq_revenue_by_region',
        specialist: 'analyst',
        name: 'pq_revenue_by_region',
        purpose: 'Revenue by region',
        version: '1',
        hash: 'a'.repeat(64),
        params: [],
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ],
        testedAt: '2026-12-20T10:00:00Z',
        sql: 'SELECT region, amount FROM orders',
        ...overrides
    }
}

describe('queryCatalog', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockWithDatasetVersions.mockImplementation(async (team: any) => team)
    })

    it('canonicalQueryKey normalizes name and falls back to version when hash is empty', () => {
        expect(canonicalQueryKey({ name: '  PQ_Sales ', hash: 'abc123', version: '2' })).toBe('pq_sales|abc123')
        expect(canonicalQueryKey({ name: 'PQ_Sales', hash: '', version: '3' })).toBe('pq_sales|3')
    })

    it('dedupeCatalog collapses duplicates keeping best copy, records aliasKeys, and preserves different hashes', () => {
        const items = [
            makeCatalogItem({
                key: 'spec_a:0:pq_dup',
                specialist: 'spec_a',
                name: 'pq_dup',
                hash: 'h1',
                version: '1',
                columns: []
            }),
            makeCatalogItem({
                key: 'spec_b:0:pq_dup',
                specialist: 'spec_b',
                name: 'pq_dup',
                hash: 'h1',
                version: '1',
                columns: [{ name: 'total', type: 'numeric' }],
                testedAt: '2026-12-19T10:00:00Z'
            }),
            makeCatalogItem({
                key: 'spec_c:0:pq_dup',
                specialist: 'spec_c',
                name: 'pq_dup',
                hash: 'h1',
                version: '2',
                columns: [{ name: 'total', type: 'numeric' }],
                testedAt: '2026-12-18T10:00:00Z'
            }),
            makeCatalogItem({
                key: 'spec_c:0:pq_dup',
                specialist: 'spec_c',
                name: 'pq_dup',
                hash: 'h1',
                version: '2',
                columns: [{ name: 'total', type: 'numeric' }]
            }),
            makeCatalogItem({
                key: 'spec_d:0:pq_dup',
                specialist: 'spec_d',
                name: 'pq_dup',
                hash: 'h2',
                version: '1',
                columns: [{ name: 'total', type: 'numeric' }]
            })
        ]

        const { items: deduped, duplicatesRemoved } = dedupeCatalog(items)
        expect(deduped).toHaveLength(2)
        expect(duplicatesRemoved).toBe(3)
        expect(deduped[0].item.key).toBe('spec_c:0:pq_dup')
        expect(deduped[0].copies).toBe(3)
        expect(deduped[0].aliasKeys).toEqual(['spec_a:0:pq_dup', 'spec_b:0:pq_dup'])
        expect(deduped[1].item.key).toBe('spec_d:0:pq_dup')
        expect(deduped[1].copies).toBe(1)
        expect(deduped[1].aliasKeys).toEqual([])
    })

    it('matchesCatalogQuery requires all whitespace-separated terms (AND)', () => {
        const item = {
            key: 'a:0:pq_1',
            name: 'pq_open_deals',
            title: 'Open deals by owner',
            purpose: 'Pipeline review',
            specialist: 'revenue_ops',
            specialists: ['revenue_ops'],
            version: '1',
            hash: 'h1',
            params: [],
            columns: [{ name: 'account_owner', type: 'text' }],
            dataset: false,
            ready: true,
            copies: 1,
            aliasKeys: []
        }
        expect(matchesCatalogQuery(item, 'deals owner')).toBe(true)
        expect(matchesCatalogQuery(item, 'revenue_ops account_owner')).toBe(true)
        expect(matchesCatalogQuery(item, 'deals nonexistent')).toBe(false)
    })

    it('returns ready queries first, counts post-dedupe pre-filter, omits SQL, and supports q and readyOnly', async () => {
        const rawCatalog = [
            makeCatalogItem({
                key: 's1:0:pq_untested_alpha',
                specialist: 's1',
                name: 'pq_untested_alpha',
                purpose: 'Alpha untested',
                hash: 'h_untested',
                columns: []
            }),
            makeCatalogItem({
                key: 's1:0:pq_zeta_ready',
                specialist: 's1',
                name: 'pq_zeta_ready',
                purpose: 'Zeta renewals',
                hash: 'h_zeta',
                columns: [{ name: 'arr', type: 'numeric' }]
            }),
            makeCatalogItem({
                key: 's2:0:pq_zeta_ready',
                specialist: 's2',
                name: 'pq_zeta_ready',
                purpose: 'Zeta renewals',
                hash: 'h_zeta',
                columns: [{ name: 'arr', type: 'numeric' }]
            }),
            makeCatalogItem({
                key: 's1:0:pq_beta_ready',
                specialist: 's1',
                name: 'pq_beta_ready',
                purpose: 'Beta pipeline',
                hash: 'h_beta',
                columns: [{ name: 'stage', type: 'text' }]
            })
        ]

        mockGetHarness.mockResolvedValue({ name: 'team-harness', workspaceId: 'ws-1' })
        mockRuntime.mockResolvedValue({
            DashFlowError: MockDashFlowError,
            catalogAsync: jest.fn(async () => rawCatalog)
        })

        const full = await listHarnessQueries('team-harness', 'ws-1')
        expect(full.harness).toBe('team-harness')
        expect(full.total).toBe(3)
        expect(full.readyCount).toBe(2)
        expect(full.untestedCount).toBe(1)
        expect(full.duplicatesRemoved).toBe(1)
        expect(full.queries.map((q) => q.key)).toEqual(['s1:0:pq_beta_ready', 's1:0:pq_zeta_ready', 's1:0:pq_untested_alpha'])
        expect(full.queries.every((q) => !('sql' in q))).toBe(true)

        const filtered = await listHarnessQueries('team-harness', 'ws-1', { q: 'zeta arr' })
        expect(filtered.total).toBe(3)
        expect(filtered.readyCount).toBe(2)
        expect(filtered.untestedCount).toBe(1)
        expect(filtered.queries).toHaveLength(1)
        expect(filtered.queries[0].key).toBe('s1:0:pq_zeta_ready')
        expect(filtered.queries[0].copies).toBe(2)
        expect(filtered.queries[0].aliasKeys).toEqual(['s2:0:pq_zeta_ready'])

        const readyOnly = await listHarnessQueries('team-harness', 'ws-1', { readyOnly: 'true' })
        expect(readyOnly.queries.map((q) => q.key)).toEqual(['s1:0:pq_beta_ready', 's1:0:pq_zeta_ready'])
    })

    it('preserves same-name same-hash queries bound to distinct PostgreSQL connections', async () => {
        const rawCatalog = [
            makeCatalogItem({
                key: 'spec_us:0:pq_orders',
                specialist: 'spec_us',
                bindingIndex: 0,
                name: 'pq_orders',
                purpose: 'Orders summary',
                hash: 'same_hash'
            }),
            makeCatalogItem({
                key: 'spec_eu:0:pq_orders',
                specialist: 'spec_eu',
                bindingIndex: 0,
                name: 'pq_orders',
                purpose: 'Orders summary',
                hash: 'same_hash'
            }),
            makeCatalogItem({
                key: 'spec_us_copy:0:pq_orders',
                specialist: 'spec_us_copy',
                bindingIndex: 0,
                name: 'pq_orders',
                purpose: 'Orders summary',
                hash: 'same_hash'
            })
        ]

        mockGetHarness.mockResolvedValue({
            name: 'multi-db',
            workspaceId: 'ws-1',
            specialists: [
                { name: 'spec_us', modules: [{ nodeName: 'postgreSQLMCP', credential: 'cred-us', inputs: {} }] },
                { name: 'spec_eu', modules: [{ nodeName: 'postgreSQLMCP', credential: 'cred-eu', inputs: {} }] },
                { name: 'spec_us_copy', modules: [{ nodeName: 'postgreSQLMCP', credential: 'cred-us', inputs: {} }] }
            ]
        })
        mockRuntime.mockResolvedValue({
            DashFlowError: MockDashFlowError,
            catalogAsync: jest.fn(async () => rawCatalog)
        })

        const result = await listHarnessQueries('multi-db', 'ws-1')
        // spec_us and spec_us_copy share cred-us (deduped to 1); spec_eu uses cred-eu (kept separate)
        expect(result.total).toBe(2)
        expect(result.duplicatesRemoved).toBe(1)
        expect(result.queries.map((q) => q.specialist).sort()).toEqual(['spec_eu', 'spec_us'])
        const usEntry = result.queries.find((q) => q.specialist === 'spec_us')
        expect(usEntry?.copies).toBe(2)
        expect(usEntry?.aliasKeys).toEqual(['spec_us_copy:0:pq_orders'])
    })

    it('returns 404 for unknown, orphaned, upload, or foreign-workspace harnesses and 422 for invalid params', async () => {
        mockRuntime.mockResolvedValue({
            DashFlowError: MockDashFlowError,
            catalogAsync: jest.fn(async () => [])
        })

        await expect(listHarnessQueries('upload:file1', 'ws-1')).rejects.toMatchObject({ status: 404 })

        mockGetHarness.mockResolvedValue({ name: 'other', workspaceId: 'ws-2' })
        await expect(listHarnessQueries('other', 'ws-1')).rejects.toMatchObject({ statusCode: 404 })

        mockGetHarness.mockResolvedValue({ name: 'orphan', workspaceId: 'ws-1', orphaned: true })
        await expect(listHarnessQueries('orphan', 'ws-1')).rejects.toMatchObject({ statusCode: 404 })

        mockGetHarness.mockResolvedValue({ name: 'ok', workspaceId: 'ws-1' })
        await expect(listHarnessQueries('ok', 'ws-1', { q: 'x'.repeat(201) })).rejects.toMatchObject({ status: 422 })
        await expect(listHarnessQueries('ok', 'ws-1', { q: ['a'] })).rejects.toMatchObject({ status: 422 })
        await expect(listHarnessQueries('ok', 'ws-1', { readyOnly: 'maybe' })).rejects.toMatchObject({ status: 422 })
    })
    it('searches by a non-winning aliased specialist after deduplication', async () => {
        const rawCatalog = [
            makeCatalogItem({
                key: 'sales_west:0:pq_orders',
                specialist: 'sales_west',
                name: 'pq_orders',
                purpose: 'Orders list',
                hash: 'h_orders',
                version: '2'
            }),
            makeCatalogItem({
                key: 'billing_east:0:pq_orders',
                specialist: 'billing_east',
                name: 'pq_orders',
                purpose: 'Orders list',
                hash: 'h_orders',
                version: '1'
            })
        ]
        mockGetHarness.mockResolvedValue({ name: 'team-harness', workspaceId: 'ws-1' })
        mockRuntime.mockResolvedValue({ DashFlowError: MockDashFlowError, catalogAsync: jest.fn(async () => rawCatalog) })

        const all = await listHarnessQueries('team-harness', 'ws-1')
        expect(all.queries).toHaveLength(1)
        expect(all.queries[0].specialist).toBe('sales_west')
        expect(all.queries[0].specialists).toEqual(['sales_west', 'billing_east'])

        const byAlias = await listHarnessQueries('team-harness', 'ws-1', { q: 'billing_east' })
        expect(byAlias.queries.map((item) => item.key)).toEqual(['sales_west:0:pq_orders'])
        const byWinner = await listHarnessQueries('team-harness', 'ws-1', { q: 'sales_west orders' })
        expect(byWinner.queries).toHaveLength(1)
        const none = await listHarnessQueries('team-harness', 'ws-1', { q: 'unknown_team' })
        expect(none.queries).toHaveLength(0)
    })
})

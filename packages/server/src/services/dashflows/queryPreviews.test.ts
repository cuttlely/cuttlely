import { clearQueryPreviewCache, previewHarnessQueries } from './queryPreviews'
import harnessesService from '../harnesses'

const mockBindingFingerprints = new Map([['analyst:0', 'binding-one']])
const mockConnectionFingerprints = new Map([['analyst:0', 'connection-one']])
jest.mock('./sourceResolution', () => ({
    resolveCardSources: jest.fn(async (name: string, workspace: string) => {
        const record = await harnessesService.getHarness(name, workspace)
        if (!record || record.workspaceId !== workspace || record.orphaned) throw new MockDashFlowError('Team harness not found.', 404)
        return {
            kind: 'harness',
            record,
            items: await mockCatalogAsync(record),
            bindingFingerprints: mockBindingFingerprints,
            connectionFingerprints: mockConnectionFingerprints
        }
    })
}))

jest.mock('../harnesses', () => ({
    __esModule: true,
    default: {
        getHarness: jest.fn()
    },
    loadHarness: jest.fn()
}))

jest.mock('./datasets', () => ({
    withDatasetVersions: jest.fn(async (record: any) => record)
}))

class MockDashFlowError extends Error {
    constructor(message: string, public status = 422) {
        super(message)
    }
}

const mockCatalogAsync = jest.fn()
const mockSourceFor = jest.fn()
const mockValidateSnapshot = jest.fn()
const mockCheckSourceArguments = jest.fn()

jest.mock('./index', () => ({
    runtime: async () => ({
        DashFlowError: MockDashFlowError,
        catalogAsync: mockCatalogAsync,
        sourceFor: mockSourceFor,
        validateSnapshot: mockValidateSnapshot,
        checkSourceArguments: mockCheckSourceArguments
    })
}))

const mockDesignReader = jest.fn()
jest.mock('./discovery', () => ({
    designReader: (...args: any[]) => mockDesignReader(...args)
}))

function makeItem(index: number, overrides: Record<string, unknown> = {}) {
    return {
        key: `analyst:0:pq_metric_${index}`,
        specialist: 'analyst',
        bindingIndex: 0,
        name: `pq_metric_${index}`,
        purpose: `Metric ${index}`,
        version: '1',
        hash: 'a'.repeat(64),
        params: [],
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ],
        ...overrides
    }
}

describe('previewHarnessQueries', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        clearQueryPreviewCache()
        mockBindingFingerprints.set('analyst:0', 'binding-one')
        mockConnectionFingerprints.set('analyst:0', 'connection-one')
        ;(harnessesService.getHarness as jest.Mock).mockResolvedValue({
            name: 'sales-pipeline',
            workspaceId: 'ws-a',
            orphaned: false
        })
        mockSourceFor.mockImplementation((_record: any, key: string) => ({
            pin: { name: key, sql: 'SELECT secret FROM internal_table', credential: 'cred-123' }
        }))
        mockValidateSnapshot.mockImplementation((raw: any) => ({
            rows: raw.rows,
            source: { observation: '2026-12-20T10:00:00Z' }
        }))
    })

    it('returns metadata and at most 25 sample rows with accurate truncated flag and never leaks SQL or credentials', async () => {
        const item = makeItem(1)
        mockCatalogAsync.mockResolvedValue([item])
        const manyRows = Array.from({ length: 30 }, (_, i) => ({ region: `R${i}`, amount: String(i * 10) }))
        const exec = jest.fn(async () => ({ rows: manyRows, sql: 'SELECT * FROM hidden', credential: 'secret-token' }))
        mockDesignReader.mockReturnValue(exec)

        const result = await previewHarnessQueries('sales-pipeline', {}, 'ws-a', 'user-1')
        expect(result.harness).toBe('sales-pipeline')
        expect(result.total).toBe(1)
        expect(result.nextKeys).toEqual([])
        expect(result.queries).toHaveLength(1)
        const q = result.queries[0]
        expect(q.status).toBe('ready')
        expect(q.preview?.count).toBe(30)
        expect(q.preview?.rows).toHaveLength(25)
        expect(q.preview?.truncated).toBe(true)
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('SELECT')
        expect(serialized).not.toContain('secret-token')
        expect(serialized).not.toContain('cred-123')
    })

    it('returns needs_params without executing when a required parameter has no default', async () => {
        const item = makeItem(1, {
            params: [{ name: 'month', type: 'date', required: true }]
        })
        mockCatalogAsync.mockResolvedValue([item])
        const exec = jest.fn()
        mockDesignReader.mockReturnValue(exec)

        const result = await previewHarnessQueries('sales-pipeline', {}, 'ws-a', 'user-1')
        expect(result.queries[0].status).toBe('needs_params')
        expect(result.queries[0].missingParams).toEqual(['month'])
        expect(exec).not.toHaveBeenCalled()
    })

    it('runs with supplied params when required inputs are provided', async () => {
        const item = makeItem(1, {
            params: [{ name: 'month', type: 'date', required: true }]
        })
        mockCatalogAsync.mockResolvedValue([item])
        const exec = jest.fn(async () => ({ rows: [{ region: 'North', amount: '42' }] }))
        mockDesignReader.mockReturnValue(exec)

        const result = await previewHarnessQueries(
            'sales-pipeline',
            { keys: [item.key], params: { [item.key]: { month: '2026-01-01' } } },
            'ws-a',
            'user-1'
        )
        expect(result.queries[0].status).toBe('ready')
        expect(exec).toHaveBeenCalledWith(item, { month: '2026-01-01' })
    })

    it('returns per-item failed on error or timeout without failing the batch', async () => {
        const okItem = makeItem(1)
        const badItem = makeItem(2)
        const slowItem = makeItem(3)
        mockCatalogAsync.mockResolvedValue([okItem, badItem, slowItem])
        const exec = jest.fn(async (item: any) => {
            if (item.key === badItem.key) throw new Error('boom')
            if (item.key === slowItem.key) {
                return await new Promise((resolve) => setTimeout(() => resolve({ rows: [] }), 200))
            }
            return { rows: [{ region: 'East', amount: '10' }] }
        })
        mockDesignReader.mockReturnValue(exec)

        const result = await previewHarnessQueries('sales-pipeline', {}, 'ws-a', 'user-1', { timeoutMs: 30 })
        expect(result.queries.map((q) => q.status)).toEqual(['ready', 'failed', 'failed'])
        expect(result.queries[2].message).toContain('timed out')
    })

    it('validates keys count and rejects unknown top-level fields with 422, and paginates nextKeys', async () => {
        const items = Array.from({ length: 12 }, (_, i) => makeItem(i + 1))
        mockCatalogAsync.mockResolvedValue(items)
        const exec = jest.fn(async () => ({ rows: [{ region: 'North', amount: '1' }] }))
        mockDesignReader.mockReturnValue(exec)

        await expect(previewHarnessQueries('sales-pipeline', { keys: items.slice(0, 9).map((i) => i.key) }, 'ws-a')).rejects.toMatchObject({
            status: 422
        })

        await expect(previewHarnessQueries('sales-pipeline', { unexpected: true }, 'ws-a')).rejects.toMatchObject({
            status: 422
        })

        const page1 = await previewHarnessQueries('sales-pipeline', {}, 'ws-a')
        expect(page1.total).toBe(12)
        expect(page1.queries).toHaveLength(8)
        expect(page1.nextKeys).toEqual(items.slice(8, 12).map((i) => i.key))

        const page2 = await previewHarnessQueries('sales-pipeline', { keys: page1.nextKeys }, 'ws-a')
        expect(page2.queries).toHaveLength(4)
        expect(page2.nextKeys).toEqual([])
    })

    it('returns 404 for cross-workspace, orphaned, or upload: harnesses', async () => {
        await expect(previewHarnessQueries('upload:file-1', {}, 'ws-a')).rejects.toMatchObject({ status: 404 })
        ;(harnessesService.getHarness as jest.Mock).mockResolvedValueOnce({
            name: 'sales-pipeline',
            workspaceId: 'ws-other',
            orphaned: false
        })
        await expect(previewHarnessQueries('sales-pipeline', {}, 'ws-a')).rejects.toMatchObject({ status: 404 })
        ;(harnessesService.getHarness as jest.Mock).mockResolvedValueOnce({
            name: 'sales-pipeline',
            workspaceId: 'ws-a',
            orphaned: true
        })
        await expect(previewHarnessQueries('sales-pipeline', {}, 'ws-a')).rejects.toMatchObject({ status: 404 })
    })

    it('enforces per-request concurrency of at most 2 and scopes cache by workspace', async () => {
        const items = Array.from({ length: 5 }, (_, i) => makeItem(i + 1))
        mockCatalogAsync.mockResolvedValue(items)
        let active = 0
        let maxActive = 0
        const exec = jest.fn(async () => {
            active++
            if (active > maxActive) maxActive = active
            await new Promise((resolve) => setTimeout(resolve, 15))
            active--
            return { rows: [{ region: 'West', amount: '5' }] }
        })
        mockDesignReader.mockReturnValue(exec)

        await previewHarnessQueries('sales-pipeline', {}, 'ws-a')
        expect(maxActive).toBeLessThanOrEqual(2)
        expect(exec).toHaveBeenCalledTimes(5)

        // Second call in same workspace hits cache.
        await previewHarnessQueries('sales-pipeline', {}, 'ws-a')
        expect(exec).toHaveBeenCalledTimes(5)

        // Different workspace must NOT reuse ws-a cache.
        ;(harnessesService.getHarness as jest.Mock).mockResolvedValue({
            name: 'sales-pipeline',
            workspaceId: 'ws-b',
            orphaned: false
        })
        await previewHarnessQueries('sales-pipeline', {}, 'ws-b')
        expect(exec).toHaveBeenCalledTimes(10)
    })

    it('returns unavailable for unknown keys and no_columns when tested columns are missing', async () => {
        const noCols = makeItem(1, { columns: [] })
        mockCatalogAsync.mockResolvedValue([noCols])
        const exec = jest.fn()
        mockDesignReader.mockReturnValue(exec)

        const result = await previewHarnessQueries('sales-pipeline', { keys: [noCols.key, 'analyst:0:missing'] }, 'ws-a')
        expect(result.queries[0].status).toBe('no_columns')
        expect(result.queries[1].status).toBe('unavailable')
        expect(exec).not.toHaveBeenCalled()
    })
})

it('changes preview cache identity for either fingerprint and disables caching without both', async () => {
    clearQueryPreviewCache()
    const item = makeItem(1)
    ;(harnessesService.getHarness as jest.Mock).mockResolvedValue({ workspaceId: 'ws-a' })
    mockCatalogAsync.mockResolvedValue([item])
    mockSourceFor.mockReturnValue({ pin: {} })
    mockValidateSnapshot.mockImplementation((raw) => raw)
    const read = jest.fn(async () => ({ rows: [{ amount: '1' }] }))
    const run = () => previewHarnessQueries('synthetic-harness', {}, 'ws-a', 'author', { readerFactory: () => read })
    mockBindingFingerprints.set('analyst:0', 'binding-a')
    mockConnectionFingerprints.set('analyst:0', 'connection-a')
    await run()
    await run()
    expect(read).toHaveBeenCalledTimes(1)
    mockBindingFingerprints.set('analyst:0', 'binding-b')
    await run()
    expect(read).toHaveBeenCalledTimes(2)
    mockConnectionFingerprints.set('analyst:0', 'connection-b')
    await run()
    expect(read).toHaveBeenCalledTimes(3)
    for (const map of [mockBindingFingerprints, mockConnectionFingerprints]) {
        map.clear()
        await run()
        await run()
    }
    expect(read).toHaveBeenCalledTimes(7)
})

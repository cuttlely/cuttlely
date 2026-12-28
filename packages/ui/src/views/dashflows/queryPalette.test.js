import { findCatalogQueryByKey, titleDifferentiatorMap } from './queryPalette'
import {
    canonicalQueryKey,
    dedupeQueries,
    matchesQuery,
    splitAndSortQueries,
    normalizeCatalogItem,
    tooltipForQuery,
    buildQueryCard,
    columnRole,
    inferCard,
    placeWithoutOverlap,
    resolveQueryBinding,
    suggestDrilldown
} from './queryPalette'

describe('queryPalette helpers', () => {
    it('classifies column types from tested Postgres column metadata', () => {
        expect(columnRole({ name: 'amount', type: 'numeric' })).toBe('number')
        expect(columnRole({ name: 'cnt', type: 'int8' })).toBe('number')
        expect(columnRole({ name: 'day', type: 'timestamptz' })).toBe('time')
        expect(columnRole({ name: 'region', type: 'text' })).toBe('text')
        expect(columnRole({ name: 'flag', type: 'boolean' })).toBe('other')
    })

    it('infers metric, trend, donut, bar, stacked, and table deterministically', () => {
        const kpi = inferCard(
            { name: 'pq_total_revenue', columns: [{ name: 'total_revenue', type: 'numeric' }] },
            { count: 1, rows: [{ total_revenue: '4200' }] }
        )
        expect(kpi.kind).toBe('metric')
        expect(kpi.valueField).toBe('total_revenue')
        expect(kpi.size).toEqual({ width: 320, height: 220 })

        const trend = inferCard(
            {
                name: 'pq_monthly_sales',
                columns: [
                    { name: 'month', type: 'date' },
                    { name: 'revenue', type: 'numeric' }
                ]
            },
            {
                count: 3,
                rows: [
                    { month: '2026-01-01', revenue: '10' },
                    { month: '2026-02-01', revenue: '20' }
                ]
            }
        )
        expect(trend.kind).toBe('trend')
        expect(trend.labelField).toBe('month')
        expect(trend.valueField).toBe('revenue')
        expect(trend.sort).toBe('source')

        const donut = inferCard(
            {
                name: 'pq_by_region',
                columns: [
                    { name: 'region', type: 'text' },
                    { name: 'amount', type: 'numeric' }
                ]
            },
            {
                count: 4,
                rows: [
                    { region: 'North', amount: '10' },
                    { region: 'South', amount: '20' }
                ]
            }
        )
        expect(donut.kind).toBe('donut')

        const barMany = inferCard(
            {
                name: 'pq_by_city',
                columns: [
                    { name: 'city', type: 'text' },
                    { name: 'amount', type: 'numeric' }
                ]
            },
            { count: 9, rows: [{ city: 'A', amount: '10' }] }
        )
        expect(barMany.kind).toBe('bar')
        expect(barMany.sort).toBe('value-desc')

        const stacked = inferCard(
            {
                name: 'pq_region_tier',
                columns: [
                    { name: 'region', type: 'text' },
                    { name: 'tier', type: 'text' },
                    { name: 'amount', type: 'numeric' }
                ]
            },
            {
                count: 6,
                rows: [
                    { region: 'North', tier: 'Gold', amount: '10' },
                    { region: 'North', tier: 'Silver', amount: '5' }
                ]
            }
        )
        expect(stacked.kind).toBe('stacked')
        expect(stacked.seriesField).toBe('tier')

        const table = inferCard(
            {
                name: 'pq_accounts',
                columns: [
                    { name: 'account', type: 'text' },
                    { name: 'revenue', type: 'numeric' },
                    { name: 'margin', type: 'numeric' }
                ]
            },
            { count: 10, rows: [{ account: 'Acme', revenue: '10', margin: '2' }] }
        )
        expect(table.kind).toBe('table')
        expect(table.columns).toEqual(['account', 'revenue', 'margin'])
        expect(table.size).toEqual({ width: 752, height: 420 })
    })

    it('reuses existing source bindings and enforces the 24 distinct request cap on large dashboards', () => {
        const existingCards = Array.from({ length: 24 }, (_, i) => ({
            id: `c${i}`,
            source: `analyst:0:pq_${i}`,
            hash: 'h'.repeat(64),
            params: { month: '2026-01-01' }
        }))
        const draft = { cards: existingCards }

        // Duplicate binding is reused and allowed even at 24 distinct requests.
        const reused = resolveQueryBinding(draft, { key: 'analyst:0:pq_0', hash: 'h'.repeat(64) }, { month: '2026-01-01' })
        expect(reused.refused).toBe(false)
        expect(reused.reused).toBe(true)

        // New distinct request beyond 24 is refused.
        const refused = resolveQueryBinding(draft, { key: 'analyst:0:pq_new', hash: 'h'.repeat(64) }, {})
        expect(refused.refused).toBe(true)
        expect(refused.message).toContain('24 distinct source requests')
    })

    it('buildQueryCard emits only schema-known required fields', () => {
        const res = buildQueryCard(
            { cards: [] },
            {
                key: 'analyst:0:pq_rev',
                name: 'pq_rev',
                purpose: 'Revenue by region',
                hash: 'a'.repeat(64),
                params: [{ name: 'month', type: 'date', default: '2026-01-01' }],
                columns: [
                    { name: 'region', type: 'text' },
                    { name: 'amount', type: 'numeric' }
                ]
            },
            { count: 3, rows: [{ region: 'North', amount: '120' }] },
            { x: 32, y: 48 },
            'Overview',
            'card-1'
        )
        expect(res.refused).toBe(false)
        expect(res.card).toEqual({
            id: 'card-1',
            kind: 'donut',
            title: 'Revenue by region',
            x: 32,
            y: 48,
            page: 'Overview',
            source: 'analyst:0:pq_rev',
            hash: 'a'.repeat(64),
            params: { month: '2026-01-01' },
            scope: 'Saved query · Revenue by region · month = 2026-01-01',
            valueField: 'amount',
            labelField: 'region'
        })
    })

    it('placeWithoutOverlap avoids existing cards and returns a non-overlapping coordinate', () => {
        const existing = [{ id: 'c1', x: 0, y: 0, width: 360, height: 448 }]
        const pos = placeWithoutOverlap(existing, { x: 16, y: 16 }, { width: 360, height: 448 })
        expect(pos.x >= 392 || pos.y >= 480).toBe(true)
    })

    it('suggestDrilldown suggests a detail table only on exact case-insensitive column match and supported kinds', () => {
        const draft = {
            cards: [{ id: 'detail-1', kind: 'table', title: 'Active accounts', columns: ['Region', 'Account'] }]
        }
        const suggestion = suggestDrilldown(draft, { id: 'bar-1', kind: 'bar', labelField: 'region' })
        expect(suggestion).toEqual({
            cardId: 'detail-1',
            targetTitle: 'Active accounts',
            matchField: 'region',
            detailField: 'Region'
        })
        expect(suggestDrilldown(draft, { id: 'kpi-1', kind: 'metric', labelField: 'region' })).toBeNull()
    })
})

describe('queryPalette catalog helpers', () => {
    it('matchesQuery requires all whitespace-separated terms across title, name, purpose, specialist, and columns', () => {
        const item = {
            key: 'revops:0:pq_pipeline_health',
            name: 'pq_pipeline_health',
            title: 'Pipeline health by quarter',
            purpose: 'Quarterly stage breakdown',
            specialist: 'revenue_ops',
            columns: [{ name: 'fiscal_quarter', type: 'text' }]
        }
        expect(matchesQuery(item, 'pipeline quarter')).toBe(true)
        expect(matchesQuery(item, 'revenue_ops fiscal_quarter')).toBe(true)
        expect(matchesQuery(item, 'pipeline missing_term')).toBe(false)
        expect(matchesQuery(item, '   ')).toBe(true)
    })

    it('splitAndSortQueries puts ready queries first with deterministic secondary sort', () => {
        const items = [
            { key: 'a:0:3', name: 'pq_untested', title: 'Alpha untested', columns: [] },
            { key: 'a:0:2', name: 'pq_zeta', title: 'Zeta metrics', columns: [{ name: 'val', type: 'numeric' }] },
            { key: 'a:0:1', name: 'pq_beta', title: 'Beta metrics', columns: [{ name: 'val', type: 'numeric' }] }
        ]
        const { ready, untested } = splitAndSortQueries(items)
        expect(ready.map((i) => i.key)).toEqual(['a:0:1', 'a:0:2'])
        expect(untested.map((i) => i.key)).toEqual(['a:0:3'])
    })

    it('dedupeQueries collapses same name+hash keeping best copy, records aliasKeys, and keeps different hashes', () => {
        expect(canonicalQueryKey({ name: ' PQ_A ', hash: 'h1', version: '1' })).toBe('pq_a|h1')
        expect(canonicalQueryKey({ name: 'PQ_A', hash: '', version: '2' })).toBe('pq_a|2')

        const { items, duplicatesRemoved } = dedupeQueries([
            { key: 's1:0:pq_a', name: 'pq_a', hash: 'h1', version: '1', columns: [] },
            {
                key: 's2:0:pq_a',
                name: 'pq_a',
                hash: 'h1',
                version: '1',
                columns: [{ name: 'c', type: 'text' }],
                testedAt: '2026-12-19T00:00:00Z'
            },
            {
                key: 's3:0:pq_a',
                name: 'pq_a',
                hash: 'h1',
                version: '2',
                columns: [{ name: 'c', type: 'text' }],
                testedAt: '2026-12-18T00:00:00Z'
            },
            {
                key: 's4:0:pq_a',
                name: 'pq_a',
                hash: 'h2',
                version: '1',
                columns: [{ name: 'c', type: 'text' }]
            }
        ])
        expect(items).toHaveLength(2)
        expect(duplicatesRemoved).toBe(2)
        expect(items[0].key).toBe('s3:0:pq_a')
        expect(items[0].copies).toBe(3)
        expect(items[0].aliasKeys).toEqual(['s1:0:pq_a', 's2:0:pq_a'])
        expect(items[1].key).toBe('s4:0:pq_a')

        const tip = tooltipForQuery({ ...items[0], specialist: 's3', purpose: 'Long description' }, 'My Title')
        expect(tip).toContain('My Title')
        expect(tip).toContain('Also saved on 2 other specialists')

        // Distinct bindingHash keeps same-name same-hash queries separate
        const multiBinding = dedupeQueries([
            { key: 'a:0:pq_x', name: 'pq_x', hash: 'h1', bindingHash: 'conn_1', columns: [{ name: 'c', type: 'text' }] },
            { key: 'b:0:pq_x', name: 'pq_x', hash: 'h1', bindingHash: 'conn_2', columns: [{ name: 'c', type: 'text' }] }
        ])
        expect(multiBinding.items).toHaveLength(2)

        // Required params without defaults immediately classify as needs_params
        const normalized = normalizeCatalogItem({
            key: 'a:0:pq_param',
            name: 'pq_param',
            columns: [{ name: 'c', type: 'text' }],
            params: [
                { name: 'region', type: 'text', required: true },
                { name: 'limit', type: 'integer', required: true, default: 10 }
            ]
        })
        expect(normalized.status).toBe('needs_params')
        expect(normalized.missingParams).toEqual(['region'])
    })
})

describe('findCatalogQueryByKey', () => {
    const catalog = [
        { key: 'spec_a:0:pq_orders', aliasKeys: ['spec_b:0:pq_orders', 'spec_c:0:pq_orders'] },
        { key: 'spec_d:0:pq_other', aliasKeys: [] }
    ]

    it('resolves kept keys and alias keys of deduplicated copies for drops and the inspector', () => {
        expect(findCatalogQueryByKey(catalog, 'spec_a:0:pq_orders')?.key).toBe('spec_a:0:pq_orders')
        // An existing card bound to a deduplicated copy still resolves to the kept entry.
        expect(findCatalogQueryByKey(catalog, 'spec_c:0:pq_orders')?.key).toBe('spec_a:0:pq_orders')
        expect(findCatalogQueryByKey(catalog, 'spec_d:0:pq_other')?.key).toBe('spec_d:0:pq_other')
    })

    it('returns null for unknown keys and invalid input', () => {
        expect(findCatalogQueryByKey(catalog, 'missing:0:pq')).toBeNull()
        expect(findCatalogQueryByKey(undefined, 'spec_a:0:pq_orders')).toBeNull()
        expect(findCatalogQueryByKey(catalog, '')).toBeNull()
    })
})

describe('deduplicated specialist search', () => {
    it('keeps every contributing specialist and matches a search for a non-winning aliased specialist', () => {
        const { items } = dedupeQueries([
            {
                key: 'sales_west:0:pq_orders',
                specialist: 'sales_west',
                name: 'pq_orders',
                hash: 'h1',
                version: '2',
                columns: [{ name: 'c', type: 'text' }]
            },
            {
                key: 'billing_east:0:pq_orders',
                specialist: 'billing_east',
                name: 'pq_orders',
                hash: 'h1',
                version: '1',
                columns: [{ name: 'c', type: 'text' }]
            },
            { key: 'support_north:0:pq_orders', specialist: 'support_north', name: 'pq_orders', hash: 'h1', version: '1', columns: [] }
        ])
        expect(items).toHaveLength(1)
        expect(items[0].key).toBe('sales_west:0:pq_orders')
        expect(items[0].specialists).toEqual(['sales_west', 'billing_east', 'support_north'])
        expect(matchesQuery(items[0], 'billing_east')).toBe(true)
        expect(matchesQuery(items[0], 'support_north orders')).toBe(true)
        expect(matchesQuery(items[0], 'unknown_team')).toBe(false)
    })
})

describe('titleDifferentiatorMap', () => {
    it('differentiates colliding titles by specialist, then distinguishing column, then short hash', () => {
        const bySpec = titleDifferentiatorMap([
            { key: 'a:0:pq_1', title: 'Open tickets', specialist: 'Tier 1', columns: [{ name: 'id' }], hash: '1111abcd' },
            { key: 'b:0:pq_2', title: 'Open tickets', specialist: 'Tier 2', columns: [{ name: 'id' }], hash: '2222efgh' }
        ])
        expect(bySpec.get('a:0:pq_1')).toBe('Tier 1')
        expect(bySpec.get('b:0:pq_2')).toBe('Tier 2')

        const byCol = titleDifferentiatorMap([
            { key: 'a:0:pq_1', title: 'Revenue', specialist: 'Finance', columns: [{ name: 'month' }, { name: 'region' }], hash: 'aaaa' },
            { key: 'a:0:pq_2', title: 'Revenue', specialist: 'Finance', columns: [{ name: 'month' }, { name: 'segment' }], hash: 'bbbb' }
        ])
        expect(byCol.get('a:0:pq_1')).toBe('has region')
        expect(byCol.get('a:0:pq_2')).toBe('has segment')

        const byHash = titleDifferentiatorMap([
            { key: 'a:0:pq_1', title: 'Revenue', specialist: 'Finance', columns: [{ name: 'month' }], hash: 'abcd9999' },
            { key: 'a:0:pq_2', title: 'Revenue', specialist: 'Finance', columns: [{ name: 'month' }], hash: 'ef018888' }
        ])
        expect(byHash.get('a:0:pq_1')).toBe('#abcd')
        expect(byHash.get('a:0:pq_2')).toBe('#ef01')
    })
})

it('uses the first numeric field in tested order without consulting field names', () => {
    const result = inferCard(
        {
            name: 'pq_synthetic',
            columns: [
                { name: 'first_measure', type: 'numeric' },
                { name: 'revenue_total', type: 'numeric' }
            ]
        },
        { count: 1, rows: [{ first_measure: '1', revenue_total: '2' }] }
    )
    expect(result.valueField).toBe('first_measure')
})

it('retains column roles, parameter descriptors, compatibility and current markers', () => {
    const item = {
        key: 'synthetic:0:query',
        columns: [{ name: 'amount', type: 'numeric', role: 'number' }],
        params: [{ name: 'limit', type: 'int8', control: 'integer', help: 'Enter an exact integer.' }],
        compatibility: { compatible: true, slots: { valueField: ['amount'] } },
        current: true
    }
    expect(normalizeCatalogItem(item)).toMatchObject(item)
})

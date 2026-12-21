import { buildQueryCard, columnRole, inferCard, placeWithoutOverlap, resolveQueryBinding, suggestDrilldown } from './queryPalette'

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

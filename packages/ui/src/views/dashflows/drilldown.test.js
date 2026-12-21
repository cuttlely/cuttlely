import { resolveDrilldown } from './drilldown'

const detailCard = {
    id: 'detail-accounts',
    title: 'All Accounts',
    kind: 'table',
    columns: ['account_name', 'tier', 'segment', 'next_renewal']
}

const dateBucketsConfig = {
    asOf: '2026-12-10',
    buckets: [
        { value: 'Past due / <0d', maxDays: -1 },
        { value: '0-89 days', minDays: 0, maxDays: 89 },
        { value: '90-179 days', minDays: 90, maxDays: 179 },
        { value: '180-364 days', minDays: 180, maxDays: 364 },
        { value: '365+ days', minDays: 365 },
        { value: 'No renewal date', missing: true }
    ]
}

describe('resolveDrilldown', () => {
    it('matches date buckets with exact boundary days and missing/unparseable dates', () => {
        const rows = [
            { account_name: 'Past Due Co', next_renewal: '2026-12-09' }, // -1
            { account_name: 'Day 0 Co', next_renewal: '2026-12-10' }, // 0
            { account_name: 'Day 89 Co', next_renewal: '2027-03-09T12:00:00Z' }, // 89
            { account_name: 'Day 90 Co', next_renewal: '2027-03-10' }, // 90
            { account_name: 'Day 179 Co', next_renewal: '2027-06-07' }, // 179
            { account_name: 'Day 180 Co', next_renewal: '2027-06-08' }, // 180
            { account_name: 'Day 364 Co', next_renewal: '2027-12-09' }, // 364
            { account_name: 'Day 365 Co', next_renewal: '2027-12-10' }, // 365
            { account_name: 'Null Date Co', next_renewal: null },
            { account_name: 'Empty Date Co', next_renewal: '' },
            { account_name: 'Bad Date Co', next_renewal: 'TBD' }
        ]
        const summaryCard = {
            id: 'horizons',
            kind: 'table',
            columns: ['renewal_horizon', 'accounts'],
            drilldown: {
                cardId: 'detail-accounts',
                matchField: 'renewal_horizon',
                detailField: 'next_renewal',
                dateBuckets: dateBucketsConfig
            }
        }
        const definition = { cards: [summaryCard, detailCard] }
        const detailSnapshots = { 'detail-accounts': { rows, source: {} } }
        const pick = (bucket) =>
            resolveDrilldown({
                card: summaryCard,
                summaryRow: { renewal_horizon: bucket, accounts: 1 },
                definition,
                detailSnapshots
            }).rows.map((r) => r.account_name)

        expect(pick('Past due / <0d')).toEqual(['Past Due Co'])
        expect(pick('0-89 days')).toEqual(['Day 0 Co', 'Day 89 Co'])
        expect(pick('90-179 days')).toEqual(['Day 90 Co', 'Day 179 Co'])
        expect(pick('180-364 days')).toEqual(['Day 180 Co', 'Day 364 Co'])
        expect(pick('365+ days')).toEqual(['Day 365 Co'])
        expect(pick('No renewal date')).toEqual(['Null Date Co', 'Empty Date Co', 'Bad Date Co'])
        expect(pick('Unknown bucket')).toEqual([])
    })

    it('supports equality matching, valueMap, where filtering, empty values, and preserves stored order', () => {
        const rows = [
            { account_name: 'Third', segment: 'Strategic', tier: 'CRITICAL', status: 'No Signal' },
            { account_name: 'First', segment: 'Strategic', tier: 'MODERATE', status: 'No Signal' },
            { account_name: 'Second', segment: 'Strategic', tier: 'HIGH', status: 'Active' },
            { account_name: 'Fourth', segment: 'Corporate', tier: 'HIGH', status: 'No Signal' }
        ]
        const definition = { cards: [detailCard] }
        const detailSnapshots = { 'detail-accounts': { rows, source: {} } }

        const barCard = {
            id: 'seg-bar',
            kind: 'bar',
            labelField: 'segment',
            drilldown: {
                cardId: 'detail-accounts',
                where: [{ field: 'tier', in: ['CRITICAL', 'HIGH'] }]
            }
        }
        const res = resolveDrilldown({
            card: barCard,
            summaryRow: { segment: 'Strategic', cnt: 2 },
            definition,
            detailSnapshots
        })
        expect(res.rows.map((r) => r.account_name)).toEqual(['Third', 'Second'])
        expect(res.label).toBe('Accounts')

        const mappedCard = {
            id: 'status-donut',
            kind: 'donut',
            labelField: 'status_label',
            drilldown: {
                cardId: 'detail-accounts',
                detailField: 'status',
                valueMap: { 'Missing Signal': 'No Signal' }
            }
        }
        const mapped = resolveDrilldown({
            card: mappedCard,
            summaryRow: { status_label: 'Missing Signal' },
            definition,
            detailSnapshots
        })
        expect(mapped.rows.map((r) => r.account_name)).toEqual(['Third', 'First', 'Fourth'])

        const nullValue = resolveDrilldown({
            card: barCard,
            summaryRow: { segment: null },
            definition,
            detailSnapshots
        })
        expect(nullValue.rows).toEqual([])
    })

    it('returns all rows beyond 100 without slicing and surfaces partial/unavailable states', () => {
        const rows = Array.from({ length: 260 }, (_, i) => ({
            account_name: 'Account ' + i,
            tier: 'HIGH'
        }))
        const card = {
            id: 'tier-bar',
            kind: 'bar',
            labelField: 'tier',
            drilldown: { cardId: 'detail-accounts', label: 'High-tier accounts' }
        }
        const res = resolveDrilldown({
            card,
            summaryRow: { tier: 'HIGH' },
            definition: { cards: [card, detailCard] },
            detailSnapshots: {
                'detail-accounts': { rows, source: { selection: { shown: 260, total: 400 } } }
            }
        })
        expect(res.rows).toHaveLength(260)
        expect(res.label).toBe('High-tier accounts')
        expect(res.partial).toEqual({ shown: 260, total: 400 })

        const unavailable = resolveDrilldown({
            card,
            summaryRow: { tier: 'HIGH' },
            definition: { cards: [card] },
            detailSnapshots: {}
        })
        expect(unavailable).toEqual({ unavailable: true })
    })

    it('narrows stacked-chart drilldown by both labelField and seriesField', () => {
        const rows = [
            { account_name: 'East High 1', region: 'East', tier: 'High' },
            { account_name: 'East Low 1', region: 'East', tier: 'Low' },
            { account_name: 'West High 1', region: 'West', tier: 'High' }
        ]
        const stackedCard = {
            id: 'region-tier-stacked',
            kind: 'stacked',
            labelField: 'region',
            seriesField: 'tier',
            drilldown: { cardId: 'detail-accounts' }
        }
        const res = resolveDrilldown({
            card: stackedCard,
            summaryRow: { region: 'East', tier: 'High', cnt: 1 },
            definition: { cards: [stackedCard, detailCard] },
            detailSnapshots: { 'detail-accounts': { rows, source: {} } }
        })
        expect(res.rows.map((r) => r.account_name)).toEqual(['East High 1'])

        const stackedWithWhere = {
            ...stackedCard,
            drilldown: { cardId: 'detail-accounts', where: [{ field: 'tier', in: ['High', 'Low'] }] }
        }
        const resWithWhere = resolveDrilldown({
            card: stackedWithWhere,
            summaryRow: { region: 'East', tier: 'High', cnt: 1 },
            definition: { cards: [stackedWithWhere, detailCard] },
            detailSnapshots: { 'detail-accounts': { rows, source: {} } }
        })
        expect(resWithWhere.rows.map((r) => r.account_name)).toEqual(['East High 1'])
    })
})

import { parseDashboard, portableBindings, portableDefinition, stageDefinition } from './dashboardTransfer'

const binding = {
    id: 'sales',
    source: 'sales:0:regions',
    params: { deal_id: '9223372036854775807' },
    valueField: 'amount',
    labelField: 'region',
    scope: 'Regional sales'
}
const layout = { id: 'sales', title: 'Regional sales', kind: 'bar', x: 12, y: 62 }
const card = { ...binding, ...layout, hash: 'ab'.repeat(32) }
const native = { title: 'Sales', harness: 'Analyst', visibility: 'personal', intervalSeconds: 0, cards: [card] }
const audience = { field: 'region', readers: [{ userId: 'internal', values: ['EU'] }] }
const review = { messages: ['private'], resolved: false }

it('exports only editable design fields and rebuilds the destination scope without reading the file for grants', () => {
    const current = {
        ...native,
        visibility: 'team',
        intervalSeconds: 604800,
        refreshOnOpenSeconds: 86400,
        audience,
        snapshot: { rows: [1] },
        publicToken: 'private',
        cards: [{ ...card, review, credential: 'private', rows: [1] }]
    }
    const design = portableDefinition(current)
    expect(design).toEqual(native)
    expect(parseDashboard(JSON.stringify(design))).toEqual(native)
    expect(stageDefinition(design, current, true)).toEqual({
        ...native,
        visibility: 'team',
        intervalSeconds: 604800,
        refreshOnOpenSeconds: 86400,
        audience,
        cards: [{ ...card, review }]
    })
    expect(stageDefinition(design, { ...native, visibility: undefined }, true).visibility).toBeUndefined()
    expect(stageDefinition(design, { cards: [], title: 'New' }, false)).toEqual(native)
})

it('keeps full canvas, lookups, formatting and comparisons intact without offering lossy bound conversion', () => {
    const advanced = {
        ...native,
        layout: 'canvas',
        accent: '#123456',
        blocks: [{ kind: 'text', id: 'a', text: 'Sales', width: 200, height: 32, x: 100, y: 120 }],
        cards: [
            {
                ...card,
                formats: { amount: { type: 'currency', currency: 'USD', decimals: 2 } },
                lookup: {
                    source: 'geo',
                    hash: card.hash,
                    params: {},
                    leftKey: 'region',
                    rightKey: 'name',
                    field: 'country',
                    alias: 'country_name'
                }
            },
            {
                ...card,
                id: 'period',
                aggregateSql: 'SELECT SUM(amount) AS amount FROM source',
                comparison: {
                    dateField: 'booked',
                    priorStart: '2025-01-01',
                    priorEnd: '2025-03-31',
                    currentStart: '2026-01-01',
                    currentEnd: '2026-03-31'
                }
            }
        ]
    }
    expect(portableDefinition(advanced)).toEqual(advanced)
    expect(parseDashboard(JSON.stringify(advanced))).toEqual(advanced)
    expect(portableBindings(advanced)).toBeNull()
})

it('projects the same bound layout used by the CLI and keeps parameters exact', () => {
    const bound = {
        template: { format: 'cuttlely.dashflow-layout.v1', title: 'Sales', cards: [layout] },
        harness: native.harness,
        bindings: [binding]
    }
    expect(portableBindings(native)).toEqual(bound)
    expect(parseDashboard(JSON.stringify(bound))).toEqual(bound)
    expect(() => parseDashboard(JSON.stringify(bound.template))).toThrow(/Import layout/)
    expect(() => parseDashboard(JSON.stringify({ ...bound, bindings: [{ ...binding, rows: ['private'] }] }))).toThrow()
})
it.each([
    { audience },
    { snapshot: { rows: [1] } },
    { intervalSeconds: 604800 },
    { visibility: 'team' },
    { delivery: 'weekly' },
    { cards: [{ ...card, review }] },
    { cards: [{ ...card, lookup: { params: { rows: [1] } } }] },
    { cards: [{ ...card, columns: [{ data: 1 }] }] }
])('refuses private fields and extra data %#', (patch) => {
    expect(() => parseDashboard(JSON.stringify({ ...native, ...patch }))).toThrow()
})
it.each([
    { harness: 'upload:private' },
    { blocks: [{ kind: 'image', src: 'data:image/png;base64,AAAA' }] },
    { cards: [{ ...card, params: { apiKey: 'private' } }] },
    { cards: [{ ...card, params: { filter: 'secret=abc' } }] },
    { cards: [{ ...card, params: { deal: { rows: [1] } } }] }
])('disables unsafe exports %#', (patch) => {
    expect(() => portableDefinition({ ...native, ...patch })).toThrow()
})

test('portableDefinition and parseDashboard preserve briefStyle, grain, and priorityColumns', () => {
    const { portableDefinition, parseDashboard } = require('./dashboardTransfer')
    const def = {
        title: 'Exec board',
        harness: 'analyst',
        visibility: 'personal',
        intervalSeconds: 0,
        briefStyle: 'dark',
        cards: [
            {
                id: 't1',
                kind: 'table',
                title: 'Accounts',
                x: 0,
                y: 0,
                source: 'analyst:0:accounts',
                hash: 'a'.repeat(64),
                scope: 'All',
                params: {},
                columns: ['account_name', 'risk_tier', 'acv'],
                grain: 'accounts',
                priorityColumns: ['account_name', 'risk_tier'],
                valueField: '',
                labelField: ''
            }
        ]
    }
    const exported = portableDefinition(def)
    expect(exported.briefStyle).toBe('dark')
    expect(exported.cards[0].grain).toBe('accounts')
    expect(exported.cards[0].priorityColumns).toEqual(['account_name', 'risk_tier'])
    const parsed = parseDashboard(JSON.stringify(exported))
    expect(parsed).toEqual(exported)
})

it('keeps the destination public CSV export opt-in when applying dashboard JSON edits', () => {
    const design = { title: 'Renamed', harness: 'sample-sales', cards: [] }
    const current = { title: 'Sales', harness: 'sample-sales', cards: [], visibility: 'personal', allowPublicCsvExport: true }
    expect(stageDefinition(design, current, true).allowPublicCsvExport).toBe(true)
    expect(stageDefinition(design, { ...current, allowPublicCsvExport: undefined }, true)).not.toHaveProperty('allowPublicCsvExport')
    // A JSON file cannot turn the opt-in on by itself.
    expect(stageDefinition({ ...design }, { ...current, allowPublicCsvExport: false }, true)).not.toHaveProperty('allowPublicCsvExport')
})

it('preserves card drilldown in portable dashboard definitions', () => {
    const drilldown = {
        cardId: 'detail-table',
        matchField: 'renewal_horizon',
        detailField: 'next_renewal',
        columns: ['account_name', 'next_renewal'],
        label: 'Accounts',
        dateBuckets: {
            asOf: '2026-12-10',
            buckets: [
                { value: '0-89 days', minDays: 0, maxDays: 89 },
                { value: 'No renewal date', missing: true }
            ]
        },
        valueMap: { 'No date': 'No renewal date' },
        where: [{ field: 'tier', in: ['CRITICAL', 'HIGH'] }]
    }
    const exported = portableDefinition({
        title: 'Portable drilldown',
        theme: 'light',
        harness: 'sample-sales',
        cards: [
            {
                id: 'summary',
                kind: 'table',
                title: 'Summary',
                x: 0,
                y: 0,
                source: 'sample:0:summary',
                hash: 'a'.repeat(64),
                scope: 'Summary',
                params: {},
                columns: ['renewal_horizon', 'cnt'],
                drilldown
            }
        ]
    })
    expect(exported.cards[0].drilldown).toEqual(drilldown)
    expect(portableBindings(exported)).toBeNull()
})

const filters = [
    {
        id: 'dates',
        label: 'Dates',
        scope: 'dashboard',
        control: 'date-range',
        targets: [{ cardId: 'sales', param: 'start_date', endParam: 'end_date' }]
    },
    { id: 'area', label: 'Area', scope: 'card', control: 'value', targets: [{ cardId: 'sales', param: 'area' }], options: ['ALL', 'EMEA'] }
]
it('keeps filter definitions across JSON and staging, refuses lossy templates, and permits explicit removal', () => {
    const def = { ...native, filters }
    expect(portableDefinition(def).filters).toEqual(filters)
    expect(parseDashboard(JSON.stringify(def)).filters).toEqual(filters)
    expect(portableBindings(def)).toBeNull()
    const staged = stageDefinition(
        { ...def, cards: [{ ...card, title: 'New title' }] },
        { ...def, visibility: 'team', audience, intervalSeconds: 604800, allowPublicCsvExport: true },
        true
    )
    expect(staged.filters).toEqual(filters)
    expect(staged.cards[0].title).toBe('New title')
    expect(staged).toMatchObject({ audience, intervalSeconds: 604800, allowPublicCsvExport: true, visibility: 'team' })
    expect(stageDefinition(native, def, true)).not.toHaveProperty('filters')
    expect(stageDefinition({ ...native, filters: [] }, def, true).filters).toEqual([])
})
it.each([
    [{ ...filters[0], endBoundary: 'exclusive' }],
    [{ ...filters[0], scope: 'page' }],
    [{ ...filters[0], targets: [] }],
    [{ ...filters[0], targets: [{ cardId: 'sales', param: 1 }] }],
    Array.from({ length: 13 }, (_, i) => ({ ...filters[0], id: 'f' + i })),
    [{ ...filters[0], targets: [{ cardId: 'absent', param: 'day' }] }]
])('refuses malformed filter designs before a request (%j)', (...args) => {
    const value = args.length === 1 ? args[0] : args
    expect(() => parseDashboard(JSON.stringify({ ...native, filters: value }))).toThrow()
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as dash from './dashflows.mjs'
import * as query from './runtime/pinned-query.mjs'
import * as audience from './dashflow-audience.mjs'
import * as filters from './dashflow-filters.mjs'
import { sameDashboardBindings, sameDashboardData } from './dashflow-revisions.mjs'
import { layoutTemplate } from './dashflow-template.mjs'

export function fixture(end = '<', type = 'date') {
    const pin = {
        id: 'range',
        name: 'pq_range',
        version: 1,
        testedStamp: 'synthetic',
        sql: `SELECT day, amount FROM synthetic_days WHERE day::${type} >= :start AND day::${type} ${end} :end LIMIT 100`,
        params: [
            { name: 'start', type, default: '2026-01-01', min: '2026-01-01', max: '2026-12-31' },
            {
                name: 'end',
                type,
                default: end === '<' ? '2027-01-01' : '2026-12-31',
                min: end === '<' ? '2026-01-02' : '2026-01-01',
                max: end === '<' ? '2027-01-01' : '2026-12-31'
            }
        ],
        testedColumns: [
            { name: 'day', type: 'date' },
            { name: 'amount', type: 'numeric' }
        ]
    }
    const record = {
        name: 'synthetic',
        chatflowId: 'canvas',
        specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [pin] } }] }]
    }
    const item = dash.catalog(record)[0]
    const card = {
        id: 'a',
        title: 'Days',
        source: item.key,
        hash: item.hash,
        kind: 'table',
        params: {},
        scope: 'Saved private scope',
        columns: ['day', 'amount'],
        x: 0,
        y: 0
    }
    const definition = {
        title: 'Synthetic days',
        harness: record.name,
        intervalSeconds: 0,
        cards: [card],
        filters: [
            {
                id: 'period',
                label: 'Period',
                scope: 'dashboard',
                control: 'date-range',
                targets: [{ cardId: 'a', param: 'start', endParam: 'end' }]
            }
        ]
    }
    return { pin, record, item, card, definition }
}

test('range comparisons have SQL-bound operand types without changing statement identity', () => {
    const { pin, item } = fixture()
    assert.equal(typeof query.paramComparisons, 'function')
    assert.deepEqual(query.paramComparisons(pin).get('start'), { bound: 'lower-inclusive', operandType: 'date', dayOperand: true })
    assert.deepEqual(query.paramComparisons(pin).get('end'), { bound: 'upper-exclusive', operandType: 'date', dayOperand: true })
    assert.equal(item.hash, query.compilePinned(pin).statementHash)
})

test('filters survive draft validation and portable layout, frozen publication omits them', () => {
    const { definition } = fixture()
    const checked = dash.validateDefinition(definition)
    assert.deepEqual(checked.filters, definition.filters)
    assert.deepEqual(dash.publicationLayout(checked).filters, definition.filters)
    assert.equal(Object.hasOwn(dash.projectFrozenPublicationLayout(checked), 'filters'), false)
})

test('interactive readers clear lookup parameters and replace saved parameter scope', () => {
    assert.equal(typeof audience.readerSafeSnapshotCard, 'function')
    const source = {
        params: { hidden: 'private-value' },
        scope: 'hidden = private-value',
        effectiveConnectionFingerprint: 'internal',
        lookup: { params: { secret_period: 'private-year' }, scope: 'private-year' }
    }
    const safe = audience.readerSafeSnapshotCard({ cardId: 'a', source, rows: [] }, 'Saved query · Days')
    assert.deepEqual(safe.source.params, {})
    assert.deepEqual(safe.source.lookup.params, {})
    assert.equal(safe.source.lookup.scope, 'Saved query · Days')
    assert.equal(Object.hasOwn(safe.source, 'effectiveConnectionFingerprint'), false)
    assert.throws(() => audience.readerSafeSnapshotCard({ source }))
})

test('displayed inclusive ranges convert separately for inclusive and exclusive sources', () => {
    for (const op of ['<', '<=']) {
        const { definition, item } = fixture(op)
        assert.deepEqual(filters.validateFilters(definition, [item]), [])
        const [d] = filters.resolveFilterDescriptors(definition, ['period'], [item])
        assert.deepEqual(d.defaultValue, { start: '2026-01-01', end: '2026-12-31' })
        assert.deepEqual(d.range, {
            start: { required: false, min: '2026-01-01', max: '2026-12-31' },
            end: { required: false, min: '2026-01-01', max: '2026-12-31' }
        })
        for (const key of ['min', 'max', 'required', 'allowedValues', 'dependsOn', 'choicesByParent'])
            assert.equal(Object.hasOwn(d, key), false)
        const days = { start: '2026-10-01', end: '2026-12-31' }
        const sent = filters.rangeParamValues(item.params[0], item.params[1], days)
        assert.deepEqual(sent, { start: days.start, end: op === '<' ? '2027-01-01' : days.end })
        assert.deepEqual(filters.rangeDisplayDays(item.params[0], item.params[1], sent), days)
        assert.deepEqual(query.collectParamProblems(item.params, sent).problems, [])
    }
})

test('separate range boundary choices merge after per-target end conversion', () => {
    const a = fixture('<='),
        b = fixture('<')
    b.card.id = 'b'
    b.card.source = b.item.key = 'analyst:1:other'
    a.item.params[0].allowedValues = ['2026-01-01', '2026-04-01']
    b.item.params[0].allowedValues = ['2026-01-01', '2026-07-01']
    a.item.params[1].allowedValues = ['2026-06-30', '2026-12-31']
    b.item.params[1].allowedValues = ['2026-07-01', '2027-01-01']
    a.definition.cards.push(b.card)
    a.definition.filters[0].targets.push({ cardId: 'b', param: 'start', endParam: 'end' })
    const [d] = filters.resolveFilterDescriptors(a.definition, ['period'], [a.item, b.item])
    assert.deepEqual(d.range.start.allowedValues, ['2026-01-01'])
    assert.deepEqual(d.range.end.allowedValues, ['2026-06-30', '2026-12-31'])
    b.item.params[1].allowedValues = ['2026-06-30']
    assert.ok(
        filters
            .validateFilters(a.definition, [a.item, b.item])
            .some((p) => p.code === 'filter_options_undeclared' && p.message.includes('Through'))
    )
})

test('converted boundary admission is equivalent to the raw validator over a broad day window', () => {
    for (const op of ['<', '<=']) {
        const { definition, item } = fixture(op),
            filter = definition.filters[0]
        item.params[0].allowedValues = ['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']
        item.params[1].allowedValues =
            op === '<' ? ['2026-04-01', '2026-07-01', '2026-10-01', '2027-01-01'] : ['2026-03-31', '2026-06-30', '2026-09-30', '2026-12-31']
        const range = filters.rangeBoundaryConstraints(filter, definition, [item])
        for (let i = -400; i <= 765; i++) {
            const day = new Date(Date.parse('2026-01-01') + i * 86400000).toISOString().slice(0, 10)
            const values = filters.rangeParamValues(...item.params, { start: day, end: day })
            for (const [index, boundary] of ['start', 'end'].entries()) {
                const spec = item.params[index]
                const displayed = filters.rangeBoundaryParamSpec({ range, defaultValue: {} }, boundary)
                assert.equal(
                    query.collectParamProblems([displayed], { [boundary]: day }).problems.length === 0,
                    query.collectParamProblems([spec], { [spec.name]: values[spec.name] }).problems.length === 0,
                    `${op} ${boundary} ${day}`
                )
            }
        }
    }
})

test('timestamp boundaries round inward and Berlin calendar midnights carry their own offsets', () => {
    const start = {
        name: 'start',
        type: 'timestamptz',
        comparison: { bound: 'lower-inclusive', operandType: 'timestamptz', dayOperand: false }
    }
    const end = {
        name: 'end',
        type: 'timestamptz',
        comparison: { bound: 'upper-exclusive', operandType: 'timestamptz', dayOperand: false }
    }
    const days = { start: '2026-10-01', end: '2026-12-31' }
    const params = filters.rangeParamValues(start, end, days, 'Europe/Berlin')
    assert.deepEqual(params, { start: '2026-10-01T00:00:00+02:00', end: '2027-01-01T00:00:00+01:00' })
    assert.deepEqual(filters.rangeDisplayDays(start, end, params, 'Europe/Berlin'), days)
    const { item, definition } = fixture()
    item.params = [
        { ...start, min: '2026-01-01T12:00:00Z' },
        {
            ...end,
            min: '2026-01-01T12:00:00Z',
            max: '2027-01-01T12:00:00Z',
            allowedValues: ['2026-07-01T00:00:00+00:00', '2026-07-01T12:00:00Z']
        }
    ]
    const range = filters.rangeBoundaryConstraints(definition.filters[0], definition, [item])
    assert.equal(range.start.min, '2026-01-02')
    assert.equal(range.end.min, '2026-01-01')
    assert.equal(range.end.max, '2026-12-31')
    assert.deepEqual(range.end.allowedValues, ['2026-06-30'])
    const naive = filters.rangeParamValues(
        { ...start, type: 'timestamp', comparison: { ...start.comparison, operandType: 'timestamp' } },
        { ...end, type: 'timestamp', comparison: { ...end.comparison, operandType: 'timestamp' } },
        days
    )
    assert.deepEqual(naive, { start: '2026-10-01T00:00:00', end: '2027-01-01T00:00:00' })
})

test('every filter binding failure is a problem, with complete legacy parameter metadata', () => {
    const codes = (change) => {
        const f = fixture()
        f.item.columns = []
        change(f)
        return filters.validateFilters(f.definition, [f.item]).map((p) => p.code)
    }
    assert.ok(codes(({ definition }) => (definition.filters[0].targets[0].param = 'absent')).includes('filter_param_undeclared'))
    assert.ok(codes(({ item }) => (item.params[1].type = 'text')).includes('filter_type_mismatch'))
    assert.ok(codes(({ item }) => (item.params[1].comparison.operandType = null)).includes('filter_range_semantics'))
    assert.ok(codes(({ item }) => (item.params[0].min = '2027-01-01')).includes('filter_bounds_empty'))
    assert.ok(codes(({ item }) => (item.params[0].allowedValues = [])).includes('filter_options_undeclared'))
    assert.ok(codes(({ card }) => (card.params = { start: '2026-12-10', end: '2026-12-01' })).includes('filter_default_unrepresentable'))
    assert.ok(codes(({ card }) => (card.comparison = {})).includes('filter_target_unsupported'))
    const { definition, item } = fixture()
    definition.cards.push({ ...definition.cards[0], id: 'b', params: { start: '2026-07-01' } })
    definition.filters[0].targets.push({ cardId: 'b', param: 'start', endParam: 'end' })
    assert.ok(filters.validateFilters(definition, [item]).some((p) => p.code === 'filter_default_mismatch'))
    assert.ok(dash.validateBindings(definition, [item]).some((p) => p.code === 'filter_default_mismatch'))
    assert.equal(
        dash.validateBindings(definition, [item], { filters: false }).some((p) => p.code.startsWith('filter_')),
        false
    )
})

test('typed boolean descriptors and exact numeric defaults use the one parameter validator', () => {
    for (const value of [true, false]) {
        const { definition, item } = fixture()
        item.params = [{ name: 'enabled', type: 'bool', default: value, allowedValues: [true, false] }]
        definition.filters = [
            { id: 'enabled', label: 'Enabled', scope: 'dashboard', control: 'value', targets: [{ cardId: 'a', param: 'enabled' }] }
        ]
        const [d] = filters.resolveFilterDescriptors(definition, ['enabled'], [item])
        assert.equal(d.control, 'boolean')
        assert.equal(d.defaultValue, value)
        assert.deepEqual(d.allowedValues, [true, false])
        for (const chosen of [true, false])
            assert.deepEqual(query.collectParamProblems([filters.descriptorParamSpec(d)], { enabled: chosen }).problems, [])
        for (const chosen of ['true', 'false', 1, 0])
            assert.ok(query.collectParamProblems([filters.descriptorParamSpec(d)], { enabled: chosen }).problems.length)
    }
    const { definition, item } = fixture()
    item.params = [{ name: 'n', type: 'numeric', default: 1 }]
    definition.cards.push({ ...definition.cards[0], id: 'b', params: { n: '1' } })
    definition.filters = [
        {
            id: 'n',
            label: 'Count',
            scope: 'dashboard',
            control: 'value',
            targets: definition.cards.map((c) => ({ cardId: c.id, param: 'n' }))
        }
    ]
    assert.deepEqual(filters.validateFilters(definition, [item]), [])
    assert.equal(filters.resolveFilterDescriptors(definition, ['n'], [item])[0].defaultValue, '1')
})

test('effective map gate detects inverted ranges and declared relations without exposing values', () => {
    const { card, item } = fixture()
    const params = { start: '2026-12-10', end: '2026-12-02' }
    assert.deepEqual(query.collectParamProblems(item.params, params).problems, [])
    const problems = filters.effectiveCardProblems({
        card,
        item,
        params,
        pairs: [{ param: 'start', endParam: 'end', filterIds: ['period', 'local'] }]
    })
    assert.equal(problems[0].code, 'effective_range_inverted')
    assert.deepEqual(problems[0].filterIds, ['period', 'local'])
    assert.doesNotMatch(JSON.stringify(problems), /2026-12-10/)
    assert.equal(query.compareParamValues('timestamptz', '2027-01-01T00:00+01:00', '2026-12-31T23:00:00Z'), 0)
    assert.equal(query.compareParamValues('numeric', '999999999999999999.1', '999999999999999999.2'), -1)
})

test('card descriptors expose per-slot following only for permitted dashboard filters', () => {
    const { definition, item } = fixture()
    definition.filters = [
        { id: 's', label: 'Start', scope: 'dashboard', control: 'value', targets: [{ cardId: 'a', param: 'start' }] },
        { id: 'e', label: 'End', scope: 'dashboard', control: 'value', targets: [{ cardId: 'a', param: 'end' }] },
        { ...definition.filters[0], id: 'local', scope: 'card' }
    ]
    assert.deepEqual(filters.resolveFilterDescriptors(definition, ['s', 'e', 'local'], [item])[2].overrides, { start: 's', end: 'e' })
    assert.deepEqual(filters.resolveFilterDescriptors(definition, ['s', 'local'], [item])[1].overrides, { start: 's' })
    assert.equal(filters.resolveFilterDescriptors(definition, ['local'], [item])[0].overrides, undefined)
})

test('dependencies project permitted pairing or a fixed-parent choice slice', () => {
    const { definition, item } = fixture()
    item.params = [
        { name: 'region', type: 'text', default: 'EMEA', allowedValues: ['EMEA', 'AMER'] },
        { name: 'country', type: 'text', default: 'France', allowedValues: ['France', 'Canada'] }
    ]
    definition.filters = [
        { id: 'region', label: 'Region', scope: 'dashboard', control: 'value', targets: [{ cardId: 'a', param: 'region' }] },
        {
            id: 'country',
            label: 'Country',
            scope: 'dashboard',
            control: 'value',
            dependsOn: 'region',
            targets: [{ cardId: 'a', param: 'country' }]
        }
    ]
    const relation = () => ({ EMEA: ['France'], AMER: ['Canada'] })
    assert.deepEqual(filters.validateFilters(definition, [item], relation), [])
    const descriptors = filters.resolveFilterDescriptors(definition, ['region', 'country'], [item], relation)
    assert.deepEqual(descriptors[1].choicesByParent, { EMEA: ['France'], AMER: ['Canada'] })
    const [fixed] = filters.resolveFilterDescriptors(definition, ['country'], [item], relation)
    assert.deepEqual(fixed.allowedValues, ['France'])
    assert.equal(fixed.dependsOn, undefined)
    assert.doesNotMatch(JSON.stringify([fixed]), /EMEA|AMER|Canada/)
    definition.cards[0].params = { region: null }
    assert.throws(() => filters.resolveFilterDescriptors(definition, ['country'], [item], relation), /requires its parent/)
    assert.ok(filters.validateFilters(definition, [item]).some((p) => p.code === 'filter_dependency_undeclared'))
})

test('filter shape, params-only identity and layout boundaries are strict', () => {
    const { definition } = fixture()
    for (const patch of [
        { endBoundary: 'exclusive' },
        { options: ['2026-01-01'] },
        { targets: [] },
        { scope: 'page' },
        { dependsOn: 'period' }
    ]) {
        assert.throws(() => dash.validateDefinition({ ...definition, filters: [{ ...definition.filters[0], ...patch }] }))
    }
    assert.throws(() => dash.validateDefinition({ ...definition, interactive: {} }))
    assert.throws(() => dash.validateDefinition({ ...definition, harness: 'upload:synthetic' }), /tested harness source/)
    const changed = structuredClone(definition)
    changed.filters[0].label = 'New period'
    assert.equal(sameDashboardData(definition, changed), true)
    assert.equal(sameDashboardBindings(definition, changed), false)
    changed.filters = definition.filters
    changed.cards[0].params = { start: '2026-03-01' }
    assert.equal(sameDashboardBindings(definition, changed), true)
    assert.equal(sameDashboardData(definition, changed), false)
    assert.equal(layoutTemplate(definition).filters, undefined)
})

test('both audience forms preserve frozen payloads and project interactive scopes from stored metadata', () => {
    const { definition, card } = fixture()
    card.scope = 'Saved query · Days · hidden_month = private-month'
    card.params = { hidden_month: 'private-month' }
    card.lookup = {
        source: 'lookup-source',
        hash: 'b'.repeat(64),
        params: { fiscal_year: 'private-year' },
        leftKey: 'day',
        rightKey: 'day',
        field: 'name',
        alias: 'name'
    }
    const data = {
        cardId: card.id,
        rows: [
            { day: '2026-10-01', amount: '7', region: 'EMEA' },
            { day: '2026-10-02', amount: '9', region: 'APAC' }
        ],
        source: {
            scope: card.scope,
            params: card.params,
            lookup: { params: card.lookup.params, scope: card.scope, lookup: { params: { tier: 'private-tier' }, scope: card.scope } }
        }
    }
    const publication = {
        id: 'board',
        publicToken: 'token',
        publishedAt: '2026-10-01',
        definition: { ...definition, audience: { readers: [{ userId: 'reader' }] } },
        snapshot: { id: 'snapshot', cards: [data] }
    }
    const frozen = audience.readerPublication(publication, 'reader')
    assert.deepEqual(frozen.definition.cards[0].params, card.params)
    assert.deepEqual(frozen.snapshot.cards[0].source.lookup.params, card.lookup.params)
    assert.equal(frozen.snapshot.cards[0].source.scope, card.scope)
    const interactive = {
        ...publication,
        publicationId: 'publication',
        filterDescriptors: [{ id: 'period' }],
        definition: { ...publication.definition, interactive: { filters: ['period'], freshnessSeconds: 300 } }
    }
    const scoped = audience.readerPublication(interactive, 'reader')
    assert.equal(scoped.publicationId, 'publication')
    assert.deepEqual(scoped.filterDescriptors, interactive.filterDescriptors)
    assert.deepEqual(scoped.definition.cards[0].lookup.params, {})
    assert.deepEqual(scoped.snapshot.cards[0].source.lookup.lookup.params, {})
    assert.equal(scoped.snapshot.cards[0].source.lookup.lookup.scope, 'Saved query · Days')
    assert.doesNotMatch(JSON.stringify(scoped), /private-month|private-year|private-tier|hidden_month|fiscal_year/)
    assert.equal(audience.readerPublication(interactive, 'outsider'), null)
    const simple = {
        ...publication,
        definition: {
            ...publication.definition,
            cards: [{ ...card, lookup: undefined }],
            audience: { field: 'region', readers: [{ userId: 'reader', values: ['EMEA'] }] }
        }
    }
    const frozenScoped = audience.readerPublication(simple, 'reader')
    assert.deepEqual(Object.keys(frozenScoped), ['id', 'publishedAt', 'publicToken', 'definition', 'snapshot'])
    assert.deepEqual(frozenScoped.snapshot.cards[0].rows, [{ day: '2026-10-01', amount: '7' }])
    const interactiveScoped = audience.readerPublication(
        {
            ...simple,
            publicationId: 'publication',
            filterDescriptors: [{ id: 'period' }],
            definition: { ...simple.definition, interactive: { filters: ['period'], freshnessSeconds: 300 } }
        },
        'reader'
    )
    assert.equal(interactiveScoped.publicationId, 'publication')
    assert.equal(interactiveScoped.snapshot.cards[0].source.scope, 'Saved query · Days')
    assert.equal(interactiveScoped.definition.filters, undefined)
    assert.equal(audience.cardDeclaresParams(card), true)
    assert.equal(
        audience.projectAudienceScope({ title: 'No params', scope: 'Author scope', params: {} }, { source: { params: {} } }),
        'Author scope'
    )
})

test('prepared views and nested source identity leave responses only through the canonical mapper', () => {
    const source = {
        params: { period: 'private' },
        scope: 'EMEA · preset',
        effectiveConnectionFingerprint: 'internal-connection',
        lookup: { effectiveConnectionFingerprint: 'lookup-connection', params: { year: 'private' }, scope: 'EMEA · preset' }
    }
    const snapshot = {
        id: 'snapshot',
        cards: [{ cardId: 'a', source, rows: [] }],
        pipelineViews: {
            periods: [{ key: 'quarter' }],
            regions: ['EMEA'],
            views: { 'EMEA:quarter': { cards: [{ cardId: 'a', source, rows: [] }] } }
        }
    }
    const body = dash.externalDashflowPayload({ snapshot, publication: { snapshot } })
    assert.doesNotMatch(JSON.stringify(body), /effectiveConnectionFingerprint|internal-connection|lookup-connection/)
    assert.equal(snapshot.cards[0].source.effectiveConnectionFingerprint, 'internal-connection')
    const projected = audience.redactInteractiveReaderPayload({
        layout: { cards: [{ id: 'a', title: 'Days', params: {} }], filters: [], interactive: {} },
        snapshot
    })
    assert.deepEqual(projected.snapshot.pipelineViews.periods, snapshot.pipelineViews.periods)
    assert.deepEqual(projected.snapshot.pipelineViews.views['EMEA:quarter'].cards[0].source.params, {})
    assert.equal(projected.snapshot.pipelineViews.views['EMEA:quarter'].cards[0].source.scope, 'EMEA · preset')
})

test('refresh cache entries stay bound to their actual execution connection and old entries are misses', async () => {
    const { definition, record } = fixture()
    const values = new Map(),
        cache = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) }
    let calls = 0
    const execute = async (item) => {
        calls++
        const { pin } = dash.sourceFor(record, item.key)
        return {
            rows: [{ day: '2026-10-01', amount: String(calls) }],
            truncated: false,
            pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash }
        }
    }
    const connections = new Map([['analyst:0', 'connection-A']])
    const run = (preferCache = true, resumeSince = null) =>
        dash.materializeCached(definition, record, execute, cache, preferCache, undefined, resumeSince, {
            connectionFingerprints: connections
        })
    const first = await run()
    assert.equal((await run()).cards[0].source.effectiveConnectionFingerprint, 'connection-A')
    assert.equal(calls, 1)
    connections.set('analyst:0', 'connection-B')
    const second = await run()
    assert.equal(calls, 2)
    assert.equal(second.cards[0].rows[0].amount, '2')
    assert.equal(first.cards[0].source.effectiveConnectionFingerprint, 'connection-A')
    assert.equal(second.cards[0].source.effectiveConnectionFingerprint, 'connection-B')
    for (const v of values.values()) delete v.effectiveConnectionFingerprint
    await run(false, '2000-01-01T00:00:00Z')
    assert.equal(calls, 3)
    const before = values.size
    connections.clear()
    const unbound = await run()
    assert.equal(unbound.cards[0].source.effectiveConnectionFingerprint, undefined)
    assert.equal(values.size, before)
    assert.equal(calls, 4)
})

test('refresh keeps the admitted connection even when its caller changes the map during execution', async () => {
    const { definition, record } = fixture()
    const connections = new Map([['analyst:0', 'connection-A']])
    const snapshot = await dash.materializeCached(
        definition,
        record,
        async (item) => {
            connections.set('analyst:0', 'connection-B')
            const { pin } = dash.sourceFor(record, item.key)
            return { rows: [], truncated: false, pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash } }
        },
        { get: () => null, put: () => {} },
        false,
        undefined,
        null,
        { connectionFingerprints: connections }
    )
    assert.equal(snapshot.cards[0].source.effectiveConnectionFingerprint, 'connection-A')
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { boundTemplate, catalog, definition, layoutTemplate, template, validate, schema } from '../lib/project/dashflow.js'

test('the default bound import and full definition reference the same synthetic sources and columns', () => {
    assert.deepEqual(boundTemplate(definition), template)
    assert.deepEqual(layoutTemplate(definition), template.template)
    for (const { name, example, inputs, outputs } of catalog) {
        assert.equal(example.kind, name)
        assert.ok(inputs.length && outputs.length)
        assert.deepEqual(validate({ ...definition, cards: [example] }), [])
        assert.ok(definition.cards.some((card) => card.source === example.source && card.hash === example.hash))
    }
})

test('all three native shapes include the complete guided chart palette and Studio layout projection', async () => {
    const sample = JSON.parse(await readFile(new URL('../../../samples/dashflows/sales-overview.layout.json', import.meta.url), 'utf8'))
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.deepEqual(
        catalog.map(({ name }) => name),
        ['table', 'metric', 'trend', 'bar', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked']
    )
    for (const value of [sample, template, definition, template.template]) {
        assert.deepEqual(validate(value), [])
        assert.deepEqual(layoutTemplate(value), value === sample ? sample : template.template)
    }
    assert.deepEqual(boundTemplate(template), template)
    assert.throws(() => boundTemplate(sample), /cannot preserve/)
    const reordered = structuredClone(template)
    reordered.bindings.reverse()
    assert.deepEqual(validate(reordered), [])
})

test('layout validation reports paths without reflecting supplied content', () => {
    for (const [patch, path] of [
        [{ x: -1 }, 'x'],
        [{ y: 5001 }, 'y'],
        [{ kind: 'nonexistent' }, 'kind'],
        [{ title: '   ' }, 'title'],
        [{ width: 300 }, 'height'],
        [{ width: 300, height: 961 }, 'height'],
        [{ view: 'heatmap' }, 'view'],
        [{ size: 'huge' }, 'size']
    ]) {
        const card = { id: 'one', kind: 'metric', title: 'Test', x: 0, y: 0, ...patch }
        const issues = validate({ ...template.template, cards: [card] })
        assert.ok(
            issues.some((issue) => issue.path === 'cards[0].' + path),
            JSON.stringify(issues)
        )
    }
    const duplicate = structuredClone(template.template)
    duplicate.cards[1].id = duplicate.cards[0].id
    assert.equal(validate(duplicate)[0].path, 'cards[1].id')
    const unknown = validate({ ...definition, DO_NOT_ECHO: 'DO_NOT_ECHO' })
    assert.ok(unknown.length)
    assert.doesNotMatch(JSON.stringify(unknown), /DO_NOT_ECHO/)
    for (const bad of [
        undefined,
        null,
        [],
        {},
        'string',
        false,
        { cards: [null] },
        { ...template, bindings: [null] },
        { ...definition, cards: [{}] }
    ]) {
        assert.ok(validate(bad).length)
    }
})

test('bound imports join by exact ID and reject missing, duplicated and malformed source bindings', () => {
    for (const [change, path] of [
        [(v) => v.bindings.pop(), 'template.cards[3].id'],
        [(v) => (v.bindings[1].id = 'missing'), 'bindings[1].id'],
        [(v) => (v.bindings[1].id = 'total'), 'bindings[1].id'],
        [(v) => (v.bindings[0].source = ''), 'bindings[0].source'],
        [(v) => (v.bindings[0].scope = ' '), 'bindings[0].scope'],
        [(v) => (v.bindings[0].params = { bad: {} }), 'bindings[0].params'],
        [(v) => delete v.bindings[0].valueField, 'bindings[0].valueField'],
        [(v) => delete v.bindings[1].labelField, 'bindings[1].labelField'],
        [(v) => (v.bindings[2].seriesField = 'region'), 'bindings[2].seriesField'],
        [(v) => (v.bindings[3].columns = ['constructor']), 'bindings[3].columns[0]'],
        [(v) => (v.bindings[3].hash = 'x'), 'bindings[3]']
    ]) {
        const value = structuredClone(template)
        change(value)
        assert.ok(
            validate(value).some((issue) => issue.path === path),
            path
        )
    }
})

test('full definitions retain native advanced settings without leaking them through exports', () => {
    const value = structuredClone(definition)
    value.layout = 'canvas'
    value.blocks = [{ id: 'summary', kind: 'heading', text: 'Private annotation', x: 0, y: 720, width: 500, height: 50 }]
    value.cards[0].formats = { revenue: { type: 'currency', currency: 'USD', decimals: 2 } }
    value.cards[1].lookup = {
        source: 'analyst:0:calendar',
        hash: 'd'.repeat(64),
        params: {},
        leftKey: 'month_start',
        rightKey: 'month_start',
        field: 'season',
        alias: 'calendar_season'
    }
    assert.deepEqual(validate(value), [])
    assert.deepEqual(layoutTemplate(value), template.template)
    assert.doesNotMatch(JSON.stringify(layoutTemplate(value)), /Private|reader|lookup|source|hash|calendar|params|"revenue"/)
    assert.throws(() => boundTemplate(value), /cannot preserve/)
    const changed = structuredClone(value)
    changed.cards[0].formats.revenue.decimals = 7
    assert.ok(validate(changed).some(({ path }) => path === 'cards[0].formats.decimals'))
    changed.cards[0].formats.revenue.decimals = 2
    changed.cards[3].hash = 'd'.repeat(64)
    assert.ok(validate(changed).some(({ path }) => path === 'cards[3].hash'))
})

test('Studio transfer keeps audience, schedules, review threads, uploads and private fields off the wire', () => {
    const portable = structuredClone(definition)
    delete portable.visibility
    portable.refreshOnOpenSeconds = 0
    assert.deepEqual(validate(portable), [])
    assert.deepEqual(boundTemplate(portable), template)
    for (const change of [
        (v) => (v.audience = { field: 'region', readers: [{ userId: 'sample-reader', values: ['East'] }] }),
        (v) => (v.cards[0].review = { resolved: false, messages: ['Private reviewer note'] }),
        (v) =>
            (v.blocks = [{ id: 'image', kind: 'image', text: '', x: 0, y: 0, width: 500, height: 50, src: 'data:image/png;base64,AAAA' }]),
        (v) => (v.visibility = 'team'),
        (v) => (v.intervalSeconds = 604800),
        (v) => (v.refreshOnOpenSeconds = 3600),
        (v) => (v.delivery = 'weekly'),
        (v) => (v.harness = 'upload:local'),
        (v) => (v.cards[0].params = { snapshot: 'x' }),
        (v) => (v.cards[0].params = { rows: 'x' }),
        (v) => (v.cards[0].params = { private_token: 'x' })
    ]) {
        const draft = structuredClone(definition)
        change(draft)
        assert.ok(validate(draft).length)
        assert.throws(() => boundTemplate(draft))
        assert.deepEqual(layoutTemplate(draft), template.template)
    }
})

test('compiled aggregate periods must have matching non-overlapping UTC windows, source and measure', () => {
    const measure = {
        ...definition.cards[1],
        kind: 'bar',
        valueField: 'sales',
        labelField: 'comparison_period',
        aggregateSql: 'SELECT SUM(revenue) AS sales FROM source',
        comparison: {
            dateField: 'month_start',
            priorStart: '2026-01-01',
            priorEnd: '2026-02-01',
            currentStart: '2026-02-01',
            currentEnd: '2026-03-01'
        }
    }
    const value = { ...definition, cards: [measure] }
    assert.deepEqual(validate(value), [])
    for (const patch of [
        { aggregateSql: 'SELECT revenue FROM source' },
        { aggregateSql: 'SELECT SUM(*) AS sales FROM source' },
        { comparison: { ...measure.comparison, priorEnd: '2026-03-01' } },
        { comparison: { ...measure.comparison, currentEnd: '2026-02-29' } },
        { comparison: { ...measure.comparison, currentEnd: '2026-03-05' } },
        { valueField: 'revenue' },
        { rowsPath: 'nested.rows' },
        { hash: 'short' },
        { kind: 'metric' }
    ])
        assert.ok(validate({ ...value, cards: [{ ...measure, ...patch }] }).length)
})

test('native page, distinct request and card limits apply independently', () => {
    const cards = Array.from({ length: 72 }, (_, i) => ({
        ...definition.cards[0],
        id: 'card' + i,
        page: 'Page ' + (i % 24),
        params: { region: 'R' + (i % 24) }
    }))
    const blocks = Array.from({ length: 48 }, (_, i) => ({
        id: 'blk' + i,
        kind: 'text',
        text: 'Note ' + i,
        x: 0,
        y: 0,
        width: 240,
        height: 60,
        page: 'Page ' + (i % 24)
    }))
    assert.deepEqual(validate({ ...definition, cards, blocks }), [])
    const many = [...cards, { ...cards[0], id: 'extra', page: 'Page 0' }]
    assert.equal(validate({ ...definition, cards: many })[0].path, 'cards')
    assert.ok(validate({ ...definition, cards: cards.slice(0, 13).map((card) => ({ ...card, page: 'Same page' })) }).length)
    assert.ok(validate({ ...definition, cards: cards.slice(0, 25).map((card, i) => ({ ...card, page: 'Page ' + i })) }).length)
    const unionOverflowBlocks = Array.from({ length: 24 }, (_, i) => ({
        id: 'ann-' + i,
        kind: 'text',
        text: 'Note',
        x: 0,
        y: 0,
        width: 240,
        height: 60,
        page: 'AnnPage ' + i
    }))
    assert.ok(validate({ ...definition, cards: [cards[0]], blocks: unionOverflowBlocks }).some((issue) => issue.path.includes('blocks')))
    assert.ok(
        validate({
            ...definition,
            cards: cards.slice(0, 25).map((card, i) => ({ ...card, page: 'Page ' + (i % 24), params: { region: i } }))
        }).length
    )
    const tooManyBlocks = [...blocks, { ...blocks[0], id: 'blk-extra' }]
    assert.ok(validate({ ...definition, cards: [cards[0]], blocks: tooManyBlocks }).some((issue) => issue.path === 'blocks'))
    // allowPublicCsvExport & links validation
    const withLinks = {
        ...definition,
        allowPublicCsvExport: true,
        links: [
            { label: 'Exec overview', url: '/dashboards/abcdef123456', description: 'Main executive view' },
            { label: 'External portal', url: 'https://example.com/reports/q4' }
        ]
    }
    assert.deepEqual(validate(withLinks), [])
    assert.ok(
        validate({ ...definition, links: [{ label: 'Bad', url: 'javascript:alert(1)' }] }).some((issue) => issue.path === 'links[0].url')
    )
})

test('briefStyle, grain, and priorityColumns validate against CLI schema and validator', async () => {
    const diskSchema = JSON.parse(await readFile(new URL('../schemas/dashflow.schema.json', import.meta.url), 'utf8'))
    assert.deepEqual(diskSchema, schema)
    const tableDef = structuredClone(definition)
    tableDef.briefStyle = 'dark'
    tableDef.cards[0] = {
        ...tableDef.cards[0],
        kind: 'table',
        columns: ['region', 'amount'],
        grain: 'accounts',
        priorityColumns: ['region']
    }
    assert.deepEqual(validate(tableDef), [])
    assert.ok(validate({ ...tableDef, briefStyle: 'invalid' }).length > 0)
    const badPriority = structuredClone(tableDef)
    badPriority.cards[0].priorityColumns = ['missing_col']
    assert.ok(validate(badPriority).some((issue) => issue.path.endsWith('.priorityColumns')))
})

test('briefStyle, grain, and priorityColumns validate against CLI schema and validator', async () => {
    const diskSchema = JSON.parse(await readFile(new URL('../schemas/dashflow.schema.json', import.meta.url), 'utf8'))
    assert.deepEqual(diskSchema, schema)
    const tableDef = structuredClone(definition)
    tableDef.briefStyle = 'dark'
    tableDef.cards[0] = {
        ...tableDef.cards[0],
        kind: 'table',
        columns: ['region', 'amount'],
        grain: 'accounts',
        priorityColumns: ['region']
    }
    assert.deepEqual(validate(tableDef), [])
    assert.ok(validate({ ...tableDef, briefStyle: 'invalid' }).length > 0)
    const badPriority = structuredClone(tableDef)
    badPriority.cards[0].priorityColumns = ['missing_col']
    assert.ok(validate(badPriority).some((issue) => issue.path.endsWith('.priorityColumns')))
})

test('drilldown validates against CLI schema and validator', async () => {
    const diskSchema = JSON.parse(await readFile(new URL('../schemas/dashflow.schema.json', import.meta.url), 'utf8'))
    assert.deepEqual(diskSchema, schema)
    const def = structuredClone(definition)
    def.cards.push({
        ...structuredClone(def.cards[0]),
        id: 'detail-table',
        kind: 'table',
        title: 'All Accounts',
        columns: ['region', 'amount'],
        valueField: '',
        labelField: '',
        x: 600,
        y: 0
    })
    def.cards[2].drilldown = {
        cardId: 'detail-table',
        matchField: 'region',
        detailField: 'region',
        columns: ['region', 'amount'],
        label: 'Accounts',
        where: [{ field: 'region', in: ['EMEA', 'AMER'] }]
    }
    assert.deepEqual(validate(def), [])

    // Reject unknown key inside drilldown
    const withUnknown = structuredClone(def)
    withUnknown.cards[2].drilldown.unexpectedKey = true
    assert.ok(validate(withUnknown).length > 0)

    // Reject non-table target card
    const badTarget = structuredClone(def)
    badTarget.cards[2].drilldown.cardId = def.cards[0].id
    assert.ok(validate(badTarget).some((issue) => issue.path.endsWith('.drilldown.cardId')))
})
test('portable definitions keep strict filter designs and layout exports omit them', async () => {
    const doc = structuredClone(definition)
    const first = doc.cards[0].id
    doc.filters = [
        {
            id: 'region',
            label: 'Region',
            scope: 'dashboard',
            control: 'value',
            targets: [{ cardId: first, param: 'region' }],
            options: ['EMEA', 'AMER']
        }
    ]
    assert.deepEqual(validate(doc), [])
    assert.equal(layoutTemplate(doc).filters, undefined)
    assert.throws(() => boundTemplate(doc), /cannot preserve/)
    const mirrored = JSON.parse(await readFile(new URL('../schemas/dashflow.schema.json', import.meta.url), 'utf8'))
    assert.deepEqual(mirrored, schema)
    for (const patch of [
        { targets: [{ cardId: 'missing', param: 'region' }] },
        { scope: 'page' },
        { endBoundary: 'exclusive' },
        { targets: [] },
        { dependsOn: 'region' }
    ])
        assert.ok(validate({ ...doc, filters: [{ ...doc.filters[0], ...patch }] }).length)
    const range = {
        id: 'period',
        label: 'Period',
        scope: 'card',
        control: 'date-range',
        targets: [{ cardId: first, param: 'start', endParam: 'end' }],
        timeZone: 'Europe/Berlin'
    }
    assert.deepEqual(validate({ ...doc, filters: [range] }), [])
    assert.ok(validate({ ...doc, filters: [{ ...range, options: ['2026-01-01'] }] }).length)
    assert.ok(validate({ ...doc, filters: [range, { ...range, id: 'duplicate' }] }).length)
    assert.ok(validate({ ...doc, interactive: {} }).length)
})

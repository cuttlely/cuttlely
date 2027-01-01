import { displayPublication, readerPublication } from './dashflow-audience.mjs'
import { sameDashboardData } from './dashflow-revisions.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import {
    catalog,
    catalogAsync,
    eligibleCardSources,
    materializeCached as materializeWithConnections,
    pipelinePeriods,
    materialize,
    openDashStore,
    openSqliteDashStore,
    validateBindings,
    DASHFLOW_LIMITS,
    validateDashboardLinkUrl,
    validateDefinition,
    validateSnapshot
} from './dashflows.mjs'
import { openPostgresDashStore } from './dashflows-postgres.mjs'
import { freshDatabase, pgSkip, poolSource } from './test/dashflows-pg.mjs'
import { compilePinned } from './runtime/pinned-query.mjs'
import './dashflows-route.mjs'

function materializeCached(definition, record, execute, cache, preferCache = false, progress = () => {}, resumeSince = null, options = {}) {
    return materializeWithConnections(definition, record, execute, cache, preferCache, progress, resumeSince, {
        connectionFingerprints: new Map(catalog(record).map((item) => [`${item.specialist}:${item.bindingIndex}`, 'synthetic-connection'])),
        ...options
    })
}

// Synthetic contract fixture. This is not a Supreme export or a live database result.
const queryName = (slug) => ['pq', slug].join('_')
const pin = {
    id: 'sample-pin',
    name: queryName('monthly'),
    version: 1,
    sql: 'SELECT region, amount FROM demo_totals WHERE month = :month LIMIT 100',
    params: [{ name: 'month', type: 'date', required: true }],
    testedStamp: 'synthetic-test-stamp',
    testedColumns: [
        { name: 'region', type: 'text' },
        { name: 'amount', type: 'numeric' }
    ]
}
const harness = {
    name: 'synthetic-contract',
    specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [pin] } }] }]
}
const card = {
    id: 'card-1',
    title: 'Regional amount',
    kind: 'bar',
    source: 'analyst:0:sample-pin',
    hash: compilePinned(pin).statementHash,
    params: { month: '2026-10-01' },
    scope: 'October 2026 / all regions',
    valueField: 'amount',
    labelField: 'region',
    x: 0,
    y: 0
}
const definition = { title: 'Synthetic source dashboard', harness: harness.name, intervalSeconds: 604800, cards: [card] }
const result = () => ({
    rows: [
        { region: 'North', amount: '123456789.0123456789' },
        { region: 'South', amount: null }
    ],
    truncated: false,
    pinned: { id: pin.id, name: pin.name, version: pin.version, hash: card.hash }
})
// The store suite runs on both backends: dashflows.sqlite and the application database's Postgres.
const BACKENDS = ['sqlite', 'postgres']
const skipFor = (backend) => (backend === 'postgres' ? pgSkip : false)
let pgDatabase
let pg
before(async () => {
    if (pgSkip) return
    pgDatabase = await freshDatabase('zz_dashflows_store')
    pg = poolSource(pgDatabase.config)
})
after(async () => {
    await pg?.end()
    await pgDatabase?.drop()
})
async function storeTest(backend, fn) {
    if (backend === 'postgres') {
        await pg.source.query('DROP SCHEMA IF EXISTS cuttlely_dashflows CASCADE')
        const store = await openPostgresDashStore(pg.source)
        const set = (sql, params) => pg.source.query(`UPDATE cuttlely_dashflows.dash_flow SET ${sql}`, params)
        return fn(store, {
            open: () => openPostgresDashStore(pg.source),
            expire: (id) => set('lease_until=0 WHERE id=$1', [id]),
            leaseUntil: async (id) =>
                Number((await pg.source.query('SELECT lease_until FROM cuttlely_dashflows.dash_flow WHERE id=$1', [id]))[0].lease_until),
            identity: async (id) =>
                (await pg.source.query('SELECT owner, last_editor FROM cuttlely_dashflows.dash_flow WHERE id=$1', [id]))[0],
            setInterval: (id, intervalSeconds) =>
                set('definition=$1,next_refresh=1 WHERE id=$2', [JSON.stringify({ ...definition, intervalSeconds }), id]),
            holdLease: (id) => set('lease_until=$1 WHERE id=$2', [Date.now() + 60000, id]),
            leftovers: async (id) => ({
                row: Number((await pg.source.query('SELECT COUNT(*) AS n FROM cuttlely_dashflows.dash_flow WHERE id=$1', [id]))[0].n),
                cache: Number(
                    (
                        await pg.source.query('SELECT COUNT(*) AS n FROM cuttlely_dashflows.dash_flow_query_cache WHERE dashboard=$1', [id])
                    )[0].n
                ),
                status: Number(
                    (
                        await pg.source.query('SELECT COUNT(*) AS n FROM cuttlely_dashflows.dash_flow_refresh_status WHERE dashboard=$1', [
                            id
                        ])
                    )[0].n
                )
            }),
            seedLifecycle: async (id) => {
                await pg.source.query(
                    `INSERT INTO cuttlely_dashflows.dash_flow_query_cache(dashboard,workspace,cache_key,value,expires) VALUES($1,'team-a','k','{}',$2)`,
                    [id, Date.now() + 60000]
                )
                await pg.source.query(
                    `INSERT INTO cuttlely_dashflows.dash_flow_refresh_status(dashboard,workspace,token,progress) VALUES($1,'team-a','run','{}')`,
                    [id]
                )
            }
        })
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashflow-'))
    const file = path.join(dir, 'dash.sqlite')
    const store = await openDashStore(file)
    const run = (sql, ...params) => {
        const db = new DatabaseSync(file)
        try {
            return db.prepare(sql).run(...params)
        } finally {
            db.close()
        }
    }
    try {
        await fn(store, {
            file,
            open: () => openDashStore(file),
            expire: (id) => run('UPDATE dash_flow SET lease_until=0 WHERE id=?', id),
            leaseUntil: (id) => {
                const db = new DatabaseSync(file)
                try {
                    return db.prepare('SELECT lease_until FROM dash_flow WHERE id=?').get(id).lease_until
                } finally {
                    db.close()
                }
            },
            identity: (id) => {
                const db = new DatabaseSync(file)
                try {
                    return db.prepare('SELECT owner, last_editor FROM dash_flow WHERE id=?').get(id)
                } finally {
                    db.close()
                }
            },
            setInterval: (id, intervalSeconds) =>
                run('UPDATE dash_flow SET definition=?,next_refresh=1 WHERE id=?', JSON.stringify({ ...definition, intervalSeconds }), id),
            holdLease: (id) => run('UPDATE dash_flow SET lease_until=? WHERE id=?', Date.now() + 60000, id),
            leftovers: (id) => {
                const db = new DatabaseSync(file)
                try {
                    return {
                        row: db.prepare('SELECT COUNT(*) AS n FROM dash_flow WHERE id=?').get(id).n,
                        cache: db.prepare('SELECT COUNT(*) AS n FROM dash_flow_query_cache WHERE dashboard=?').get(id).n,
                        status: db.prepare('SELECT COUNT(*) AS n FROM dash_flow_refresh_status WHERE dashboard=?').get(id).n
                    }
                } finally {
                    db.close()
                }
            },
            seedLifecycle: (id) => {
                run(
                    'INSERT INTO dash_flow_query_cache(dashboard,workspace,cache_key,value,expires) VALUES(?,?,?,?,?)',
                    id,
                    'team-a',
                    'k',
                    '{}',
                    Date.now() + 60000
                )
                run('INSERT INTO dash_flow_refresh_status(dashboard,workspace,token,progress) VALUES(?,?,?,?)', id, 'team-a', 'run', '{}')
            }
        })
    } finally {
        store.close()
        fs.rmSync(dir, { recursive: true, force: true })
    }
}
const backendTest = (name, fn) => {
    for (const backend of BACKENDS) test(`[${backend}] ${name}`, { skip: skipFor(backend) }, () => storeTest(backend, fn))
}
test('catalog exposes tested source metadata, never SQL, credentials or secure parameters', () => {
    const record = structuredClone(harness)
    record.specialists[0].modules[0].credential = 'hidden-credential'
    assert.equal(catalog(record).length, 1)
    assert.ok(!JSON.stringify(catalog(record)).includes(pin.sql))
    assert.ok(!JSON.stringify(catalog(record)).includes('hidden-credential'))
    record.specialists[0].modules[0].inputs.pinnedQueries[0].params[0].secure = true
    assert.deepEqual(catalog(record), [])
})
test('a card compiles only its selected pin and rechecks the binding on every read', async () => {
    let unrelated = 0
    const other = {
        ...pin,
        id: 'other',
        name: queryName('other'),
        get sql() {
            unrelated++
            return pin.sql
        }
    }
    const selected = { ...pin }
    const record = structuredClone(harness)
    record.specialists[0].modules[0].inputs.pinnedQueries = [other, selected]
    const snapshot = await materialize(definition, record, result)
    assert.equal(snapshot.cards.length, 1)
    assert.equal(unrelated, 0)
    selected.needsRetest = true
    await assert.rejects(materialize(definition, record, result), { status: 409 })
    selected.needsRetest = false
    selected.sql = pin.sql.replace('100', '99')
    await assert.rejects(materialize(definition, record, result), { status: 409 })
})

test('interactive discovery matches the synchronous catalog and filters selected cards before compilation', async () => {
    const record = structuredClone(harness)
    const inputs = record.specialists[0].modules[0].inputs
    const dynamic = { ...pin, id: 'dynamic', name: queryName('dynamic'), testedColumns: [] }
    inputs.pinnedQueries = JSON.stringify([
        { ...pin, sql: 'invalid' },
        pin,
        dynamic,
        { ...pin, id: 'secure', params: [{ ...pin.params[0], secure: true }] },
        { ...pin, id: 'old', needsRetest: true }
    ])
    assert.deepEqual(await catalogAsync(record), catalog(record))
    assert.deepEqual(await catalogAsync(record, { requireColumns: true }), eligibleCardSources(record))
    assert.deepEqual(await catalogAsync(record, { keys: [card.source] }), [catalog(record)[0]])
    assert.deepEqual(await catalogAsync(record, { keys: [] }), [])
    assert.deepEqual(await catalogAsync(record, { keys: ['other:0:sample-pin'] }), [])
    assert.deepEqual((await materialize(definition, record, result)).cards.length, 1)
})

test('large catalogs let the server handle pending work before discovery finishes', async () => {
    const record = structuredClone(harness)
    record.specialists[0].modules[0].inputs.pinnedQueries = Array.from({ length: 65 }, (_, i) => ({
        ...pin,
        id: 'id-' + i,
        name: queryName('measure_' + i)
    }))
    let ran = false
    setImmediate(() => {
        ran = true
    })
    const items = await catalogAsync(record)
    assert.equal(ran, true)
    assert.equal(items.length, 65)
    assert.deepEqual(items, catalog(record))
})

test('cast checks survive deep expressions, qualified types and many unrelated aliases', () => {
    const aliases = Array.from({ length: 400 }, (_, i) => `(1 + 2) AS col_${i}`).join(', ')
    for (const expression of ['cast((1 + (2)) as oid)', 'CAST((3) AS pg_catalog.regclass)', '4::regrole']) {
        assert.throws(() => compilePinned({ sql: `SELECT ${aliases}, ${expression} FROM demo LIMIT 1` }), { code: 'param_cast' })
    }
    assert.doesNotThrow(() => compilePinned({ sql: `SELECT ${aliases}, cast((1 + 2) as numeric) AS oid FROM demo LIMIT 1` }))
})

test('materialization executes the named pin with exact parameters and retains decimal bytes and provenance', async () => {
    const calls = []
    const snapshot = await materialize(definition, harness, async (source, args) => {
        calls.push({ source, args })
        return JSON.stringify(result())
    })
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].args, card.params)
    assert.equal(calls[0].source.name, pin.name)
    assert.deepEqual(snapshot.cards[0].rows, result().rows)
    assert.equal(snapshot.cards[0].source.hash, card.hash)
    assert.equal(snapshot.cards[0].source.harness, harness.name)
})
test('source change and invalid parameters refuse before execution', async () => {
    let calls = 0
    const execute = async () => {
        calls++
        return result()
    }
    await assert.rejects(materialize({ ...definition, cards: [{ ...card, hash: 'a'.repeat(64) }] }, harness, execute), /source changed/)
    await assert.rejects(materialize({ ...definition, cards: [{ ...card, params: { month: 'not-a-date' } }] }, harness, execute))
    assert.equal(calls, 0)
})
for (const [name, patch] of Object.entries({
    truncated: { truncated: true },
    unknown: { truncated: undefined },
    capped: { possiblyTruncated: true },
    paged: { cursor: { token: 'next' } },
    drift: { columnsChanged: true },
    error: { error: 'source error' },
    wrongPin: { pinned: { ...result().pinned, hash: 'b'.repeat(64) } }
})) {
    test(`refuses ${name} results`, () => assert.throws(() => validateSnapshot({ ...result(), ...patch }, pin, card)))
}
test('LIMIT equality, invalid numerics and multirow metrics cannot masquerade as complete values', () => {
    const limited = { ...pin, sql: pin.sql.replace('LIMIT 100', 'LIMIT 2') }
    const limitedCard = { ...card, hash: compilePinned(limited).statementHash }
    assert.throws(
        () => validateSnapshot({ ...result(), pinned: { ...result().pinned, hash: limitedCard.hash } }, limited, limitedCard),
        /capped/
    )
    assert.throws(() => validateSnapshot(result(), pin, { ...card, kind: 'metric' }), /one source row/)
    assert.throws(() => validateSnapshot({ ...result(), rows: [{ region: 'North', amount: 'unknown' }] }, pin, card), /not numeric/)
    assert.deepEqual(validateSnapshot({ ...result(), rows: [] }, pin, card).rows, [])
})
const bindingSource = {
    key: 'analyst:0:sample-pin',
    name: queryName('monthly'),
    hash: 'ab'.repeat(32),
    params: [
        { name: 'month', type: 'date', required: true },
        { name: 'region', type: 'text', required: false, default: 'North', allowedValues: ['North', 'South'] },
        { name: 'limit_n', type: 'int8', required: false, default: '10', min: '1', max: '100' },
        { name: 'amount_min', type: 'numeric', required: false, min: '0', max: '5' },
        { name: 'active', type: 'bool', required: false, default: false }
    ],
    columns: [
        { name: 'region', type: 'text' },
        { name: 'amount', type: 'numeric' },
        { name: 'bucket', type: 'int4' },
        { name: 'share', type: 'float8' },
        { name: 'payload', type: 'jsonb' }
    ]
}
const bindingCard = (patch = {}) => ({
    id: 'card-1',
    title: 'Regional amount',
    kind: 'bar',
    source: bindingSource.key,
    hash: bindingSource.hash,
    params: { month: '2026-10-01' },
    scope: 'October 2026 / all regions',
    valueField: 'amount',
    labelField: 'region',
    x: 0,
    y: 0,
    ...patch
})
const bindingDefinition = (cards) => ({
    title: 'Synthetic source dashboard',
    harness: harness.name,
    intervalSeconds: 0,
    cards
})
const bindingCodes = (cards, items = [bindingSource]) =>
    validateBindings(bindingDefinition(cards), items).map((problem) => `${problem.cardId}:${problem.field}:${problem.code}`)

test('definition bounds, unique identities and explicit scope are enforced', () => {
    assert.deepEqual(validateDefinition(definition), definition)
    assert.equal(validateDefinition({ ...definition, intervalSeconds: 0 }).intervalSeconds, 0)
    for (const intervalSeconds of [1, 3600, 86400])
        assert.throws(() => validateDefinition({ ...definition, intervalSeconds }), /on-demand or weekly/)
    for (const patch of [
        { cards: [card, card] },
        { cards: [{ ...card, scope: '' }] },
        { cards: [{ ...card, x: Infinity }] },
        { cards: [{ ...card, valueField: '__proto__' }] }
    ])
        assert.throws(() => validateDefinition({ ...definition, ...patch }))
})
test('a valid card matches its catalog source, including defaults and numeric column types', () => {
    assert.deepEqual(validateBindings(definition, catalog(harness)), [])
    assert.deepEqual(validateBindings(bindingDefinition([bindingCard()]), [bindingSource]), [])
    assert.deepEqual(
        validateBindings(bindingDefinition([bindingCard({ params: { month: '2026-10-01', active: false } })]), [bindingSource]),
        []
    )
    const withDefault = {
        ...bindingSource,
        params: [{ name: 'month', type: 'date', required: true, default: '2026-01-01' }]
    }
    assert.deepEqual(validateBindings(bindingDefinition([bindingCard({ params: {} })]), [withDefault]), [])
    const numericChoice = {
        ...bindingSource,
        params: [{ name: 'amount_min', type: 'numeric', required: true, allowedValues: [1.5] }]
    }
    assert.deepEqual(validateBindings(bindingDefinition([bindingCard({ params: { amount_min: '1.50' } })]), [numericChoice]), [])
    assert.deepEqual(
        validateBindings(bindingDefinition([bindingCard({ params: { month: '2026-10-01', limit_n: 1 } })]), [bindingSource]),
        []
    )
    assert.deepEqual(
        validateBindings(bindingDefinition([bindingCard({ params: { month: '2026-10-01', limit_n: '100', amount_min: '5' } })]), [
            bindingSource
        ]),
        []
    )
    for (const type of [
        'numeric',
        'int2',
        'int4',
        'int8',
        'float4',
        'float8',
        'smallint',
        'integer',
        'bigint',
        'real',
        'double precision'
    ]) {
        const item = {
            ...bindingSource,
            columns: [
                { name: 'amount', type },
                { name: 'region', type: 'text' }
            ]
        }
        assert.deepEqual(validateBindings(bindingDefinition([bindingCard()]), [item]), [], type)
    }
    for (const kind of ['bar', 'trend', 'donut']) {
        assert.deepEqual(validateBindings(bindingDefinition([bindingCard({ kind })]), [bindingSource]), [], kind)
    }
    assert.deepEqual(
        validateBindings(
            bindingDefinition([
                bindingCard({
                    kind: 'table',
                    valueField: '',
                    labelField: '',
                    columns: ['region', 'amount', 'bucket']
                })
            ]),
            [bindingSource]
        ),
        []
    )
    assert.deepEqual(
        validateBindings(
            bindingDefinition([
                bindingCard({
                    rowsPath: 'payload.rows',
                    valueField: 'nested_total',
                    labelField: 'nested_label',
                    columns: ['not_a_tested_column']
                })
            ]),
            [bindingSource]
        ),
        []
    )
})
test('each binding rule reports a plain-language problem and a valid value does not', () => {
    const problemsFor = (patch, items) => validateBindings(bindingDefinition([bindingCard(patch)]), items || [bindingSource])
    const one = (patch, code, field) => {
        const problems = problemsFor(patch)
        assert.equal(problems.length, 1, JSON.stringify(problems))
        assert.equal(problems[0].code, code)
        assert.equal(problems[0].field, field)
        assert.equal(problems[0].cardId, 'card-1')
        assert.match(problems[0].message, /Regional amount/)
        return problems[0]
    }
    one({ params: { month: '2026-10-01', extra: 'no' } }, 'unknown_param', 'params.extra')
    one({ params: {} }, 'missing_param', 'params.month')
    assert.match(one({ params: { month: 'yesterday' } }, 'param_type', 'params.month').message, /date/)
    one({ params: { month: '2026-10-01', region: 'East' } }, 'param_not_allowed', 'params.region')
    assert.match(one({ params: { month: '2026-10-01', region: 'south' } }, 'param_not_allowed', 'params.region').message, /allowed/)
    assert.match(one({ params: { month: '2026-10-01', limit_n: '0' } }, 'param_range', 'params.limit_n').message, /between 1 and 100/)
    assert.match(one({ params: { month: '2026-10-01', limit_n: '101' } }, 'param_range', 'params.limit_n').message, /between 1 and 100/)
    const minOnly = { ...bindingSource, params: [{ name: 'limit_n', type: 'int8', required: true, min: '1' }] }
    const maxOnly = { ...bindingSource, params: [{ name: 'limit_n', type: 'int8', required: true, max: '100' }] }
    assert.match(problemsFor({ params: { limit_n: '0' } }, [minOnly])[0].message, /at least 1/)
    assert.match(problemsFor({ params: { limit_n: '101' } }, [maxOnly])[0].message, /at most 100/)
    assert.match(
        one({ params: { month: '2026-10-01', amount_min: '-0.01' } }, 'param_range', 'params.amount_min').message,
        /between 0 and 5/
    )
    one({ params: { month: '2026-10-01', active: 'yes' } }, 'param_type', 'params.active')
    one({ valueField: 'missing_measure' }, 'value_field_missing', 'valueField')
    assert.match(one({ valueField: 'region' }, 'value_field_type', 'valueField').message, /numeric/)
    one({ labelField: 'missing_label' }, 'label_field_missing', 'labelField')
    assert.match(
        one({ kind: 'table', valueField: '', labelField: '', columns: ['region', 'ghost'] }, 'column_missing', 'columns.ghost').message,
        /ghost/
    )
    const nested = one({ rowsPath: 'missing.rows' }, 'rows_path', 'rowsPath')
    assert.match(nested.message, /Nested fields are checked when the dashboard is refreshed/)
    const bare = problemsFor({ params: { month: 'yesterday', extra: 'no' }, valueField: 'missing_measure' }, [
        { ...bindingSource, columns: [] }
    ])
    assert.deepEqual(
        bare.map((problem) => problem.code),
        ['unknown_param', 'param_type', 'source_needs_retest']
    )
    assert.match(bare.at(-1).message, /Re-test this source/)
    const missing = problemsFor({}, [])
    assert.equal(missing[0].code, 'source_missing')
    assert.match(missing[0].message, /tested source/)
})
test('one definition reports every problem on every card', () => {
    const messy = bindingCard({
        params: { region: 'East', limit_n: '0', extra: true },
        valueField: 'region',
        labelField: 'missing_label',
        columns: ['ghost']
    })
    const second = bindingCard({
        id: 'card-2',
        title: 'Second card',
        kind: 'metric',
        params: { month: 'yesterday' },
        labelField: ''
    })
    assert.deepEqual(bindingCodes([messy, second]), [
        'card-1:params.extra:unknown_param',
        'card-1:params.month:missing_param',
        'card-1:params.region:param_not_allowed',
        'card-1:params.limit_n:param_range',
        'card-1:valueField:value_field_type',
        'card-1:labelField:label_field_missing',
        'card-1:columns.ghost:column_missing',
        'card-2:params.month:param_type'
    ])
})
test('eligible sources are tested pins with columns, and a failed binding still refreshes', async () => {
    assert.equal(eligibleCardSources(harness).length, 1)
    assert.equal(eligibleCardSources(harness)[0].key, card.source)
    const blocked = (mutate) => {
        const record = structuredClone(harness)
        mutate(record)
        assert.deepEqual(eligibleCardSources(record), [])
    }
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].testedColumns = []
    })
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].params[0].secure = true
    })
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].needsRetest = true
    })
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].testedStamp = ''
    })
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].name = 'not-a-pin'
    })
    blocked((record) => {
        record.specialists[0].modules[0].nodeName = 'otherNode'
    })
    blocked((record) => {
        record.specialists[0].modules[0].inputs.pinnedQueries[0].sql = 'this is not a query'
    })
    const saved = validateDefinition({ ...definition, cards: [{ ...card, valueField: 'total' }] })
    assert.equal(validateBindings(saved, catalog(harness))[0].code, 'value_field_missing')
    const snapshot = await materialize(saved, harness, async () =>
        JSON.stringify({
            rows: [{ region: 'North', amount: '1', total: '10' }],
            truncated: false,
            pinned: result().pinned
        })
    )
    assert.equal(snapshot.cards[0].rows[0].total, '10')
})
backendTest('a dashboard that fails the field check still loads and keeps its published snapshot', async (store) => {
    const savedDefinition = validateDefinition({ ...definition, cards: [{ ...card, valueField: 'total' }] })
    assert.ok(validateBindings(savedDefinition, catalog(harness)).length > 0)
    const saved = await store.save(null, 'team-a', 'owner', savedDefinition)
    assert.equal((await store.get(saved.id, 'team-a')).definition.cards[0].valueField, 'total')
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'kept', cards: [] }, null)
    await store.publish(saved.id, 'team-a', 1)
    const published = await store.published(saved.id, 'team-a')
    assert.equal(published.definition.cards[0].valueField, 'total')
    assert.equal(published.snapshot.id, 'kept')
})
backendTest('durable team isolation, optimistic saves, overlap leases and last-good snapshots', async (store, ctx) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    await assert.rejects(store.get(saved.id, 'team-b'), /not found/)
    await assert.rejects(store.save(saved.id, 'team-b', 'owner', definition, 1), /not found/)
    await assert.rejects(store.list(''), /Workspace/)
    const claim = await store.claim(saved.id, 'team-a')
    await assert.rejects(store.claim(saved.id, 'team-a'), /already running/)
    await assert.rejects(store.save(saved.id, 'team-a', 'owner', definition, 1), /refreshing/)
    await store.settle(saved.id, 'team-a', claim, { id: 'good', cards: [result()] }, null)
    assert.equal((await store.due(Date.now() + 604801000)).length, 1)
    const failed = await store.claim(saved.id, 'team-a')
    await store.settle(saved.id, 'team-a', failed, null, 'Source unavailable')
    assert.equal((await store.get(saved.id, 'team-a')).snapshot.id, 'good')
    assert.equal((await store.get(saved.id, 'team-a')).error, 'Source unavailable')
    const reopened = await ctx.open()
    assert.equal((await reopened.get(saved.id, 'team-a')).snapshot.id, 'good')
    reopened.close()
    await assert.rejects(store.save(saved.id, 'team-a', 'owner', definition, 5), /changed/)
})
backendTest('publish freezes definition and data, passive reads do not execute, and revocation is immediate', async (store) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    await assert.rejects(store.published(saved.id, 'team-a'), /not published/)
    await assert.rejects(store.publish(saved.id, 'team-a', 1), /Refresh/)
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'published-data' }, null)
    await store.publish(saved.id, 'team-a', 1)
    await assert.rejects(store.published(saved.id, 'team-b'), /not found/)
    await store.save(saved.id, 'team-a', 'owner', { ...definition, title: 'Draft edits' }, 1)
    assert.equal((await store.published(saved.id, 'team-a')).definition.title, definition.title)
    assert.equal((await store.published(saved.id, 'team-a')).snapshot.id, 'published-data')
    assert.equal((await store.get(saved.id, 'team-a')).snapshot.id, 'published-data')
    const newScope = { ...definition, cards: definition.cards.map((c) => ({ ...c, scope: 'Other scope' })) }
    await store.save(saved.id, 'team-a', 'owner', newScope, 2)
    assert.equal((await store.get(saved.id, 'team-a')).snapshot, null)
    assert.equal((await store.published(saved.id, 'team-a')).snapshot.id, 'published-data')
    await store.unpublish(saved.id, 'team-a')
    await assert.rejects(store.published(saved.id, 'team-a'), /not published/)
})

backendTest('saved non-weekly intervals stay stored but are not returned as due work', async (store, ctx) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    await ctx.setInterval(saved.id, 3600)
    assert.equal((await store.get(saved.id, 'team-a')).definition.intervalSeconds, 3600)
    assert.deepEqual(await store.due(Date.now()), [])
})
backendTest('an edit keeps the creator as owner, records the last editor, and refresh stays with the owner', async (store, ctx) => {
    const created = await store.save(null, 'team-a', 'creator-1', definition)
    assert.equal(created.lastEditor, 'creator-1')
    const createdRow = await ctx.identity(created.id)
    assert.equal(createdRow.owner, 'creator-1')
    assert.equal(createdRow.last_editor, 'creator-1')
    const edited = await store.save(created.id, 'team-a', 'editor-2', { ...definition, title: 'Edited draft' }, created.revision)
    assert.equal(edited.lastEditor, 'editor-2')
    assert.equal(edited.definition.title, 'Edited draft')
    const editedRow = await ctx.identity(created.id)
    assert.equal(editedRow.owner, 'creator-1')
    assert.equal(editedRow.last_editor, 'editor-2')
    const reopened = await ctx.open()
    try {
        assert.equal((await reopened.get(created.id, 'team-a')).lastEditor, 'editor-2')
    } finally {
        reopened.close()
    }
    const kept = await ctx.identity(created.id)
    assert.equal(kept.owner, 'creator-1')
    assert.equal(kept.last_editor, 'editor-2')
    await ctx.setInterval(created.id, 604800)
    const due = await store.due(Date.now())
    assert.equal(due.length, 1)
    assert.equal(due[0].id, created.id)
    assert.equal(due[0].owner, 'creator-1')
    assert.equal('last_editor' in due[0], false)
    assert.equal('lastEditor' in due[0], false)
    const claim = await store.claim(created.id, 'team-a')
    assert.equal(claim.owner, 'creator-1')
    assert.equal('lastEditor' in claim, false)
    await store.settle(created.id, 'team-a', claim, { id: 'refreshed' }, null)
    const published = await store.publish(created.id, 'team-a', claim.revision, true)
    const view = await store.publicView(published.publicToken)
    assert.equal(view.owner, 'creator-1')
    assert.equal('lastEditor' in view, false)
})
test('sqlite backfill copies owner into last_editor on an old schema row', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashflow-old-'))
    const file = path.join(dir, 'dash.sqlite')
    const created = new DatabaseSync(file)
    created.exec(`CREATE TABLE dash_flow (
        id TEXT PRIMARY KEY, workspace TEXT NOT NULL, owner TEXT NOT NULL, revision INTEGER NOT NULL,
        definition TEXT NOT NULL, snapshot TEXT, published TEXT, error TEXT,
        next_refresh INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0
    )`)
    created
        .prepare('INSERT INTO dash_flow(id,workspace,owner,revision,definition) VALUES(?,?,?,1,?)')
        .run('old-board', 'team-a', 'creator-1', JSON.stringify(definition))
    created.close()
    const read = () => {
        const db = new DatabaseSync(file)
        try {
            return {
                columns: db
                    .prepare('PRAGMA table_info(dash_flow)')
                    .all()
                    .filter((column) => column.name === 'last_editor').length,
                values: db.prepare('SELECT owner, last_editor FROM dash_flow WHERE id=?').get('old-board')
            }
        } finally {
            db.close()
        }
    }
    const first = await openDashStore(file)
    try {
        const filled = read()
        assert.equal(filled.columns, 1)
        assert.equal(filled.values.owner, 'creator-1')
        assert.equal(filled.values.last_editor, 'creator-1')
        assert.equal((await first.get('old-board', 'team-a')).lastEditor, 'creator-1')
    } finally {
        first.close()
    }
    const again = await openDashStore(file)
    try {
        const still = read()
        assert.equal(still.columns, 1)
        assert.equal(still.values.owner, 'creator-1')
        assert.equal(still.values.last_editor, 'creator-1')
        const edited = await again.save('old-board', 'team-a', 'editor-2', definition, 1)
        assert.equal(edited.lastEditor, 'editor-2')
        const after = read()
        assert.equal(after.values.owner, 'creator-1')
        assert.equal(after.values.last_editor, 'editor-2')
        assert.equal((await again.claim('old-board', 'team-a')).owner, 'creator-1')
    } finally {
        again.close()
        fs.rmSync(dir, { recursive: true, force: true })
    }
})
test('postgres backfill copies owner into last_editor on an old schema row', { skip: pgSkip }, async () => {
    await pg.source.query('DROP SCHEMA IF EXISTS cuttlely_dashflows CASCADE')
    await pg.source.query('CREATE SCHEMA cuttlely_dashflows')
    await pg.source.query(`CREATE TABLE cuttlely_dashflows.dash_flow (
        id TEXT PRIMARY KEY, workspace TEXT NOT NULL, owner TEXT NOT NULL, revision BIGINT NOT NULL,
        definition TEXT NOT NULL, snapshot TEXT, published TEXT, error TEXT,
        next_refresh BIGINT NOT NULL DEFAULT 0, lease TEXT, lease_until BIGINT NOT NULL DEFAULT 0,
        seq BIGSERIAL UNIQUE
    )`)
    await pg.source.query('INSERT INTO cuttlely_dashflows.dash_flow(id,workspace,owner,revision,definition) VALUES($1,$2,$3,1,$4)', [
        'old-board',
        'team-a',
        'creator-1',
        JSON.stringify(definition)
    ])
    const read = async () =>
        (
            await pg.source.query(
                `SELECT owner, last_editor,
                    (SELECT count(*) FROM information_schema.columns
                        WHERE table_schema='cuttlely_dashflows' AND table_name='dash_flow' AND column_name='last_editor') AS columns
                FROM cuttlely_dashflows.dash_flow WHERE id=$1`,
                ['old-board']
            )
        )[0]
    const first = await openPostgresDashStore(pg.source)
    const filled = await read()
    assert.equal(filled.owner, 'creator-1')
    assert.equal(filled.last_editor, 'creator-1')
    assert.equal(Number(filled.columns), 1)
    assert.equal((await first.get('old-board', 'team-a')).lastEditor, 'creator-1')
    const again = await openPostgresDashStore(pg.source)
    const still = await read()
    assert.equal(still.owner, 'creator-1')
    assert.equal(still.last_editor, 'creator-1')
    assert.equal(Number(still.columns), 1)
    const edited = await again.save('old-board', 'team-a', 'editor-2', definition, 1)
    assert.equal(edited.lastEditor, 'editor-2')
    const after = await read()
    assert.equal(after.owner, 'creator-1')
    assert.equal(after.last_editor, 'editor-2')
    assert.equal((await again.claim('old-board', 'team-a')).owner, 'creator-1')
    again.close()
})
backendTest('list keeps newest-first order', async (store) => {
    const ids = []
    for (let i = 0; i < 3; i++) ids.push((await store.save(null, 'team-a', 'owner', { ...definition, title: `Board ${i}` })).id)
    assert.deepEqual(
        (await store.list('team-a')).map((row) => row.id),
        ids.reverse()
    )
})

test('explicit source completeness permits a LIMIT 1 aggregate envelope and typed nested projection', async () => {
    const aggregatePin = { ...pin, sql: pin.sql.replace('LIMIT 100', 'LIMIT 1') }
    const aggregateHarness = structuredClone(harness)
    aggregateHarness.specialists[0].modules[0].inputs.pinnedQueries = [aggregatePin]
    const hash = compilePinned(aggregatePin).statementHash
    const aggregateCard = { ...card, hash, completePath: 'payload.complete', rowsPath: 'payload.patterns' }
    const raw = {
        ...result(),
        possiblyTruncated: true,
        pinned: { ...result().pinned, hash },
        rows: [
            {
                count: 2,
                payload: JSON.stringify({ complete: true, patterns: result().rows, coverage: 'Overlapping categories; do not sum.' })
            }
        ]
    }
    const snapshot = validateSnapshot(raw, aggregatePin, aggregateCard)
    assert.deepEqual(snapshot.rows, result().rows)
    assert.deepEqual(snapshot.evidenceRows, raw.rows)
    assert.equal(snapshot.source.completenessPath, 'payload.complete')
    assert.throws(() => validateSnapshot(raw, aggregatePin, { ...aggregateCard, completePath: undefined }), /capped/)
    for (const complete of [false, 'true', 1, undefined])
        assert.throws(() => validateSnapshot({ ...raw, rows: [{ payload: { complete, patterns: [] } }] }, aggregatePin, aggregateCard))
    assert.throws(() => validateSnapshot({ ...raw, truncated: true }, aggregatePin, aggregateCard))
    assert.throws(() => validateSnapshot(raw, aggregatePin, { ...aggregateCard, rowsPath: '__proto__.patterns' }))
    let calls = 0
    const definition2 = { ...definition, cards: [aggregateCard, { ...aggregateCard, id: 'second' }] }
    await materialize(definition2, aggregateHarness, async () => {
        calls++
        return raw
    })
    assert.equal(calls, 1, 'cards sharing a source and exact parameters use the same execution')
})

test('selected opportunity tables disclose their subset and refuse inconsistent count contracts', () => {
    const selectedPin = { ...pin, sql: pin.sql.replace('LIMIT 100', 'LIMIT 1') }
    const hash = compilePinned(selectedPin).statementHash
    const selectedCard = {
        ...card,
        hash,
        kind: 'table',
        rowsPath: 'packet.rows',
        selectionCountPath: 'packet.returned',
        selectionTotalPath: 'packet.total'
    }
    const raw = {
        ...result(),
        possiblyTruncated: true,
        pinned: { ...result().pinned, hash },
        rows: [{ packet: { rows: [{ account_id: '001000000000000AAA', account_name: 'Synthetic account' }], returned: 1, total: 28 } }]
    }
    const snapshot = validateSnapshot(raw, selectedPin, selectedCard)
    assert.deepEqual(snapshot.source.selection, { shown: 1, total: 28 })
    assert.equal(snapshot.rows[0].account_id, '001000000000000AAA')
    assert.throws(() => validateSnapshot(raw, selectedPin, { ...selectedCard, kind: 'metric' }))
    assert.throws(() => validateSnapshot({ ...raw, rows: [{ packet: { rows: [], returned: 1, total: 28 } }] }, selectedPin, selectedCard))
    assert.throws(() => validateSnapshot({ ...raw, truncated: true }, selectedPin, selectedCard))
})

// Hash-bound aggregate exceptions cannot be borrowed by a different query or detail page.
test('reviewed aggregate contracts are exact and never certify paged deal details', async () => {
    const { reviewedAggregate } = await import('./dashflow-source-contracts.mjs')
    const hash = 'fab02ec5995ae0bdcdc4957457e07f1f09236181e92fe56871e5d49f31140597'
    assert.equal(reviewedAggregate(queryName('pipeline_window'), hash, { input_state: 'valid' }, 'full_cohort_type_summary'), true)
    assert.equal(reviewedAggregate(queryName('pipeline_window'), hash, { input_state: 'invalid_window' }), false)
    assert.equal(reviewedAggregate(queryName('pipeline_window'), hash, { input_state: 'valid' }, 'deal_details'), false)
    assert.equal(reviewedAggregate(queryName('pipeline_window'), 'a'.repeat(64), { input_state: 'valid' }), false)
    assert.equal(reviewedAggregate('unreviewed', hash, { input_state: 'valid' }), false)
})

// Pause precisely after the read using a test-only wrapper. A second real SQLite
// connection attempts the write that used to fit between SELECT and UPDATE.
// This is deterministic and exercises the shared-file lock, without sleeps.
function attemptBetweenReadAndWrite(t, file, mutation, action) {
    const other = new DatabaseSync(file)
    other.exec('PRAGMA busy_timeout=0')
    const prepare = DatabaseSync.prototype.prepare
    let attempted = false
    const stub = t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
        const statement = prepare.call(this, sql)
        if (!sql.startsWith('SELECT * FROM dash_flow')) return statement
        return {
            get(...args) {
                const row = statement.get(...args)
                if (!attempted) {
                    attempted = true
                    assert.throws(() => mutation(other), /database is locked/)
                }
                return row
            }
        }
    })
    try {
        const result = action()
        assert.equal(attempted, true)
        return result
    } finally {
        stub.mock.restore()
        other.close()
    }
}

test('claim locks the selected revision before a competing save can change it', (t) =>
    storeTest('sqlite', async (store, { file }) => {
        const saved = await store.save(null, 'team-a', 'owner', definition)
        const claim = await attemptBetweenReadAndWrite(
            t,
            file,
            (db) =>
                db
                    .prepare('UPDATE dash_flow SET revision=revision+1,definition=? WHERE id=?')
                    .run(JSON.stringify({ ...definition, title: 'Competing draft' }), saved.id),
            () => store.claim(saved.id, 'team-a')
        )
        assert.equal(claim.revision, saved.revision)
        assert.equal(claim.definition.title, definition.title)
        await store.settle(saved.id, 'team-a', claim, { id: 'first' }, null)
        assert.equal((await store.get(saved.id, 'team-a')).refreshing, false)
        const peer = openSqliteDashStore(file)
        try {
            const next = await peer.save(saved.id, 'team-a', 'owner', { ...definition, title: 'New draft' }, saved.revision)
            const nextClaim = await store.claim(saved.id, 'team-a')
            assert.equal(nextClaim.revision, next.revision)
            assert.equal(nextClaim.definition.title, 'New draft')
            await store.settle(saved.id, 'team-a', nextClaim, { id: 'second' }, null)
            assert.equal((await peer.get(saved.id, 'team-a')).refreshing, false)
        } finally {
            peer.close()
        }
    }))

for (const mutation of ['save', 'unpublish']) {
    test(`publication locks its read against a competing ${mutation}, and later revocation wins`, (t) =>
        storeTest('sqlite', async (store, { file }) => {
            const saved = await store.save(null, 'team-a', 'owner', definition)
            await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'materialized' }, null)
            await store.publish(saved.id, 'team-a', saved.revision)
            const publication = await attemptBetweenReadAndWrite(
                t,
                file,
                (db) =>
                    db
                        .prepare(
                            mutation === 'save'
                                ? 'UPDATE dash_flow SET revision=revision+1,snapshot=NULL WHERE id=?'
                                : 'UPDATE dash_flow SET published=NULL WHERE id=?'
                        )
                        .run(saved.id),
                () => store.publish(saved.id, 'team-a', saved.revision)
            )
            assert.equal(publication.snapshot.id, 'materialized')
            const peer = openSqliteDashStore(file)
            try {
                await peer.save(saved.id, 'team-a', 'owner', { ...definition, title: 'Later draft' }, saved.revision)
                await assert.rejects(store.publish(saved.id, 'team-a', saved.revision), /Refresh/)
                assert.equal((await store.published(saved.id, 'team-a')).definition.title, definition.title)
                await peer.unpublish(saved.id, 'team-a')
                await assert.rejects(store.published(saved.id, 'team-a'), /not published/)
            } finally {
                peer.close()
            }
        }))
}
test('cached refresh revalidates source receipts, preserves freshness and keys exact parameters', async () => {
    const values = new Map()
    const cache = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) }
    let calls = 0
    const execute = async () => {
        calls++
        return result()
    }
    const first = await materializeCached(definition, harness, execute, cache)
    const second = await materializeCached(definition, harness, execute, cache, true)
    assert.equal(calls, 1)
    assert.equal(second.cards[0].fetchedAt, first.cards[0].fetchedAt)
    await materializeCached({ ...definition, cards: [{ ...card, params: { month: '2026-11-01' } }] }, harness, execute, cache, true)
    assert.equal(calls, 2)
    for (const value of values.values()) value.raw.pinned.hash = 'wrong'
    await assert.rejects(materializeCached(definition, harness, execute, cache, true))
    await materializeCached(definition, harness, execute, cache, false)
    assert.equal(calls, 3)
})
backendTest(
    'durable query cache isolates workspaces/dashboards, expires from original fetch time and survives reopen',
    async (store, ctx) => {
        const row = await store.save(null, 'team-a', 'owner', definition)
        const second = await store.save(null, 'team-a', 'owner', definition)
        const cache = await store.queryCache(row.id, 'team-a')
        await cache.put('one', { raw: result(), fetchedAt: new Date().toISOString() })
        assert.equal(await (await store.queryCache(second.id, 'team-a')).get('one'), null)
        await assert.rejects(store.queryCache(row.id, 'team-b'), /not found/)
        const reopened = await ctx.open()
        assert.ok(await (await reopened.queryCache(row.id, 'team-a')).get('one'))
        reopened.close()
        await cache.put('expired', { raw: result(), fetchedAt: new Date(Date.now() - 7 * 3600000).toISOString() })
        assert.equal(await cache.get('expired'), null)
    }
)
test('pipeline preset periods use UTC boundaries including next-year quarters', () => {
    const periods = pipelinePeriods(new Date('2026-12-31T23:59:00Z'))
    assert.equal(periods.length, 5)
    assert.deepEqual(periods[0], { start_date: '2026-12-31', end_date: '2027-01-30' })
    assert.deepEqual(periods[4], { start_date: '2027-01-01', end_date: '2027-04-01' })
})

function pipelineRefreshFixture() {
    const rangePin = {
        ...pin,
        id: queryName('pipeline_window'),
        name: queryName('pipeline_window'),
        sql: 'SELECT region, amount FROM demo_totals WHERE month >= :start_date AND month < :end_date AND region = :region LIMIT 100',
        params: [
            { name: 'start_date', type: 'date', required: true },
            { name: 'end_date', type: 'date', required: true },
            { name: 'region', type: 'text', required: true }
        ]
    }
    const record = {
        ...harness,
        specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [rangePin] } }] }]
    }
    const rangedCard = {
        ...card,
        source: `analyst:0:${rangePin.id}`,
        hash: compilePinned(rangePin).statementHash,
        params: { ...pipelinePeriods()[0], region: 'ALL' }
    }
    const def = { ...definition, cards: [rangedCard] }
    const values = new Map()
    const cache = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) }
    const rangeResult = () => ({ ...result(), pinned: { id: rangePin.id, name: rangePin.name, version: 1, hash: rangedCard.hash } })
    return { def, record, rangedCard, values, cache, rangeResult }
}

test('refresh freezes all twenty period/region views and refuses incomplete generations', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T23:59:00Z') })
    const { def, record, rangedCard, values, cache, rangeResult } = pipelineRefreshFixture()
    let calls = 0
    let running = 0
    let maximum = 0
    const execute = async () => {
        calls++
        maximum = Math.max(maximum, ++running)
        await new Promise((resolve) => setImmediate(resolve))
        running--
        return rangeResult()
    }
    const updates = []
    const frozen = await materializeCached(def, record, execute, cache, false, (progress) => updates.push(progress))
    assert.ok(updates.some((p) => p.phase === 'views' && p.completed === 20))
    assert.ok(updates.every((p) => p.active.length <= 1))
    assert.equal(updates.at(-1).phase, 'saving')
    assert.equal(calls, 20)
    assert.ok(maximum <= 1)
    assert.equal(values.size, 20)
    assert.equal(Object.keys(frozen.pipelineViews.views).length, 20)
    assert.equal(frozen.pipelineViews.views['EMEA:90'].cards[0].source.params.region, 'EMEA')
    assert.equal(frozen.pipelineViews.views['EMEA:90'].cards[0].rowsFromEvidence, true)
    assert.equal(frozen.pipelineViews.views['EMEA:90'].cards[0].rows, undefined)
    await storeTest('sqlite', async (store) => {
        const saved = await store.save(null, 'team-a', 'owner', def)
        await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), frozen, null)
        const published = await store.publish(saved.id, 'team-a', saved.revision, true)
        assert.equal(Object.keys((await store.publicView(published.publicToken)).publication.snapshot.pipelineViews.views).length, 20)
        const incomplete = structuredClone(frozen)
        delete incomplete.pipelineViews.views['APJ:90']
        await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), incomplete, null)
        await assert.rejects(store.publish(saved.id, 'team-a', saved.revision, true), /prepare every period and region/)
        assert.equal(Object.keys((await store.publicView(published.publicToken)).publication.snapshot.pipelineViews.views).length, 20)
    })
    await materializeCached(
        { ...def, cards: [{ ...rangedCard, params: { ...pipelinePeriods()[2], region: 'APJ' } }] },
        record,
        execute,
        cache,
        true
    )
    assert.equal(calls, 20)
    // Simulate losing the process after thirteen durable views: execute only the seven missing results.
    const resumeSince = [...values.values()].map((value) => value.fetchedAt).sort()[0]
    for (const key of [...values.keys()].slice(0, 7)) values.delete(key)
    const recovered = await materializeCached(def, record, execute, cache, false, () => {}, resumeSince)
    assert.equal(calls, 27)
    assert.equal(Object.keys(recovered.pipelineViews.views).length, 20)
    await assert.rejects(
        materializeCached(
            def,
            record,
            async (item, args) => {
                if (args.end_date === pipelinePeriods()[1].end_date) throw new Error('Source unavailable')
                return execute(item, args)
            },
            cache
        ),
        /period\/region snapshot is incomplete/
    )
})

test('refresh builds twenty views from sixteen queries when the 90-day window matches this quarter', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T00:00:00Z') })
    const { def, record, values, cache, rangeResult } = pipelineRefreshFixture()
    let calls = 0
    const snapshot = await materializeCached(
        def,
        record,
        () => {
            calls++
            return rangeResult()
        },
        cache
    )
    assert.equal(Object.keys(snapshot.pipelineViews.views).length, 20)
    assert.equal(calls, 16)
    assert.equal(values.size, 16)
})

backendTest('public publishing is opt-in, frozen, revocable, and does not revive an old token', async (store) => {
    const row = await store.save(null, 'team-a', 'owner', definition)
    const claim = await store.claim(row.id, 'team-a')
    await store.settle(row.id, 'team-a', claim, { cards: [{ cardId: card.id, rows: [{ account_name: 'Synthetic' }] }] }, null)
    assert.equal((await store.publish(row.id, 'team-a', row.revision)).publicToken, null)
    const publicView = await store.publish(row.id, 'team-a', row.revision, true)
    assert.ok(publicView.publicToken)
    assert.equal((await store.publicView(publicView.publicToken)).workspace, 'team-a')
    await assert.rejects(store.publicView(row.id), /not found/)
    const slot = await store.reservePublicReport(publicView.publicToken)
    await store.attachPublicReport(slot, 'run-one')
    assert.ok(await store.hasPublicReport(publicView.publicToken, 'run-one'))
    assert.equal(await store.hasPublicReport('other-token', 'run-one'), false)
    for (let i = 1; i < 10; i++) await store.reservePublicReport(publicView.publicToken)
    await assert.rejects(store.reservePublicReport(publicView.publicToken), /hourly report limit/)
    await store.unpublish(row.id, 'team-a')
    await assert.rejects(store.publicView(publicView.publicToken), /not found/)
    const newView = await store.publish(row.id, 'team-a', row.revision, true)
    assert.notEqual(newView.publicToken, publicView.publicToken)
    await store.publish(row.id, 'team-a', row.revision, false)
    await assert.rejects(store.publicView(newView.publicToken), /not found/)
})
backendTest(
    'refresh progress persists across connections, rejects stale workers and retains terminal failure details',
    async (store, ctx) => {
        const saved = await store.save(null, 'team-a', 'owner', definition)
        const claim = await store.claim(saved.id, 'team-a')
        await store.progress(saved.id, 'team-a', claim, { phase: 'views', completed: 12, total: 20, active: ['EMEA · Next 90 days'] })
        const peer = await ctx.open()
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.completed, 12)
        assert.equal((await peer.status(saved.id, 'team-a')).snapshot, undefined)
        await assert.rejects(peer.status(saved.id, 'team-b'), /not found/)
        await store.progress(saved.id, 'team-a', { ...claim, token: 'stale' }, { phase: 'saving', completed: 20 })
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.completed, 12)
        await store.settle(saved.id, 'team-a', claim, null, 'Source failed.')
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.status, 'failed')
        assert.deepEqual((await peer.status(saved.id, 'team-a')).refreshProgress.failedItems, ['EMEA · Next 90 days'])
        assert.ok((await peer.status(saved.id, 'team-a')).refreshProgress.finishedAt)
        const next = await store.claim(saved.id, 'team-a')
        await store.progress(saved.id, 'team-a', claim, { phase: 'old', completed: 20 })
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.phase, 'starting')
        await store.settle(saved.id, 'team-a', next, { cards: [] }, null)
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.status, 'completed')
        await store.claim(saved.id, 'team-a')
        await ctx.expire(saved.id)
        assert.equal((await peer.status(saved.id, 'team-a')).refreshProgress.status, 'interrupted')
        peer.close()
    }
)
backendTest('force cancel fences late snapshots, progress and cache writes, and permits an immediate restart', async (store) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'last-good', cards: [] }, null)
    await store.publish(saved.id, 'team-a', saved.revision)
    const old = await store.claim(saved.id, 'team-a')
    assert.equal((await store.status(saved.id, 'team-a')).refreshProgress.runId, old.token)
    await assert.rejects(store.cancel(saved.id, 'team-b', old.token), /not found/)
    await assert.rejects(store.cancel(saved.id, 'team-a', 'stale-token'), /refresh changed/)
    const cache = await store.queryCache(saved.id, 'team-a', old)
    await store.cancel(saved.id, 'team-a', old.token)
    assert.equal((await store.status(saved.id, 'team-a')).refreshProgress.status, 'cancelled')
    assert.ok((await store.get(saved.id, 'team-a')).nextRefresh > Date.now())
    assert.equal(await store.heartbeat(saved.id, 'team-a', old), false)
    const next = await store.claim(saved.id, 'team-a')
    await assert.rejects(store.assertActive(saved.id, 'team-a', old), /cancelled/)
    await assert.rejects(cache.put('old-result', { raw: result(), fetchedAt: new Date().toISOString() }), /cancelled/)
    await store.progress(saved.id, 'team-a', old, { phase: 'old-run' })
    await store.settle(saved.id, 'team-a', old, { id: 'stale', cards: [] }, null)
    assert.equal((await store.status(saved.id, 'team-a')).refreshProgress.runId, next.token)
    assert.equal((await store.get(saved.id, 'team-a')).snapshot.id, 'last-good')
    assert.equal((await store.published(saved.id, 'team-a')).snapshot.id, 'last-good')
    assert.equal(await store.heartbeat(saved.id, 'team-a', next), true)
    await store.settle(saved.id, 'team-a', next, { id: 'fresh', cards: [] }, null)
    assert.equal((await store.get(saved.id, 'team-a')).snapshot.id, 'fresh')
})
backendTest('a lost worker expires without waiting for the old long lease and cannot renew itself after expiry', async (store, ctx) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    const claim = await store.claim(saved.id, 'team-a')
    assert.ok((await ctx.leaseUntil(saved.id)) <= Date.now() + 90000)
    await ctx.expire(saved.id)
    assert.equal((await store.status(saved.id, 'team-a')).refreshProgress.status, 'interrupted')
    assert.equal(await store.heartbeat(saved.id, 'team-a', claim), false)
    await assert.rejects(store.assertActive(saved.id, 'team-a', claim), /interrupted/)
    const retry = await store.claim(saved.id, 'team-a')
    assert.notEqual(retry.token, claim.token)
    assert.equal(retry.resumeSince, claim.startedAt)
    await store.progress(saved.id, 'team-a', retry, { phase: 'views', completed: 4, total: 20 })
    await store.cancel(saved.id, 'team-a', retry.token, 'interrupted')
    const next = await store.claim(saved.id, 'team-a')
    assert.equal(next.resumeSince, claim.startedAt)
    await store.settle(saved.id, 'team-a', next, { id: 'complete', cards: [] }, null)
    assert.equal((await store.claim(saved.id, 'team-a')).resumeSince, null)
})
backendTest('race: two claims give one lease and one 409, and a stale-revision save is a 409', async (store) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    const outcomes = await Promise.allSettled([store.claim(saved.id, 'team-a'), store.claim(saved.id, 'team-a')])
    assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1)
    const lost = outcomes.find((o) => o.status === 'rejected')
    assert.equal(lost.reason.status, 409)
    assert.match(lost.reason.message, /already running/)
    const won = outcomes.find((o) => o.status === 'fulfilled').value
    await store.settle(saved.id, 'team-a', won, { id: 'one', cards: [] }, null)
    await store.save(saved.id, 'team-a', 'owner', { ...definition, title: 'Second' }, saved.revision)
    const stale = await store.save(saved.id, 'team-a', 'owner', { ...definition, title: 'Stale' }, saved.revision).catch((error) => error)
    assert.equal(stale.status, 409)
})
backendTest('race: fifteen concurrent public report reservations give exactly ten', async (store) => {
    const row = await store.save(null, 'team-a', 'owner', definition)
    await store.settle(row.id, 'team-a', await store.claim(row.id, 'team-a'), { cards: [] }, null)
    const { publicToken } = await store.publish(row.id, 'team-a', row.revision, true)
    const outcomes = await Promise.allSettled(Array.from({ length: 15 }, () => store.reservePublicReport(publicToken)))
    assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 10)
    assert.ok(outcomes.filter((o) => o.status === 'rejected').every((o) => o.reason.status === 429))
})

test('restart recovery reuses only this refresh chain and revalidates cached receipts', async () => {
    const values = new Map()
    const cache = { get: (key) => values.get(key), put: (key, value) => values.set(key, value) }
    let calls = 0
    const execute = async () => {
        calls++
        return result()
    }
    const since = new Date().toISOString()
    await materializeCached(definition, harness, execute, cache)
    await materializeCached(definition, harness, execute, cache, false, () => {}, since)
    assert.equal(calls, 1)
    for (const value of values.values()) value.fetchedAt = '2000-01-01T00:00:00.000Z'
    await materializeCached(definition, harness, execute, cache, false, () => {}, since)
    assert.equal(calls, 2)
    for (const value of values.values()) value.raw = { ...result(), pinned: { ...result().pinned, hash: 'changed' } }
    await assert.rejects(materializeCached(definition, harness, execute, cache, false, () => {}, since))
    await materializeCached(definition, harness, execute, cache)
    assert.equal(calls, 3)
})

backendTest('personal drafts are owner-scoped and cannot change audience in place', async (store) => {
    const draft = await store.save(null, 'team-a', 'creator', { ...definition, visibility: 'personal' })
    assert.ok((await store.list('team-a', 'creator')).some(({ id }) => id === draft.id))
    assert.ok(!(await store.list('team-a', 'colleague')).some(({ id }) => id === draft.id))
    await store.assertVisible(draft.id, 'team-a', 'creator')
    for (const actor of ['colleague', null]) {
        await assert.rejects(async () => store.assertVisible(draft.id, 'team-a', actor), /not found/i)
    }
    await assert.rejects(async () => store.save(draft.id, 'team-a', 'creator', definition, draft.revision), /visibility/i)
    await assert.rejects(async () => store.save(draft.id, 'team-a', 'colleague', draft.definition, draft.revision), /not found/i)
    const claim = await store.claim(draft.id, 'team-a')
    const snapshot = await materialize(draft.definition, harness, async () => result())
    await store.settle(draft.id, 'team-a', claim, snapshot, null)
    await assert.rejects(async () => store.publish(draft.id, 'team-a', draft.revision), /team dashboards/i)
})

test('wizard and SQL measures aggregate complete typed rows with exact decimal math', async () => {
    const calculated = {
        ...card,
        aggregateSql: 'SELECT region, SUM(amount) AS total_acv FROM source GROUP BY region',
        valueField: 'total_acv'
    }
    assert.deepEqual(validateBindings({ cards: [calculated] }, catalog(harness)), [])
    const raw = result()
    raw.rows.push({ region: 'North', amount: '-0.0123456789' })
    assert.deepEqual(validateSnapshot(raw, pin, calculated).rows, [
        { region: 'North', total_acv: '123456789.0000000000' },
        { region: 'South', total_acv: null }
    ])
    assert.throws(() => validateSnapshot({ ...raw, truncated: true }, pin, calculated), /complete/)
    assert.ok(
        validateBindings(
            { cards: [{ ...calculated, aggregateSql: 'SELECT region, SUM(amount) AS total_acv FROM other GROUP BY region' }] },
            catalog(harness)
        ).length
    )
})

backendTest('archive revokes publication, pauses refresh, and retains isolated revision history', async (store) => {
    const first = await store.save(null, 'team-a', 'creator', definition)
    const next = await store.save(first.id, 'team-a', 'second', { ...definition, title: 'Next revision' }, first.revision)
    assert.deepEqual(await store.history(first.id, 'team-a'), [{ revision: first.revision, definition: first.definition }])
    await store.settle(first.id, 'team-a', await store.claim(first.id, 'team-a'), { cards: [] }, null)
    const pub = await store.publish(first.id, 'team-a', next.revision, true)
    assert.equal(pub.definition._revisions, undefined)
    await assert.rejects(async () => store.archive(first.id, 'team-a', first.revision, true), /Reload/)
    const archived = await store.archive(first.id, 'team-a', next.revision, true)
    await assert.rejects(async () => store.publicView(pub.publicToken), /not found/i)
    await assert.rejects(async () => store.claim(first.id, 'team-a'), /Restore/)
    const restored = await store.archive(first.id, 'team-a', archived.revision, false)
    assert.equal(restored.published, false)
    assert.equal(restored.definition.archived, undefined)
})

backendTest('permanent delete is refused until the dashboard is archived, then removes only that dashboard', async (store, ctx) => {
    const first = await store.save(null, 'team-a', 'creator', definition)
    const other = await store.save(null, 'team-a', 'creator', { ...definition, title: 'Sibling dashboard' })
    await assert.rejects(async () => store.remove(first.id, 'team-a', first.revision), /Archive this dashboard before deleting it/)
    assert.equal((await store.get(first.id, 'team-a')).revision, first.revision)
    await assert.rejects(async () => store.remove('missing-dashboard', 'team-a', 1), /not found/i)
    const archived = await store.archive(first.id, 'team-a', first.revision, true)
    await assert.rejects(async () => store.remove(first.id, 'team-a', first.revision), /Reload this dashboard before deleting it/)
    if (ctx.seedLifecycle) await ctx.seedLifecycle(first.id)
    await ctx.holdLease(first.id)
    await assert.rejects(async () => store.remove(first.id, 'team-a', archived.revision), /Reload this dashboard before deleting it/)
    await ctx.expire(first.id)
    const current = await store.get(first.id, 'team-a')
    const removed = await store.remove(first.id, 'team-a', current.revision)
    assert.deepEqual(removed, { id: first.id, deleted: true })
    await assert.rejects(async () => store.get(first.id, 'team-a'), /not found/i)
    assert.equal((await store.get(other.id, 'team-a')).definition.title, 'Sibling dashboard')
    await store.settle(other.id, 'team-a', await store.claim(other.id, 'team-a'), { cards: [] }, null)
    assert.equal((await store.get(other.id, 'team-a')).definition.title, 'Sibling dashboard')
    if (ctx.leftovers) {
        const leftover = await ctx.leftovers(first.id)
        assert.equal(leftover.row, 0)
        assert.equal(leftover.cache, 0)
        assert.equal(leftover.status, 0)
    }
})

test('keeps the source observation range distinct from event dates and refresh timestamps', () => {
    const packet = result()
    packet.rows[0]._data_as_of = '2026-10-29'
    packet.rows[1]._data_as_of = '2026-10-25 12:42:05+00'
    assert.deepEqual(validateSnapshot(packet, pin, card).source.observation, {
        field: '_data_as_of',
        first: '2026-10-25T12:42:05.000Z',
        last: '2026-10-29T00:00:00.000Z'
    })
    const eventOnly = result()
    eventOnly.rows[0].close_date = '2026-11-02'
    assert.equal(validateSnapshot(eventOnly, pin, card).source.observation, null)
})

test('portable layouts carry no bindings, snapshots or parameter values and bind only destination sources', async () => {
    const { layoutTemplate, bindLayoutTemplate } = await import('./dashflow-template.mjs')
    const layout = layoutTemplate(definition)
    assert.deepEqual(Object.keys(layout.cards[0]).sort(), ['id', 'kind', 'title', 'x', 'y'])
    assert.equal(JSON.stringify(layout).includes('2026-10-01'), false)
    const bound = bindLayoutTemplate(layout, harness.name, [card], catalog(harness))
    assert.equal(bound.visibility, 'personal')
    assert.equal(bound.intervalSeconds, 0)
    assert.deepEqual(validateBindings(validateDefinition(bound), catalog(harness)), [])
    assert.throws(() => bindLayoutTemplate(layout, harness.name, [card], []), /destination/)
})

test('pivot and stacked cards require one row per pair and retain nulls and exact source values', () => {
    for (const kind of ['stacked', 'pivot']) {
        const multi = { ...card, kind, seriesField: 'stage' }
        const packet = result()
        packet.rows.forEach((r) => {
            r.stage = 'Renewal'
        })
        assert.deepEqual(validateSnapshot(packet, pin, multi).rows, packet.rows)
        packet.rows[1].region = 'North'
        assert.throws(() => validateSnapshot(packet, pin, multi), /one source row per pair/)
        assert.throws(() => validateDefinition({ ...definition, cards: [{ ...multi, seriesField: 'region' }] }), /different dimensions/)
    }
})

for (const backend of BACKENDS)
    test(
        '[' + backend + '] opening a stale draft coalesces readers and preserves a fresh snapshot',
        { skip: skipFor(backend) },
        async () => {
            await storeTest(backend, async (store) => {
                const draft = await store.save(null, 'team', 'alice', definition)
                assert.equal(await store.claim(draft.id, 'team', true), null)
                await store.save(draft.id, 'team', 'alice', { ...definition, refreshOnOpenSeconds: 3600 }, draft.revision)
                const claim = await store.claim(draft.id, 'team', true)
                assert.ok(claim.token)
                assert.equal(await store.claim(draft.id, 'team', true), null)
                await store.settle(draft.id, 'team', claim, { id: 'fresh', refreshedAt: new Date().toISOString(), cards: [] }, null)
                assert.equal(await store.claim(draft.id, 'team', true), null)
            })
        }
    )

for (const backend of BACKENDS)
    test('[' + backend + '] restricted publications expose only permitted rows and bound fields', { skip: skipFor(backend) }, async () => {
        const { readerPublication } = await import('./dashflow-audience.mjs')
        await storeTest(backend, async (store) => {
            const d = { ...definition, audience: { field: 'region', readers: [{ userId: 'seller', values: ['North'] }] } }
            const saved = await store.save(null, 'team', 'designer', d)
            const claim = await store.claim(saved.id, 'team')
            const raw = result()
            raw.rows[0].private_field = 'hidden-value'
            const cardData = validateSnapshot(raw, pin, card)
            await store.settle(saved.id, 'team', claim, { id: 'snap', cards: [cardData] }, null)
            await assert.rejects(async () => store.publish(saved.id, 'team', saved.revision, true), /signed-in publication/)
            const published = await store.publish(saved.id, 'team', saved.revision)
            assert.deepEqual(
                (await store.listPublications('team', 'seller')).map((x) => x.id),
                [saved.id]
            )
            assert.deepEqual(await store.listPublications('team', 'unassigned'), [])
            assert.equal(readerPublication(published, 'unassigned'), null)
            const view = readerPublication(published, 'seller')
            assert.deepEqual(view.snapshot.cards[0].rows, [{ region: 'North', amount: '123456789.0123456789' }])
            assert.equal(view.definition.audience, undefined)
            assert.deepEqual(view.definition.cards[0].params, {})
            assert.equal(JSON.stringify(view).includes('hidden-value'), false)
        })
    })

test('a validated lookup preserves unmatched deals and refuses duplicate right keys before summing ACV', async () => {
    const rhs = {
        id: 'risk-pin',
        name: queryName('risk'),
        version: 1,
        sql: 'SELECT region, risk FROM regions LIMIT 100',
        testedStamp: 'ok',
        params: [],
        testedColumns: [
            { name: 'region', type: 'text' },
            { name: 'risk', type: 'text' }
        ]
    }
    const record = structuredClone(harness)
    record.specialists[0].modules[0].inputs.pinnedQueries.push(rhs)
    const hash = compilePinned(rhs).statementHash
    const joined = {
        ...card,
        kind: 'table',
        columns: ['region', 'amount', 'risk_label'],
        lookup: {
            source: 'analyst:0:risk-pin',
            hash,
            params: {},
            leftKey: 'region',
            rightKey: 'region',
            field: 'risk',
            alias: 'risk_label'
        }
    }
    const d = validateDefinition({ ...definition, cards: [joined] })
    assert.deepEqual(validateBindings(d, catalog(record)), [])
    const rows = [{ region: 'North', risk: 'High' }]
    const execute = (item) =>
        item.name === pin.name ? result() : { rows, truncated: false, pinned: { id: rhs.id, name: rhs.name, version: 1, hash } }
    const snapshot = await materialize(d, record, execute)
    assert.deepEqual(
        snapshot.cards[0].rows.map((row) => row.risk_label),
        ['High', null]
    )
    const grouped = await materialize(
        {
            ...definition,
            cards: [
                {
                    ...joined,
                    kind: 'bar',
                    labelField: 'risk_label',
                    valueField: 'deal_count',
                    columns: undefined,
                    aggregateSql: 'SELECT risk_label, COUNT(*) AS deal_count FROM source GROUP BY risk_label'
                }
            ]
        },
        record,
        execute
    )
    assert.equal(grouped.cards[0].source.groupBy, 'risk_label')
    assert.deepEqual(grouped.cards[0].evidenceRows, [
        { ...result().rows[0], risk_label: 'High' },
        { ...result().rows[1], risk_label: null }
    ])
    assert.deepEqual(grouped.cards[0].rows, [
        { risk_label: 'High', deal_count: 1 },
        { risk_label: null, deal_count: 1 }
    ])
    rows.push({ region: 'North', risk: 'Low' })
    await assert.rejects(materialize(d, record, execute), /occurs more than once/)
})

backendTest('team transfer revokes the old snapshot and schedule and requires a fresh revision', async (store) => {
    const made = await store.save(null, 'team-a', 'first', { ...definition, intervalSeconds: 604800 })
    await store.settle(made.id, 'team-a', await store.claim(made.id, 'team-a'), { cards: [] }, null)
    const pub = await store.publish(made.id, 'team-a', made.revision, true)
    assert.deepEqual(
        (await store.listPublications('team-a', 'reader')).map((x) => x.id),
        [made.id]
    )
    assert.deepEqual(await store.listPublications('team-b', 'reader'), [])
    const next = await store.transferOwner(made.id, 'team-a', made.revision, 'second')
    assert.equal(next.definition.intervalSeconds, 0)
    assert.equal(next.snapshot, null)
    assert.equal(next.published, false)
    assert.deepEqual(await store.listPublications('team-a', 'reader'), [])
    await assert.rejects(async () => store.publicView(pub.publicToken), /not found/i)
    await assert.rejects(async () => store.transferOwner(made.id, 'team-a', made.revision, 'third'), /Reload/)
    assert.equal((await store.claim(made.id, 'team-a')).owner, 'second')
    const personal = await store.save(null, 'team-a', 'first', { ...definition, visibility: 'personal' })
    await assert.rejects(async () => store.transferOwner(personal.id, 'team-a', personal.revision, 'second'), /Only team/)
})

test('period comparisons use comparable explicit UTC windows and keep evidence for each period', () => {
    const comparison = {
        dateField: 'closed_on',
        priorStart: '2024-02-01',
        priorEnd: '2024-03-01',
        currentStart: '2024-03-01',
        currentEnd: '2024-04-01'
    }
    const compared = {
        ...card,
        comparison,
        labelField: 'comparison_period',
        valueField: 'sum_acv',
        aggregateSql: 'SELECT SUM(amount) AS sum_acv FROM source'
    }
    const typed = { ...pin, testedColumns: [...pin.testedColumns, { name: 'closed_on', type: 'timestamptz' }] }
    const snap = (rows) => validateSnapshot({ ...result(), rows }, typed, compared)
    assert.deepEqual(validateDefinition({ ...definition, cards: [compared] }).cards[0].comparison, comparison)
    assert.throws(
        () => validateDefinition({ ...definition, cards: [{ ...compared, comparison: { ...comparison, currentStart: '2024-02-29' } }] }),
        /non-overlapping/
    )
    assert.throws(
        () => validateDefinition({ ...definition, cards: [{ ...compared, comparison: { ...comparison, priorStart: '2024-02-02' } }] }),
        /same number/
    )
    assert.throws(() =>
        validateDefinition({ ...definition, cards: [{ ...compared, comparison: { ...comparison, priorEnd: '2024-02-30' } }] })
    )
    const fixture = [
        { closed_on: '2024-02-29T23:59:59Z', amount: '0.00' },
        { closed_on: '2024-04-01', amount: '400' }
    ]
    assert.throws(
        () => validateSnapshot({ ...result(), rows: fixture }, typed, { ...compared, valueField: 'known_values' }),
        /calculated measure/
    )
    const empty = snap(fixture)
    assert.deepEqual(
        empty.rows.map((r) => [r.sum_acv, r.source_rows]),
        [
            ['0.00', 1],
            [null, 0]
        ]
    )
    assert.equal(empty.evidenceRows.length, 1)
    assert.equal(empty.source.periodChange, null)
    const change = snap([
        { closed_on: '2024-02-02', amount: '-9007199254740993.01' },
        { closed_on: '2024-03-03', amount: '-9007199254740992.99' }
    ])
    assert.equal(change.source.periodChange, '0.02')
    const later = snap([...fixture, { closed_on: '2024-02-29T23:30:00-02:00', amount: '1.50' }, { closed_on: '2024-03-01', amount: null }])
    assert.deepEqual(later.rows[1], {
        comparison_period: '2024-03-01 – 2024-03-31',
        sum_acv: null,
        source_rows: 2,
        known_values: 1,
        period_coverage: 'Snapshot cutoff unknown'
    })
    const partial = snap([{ closed_on: '2024-03-15', amount: '12.55', source_as_of: '2024-03-20', _fivetran_synced: '2024-05-01' }])
    assert.equal(partial.rows[1].period_coverage, 'Snapshot precedes period end')
    assert.equal(partial.rows[1].sum_acv, null)
    assert.equal(partial.evidenceRows[0].amount, '12.55')
    assert.equal(later.evidenceRows.filter((r) => r.comparison_period === later.rows[1].comparison_period).length, 2)
    assert.throws(() => snap([{ closed_on: null, amount: '2' }]), /usable comparison date/)
    assert.throws(() => validateSnapshot({ ...result(), truncated: true }, typed, compared), /complete/)
})

test('median trend retains exact midpoints, zeros, missing groups and their source rows', async () => {
    const median = {
        ...card,
        kind: 'trend',
        valueField: 'median_amount',
        aggregateSql: 'SELECT region, MEDIAN(amount) AS median_amount FROM source GROUP BY region'
    }
    const layout = validateDefinition({ ...definition, theme: 'office', cards: [median] })
    const data = result()
    data.rows = [
        { region: 'January', amount: '9007199254740993.01' },
        { region: 'January', amount: '9007199254740993.02' },
        { region: 'February', amount: null },
        { region: 'March', amount: '-5' },
        { region: 'March', amount: '0' },
        { region: 'March', amount: '8' }
    ]
    const snapshot = await materialize(layout, harness, async () => data)
    assert.deepEqual(
        snapshot.cards[0].rows.map((r) => r.median_amount),
        ['9007199254740993.015', null, '0']
    )
    assert.deepEqual(snapshot.cards[0].evidenceRows, data.rows)
    assert.equal(layout.theme, 'office')
    assert.throws(() => validateDefinition({ ...layout, theme: 'custom-css' }), /theme/)
})
test('scatter rejects a text axis and pipeline rejects negative stage amounts', async () => {
    const scatter = { ...card, kind: 'scatter' }
    assert(validateBindings({ ...definition, cards: [scatter] }, catalog(harness)).some((p) => p.code === 'axis_type'))
    const stage = { ...card, kind: 'pipeline' }
    await assert.rejects(
        materialize({ ...definition, cards: [stage] }, harness, async () => ({ ...result(), rows: [{ region: 'Lead', amount: '-1' }] })),
        /negative/
    )
})

const salesSample = (file) => fs.readFileSync(new URL('../../samples/dashflows/sales-overview.' + file, import.meta.url), 'utf8')

test('Sales overview sample imports through the portable layout validator with destination-only bindings', async () => {
    const { bindLayoutTemplate, layoutTemplate } = await import('./dashflow-template.mjs')
    const template = JSON.parse(salesSample('layout.json'))
    const setup = JSON.parse(salesSample('setup.json'))
    assert.equal(template.title, 'Sales overview')
    assert.deepEqual(
        template.cards.map((c) => c.title),
        ['Open pipeline', 'YTD booked ACV', 'Deals in motion', 'Realized retention %', 'Pipeline composition', 'Booked ACV trajectory']
    )
    assert.deepEqual(
        template.cards.map((c) => c.kind),
        ['metric', 'metric', 'metric', 'metric', 'donut', 'trend']
    )
    assert.deepEqual(
        setup.datasets.map((d) => d.title),
        template.cards.map((c) => c.title)
    )
    const sources = setup.bindings.map((binding, i) => ({
        key: 'destination-' + i,
        hash: compilePinned({ ...setup.datasets[i], id: 'sales-' + i, name: 'pq_sales_' + i, version: 1 }).statementHash,
        params: [],
        columns: [
            { name: binding.valueField, type: 'numeric' },
            ...(binding.labelField ? [{ name: binding.labelField, type: 'text' }] : [])
        ]
    }))
    const bindings = setup.bindings.map((b, i) => ({ ...b, source: sources[i].key }))
    const bound = validateDefinition(bindLayoutTemplate(template, 'chosen-harness', bindings, sources))
    assert.equal(bound.visibility, 'personal')
    assert.equal(bound.intervalSeconds, 0)
    assert.deepEqual(validateBindings(bound, sources), [])
    assert.deepEqual(layoutTemplate(bound), template)
    assert.throws(() => bindLayoutTemplate(template, 'chosen-harness', bindings, []), /tested destination source/)
    assert.throws(() => bindLayoutTemplate(template, 'chosen-harness', bindings.slice(1), sources), /bind every card/)
    assert.deepEqual(Object.keys(template).sort(), ['cards', 'format', 'theme', 'title'])
    assert.deepEqual(Object.keys(setup).sort(), ['bindings', 'datasets'])
    for (const dataset of setup.datasets) assert.deepEqual(Object.keys(dataset).sort(), ['params', 'sql', 'title'])
    for (const binding of setup.bindings) assert.equal(binding.source, undefined)
})

test('Sales overview synthetic SQL materializes all six imported cards and survives draft reload', { skip: pgSkip }, async () => {
    const { bindLayoutTemplate } = await import('./dashflow-template.mjs')
    const database = await freshDatabase('zz_sales_demo')
    const { default: pgDriver } = await import('pg')
    const client = new pgDriver.Client(database.config)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-demo-'))
    try {
        await client.connect()
        await client.query(salesSample('sql'))
        const setup = JSON.parse(salesSample('setup.json'))
        const pins = []
        for (const [i, dataset] of setup.datasets.entries()) {
            const result = await client.query(dataset.sql)
            pins.push({
                id: 'sales-' + i,
                name: 'pq_sales_' + i,
                version: 1,
                sql: dataset.sql,
                params: dataset.params,
                // Validation fixture only. Real imports test/sign each dataset in the destination team.
                testedStamp: 'synthetic-test-stamp',
                testedColumns: result.fields.map((f) => ({ name: f.name, type: f.dataTypeID === 1700 ? 'numeric' : 'text' }))
            })
        }
        const record = {
            name: 'chosen-harness',
            specialists: [{ name: 'demo', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: pins } }] }]
        }
        const sources = catalog(record)
        const bindings = setup.bindings.map((b, i) => ({ ...b, source: sources[i].key }))
        const definition = validateDefinition(bindLayoutTemplate(JSON.parse(salesSample('layout.json')), record.name, bindings, sources))
        assert.deepEqual(validateBindings(definition, sources), [])
        let executions = 0
        const snapshot = await materialize(definition, record, async (item) => {
            executions++
            const pin = pins.find((p) => p.name === item.name)
            const result = await client.query(pin.sql)
            return { rows: result.rows, truncated: false, pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash } }
        })
        assert.equal(executions, 6)
        assert.deepEqual(
            snapshot.cards.slice(0, 4).map((c, i) => c.rows[0][setup.bindings[i].valueField]),
            ['48624000.00', '71839351.00', '1285', '77.96']
        )
        assert.deepEqual(
            snapshot.cards[4].rows.map((r) => [r.opportunity_type, r.deal_count]),
            [
                ['Renewal', '670'],
                ['New business', '380'],
                ['Expansion', '235']
            ]
        )
        assert.equal(snapshot.cards[5].rows.length, 8)
        assert.equal(snapshot.cards[5].rows[0].quarter_start, '2025 Q1')
        assert.equal(snapshot.cards[5].rows[7].quarter_start, '2026 Q4')
        const store = await openSqliteDashStore(path.join(dir, 'dashflows.sqlite'))
        const saved = await store.save(null, 'sample-team', 'sample-author', definition)
        const claim = await store.claim(saved.id, 'sample-team')
        await store.settle(saved.id, 'sample-team', claim, snapshot, null)
        const loaded = await store.get(saved.id, 'sample-team')
        assert.deepEqual(loaded.definition, definition)
        assert.deepEqual(loaded.snapshot.cards, snapshot.cards)
        assert.equal(executions, 6, 'reading the draft does not execute SQL')
    } finally {
        await client.end()
        await database.drop()
        fs.rmSync(dir, { recursive: true, force: true })
    }
})

test('reviewed wrapped GTM queries expose raw booking amounts and only full cohort pipeline breakdowns', async () => {
    const { reportingColumns, reportingRows, reviewedAggregate } = await import('./dashflow-source-contracts.mjs')
    const sales = ['pq', 'sales_ytd'].join('_')
    const hash = 'ee024014d670e73031343699149ef02106a96c00c625f52b4a858f07e7d36787'
    const fields = [{ name: 'bookings_total_payload', type: 'jsonb' }]
    const row = {
        bookings_total_payload: JSON.stringify({ state: 'valid', gross_racv: null, total_acv: '1200.05', direct_racv: 0, nacv: '1200.05' })
    }
    assert.equal(reportingColumns(sales, hash, fields).find((f) => f.name === 'total_acv').type, 'numeric')
    assert.equal(reportingRows(sales, hash, [row])[0].gross_racv, null)
    assert.equal(reportingRows(sales, hash, [row])[0].total_acv, '1200.05')
    assert.equal(reportingRows(sales, 'changed', [row])[0].total_acv, undefined)
    assert.throws(() => reportingRows(sales, hash, [{ bookings_total_payload: { state: 'invalid_arguments' } }]))
    const pipeline = ['pq', 'pipeline_window'].join('_')
    const fingerprint = '0cf2bdc911634ac2b09169b51dd9e09d3244e10c07601f1eb8719e5a60caa015'
    assert.ok(reviewedAggregate(pipeline, fingerprint, { input_state: 'valid' }, 'full_cohort_type_summary'))
    assert.equal(reviewedAggregate(pipeline, fingerprint, { input_state: 'valid' }, 'page'), false)
    assert.equal(reviewedAggregate(pipeline, 'changed', { input_state: 'valid' }, 'full_cohort_type_summary'), false)
})

test('business views survive validation, bounded pages reuse source work and reject invalid presentation settings', () => {
    const cards = Array.from({ length: 13 }, (_, i) => ({
        ...card,
        id: 'sales-' + i,
        page: i === 12 ? 'Europe' : 'Summary',
        view: 'pareto',
        note: 'Review',
        target: 100
    }))
    const draft = { ...definition, theme: 'executive', cards }
    assert.deepEqual(validateDefinition(draft).cards, cards)
    for (const patch of [{ page: ' ' }, { view: 'script' }, { view: 'goal' }, { note: 'x'.repeat(501) }, { target: Infinity }])
        assert.throws(() => validateDefinition({ ...definition, cards: [{ ...card, ...patch }] }))
    assert.throws(() => validateDefinition({ ...draft, cards: cards.map((c) => ({ ...c, page: 'Summary' })) }))
    const twentyFive = Array.from({ length: 25 }, (_, i) => ({
        ...card,
        id: 'req-' + i,
        page: 'Page ' + Math.floor(i / 12),
        params: { i }
    }))
    assert.throws(() => validateDefinition({ ...draft, cards: twentyFive }))
})

backendTest('keeps editor review comments out of team and public snapshots', async (store) => {
    const review = { resolved: false, messages: ['Only for draft editors', 'Confirmed'] }
    const draft = validateDefinition({ ...definition, cards: [{ ...card, review, note: 'Visible to readers' }] })
    const saved = await store.save(null, 'team-a', 'owner', draft)
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'test', cards: [] }, null)
    for (const open of [false, true]) {
        const publication = await store.publish(saved.id, 'team-a', saved.revision, open)
        assert.equal(publication.definition.cards[0].note, 'Visible to readers')
        assert.equal('review' in publication.definition.cards[0], false)
        assert.equal(JSON.stringify(await store.published(saved.id, 'team-a')).includes('Only for draft editors'), false)
        if (open) assert.equal(JSON.stringify(await store.publicView(publication.publicToken)).includes('Only for draft editors'), false)
    }
    assert.deepEqual((await store.get(saved.id, 'team-a')).definition.cards[0].review, review)
    assert.throws(() => validateDefinition({ ...draft, cards: [{ ...card, review: { ...review, messages: Array(13).fill('x') } }] }))
})

test('custom dimensions are bounded, portable and retained on rebind', async () => {
    const { layoutTemplate, bindLayoutTemplate } = await import('./dashflow-template.mjs')
    const resized = { ...card, width: 640, height: 380, size: 'wide' }
    const draft = validateDefinition({ ...definition, cards: [resized] })
    assert.deepEqual(draft.cards[0], resized)
    const template = layoutTemplate(draft)
    const rebound = validateDefinition(bindLayoutTemplate(template, harness.name, [card], catalog(harness)))
    assert.equal(rebound.cards[0].width, 640)
    assert.equal(rebound.cards[0].height, 380)
    for (const invalid of [
        { width: 279 },
        { height: 961 },
        { width: 500.25 },
        { height: null },
        { width: 1201 },
        { height: 199 },
        { width: '360' }
    ])
        assert.throws(() => validateDefinition({ ...definition, cards: [{ ...resized, ...invalid }] }))
})

backendTest('visual publication isolates personal drafts and restricts selected readers', async (store) => {
    const d = await store.save(null, 'team-a', 'creator', { ...definition, visibility: 'personal', layout: 'canvas' })
    const claim = await store.claim(d.id, 'team-a')
    const snapshot = await materialize(d.definition, harness, async () => result())
    await store.settle(d.id, 'team-a', claim, snapshot, null)
    await assert.rejects(async () => store.publish(d.id, 'team-a', 1, false, { owner: 'stranger' }))
    const audience = { readers: [{ userId: 'reader' }] }
    const shared = await store.publish(d.id, 'team-a', 1, false, { owner: 'creator', audience })
    assert.equal(shared.definition.layout, 'canvas')
    assert.equal((await store.listPublications('team-a', 'stranger')).length, 0)
    assert.equal((await store.listPublications('team-a', 'reader')).length, 1)
    await assert.rejects(async () => store.assertVisible(d.id, 'team-a', 'reader'))
    const { readerPublication, displayPublication } = await import('./dashflow-audience.mjs')
    assert.equal(readerPublication(shared, 'stranger'), null)
    assert.ok(readerPublication(shared, 'reader'))
    await assert.rejects(async () => store.publish(d.id, 'team-a', 1, true, { owner: 'creator' }), /explicitly/)
    const open = await store.publish(d.id, 'team-a', 1, true, { owner: 'creator', replaceAudience: true })
    assert.equal(open.publicMode, 'display')
    open.snapshot.cards[0].rows[0].secret = 'secret123'
    open.snapshot.cards[0].evidenceRows = [{ amount: 1234 }]
    const view = displayPublication(open)
    assert.doesNotMatch(JSON.stringify(view), /secret123|evidenceRows|aggregateSql|publicToken/)
    assert.equal(view.definition.harness, undefined)
    assert.equal(view.snapshot.cards[0].rows.length, open.snapshot.cards[0].rows.length)
    await store.unpublish(d.id, 'team-a')
    await assert.rejects(async () => store.publicView(open.publicToken))
})
test('canvas annotations are bounded, contain no remote content and never force a data refresh', async () => {
    const { sameDashboardData } = await import('./dashflow-revisions.mjs')
    const original = { title: 'Launch', harness: 'Test', intervalSeconds: 0, cards: [] }
    const block = { id: 'label', kind: 'heading', text: 'Regions', x: 20, y: 0, width: 400, height: 96 }
    const edited = validateDefinition({ ...original, layout: 'canvas', blocks: [{ ...block, private: true }] })
    assert.deepEqual(edited.blocks, [block])
    assert.equal(sameDashboardData(original, edited), true)
    for (const invalid of [{ text: '', kind: 'image', src: 'https://example.com/tracker.png' }, { width: 50000 }, { x: -1 }])
        assert.throws(() => validateDefinition({ ...original, layout: 'canvas', blocks: [{ ...block, ...invalid }] }))
})
backendTest('canvas defaults stay in the active workspace and a failed refresh cannot replace an audience', async (store) => {
    const defaults = { canvasId: 'approved', label: 'Sales', description: 'Demo' }
    await store.saveDesignerSettings('team-a', defaults)
    assert.deepEqual(await store.designerSettings('team-a'), defaults)
    assert.deepEqual(await store.designerSettings('team-b'), {})
    await store.saveDesignerSettings('team-a', { designerModel: { credential: 'ref', nodeName: 'fixture', modelName: 'small' } })
    await store.saveDesignerSettings('team-a', defaults)
    assert.equal((await store.designerSettings('team-a')).designerModel.credential, 'ref')
    assert.deepEqual(await store.designerSettings('team-b'), {})
    await store.saveDesignerSettings('team-a', { designerModel: null })
    assert.deepEqual(await store.designerSettings('team-a'), defaults)
    const draft = await store.save(null, 'team-a', 'editor', { ...definition, layout: 'canvas' })
    const snap = await materialize(draft.definition, harness, async () => result())
    await store.settle(draft.id, 'team-a', await store.claim(draft.id, 'team-a'), snap, null)
    const old = await store.publish(draft.id, 'team-a', 1)
    await store.settle(draft.id, 'team-a', await store.claim(draft.id, 'team-a'), null, 'Source unavailable')
    await assert.rejects(async () => store.publish(draft.id, 'team-a', 1, true), /Refresh/)
    assert.equal((await store.published(draft.id, 'team-a')).publishedAt, old.publishedAt)
})
test('display links include only the visible scalar cells and no identifiers or extra rows', async () => {
    const { displayPublication } = await import('./dashflow-audience.mjs')
    const view = {
        definition: { title: 'Sales', harness: 'Private', cards: [{ kind: 'table', columns: ['region'], id: 'table', source: 'private' }] },
        snapshot: {
            cards: [
                {
                    cardId: 'table',
                    rows: Array.from({ length: 15 }, (_, i) => ({ region: 'Area ' + i, secret: 'hidden', account_id: 'hidden' }))
                }
            ]
        }
    }
    const data = displayPublication(view)
    assert.equal(data.snapshot.cards[0].rows.length, 10)
    assert.doesNotMatch(JSON.stringify(data), /hidden|Area 10|private/i)
    for (const columns of [undefined, [], ['account_id'], ['opportunity_id'], ['original_record']]) {
        view.definition.cards[0].columns = columns
        assert.throws(() => displayPublication(view))
    }
})

test('reviewed business reports separate pre-cap totals from the displayed records and reject stale or unresolved evidence', async () => {
    const { reportingColumns, reportingRows, reviewedTable } = await import('./dashflow-source-contracts.mjs')
    const name = 'pq_named_bookings_report'
    const hash = 'b334e48986e3ccd9c073751f76cc213f6f372c7ea8bf4b9169b800291dd15ac9'
    const packet = {
        identity_state: 'resolved',
        window_status: 'valid',
        closed_won_opportunities: 7,
        total_booked_acv: '1345.66',
        nacv: '0',
        direct_racv: null,
        gross_racv: '1345.66',
        returned_opportunities: 1,
        headers: ['account_id', 'account_name', 'gross_racv'],
        complete_rows: [['001000000000000AAA', 'Example', '345.66']]
    }
    const example = (p) => [{ named_booking_payload: JSON.stringify(p) }]
    const columns = [{ name: 'named_booking_payload', type: 'jsonb' }]
    assert.equal(reportingColumns(name, hash, columns).find((c) => c.name === 'closed_won_opportunities').type, 'numeric')
    assert.equal(reportingColumns(name, 'other', columns).length, 1)
    const rows = reportingRows(name, hash, example(packet))
    assert.equal(rows[0].closed_won_opportunities, 7)
    assert.equal(rows[0].total_booked_acv, '1345.66')
    assert.equal(rows[0].direct_racv, null)
    const card = { kind: 'table' }
    const display = reviewedTable(name, hash, rows, card).table_payload
    assert.deepEqual(display.headers, ['account_name', 'gross_racv'])
    assert.equal(display.cohort_total_rows, 7)
    assert.equal(display.total_rows, 1)
    assert.equal(reviewedTable(name, hash, rows, { ...card, columns: ['nacv'] }), undefined)
    assert.equal(reviewedTable(name, 'edited', rows, card), undefined)
    assert.throws(() => reviewedTable(name, hash, example({ ...packet, returned_opportunities: 2 }), card))
    for (const patch of [{ identity_state: 'ambiguous' }, { window_status: 'invalid_bounds' }, { total_booked_acv: '$1k' }])
        assert.throws(() => reportingRows(name, hash, example({ ...packet, ...patch })))
    const churn = 'pq_realized_churn_scope_named',
        chash = '75ca4f9a5952c0c52cb525f4ff62a42966199a7d18658cbe6453294327c609f3'
    const realized_churn_payload = {
        identity_state: 'resolved',
        window_status: 'valid',
        freshness_status: 'fresh',
        realized_churn_amount: null,
        realized_churn_events: 0,
        realized_churn_opportunities: 0
    }
    assert.equal(reportingRows(churn, chash, [{ realized_churn_payload }])[0].realized_churn_events, 0)
    assert.throws(() => reportingRows(churn, chash, [{ realized_churn_payload: { ...realized_churn_payload, freshness_status: 'stale' } }]))
})

test('forecast summaries use the threshold count rather than the displayed rank or one packet', async () => {
    const { reportingRows, reviewedTable } = await import('./dashflow-source-contracts.mjs')
    const name = 'pq_effective_forecast_opportunities',
        hash = 'dfa8e17dcf7f56199ee32fa81b7cf49d5d35778a519b8a4780540c3fd83dd4d9'
    const packet = {
        scope: { identity_state: 'resolved' },
        capability: { source_populated: true, column_available: true },
        summary: {
            total_open_opportunities: 9,
            in_period_open_opportunities: 5,
            recorded_forecast_opportunities: 4,
            threshold_matching_opportunities: 3,
            no_amount_opportunities: 1,
            total_recorded_forecast_amount: 5000
        },
        displayed_opportunities: 1,
        rows: [
            {
                rank: 1,
                opportunity_name: 'Demo',
                contract_renewal_date: '2027-01-01',
                effective_forecasted_churn_amount: '2000',
                opportunity_id: 'S1'
            }
        ]
    }
    const rows = reportingRows(name, hash, [{ forecast_payload: packet }])
    assert.throws(() => reviewedTable(name, hash, [{ forecast_payload: { ...packet, rows: [{}] } }], { kind: 'table' }))
    assert.equal(rows[0].threshold_matching_opportunities, 3)
    assert.equal(reviewedTable(name, hash, rows, { kind: 'table' }).table_payload.cohort_total_rows, 5)
    assert.throws(() => reportingRows(name, hash, [{ forecast_payload: { ...packet, scope: { identity_state: 'unknown' } } }]))
})

test('card display settings persist without invalidating data or changing publication scope', async () => {
    const { sameDashboardData, displayPublication } = await import('./dashflows.mjs')
    const formats = { amount: { type: 'currency', decimals: 2, scale: 'millions', currency: 'EUR', accounting: true } }
    const next = validateDefinition({ ...definition, cards: [{ ...card, formats, unitHint: 'number' }] })
    assert.deepEqual(next.cards[0].formats, formats)
    assert.equal(sameDashboardData(definition, next), true)
    assert.equal(sameDashboardData(definition, { ...next, cards: [{ ...next.cards[0], valueField: 'other' }] }), false)
    for (const invalid of [
        { type: 'sql' },
        { type: 'currency', currency: '$' },
        { type: 'number', scale: 'script' },
        { type: 'number', decimals: -1 },
        { type: 'number', decimals: 7 },
        { type: 'percent', raw: 'hidden' }
    ]) {
        assert.throws(() => validateDefinition({ ...definition, cards: [{ ...card, formats: { amount: invalid } }] }), /display format/)
    }
    const item = {
        cardId: card.id,
        rows: [{ region: 'East', amount: '123.4500000', private_value: '1' }],
        source: { units: { amount: 'currency', private_value: 'number' } }
    }
    const publication = displayPublication({ definition: next, snapshot: { cards: [item] } })
    assert.deepEqual(publication.definition.cards[0].formats, formats)
    assert.deepEqual(publication.snapshot.cards[0].source.units, { amount: 'currency' })
    assert.equal(JSON.stringify(publication).includes('private_value'), false)
    assert.equal(publication.snapshot.cards[0].rows[0].amount, '123.4500000')
})
test('dataset units follow calculated measures but a count of amounts remains a count', () => {
    const tagged = { ...pin, datasetMetadata: { measures: [{ field: 'amount', unit: 'currency' }] } }
    for (const [op, unit] of [
        ['SUM', 'currency'],
        ['COUNT', 'count']
    ]) {
        const snapshot = validateSnapshot(result(), tagged, {
            ...card,
            kind: 'metric',
            valueField: 'baseline',
            labelField: '',
            aggregateSql: 'SELECT ' + op + '(amount) AS baseline FROM source'
        })
        assert.equal(snapshot.source.units.baseline, unit)
        assert.equal(snapshot.source.units.amount, 'currency')
    }
})

test('briefStyle, grain, and priorityColumns validate, do not invalidate snapshot data, and project cleanly for display links', () => {
    const tableCard = {
        ...card,
        kind: 'table',
        columns: ['region', 'amount', 'owner'],
        grain: '  accounts  ',
        priorityColumns: ['region', 'amount']
    }
    const base = validateDefinition({ ...definition, cards: [tableCard], briefStyle: 'dark' })
    assert.equal(base.briefStyle, 'dark')
    assert.equal(base.cards[0].grain, 'accounts')
    assert.deepEqual(base.cards[0].priorityColumns, ['region', 'amount'])

    const updated = validateDefinition({
        ...definition,
        cards: [{ ...tableCard, grain: 'renewals', priorityColumns: ['region'] }],
        briefStyle: 'light'
    })
    assert.equal(sameDashboardData(base, updated), true)

    assert.throws(() => validateDefinition({ ...definition, briefStyle: 'neon' }), /meeting brief style/i)
    assert.throws(() => validateDefinition({ ...definition, cards: [{ ...tableCard, grain: 'x'.repeat(33) }] }), /32 characters/i)
    assert.throws(
        () => validateDefinition({ ...definition, cards: [{ ...tableCard, priorityColumns: ['region', 'not_in_columns'] }] }),
        /priority table columns/i
    )

    const item = { cardId: tableCard.id, rows: [{ region: 'East', amount: 100, owner: 'Alex' }], source: {} }
    const pub = displayPublication({ definition: base, snapshot: { refreshedAt: '2026-03-01T00:00:00Z', cards: [item] } })
    assert.equal(pub.definition.briefStyle, 'dark')
    assert.equal(pub.definition.cards[0].grain, 'accounts')
    assert.deepEqual(pub.definition.cards[0].priorityColumns, ['region', 'amount'])
})

test('Tier B Item 9: accepts 24 pages, 72 cards, 48 blocks, 24 distinct requests and enforces all ceilings including union pages', () => {
    assert.equal(DASHFLOW_LIMITS.maxCards, 72)
    assert.equal(DASHFLOW_LIMITS.maxPages, 24)
    assert.equal(DASHFLOW_LIMITS.maxBlocks, 48)
    assert.equal(DASHFLOW_LIMITS.maxLargeRequests, 24)

    const cards72 = Array.from({ length: 72 }, (_, i) => ({
        ...card,
        id: 'mega-card-' + i,
        page: 'Page ' + (i % 24),
        params: { bucket: i % 24 }
    }))
    const blocks48 = Array.from({ length: 48 }, (_, i) => ({
        id: 'mega-blk-' + i,
        kind: 'text',
        text: 'Annotation ' + i,
        x: 0,
        y: 0,
        width: 240,
        height: 60,
        page: 'Page ' + (i % 24)
    }))
    const validated = validateDefinition({ ...definition, cards: cards72, blocks: blocks48 })
    assert.equal(validated.cards.length, 72)
    assert.equal(validated.blocks.length, 48)

    // 73 cards rejected
    assert.throws(
        () => validateDefinition({ ...definition, cards: [...cards72, { ...card, id: 'mega-card-73', page: 'Page 0' }] }),
        /72 cards/
    )
    // 25 card pages rejected
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: Array.from({ length: 25 }, (_, i) => ({ ...card, id: 'pg-' + i, page: 'Page ' + i }))
            }),
        /24 pages/
    )
    // 1 card page + 24 annotation-only pages (= 25 union pages) rejected
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: [{ ...card, id: 'only-card', page: 'CardPage' }],
                blocks: Array.from({ length: 24 }, (_, i) => ({
                    id: 'ann-page-' + i,
                    kind: 'text',
                    text: 'Note',
                    x: 0,
                    y: 0,
                    width: 240,
                    height: 60,
                    page: 'AnnOnly ' + i
                }))
            }),
        /24 pages/
    )
    // 13 cards on one page rejected
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: Array.from({ length: 13 }, (_, i) => ({ ...card, id: 'same-pg-' + i, page: 'Overview' }))
            }),
        /12 cards per page/
    )
    // 49 blocks rejected
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: [card],
                blocks: [...blocks48, { id: 'mega-blk-49', kind: 'text', text: 'Too many', x: 0, y: 0, width: 240, height: 60 }]
            }),
        /48 annotations/
    )
    // 25 distinct source requests rejected
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: Array.from({ length: 25 }, (_, i) => ({
                    ...card,
                    id: 'dist-' + i,
                    page: 'Page ' + (i % 5),
                    params: { slice: i }
                }))
            }),
        /24 distinct source requests/
    )
})

test('Tier B Item 9: materialize enforces maxSnapshotBytes (422) and materializeCached evicts raw entries on last consumer', async () => {
    const oversizedDef = validateDefinition({ ...definition, cards: [card] })
    await assert.rejects(
        () =>
            materialize(
                oversizedDef,
                harness,
                async () => result(),
                () => null,
                () => {},
                { maxSnapshotBytes: 120 }
            ),
        (err) => err.status === 422 && /16 MB size limit/i.test(err.message)
    )

    // 4 cards: cards 0 & 2 share key A; card 1 uses key B (unique); card 3 uses key C (unique)
    const sharedDef = validateDefinition({
        ...definition,
        cards: [
            { ...card, id: 'c0', params: { month: '2026-01-01' } },
            { ...card, id: 'c1', params: { month: '2026-02-01' } },
            { ...card, id: 'c2', params: { month: '2026-01-01' } },
            { ...card, id: 'c3', params: { month: '2026-03-01' } }
        ]
    })
    const states = []
    const cacheMap = new Map()
    const cache = {
        get: async (k) => cacheMap.get(k) || null,
        put: async (k, v) => cacheMap.set(k, v)
    }
    let execCount = 0
    const snap = await materializeCached(
        sharedDef,
        harness,
        async () => {
            execCount += 1
            return result()
        },
        cache,
        false,
        () => {},
        null,
        { onStateChange: (s) => states.push(s) }
    )
    assert.equal(snap.cards.length, 4)
    assert.equal(execCount, 3)
    const peakPending = Math.max(...states.map((s) => s.pendingSize))
    assert.ok(peakPending <= 2, 'peak retained raw entries should be <= 2 (got ' + peakPending + ')')
    assert.equal(states.at(-1).pendingSize, 0)
    assert.equal(states.at(-1).inflightSize, 0)
    assert.equal(cacheMap.size, 3)
})

test('Tier B Item 8: validateDashboardLinkUrl and definition.links enforce strict allowlist and survive displayPublication', () => {
    assert.equal(validateDashboardLinkUrl('/dashboards/abcdef123456'), '/dashboards/abcdef123456')
    assert.equal(validateDashboardLinkUrl('/public/dashboards/abcdef123456'), '/public/dashboards/abcdef123456')
    assert.equal(validateDashboardLinkUrl('https://example.com/q4/exec'), 'https://example.com/q4/exec')
    for (const bad of [
        'javascript:alert(1)',
        'data:text/html,<h1>x</h1>',
        'http://example.com/insecure',
        '//evil.com/path',
        '/dashboards/../../etc/passwd',
        'https://user:pass@example.com/secret',
        '/dashboards/short',
        'https://example.com/bad\nline'
    ]) {
        assert.throws(() => validateDashboardLinkUrl(bad), /Dashboard links|valid dashboard link/i)
    }
    const tableCard = { ...card, kind: 'table', columns: ['region', 'amount'] }
    const withLinks = validateDefinition({
        ...definition,
        cards: [tableCard],
        allowPublicCsvExport: true,
        links: [
            { label: 'Related Board', url: '/dashboards/board12345678', description: 'Quarterly detail' },
            { label: 'Docs', url: 'https://example.com/docs' }
        ]
    })
    assert.equal(withLinks.links.length, 2)
    assert.equal(withLinks.allowPublicCsvExport, true)
    assert.equal(sameDashboardData(validateDefinition({ ...definition, cards: [tableCard] }), withLinks), true)
    assert.throws(
        () =>
            validateDefinition({
                ...definition,
                cards: [tableCard],
                links: Array.from({ length: 9 }, (_, i) => ({ label: 'L' + i, url: 'https://example.com/' + i }))
            }),
        /up to 8/i
    )
    const item = { cardId: tableCard.id, rows: [{ region: 'East', amount: 100 }], source: {} }
    const pub = displayPublication({
        definition: withLinks,
        snapshot: { id: 'snap-123', refreshedAt: '2026-03-01T00:00:00Z', cards: [item] }
    })
    assert.equal(pub.snapshot.id, 'snap-123')
    assert.equal(pub.definition.allowPublicCsvExport, true)
    assert.equal(pub.definition.links.length, 2)
})

backendTest(
    'Tier B Item 7B: publish atomically persists allowPublicCsvExport on draft and publication without clearing snapshot',
    async (store) => {
        const tableCard = { ...card, kind: 'table', columns: ['region', 'amount'] }
        const draft = validateDefinition({ ...definition, cards: [tableCard] })
        const saved = await store.save(null, 'team-a', 'owner', draft)
        const snap = {
            id: 'snap-csv-1',
            refreshedAt: new Date().toISOString(),
            cards: [{ cardId: tableCard.id, rows: [{ region: 'East', amount: 10 }], source: {} }]
        }
        await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), snap, null)

        const pub = await store.publish(saved.id, 'team-a', saved.revision, true, { allowPublicCsvExport: true })
        assert.equal(pub.definition.allowPublicCsvExport, true)
        assert.equal(pub.revision, saved.revision)
        const reloaded = await store.get(saved.id, 'team-a')
        assert.equal(reloaded.definition.allowPublicCsvExport, true)
        assert.equal(reloaded.snapshot.id, 'snap-csv-1')

        // Republishing as team-only clears allowPublicCsvExport atomically while preserving snapshot
        const pubTeam = await store.publish(saved.id, 'team-a', reloaded.revision, false, { allowPublicCsvExport: false })
        assert.equal(pubTeam.definition.allowPublicCsvExport, undefined)
        const reloaded2 = await store.get(saved.id, 'team-a')
        assert.equal(reloaded2.definition.allowPublicCsvExport, undefined)
        assert.equal(reloaded2.snapshot.id, 'snap-csv-1')
    }
)

test('displayPublication caps table rows at 10 by default but exports all 250 projected rows with fullTableRows: true', () => {
    const pub = {
        publishedAt: '2026-12-19T00:00:00Z',
        definition: {
            title: 'Accounts',
            allowPublicCsvExport: true,
            cards: [{ id: 'c1', kind: 'table', title: 'Accounts', columns: ['account_name', 'amount'] }]
        },
        snapshot: {
            id: 'snap-250',
            refreshedAt: '2026-12-19T00:00:00Z',
            cards: [
                {
                    cardId: 'c1',
                    rows: Array.from({ length: 250 }, (_, i) => ({
                        account_name: 'Account ' + (i + 1),
                        amount: 1000 + i,
                        secret_internal: 'HIDDEN-' + i
                    })),
                    source: {}
                }
            ]
        }
    }
    const capped = displayPublication(pub)
    assert.equal(capped.snapshot.cards[0].rows.length, 10)
    assert.equal('secret_internal' in capped.snapshot.cards[0].rows[0], false)

    const full = displayPublication(pub, { fullTableRows: true })
    assert.equal(full.snapshot.id, 'snap-250')
    assert.equal(full.snapshot.cards[0].rows.length, 250)
    assert.equal(full.snapshot.cards[0].rows[249].account_name, 'Account 250')
    assert.equal('secret_internal' in full.snapshot.cards[0].rows[249], false)
})

backendTest('Tier B Item 9: settle rejects an oversized UTF-8 snapshot with 422 and keeps the last-good snapshot', async (store) => {
    const saved = await store.save(null, 'team-a', 'owner', definition)
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), { id: 'good', cards: [result()] }, null)
    // Multi-byte characters push the UTF-8 size past the limit while the string length stays below it.
    const oversized = { id: 'oversized', cards: [], note: '\u20ac'.repeat(Math.ceil(DASHFLOW_LIMITS.maxSnapshotBytes / 3) + 1024) }
    assert.ok(oversized.note.length < DASHFLOW_LIMITS.maxSnapshotBytes)
    assert.ok(Buffer.byteLength(JSON.stringify(oversized), 'utf8') > DASHFLOW_LIMITS.maxSnapshotBytes)
    const claim = await store.claim(saved.id, 'team-a')
    await assert.rejects(
        async () => store.settle(saved.id, 'team-a', claim, oversized, null),
        (err) => err.status === 422 && /16 MB size limit/i.test(err.message)
    )
    const kept = await store.get(saved.id, 'team-a')
    assert.equal(kept.snapshot.id, 'good')
    // A failed refresh still records its error and keeps the last-good snapshot.
    await store.settle(saved.id, 'team-a', claim, null, 'Snapshot exceeds the 16 MB size limit.')
    const failed = await store.get(saved.id, 'team-a')
    assert.equal(failed.snapshot.id, 'good')
    assert.match(failed.error, /16 MB size limit/)
})

test('drilldown: validateDefinition keeps full valid drilldown and trims label', () => {
    const baseCard = {
        id: 'detail-table',
        title: 'All Accounts',
        kind: 'table',
        source: 'sample:0:accounts',
        hash: 'a'.repeat(64),
        scope: 'All active accounts',
        params: {},
        columns: ['account_name', 'tier', 'next_renewal'],
        x: 0,
        y: 0
    }
    const summaryCard = {
        id: 'summary-table',
        title: 'Renewal Horizon Breakdown',
        kind: 'table',
        source: 'sample:0:horizons',
        hash: 'b'.repeat(64),
        scope: 'Summary by renewal horizon',
        params: {},
        columns: ['renewal_horizon', 'account_count'],
        x: 400,
        y: 0,
        drilldown: {
            cardId: 'detail-table',
            matchField: 'renewal_horizon',
            detailField: 'next_renewal',
            columns: ['account_name', 'tier', 'next_renewal'],
            label: '  Matching accounts  ',
            dateBuckets: {
                asOf: '2026-12-10',
                buckets: [
                    { value: 'Past due', maxDays: -1 },
                    { value: '0-89 days', minDays: 0, maxDays: 89 },
                    { value: '365+ days', minDays: 365 },
                    { value: 'No renewal date', missing: true }
                ]
            },
            valueMap: { 'No date': 'No renewal date' },
            where: [{ field: 'tier', in: ['CRITICAL', 'HIGH', 1, true] }]
        }
    }
    const validated = validateDefinition({
        title: 'Drilldown demo',
        harness: 'sample',
        intervalSeconds: 0,
        cards: [summaryCard, baseCard]
    })
    assert.deepEqual(validated.cards[0].drilldown, {
        ...summaryCard.drilldown,
        label: 'Matching accounts'
    })
    assert.equal('drilldown' in validated.cards[1], false)
})

test('drilldown: validateDefinition rejects invalid drilldown configurations', () => {
    const detailTable = {
        id: 'detail-table',
        title: 'Detail table',
        kind: 'table',
        source: 'sample:0:accounts',
        hash: 'a'.repeat(64),
        scope: 'Detail',
        params: {},
        columns: ['account_name', 'tier'],
        x: 0,
        y: 0
    }
    const barCard = {
        id: 'bar-card',
        title: 'By tier',
        kind: 'bar',
        source: 'sample:0:tiers',
        hash: 'b'.repeat(64),
        scope: 'Tiers',
        params: {},
        labelField: 'tier',
        valueField: 'cnt',
        x: 300,
        y: 0
    }
    const metricCard = {
        id: 'metric-card',
        title: 'Total',
        kind: 'metric',
        source: 'sample:0:total',
        hash: 'c'.repeat(64),
        scope: 'Total',
        params: {},
        valueField: 'cnt',
        x: 600,
        y: 0
    }
    const makeDef = (cardOverride, extraCards = [detailTable]) => ({
        title: 'Invalid drilldown',
        harness: 'sample',
        intervalSeconds: 0,
        cards: [cardOverride, ...extraCards]
    })
    const expectFail = (def, pattern) => assert.throws(() => validateDefinition(def), pattern)

    // Unknown key inside drilldown
    expectFail(makeDef({ ...barCard, drilldown: { cardId: 'detail-table', extra: true } }), /Check the drill-down settings/)
    // Missing, unknown, or self cardId
    expectFail(makeDef({ ...barCard, drilldown: {} }), /Drill-down must point to another card/)
    expectFail(makeDef({ ...barCard, drilldown: { cardId: 'missing-id' } }), /Drill-down must point to another card/)
    expectFail(makeDef({ ...detailTable, drilldown: { cardId: 'detail-table' } }, []), /Drill-down must point to another card/)
    // Detail card not a table
    expectFail(
        makeDef({ ...barCard, drilldown: { cardId: 'metric-card' } }, [detailTable, metricCard]),
        /Drill-down detail must be a table card/
    )
    // Drilldown on unsupported card kind (metric)
    expectFail(
        makeDef({ ...metricCard, drilldown: { cardId: 'detail-table' } }),
        /Drill-down is supported on table, bar, donut, trend and stacked cards/
    )
    // Bad asOf date
    expectFail(
        makeDef({
            ...barCard,
            drilldown: { cardId: 'detail-table', dateBuckets: { asOf: '2026-02-30', buckets: [{ value: '0-89', minDays: 0 }] } }
        }),
        /Check the drill-down settings/
    )
    // Duplicate bucket values
    expectFail(
        makeDef({
            ...barCard,
            drilldown: {
                cardId: 'detail-table',
                dateBuckets: {
                    asOf: '2026-12-10',
                    buckets: [
                        { value: 'dup', minDays: 0, maxDays: 10 },
                        { value: 'dup', minDays: 11, maxDays: 20 }
                    ]
                }
            }
        }),
        /Check the drill-down settings/
    )
    // missing: true combined with minDays
    expectFail(
        makeDef({
            ...barCard,
            drilldown: {
                cardId: 'detail-table',
                dateBuckets: { asOf: '2026-12-10', buckets: [{ value: 'none', missing: true, minDays: 0 }] }
            }
        }),
        /Check the drill-down settings/
    )
    // Non-missing bucket with no bounds
    expectFail(
        makeDef({
            ...barCard,
            drilldown: {
                cardId: 'detail-table',
                dateBuckets: { asOf: '2026-12-10', buckets: [{ value: 'empty' }] }
            }
        }),
        /Check the drill-down settings/
    )
    // More than 12 columns
    expectFail(
        makeDef({
            ...barCard,
            drilldown: { cardId: 'detail-table', columns: Array.from({ length: 13 }, (_, i) => 'c' + i) }
        }),
        /Check the drill-down settings/
    )
    // valueMap with 51 entries
    const tooMany = Object.fromEntries(Array.from({ length: 51 }, (_, i) => ['k' + i, 'v' + i]))
    expectFail(makeDef({ ...barCard, drilldown: { cardId: 'detail-table', valueMap: tooMany } }), /Check the drill-down settings/)
    // valueMap with forbidden prototype key
    expectFail(
        makeDef({ ...barCard, drilldown: { cardId: 'detail-table', valueMap: JSON.parse('{"__proto__":"x"}') } }),
        /Check the drill-down settings/
    )
})

test('drilldown: definition without drilldown round-trips identically', () => {
    const out = validateDefinition(definition)
    assert.equal(
        out.cards.every((c) => !('drilldown' in c)),
        true
    )
})

backendTest('drilldown: sameDashboardData ignores drilldown and saving preserves stored snapshot', async (store) => {
    const baseDef = {
        title: 'Drilldown snapshot preservation',
        harness: 'sample',
        intervalSeconds: 0,
        cards: [
            {
                id: 'summary',
                title: 'By region',
                kind: 'bar',
                source: 'sample:0:regions',
                hash: 'a'.repeat(64),
                scope: 'Regions',
                params: {},
                labelField: 'region',
                valueField: 'amount',
                x: 0,
                y: 0
            },
            {
                id: 'detail',
                title: 'All accounts',
                kind: 'table',
                source: 'sample:0:accounts',
                hash: 'b'.repeat(64),
                scope: 'Accounts',
                params: {},
                columns: ['account_name', 'region'],
                x: 360,
                y: 0
            }
        ]
    }
    const withDrilldown = structuredClone(baseDef)
    withDrilldown.cards[0].drilldown = { cardId: 'detail', matchField: 'region', detailField: 'region' }
    assert.equal(sameDashboardData(validateDefinition(baseDef), validateDefinition(withDrilldown)), true)

    const saved = await store.save(null, 'team-a', 'owner', baseDef)
    const snap = { id: 'snap-keep', refreshedAt: '2026-12-21T00:00:00Z', cards: [result('summary'), result('detail')] }
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), snap, null)
    const updated = await store.save(saved.id, 'team-a', 'owner', withDrilldown, saved.revision)
    assert.equal(updated.snapshot?.id, 'snap-keep')
    assert.deepEqual(updated.definition.cards[0].drilldown, { cardId: 'detail', matchField: 'region', detailField: 'region' })
})

test('drilldown: readerPublication and displayPublication omit drilldown', () => {
    const defWithDrilldown = {
        title: 'Audience test',
        harness: 'sample',
        intervalSeconds: 0,
        audience: { field: 'region', readers: [{ userId: 'reader-1', values: ['EMEA'] }] },
        cards: [
            {
                id: 'summary',
                title: 'Summary',
                kind: 'bar',
                source: 'sample:0:regions',
                hash: 'a'.repeat(64),
                scope: 'Regions',
                params: {},
                labelField: 'region',
                valueField: 'amount',
                x: 0,
                y: 0,
                drilldown: { cardId: 'detail', matchField: 'region', detailField: 'region' }
            },
            {
                id: 'detail',
                title: 'Detail',
                kind: 'table',
                source: 'sample:0:accounts',
                hash: 'b'.repeat(64),
                scope: 'Accounts',
                params: {},
                columns: ['account_name', 'region'],
                x: 360,
                y: 0
            }
        ]
    }
    const pub = {
        id: 'pub-dd',
        publishedAt: '2026-12-21T00:00:00Z',
        definition: defWithDrilldown,
        snapshot: {
            id: 'snap-dd',
            refreshedAt: '2026-12-21T00:00:00Z',
            cards: [
                {
                    cardId: 'summary',
                    rows: [{ region: 'EMEA', amount: 100 }],
                    source: { harness: 'sample', pin: 'pq_regions', hash: 'a'.repeat(64), version: 1, params: {} },
                    fetchedAt: '2026-12-21T00:00:00Z'
                },
                {
                    cardId: 'detail',
                    rows: [{ account_name: 'Acme', region: 'EMEA' }],
                    source: { harness: 'sample', pin: 'pq_accounts', hash: 'b'.repeat(64), version: 1, params: {} },
                    fetchedAt: '2026-12-21T00:00:00Z'
                }
            ]
        }
    }
    const restricted = readerPublication(pub, 'reader-1')
    assert.ok(restricted)
    assert.equal('drilldown' in restricted.definition.cards[0], false)

    const namedOnlyPub = {
        ...pub,
        definition: { ...defWithDrilldown, audience: { readers: [{ userId: 'reader-1' }] } }
    }
    const namedRestricted = readerPublication(namedOnlyPub, 'reader-1')
    assert.ok(namedRestricted)
    assert.equal('drilldown' in namedRestricted.definition.cards[0], false)

    const display = displayPublication(pub)
    assert.equal('drilldown' in display.definition.cards[0], false)
})

test('card configuration shares role rules and boolean control precedence', async () => {
    const { CARD_FIELD_CONTRACT, columnRole, fieldCompatibility, paramControl } = await import('./dashflow-card-contract.mjs')
    assert.equal(Object.keys(CARD_FIELD_CONTRACT).length, 9)
    const columns = [
        { name: 'a', type: 'numeric' },
        { name: 'b', type: 'date' },
        { name: 'c', type: 'text' }
    ]
    for (const kind of Object.keys(CARD_FIELD_CONTRACT)) {
        const fit = fieldCompatibility(kind, columns)
        assert.equal(fit.compatible, true, kind)
        assert.deepEqual(fit.slots.valueField, ['a'])
        assert.equal(
            fieldCompatibility(
                kind,
                columns.map((c, i) => ({ ...c, name: 'x' + i }))
            ).explanation,
            fit.explanation
        )
    }
    assert.deepEqual(fieldCompatibility('trend', columns).preferred.labelField, ['b'])
    assert.deepEqual(fieldCompatibility('scatter', columns).slots.labelField, ['a'])
    assert.equal(fieldCompatibility('bar', [{ name: 'money', type: 'text' }]).compatible, false)
    assert.equal(fieldCompatibility('table', [{ name: 'money', type: 'text' }]).compatible, true)
    assert.equal(fieldCompatibility('stacked', [columns[0]]).compatible, false)
    assert.equal(columnRole('timestamptz'), 'time')
    assert.equal(columnRole('jsonb'), 'other')
    assert.equal(paramControl({ type: 'bool', allowedValues: [true, false] }), 'boolean')
    assert.equal(paramControl({ type: 'bool' }), 'boolean')
    assert.equal(paramControl({ type: 'int8', allowedValues: ['1'] }), 'choice')
    for (const [type, control] of [
        ['date', 'date'],
        ['timestamp', 'datetime'],
        ['timestamptz', 'datetime'],
        ['int8', 'integer'],
        ['numeric', 'decimal'],
        ['text', 'text']
    ])
        assert.equal(paramControl({ type }), control)
})

test('output columns preserve nested roots and share derived measures with binding validation', async () => {
    const { cardOutputColumns } = await import('./dashflows.mjs')
    const items = catalog(harness)
    const measured = { ...card, aggregateSql: 'SELECT region, SUM(amount) AS total FROM source GROUP BY region', valueField: 'total' }
    assert.deepEqual(cardOutputColumns(measured, items), [
        { name: 'region', type: 'text' },
        { name: 'total', type: 'numeric' }
    ])
    assert.deepEqual(validateBindings({ ...definition, cards: [measured] }, items), [])
    const nestedItems = [{ ...items[0], columns: [{ name: 'payload', type: 'jsonb' }] }]
    const nested = { ...card, rowsPath: 'payload.rows', valueField: 'total', labelField: 'stage', completePath: 'payload.complete' }
    assert.deepEqual(cardOutputColumns(nested, nestedItems), nestedItems[0].columns)
    assert.deepEqual(validateBindings({ ...definition, cards: [nested] }, nestedItems), [])
    const saved = JSON.stringify(validateDefinition({ ...definition, cards: [nested] }))
    assert.equal(JSON.stringify(validateDefinition(JSON.parse(saved))), saved)
})
backendTest('interactive publications preserve internal identity and mint a fresh id on every publish', async (store) => {
    const mod = await import('./dashflows.mjs')
    const filters = [{ id: 'month', label: 'Month', scope: 'dashboard', control: 'value', targets: [{ cardId: card.id, param: 'month' }] }]
    const draft = await store.save(null, 'team-a', 'owner', { ...definition, filters })
    const claim = await store.claim(draft.id, 'team-a')
    const snapshot = await materialize(draft.definition, harness, async () => result(), undefined, undefined, {
        sourceConnection: () => 'synthetic-connection'
    })
    const settled = await store.settle(draft.id, 'team-a', claim, snapshot, null)
    assert.deepEqual(settled.snapshot, snapshot)
    assert.deepEqual((await store.get(draft.id, 'team-a')).snapshot, snapshot)
    assert.deepEqual(await store.snapshotConnections(draft.id, 'team-a'), {
        snapshot: snapshot.id,
        cards: { [card.id]: { source: 'synthetic-connection', lookup: null } }
    })
    const frozen = await store.publish(draft.id, 'team-a', draft.revision)
    assert.equal(frozen.definition.filters, undefined)
    assert.equal(frozen.publicationId, undefined)
    assert.deepEqual((await store.published(draft.id, 'team-a')).snapshot, snapshot)
    assert.deepEqual(mod.publicationLayout((await store.get(draft.id, 'team-a')).definition).filters, filters)
    const filterDescriptors = mod.resolveFilterDescriptors(draft.definition, ['month'], catalog(harness))
    const options = { interactive: { filters: ['month'], freshnessSeconds: 300 }, filterDescriptors, expectedSnapshot: snapshot.id }
    const first = await store.publish(draft.id, 'team-a', draft.revision, false, options)
    const second = await store.publish(draft.id, 'team-a', draft.revision, false, options)
    assert.notEqual(first.publicationId, second.publicationId)
    assert.equal(first.snapshot.id, second.snapshot.id)
    assert.deepEqual(second.definition.filters, filters)
    assert.deepEqual((await store.interactiveView(draft.id, 'team-a')).publication.publicationId, second.publicationId)
    const external = mod.externalDashflowPayload([{ snapshot, publication: second }])
    assert.doesNotMatch(JSON.stringify(external), /effectiveConnectionFingerprint|synthetic-connection/)
    assert.equal(snapshot.cards[0].source.effectiveConnectionFingerprint, 'synthetic-connection')
    await assert.rejects(
        async () => store.publish(draft.id, 'team-a', draft.revision, false, { ...options, expectedSnapshot: 'obsolete' }),
        /Refresh the saved draft/
    )
    await assert.rejects(async () => store.publish(draft.id, 'team-a', draft.revision, true, options), /signed-in team publication/)
})

backendTest('view cache writes are transactional, bounded, publication-fenced and separate from refresh checkpoints', async (store) => {
    const mod = await import('./dashflows.mjs')
    const filters = [{ id: 'month', label: 'Month', scope: 'dashboard', control: 'value', targets: [{ cardId: card.id, param: 'month' }] }]
    const draft = await store.save(null, 'team-a', 'owner', { ...definition, filters })
    const claim = await store.claim(draft.id, 'team-a')
    const snapshot = await materialize(draft.definition, harness, async () => result())
    await store.settle(draft.id, 'team-a', claim, snapshot, null)
    const options = {
        interactive: { filters: ['month'], freshnessSeconds: 300 },
        filterDescriptors: mod.resolveFilterDescriptors(draft.definition, ['month'], catalog(harness)),
        expectedSnapshot: snapshot.id
    }
    const pub = await store.publish(draft.id, 'team-a', draft.revision, false, options)
    const cache = await store.viewCache(draft.id, 'team-a')
    const value = { raw: result(), executedAt: new Date().toISOString(), effectiveConnectionFingerprint: 'synthetic-connection' }
    assert.equal(await cache.put('one', value, pub.publicationId), 'stored')
    assert.deepEqual(await cache.get('one'), value)
    const refresh = await store.queryCache(draft.id, 'team-a')
    for (let i = 0; i < 70; i++) await refresh.put(`refresh-${i}`, { raw: result(), fetchedAt: new Date().toISOString() })
    assert.deepEqual(await cache.get('one'), value)
    const second = await store.publish(draft.id, 'team-a', draft.revision, false, options)
    assert.equal(await cache.get('one'), null)
    assert.equal(await cache.put('obsolete', value, pub.publicationId), 'stale')
    assert.equal(await cache.get('obsolete'), null)
    await cache.put('current', value, second.publicationId)
    await store.unpublish(draft.id, 'team-a')
    assert.equal(await cache.get('current'), null)
    assert.equal(await cache.put('closed', value, second.publicationId), 'stale')
    assert.ok(await refresh.get('refresh-69'))
    await assert.rejects(async () => store.interactiveView(draft.id, 'team-a'), /not published/)
    assert.equal(await cache.put('draft', value, { revision: draft.revision, snapshot: snapshot.id }), 'stored')
    assert.equal(await cache.put('draft-stale', value, { revision: draft.revision + 1, snapshot: snapshot.id }), 'stale')
})

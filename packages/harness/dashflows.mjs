import { assertStorageReady } from './side-store-maintenance.mjs'
// Dashflows store typed source rows, never generated prose. Like the harness queue,
// this BETA uses a local SQLite database shared by processes on the same data volume.
// With CUTTLELY_APP_DATABASE_STORES on a Postgres host, dashflows-postgres.mjs serves the
// same async store interface from the application database instead.
import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { dataRoot } from './paths.mjs'
import { reviewedAggregate } from './dashflow-source-contracts.mjs'
import { parsePinnedQueries, validPinnedQueryName } from './pinned-names.mjs'
import { collectParamProblems, compilePinned, pinnedStatementLimit, validateArgs } from './runtime/pinned-query.mjs'

export class DashFlowError extends Error {
    constructor(message, status = 400) {
        super(message)
        this.status = status
    }
}
const fail = (message, status) => {
    throw new DashFlowError(message, status)
}
const object = (v) => v && typeof v === 'object' && !Array.isArray(v)
const text = (v, max = 160) => typeof v === 'string' && v.trim() && v.length <= max
const safeField = (v) => text(v) && !['__proto__', 'constructor', 'prototype'].includes(v)
export function catalog(record) {
    const items = []
    for (const specialist of record.specialists || []) {
        const bindings = [...(specialist.modules || []), ...(specialist.mcpServers || [])]
        bindings.forEach((binding, bindingIndex) => {
            if (binding.nodeName !== 'postgreSQLMCP') return
            for (const pin of parsePinnedQueries(binding.inputs?.pinnedQueries)) {
                if (!validPinnedQueryName(pin.name) || !pin.testedStamp || pin.needsRetest || pin.params?.some((p) => p.secure)) continue
                try {
                    const compiled = compilePinned(pin)
                    items.push({
                        key: `${specialist.name}:${bindingIndex}:${pin.id}`,
                        specialist: specialist.name,
                        bindingIndex,
                        name: pin.name,
                        purpose: pin.purpose || pin.description || pin.name,
                        version: pin.version,
                        hash: compiled.statementHash,
                        params: (pin.params || []).map(({ name, type, required, default: defaultValue, allowedValues, min, max }) => ({
                            name,
                            type,
                            required,
                            ...(defaultValue !== undefined ? { default: defaultValue } : {}),
                            ...(allowedValues ? { allowedValues } : {}),
                            ...(min !== undefined ? { min } : {}),
                            ...(max !== undefined ? { max } : {})
                        })),
                        columns: pin.testedColumns || [],
                        testedAt: pin.testedAt || null
                    })
                } catch {
                    /* Invalid pins cannot become dashboard sources. */
                }
            }
        })
    }
    return items
}
// Column types Postgres reports for a number. int2/int4/int8/float4/float8 are the internal names;
// pg_typeof text uses smallint, integer, bigint, real and double precision for the same types.
const NUMERIC_COLUMN_TYPES = new Set([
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
])
function namedColumns(item) {
    return (Array.isArray(item?.columns) ? item.columns : []).filter((column) => column && typeof column.name === 'string' && column.name)
}
// Sources a new card can offer. catalog() already keeps a postgreSQLMCP pin with a valid name and
// tested stamp, not marked needsRetest, with no secure parameters, that compiles. This also skips a
// source whose tested columns were not recorded. The server still loads the harness only when the
// person can edit it in this workspace.
export function eligibleCardSources(record) {
    return catalog(record).filter((item) => namedColumns(item).length > 0)
}
export function sourceFor(record, key) {
    const item = catalog(record).find((p) => p.key === key)
    if (!item) fail('This tested source is no longer available. Select and test the source again.', 409)
    const specialist = record.specialists.find((s) => s.name === item.specialist)
    const binding = [...(specialist.modules || []), ...(specialist.mcpServers || [])][item.bindingIndex]
    const pin = parsePinnedQueries(binding.inputs.pinnedQueries).find(
        (p) => p.name === item.name && `${specialist.name}:${item.bindingIndex}:${p.id}` === key
    )
    return { item, pin }
}
const safePath = (value) =>
    typeof value === 'string' && value.length <= 300 && value.split('.').every((part) => /^[A-Za-z0-9_]+$/.test(part) && safeField(part))
export function sourcePath(row, fieldPath) {
    if (!safePath(fieldPath)) fail('Use a simple source field path.')
    let value = row
    for (const part of fieldPath.split('.')) {
        if (typeof value === 'string') {
            try {
                value = JSON.parse(value)
            } catch {
                return undefined
            }
        }
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
        value = value[part]
    }
    return value
}
export function validateDefinition(value) {
    if (!object(value) || !text(value.title) || !text(value.harness) || !Array.isArray(value.cards) || value.cards.length > 12)
        fail('Choose a title, harness and up to 12 cards.')
    if (![0, 604800].includes(value.intervalSeconds)) fail('Choose on-demand or weekly refresh.')
    const ids = new Set()
    const cards = value.cards.map((c) => {
        if (
            !object(c) ||
            !text(c.id, 80) ||
            ids.has(c.id) ||
            !text(c.title) ||
            !text(c.source, 300) ||
            !text(c.scope, 500) ||
            !['metric', 'bar', 'trend', 'donut', 'table'].includes(c.kind) ||
            !object(c.params) ||
            Object.keys(c.params).length > 32 ||
            !/^[a-f0-9]{64}$/.test(c.hash || '') ||
            !Number.isFinite(c.x) ||
            !Number.isFinite(c.y) ||
            c.x < 0 ||
            c.y < 0 ||
            c.x > 5000 ||
            c.y > 5000
        )
            fail('Each card needs a tested source, scope and valid canvas position.')
        if (c.kind !== 'table' && !safeField(c.valueField)) fail('Select a numeric value field.')
        if (['bar', 'trend', 'donut'].includes(c.kind) && !safeField(c.labelField)) fail('Select a label field.')
        if (
            (c.rowsPath && !safePath(c.rowsPath)) ||
            (c.completePath && !safePath(c.completePath)) ||
            (c.selectionCountPath && !safePath(c.selectionCountPath)) ||
            (c.selectionTotalPath && !safePath(c.selectionTotalPath))
        )
            fail('Invalid source field path.')
        for (const [k, v] of Object.entries(c.params)) {
            if (
                !safeField(k) ||
                !(
                    v === null ||
                    typeof v === 'boolean' ||
                    (typeof v === 'number' && Number.isFinite(v)) ||
                    (typeof v === 'string' && v.length <= 2000)
                )
            )
                fail('Parameters must be bounded scalar values.')
        }
        if (c.columns && (!Array.isArray(c.columns) || c.columns.length > 12 || c.columns.some((field) => !safeField(field))))
            fail('Invalid table columns.')
        if (c.sort && !['source', 'value-desc', 'value-asc'].includes(c.sort)) fail('Invalid display sort.')
        ids.add(c.id)
        return {
            id: c.id,
            title: c.title.trim(),
            source: c.source,
            hash: c.hash,
            scope: c.scope.trim(),
            params: c.params,
            ...(c.rowsPath ? { rowsPath: c.rowsPath } : {}),
            ...(c.completePath ? { completePath: c.completePath } : {}),
            ...(c.selectionCountPath ? { selectionCountPath: c.selectionCountPath, selectionTotalPath: c.selectionTotalPath } : {}),
            ...(c.columns ? { columns: c.columns } : {}),
            kind: c.kind,
            ...(c.sort ? { sort: c.sort } : {}),
            valueField: c.valueField || '',
            labelField: c.labelField || '',
            x: c.x,
            y: c.y
        }
    })
    return { title: value.title.trim(), harness: value.harness, intervalSeconds: value.intervalSeconds, cards }
}
const PARAM_TYPE_WORDS = {
    text: 'text',
    int8: 'a whole number',
    numeric: 'a number',
    date: 'a date (YYYY-MM-DD)',
    timestamp: 'a date and time',
    timestamptz: 'a date and time with a time zone',
    bool: 'yes or no'
}
function bindingProblem(card, field, code, message) {
    return { cardId: card.id, field, code, message }
}
function paramProblem(card, param, problem) {
    const lead = `Card "${card.title || card.id}"`
    const name = problem.name
    let message
    if (problem.code === 'unknown_param') message = `${lead} parameter "${name}" is not declared on this source.`
    else if (problem.code === 'missing_param') message = `${lead} is missing required parameter "${name}".`
    else if (problem.code === 'param_not_allowed') message = `${lead} parameter "${name}" is not one of the allowed values.`
    else if (problem.code === 'param_range') {
        if (param?.min !== undefined && param?.max !== undefined)
            message = `${lead} parameter "${name}" must be between ${param.min} and ${param.max}.`
        else if (param?.min !== undefined) message = `${lead} parameter "${name}" must be at least ${param.min}.`
        else message = `${lead} parameter "${name}" must be at most ${param.max}.`
    } else if (name === '(arguments)') message = `${lead} parameters must be an object.`
    else message = `${lead} parameter "${name}" must be ${PARAM_TYPE_WORDS[param?.type] || 'a valid value'}.`
    return bindingProblem(card, name === '(arguments)' ? 'params' : `params.${name}`, problem.code, message)
}
function fieldProblems(card, columns) {
    const problems = []
    const lead = `Card "${card.title || card.id}"`
    const byName = new Map(columns.map((column) => [column.name, column]))
    // A nested path is only checked at its first tested column. The fields inside the nested
    // rows are checked when the dashboard is refreshed, against the returned rows.
    if (card.rowsPath) {
        const first = String(card.rowsPath).split('.')[0]
        if (!byName.has(first)) {
            problems.push(
                bindingProblem(
                    card,
                    'rowsPath',
                    'rows_path',
                    `${lead} source path "${card.rowsPath}" does not start with a tested column. Nested fields are checked when the dashboard is refreshed.`
                )
            )
        }
        return problems
    }
    if (card.kind !== 'table' || card.valueField) {
        const column = byName.get(card.valueField)
        if (!column)
            problems.push(
                bindingProblem(
                    card,
                    'valueField',
                    'value_field_missing',
                    `${lead} value field "${card.valueField || ''}" is not a tested column.`
                )
            )
        else if (
            !NUMERIC_COLUMN_TYPES.has(
                String(column.type || '')
                    .trim()
                    .toLowerCase()
            )
        )
            problems.push(
                bindingProblem(
                    card,
                    'valueField',
                    'value_field_type',
                    `${lead} value field "${card.valueField}" must be a numeric column (numeric, int2, int4, int8, float4 or float8).`
                )
            )
    }
    if (['bar', 'trend', 'donut'].includes(card.kind) && !byName.has(card.labelField))
        problems.push(
            bindingProblem(
                card,
                'labelField',
                'label_field_missing',
                `${lead} label field "${card.labelField || ''}" is not a tested column.`
            )
        )
    if (Array.isArray(card.columns)) {
        for (const name of card.columns) {
            if (!byName.has(name))
                problems.push(bindingProblem(card, `columns.${name}`, 'column_missing', `${lead} column "${name}" is not a tested column.`))
        }
    }
    return problems
}
// Pure check of a validated definition against catalog() items. It does not compile or run a source.
// Opening, refreshing and published reads do not call this. A dashboard saved earlier fails here only
// on its next save.
export function validateBindings(definition, catalogItems) {
    const problems = []
    const items = Array.isArray(catalogItems) ? catalogItems : []
    const cards = definition && Array.isArray(definition.cards) ? definition.cards : []
    for (const card of cards) {
        if (!card || typeof card !== 'object') continue
        const item = items.find((entry) => entry && entry.key === card.source)
        if (!item) {
            problems.push(
                bindingProblem(
                    card,
                    'source',
                    'source_missing',
                    `Card "${card.title || card.id}" does not use a tested source from this harness.`
                )
            )
            continue
        }
        const params = Array.isArray(item.params) ? item.params : []
        for (const problem of collectParamProblems(params, card.params).problems)
            problems.push(
                paramProblem(
                    card,
                    params.find((entry) => entry && entry.name === problem.name),
                    problem
                )
            )
        const columns = namedColumns(item)
        if (!columns.length) {
            problems.push(
                bindingProblem(
                    card,
                    'source',
                    'source_needs_retest',
                    `Card "${card.title || card.id}" has no tested columns. Re-test this source.`
                )
            )
            continue
        }
        problems.push(...fieldProblems(card, columns))
    }
    return problems
}
export function validateSnapshot(raw, pin, card) {
    const result = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (
        !object(result) ||
        result.error ||
        !Array.isArray(result.rows) ||
        result.truncated !== false ||
        result.cursor ||
        result.columnsChanged
    )
        fail('The source did not return complete, unchanged typed rows. Last good data was kept.', 422)
    const compiled = compilePinned(pin, card.params)
    const receipt = result.pinned
    if (
        !receipt ||
        receipt.hash !== compiled.statementHash ||
        receipt.hash !== card.hash ||
        receipt.id !== pin.id ||
        receipt.name !== pin.name ||
        receipt.version !== pin.version
    )
        fail('Source identity changed. Re-select the tested query before refreshing.', 409)
    const limit = pinnedStatementLimit(compiled.runText)
    // A one-row aggregate envelope may declare its own completeness. This is an
    // explicit source contract, not a claim that every LIMIT 1 query is complete.
    const aggregate =
        limit === 1 &&
        result.rows.length === 1 &&
        ((card.completePath && sourcePath(result.rows[0], card.completePath) === true) ||
            reviewedAggregate(pin.name, compiled.statementHash, result.rows[0], card.rowsPath))
    const selectedRows = card.rowsPath && result.rows.length === 1 ? sourcePath(result.rows[0], card.rowsPath) : null
    const selectedCount = card.selectionCountPath ? sourcePath(result.rows[0], card.selectionCountPath) : null
    const selectionTotal = card.selectionTotalPath ? sourcePath(result.rows[0], card.selectionTotalPath) : null
    const selection =
        card.kind === 'table' &&
        limit === 1 &&
        result.rows.length === 1 &&
        Array.isArray(selectedRows) &&
        Number.isInteger(selectedCount) &&
        Number.isInteger(selectionTotal) &&
        selectedCount === selectedRows.length &&
        selectionTotal >= selectedCount &&
        selectedCount <= 1000
    if (card.selectionCountPath && !selection) fail('The selected-row envelope has inconsistent counts.', 422)
    if (card.completePath && !aggregate) fail('The source did not assert a complete aggregate envelope.', 422)
    if (
        ((result.possiblyTruncated || (limit !== null && result.rows.length >= limit)) && !aggregate && !selection) ||
        result.rows.length > 1000 ||
        Buffer.byteLength(JSON.stringify(result.rows)) > 512000
    )
        fail('The result may be capped. Narrow the scope or return an aggregate.', 422)
    if (result.rows.some((row) => !object(row))) fail('Source rows must be objects.', 422)
    let rows = result.rows
    if (card.rowsPath) {
        if (!aggregate && !selection) fail('Nested rows need an explicit source completeness or selected-row contract.', 422)
        rows = sourcePath(result.rows[0], card.rowsPath)
        if (typeof rows === 'string') {
            try {
                rows = JSON.parse(rows)
            } catch {
                fail('The source row array is invalid.', 422)
            }
        }
        if (!Array.isArray(rows) || rows.length > 1000 || rows.some((row) => !object(row)))
            fail('The selected source rows must be a bounded array.', 422)
    }
    if (card.kind === 'metric' && rows.length > 1) fail('A metric needs one source row. Choose a table or aggregate at the source.', 422)
    if (card.kind !== 'table') {
        for (const row of rows) {
            const value = row[card.valueField]
            // Decimal strings retain their exact source bytes; Number is used only for chart geometry.
            if (
                value !== null &&
                !(typeof value === 'number' && Number.isFinite(value)) &&
                !(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)))
            )
                fail('The selected value field is not numeric.', 422)
            if (card.kind === 'donut' && value !== null && Number(value) < 0) fail('Composition values cannot be negative.', 422)
            if (['bar', 'trend', 'donut'].includes(card.kind) && !Object.hasOwn(row, card.labelField))
                fail('The label field is missing.', 422)
        }
    }
    return {
        cardId: card.id,
        rows,
        ...(card.rowsPath ? { evidenceRows: result.rows } : {}),
        source: {
            harness: null,
            pin: receipt.name,
            id: receipt.id,
            version: receipt.version,
            hash: receipt.hash,
            params: Object.fromEntries(
                (pin.params || []).map((p) => [p.name, Object.hasOwn(card.params, p.name) ? card.params[p.name] : p.default ?? null])
            ),
            scope: card.scope,
            rowsPath: card.rowsPath || null,
            completenessPath: card.completePath || null,
            selection: selection ? { shown: selectedCount, total: selectionTotal } : null
        },
        fetchedAt: new Date().toISOString()
    }
}
export async function materialize(definition, record, execute, sourceTime = () => null, onProgress = () => {}) {
    const snapshots = []
    const executed = new Map()
    for (const card of definition.cards) {
        await onProgress({ phase: 'sources', completed: snapshots.length, total: definition.cards.length, active: [card.title] })
        const { item, pin } = sourceFor(record, card.source)
        if (item.hash !== card.hash) fail('The pinned source changed. Re-select it before refreshing.', 409)
        validateArgs(pin, card.params)
        const cacheKey = JSON.stringify([card.source, Object.entries(card.params).sort(([a], [b]) => a.localeCompare(b))])
        if (!executed.has(cacheKey)) executed.set(cacheKey, await execute(item, card.params))
        const raw = executed.get(cacheKey)
        const snapshot = validateSnapshot(raw, pin, card)
        snapshot.fetchedAt = sourceTime(item, card.params) || snapshot.fetchedAt
        snapshot.source.harness = definition.harness
        snapshots.push(snapshot)
    }
    await onProgress({ phase: 'sources', completed: snapshots.length, total: definition.cards.length, active: [] })
    if (!snapshots.length) fail('Add a card before refreshing.')
    return { id: randomUUID(), refreshedAt: new Date().toISOString(), cards: snapshots }
}

// UTC, half-open pipeline periods. Keep in sync with the Dashflows range picker.
export function pipelinePeriods(now = new Date()) {
    const today = new Date(now.toISOString().slice(0, 10) + 'T00:00:00Z')
    const iso = (date) => date.toISOString().slice(0, 10)
    const year = today.getUTCFullYear(),
        quarter = Math.floor(today.getUTCMonth() / 3) * 3
    return [30, 60, 90]
        .map((days) => ({ start_date: iso(today), end_date: iso(new Date(+today + days * 86400000)) }))
        .concat([
            { start_date: iso(new Date(Date.UTC(year, quarter, 1))), end_date: iso(new Date(Date.UTC(year, quarter + 3, 1))) },
            { start_date: iso(new Date(Date.UTC(year, quarter + 3, 1))), end_date: iso(new Date(Date.UTC(year, quarter + 6, 1))) }
        ])
}
export async function materializeCached(
    definition,
    record,
    execute,
    cache,
    preferCache = false,
    onProgress = () => {},
    resumeSince = null
) {
    const pending = new Map()
    const inflight = new Map()
    const keyFor = (item, args) =>
        createHash('sha256')
            .update(JSON.stringify([definition.harness, item, Object.entries(args).sort()]))
            .digest('hex')
    const run = async (item, args) => {
        const key = keyFor(item, args)
        if (!inflight.has(key)) {
            inflight.set(
                key,
                (async () => {
                    const candidate = preferCache || resumeSince ? await cache.get(key) : null
                    // A retry may reuse only validated results fetched during this refresh chain.
                    const cached =
                        candidate && (preferCache || Date.parse(candidate.fetchedAt) >= Date.parse(resumeSince)) ? candidate : null
                    pending.set(key, cached || { raw: await execute(item, args), fetchedAt: new Date().toISOString() })
                })()
            )
        }
        await inflight.get(key)
        return pending.get(key).raw
    }
    const time = (item, args) => pending.get(keyFor(item, args))?.fetchedAt
    const snapshot = await materialize(definition, record, run, time, onProgress)
    // The active result must validate before anything enters the durable cache.
    const persist = async (cards) => {
        for (const card of cards) {
            const { item } = sourceFor(record, card.source)
            const key = keyFor(item, card.params)
            await cache.put(key, pending.get(key))
        }
    }
    await persist(definition.cards)
    const pipeline = definition.cards.filter((card) => card.source.endsWith(':pq_pipeline_window'))
    const group = (card) =>
        JSON.stringify([
            card.source,
            Object.entries(card.params)
                .filter(([key]) => !['start_date', 'end_date'].includes(key))
                .sort()
        ])
    // Freeze every supported period/region in the snapshot. Only one copy of the
    // source envelope is stored per view; metric/chart evidence shares that copy.
    const cards = pipeline.filter((card) => group(card) === group(pipeline[0]))
    if (cards.length) {
        const keys = ['30', '60', '90', 'quarter', 'next-quarter']
        const periods = pipelinePeriods().map((dates, i) => ({ key: keys[i], ...dates }))
        const regions = ['ALL', 'AMER', 'EMEA', 'APJ']
        const jobs = regions.flatMap((region) => periods.map((period) => ({ region, period })))
        const views = {}
        const active = new Set()
        const failedViews = []
        const report = () =>
            onProgress({
                phase: 'views',
                completed: Object.keys(views).length,
                total: jobs.length,
                active: [...active],
                failedViews: [...failedViews]
            })
        await report()
        let index = 0
        const worker = async () => {
            while (index < jobs.length) {
                const { region, period } = jobs[index++]
                const { key, ...dates } = period
                const label = `${region} · ${
                    { 30: 'Next 30 days', 60: 'Next 60 days', 90: 'Next 90 days', quarter: 'This quarter', 'next-quarter': 'Next quarter' }[
                        key
                    ]
                }`
                active.add(label)
                await report()
                try {
                    const rangedCards = cards.map((card) => ({
                        ...card,
                        params: { ...card.params, ...dates, region },
                        scope: `${region} · ${dates.start_date} to ${dates.end_date} excluded · open/non-omitted close-date cohort; unweighted source values`
                    }))
                    const view = await materialize({ ...definition, cards: rangedCards }, record, run, time)
                    const evidenceRows = view.cards[0].evidenceRows || view.cards[0].rows
                    views[`${region}:${key}`] = {
                        evidenceRows,
                        cards: view.cards.map((item, i) => {
                            const { evidenceRows: _evidence, rows, ...rest } = item
                            return { ...rest, ...(rangedCards[i].rowsPath ? { rows } : { rowsFromEvidence: true }) }
                        })
                    }
                    await persist(rangedCards)
                } catch (error) {
                    failedViews.push(label)
                    throw error
                } finally {
                    active.delete(label)
                    await report()
                }
            }
        }
        // Prewarm serially to limit database connections and peak server load.
        // Await every worker even on failure: do not release the refresh lease
        // while other source queries from this generation are still running.
        const outcomes = await Promise.allSettled(Array.from({ length: 1 }, worker))
        if (outcomes.some((result) => result.status === 'rejected'))
            fail('The period/region snapshot is incomplete. Last good data was kept; retry Refresh.', 422)
        snapshot.pipelineViews = { periods, regions, views }
    }
    await onProgress({ phase: 'saving', completed: 1, total: 1, active: [] })
    return snapshot
}

export const defaultDashFile = () => path.join(dataRoot(), 'dashflows.sqlite')
export const SQLITE_DASH_SCHEMA = `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS dash_flow (
            id TEXT PRIMARY KEY, workspace TEXT NOT NULL, owner TEXT NOT NULL, revision INTEGER NOT NULL,
            definition TEXT NOT NULL, snapshot TEXT, published TEXT, error TEXT,
            next_refresh INTEGER NOT NULL DEFAULT 0, lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS dash_flow_workspace ON dash_flow(workspace);
        CREATE INDEX IF NOT EXISTS dash_flow_due ON dash_flow(next_refresh);
        CREATE INDEX IF NOT EXISTS dash_flow_public_token ON dash_flow(json_extract(published, '$.publicToken'));
        CREATE TABLE IF NOT EXISTS dash_flow_query_cache (
            dashboard TEXT NOT NULL, workspace TEXT NOT NULL, cache_key TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL,
            PRIMARY KEY(dashboard, workspace, cache_key)
        );
        CREATE TABLE IF NOT EXISTS dash_flow_public_report (slot TEXT PRIMARY KEY, token TEXT NOT NULL, run_id TEXT, started INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS dash_flow_refresh_status (
            dashboard TEXT NOT NULL, workspace TEXT NOT NULL, token TEXT NOT NULL, progress TEXT NOT NULL,
            PRIMARY KEY(dashboard, workspace)
        );`
// The SQLite backend. Its SQL and transactions are unchanged; asyncStore() gives it the async interface.
function sqliteDashStore(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec(SQLITE_DASH_SCHEMA)
    const rowFor = (id, workspace) => {
        if (!workspace) fail('Workspace required.', 403)
        const row = db.prepare('SELECT * FROM dash_flow WHERE id=? AND workspace=?').get(id, workspace)
        if (!row) fail('Dashboard not found.', 404)
        return row
    }
    const assertActive = (id, workspace, claim) => {
        const row = db.prepare('SELECT lease,revision,lease_until FROM dash_flow WHERE id=? AND workspace=?').get(id, workspace)
        if (!row || row.lease !== claim.token || row.revision !== claim.revision || row.lease_until <= Date.now())
            fail('This refresh was cancelled, replaced or interrupted.', 409)
    }
    // Acquire the shared-volume writer lock before reading state used by a write.
    // These transactions contain only local SQLite work, never source queries.
    const writeTransaction = (work) => {
        db.exec('BEGIN IMMEDIATE')
        try {
            const result = work()
            db.exec('COMMIT')
            return result
        } catch (error) {
            db.exec('ROLLBACK')
            throw error
        }
    }
    const progressFor = (row) => {
        const stored = db
            .prepare('SELECT token,progress FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=?')
            .get(row.id, row.workspace)
        if (!stored) return null
        const progress = { ...JSON.parse(stored.progress), runId: stored.token }
        return progress.status === 'running' && row.lease_until <= Date.now() ? { ...progress, status: 'interrupted' } : progress
    }
    const cancelRefresh = (id, workspace, runId, status) => {
        const row = rowFor(id, workspace)
        if (!runId || row.lease !== runId) fail('The refresh changed or already finished. Reload its status before cancelling.', 409)
        db.prepare('UPDATE dash_flow SET lease=NULL,lease_until=0,next_refresh=?,error=NULL WHERE id=? AND workspace=? AND lease=?').run(
            JSON.parse(row.definition).intervalSeconds === 604800 ? Date.now() + 604800000 : 0,
            id,
            workspace,
            runId
        )
        const stored = db
            .prepare('SELECT progress FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=? AND token=?')
            .get(id, workspace, runId)
        const now = new Date().toISOString()
        const progress = { ...(stored ? JSON.parse(stored.progress) : {}), status, active: [], finishedAt: now, updatedAt: now }
        db.prepare('INSERT OR REPLACE INTO dash_flow_refresh_status VALUES(?,?,?,?)').run(id, workspace, runId, JSON.stringify(progress))
        return { id, refreshing: false, refreshProgress: { ...progress, runId }, error: null }
    }
    const decode = (row) => ({
        id: row.id,
        revision: row.revision,
        definition: JSON.parse(row.definition),
        snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
        published: Boolean(row.published),
        publicToken: row.published ? JSON.parse(row.published).publicToken || null : null,
        error: row.error,
        nextRefresh: row.next_refresh || null,
        refreshing: row.lease_until > Date.now(),
        refreshProgress: progressFor(row)
    })
    return {
        close: () => db.close(),
        queryCache(id, workspace, claim) {
            rowFor(id, workspace)
            return {
                get(key) {
                    if (claim) assertActive(id, workspace, claim)
                    const row = db
                        .prepare('SELECT value FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key=? AND expires>?')
                        .get(id, workspace, key, Date.now())
                    return row ? JSON.parse(row.value) : null
                },
                put(key, value) {
                    return writeTransaction(() => {
                        if (claim) assertActive(id, workspace, claim)
                        const json = JSON.stringify(value)
                        if (Buffer.byteLength(json) > 2 * 1024 * 1024) return
                        db.prepare('INSERT OR REPLACE INTO dash_flow_query_cache VALUES(?,?,?,?,?)').run(
                            id,
                            workspace,
                            key,
                            json,
                            Date.parse(value.fetchedAt) + 6 * 3600000
                        )
                        db.prepare('DELETE FROM dash_flow_query_cache WHERE expires<=?').run(Date.now())
                        db.prepare(
                            'DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key NOT IN (SELECT cache_key FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? ORDER BY expires DESC LIMIT 32)'
                        ).run(id, workspace, id, workspace)
                    })
                }
            }
        },
        list(workspace) {
            if (!workspace) fail('Workspace required.', 403)
            return db
                .prepare(
                    'SELECT id, revision, definition, published IS NOT NULL AS shared FROM dash_flow WHERE workspace=? ORDER BY rowid DESC LIMIT 100'
                )
                .all(workspace)
                .map((row) => {
                    const definition = JSON.parse(row.definition)
                    return {
                        id: row.id,
                        revision: row.revision,
                        definition: { title: definition.title, harness: definition.harness },
                        published: Boolean(row.shared)
                    }
                })
        },
        get: (id, workspace) => decode(rowFor(id, workspace)),
        status(id, workspace) {
            if (!workspace) fail('Workspace required.', 403)
            const row = db.prepare('SELECT id,workspace,lease_until,error FROM dash_flow WHERE id=? AND workspace=?').get(id, workspace)
            if (!row) fail('Dashboard not found.', 404)
            return { id, refreshing: row.lease_until > Date.now(), refreshProgress: progressFor(row), error: row.error }
        },
        published(id, workspace) {
            const row = rowFor(id, workspace)
            if (!row.published) fail('This dashboard is not published.', 404)
            return { id, ...JSON.parse(row.published) }
        },
        publicView(token) {
            if (!/^[a-f0-9-]{36}$/.test(token || '')) fail('Public dashboard not found.', 404)
            const row = db.prepare("SELECT * FROM dash_flow WHERE json_extract(published, '$.publicToken')=?").get(token)
            if (!row) fail('Public dashboard not found.', 404)
            return { workspace: row.workspace, owner: row.owner, publication: { id: row.id, ...JSON.parse(row.published) } }
        },
        reservePublicReport(token) {
            return writeTransaction(() => {
                const count = db
                    .prepare('SELECT COUNT(*) AS n FROM dash_flow_public_report WHERE token=? AND started>?')
                    .get(token, Date.now() - 3600000)
                if (count.n >= 10) fail('This dashboard has reached its hourly report limit. Try later.', 429)
                const slot = randomUUID()
                db.prepare('INSERT INTO dash_flow_public_report VALUES(?,?,NULL,?)').run(slot, token, Date.now())
                return slot
            })
        },
        attachPublicReport(slot, runId) {
            db.prepare('UPDATE dash_flow_public_report SET run_id=? WHERE slot=?').run(runId, slot)
        },
        hasPublicReport(token, runId) {
            return !!db.prepare('SELECT slot FROM dash_flow_public_report WHERE token=? AND run_id=?').get(token, runId)
        },
        save(id, workspace, owner, input, revision) {
            if (!workspace || !owner) fail('Sign in to save a dashboard.', 403)
            const definition = validateDefinition(input)
            return writeTransaction(() => {
                if (!id) {
                    id = randomUUID()
                    db.prepare('INSERT INTO dash_flow(id,workspace,owner,revision,definition) VALUES(?,?,?,1,?)').run(
                        id,
                        workspace,
                        owner,
                        JSON.stringify(definition)
                    )
                } else {
                    rowFor(id, workspace)
                    const changed = db
                        .prepare(
                            'UPDATE dash_flow SET definition=?,owner=?,revision=revision+1,snapshot=NULL,error=NULL,next_refresh=0 WHERE id=? AND workspace=? AND revision=? AND lease_until<=?'
                        )
                        .run(JSON.stringify(definition), owner, id, workspace, revision, Date.now())
                    if (!changed.changes) fail('The dashboard changed or is refreshing. Reload before saving.', 409)
                    db.prepare(
                        `DELETE FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=?
                    AND EXISTS (SELECT 1 FROM dash_flow WHERE id=? AND workspace=? AND revision=? AND lease IS NULL)`
                    ).run(id, workspace, id, workspace, Number(revision) + 1)
                }
                return decode(rowFor(id, workspace))
            })
        },
        publish(id, workspace, revision, makePublic = false) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                if (!row.snapshot || row.revision !== revision) fail('Refresh the saved draft before publishing.', 409)
                const definition = JSON.parse(row.definition)
                const snapshot = JSON.parse(row.snapshot)
                if (
                    definition.cards.some((card) => card.source.endsWith(':pq_pipeline_window')) &&
                    (!snapshot.pipelineViews || Object.keys(snapshot.pipelineViews.views || {}).length !== 20)
                )
                    fail('Refresh once to prepare every period and region before publishing.', 409)
                const publication = {
                    definition,
                    snapshot,
                    publicToken: makePublic === true ? (row.published && JSON.parse(row.published).publicToken) || randomUUID() : null,
                    publishedAt: new Date().toISOString()
                }
                db.prepare('UPDATE dash_flow SET published=? WHERE id=? AND workspace=?').run(JSON.stringify(publication), id, workspace)
                return publication
            })
        },
        unpublish(id, workspace) {
            rowFor(id, workspace)
            db.prepare('UPDATE dash_flow SET published=NULL WHERE id=? AND workspace=?').run(id, workspace)
        },
        assertActive,
        heartbeat(id, workspace, claim) {
            return !!db
                .prepare('UPDATE dash_flow SET lease_until=? WHERE id=? AND workspace=? AND lease=? AND revision=? AND lease_until>?')
                .run(Date.now() + 90000, id, workspace, claim.token, claim.revision, Date.now()).changes
        },
        cancel(id, workspace, runId, status = 'cancelled') {
            return writeTransaction(() => cancelRefresh(id, workspace, runId, status))
        },
        cancelRefreshesForUpgrade() {
            writeTransaction(() => {
                const claims = db.prepare('SELECT id,workspace,lease FROM dash_flow WHERE lease IS NOT NULL').all()
                for (const row of claims) cancelRefresh(row.id, row.workspace, row.lease, 'cancelled')
            })
        },
        progress(id, workspace, claim, detail) {
            const progress = {
                ...detail,
                ...(claim.resumeSince ? { resumeSince: claim.resumeSince } : {}),
                status: 'running',
                startedAt: claim.startedAt,
                updatedAt: new Date().toISOString()
            }
            db.prepare(
                `UPDATE dash_flow_refresh_status SET progress=? WHERE dashboard=? AND workspace=? AND token=?
                AND EXISTS (SELECT 1 FROM dash_flow WHERE id=? AND workspace=? AND lease=? AND revision=?)`
            ).run(JSON.stringify(progress), id, workspace, claim.token, id, workspace, claim.token, claim.revision)
        },
        claim(id, workspace) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                const previous = db
                    .prepare('SELECT progress FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=?')
                    .get(id, workspace)
                const prior = previous ? JSON.parse(previous.progress) : null
                // A dead worker can be replaced; retain its validated checkpoints across repeated restarts.
                const resumeSince = prior && ['running', 'interrupted'].includes(prior.status) ? prior.resumeSince || prior.startedAt : null
                const token = randomUUID()
                // A live worker renews every 15 seconds. A killed process becomes recoverable within 90 seconds.
                const changed = db
                    .prepare('UPDATE dash_flow SET lease=?,lease_until=? WHERE id=? AND workspace=? AND lease_until<=?')
                    .run(token, Date.now() + 90000, id, workspace, Date.now())
                if (!changed.changes) fail('A refresh is already running.', 409)
                const startedAt = new Date().toISOString()
                db.prepare('INSERT OR REPLACE INTO dash_flow_refresh_status VALUES(?,?,?,?)').run(
                    id,
                    workspace,
                    token,
                    JSON.stringify({
                        status: 'running',
                        ...(resumeSince ? { resumeSince } : {}),
                        phase: 'starting',
                        completed: 0,
                        total: 0,
                        active: [],
                        startedAt,
                        updatedAt: startedAt
                    })
                )
                return { token, revision: row.revision, definition: JSON.parse(row.definition), owner: row.owner, startedAt, resumeSince }
            })
        },
        settle(id, workspace, claim, snapshot, error) {
            return writeTransaction(() => {
                const next = claim.definition.intervalSeconds === 604800 ? Date.now() + 604800 * 1000 : 0
                // Refresh updates the draft. Published snapshots change only on explicit Publish.
                const changed = db
                    .prepare(
                        'UPDATE dash_flow SET snapshot=COALESCE(?,snapshot),error=?,next_refresh=?,lease=NULL,lease_until=0 WHERE id=? AND workspace=? AND lease=? AND revision=?'
                    )
                    .run(snapshot ? JSON.stringify(snapshot) : null, error || null, next, id, workspace, claim.token, claim.revision)
                if (changed.changes) {
                    const prior = db
                        .prepare('SELECT progress FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=? AND token=?')
                        .get(id, workspace, claim.token)
                    if (prior) {
                        const finishedAt = new Date().toISOString()
                        const previous = JSON.parse(prior.progress)
                        const progress = {
                            ...previous,
                            failedItems: error ? (previous.failedViews?.length ? previous.failedViews : previous.active || []) : [],
                            status: error ? 'failed' : 'completed',
                            active: [],
                            finishedAt,
                            updatedAt: finishedAt
                        }
                        db.prepare('UPDATE dash_flow_refresh_status SET progress=? WHERE dashboard=? AND workspace=? AND token=?').run(
                            JSON.stringify(progress),
                            id,
                            workspace,
                            claim.token
                        )
                    }
                }
                return decode(rowFor(id, workspace))
            })
        },
        due(now = Date.now()) {
            return db
                .prepare(
                    "SELECT id,workspace,owner FROM dash_flow WHERE next_refresh>0 AND next_refresh<=? AND lease_until<=? AND json_extract(definition,'$.intervalSeconds')=604800 LIMIT 10"
                )
                .all(now, now)
        }
    }
}
// Every store method returns a promise, whichever backend serves it.
function asyncStore(sync) {
    const wrapped = { backend: 'sqlite', close: () => sync.close() }
    for (const [name, method] of Object.entries(sync)) if (name !== 'close') wrapped[name] = async (...args) => method(...args)
    wrapped.queryCache = async (...args) => {
        const cache = sync.queryCache(...args)
        return { get: async (key) => cache.get(key), put: async (key, value) => cache.put(key, value) }
    }
    return wrapped
}
// Never create an empty dashflows.sqlite beside a moved-aside one: that would hide every dashboard (#516).
export const DASH_STORE_MID_MOVE = 'Dash Flows storage is mid-move; check the start log.'
export function openSqliteDashStore(file = defaultDashFile()) {
    if (!fs.existsSync(file) && fs.existsSync(`${file}.migrated`)) throw new DashFlowError(DASH_STORE_MID_MOVE, 503)
    return asyncStore(sqliteDashStore(file))
}
// Picks the backend once: the application database's Postgres when a source is given, otherwise dashflows.sqlite.
export async function openDashStore(file = defaultDashFile(), { source } = {}) {
    if (source?.dialect === 'postgres') return (await import('./dashflows-postgres.mjs')).openPostgresDashStore(source)
    return openSqliteDashStore(file)
}
export function appDatabaseStoresOn(env = process.env) {
    return env.CUTTLELY_APP_DATABASE_STORES === '1' || env.CUTTLELY_APP_DATABASE_STORES === 'true'
}
let store
let storeFile
// Boot selects the backend before the server listens; without a selection Dash Flows opens dashflows.sqlite on first use.
export function setDashStore(next, file) {
    if (store && store !== next) store.close()
    store = next || undefined
    storeFile = file
}
export function dashStore() {
    assertStorageReady()
    return store || (store = openSqliteDashStore(storeFile))
}

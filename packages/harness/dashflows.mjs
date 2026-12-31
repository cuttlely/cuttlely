import { NUMERIC_COLUMN_TYPES, CARD_FIELD_CONTRACT } from './dashflow-card-contract.mjs'
export { NUMERIC_COLUMN_TYPES } from './dashflow-card-contract.mjs'
import { setImmediate as yieldToServer } from 'node:timers/promises'
import { displayPublication } from './dashflow-audience.mjs'
import { lookupRows, lookupColumns } from './dashflow-lookup.mjs'
import { validAudience, scopeReady } from './dashflow-audience.mjs'
export { validAudience, displayPublication, readerPublication } from './dashflow-audience.mjs'
export { layoutTemplate, bindLayoutTemplate } from './dashflow-template.mjs'
import { resolvePublicationPassword, sanitizePublication } from './dashflow-password.mjs'
export { hashDashflowPassword, verifyDashflowPassword, sanitizePublication } from './dashflow-password.mjs'
import { sourceObservation } from './dashflow-observation.mjs'
import { sameDashboardData, currentDefinition, revisionHistory, saveRevision, needsOpenRefresh } from './dashflow-revisions.mjs'
export { sameDashboardBindings } from './dashflow-revisions.mjs'
import { validateFilterShape, validateFilters } from './dashflow-filters.mjs'
export * from './dashflow-filters.mjs'
export { baseCardScope, effectiveCardScope, readerSafeSnapshotCard, readerCardRows } from './dashflow-audience.mjs'
import { checkedPeriods, comparisonColumns, comparePeriods, periodLabel } from './dashflow-periods.mjs'
import { describeAggregate, aggregateRows } from './dashflow-aggregate.mjs'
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
import { reviewedAggregate, reportingColumns, reportingRows, reviewedTable } from './dashflow-source-contracts.mjs'
import { parsePinnedQueries, validPinnedQueryName } from './pinned-names.mjs'
import { collectParamProblems, compilePinned, pinnedStatementLimit, validateArgs, paramComparisons } from './runtime/pinned-query.mjs'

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
const drilldownKeys = new Set(['cardId', 'matchField', 'detailField', 'columns', 'label', 'dateBuckets', 'valueMap', 'where'])
const drilldownKinds = new Set(['table', 'bar', 'donut', 'trend', 'stacked'])
const dateBucketKeys = new Set(['asOf', 'buckets'])
const bucketKeys = new Set(['value', 'minDays', 'maxDays', 'missing'])
const whereKeys = new Set(['field', 'in'])
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype'])
function validCalendarDate(value) {
    return (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value
    )
}
function validateDrilldown(card, cardById) {
    const d = card.drilldown
    if (d === undefined) return undefined
    if (!object(d) || Object.keys(d).some((key) => !drilldownKeys.has(key))) fail('Check the drill-down settings.')
    if (!drilldownKinds.has(card.kind)) fail('Drill-down is supported on table, bar, donut, trend and stacked cards.')
    if (!text(d.cardId, 80) || d.cardId === card.id || !cardById.has(d.cardId))
        fail('Drill-down must point to another card on this dashboard.')
    if (cardById.get(d.cardId) !== 'table') fail('Drill-down detail must be a table card.')
    const out = { cardId: d.cardId }
    if (d.matchField !== undefined) {
        if (!safeField(d.matchField)) fail('Check the drill-down settings.')
        out.matchField = d.matchField
    }
    if (d.detailField !== undefined) {
        if (!safeField(d.detailField)) fail('Check the drill-down settings.')
        out.detailField = d.detailField
    }
    if (d.columns !== undefined) {
        if (!Array.isArray(d.columns) || d.columns.length < 1 || d.columns.length > 12 || d.columns.some((col) => !safeField(col)))
            fail('Check the drill-down settings.')
        out.columns = [...d.columns]
    }
    if (d.label !== undefined) {
        if (!text(d.label, 60)) fail('Check the drill-down settings.')
        out.label = d.label.trim()
    }
    if (d.dateBuckets !== undefined) {
        const db = d.dateBuckets
        if (
            !object(db) ||
            Object.keys(db).some((key) => !dateBucketKeys.has(key)) ||
            !validCalendarDate(db.asOf) ||
            !Array.isArray(db.buckets) ||
            db.buckets.length < 1 ||
            db.buckets.length > 20
        )
            fail('Check the drill-down settings.')
        const seenValues = new Set()
        let missingCount = 0
        const buckets = db.buckets.map((b) => {
            if (!object(b) || Object.keys(b).some((key) => !bucketKeys.has(key)) || !text(b.value, 80) || seenValues.has(b.value))
                fail('Check the drill-down settings.')
            seenValues.add(b.value)
            if (b.missing !== undefined && typeof b.missing !== 'boolean') fail('Check the drill-down settings.')
            const hasMin = b.minDays !== undefined
            const hasMax = b.maxDays !== undefined
            if (hasMin && (!Number.isInteger(b.minDays) || b.minDays < -36500 || b.minDays > 36500)) fail('Check the drill-down settings.')
            if (hasMax && (!Number.isInteger(b.maxDays) || b.maxDays < -36500 || b.maxDays > 36500)) fail('Check the drill-down settings.')
            if (hasMin && hasMax && b.minDays > b.maxDays) fail('Check the drill-down settings.')
            if (b.missing === true) {
                if (hasMin || hasMax) fail('Check the drill-down settings.')
                missingCount += 1
                if (missingCount > 1) fail('Check the drill-down settings.')
            } else if (!hasMin && !hasMax) {
                fail('Check the drill-down settings.')
            }
            return {
                value: b.value,
                ...(hasMin ? { minDays: b.minDays } : {}),
                ...(hasMax ? { maxDays: b.maxDays } : {}),
                ...(b.missing !== undefined ? { missing: b.missing } : {})
            }
        })
        out.dateBuckets = { asOf: db.asOf, buckets }
    }
    if (d.valueMap !== undefined) {
        if (!object(d.valueMap)) fail('Check the drill-down settings.')
        const keys = Object.keys(d.valueMap)
        if (keys.length > 50) fail('Check the drill-down settings.')
        const mapped = {}
        for (const k of keys) {
            const v = d.valueMap[k]
            if (forbiddenKeys.has(k) || !text(k, 200) || !text(v, 200)) fail('Check the drill-down settings.')
            mapped[k] = v
        }
        out.valueMap = mapped
    }
    if (d.where !== undefined) {
        if (!Array.isArray(d.where) || d.where.length < 1 || d.where.length > 4) fail('Check the drill-down settings.')
        out.where = d.where.map((cond) => {
            if (
                !object(cond) ||
                Object.keys(cond).some((key) => !whereKeys.has(key)) ||
                !safeField(cond.field) ||
                !Array.isArray(cond.in) ||
                cond.in.length < 1 ||
                cond.in.length > 20 ||
                cond.in.some((v) => !(text(v, 200) || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean'))
            )
                fail('Check the drill-down settings.')
            return { field: cond.field, in: [...cond.in] }
        })
    }
    return out
}
// Presentation only. Never accept executable formatting expressions, arbitrary templates or provider options.
const formatKeys = new Set(['type', 'currency', 'scale', 'decimals', 'accounting', 'dateStyle'])
function displaySettings(card) {
    const { formats, unitHint } = card
    const settings = {}
    if (unitHint !== undefined) {
        if (!['currency', 'percent', 'number', 'integer'].includes(unitHint)) fail('Choose a supported measure unit.')
        settings.unitHint = unitHint
    }
    if (formats === undefined) return settings
    if (!object(formats) || Object.keys(formats).length > 12) fail('Format up to 12 visible fields per card.')
    const visible = card.kind === 'table' ? card.columns : [card.valueField, card.labelField, card.seriesField]
    const entries = []
    for (const [field, format] of Object.entries(formats)) {
        if (
            !safeField(field) ||
            !object(format) ||
            Object.keys(format).some((key) => !formatKeys.has(key)) ||
            !['currency', 'percent', 'number', 'integer', 'date'].includes(format.type) ||
            (format.decimals !== undefined && (!Number.isInteger(format.decimals) || format.decimals < 0 || format.decimals > 6)) ||
            (format.currency !== undefined &&
                (format.type !== 'currency' || typeof format.currency !== 'string' || !/^[A-Z]{3}$/.test(format.currency))) ||
            (format.scale !== undefined && !['auto', 'full', 'thousands', 'millions', 'billions'].includes(format.scale)) ||
            (format.accounting !== undefined && typeof format.accounting !== 'boolean') ||
            (format.dateStyle !== undefined && !['regional', 'short', 'long', 'iso'].includes(format.dateStyle))
        )
            fail('Choose a supported display format and 0 to 6 decimal places.')
        // Drop stale overrides when a binding is edited.
        if (!visible || visible.includes(field)) entries.push([field, format])
    }
    if (entries.length) settings.formats = Object.fromEntries(entries)
    return settings
}
// Resolve against this request's record. A card or lookup must not recompile
// every SQL statement in every specialist or reuse a previous request's grant.
function* sourceCandidates(record, keys) {
    for (const specialist of record.specialists || []) {
        const bindings = [...(specialist.modules || []), ...(specialist.mcpServers || [])]
        for (const [bindingIndex, binding] of bindings.entries()) {
            if (binding.nodeName !== 'postgreSQLMCP') continue
            const prefix = `${specialist.name}:${bindingIndex}:`
            if (keys && !keys.some((key) => typeof key === 'string' && key.startsWith(prefix))) continue
            for (const pin of parsePinnedQueries(binding.inputs?.pinnedQueries)) {
                const key = prefix + pin.id
                if (keys && !keys.includes(key)) continue
                if (!validPinnedQueryName(pin.name) || !pin.testedStamp || pin.needsRetest || pin.params?.some((p) => p.secure)) continue
                yield { key, specialist, bindingIndex, pin }
            }
        }
    }
}
function describeSource({ key, specialist, bindingIndex, pin }) {
    try {
        const compiled = compilePinned(pin)
        const comparisons = paramComparisons(pin)
        return {
            key,
            specialist: specialist.name,
            bindingIndex,
            name: pin.name,
            ...(specialist.dashboardDataset === true
                ? { displayName: pin.purpose + ' · v' + pin.version, datasetMetadata: pin.datasetMetadata }
                : {}),
            purpose: pin.purpose || pin.description || pin.name,
            version: pin.version,
            hash: compiled.statementHash,
            params: (pin.params || []).map(({ name, type, required, default: defaultValue, allowedValues, min, max }) => ({
                name,
                type,
                required,
                ...(comparisons.has(name) ? { comparison: comparisons.get(name) } : {}),
                ...(defaultValue !== undefined ? { default: defaultValue } : {}),
                ...(allowedValues ? { allowedValues } : {}),
                ...(min !== undefined ? { min } : {}),
                ...(max !== undefined ? { max } : {})
            })),
            columns: reportingColumns(pin.name, compiled.statementHash, pin.testedColumns || []),
            testedAt: pin.testedAt || null
        }
    } catch {
        // Invalid pins cannot become dashboard sources.
        return null
    }
}
export function catalog(record) {
    return Array.from(sourceCandidates(record), describeSource).filter(Boolean)
}

// Full source discovery can involve megabytes of SQL. Let health checks,
// cancellation and other requests run between batches, even for invalid pins.
export async function catalogAsync(record, { keys, requireColumns = false } = {}) {
    const items = []
    let lastYield = performance.now()
    let batchSize = 0
    for (const candidate of sourceCandidates(record, keys)) {
        const item = describeSource(candidate)
        if (item && (!requireColumns || namedColumns(item).length)) items.push(item)
        if (++batchSize >= 32 || performance.now() - lastYield >= 12) {
            batchSize = 0
            await yieldToServer()
            lastYield = performance.now()
        }
    }
    return items
}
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
    for (const candidate of sourceCandidates(record, [key])) {
        const item = describeSource(candidate)
        if (item) return { item, pin: candidate.pin }
    }
    fail('This tested source is no longer available. Select and test the source again.', 409)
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
// Only annotations intended for readers can be published. Draft review threads stay with editors.
export function publicationLayout(definition) {
    return { ...definition, cards: definition.cards.map(({ review: _review, ...card }) => card) }
}

export function projectFrozenPublicationLayout(definition) {
    const { filters: _filters, ...layout } = publicationLayout(definition)
    return layout
}

export function withoutConnectionIdentity(snapshot) {
    if (!snapshot) return snapshot
    const source = (value) => {
        if (!value) return value
        const { effectiveConnectionFingerprint: _identity, ...rest } = value
        return { ...rest, ...(value.lookup ? { lookup: source(value.lookup) } : {}) }
    }
    const card = (value) => ({ ...value, source: source(value.source) })
    return {
        ...snapshot,
        ...(snapshot.cards ? { cards: snapshot.cards.map(card) } : {}),
        ...(snapshot.pipelineViews
            ? {
                  pipelineViews: {
                      ...snapshot.pipelineViews,
                      views: Object.fromEntries(
                          Object.entries(snapshot.pipelineViews.views).map(([key, view]) => [key, { ...view, cards: view.cards.map(card) }])
                      )
                  }
              }
            : {})
    }
}

export function externalDashflowPayload(body) {
    if (Array.isArray(body)) return body.map(externalDashflowPayload)
    if (!object(body)) return body
    return {
        ...body,
        ...(body.snapshot ? { snapshot: withoutConnectionIdentity(body.snapshot) } : {}),
        ...(object(body.publication) ? { publication: externalDashflowPayload(body.publication) } : {})
    }
}

export function snapshotConnectionIdentity(snapshot) {
    return {
        snapshot: snapshot?.id ?? null,
        cards: Object.fromEntries(
            (snapshot?.cards || []).map((c) => [
                c.cardId,
                {
                    source: c.source?.effectiveConnectionFingerprint ?? null,
                    lookup: c.source?.lookup?.effectiveConnectionFingerprint ?? null
                }
            ])
        )
    }
}

export function validateInteractiveOption(interactive, definition, makePublic = false) {
    if (makePublic) fail('Interactive filters need a signed-in team publication.', 400)
    if (
        !object(interactive) ||
        Object.keys(interactive).some((key) => !['filters', 'freshnessSeconds'].includes(key)) ||
        !Array.isArray(interactive.filters) ||
        !interactive.filters.length ||
        new Set(interactive.filters).size !== interactive.filters.length ||
        interactive.filters.some((id) => !definition.filters?.some((f) => f.id === id)) ||
        ![0, 300, 3600, 21600].includes(interactive.freshnessSeconds)
    )
        fail('Choose existing filters and a supported freshness interval.', 422)
    return structuredClone(interactive)
}

export function viewFenceMatches(row, fence) {
    if (!row) return false
    if (typeof fence === 'string') return !!row.published && JSON.parse(row.published).publicationId === fence
    return object(fence) && row.revision === fence.revision && !!row.snapshot && JSON.parse(row.snapshot).id === fence.snapshot
}
export const viewCacheKey = (key) => (key.startsWith('view:') ? key : `view:${key}`)

export const DASHFLOW_LIMITS = Object.freeze({
    maxCards: 72,
    maxPages: 24,
    maxCardsPerPage: 12,
    maxBlocks: 48,
    maxLargeRequests: 24,
    maxQueryCacheEntries: 64,
    maxSnapshotBytes: 16 * 1024 * 1024
})

function hasControlChars(textValue) {
    for (let i = 0; i < textValue.length; i++) {
        const code = textValue.charCodeAt(i)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

export function validateDashboardLinkUrl(raw) {
    if (typeof raw !== 'string') fail('Use a valid dashboard link URL.')
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > 512 || hasControlChars(trimmed)) fail('Use a valid dashboard link URL.')
    if (/^\/(?:public\/)?dashboards\/[A-Za-z0-9_-]{8,128}$/.test(trimmed)) return trimmed
    let parsed
    try {
        parsed = new URL(trimmed)
    } catch {
        fail('Dashboard links must be a Cuttlely dashboard path or an https:// URL.')
    }
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '')
        fail('Dashboard links must use https:// without embedded credentials.')
    return trimmed
}

export function validateDefinition(value) {
    if (object(value) && Object.hasOwn(value, 'interactive')) fail('Interactive options belong to a publication.')
    if (
        !object(value) ||
        !text(value.title) ||
        !text(value.harness) ||
        !Array.isArray(value.cards) ||
        value.cards.length > DASHFLOW_LIMITS.maxCards
    )
        fail(`Choose a title, harness and up to ${DASHFLOW_LIMITS.maxCards} cards.`)
    if (![0, 604800].includes(value.intervalSeconds)) fail('Choose on-demand or weekly refresh.')
    if (
        value.delivery !== undefined &&
        (!['weekly', 'threshold'].includes(value.delivery) || value.intervalSeconds !== 604800 || value.visibility !== 'personal')
    )
        fail('Email delivery requires a personal weekly dashboard.')
    if (
        value.theme !== undefined &&
        !['light', 'dark', 'high-visibility', 'office', 'executive', 'midnight', 'paper', 'cuttlely', 'brand'].includes(value.theme)
    )
        fail('Choose a supported dashboard theme.')
    const ids = new Set()
    const pageCounts = new Map()
    const requests = new Set()
    const cards = value.cards.map((c) => {
        if (
            !object(c) ||
            !text(c.id, 80) ||
            ids.has(c.id) ||
            !text(c.title) ||
            !text(c.source, 300) ||
            !text(c.scope, 500) ||
            !['metric', 'bar', 'trend', 'donut', 'table', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(c.kind) ||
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
        if (['bar', 'trend', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(c.kind) && !safeField(c.labelField))
            fail('Select a label field.')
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
        if (c.grain !== undefined && !text(c.grain, 32)) fail('Choose a row label of up to 32 characters.')
        if (
            c.priorityColumns !== undefined &&
            (!Array.isArray(c.priorityColumns) ||
                c.priorityColumns.length > 12 ||
                c.priorityColumns.some((field) => !safeField(field) || (c.columns && !c.columns.includes(field))))
        )
            fail('Invalid priority table columns.')
        if (
            (c.width !== undefined || c.height !== undefined) &&
            (!Number.isInteger(c.width) ||
                c.width < 280 ||
                c.width > 1200 ||
                !Number.isInteger(c.height) ||
                c.height < 200 ||
                c.height > 960)
        )
            fail('Choose a card width of 280–1200 and a height of 200–960 pixels.')
        if (c.size !== undefined && !['wide', 'full'].includes(c.size)) fail('Choose standard, wide or full card width.')
        if (c.sort && !['source', 'value-desc', 'value-asc'].includes(c.sort)) fail('Invalid display sort.')
        if (c.aggregateSql !== undefined && (!text(c.aggregateSql, 2000) || c.rowsPath || c.selectionCountPath || c.completePath))
            fail('Calculated cards require a complete flat dataset and a bounded SQL expression.')
        if (['pivot', 'stacked'].includes(c.kind) && (!safeField(c.seriesField) || c.seriesField === c.labelField))
            fail('Choose two different dimensions for the row and series.')
        if (c.filterField && !safeField(c.filterField)) fail('Select a valid filter field.')
        if (c.lookup) {
            const l = c.lookup
            if (
                !object(l) ||
                !text(l.source, 300) ||
                !/^[a-f0-9]{64}$/.test(l.hash) ||
                !object(l.params) ||
                Object.keys(l.params).length > 32 ||
                ![l.leftKey, l.rightKey, l.field, l.alias].every(safeField) ||
                Object.entries(l.params).some(
                    ([k, v]) =>
                        !safeField(k) || !(v === null || ['string', 'number', 'boolean'].includes(typeof v)) || String(v).length > 2000
                ) ||
                c.rowsPath ||
                c.completePath ||
                c.selectionCountPath ||
                c.source.endsWith(':pq_pipeline_window')
            )
                fail('Choose two complete flat sources and declare the lookup keys and output field.')
        }
        let comparison
        if (c.comparison !== undefined) {
            if (!c.aggregateSql || c.kind !== 'bar' || c.labelField !== periodLabel)
                fail('A period comparison requires a bar card with a calculated measure and period labels.')
            try {
                comparison = checkedPeriods(c.comparison)
            } catch (error) {
                fail(error.message)
            }
        }
        if (c.page !== undefined && !text(c.page, 48)) fail('Choose a page name of up to 48 characters.')
        const page = c.page?.trim() || 'Overview'
        pageCounts.set(page, (pageCounts.get(page) || 0) + 1)
        if (pageCounts.get(page) > DASHFLOW_LIMITS.maxCardsPerPage || pageCounts.size > DASHFLOW_LIMITS.maxPages)
            fail(`Use up to ${DASHFLOW_LIMITS.maxCardsPerPage} cards per page and ${DASHFLOW_LIMITS.maxPages} pages.`)
        for (const item of c.lookup ? [c, c.lookup] : [c])
            requests.add(JSON.stringify([item.source, Object.entries(item.params).sort(([a], [b]) => a.localeCompare(b))]))
        if (value.cards.length > 12 && requests.size > DASHFLOW_LIMITS.maxLargeRequests)
            fail(`Reuse up to ${DASHFLOW_LIMITS.maxLargeRequests} distinct source requests on large dashboards.`)
        const views = {
            metric: ['goal', 'bullet', 'variance', 'countdown', 'scenario', 'threshold'],
            bar: ['waterfall', 'treemap', 'pareto', 'map', 'scorecard', 'distribution', 'outliers', 'opportunities'],
            trend: ['sparkline', 'calendar', 'change', 'outliers', 'area'],
            stacked: ['heatmap', 'cohort', 'small', 'sankey'],
            scatter: ['bubble', 'correlation'],
            table: ['watchlist', 'actions']
        }
        if (c.view !== undefined && !views[c.kind]?.includes(c.view)) fail('Choose a compatible business view.')
        if (c.target !== undefined && !Number.isFinite(c.target)) fail('Enter a numeric target.')
        if (
            c.review !== undefined &&
            (!object(c.review) ||
                typeof c.review.resolved !== 'boolean' ||
                !Array.isArray(c.review.messages) ||
                !c.review.messages.length ||
                c.review.messages.length > 12 ||
                c.review.messages.some((m) => !text(m, 500)))
        )
            fail('Use up to 12 review comments of 500 characters each.')
        if (c.note !== undefined && !text(c.note, 500)) fail('Annotations can have up to 500 characters.')
        if (
            c.due !== undefined &&
            (!/^\d{4}-\d{2}-\d{2}$/.test(c.due) ||
                !Number.isFinite(Date.parse(c.due)) ||
                new Date(c.due).toISOString().slice(0, 10) !== c.due)
        )
            fail('Choose a valid target date.')
        ids.add(c.id)
        return {
            id: c.id,
            ...displaySettings(c),
            ...(c.page ? { page } : {}),
            ...(c.view ? { view: c.view } : {}),
            ...(c.target !== undefined ? { target: c.target } : {}),
            ...(c.due ? { due: c.due } : {}),
            ...(c.review ? { review: { resolved: c.review.resolved, messages: c.review.messages.map((m) => m.trim()) } } : {}),
            ...(c.note ? { note: c.note.trim() } : {}),
            ...(comparison ? { comparison } : {}),
            ...(c.lookup
                ? {
                      lookup: Object.fromEntries(
                          ['source', 'hash', 'params', 'leftKey', 'rightKey', 'field', 'alias'].map((k) => [k, c.lookup[k]])
                      )
                  }
                : {}),
            title: c.title.trim(),
            ...(c.width !== undefined ? { width: c.width, height: c.height } : {}),
            ...(c.size ? { size: c.size } : {}),
            source: c.source,
            hash: c.hash,
            scope: c.scope.trim(),
            ...(['pivot', 'stacked'].includes(c.kind) ? { seriesField: c.seriesField } : {}),
            ...(c.filterField ? { filterField: c.filterField } : {}),
            ...(c.aggregateSql ? { aggregateSql: c.aggregateSql.trim() } : {}),
            params: c.params,
            ...(c.rowsPath ? { rowsPath: c.rowsPath } : {}),
            ...(c.completePath ? { completePath: c.completePath } : {}),
            ...(c.selectionCountPath ? { selectionCountPath: c.selectionCountPath, selectionTotalPath: c.selectionTotalPath } : {}),
            ...(c.columns ? { columns: c.columns } : {}),
            ...(c.grain ? { grain: c.grain.trim() } : {}),
            ...(c.priorityColumns ? { priorityColumns: c.priorityColumns } : {}),
            kind: c.kind,
            ...(c.sort ? { sort: c.sort } : {}),
            valueField: c.valueField || '',
            labelField: c.labelField || '',
            x: c.x,
            y: c.y
        }
    })
    const cardById = new Map(cards.map((c) => [c.id, c.kind]))
    value.cards.forEach((rawCard, index) => {
        const drilldown = validateDrilldown(rawCard, cardById)
        if (drilldown) cards[index].drilldown = drilldown
    })
    if (value.accent !== undefined && (typeof value.accent !== 'string' || !/^#[\da-f]{6}$/i.test(value.accent)))
        fail('Choose a six-digit accent color.')
    if (
        value.audience !== undefined &&
        (!value.audience?.field || !validAudience(value.audience) || cards.some((c) => c.kind === 'table' && !c.columns?.length))
    )
        fail('Restricted audiences require named readers, allowed values and explicit columns for tables.')
    if (value.refreshOnOpenSeconds !== undefined && ![0, 3600, 86400].includes(value.refreshOnOpenSeconds))
        fail('Choose a supported refresh-on-open interval.')
    if (value.visibility !== undefined && !['team', 'personal'].includes(value.visibility)) fail('Invalid dashboard visibility.')
    if (value.briefStyle !== undefined && !['dark', 'light'].includes(value.briefStyle)) fail('Invalid meeting brief style.')
    if (value.allowPublicCsvExport !== undefined && typeof value.allowPublicCsvExport !== 'boolean')
        fail('Invalid public CSV export setting.')
    let links
    if (value.links !== undefined) {
        if (!Array.isArray(value.links) || value.links.length > 8) fail('Use up to 8 related dashboard links.')
        links = value.links.map((item) => {
            if (!object(item) || !text(item.label, 60)) fail('Enter a label for each related dashboard link.')
            const url = validateDashboardLinkUrl(item.url)
            if (item.description !== undefined && (typeof item.description !== 'string' || item.description.trim().length > 160))
                fail('Related dashboard link descriptions allow up to 160 characters.')
            const description = typeof item.description === 'string' ? item.description.trim() : ''
            return { label: item.label.trim(), url, ...(description ? { description } : {}) }
        })
    }
    const allPages = new Set(pageCounts.keys())
    let blocks
    if (value.blocks !== undefined) {
        if (!Array.isArray(value.blocks) || value.blocks.length > DASHFLOW_LIMITS.maxBlocks)
            fail(`Use up to ${DASHFLOW_LIMITS.maxBlocks} annotations.`)
        blocks = value.blocks.map((block) => {
            if (!object(block)) fail('Choose an annotation.')
            const { id, kind, text: content, x, y, width, height, src, page } = block
            if (
                !text(id, 80) ||
                ids.has(id) ||
                !['heading', 'section', 'text', 'divider', 'image'].includes(kind) ||
                typeof content !== 'string' ||
                content.length > 1000 ||
                ![x, y, width, height].every(Number.isInteger) ||
                x < 0 ||
                x > 5000 ||
                y < 0 ||
                y > 5000 ||
                width < 160 ||
                width > 1200 ||
                height < 32 ||
                height > 960 ||
                (page !== undefined && !text(page, 80))
            )
                fail('Check the annotation, size and position.')
            if (
                kind === 'image' &&
                (typeof src !== 'string' || src.length > 64000 || !/^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(src))
            )
                fail('Use a small JPEG, WebP or PNG image.')
            ids.add(id)
            allPages.add(page?.trim() || 'Overview')
            if (allPages.size > DASHFLOW_LIMITS.maxPages) fail(`Use up to ${DASHFLOW_LIMITS.maxPages} pages.`)
            return { id, kind, text: content, x, y, width, height, ...(page ? { page } : {}), ...(kind === 'image' ? { src } : {}) }
        })
    }
    const filters = validateFilterShape(value.filters, cards, value.harness)
    return {
        title: value.title.trim(),
        ...(filters !== undefined ? { filters } : {}),
        ...(blocks?.length ? { blocks } : {}),
        ...(value.layout === 'canvas' ? { layout: 'canvas' } : {}),
        ...(value.delivery ? { delivery: value.delivery } : {}),
        ...(value.accent ? { accent: value.accent } : {}),
        ...(value.theme ? { theme: value.theme } : {}),
        ...(value.briefStyle ? { briefStyle: value.briefStyle } : {}),
        ...(value.allowPublicCsvExport === true ? { allowPublicCsvExport: true } : {}),
        ...(links?.length ? { links } : {}),
        harness: value.harness,
        intervalSeconds: value.intervalSeconds,
        cards,
        ...(value.audience
            ? {
                  audience: {
                      field: value.audience.field,
                      readers: value.audience.readers.map(({ userId, values }) => ({ userId, values }))
                  }
              }
            : {}),
        ...(value.refreshOnOpenSeconds ? { refreshOnOpenSeconds: value.refreshOnOpenSeconds } : {}),
        ...(value.visibility === 'personal' ? { visibility: 'personal' } : {})
    }
}
export const PARAM_TYPE_WORDS = {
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
    const contract = CARD_FIELD_CONTRACT[card.kind]
    if (contract.valueField.required || card.valueField) {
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
    if (contract.labelField?.required && !byName.has(card.labelField))
        problems.push(
            bindingProblem(
                card,
                'labelField',
                'label_field_missing',
                `${lead} label field "${card.labelField || ''}" is not a tested column.`
            )
        )
    if (
        contract.labelField?.accept?.includes('number') &&
        !NUMERIC_COLUMN_TYPES.has(String(byName.get(card.labelField)?.type || '').toLowerCase())
    )
        problems.push(bindingProblem(card, 'labelField', 'axis_type', 'Choose a numeric horizontal axis for the scatter plot.'))
    if (contract.seriesField?.required && !byName.has(card.seriesField))
        problems.push(bindingProblem(card, 'seriesField', 'series_missing', 'Choose a tested series column.'))
    if (Array.isArray(card.columns)) {
        for (const name of card.columns) {
            if (!byName.has(name))
                problems.push(bindingProblem(card, `columns.${name}`, 'column_missing', `${lead} column "${name}" is not a tested column.`))
        }
    }
    return problems
}
export { sameDashboardData }

export function checkSourceArguments(item, params) {
    const problem = collectParamProblems(item.params, params).problems[0]
    if (problem)
        fail(
            paramProblem(
                { title: item.displayName || item.name },
                item.params.find((p) => p.name === problem.name),
                problem
            ).message,
            422
        )
}
export function cardOutputColumns(card, items) {
    const columns = namedColumns(items.find((entry) => entry.key === card.source))
    let fields = columns
    if (card.lookup) {
        const other = items.find((entry) => entry.key === card.lookup.source && entry.hash === card.lookup.hash)
        if (!other || collectParamProblems(other.params || [], card.lookup.params).problems.length)
            throw new Error('Choose a current tested lookup source with valid parameters.')
        fields = lookupColumns(columns, namedColumns(other), card.lookup)
    }
    const measure = card.aggregateSql && describeAggregate(card.aggregateSql, fields)
    return card.comparison ? comparisonColumns(card.comparison, measure, fields, card.valueField) : measure ? measure.columns : fields
}
// Pure check of a validated definition against catalog() items. It does not compile or run a source.
// Opening, refreshing and published reads do not call this. A dashboard saved earlier fails here only
// on its next save.
export function validateBindings(definition, catalogItems, { filters = true, relations } = {}) {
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
        try {
            if (definition.audience && !columns.some((column) => column.name === definition.audience.field))
                problems.push(
                    bindingProblem(card, 'source', 'audience_scope_missing', 'All audience-restricted cards need the tested scope column.')
                )
            const output = cardOutputColumns(card, items)
            problems.push(...fieldProblems(card, output))
            if (card.filterField && (card.rowsPath || !output.some((column) => column.name === card.filterField)))
                problems.push(
                    bindingProblem(card, 'filterField', 'filter_missing', 'Choose a tested flat output field for the dashboard filter.')
                )
        } catch (error) {
            problems.push(bindingProblem(card, 'aggregateSql', 'invalid_measure', error.message))
        }
    }
    if (filters) problems.push(...validateFilters(definition, items, relations))
    return problems
}
export function checkedResult(raw, pin, card) {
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
    return { result, compiled }
}

// Only the pinned runner supplies fields, via the PostgreSQL driver's RowDescription.
// Never infer a type from a value, mutate the signed pin or accept fields from a draft.
export function discoverColumns(raw, pin, card, fields) {
    const { result } = checkedResult(raw, pin, card)
    if (
        !Array.isArray(fields) ||
        !fields.length ||
        fields.length > 512 ||
        fields.some((f) => !safeField(f?.name) || !text(f?.type)) ||
        new Set(fields.map((f) => f.name)).size !== fields.length ||
        result.rows.some(
            (row) => !object(row) || Object.keys(row).length !== fields.length || fields.some((f) => !Object.hasOwn(row, f.name))
        )
    )
        fail('Could not verify the result columns. Check the saved query and try again.', 422)
    return reportingColumns(
        pin.name,
        card.hash,
        fields.map(({ name, type }) => ({ name, type }))
    )
}

export function validateSnapshot(raw, pin, card, lookup = null) {
    const { result, compiled } = checkedResult(raw, pin, card)
    const receipt = result.pinned
    const limit = pinnedStatementLimit(compiled.runText)
    // A one-row aggregate envelope may declare its own completeness. This is an
    // explicit source contract, not a claim that every LIMIT 1 query is complete.
    const uncappedEnvelope = limit > 1 && !result.possiblyTruncated
    const aggregate =
        (limit === 1 || uncappedEnvelope) &&
        result.rows.length === 1 &&
        ((card.completePath && sourcePath(result.rows[0], card.completePath) === true) ||
            reviewedAggregate(pin.name, compiled.statementHash, result.rows[0], card.rowsPath))
    const selectedRows = card.rowsPath && result.rows.length === 1 ? sourcePath(result.rows[0], card.rowsPath) : null
    const selectedCount = card.selectionCountPath ? sourcePath(result.rows[0], card.selectionCountPath) : null
    const selectionTotal = card.selectionTotalPath ? sourcePath(result.rows[0], card.selectionTotalPath) : null
    const selection =
        card.kind === 'table' &&
        (limit === 1 || uncappedEnvelope) &&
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
    let rows
    try {
        rows = reportingRows(pin.name, compiled.statementHash, result.rows)
        const table = card.source && reviewedTable(pin.name, compiled.statementHash, rows, card)
        if (table) rows = [table]
    } catch {
        fail('The source could not verify the report scope, freshness or values.', 422)
    }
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
    let fields = pin.testedColumns?.length ? reportingColumns(pin.name, card.hash, pin.testedColumns) : result.dashflowColumns || []
    if (result.dashflowColumns && !card.aggregateSql && !card.lookup && fieldProblems(card, fields).length)
        fail('The source no longer matches this card. Review its fields.', 422)
    if (card.lookup) {
        try {
            if (!lookup || lookup.snapshot.source.hash !== card.lookup.hash) throw new Error('Re-test the lookup source.')
            fields = lookupColumns(fields, lookup.columns, card.lookup)
            rows = lookupRows(rows, lookup.snapshot.rows, card.lookup)
            if (Buffer.byteLength(JSON.stringify(rows)) > 512000) throw new Error('Narrow the joined result before displaying it.')
        } catch (error) {
            fail(error.message, 422)
        }
    }
    const units = new Map()
    const measures = pin.datasetMetadata?.measures
    for (const item of Array.isArray(measures) ? measures : []) {
        if (safeField(item?.field) && ['currency', 'percent', 'count', 'number'].includes(item.unit)) units.set(item.field, item.unit)
    }
    let measureInputs, groupBy, periodChange
    if (card.aggregateSql) {
        try {
            const measure = describeAggregate(card.aggregateSql, fields)
            if (measure.operation === 'COUNT') units.set(measure.alias, 'count')
            else if (units.has(measure.field)) units.set(measure.alias, units.get(measure.field))
            measureInputs = rows
            groupBy = measure.dimension ?? null
            if (card.comparison) {
                comparisonColumns(card.comparison, measure, fields, card.valueField)
                const compared = comparePeriods(rows, checkedPeriods(card.comparison), measure)
                periodChange = compared.change
                rows = compared.rows
                measureInputs = compared.evidence
                groupBy = periodLabel
            } else rows = aggregateRows(measureInputs, measure)
        } catch (error) {
            fail(error.message, 422)
        }
    }
    if (card.kind === 'metric' && rows.length > 1) fail('A metric needs one source row. Choose a table or aggregate at the source.', 422)
    const cells = new Set()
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
            if (['pivot', 'stacked'].includes(card.kind)) {
                const dimensions = [row[card.labelField], row[card.seriesField]]
                if (dimensions.some((value) => value !== null && !['string', 'number', 'boolean'].includes(typeof value)))
                    fail('Both breakdown dimensions must be scalar source fields.', 422)
                const key = JSON.stringify(dimensions)
                if (cells.has(key)) fail('Return one source row per pair of breakdown dimensions.', 422)
                cells.add(key)
            }
            if (card.kind === 'scatter' && row[card.labelField] !== null) {
                const x = row[card.labelField]
                if (!(typeof x === 'number' || (typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x))) || !Number.isFinite(Number(x)))
                    fail('The horizontal axis must contain numeric values.', 422)
            }
            if (['donut', 'pipeline', 'stacked'].includes(card.kind) && value !== null && Number(value) < 0)
                fail('Composition values cannot be negative.', 422)
            if (
                ['bar', 'trend', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(card.kind) &&
                !Object.hasOwn(row, card.labelField)
            )
                fail('The label field is missing.', 422)
        }
    }
    return {
        cardId: card.id,
        rows,
        ...(card.aggregateSql ? { evidenceRows: measureInputs } : card.rowsPath ? { evidenceRows: result.rows } : {}),
        source: {
            harness: null,
            pin: receipt.name,
            ...(units.size ? { units: Object.fromEntries(units) } : {}),
            observation: sourceObservation(result.rows),
            ...(card.aggregateSql ? { groupBy } : {}),
            ...(card.comparison ? { periodChange } : {}),
            ...(lookup ? { lookup: lookup.snapshot.source } : {}),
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
function assertSnapshotSize(snapshot, maxBytes = DASHFLOW_LIMITS.maxSnapshotBytes) {
    if (snapshot && Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > maxBytes)
        fail('Snapshot exceeds the 16 MB size limit. Narrow table columns, limit rows, or split into linked dashboards.', 422)
}
const requestCacheKey = (source, params) => JSON.stringify([source, Object.entries(params).sort(([a], [b]) => a.localeCompare(b))])

export async function materialize(definition, record, execute, sourceTime = () => null, onProgress = () => {}, options = {}) {
    const snapshots = []
    const executed = new Map()
    const maxSnapshotBytes = options?.maxSnapshotBytes ?? DASHFLOW_LIMITS.maxSnapshotBytes
    const onKeyValidated = options?.onKeyValidated
    const remainingUses = new Map()
    for (const card of definition.cards) {
        const ck = requestCacheKey(card.source, card.params)
        remainingUses.set(ck, (remainingUses.get(ck) || 0) + 1)
        if (card.lookup) {
            const lk = requestCacheKey(card.lookup.source, card.lookup.params)
            remainingUses.set(lk, (remainingUses.get(lk) || 0) + 1)
        }
    }
    const releaseExecuted = (key) => {
        const left = (remainingUses.get(key) || 1) - 1
        if (left <= 0) {
            remainingUses.delete(key)
            executed.delete(key)
        } else {
            remainingUses.set(key, left)
        }
    }
    for (const card of definition.cards) {
        await onProgress({ phase: 'sources', completed: snapshots.length, total: definition.cards.length, active: [card.title] })
        const { item, pin } = sourceFor(record, card.source)
        if (item.hash !== card.hash) fail('The pinned source changed. Re-select it before refreshing.', 409)
        validateArgs(pin, card.params)
        const cacheKey = requestCacheKey(card.source, card.params)
        if (!executed.has(cacheKey)) executed.set(cacheKey, await execute(item, card.params))
        const raw = executed.get(cacheKey)
        let lookup = null
        let lookupMeta = null
        if (card.lookup) {
            const ref = card.lookup
            const rhs = sourceFor(record, ref.source)
            if (rhs.item.hash !== ref.hash) fail('The lookup source changed. Select it again.', 409)
            validateArgs(rhs.pin, ref.params)
            const key = requestCacheKey(ref.source, ref.params)
            if (!executed.has(key)) executed.set(key, await execute(rhs.item, ref.params))
            const checked = validateSnapshot(executed.get(key), rhs.pin, {
                id: card.id,
                kind: 'table',
                hash: ref.hash,
                params: ref.params,
                scope: card.scope
            })
            checked.source.harness = definition.harness
            const connection = options.sourceConnection?.(rhs.item, ref.params)
            if (typeof connection === 'string') checked.source.effectiveConnectionFingerprint = connection
            lookup = { snapshot: checked, columns: rhs.item.columns.length ? rhs.item.columns : executed.get(key)?.dashflowColumns || [] }
            lookupMeta = { key, item: rhs.item, params: ref.params }
        }
        const snapshot = validateSnapshot(raw, pin, card, lookup)
        snapshot.fetchedAt = sourceTime(item, card.params) || snapshot.fetchedAt
        snapshot.source.harness = definition.harness
        const connection = options.sourceConnection?.(item, card.params)
        if (typeof connection === 'string') snapshot.source.effectiveConnectionFingerprint = connection
        snapshots.push(snapshot)
        releaseExecuted(cacheKey)
        if (onKeyValidated) await onKeyValidated(item, card.params)
        if (lookupMeta) {
            releaseExecuted(lookupMeta.key)
            if (onKeyValidated) await onKeyValidated(lookupMeta.item, lookupMeta.params)
        }
        await yieldToServer()
    }
    await onProgress({ phase: 'sources', completed: snapshots.length, total: definition.cards.length, active: [] })
    if (!snapshots.length) fail('Add a card before refreshing.')
    const result = { id: randomUUID(), refreshedAt: new Date().toISOString(), cards: snapshots }
    assertSnapshotSize(result, maxSnapshotBytes)
    return result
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
    resumeSince = null,
    options = {}
) {
    const pending = new Map()
    const inflight = new Map()
    const persisted = new Set()
    const remainingUses = new Map()
    const maxSnapshotBytes = options?.maxSnapshotBytes ?? DASHFLOW_LIMITS.maxSnapshotBytes
    const onStateChange = options?.onStateChange
    const connectionFingerprints = new Map(options.connectionFingerprints || [])
    const connectionFor = (item) => connectionFingerprints.get(`${item.specialist}:${item.bindingIndex}`) ?? null
    const keyFor = (item, args) =>
        createHash('sha256')
            .update(JSON.stringify([definition.harness, item, Object.entries(args).sort(), connectionFor(item)]))
            .digest('hex')
    const countRef = (source, params) => {
        try {
            const { item } = sourceFor(record, source)
            const key = keyFor(item, params)
            remainingUses.set(key, (remainingUses.get(key) || 0) + 1)
        } catch {
            // materialize will surface the missing source error
        }
    }
    for (const card of definition.cards) {
        countRef(card.source, card.params)
        if (card.lookup) countRef(card.lookup.source, card.lookup.params)
    }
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
    const keys = ['30', '60', '90', 'quarter', 'next-quarter']
    const periods = cards.length ? pipelinePeriods().map((dates, i) => ({ key: keys[i], ...dates })) : []
    const regions = ['ALL', 'AMER', 'EMEA', 'APJ']
    const jobs = cards.length ? regions.flatMap((region) => periods.map((period) => ({ region, period }))) : []
    for (const { region, period } of jobs) {
        const { key: _key, ...dates } = period
        for (const card of cards) countRef(card.source, { ...card.params, ...dates, region })
    }
    const run = async (item, args) => {
        const key = keyFor(item, args)
        if (!inflight.has(key)) {
            inflight.set(
                key,
                (async () => {
                    const fp = connectionFor(item)
                    const candidate = typeof fp === 'string' && (preferCache || resumeSince) ? await cache.get(key) : null
                    // A retry may reuse only validated results fetched during this refresh chain.
                    const cached =
                        candidate &&
                        candidate.effectiveConnectionFingerprint === fp &&
                        (preferCache || Date.parse(candidate.fetchedAt) >= Date.parse(resumeSince))
                            ? candidate
                            : null
                    pending.set(
                        key,
                        cached || {
                            raw: await execute(item, args),
                            fetchedAt: new Date().toISOString(),
                            effectiveConnectionFingerprint: fp
                        }
                    )
                    onStateChange?.({ pendingSize: pending.size, inflightSize: inflight.size, persistedSize: persisted.size })
                })()
            )
        }
        await inflight.get(key)
        return pending.get(key).raw
    }
    const time = (item, args) => pending.get(keyFor(item, args))?.fetchedAt
    // Persist each validated source result once and evict raw payloads once their last consumer validates.
    const onKeyValidated = async (item, args) => {
        const key = keyFor(item, args)
        if (!persisted.has(key) && pending.has(key) && typeof pending.get(key).effectiveConnectionFingerprint === 'string') {
            await cache.put(key, pending.get(key))
            persisted.add(key)
        }
        const left = (remainingUses.get(key) || 1) - 1
        if (left <= 0) {
            remainingUses.delete(key)
            pending.delete(key)
            inflight.delete(key)
        } else {
            remainingUses.set(key, left)
        }
        onStateChange?.({ pendingSize: pending.size, inflightSize: inflight.size, persistedSize: persisted.size })
    }
    const sourceConnection = (item, args) => pending.get(keyFor(item, args))?.effectiveConnectionFingerprint
    const snapshot = await materialize(definition, record, run, time, onProgress, { maxSnapshotBytes, onKeyValidated, sourceConnection })
    if (cards.length) {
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
                    const view = await materialize({ ...definition, cards: rangedCards }, record, run, time, () => {}, {
                        maxSnapshotBytes,
                        onKeyValidated,
                        sourceConnection
                    })
                    const evidenceRows = view.cards[0].evidenceRows || view.cards[0].rows
                    views[`${region}:${key}`] = {
                        evidenceRows,
                        cards: view.cards.map((item, i) => {
                            const { evidenceRows: _evidence, rows, ...rest } = item
                            return { ...rest, ...(rangedCards[i].rowsPath ? { rows } : { rowsFromEvidence: true }) }
                        })
                    }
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
        assertSnapshotSize(snapshot, maxSnapshotBytes)
    }
    pending.clear()
    inflight.clear()
    onStateChange?.({ pendingSize: pending.size, inflightSize: inflight.size, persistedSize: persisted.size })
    await onProgress({ phase: 'saving', completed: 1, total: 1, active: [] })
    return snapshot
}

export const defaultDashFile = () => path.join(dataRoot(), 'dashflows.sqlite')
export const SQLITE_DASH_SCHEMA = `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS dash_flow_designer(workspace TEXT PRIMARY KEY, preferences TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS dash_flow (
            id TEXT PRIMARY KEY, workspace TEXT NOT NULL, owner TEXT NOT NULL, last_editor TEXT, revision INTEGER NOT NULL,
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
// Adds last_editor on a database created before that column, then fills blanks from owner.
// Safe to run on every open: a second run finds the column and no blank rows.
export function ensureSqliteDashSchema(db) {
    db.exec(SQLITE_DASH_SCHEMA)
    const names = () =>
        new Set(
            db
                .prepare('PRAGMA table_info(dash_flow)')
                .all()
                .map((column) => column.name)
        )
    if (!names().has('last_editor')) {
        try {
            db.exec('ALTER TABLE dash_flow ADD COLUMN last_editor TEXT')
        } catch (error) {
            if (!names().has('last_editor')) throw error
        }
    }
    if (db.prepare('SELECT 1 FROM dash_flow WHERE last_editor IS NULL LIMIT 1').get()) {
        db.exec('UPDATE dash_flow SET last_editor = owner WHERE last_editor IS NULL')
    }
}
// The SQLite backend. Its SQL and transactions are unchanged; asyncStore() gives it the async interface.
function sqliteDashStore(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    ensureSqliteDashSchema(db)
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
    const decode = (row) => {
        const pub = row.published ? JSON.parse(row.published) : null
        return {
            id: row.id,
            revision: row.revision,
            definition: currentDefinition(row),
            snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
            published: Boolean(pub),
            publicToken: pub?.publicToken || null,
            passwordProtected: Boolean(pub?.passwordHash),
            ...(pub
                ? {
                      publicationAudience: pub.definition?.audience,
                      publicationInteractive: pub.definition?.interactive,
                      publicMode: pub.publicMode
                  }
                : {}),
            error: row.error,
            nextRefresh: row.next_refresh || null,
            refreshing: row.lease_until > Date.now(),
            lastEditor: row.last_editor ?? null,
            refreshProgress: progressFor(row)
        }
    }
    return {
        close: () => db.close(),
        interactiveView(id, workspace) {
            const row = rowFor(id, workspace)
            if (!row.published) fail('This dashboard is not published.', 404)
            return { owner: row.owner, publication: sanitizePublication({ id, ...JSON.parse(row.published) }) }
        },
        snapshotConnections(id, workspace) {
            const row = rowFor(id, workspace)
            return snapshotConnectionIdentity(row.snapshot ? JSON.parse(row.snapshot) : null)
        },
        viewCache(id, workspace) {
            rowFor(id, workspace)
            return {
                get(key) {
                    const row = db
                        .prepare('SELECT value FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key=? AND expires>?')
                        .get(id, workspace, viewCacheKey(key), Date.now())
                    return row ? JSON.parse(row.value) : null
                },
                put(key, value, fence, { signal } = {}) {
                    return writeTransaction(() => {
                        if (signal?.aborted) return 'omitted'
                        const row = db.prepare('SELECT * FROM dash_flow WHERE id=? AND workspace=?').get(id, workspace)
                        if (!viewFenceMatches(row, fence)) return 'stale'
                        const seconds = typeof fence === 'string' ? JSON.parse(row.published).definition.interactive?.freshnessSeconds : 300
                        if (!seconds) return 'omitted'
                        const json = JSON.stringify(value)
                        if (Buffer.byteLength(json) > 2 * 1024 * 1024) return 'omitted'
                        db.prepare('INSERT OR REPLACE INTO dash_flow_query_cache VALUES(?,?,?,?,?)').run(
                            id,
                            workspace,
                            viewCacheKey(key),
                            json,
                            Date.parse(value.executedAt) + seconds * 1000
                        )
                        db.prepare(
                            "DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key LIKE 'view:%' AND (expires<=? OR cache_key NOT IN (SELECT cache_key FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key LIKE 'view:%' ORDER BY expires DESC, cache_key LIMIT 256))"
                        ).run(id, workspace, Date.now(), id, workspace)
                        return 'stored'
                    })
                }
            }
        },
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
                            `DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key NOT LIKE 'view:%' AND cache_key NOT IN (SELECT cache_key FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key NOT LIKE 'view:%' ORDER BY expires DESC LIMIT ${DASHFLOW_LIMITS.maxQueryCacheEntries})`
                        ).run(id, workspace, id, workspace)
                    })
                }
            }
        },
        designerSettings(workspace) {
            return JSON.parse(
                db.prepare('SELECT preferences FROM dash_flow_designer WHERE workspace=?').get(workspace)?.preferences || '{}'
            )
        },
        saveDesignerSettings(workspace, settings) {
            db.prepare(
                'INSERT INTO dash_flow_designer(workspace,preferences) VALUES(?,?) ON CONFLICT(workspace) DO UPDATE SET preferences=json_patch(dash_flow_designer.preferences,excluded.preferences)'
            ).run(workspace, JSON.stringify(settings))
        },
        assertVisible(id, workspace, actor) {
            const row = db
                .prepare("SELECT owner, json_extract(definition, '$.visibility') AS visibility FROM dash_flow WHERE id=? AND workspace=?")
                .get(id, workspace)
            if (!row || (row.visibility === 'personal' && row.owner !== actor)) fail('Dashboard not found.', 404)
        },
        history(id, workspace) {
            return revisionHistory(rowFor(id, workspace))
        },
        transferOwner(id, workspace, revision, owner) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                const definition = currentDefinition(row)
                if (definition.visibility === 'personal') fail('Only team dashboards support ownership transfer.', 403)
                if (row.revision !== revision || row.lease_until > Date.now())
                    fail('Reload the dashboard before transferring ownership.', 409)
                if (row.owner === owner) return decode(row)
                db.prepare(
                    'UPDATE dash_flow SET owner=?,definition=?,revision=revision+1,snapshot=NULL,published=NULL,error=NULL,next_refresh=0 WHERE id=? AND workspace=?'
                ).run(owner, saveRevision(row, { ...definition, intervalSeconds: 0 }), id, workspace)
                db.prepare('DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=?').run(id, workspace)
                return decode(rowFor(id, workspace))
            })
        },
        archive(id, workspace, revision, archived) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                if (row.revision !== revision || row.lease_until > Date.now())
                    fail('Reload this dashboard before changing its archive state.', 409)
                const definition = currentDefinition(row)
                if (!!definition.archived === archived) return decode(row)
                if (archived) definition.archived = true
                else delete definition.archived
                db.prepare(
                    'UPDATE dash_flow SET definition=?, revision=revision+1, published=NULL,snapshot=NULL,next_refresh=0,error=NULL WHERE id=? AND workspace=?'
                ).run(saveRevision(row, definition), id, workspace)
                db.prepare("DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key LIKE 'view:%'").run(
                    id,
                    workspace
                )
                return decode(rowFor(id, workspace))
            })
        },
        remove(id, workspace, revision) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                if (row.revision !== revision || row.lease_until > Date.now()) fail('Reload this dashboard before deleting it.', 409)
                const definition = currentDefinition(row)
                if (!definition.archived) fail('Archive this dashboard before deleting it.', 409)
                db.prepare('DELETE FROM dash_flow WHERE id=? AND workspace=?').run(id, workspace)
                db.prepare('DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=?').run(id, workspace)
                db.prepare('DELETE FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=?').run(id, workspace)
                return { id, deleted: true }
            })
        },
        listPublications(workspace, actor) {
            return db
                .prepare(
                    `SELECT id,json_extract(published,'$.definition.title') AS title,json_extract(published,'$.publishedAt') AS publishedAt
                FROM dash_flow WHERE workspace=? AND published IS NOT NULL AND (
                json_type(published,'$.definition.audience') IS NULL OR EXISTS (SELECT 1 FROM json_each(published,'$.definition.audience.readers') r
                WHERE json_extract(r.value,'$.userId')=?)) ORDER BY rowid DESC`
                )
                .all(workspace, actor)
        },
        list(workspace, actor = null) {
            if (!workspace) fail('Workspace required.', 403)
            return db
                .prepare(
                    "SELECT id, revision, definition, published IS NOT NULL AS shared FROM dash_flow WHERE workspace=? AND (COALESCE(json_extract(definition, '$.visibility'),'team')='team' OR owner=?) ORDER BY rowid DESC LIMIT 100"
                )
                .all(workspace, actor)
                .map((row) => {
                    const definition = currentDefinition(row)
                    return {
                        id: row.id,
                        revision: row.revision,
                        definition: {
                            title: definition.title,
                            harness: definition.harness,
                            ...(definition.archived ? { archived: true } : {})
                        },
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
            return sanitizePublication({ id, ...JSON.parse(row.published) })
        },
        publicView(token) {
            if (!/^[a-f0-9-]{36}$/.test(token || '')) fail('Public dashboard not found.', 404)
            const row = db.prepare("SELECT * FROM dash_flow WHERE json_extract(published, '$.publicToken')=?").get(token)
            if (!row) fail('Public dashboard not found.', 404)
            const raw = JSON.parse(row.published)
            return {
                workspace: row.workspace,
                owner: row.owner,
                passwordProtected: Boolean(raw.passwordHash),
                passwordHash: raw.passwordHash || null,
                unlockVersion: raw.unlockVersion || null,
                publication: sanitizePublication({ id: row.id, ...raw })
            }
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
        save(id, workspace, editor, input, revision) {
            if (!workspace || !editor) fail('Sign in to save a dashboard.', 403)
            const definition = validateDefinition(input)
            return writeTransaction(() => {
                if (!id) {
                    id = randomUUID()
                    // The creator is the owner. The same person is the last editor until someone else saves.
                    db.prepare('INSERT INTO dash_flow(id,workspace,owner,last_editor,revision,definition) VALUES(?,?,?,?,1,?)').run(
                        id,
                        workspace,
                        editor,
                        editor,
                        JSON.stringify(definition)
                    )
                } else {
                    const old = rowFor(id, workspace)
                    if (currentDefinition(old).archived) fail('Restore this dashboard before editing.', 409)
                    if (JSON.parse(old.definition).visibility !== definition.visibility) fail('Create a copy to change visibility.', 409)
                    if (definition.visibility === 'personal' && old.owner !== editor) fail('Dashboard not found.', 404)
                    const keepSnapshot = sameDashboardData(currentDefinition(old), definition)
                    // owner stays the creator. The person saving is recorded as last_editor.
                    const changed = db
                        .prepare(
                            `UPDATE dash_flow SET definition=?,last_editor=?,revision=revision+1${
                                keepSnapshot ? '' : ',snapshot=NULL,error=NULL,next_refresh=0'
                            } WHERE id=? AND workspace=? AND revision=? AND lease_until<=?`
                        )
                        .run(saveRevision(old, definition), editor, id, workspace, revision, Date.now())
                    if (!changed.changes) fail('The dashboard changed or is refreshing. Reload before saving.', 409)
                    db.prepare(
                        `DELETE FROM dash_flow_refresh_status WHERE dashboard=? AND workspace=?
                    AND EXISTS (SELECT 1 FROM dash_flow WHERE id=? AND workspace=? AND revision=? AND lease IS NULL)`
                    ).run(id, workspace, id, workspace, Number(revision) + 1)
                }
                return decode(rowFor(id, workspace))
            })
        },
        publish(id, workspace, revision, makePublic = false, optionsOrPassword = {}) {
            const isOptionsObject = optionsOrPassword !== null && typeof optionsOrPassword === 'object' && !Array.isArray(optionsOrPassword)
            const options = isOptionsObject ? optionsOrPassword : {}
            const passwordInput = isOptionsObject ? optionsOrPassword.password : optionsOrPassword
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                if (!row.snapshot || row.revision !== revision || (row.error && currentDefinition(row).layout === 'canvas'))
                    fail('Refresh the saved draft before publishing.', 409)
                const definition = currentDefinition(row)
                if (
                    definition.harness.startsWith('upload:') ||
                    (definition.visibility === 'personal' && (!options.owner || row.owner !== options.owner))
                )
                    fail('Only team dashboards or your own supported drafts can be published.', 403)
                if (row.lease_until > Date.now() || definition.archived)
                    fail('Wait for refresh or restore the draft before publishing.', 409)
                const existingPub = row.published ? JSON.parse(row.published) : null
                const prior = existingPub?.definition?.audience
                if (prior && !definition.audience && !options.audience && !options.replaceAudience)
                    fail('Select an audience explicitly before removing reader restrictions.', 403)
                if (options.audience) {
                    if (definition.audience) fail('Keep the existing reader restrictions.', 403)
                    definition.audience = options.audience
                }
                const snapshot = JSON.parse(row.snapshot)
                if (options.expectedSnapshot !== undefined && snapshot.id !== options.expectedSnapshot)
                    fail('Refresh the saved draft before publishing.', 409)
                const interactive =
                    options.interactive === undefined ? undefined : validateInteractiveOption(options.interactive, definition, makePublic)
                if (interactive && !Array.isArray(options.filterDescriptors)) fail('Resolve filter descriptors before publishing.', 422)
                if (definition.audience && (makePublic || !scopeReady(definition, snapshot)))
                    fail('This audience requires a signed-in publication with a verified scope on every flat result row.', 403)
                if (
                    definition.cards.some((card) => card.source.endsWith(':pq_pipeline_window')) &&
                    (!snapshot.pipelineViews || Object.keys(snapshot.pipelineViews.views || {}).length !== 20)
                )
                    fail('Refresh once to prepare every period and region before publishing.', 409)
                let nextDraftDefinition = null
                if (options.allowPublicCsvExport !== undefined) {
                    const nextCsv = makePublic === true && options.allowPublicCsvExport === true
                    const prevCsv = definition.allowPublicCsvExport === true
                    if (nextCsv) definition.allowPublicCsvExport = true
                    else delete definition.allowPublicCsvExport
                    if (prevCsv !== nextCsv) {
                        const rawDef = JSON.parse(row.definition)
                        if (nextCsv) rawDef.allowPublicCsvExport = true
                        else delete rawDef.allowPublicCsvExport
                        nextDraftDefinition = JSON.stringify(rawDef)
                    }
                }
                const { passwordHash, unlockVersion } = resolvePublicationPassword(makePublic, passwordInput, existingPub, fail)
                const hasPassword = Boolean(passwordHash)
                const publication = {
                    definition: interactive
                        ? { ...publicationLayout(definition), interactive }
                        : projectFrozenPublicationLayout(definition),
                    ...(interactive ? { filterDescriptors: options.filterDescriptors, publicationId: randomUUID() } : {}),
                    ...(makePublic && !hasPassword ? { publicMode: 'display' } : {}),
                    snapshot,
                    publicToken: makePublic === true ? existingPub?.publicToken || randomUUID() : null,
                    passwordHash,
                    unlockVersion,
                    publishedAt: new Date().toISOString()
                }
                if (makePublic && !hasPassword) {
                    try {
                        displayPublication(publication)
                    } catch {
                        fail(
                            'For a public link, choose up to 12 visible, simple fields on every table. Remove hidden record identifiers.',
                            422
                        )
                    }
                }
                if (nextDraftDefinition !== null) {
                    db.prepare('UPDATE dash_flow SET definition=?,published=? WHERE id=? AND workspace=?').run(
                        nextDraftDefinition,
                        JSON.stringify(publication),
                        id,
                        workspace
                    )
                } else {
                    db.prepare('UPDATE dash_flow SET published=? WHERE id=? AND workspace=?').run(
                        JSON.stringify(publication),
                        id,
                        workspace
                    )
                }
                db.prepare("DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key LIKE 'view:%'").run(
                    id,
                    workspace
                )
                return { ...sanitizePublication(publication), revision: row.revision }
            })
        },
        unpublish(id, workspace) {
            return writeTransaction(() => {
                rowFor(id, workspace)
                db.prepare('UPDATE dash_flow SET published=NULL WHERE id=? AND workspace=?').run(id, workspace)
                db.prepare("DELETE FROM dash_flow_query_cache WHERE dashboard=? AND workspace=? AND cache_key LIKE 'view:%'").run(
                    id,
                    workspace
                )
            })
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
        claim(id, workspace, ifStale = false) {
            return writeTransaction(() => {
                const row = rowFor(id, workspace)
                if (ifStale && !needsOpenRefresh(row)) return null
                if (currentDefinition(row).archived) fail('Restore this dashboard before refreshing.', 409)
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
                return { token, revision: row.revision, definition: currentDefinition(row), owner: row.owner, startedAt, resumeSince }
            })
        },
        settle(id, workspace, claim, snapshot, error) {
            if (snapshot) assertSnapshotSize(snapshot)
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

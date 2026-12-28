// Mirrors Studio LayoutImport and the harness's dashflow-template and validateDefinition.
// No harness runtime, database, source discovery or SQL execution in the packaged CLI.
import { readFileSync } from 'node:fs'

export const template = JSON.parse(readFileSync(new URL('../templates/dashflow.json', import.meta.url), 'utf8'))
const format = 'cuttlely.dashflow-layout.v1'
// The same portable design boundary as Studio dashboardTransfer.

const sensitive =
    /^(?:__proto__|prototype|constructor|.*(?:password|secret|credential|token|api[_-]?key|private[_-]?key|authorization|cookie)|rows|snapshot|uploads?|audience)$/i
const embedded =
    /(?:^\s*(?:upload:|data:)|\b(?:bearer\s+\S+|(?:sk-|npm_|ghp_|github_pat_)[\w-]{12,}|-----BEGIN [^-]*PRIVATE KEY|(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+)|:\/\/[^\s/]+:[^\s/]+@)/i

const views = {
    metric: ['goal', 'bullet', 'variance', 'countdown', 'scenario', 'threshold'],
    bar: ['waterfall', 'treemap', 'pareto', 'map', 'scorecard', 'distribution', 'outliers', 'opportunities'],
    trend: ['sparkline', 'calendar', 'change', 'outliers', 'area'],
    stacked: ['heatmap', 'cohort', 'small', 'sankey'],
    scatter: ['bubble', 'correlation'],
    table: ['watchlist', 'actions']
}
const charts = {
    table: ['Evidence table', 'Show the selected source columns in row order.'],
    metric: ['Key metric', 'Display a numeric measure from a single source row.'],
    trend: ['Time series', 'Plot a measure against chronological labels.'],
    bar: ['Bar chart', 'Compare a numeric measure across categories.'],
    donut: ['Donut chart', 'Show how nonnegative categories contribute to the total.'],
    scatter: ['Scatter plot', 'Compare two numeric fields. The label field is the horizontal axis.'],
    pipeline: ['Pipeline stages', 'Compare nonnegative values in source stage order.'],
    pivot: ['Pivot table', 'Cross-tabulate one value per pair of row and series labels.'],
    stacked: ['Stacked bars', 'Break down nonnegative category totals by a second dimension.']
}
const kinds = Object.keys(charts)
const choice = (...values) => ({ enum: values })
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
const list = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems })
const text = (maxLength = 160) => ({ type: 'string', pattern: '\\S', maxLength })
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum })
const coordinate = { type: 'number', minimum: 0, maximum: 5000 }
const field = { ...text(), not: choice('__proto__', 'constructor', 'prototype') }
const optionalField = { anyOf: [field, { const: '' }] }
const source = { ...text(300), description: 'Tested destination source key, for example specialist:bindingIndex:pinId.' }
const hash = { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'Statement hash from the tested destination source.' }
const params = {
    type: 'object',
    propertyNames: field,
    maxProperties: 32,
    additionalProperties: { anyOf: [{ type: 'number' }, { type: 'string', maxLength: 2000 }, { type: 'boolean' }, { type: 'null' }] }
}
const title = text()
const theme = choice('light', 'dark', 'high-visibility', 'office', 'executive', 'midnight', 'paper', 'cuttlely', 'brand')
const id = text(80)
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
const pathField = { type: 'string', maxLength: 300, pattern: '^[a-zA-Z0-9_]+(?:\\.[a-zA-Z0-9_]+)*$' }
const position = {
    id,
    kind: choice(...kinds),
    title,
    x: coordinate,
    y: coordinate,
    width: integer(280, 1200),
    height: integer(200, 960),
    page: text(48),
    view: text(32),
    size: choice('wide', 'full')
}
const binding = {
    id,
    source,
    params,
    scope: text(500),
    columns: list(field, 12),
    valueField: optionalField,
    labelField: optionalField,
    seriesField: optionalField
}
const display = object(
    {
        type: choice('currency', 'percent', 'number', 'integer', 'date'),
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        scale: choice('auto', 'full', 'thousands', 'millions', 'billions'),
        decimals: integer(0, 6),
        accounting: { type: 'boolean' },
        dateStyle: choice('regional', 'short', 'long', 'iso')
    },
    ['type']
)
const measure =
    /^SELECT\s+(?:(\w+)\s*,\s*)?(SUM|COUNT|MIN|MAX|MEDIAN)\s*\(\s*(\*|\w+)\s*\)\s+AS\s+(\w+)\s+FROM\s+source(?:\s+GROUP\s+BY\s+(\w+))?\s*;?$/i
const drilldownBucket = object(
    {
        value: text(80),
        minDays: integer(-36500, 36500),
        maxDays: integer(-36500, 36500),
        missing: { type: 'boolean' }
    },
    ['value']
)
const drilldownWhere = object(
    {
        field,
        in: list({ anyOf: [text(200), { type: 'number' }, { type: 'boolean' }] }, 20, 1)
    },
    ['field', 'in']
)
const drilldown = object(
    {
        cardId: id,
        matchField: field,
        detailField: field,
        columns: list(field, 12, 1),
        label: text(60),
        dateBuckets: object({ asOf: date, buckets: list(drilldownBucket, 20, 1) }, ['asOf', 'buckets']),
        valueMap: {
            type: 'object',
            propertyNames: { ...text(200), not: choice('__proto__', 'constructor', 'prototype') },
            maxProperties: 50,
            additionalProperties: text(200)
        },
        where: list(drilldownWhere, 4, 1)
    },
    ['cardId']
)
const more = {
    drilldown,
    sort: choice('source', 'value-desc', 'value-asc'),
    unitHint: choice('currency', 'percent', 'number', 'integer'),
    formats: { type: 'object', propertyNames: field, maxProperties: 12, additionalProperties: display },
    target: { type: 'number' },
    due: date,
    note: text(500),
    grain: text(32),
    priorityColumns: list(field, 12),
    filterField: field,
    rowsPath: pathField,
    completePath: pathField,
    selectionCountPath: pathField,
    selectionTotalPath: pathField,
    lookup: object({ source, hash, params, leftKey: field, rightKey: field, field, alias: field }),
    aggregateSql: {
        ...text(2000),
        description: 'One SUM, COUNT, MIN, MAX or MEDIAN expression on source, optionally grouped by one dimension.'
    },
    comparison: object({
        dateField: { type: 'string', pattern: '^[a-zA-Z_]\\w*$' },
        priorStart: date,
        priorEnd: date,
        currentStart: date,
        currentEnd: date
    })
}
const cardKeys = ['id', 'kind', 'title', 'x', 'y']
const bindingKeys = ['id', 'source', 'scope', 'params']
function cardSchema(full) {
    const card = full
        ? object({ ...position, ...binding, hash, ...more }, [...cardKeys, 'source', 'scope', 'params', 'hash'])
        : object(position, cardKeys)
    card.dependentRequired = { width: ['height'], height: ['width'] }
    card.allOf = kinds.map((kind) => {
        const properties = { view: views[kind] ? choice(...views[kind]) : false }
        if (full && kind !== 'table') properties.valueField = field
        if (full && !['table', 'metric'].includes(kind)) properties.labelField = field
        if (full && ['pivot', 'stacked'].includes(kind)) properties.seriesField = field
        return { if: { properties: { kind: { const: kind } } }, then: { properties, required: Object.keys(properties).slice(1) } }
    })
    return card
}
const layout = object({ format: { const: format }, title, theme, cards: list(cardSchema(false), 72) }, ['format', 'title', 'cards'])
const bound = object({ template: layout, harness: text(), bindings: list(object(binding, bindingKeys), 72) })
const block = object(
    {
        id,
        kind: choice('heading', 'section', 'text', 'divider'),
        text: { type: 'string', maxLength: 1000 },
        x: integer(0, 5000),
        y: integer(0, 5000),
        width: integer(160, 1200),
        height: integer(32, 960),
        page: text(80)
    },
    ['id', 'kind', 'text', 'x', 'y', 'width', 'height']
)
const linkItem = object(
    {
        label: text(60),
        url: text(512),
        description: text(160)
    },
    ['label', 'url']
)
const filter = object(
    {
        id: { ...text(80), not: field.not },
        label: text(80),
        scope: choice('dashboard', 'card'),
        control: choice('value', 'date-range'),
        targets: list(object({ cardId: text(80), param: field, endParam: field }, ['cardId', 'param']), 72, 1),
        options: list({ anyOf: [{ type: 'string', maxLength: 2000 }, { type: 'number' }, { type: 'boolean' }] }, 100),
        timeZone: text(100),
        dependsOn: { ...text(80), not: field.not }
    },
    ['id', 'label', 'scope', 'control', 'targets']
)
filter.allOf = [
    { if: { properties: { scope: { const: 'card' } } }, then: { properties: { targets: list(filter.properties.targets.items, 1, 1) } } },
    {
        if: { properties: { control: { const: 'date-range' } } },
        then: { properties: { options: false, targets: list(object({ cardId: text(80), param: field, endParam: field }), 72, 1) } }
    },
    {
        if: { properties: { control: { const: 'value' } } },
        then: {
            properties: {
                timeZone: false,
                targets: list(object({ cardId: text(80), param: field, endParam: false }, ['cardId', 'param']), 72, 1)
            }
        }
    }
]
const dashboard = object(
    {
        title,
        theme,
        harness: text(),
        visibility: { const: 'personal' },
        intervalSeconds: { const: 0 },
        layout: { const: 'canvas' },
        accent: { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' },
        briefStyle: choice('dark', 'light'),
        allowPublicCsvExport: { type: 'boolean' },
        links: list(linkItem, 8),
        refreshOnOpenSeconds: { const: 0 },
        cards: list(cardSchema(true), 72),
        filters: list(filter, 12),
        blocks: list(block, 48)
    },
    ['title', 'harness', 'intervalSeconds', 'cards']
)
export const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Dashflow',
    type: 'object',
    description:
        'Studio layout, destination-bound import or portable dashboard definition. Source access, hashes and column types require destination verification.',
    oneOf: [layout, bound, dashboard]
}

// Evaluate the small set of structural keywords used above, keeping paths specific
// to the selected native representation. Check cross-card constraints separately.
function shape(rule, value, path, issues) {
    if (issues.length >= 20) return
    const issue = (message) => issues.push({ path: path || '$', message })
    if (rule === false) return issue('This option does not apply to this card kind.')
    if (rule.anyOf) {
        if (
            !rule.anyOf.some((option) => {
                const errors = []
                shape(option, value, path, errors)
                return !errors.length
            })
        )
            issue(rule === optionalField ? 'Choose a field name.' : 'Use a scalar parameter with at most 2000 characters.')
        return
    }
    if (rule.enum && !rule.enum.includes(value)) return issue('Choose one of ' + rule.enum.join(', ') + '.')
    if (rule.const !== undefined && value !== rule.const) return issue('Expected ' + rule.const + '.')
    if (rule.not?.enum.includes(value)) return issue('Use a safe field name.')
    if (rule.type) {
        const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
        if (rule.type === 'integer' ? !Number.isInteger(value) : rule.type !== type) return issue('Expected ' + rule.type + '.')
    }
    if (typeof value === 'number' && (!Number.isFinite(value) || value < rule.minimum || value > rule.maximum))
        return issue('Choose a finite number in the allowed range.')
    if (typeof value === 'string' && (value.length > rule.maxLength || (rule.pattern && !new RegExp(rule.pattern).test(value))))
        return issue(rule === hash ? 'Use the tested source SHA-256 hash.' : 'Check the text format and length.')
    if (typeof value === 'string' && embedded.test(value))
        return issue('Use a destination resource reference without embedded data or credentials.')
    if (rule.type === 'array') {
        if (value.length > rule.maxItems || value.length < rule.minItems)
            return issue('Use ' + rule.minItems + ' to ' + rule.maxItems + ' entries.')
        value.forEach((item, i) => shape(rule.items, item, path + '[' + i + ']', issues))
    }
    if (rule.type !== 'object' && !rule.properties) return
    const at = (key) => (path ? path + '.' + key : key)
    for (const key of rule.required || [])
        if (!Object.hasOwn(value, key)) issues.push({ path: at(key), message: 'Required field is missing.' })
    if (Object.keys(value).length > rule.maxProperties) return issue('Use at most ' + rule.maxProperties + ' entries.')
    for (const [key, item] of Object.entries(value)) {
        if (rule.properties && Object.hasOwn(rule.properties, key)) shape(rule.properties[key], item, at(key), issues)
        else if (rule.additionalProperties === false) issue('Remove unsupported fields from this object.')
        else if (rule.additionalProperties) {
            if (sensitive.test(key)) return issue('Remove private fields from source parameters and formats.')
            shape(rule.propertyNames, key, path, issues)
            shape(rule.additionalProperties, item, path, issues)
        }
    }
    for (const [key, others] of Object.entries(rule.dependentRequired || {})) {
        if (Object.hasOwn(value, key))
            for (const other of others)
                if (!Object.hasOwn(value, other)) issues.push({ path: at(other), message: 'Set width and height together.' })
    }
    for (const branch of rule.allOf || [])
        if (Object.entries(branch.if.properties).every(([key, condition]) => value[key] === condition.const))
            shape(branch.then, value, path, issues)
}

function validDate(value) {
    return Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}
function comparable({ priorStart, priorEnd, currentStart, currentEnd }) {
    const days = [priorStart, priorEnd, currentStart, currentEnd]
    if (!days.every(validDate)) return false
    const [a, b, c, d] = days.map(Date.parse)
    if (!(a < b && b <= c && c < d)) return false
    const month = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))
    return (
        b - a === d - c ||
        (days.every((s) => s.endsWith('-01')) && month(priorEnd) - month(priorStart) === month(currentEnd) - month(currentStart))
    )
}

function checkOptions(card, at) {
    for (const key of ['rowsPath', 'completePath', 'selectionCountPath', 'selectionTotalPath']) {
        if (card[key]?.split('.').some((part) => part.length > 160 || field.not.enum.includes(part))) at(key, 'Choose a safe column path.')
    }
    if (card.due && !validDate(card.due)) at('due', 'Choose a real date.')
    if (card.drilldown) {
        if (!['table', 'bar', 'donut', 'trend', 'stacked'].includes(card.kind))
            at('drilldown', 'Drill-down is supported on table, bar, donut, trend and stacked cards.')
        if (card.drilldown.dateBuckets) {
            const db = card.drilldown.dateBuckets
            if (!validDate(db.asOf)) at('drilldown.dateBuckets.asOf', 'Choose a real date.')
            const seen = new Set()
            let missingCount = 0
            db.buckets.forEach((b, idx) => {
                if (seen.has(b.value)) at('drilldown.dateBuckets.buckets[' + idx + '].value', 'Bucket values must be unique.')
                seen.add(b.value)
                const hasMin = b.minDays !== undefined
                const hasMax = b.maxDays !== undefined
                if (hasMin && hasMax && b.minDays > b.maxDays)
                    at('drilldown.dateBuckets.buckets[' + idx + ']', 'minDays must be less than or equal to maxDays.')
                if (b.missing === true) {
                    if (hasMin || hasMax) at('drilldown.dateBuckets.buckets[' + idx + ']', 'Missing bucket cannot set day bounds.')
                    missingCount += 1
                    if (missingCount > 1) at('drilldown.dateBuckets.buckets[' + idx + ']', 'At most one missing bucket is allowed.')
                } else if (!hasMin && !hasMax) {
                    at('drilldown.dateBuckets.buckets[' + idx + ']', 'Each non-missing bucket requires minDays or maxDays.')
                }
            })
        }
    }
    if (card.priorityColumns && card.columns && card.priorityColumns.some((col) => !card.columns.includes(col)))
        at('priorityColumns', 'Choose priority columns from the visible table columns.')
    for (const style of Object.values(card.formats || {}))
        if (style.currency && style.type !== 'currency') at('formats', 'Only currency formats accept a currency code.')
    const envelope = card.rowsPath || card.completePath || card.selectionCountPath
    if (card.lookup && (envelope || card.source.endsWith(':pq_pipeline_window')))
        at('lookup', 'Use two complete flat sources for a lookup.')
    const parts = card.aggregateSql && measure.exec(card.aggregateSql.trim())
    if (
        card.aggregateSql &&
        (envelope ||
            !parts ||
            parts[1] !== parts[5] ||
            (parts[3] === '*' && parts[2].toUpperCase() !== 'COUNT') ||
            parts[1] === parts[4] ||
            field.not.enum.includes(parts[4]))
    )
        at('aggregateSql', 'Use a single supported measure on a flat source with consistent grouping.')
    if (
        card.comparison &&
        (card.kind !== 'bar' ||
            card.labelField !== 'comparison_period' ||
            !parts ||
            parts[1] ||
            parts[4] !== card.valueField ||
            ['comparison_period', 'source_rows', 'known_values', 'period_coverage'].includes(parts[4]) ||
            !comparable(card.comparison))
    )
        at('comparison', 'Compare one ungrouped measure on a bar chart using comparison_period and two ordered, comparable UTC windows.')
}

export function validate(value) {
    const issues = []
    const issue = (path, message) => issues.push({ path, message })
    const selected = value?.template !== undefined ? bound : value?.format !== undefined ? layout : dashboard
    shape(selected, value, '', issues)
    if (issues.length) return issues
    if (selected !== layout && Buffer.byteLength(JSON.stringify(value)) > 512 * 1024)
        return [{ path: '$', message: 'Studio dashboard JSON allows 512 KiB.' }]
    const doc = selected === bound ? value.template : value
    const ids = new Set()
    const pages = new Map()
    const requests = new Set()
    const identities = new Map()
    const bindings = new Map()
    const cardsPath = selected === bound ? 'template.cards' : 'cards'
    if (selected === bound)
        value.bindings.forEach((b, i) => {
            if (bindings.has(b.id)) issue('bindings[' + i + '].id', 'Use one binding per card.')
            bindings.set(b.id, i)
        })
    if (selected !== dashboard && Buffer.byteLength(JSON.stringify(doc)) > 128 * 1024)
        issue(cardsPath, 'Studio layout imports allow 128 KiB.')
    doc.cards.forEach((card, i) => {
        const path = cardsPath + '[' + i + ']'
        if (ids.has(card.id)) issue(path + '.id', 'Use a unique card ID.')
        ids.add(card.id)
        const page = card.page?.trim() || 'Overview'
        pages.set(page, 1 + (pages.get(page) || 0))
        if (pages.size > 24 || pages.get(page) > 12) issue(path + '.page', 'Use at most 24 pages with up to 12 cards per page.')
        if (selected === layout) return
        const index = bindings.get(card.id)
        if (selected === bound && index === undefined) return issue(path + '.id', 'Supply a binding with the same ID.')
        const ref = selected === bound ? value.bindings[index] : card
        const at = (key, message) => issue((selected === bound ? 'bindings[' + index + ']' : path) + '.' + key, message)
        if (selected === bound) {
            if (card.kind !== 'table' && !ref.valueField) at('valueField', 'Select a numeric measure.')
            if (!['table', 'metric'].includes(card.kind) && !ref.labelField) at('labelField', 'Select a label field.')
        }
        if (['pivot', 'stacked'].includes(card.kind) && (!ref.seriesField || ref.seriesField === ref.labelField))
            at('seriesField', 'Select a series dimension different from the label field.')
        if (selected === dashboard) checkOptions(card, at)
        for (const item of ref.lookup ? [ref, ref.lookup] : [ref]) {
            if (identities.has(item.source) && identities.get(item.source) !== item.hash)
                at(item === ref ? 'hash' : 'lookup.hash', 'Use the same tested hash for each occurrence of this source.')
            identities.set(item.source, item.hash)
            requests.add(JSON.stringify([item.source, Object.entries(item.params).sort(([a], [b]) => a.localeCompare(b))]))
        }
        if (doc.cards.length > 12 && requests.size > 24) at('source', 'Reuse at most 24 distinct source and parameter combinations.')
    })
    for (const [id, index] of bindings) if (!ids.has(id)) issue('bindings[' + index + '].id', 'Choose an existing layout card ID.')
    if (selected === dashboard) {
        const allPages = new Set(pages.keys())
        value.blocks?.forEach((item, index) => {
            if (ids.has(item.id)) issue('blocks[' + index + '].id', 'Use a unique annotation ID.')
            ids.add(item.id)
            allPages.add(item.page?.trim() || 'Overview')
            if (allPages.size > 24) issue('blocks[' + index + '].page', 'Use at most 24 pages.')
        })
        value.links?.forEach((item, index) => {
            const raw = typeof item?.url === 'string' ? item.url.trim() : ''
            let hasControl = false
            for (let i = 0; i < raw.length; i++) {
                const c = raw.charCodeAt(i)
                if (c <= 0x1f || c === 0x7f) hasControl = true
            }
            let ok = Boolean(raw && raw.length <= 512 && !hasControl)
            if (ok && !/^\/(?:public\/)?dashboards\/[A-Za-z0-9_-]{8,128}$/.test(raw)) {
                try {
                    const parsed = new URL(raw)
                    ok = parsed.protocol === 'https:' && parsed.username === '' && parsed.password === ''
                } catch {
                    ok = false
                }
            }
            if (!ok) issue('links[' + index + '].url', 'Dashboard links must be a Cuttlely dashboard path or an https:// URL.')
        })
    }
    if (selected === dashboard) {
        const cardById = new Map(doc.cards.map((card) => [card.id, card.kind]))
        const filterIds = new Set(),
            covered = new Set()
        for (const [index, f] of (doc.filters || []).entries()) {
            const path = `filters[${index}]`
            if (filterIds.has(f.id)) issue(path + '.id', 'Use a unique filter ID.')
            filterIds.add(f.id)
            if (f.scope === 'card' && f.targets.length !== 1) issue(path + '.targets', 'A card filter needs exactly one target.')
            if (f.control === 'date-range' && f.options !== undefined) issue(path + '.options', 'Date ranges use source boundary choices.')
            if (f.timeZone !== undefined) {
                if (f.control !== 'date-range') issue(path + '.timeZone', 'Time zones apply to date ranges.')
                try {
                    new Intl.DateTimeFormat('en', { timeZone: f.timeZone })
                } catch {
                    issue(path + '.timeZone', 'Choose an IANA time zone.')
                }
            }
            for (const t of f.targets) {
                if (!cardById.has(t.cardId)) issue(path + '.targets', 'Choose a card on this dashboard.')
                if (f.control === 'value' ? t.endParam !== undefined : !t.endParam || t.param === t.endParam)
                    issue(path + '.targets', 'Choose the parameters for this control.')
                for (const p of [t.param, t.endParam].filter(Boolean)) {
                    const key = JSON.stringify([f.scope, t.cardId, p])
                    if (covered.has(key)) issue(path + '.targets', 'Only one filter per scope may cover a card parameter.')
                    covered.add(key)
                }
            }
        }
        for (const [index, f] of (doc.filters || []).entries()) {
            const seen = new Set([f.id])
            let parent = f.dependsOn
            while (parent !== undefined) {
                if (!filterIds.has(parent) || seen.has(parent)) {
                    issue(`filters[${index}].dependsOn`, 'Choose an existing parent without a cycle.')
                    break
                }
                seen.add(parent)
                parent = doc.filters.find((entry) => entry.id === parent).dependsOn
            }
        }
        doc.cards.forEach((card, i) => {
            if (!card.drilldown) return
            const targetId = card.drilldown.cardId
            const path = cardsPath + '[' + i + '].drilldown.cardId'
            if (targetId === card.id || !cardById.has(targetId)) issue(path, 'Drill-down must point to another card on this dashboard.')
            else if (cardById.get(targetId) !== 'table') issue(path, 'Drill-down detail must be a table card.')
        })
    }
    return issues
}

const project = (item, fields) =>
    Object.fromEntries(
        Object.keys(fields)
            .filter((key) => Object.hasOwn(item, key))
            .map((key) => [key, item[key]])
    )

// Exactly the layout projection used by the signed-in export. Never carry data
// bindings, access settings, query expressions, reader IDs or private notes.
export function layoutTemplate(value) {
    const { title, theme, cards } = value.template ?? value
    return { format, title, ...(theme ? { theme } : {}), cards: cards.map((card) => project(card, position)) }
}

export function boundTemplate(value) {
    if (validate(value).length) throw new Error('Validate the dashboard before converting it.')
    if (value.template) return structuredClone(value)
    const allowed = ['title', 'theme', 'harness', 'visibility', 'intervalSeconds', 'refreshOnOpenSeconds', 'cards', 'filters']
    if (
        value.format === format ||
        value.filters?.length ||
        Object.keys(value).some((key) => !allowed.includes(key)) ||
        value.cards.some((card) => Object.keys(card).some((key) => Object.hasOwn(more, key)))
    ) {
        throw new Error('This dashboard requires settings that a destination-bound import cannot preserve.')
    }
    const bindings = value.cards.map((card) => {
        const item = project(card, binding)
        for (const key of ['valueField', 'labelField', 'seriesField']) if (!item[key]) delete item[key]
        return item
    })
    return structuredClone({ template: layoutTemplate(value), harness: value.harness, bindings })
}

// Hashes correspond to the synthetic pinned statements in the native integration test.
// The destination resolves its own tested source hashes when importing the starter.
const hashes = {
    'sample-analyst:0:totals': 'df37580b29d09bcb5c3cab94b156b0deb1a787de9f860c35f5b55d1851e9dd00',
    'sample-analyst:0:monthly': '3171b0272a26882e75529c0f9211251ae3afc5b49fe8bcb805c59c6c66ecc91f',
    'sample-analyst:0:regions': '4f531e567f7a4e01565228a163150d15c2c4ec93169635c46d245ed7c135c64f'
}
export const definition = {
    title: template.template.title,
    theme: template.template.theme,
    harness: template.harness,
    visibility: 'personal',
    intervalSeconds: 0,
    cards: template.template.cards.map((card) => {
        const bind = template.bindings.find((b) => b.id === card.id)
        return {
            ...card,
            ...structuredClone(bind),
            hash: hashes[bind.source],
            valueField: bind.valueField || '',
            labelField: bind.labelField || ''
        }
    })
}

export const catalog = kinds.map((name) => {
    const [label, description] = charts[name]
    const example = structuredClone(definition.cards.find((card) => card.kind === name) ?? definition.cards[2])
    if (example.kind !== name) {
        Object.assign(example, { id: name, kind: name, title: label })
        if (name !== 'pivot') delete example.seriesField
        if (name === 'scatter') example.labelField = 'orders'
    }
    const inputs = [
        { name: 'source', type: 'tested source key' },
        { name: 'hash', type: 'SHA-256' },
        { name: 'params', type: 'object' },
        { name: 'scope', type: 'string' }
    ]
    if (name === 'table') inputs.push({ name: 'columns', type: 'string[]' })
    else inputs.push({ name: 'valueField', type: 'numeric column' })
    if (example.labelField) inputs.push({ name: 'labelField', type: name === 'scatter' ? 'numeric column' : 'column' })
    if (example.seriesField) inputs.push({ name: 'seriesField', type: 'column' })
    return { name, label, description, inputs, outputs: [{ name: 'rows', type: 'object[]' }], example }
})

const labels = {
    account_name: 'Account',
    account_id: 'Account ID',
    opportunity_name: 'Opportunity',
    opportunity_id: 'Opportunity ID',
    renewal_date: 'Renewal date',
    close_date: 'Close date',
    renewal_acv: 'Renewal ACV',
    deal_acv: 'Deal ACV',
    current_account_acv: 'Current account ACV',
    risk_radar: 'Recorded risk',
    recorded_risk: 'Recorded risk',
    risk_drivers: 'Risk context',
    recorded_risk_drivers: 'Risk context',
    risk_signal_scope: 'Evidence scope',
    heuristic_risk_score: 'Recorded risk score',
    source_as_of: 'Source updated',
    quarter_start: 'Quarter starting',
    total_known_deal_acv: 'Known pipeline ACV',
    total_acv: 'Booked ACV',
    closed_baseline: 'Renewal baseline',
    gross_racv: 'Gross renewal ACV',
    retention_pct: 'Retention (%)',
    forecast_churn: 'Forecast churn',
    deal_count: 'Deals',
    accounts: 'Accounts'
}
export const fieldLabel = (key) =>
    labels[key] ||
    String(key)
        .replaceAll('_', ' ')
        .replace(/\b(acv|racv|nacv|id|utc)\b/gi, (v) => v.toUpperCase())
        .replace(/^./, (v) => v.toUpperCase())
export const isAcvAmount = (field) =>
    /(^|_)(acv|racv|nacv)(_|$)/i.test(field) &&
    !/(^|_)(count|counts|pct|percent|percentage|ratio|rate|score|band|bucket|flag)(_|$)/i.test(field)
// Work from source decimals. Rounding a PostgreSQL numeric through Number can lose cents.
function rounded(text, places, shift = 0) {
    const [whole, fraction = ''] = text.replace(/^-/, '').split('.')
    const keep = whole.length + places - shift
    const digits = whole + fraction
    const scaled = keep < 0 ? 0n : BigInt(digits.padEnd(keep, '0').slice(0, keep)) + (digits[keep] >= '5' ? 1n : 0n)
    const result = scaled.toString().padStart(places + 1, '0')
    const integer = places ? result.slice(0, -places) : result
    return (
        (text.startsWith('-') && scaled ? '-' : '') +
        integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
        (places ? '.' + result.slice(-places) : '')
    )
}
const formatAmount = (text) => rounded(text, 2)
export function formatValue(value, field = '') {
    if (value === null || value === undefined || value === '') return 'Not provided'
    if (typeof value === 'object') return 'Structured evidence'
    const text = String(value)
    if (/date|quarter_start|window_start|window_end|^cohort_(start|end_exclusive)$/.test(field) && /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(text)) {
        const parsed = new Date(text.slice(0, 10) + 'T00:00:00Z')
        if (!Number.isNaN(parsed.getTime()))
            return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    }
    if (!/(^|_)id$/.test(field) && /^-?\d+(\.\d+)?$/.test(text)) {
        if (isAcvAmount(field)) return formatAmount(text)
        const [whole, fraction] = text.split('.')
        return (
            whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '') + (/_pct$|^percent_of_/.test(field) ? '%' : '')
        )
    }
    return text
}
export function rowLabel(row, field, card) {
    if (field === 'account_id') return row.account_name || 'Account name unavailable'
    if (field === 'opportunity_id' || field === 'opp_id') return row.opportunity_name || row.account_name || 'Opportunity name unavailable'
    return displayValue(row[field], field, card, true, row)
}
const preferred = [
    'account_name',
    'opportunity_name',
    'renewal_date',
    'close_date',
    'renewal_acv',
    'deal_acv',
    'current_account_acv',
    'risk_radar',
    'recorded_risk',
    'risk_signal_scope',
    'opportunity_id'
]
export function humanColumns(rows, selected) {
    const keys = [...new Set(rows.flatMap(Object.keys))]
    const cols = selected || [...preferred.filter((k) => keys.includes(k)), ...keys.filter((k) => !preferred.includes(k))]
    return [
        ...new Set(
            cols.map((k) =>
                k === 'account_id' && keys.includes('account_name')
                    ? 'account_name'
                    : k === 'opportunity_id' && keys.includes('opportunity_name') && selected
                    ? 'opportunity_name'
                    : k
            )
        )
    ]
        .filter(
            (k) =>
                k !== 'account_id' &&
                k !== 'original_record' &&
                !k.endsWith('_markdown') &&
                rows.some((r) => r[k] === null || (r[k] !== undefined && typeof r[k] !== 'object'))
        )
        .slice(0, 12)
}
const objectValue = (value) => {
    if (typeof value !== 'string') return value
    try {
        return JSON.parse(value)
    } catch {
        return null
    }
}
export function sourceRecords(snapshot) {
    for (const row of snapshot.evidenceRows || snapshot.rows || []) {
        const packet = objectValue(row.risk_quarter_payload)
        const rows = objectValue(row.deal_details) || objectValue(packet?.inline_rows) || objectValue(row.inline_rows)
        if (Array.isArray(rows) && rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
            return {
                rows: rows.slice(0, 100),
                available: rows.length,
                total: row.deal_count ?? packet?.total_eligible_renewal_opportunities ?? null,
                paged: !!row.next_page
            }
        }
    }
    const rows = snapshot.rows || []
    const records = rows.some((r) => ['account_name', 'account_id', 'opportunity_name', 'opportunity_id'].some((k) => r[k] != null))
    return {
        rows: records ? rows.slice(0, 100) : [],
        available: records ? rows.length : 0,
        total: snapshot.source?.selection?.total ?? null,
        paged: false
    }
}

// A business amount carries the dashboard reporting symbol. Retain raw decimal strings for evidence and sorting.
function monetaryField(field) {
    return (
        (/(?:^|_)(?:arr|mrr|[nrt]?acv|tcv|amount|churn|revenue)(?:_|$)/i.test(field) ||
            /^(?:(?:sum|min|max|avg|median|total)_)?(?:closed|renewal)_baseline$/i.test(field)) &&
        !/(?:^|_)(?:id|count|counts|pct|percent|percentage|ratio|rate|score|flag|date|probability|percentile|currency|reason|source|days|year|bucket|band|events|records|rows|tickets|accounts|opportunities|has|is)(?:_|$)/i.test(
            field
        )
    )
}

const scales = { thousands: 3, millions: 6, billions: 9 }
const symbols = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CAD: 'CA$', AUD: 'A$', INR: '₹' }
const decimal = /^-?\d+(?:\.\d+)?$/
export const protectedField = (field) => /(?:^|_)(?:id|uuid|identifier|zip|postal_code)$/i.test(field) || /[a-z]Id$/.test(field)
export function defaultType(card, field) {
    const unit = card?.sourceUnits?.[field]
    if (unit) return unit === 'count' ? 'integer' : unit
    if (/(?:^|_)(?:pct|percentage|percent)(?:_|$)/i.test(field)) return 'percent'
    if (/(?:^|_)(?:count|counts|score|ratio|rate|flag|probability|rank|days|year)(?:_|$)/i.test(field)) return 'number'
    if (monetaryField(field)) return 'currency'
    if (field === card?.valueField && card?.unitHint) return card.unitHint
    return 'auto'
}

export function withUnits(card, snapshot) {
    return snapshot?.source?.units ? { ...card, sourceUnits: snapshot.source.units } : card
}

function formattedDecimal(text, type, options, detail, code) {
    const money = type === 'currency'
    const places = options.decimals ?? (money ? (code === 'JPY' ? 0 : 2) : undefined)
    let shift = 0
    if (!detail && (money || type === 'number' || type === 'integer')) {
        if (options.scale && options.scale !== 'auto') shift = scales[options.scale] || 0
        else if (money) {
            // Choose the scale after rounding, so 999,999.99 never becomes 1000k.
            const digits = rounded(text, 2).split('.')[0].replace(/\D/g, '').length
            shift = Math.min(12, Math.floor((digits - 1) / 3) * 3)
            if (
                shift &&
                shift < 12 &&
                rounded(text, options.decimals ?? 1, shift)
                    .replace(/^-/, '')
                    .startsWith('1,000')
            )
                shift += 3
        }
    }
    const precision = shift ? options.decimals ?? 1 : type === 'integer' ? 0 : places
    let value =
        precision === undefined ? text.replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ',')) : rounded(text, precision, shift)
    if (!detail && options.decimals === undefined && money) value = value.replace(/\.0+$/, '')
    const negative = value.startsWith('-')
    const prefix = money ? symbols[code] ?? code + ' ' : ''
    const suffix = type === 'percent' ? '%' : { 3: 'k', 6: 'm', 9: 'b', 12: 't' }[shift] || ''
    const label = prefix + value.replace(/^-/, '') + suffix
    return negative ? (options.accounting ? '(' + label + ')' : '-' + label) : label
}

function calendarDate(text, style) {
    if (!/^\d{4}-\d\d-\d\d(?:[T ].*)?$/.test(text)) return text
    const iso = text.slice(0, 10)
    const day = new Date(iso + 'T00:00:00Z')
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== iso) return text
    if (style === 'iso') return iso
    return day.toLocaleDateString(style === 'regional' ? undefined : 'en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        day: 'numeric',
        month: style === 'long' ? 'long' : 'short'
    })
}

export function displayValue(value, field = '', card, detail = false, row) {
    if (value == null || value === '' || typeof value === 'object') return formatValue(value, field)
    const text = String(value)
    if (protectedField(field)) return text
    const options = card?.formats?.[field] || {}
    const type = options.type || defaultType(card, field)
    if (type === 'date') return calendarDate(text, options.dateStyle)
    if (!decimal.test(text) || type === 'auto') return formatValue(value, field)
    const currency = row?.currency_iso_code ?? row?.currency_code ?? row?.currency
    const code = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : options.currency || 'USD'
    return formattedDecimal(text, type, options, detail, code)
}
export const exactMoney = (value, field) =>
    monetaryField(field) && decimal.test(String(value)) ? displayValue(value, field, null, true) : null
export const compactMoney = (value, field) => (monetaryField(field) && decimal.test(String(value)) ? displayValue(value, field) : null)

export function compareSourceValues(a, b) {
    const decimal = /^(-?)(\d+)(?:\.(\d+))?$/
    const x = decimal.exec(String(a)),
        y = decimal.exec(String(b))
    if (x && y) {
        const scale = Math.max((x[3] || '').length, (y[3] || '').length)
        const integer = (parts) => BigInt(parts[1] + parts[2] + (parts[3] || '').padEnd(scale, '0'))
        const left = integer(x),
            right = integer(y)
        return left > right ? 1 : left < right ? -1 : 0
    }
    return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true })
}

// A saved query can return one report with a text rendition and a typed table.
// Never infer rows from prose, or expand a packet hidden by a column projection.
export function reportTable(card, snapshot) {
    if (
        card.kind !== 'table' ||
        card.columns ||
        card.aggregateSql ||
        card.lookup ||
        card.rowsPath ||
        card.filterField ||
        snapshot?.rows?.length !== 1 ||
        snapshot.evidenceRows ||
        snapshot.source?.selection
    )
        return null
    const row = snapshot.rows[0]
    if (!row?.table_payload || Object.keys(row).some((key) => !['table_payload', 'ready_csv_report'].includes(key))) return null
    const table = objectValue(row.table_payload)
    const headers = table?.headers
    const cells = table?.complete_rows
    if (
        !Array.isArray(headers) ||
        !headers.length ||
        headers.length > 12 ||
        !Array.isArray(cells) ||
        cells.length > 10000 ||
        table.complete !== true ||
        (table.truncated != null && table.truncated !== false) ||
        (table.total_rows != null && Number(table.total_rows) !== cells.length)
    )
        return null
    const fields = headers.map((label) => {
        if (typeof label !== 'string' || label.length > 80) return ''
        const key = label.trim().toLowerCase().replace(/[ -]+/g, '_')
        return key === 'account' ? 'account_name' : key
    })
    // A report heading cannot grant a verified ID or enable an account action.
    if (
        new Set(fields).size !== fields.length ||
        fields.some(
            (key) =>
                !/^[a-z][a-z0-9_]*$/.test(key) ||
                ['constructor', 'prototype', 'account_id', 'original_record'].includes(key) ||
                key.endsWith('_markdown')
        )
    )
        return null
    if (
        !cells.every(
            (line) =>
                Array.isArray(line) &&
                line.length === fields.length &&
                line.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
        )
    )
        return null
    const total = Number(table.cohort_total_rows ?? cells.length)
    if (!Number.isSafeInteger(total) || total < cells.length) return null
    return { rows: cells.map((line) => Object.fromEntries(fields.map((key, i) => [key, line[i]]))), total }
}

export function inferRowGrain(card, rows) {
    if (typeof card?.grain === 'string' && card.grain.trim()) return card.grain.trim()
    const first = Array.isArray(rows) ? rows.find((r) => r && typeof r === 'object') : null
    if (!first) return 'records'
    const keys = Object.keys(first)
    if (keys.some((k) => /^(?:opportunity_id|opportunity_name)$/i.test(k))) return 'opportunities'
    if (keys.some((k) => /^(?:ticket_id|case_number)$/i.test(k))) return 'tickets'
    if (keys.some((k) => /^(?:account_id|account_name)$/i.test(k))) return 'accounts'
    return 'records'
}

const SELECTED_HIDDEN_KEYS = new Set([
    'account_id',
    'opportunity_id',
    'original_record',
    'table_payload',
    'ready_csv_report',
    'risk_quarter_payload',
    'deal_details',
    'inline_rows'
])
const SELECTED_DEAL_FIELDS = [
    'opportunity_name',
    'renewal_date',
    'close_date',
    'renewal_acv',
    'deal_acv',
    'current_account_acv',
    'risk_radar',
    'recorded_risk',
    'risk_signal_scope'
]
const SELECTED_PROSE_ORDER = [
    'meeting_notes',
    'notes',
    'summary',
    'description',
    'comments',
    'next_action',
    'next_step',
    'risk_drivers',
    'recorded_risk_drivers'
]
const SELECTED_PROSE_KEY_RE =
    /(?:^|_)(?:notes?|next_action|next_step|next_steps|summary|description|comments?|reason|risk_drivers|recorded_risk_drivers|brief|briefing)$/i

export function selectedRecordFields(row, card) {
    if (!row || typeof row !== 'object') return { title: 'Selected record', facts: [], prose: [] }
    const nonEmptyText = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '')
    const title =
        nonEmptyText(row.account_name) ||
        nonEmptyText(row.opportunity_name) ||
        nonEmptyText(row.name) ||
        nonEmptyText(row.title) ||
        nonEmptyText(row.subject) ||
        'Selected record'

    const proseMap = new Map()
    const factMap = new Map()
    const rowKeys = Object.keys(row)

    for (const key of rowKeys) {
        if (!Object.hasOwn(row, key)) continue
        if (SELECTED_HIDDEN_KEYS.has(key) || key.endsWith('_markdown')) continue
        const raw = row[key]
        if (raw === null || raw === undefined) continue
        if (typeof raw === 'object') continue
        if (typeof raw === 'string' && !raw.trim()) continue

        const isProse = typeof raw === 'string' && (SELECTED_PROSE_KEY_RE.test(key) || raw.length > 60 || raw.includes('\n'))
        if (isProse) {
            proseMap.set(key, raw)
            continue
        }
        if (key === 'account_name') continue
        factMap.set(key, raw)
    }

    if (
        proseMap.has('risk_drivers') &&
        proseMap.has('recorded_risk_drivers') &&
        proseMap.get('risk_drivers').trim() === proseMap.get('recorded_risk_drivers').trim()
    ) {
        proseMap.delete('recorded_risk_drivers')
    }

    const orderedProseKeys = [
        ...SELECTED_PROSE_ORDER.filter((k) => proseMap.has(k)),
        ...rowKeys.filter((k) => proseMap.has(k) && !SELECTED_PROSE_ORDER.includes(k))
    ]
    const prose = orderedProseKeys.map((key) => ({
        key,
        label: fieldLabel(key),
        value: String(proseMap.get(key))
    }))

    const orderedFactKeys = [
        ...SELECTED_DEAL_FIELDS.filter((k) => factMap.has(k)),
        ...rowKeys.filter((k) => factMap.has(k) && !SELECTED_DEAL_FIELDS.includes(k))
    ]
    const facts = orderedFactKeys.map((key) => ({
        key,
        label: fieldLabel(key),
        value: displayValue(row[key], key, card, true, row)
    }))

    return { title, facts, prose }
}

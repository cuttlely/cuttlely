import { measureInputRows } from './cachedViews'
import { extractAuthorizedRows, humanColumns, reportTable } from './presentation'

const FACET_DEFS = [
    { key: 'tier', label: 'Tier / Risk', aliases: ['risk_tier', 'tier', 'risk_radar', 'recorded_risk'] },
    { key: 'theater', label: 'Theater', aliases: ['theater', 'region'] },
    { key: 'segment', label: 'Segment', aliases: ['segment', 'account_segment'] },
    { key: 'owner', label: 'Owner', aliases: ['account_owner', 'owner', 'ae'] }
]

const MAX_FACETS = 4
const MAX_FACET_OPTIONS = 100

function isPlainRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function scalarValue(value) {
    if (value === null || value === undefined || typeof value === 'object') return ''
    return String(value).trim()
}

function rowFacetValue(row, aliases) {
    for (const alias of aliases) {
        if (Object.hasOwn(row, alias)) {
            const text = scalarValue(row[alias])
            if (text) return text
        }
    }
    return ''
}

function visibleScalarKeys(card, rows, explicitColumns) {
    if (Array.isArray(explicitColumns) && explicitColumns.length > 0) return explicitColumns
    if (card?.kind === 'table') {
        const cols = humanColumns(rows, card.columns)
        if (cols.length > 0) return cols
    }
    const chartKeys = [card?.labelField, card?.seriesField, card?.valueField, ...(Array.isArray(card?.columns) ? card.columns : [])].filter(
        Boolean
    )
    if (chartKeys.length > 0) return [...new Set(chartKeys)]
    return humanColumns(rows)
}

function rowMatchesQuery(row, normalizedQuery, visibleKeys) {
    if (!normalizedQuery) return true
    const keys = Array.isArray(visibleKeys) && visibleKeys.length > 0 ? visibleKeys : Object.keys(row || {})
    for (const key of keys) {
        if (key === 'account_id' || key.endsWith('_id') || key.endsWith('_markdown')) continue
        if (!Object.hasOwn(row || {}, key)) continue
        const value = row[key]
        if (value === null || value === undefined || typeof value === 'object') continue
        if (String(value).toLowerCase().includes(normalizedQuery)) return true
    }
    return false
}

function rowMatchesFacets(row, activeFacets) {
    for (const [facetKey, selected] of activeFacets) {
        const def = FACET_DEFS.find((item) => item.key === facetKey)
        if (!def) continue
        if (rowFacetValue(row, def.aliases) !== selected) return false
    }
    return true
}

function parseArrayField(value) {
    if (Array.isArray(value)) return { list: value, wasString: false }
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value)
            if (Array.isArray(parsed)) return { list: parsed, wasString: true }
        } catch {
            return null
        }
    }
    return null
}

function parseObjectField(value) {
    if (isPlainRecord(value)) return { obj: value, wasString: false }
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value)
            if (isPlainRecord(parsed)) return { obj: parsed, wasString: true }
        } catch {
            return null
        }
    }
    return null
}

function filterEnvelopeRows(rows, card, normalizedQuery, activeFacets) {
    let sawEnvelope = false
    const filteredOuter = []
    for (const row of rows) {
        if (!isPlainRecord(row)) continue
        let rowHasEnvelope = false
        let rowMatchedCount = 0
        const nextRow = { ...row }

        for (const directKey of ['deal_details', 'inline_rows']) {
            const parsed = parseArrayField(row[directKey])
            if (!parsed) continue
            rowHasEnvelope = true
            sawEnvelope = true
            const nestedCols = visibleScalarKeys(card, parsed.list)
            const kept = parsed.list.filter(
                (entry) =>
                    isPlainRecord(entry) && rowMatchesQuery(entry, normalizedQuery, nestedCols) && rowMatchesFacets(entry, activeFacets)
            )
            rowMatchedCount += kept.length
            nextRow[directKey] = parsed.wasString ? JSON.stringify(kept) : kept
        }

        for (const [objKey, arrKey] of [
            ['risk_quarter_payload', 'inline_rows'],
            ['realized_churn_date_range_ranking_payload', 'events']
        ]) {
            const parsedObj = parseObjectField(row[objKey])
            if (!parsedObj || !Array.isArray(parsedObj.obj[arrKey])) continue
            rowHasEnvelope = true
            sawEnvelope = true
            const nestedCols = visibleScalarKeys(card, parsedObj.obj[arrKey])
            const kept = parsedObj.obj[arrKey].filter(
                (entry) =>
                    isPlainRecord(entry) && rowMatchesQuery(entry, normalizedQuery, nestedCols) && rowMatchesFacets(entry, activeFacets)
            )
            rowMatchedCount += kept.length
            const nextObj = { ...parsedObj.obj, [arrKey]: kept }
            nextRow[objKey] = parsedObj.wasString ? JSON.stringify(nextObj) : nextObj
        }

        if (rowHasEnvelope) {
            if (rowMatchedCount > 0) filteredOuter.push(nextRow)
        }
    }
    return { sawEnvelope, rows: filteredOuter }
}

export function detectGlobalFacets(cards, snapshot) {
    if (!Array.isArray(cards) || !snapshot?.cards) return []
    const buckets = new Map(FACET_DEFS.map((def) => [def.key, new Set()]))
    for (const card of cards) {
        if (card.kind === 'metric') continue
        const cardSnapshot = snapshot.cards.find((entry) => entry.cardId === card.id)
        if (!cardSnapshot) continue
        const { rows } = extractAuthorizedRows(card, cardSnapshot)
        for (const row of rows) {
            for (const def of FACET_DEFS) {
                const value = rowFacetValue(row, def.aliases)
                if (value) buckets.get(def.key).add(value)
            }
        }
    }
    const detected = []
    for (const def of FACET_DEFS) {
        const values = Array.from(buckets.get(def.key)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        if (values.length >= 2) {
            detected.push({ key: def.key, label: def.label, aliases: def.aliases, options: values.slice(0, MAX_FACET_OPTIONS) })
        }
        if (detected.length >= MAX_FACETS) break
    }
    return detected
}

export function hasActiveGlobalFilter(filterState) {
    if (!filterState) return false
    if (typeof filterState.query === 'string' && filterState.query.trim()) return true
    return Object.values(filterState.facets || {}).some((value) => typeof value === 'string' && value.trim() !== '')
}

export function applyGlobalFilter(card, cardSnapshot, filterState) {
    if (!card || !cardSnapshot || !hasActiveGlobalFilter(filterState)) return cardSnapshot
    if (card.kind === 'metric') return cardSnapshot

    const normalizedQuery = typeof filterState.query === 'string' ? filterState.query.trim().toLowerCase() : ''
    const activeFacets = Object.entries(filterState.facets || {}).filter(([, value]) => typeof value === 'string' && value.trim() !== '')

    if (card.kind === 'table') {
        const report = reportTable(card, cardSnapshot)
        if (report) {
            const rawRow = cardSnapshot.rows[0]
            const payload = typeof rawRow.table_payload === 'string' ? JSON.parse(rawRow.table_payload) : rawRow.table_payload
            const visibleCols = visibleScalarKeys(card, report.rows, card.columns?.length ? card.columns : report.columns)
            const keepIndices = []
            report.rows.forEach((row, index) => {
                if (rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)) keepIndices.push(index)
            })
            const nextCompleteRows = keepIndices.map((idx) => payload.complete_rows[idx])
            const nextPayload = {
                ...payload,
                complete_rows: nextCompleteRows,
                total_rows: nextCompleteRows.length
            }
            return {
                ...cardSnapshot,
                rows: [
                    {
                        ...rawRow,
                        table_payload: typeof rawRow.table_payload === 'string' ? JSON.stringify(nextPayload) : nextPayload
                    }
                ]
            }
        }
        const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
        const envelopeRows = filterEnvelopeRows(displayedRows, card, normalizedQuery, activeFacets)
        const visibleCols = visibleScalarKeys(card, displayedRows)
        let filteredRows = envelopeRows.sawEnvelope
            ? envelopeRows.rows
            : displayedRows.filter((row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets))

        let filteredEvidence
        if (Array.isArray(cardSnapshot.evidenceRows)) {
            if (card.aggregateSql) {
                filteredEvidence = measureInputRows(cardSnapshot, filteredRows)
            } else if (!envelopeRows.sawEnvelope && card.rowsPath && extractAuthorizedRows(card, cardSnapshot).kind === 'envelope') {
                // Harness rowsPath summary tables display the projected summary rows, while the
                // authorized rows (facets, counts, evidence) are nested records such as deal_details
                // inside evidenceRows. Filter those nested records and show them in the table so the
                // displayed rows, filtered CSV, evidence and match count all describe the same rows.
                const envEv = filterEnvelopeRows(cardSnapshot.evidenceRows, card, normalizedQuery, activeFacets)
                filteredEvidence = envEv.sawEnvelope
                    ? envEv.rows
                    : cardSnapshot.evidenceRows.filter(
                          (row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)
                      )
                filteredRows = envEv.sawEnvelope
                    ? extractAuthorizedRows(card, { ...cardSnapshot, rows: [], evidenceRows: filteredEvidence }).rows.filter(isPlainRecord)
                    : filteredRows
                if (envEv.sawEnvelope && filteredEvidence.length === 0) filteredRows = []
            } else {
                const envEv = filterEnvelopeRows(cardSnapshot.evidenceRows, card, normalizedQuery, activeFacets)
                filteredEvidence = envEv.sawEnvelope
                    ? envEv.rows
                    : cardSnapshot.evidenceRows.filter(
                          (row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)
                      )
            }
        }
        return {
            ...cardSnapshot,
            rows: filteredRows,
            ...(filteredEvidence !== undefined ? { evidenceRows: filteredEvidence } : {})
        }
    }

    // Non-metric charts: filter recognized envelopes or visible chart rows
    const rows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    if (!rows.length) return cardSnapshot
    const envelopeRows = filterEnvelopeRows(rows, card, normalizedQuery, activeFacets)
    if (envelopeRows.sawEnvelope) return { ...cardSnapshot, rows: envelopeRows.rows }

    const visibleCols = visibleScalarKeys(card, rows)
    const applicableFacets = activeFacets.filter(([facetKey]) => {
        const def = FACET_DEFS.find((item) => item.key === facetKey)
        return def && rows.some((row) => rowFacetValue(row, def.aliases) !== '')
    })
    if (!applicableFacets.length && !normalizedQuery) return cardSnapshot
    const filteredRows = rows.filter((row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, applicableFacets))
    return { ...cardSnapshot, rows: filteredRows }
}

export function countGlobalTableMatches(cards, getBaseSnapshot, filterState) {
    let totalRows = 0
    let matchedRows = 0
    const active = hasActiveGlobalFilter(filterState)
    for (const card of Array.isArray(cards) ? cards : []) {
        if (card.kind !== 'table') continue
        const baseSnapshot = getBaseSnapshot(card)
        if (!baseSnapshot) continue
        const filteredSnapshot = active ? applyGlobalFilter(card, baseSnapshot, filterState) : baseSnapshot
        totalRows += extractAuthorizedRows(card, baseSnapshot).rows.length
        matchedRows += extractAuthorizedRows(card, filteredSnapshot).rows.length
    }
    return { matchedRows, totalRows }
}

import { extractAuthorizedRows, humanColumns, reportTable } from './presentation'

const FACET_DEFS = [
    { key: 'tier', label: 'Tier / Risk', aliases: ['risk_tier', 'tier', 'risk_radar', 'recorded_risk'] },
    { key: 'theater', label: 'Theater', aliases: ['theater', 'region'] },
    { key: 'segment', label: 'Segment', aliases: ['segment', 'account_segment'] },
    { key: 'owner', label: 'Owner', aliases: ['account_owner', 'owner', 'ae'] }
]

const MAX_FACETS = 4
const MAX_FACET_OPTIONS = 100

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
        const visibleCols = visibleScalarKeys(card, displayedRows)
        const filteredRows = displayedRows.filter(
            (row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)
        )
        const filteredEvidence = Array.isArray(cardSnapshot.evidenceRows)
            ? cardSnapshot.evidenceRows.filter(
                  (row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)
              )
            : undefined
        return {
            ...cardSnapshot,
            rows: filteredRows,
            ...(filteredEvidence !== undefined ? { evidenceRows: filteredEvidence } : {})
        }
    }

    // Non-metric charts: filter only when rows carry the active facet column(s) or when query is set on visible chart fields
    const rows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    if (!rows.length) return cardSnapshot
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

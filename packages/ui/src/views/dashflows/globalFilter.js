import { measureInputRows } from './cachedViews'
import { extractAuthorizedRows, humanColumns, reportTable, rowLabel } from './presentation'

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

// Nested envelope records (deal_details, inline_rows, events) have their own schema; a rowsPath
// summary table's card.columns describe the summary rows, so only apply them when they exist there.
function nestedVisibleKeys(rows) {
    return humanColumns(rows)
}

// Columns searched in nested envelope records. A table with explicit columns displays those columns
// of its nested records, so its evidence search uses them (including columns past the 12th);
// otherwise the nested records' own visible columns are searched.
function nestedSearchKeys(card, rows, nestedColumns) {
    if (card?.kind === 'table' && nestedColumns === true && Array.isArray(card.columns) && card.columns.length > 0) return card.columns
    if (card?.kind !== 'table' && nestedColumns === true) {
        const keys = chartDisplayedKeys(card)
        if (keys.length > 0) return keys
    }
    return nestedVisibleKeys(rows)
}

// A rowsPath card whose displayed rows are the nested envelope records themselves (not a summary or
// projection) shows those records through its explicit columns, so nested evidence search uses them.
function displaysNestedRecords(card, cardSnapshot, displayedRows) {
    if (!card || card.aggregateSql || !card.rowsPath) return false
    if (card.kind === 'table' && (!Array.isArray(card.columns) || card.columns.length === 0)) return false
    if (displayedRows.length === 0 || displayedRows.some(carriesEnvelope)) return false
    if (!Array.isArray(cardSnapshot.evidenceRows) || !cardSnapshot.evidenceRows.some(carriesEnvelope)) return false
    // Compare serialized signatures through a set so the check stays linear in the row counts.
    const nested = new Set(nestedEvidenceRecords(cardSnapshot.evidenceRows).map((entry) => JSON.stringify(entry)))
    return displayedRows.every((row) => nested.has(JSON.stringify(row)))
}

function rowMatchesQuery(row, normalizedQuery, visibleKeys) {
    if (!normalizedQuery) return true
    const visible = Array.isArray(visibleKeys) && visibleKeys.length > 0
    const keys = visible ? visibleKeys : Object.keys(row || {})
    for (const key of keys) {
        // account_id is always hidden. Other *_id fields (such as a displayed ticket_id) are searchable
        // when the table shows them; without a known visible schema they stay treated as internal.
        if (key === 'account_id' || key.endsWith('_markdown')) continue
        if (!visible && key.endsWith('_id')) continue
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

// keepOuterMatches: also keep an outer row whose own visible columns match the search, or whose own
// facet values satisfy the active facets it carries, even when none of its nested records match.
// extraNestedKeys: fields the card displays from nested records beyond the 12 columns humanColumns
// lists (for example a chart valueField past the 12th column), so nested search sees them too.
function filterEnvelopeRows(
    rows,
    card,
    normalizedQuery,
    activeFacets,
    keepOuterMatches = false,
    extraNestedKeys = [],
    nestedColumns = false
) {
    let sawEnvelope = false
    const filteredOuter = []
    const outerCols = visibleScalarKeys(card, rows)
    // Facets carried anywhere in this table (enclosing rows or their nested records). A plain row in a
    // mixed table must satisfy every such active facet, even when the plain row lacks that field.
    const tableFacets = facetsPresentIn(tableFacetRows(rows), activeFacets)
    for (const row of rows) {
        if (!isPlainRecord(row)) continue
        let rowHasEnvelope = false
        let rowMatchedCount = 0
        const nextRow = { ...row }
        const facetOnlyRow = { ...row }
        const nestedRecords = []
        // A facet that the nested records do not carry (such as a region on the enclosing row) is
        // decided by the enclosing row instead of excluding every nested record.
        // Facet applicability is computed once per nested list (after that list's records join
        // nestedRecords), not once per nested record, so large envelopes stay linear.
        let nestedChecked = activeFacets
        let outerOnlyFacets = []
        const prepareNestedFacets = () => {
            const nestedFacets = facetsPresentIn(nestedRecords, activeFacets)
            outerOnlyFacets = facetsPresentIn([row], activeFacets).filter(([key]) => !nestedFacets.some(([nested]) => nested === key))
            nestedChecked = activeFacets.filter(([key]) => !outerOnlyFacets.some(([outer]) => outer === key))
        }
        const nestedFacetsMatch = (entry) => rowMatchesFacets(entry, nestedChecked) && rowMatchesFacets(row, outerOnlyFacets)
        const nestedFacetKept = (list) => {
            const nestedFacets = facetsPresentIn(list.filter(isPlainRecord), activeFacets)
            return list.filter((entry) => isPlainRecord(entry) && rowMatchesFacets(entry, nestedFacets))
        }

        for (const directKey of ['deal_details', 'inline_rows']) {
            const parsed = parseArrayField(row[directKey])
            if (!parsed) continue
            rowHasEnvelope = true
            sawEnvelope = true
            nestedRecords.push(...parsed.list.filter(isPlainRecord))
            prepareNestedFacets()
            const nestedCols = [...new Set([...nestedSearchKeys(card, parsed.list, nestedColumns), ...extraNestedKeys])]
            const kept = parsed.list.filter(
                (entry) => isPlainRecord(entry) && rowMatchesQuery(entry, normalizedQuery, nestedCols) && nestedFacetsMatch(entry)
            )
            rowMatchedCount += kept.length
            nextRow[directKey] = parsed.wasString ? JSON.stringify(kept) : kept
            const facetKept = nestedFacetKept(parsed.list)
            facetOnlyRow[directKey] = parsed.wasString ? JSON.stringify(facetKept) : facetKept
        }

        for (const [objKey, arrKey] of [
            ['risk_quarter_payload', 'inline_rows'],
            ['realized_churn_date_range_ranking_payload', 'events']
        ]) {
            const parsedObj = parseObjectField(row[objKey])
            const parsedList = parsedObj ? parseArrayField(parsedObj.obj[arrKey]) : null
            if (!parsedList) continue
            const nestedList = parsedList.list
            rowHasEnvelope = true
            sawEnvelope = true
            nestedRecords.push(...nestedList.filter(isPlainRecord))
            prepareNestedFacets()
            const nestedCols = [...new Set([...nestedSearchKeys(card, nestedList, nestedColumns), ...extraNestedKeys])]
            const kept = nestedList.filter(
                (entry) => isPlainRecord(entry) && rowMatchesQuery(entry, normalizedQuery, nestedCols) && nestedFacetsMatch(entry)
            )
            rowMatchedCount += kept.length
            const nextObj = { ...parsedObj.obj, [arrKey]: parsedList.wasString ? JSON.stringify(kept) : kept }
            nextRow[objKey] = parsedObj.wasString ? JSON.stringify(nextObj) : nextObj
            const facetKept = nestedFacetKept(nestedList)
            const facetObj = { ...parsedObj.obj, [arrKey]: parsedList.wasString ? JSON.stringify(facetKept) : facetKept }
            facetOnlyRow[objKey] = parsedObj.wasString ? JSON.stringify(facetObj) : facetObj
        }

        if (!rowHasEnvelope) {
            // Mixed tables: rows without nested records match on their own visible columns and, like flat
            // tables, must satisfy every active facet exactly, even when no row of this table carries it
            // (the facet options can come from another card). Charts keep ignoring unrelated facets.
            const plainFacets = card?.kind === 'table' ? activeFacets : tableFacets
            if (rowMatchesQuery(row, normalizedQuery, outerCols) && rowMatchesFacets(row, plainFacets)) filteredOuter.push(row)
        } else {
            if (rowMatchedCount > 0) {
                filteredOuter.push(nextRow)
            } else if (
                keepOuterMatches &&
                (normalizedQuery || facetsPresentIn([row], activeFacets).length > 0) &&
                outerRowMatches(row, normalizedQuery, activeFacets, outerCols)
            ) {
                // The outer row matched the search itself: keep it with its nested records narrowed only by facets.
                // A facet that only the nested records carry must still be satisfied by one of them.
                // Every active facet the table carries that the outer row does not decide itself must be
                // satisfied by one of its nested records, even when those records lack the facet field
                // (for example account_owner: null).
                const nestedRequiredFacets = tableFacets.filter(
                    ([key]) => !facetsPresentIn([row], activeFacets).some(([shown]) => shown === key)
                )
                if (nestedRequiredFacets.length === 0 || nestedRecords.some((entry) => rowMatchesFacets(entry, nestedRequiredFacets))) {
                    filteredOuter.push(facetOnlyRow)
                }
            }
        }
    }
    return { sawEnvelope, rows: filteredOuter }
}

function outerRowMatches(row, normalizedQuery, activeFacets, outerCols) {
    return rowMatchesQuery(row, normalizedQuery, outerCols) && rowMatchesFacets(row, facetsPresentIn([row], activeFacets))
}

function facetsPresentIn(rows, activeFacets) {
    return activeFacets.filter(([facetKey]) => {
        const def = FACET_DEFS.find((item) => item.key === facetKey)
        return def && rows.some((row) => isPlainRecord(row) && rowFacetValue(row, def.aliases) !== '')
    })
}

function sameRowSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((row, index) => JSON.stringify(row) === JSON.stringify(b[index]))
}

// Supporting inputs of the retained aggregate rows (whole input set for ungrouped totals).
function aggregateScopeInputs(cardSnapshot, keptRows) {
    if (typeof cardSnapshot.source?.groupBy === 'string') return measureInputRows(cardSnapshot, keptRows)
    return keptRows.length > 0 && Array.isArray(cardSnapshot.evidenceRows) ? cardSnapshot.evidenceRows : []
}

export function detectGlobalFacets(cards, snapshot) {
    if (!Array.isArray(cards) || !snapshot?.cards) return []
    const buckets = new Map(FACET_DEFS.map((def) => [def.key, new Set()]))
    for (const card of cards) {
        if (card.kind === 'metric') continue
        const cardSnapshot = snapshot.cards.find((entry) => entry.cardId === card.id)
        if (!cardSnapshot) continue
        const { rows: extracted } = extractAuthorizedRows(card, cardSnapshot)
        // Envelope rows expose nested records through extractAuthorizedRows; the enclosing displayed
        // rows (and report rows) can carry facet values such as region that the nested records lack.
        const displayed = reportTable(card, cardSnapshot)?.rows || (Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : [])
        // rowsPath projections, summaries and cards that display nested envelope records decide a facet
        // on the enclosing evidence rows only when neither the displayed rows nor the nested records
        // carry it. Offer enclosing-row values only for those facets, matching filtering, so the
        // dropdown never lists a value that would empty the card.
        const evidence = Array.isArray(cardSnapshot.evidenceRows) ? cardSnapshot.evidenceRows.filter(isPlainRecord) : []
        const projection = evidence.length > 0 && isRowsPathProjection(card, cardSnapshot, displayed)
        const envelopeBacked =
            evidence.length > 0 &&
            (isDirectNestedEnvelope(card, cardSnapshot, displayed) ||
                isRowsPathSummary(card, cardSnapshot, displayed, displayed.some(carriesEnvelope)))
        const usesEnclosing = projection || envelopeBacked
        // Plain projection evidence rows are the enclosing rows themselves, so only the displayed
        // projection rows count as primary there.
        const primary = projection
            ? displayed.filter(isPlainRecord)
            : envelopeBacked
            ? [...displayed.filter(isPlainRecord), ...nestedEvidenceRecords(evidence)]
            : [...extracted, ...displayed]
        const primaryFacets = usesEnclosing
            ? new Set(
                  facetsPresentIn(
                      primary,
                      FACET_DEFS.map((def) => [def.key, 'x'])
                  ).map(([key]) => key)
              )
            : null
        const enclosing = usesEnclosing ? evidence.filter((row) => !primary.some((entry) => entry === row)) : []
        const addRows = (rows, skipCarried) => {
            for (const row of rows) {
                if (!isPlainRecord(row)) continue
                for (const def of FACET_DEFS) {
                    if (skipCarried && primaryFacets.has(def.key)) continue
                    const value = rowFacetValue(row, def.aliases)
                    if (value) buckets.get(def.key).add(value)
                }
            }
        }
        addRows(primary, false)
        addRows(enclosing, true)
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
        const nestedColumns = displaysNestedRecords(card, cardSnapshot, displayedRows)
        const envelopeRows = filterEnvelopeRows(displayedRows, card, normalizedQuery, activeFacets, true, [], nestedColumns)
        const visibleCols = visibleScalarKeys(card, displayedRows)
        const displayedFacets = facetsPresentIn(displayedRows, activeFacets)
        let filteredRows = envelopeRows.sawEnvelope
            ? envelopeRows.rows
            : displayedRows.filter((row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets))

        let filteredEvidence
        if (Array.isArray(cardSnapshot.evidenceRows)) {
            if (card.aggregateSql) {
                const aggregate = filterAggregateCard(card, cardSnapshot, normalizedQuery, activeFacets)
                filteredRows = aggregate.rows
                filteredEvidence = aggregate.evidenceRows
            } else if (isRowsPathProjection(card, cardSnapshot, displayedRows)) {
                // rowsPath projections backed by plain enclosing account evidence rows.
                const projection = filterRowsPathProjection(card, cardSnapshot, normalizedQuery, activeFacets)
                filteredRows = projection.rows
                filteredEvidence = projection.evidenceRows
            } else if (isRowsPathSummary(card, cardSnapshot, displayedRows, envelopeRows.sawEnvelope)) {
                // Harness rowsPath summary tables show projected summary rows backed by nested evidence.
                const summary = filterRowsPathSummary(card, cardSnapshot, normalizedQuery, activeFacets)
                filteredRows = summary.rows
                filteredEvidence = summary.evidenceRows
            } else if (isDirectNestedEnvelope(card, cardSnapshot, displayedRows)) {
                // rowsPath tables that display the nested envelope records themselves follow the
                // enclosing-evidence facet rules, and their evidence keeps exactly the shown records.
                const direct = filterDirectNestedEnvelope(card, cardSnapshot, normalizedQuery, activeFacets)
                filteredRows = direct.rows
                filteredEvidence = direct.evidenceRows
            } else {
                const envEv = filterEnvelopeRows(
                    cardSnapshot.evidenceRows,
                    card,
                    normalizedQuery,
                    activeFacets,
                    envelopeRows.sawEnvelope,
                    [],
                    nestedColumns
                )
                filteredEvidence = envEv.sawEnvelope
                    ? envEv.rows
                    : cardSnapshot.evidenceRows.filter(
                          (row) => rowMatchesQuery(row, normalizedQuery, visibleCols) && rowMatchesFacets(row, activeFacets)
                      )
            }
        }
        // An empty filtered table never keeps inspectable evidence.
        const displayedCount = reportTable(card, { ...cardSnapshot, rows: filteredRows })?.rows.length ?? filteredRows.length
        if (displayedCount === 0 && Array.isArray(cardSnapshot.evidenceRows)) filteredEvidence = []
        return {
            ...cardSnapshot,
            rows: filteredRows,
            ...(filteredEvidence !== undefined ? { evidenceRows: filteredEvidence } : {})
        }
    }

    // Non-metric charts: filter recognized envelopes or visible chart rows
    const rows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    if (!rows.length) {
        return Array.isArray(cardSnapshot.evidenceRows) ? { ...cardSnapshot, rows: [], evidenceRows: [] } : cardSnapshot
    }
    if (card.aggregateSql && Array.isArray(cardSnapshot.evidenceRows)) {
        // Aggregate charts follow exactly the same rules as aggregate tables, including facets and
        // search text that only the aggregate's input rows carry.
        const aggregate = filterAggregateCard(card, cardSnapshot, normalizedQuery, activeFacets)
        const evidenceRows = aggregate.rows.length === 0 ? [] : aggregate.evidenceRows
        return { ...cardSnapshot, rows: aggregate.rows, evidenceRows }
    }
    if (isRowsPathProjection(card, cardSnapshot, rows)) {
        // rowsPath projection charts follow the same enclosing-evidence rules as projection tables.
        const projection = filterRowsPathProjection(card, cardSnapshot, normalizedQuery, activeFacets)
        return { ...cardSnapshot, rows: projection.rows, evidenceRows: projection.evidenceRows }
    }
    if (isRowsPathSummary(card, cardSnapshot, rows, rows.some(carriesEnvelope))) {
        // rowsPath summary charts follow exactly the same rules as rowsPath summary tables.
        const summary = filterRowsPathSummary(card, cardSnapshot, normalizedQuery, activeFacets)
        return { ...cardSnapshot, rows: summary.rows, evidenceRows: summary.evidenceRows }
    }
    if (isDirectNestedEnvelope(card, cardSnapshot, rows)) {
        // rowsPath charts that display the nested envelope records themselves follow the same rules as
        // those tables, and search their evidence only on the displayed chart fields.
        const direct = filterDirectNestedEnvelope(card, cardSnapshot, normalizedQuery, activeFacets)
        return { ...cardSnapshot, rows: direct.rows, evidenceRows: direct.evidenceRows }
    }
    // Like the flat chart path, an envelope chart ignores active facets that neither its enclosing
    // rows nor their nested records carry, instead of dropping every bar.
    const chartFacets = facetsPresentIn(tableFacetRows(rows), activeFacets)
    // No search and no active facet applies to this chart: keep every bar, including envelope rows
    // whose nested list is empty ([] or "[]"), exactly like the flat chart path.
    if (!normalizedQuery && chartFacets.length === 0) return cardSnapshot
    const envelopeRows = filterEnvelopeRows(rows, card, normalizedQuery, chartFacets)
    if (envelopeRows.sawEnvelope) {
        // Keep chart rows whose own displayed label or visible fields match the search (and whose own
        // facet values match), even when none of their nested records contain the search text.
        const outerCols = visibleScalarKeys(card, rows)
        const copies = [...envelopeRows.rows]
        const result = []
        for (const row of rows) {
            if (!isPlainRecord(row)) continue
            const index = copies.findIndex((candidate) => sameOuter(candidate, row))
            if (index >= 0) {
                result.push(copies.splice(index, 1)[0])
                continue
            }
            if (!carriesEnvelope(row)) continue
            const outerMatch =
                (normalizedQuery || facetsPresentIn([row], chartFacets).length > 0) &&
                (rowMatchesQuery(row, normalizedQuery, outerCols) || chartLabelMatchesQuery(card, row, normalizedQuery)) &&
                rowMatchesFacets(row, facetsPresentIn([row], chartFacets))
            if (outerMatch && outerEnvelopeFacetsOk(row, chartFacets, chartFacets)) result.push(facetNarrowedCopy(row, activeFacets))
        }
        return { ...cardSnapshot, rows: result, ...chartEvidence(card, cardSnapshot, normalizedQuery, chartFacets, result) }
    }

    const visibleCols = visibleScalarKeys(card, rows)
    const applicableFacets = activeFacets.filter(([facetKey]) => {
        const def = FACET_DEFS.find((item) => item.key === facetKey)
        return def && rows.some((row) => rowFacetValue(row, def.aliases) !== '')
    })
    if (!applicableFacets.length && !normalizedQuery) return cardSnapshot
    const filteredRows = rows.filter(
        (row) =>
            (rowMatchesQuery(row, normalizedQuery, visibleCols) || chartLabelMatchesQuery(card, row, normalizedQuery)) &&
            rowMatchesFacets(row, applicableFacets)
    )
    return { ...cardSnapshot, rows: filteredRows, ...chartEvidence(card, cardSnapshot, normalizedQuery, activeFacets, filteredRows) }
}

// ONE shared rule set for aggregate (aggregateSql) tables and charts backed by input evidenceRows.
function filterAggregateCard(card, cardSnapshot, normalizedQuery, activeFacets) {
    const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    const visibleCols = visibleScalarKeys(card, displayedRows)
    const displayedFacets = facetsPresentIn(displayedRows, activeFacets)
    const isChart = card.kind !== 'table'
    const matchesSearch = (row) =>
        rowMatchesQuery(row, normalizedQuery, visibleCols) || (isChart && chartLabelMatchesQuery(card, row, normalizedQuery))
    let filteredRows = displayedRows.filter((row) => matchesSearch(row) && rowMatchesFacets(row, displayedFacets))
    let filteredEvidence
    const evidence = cardSnapshot.evidenceRows.filter(isPlainRecord)
    const evidenceFacets = facetsPresentIn(evidence, activeFacets)
    const evidenceOnlyFacets = evidenceFacets.filter(([key]) => !displayedFacets.some(([shown]) => shown === key))
    const evidenceCols = nestedVisibleKeys(evidence)
    const evidenceDirect = evidence.filter(
        (row) => rowMatchesQuery(row, normalizedQuery, evidenceCols) && rowMatchesFacets(row, evidenceFacets)
    )
    const displayedMatched = filteredRows.some((row) => matchesSearch(row))
    const queryOnlyInEvidence = Boolean(normalizedQuery) && !displayedMatched && evidenceDirect.length > 0
    if (evidenceOnlyFacets.length > 0 || queryOnlyInEvidence) {
        // Owner/tier/... facets (or search text) that only exist on the aggregate's input rows:
        // keep the displayed aggregate rows whose groups still have matching input rows.
        // When the search text matches the displayed aggregate rows themselves, it selects
        // groups; the supporting inputs are then narrowed only by the active facets.
        const queryOnDisplayed = Boolean(normalizedQuery) && displayedMatched
        filteredEvidence = queryOnDisplayed ? evidence.filter((row) => rowMatchesFacets(row, evidenceFacets)) : evidenceDirect
        const groupBy = cardSnapshot.source?.groupBy
        if (typeof groupBy === 'string') {
            const groups = new Set(filteredEvidence.filter((row) => Object.hasOwn(row, groupBy)).map((row) => String(row[groupBy])))
            const displayedBase = queryOnlyInEvidence ? displayedRows.filter((row) => rowMatchesFacets(row, displayedFacets)) : filteredRows
            filteredRows = displayedBase.filter((row) => Object.hasOwn(row, groupBy) && groups.has(String(row[groupBy])))
            // Supporting inputs stay in the same scope as the retained aggregate rows.
            filteredEvidence = aggregateScopeInputs(cardSnapshot, filteredRows)
        } else if (filteredEvidence.length === 0) {
            filteredRows = []
        } else {
            // An ungrouped total is backed by the whole input set: when matching inputs
            // exist, keep the total (limited only by facets shown on it).
            if (filteredRows.length === 0) filteredRows = displayedRows.filter((row) => rowMatchesFacets(row, displayedFacets))
            filteredEvidence = aggregateScopeInputs(cardSnapshot, filteredRows)
        }
    } else {
        filteredEvidence = aggregateScopeInputs(cardSnapshot, filteredRows)
    }
    return { rows: filteredRows, evidenceRows: filteredEvidence }
}

// Harness rowsPath cards whose displayed rows are a projection (for example daily_rows) that drops the
// account identity, backed by plain enclosing source rows in evidenceRows (extractAuthorizedRows then
// falls back to those enclosing rows). Summary projections backed by nested envelopes are excluded.
function isRowsPathProjection(card, cardSnapshot, displayedRows) {
    if (card.aggregateSql || !card.rowsPath || !Array.isArray(cardSnapshot.evidenceRows)) return false
    // An empty nested list ([] or "[]") carries no records, so it does not make a row an envelope,
    // matching extractAuthorizedRows. A daily-usage projection whose enclosing rows have
    // deal_details: [] still follows the enclosing-evidence rules.
    if (displayedRows.some(carriesNestedRecords) || cardSnapshot.evidenceRows.some(carriesNestedRecords)) return false
    const evidencePlain = cardSnapshot.evidenceRows.filter(isPlainRecord)
    if (evidencePlain.length === 0) return false
    // Detect by rowsPath plus plain enclosing evidence, not by whether the projected rows carry an
    // account identity, so projections that keep account_name still follow the enclosing-evidence rules.
    return !sameRowSet(displayedRows, evidencePlain)
}

// ONE shared rule set for rowsPath projection tables and charts backed by enclosing evidence rows.
// Facets carried by the displayed projection rows narrow those rows. Facets the displayed rows do not
// carry are decided by the enclosing evidence rows: the projection is kept when an enclosing row
// matches and emptied otherwise. Facets carried nowhere on this card are ignored by charts and, like
// flat tables, empty tables. Search matches only the visible projected columns; hidden fields on the enclosing
// evidence rows never keep projected rows. An empty filtered card never keeps inspectable evidence.
function filterRowsPathProjection(card, cardSnapshot, normalizedQuery, activeFacets) {
    const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    const evidence = cardSnapshot.evidenceRows.filter(isPlainRecord)
    const isTable = card.kind === 'table'
    const visibleCols = visibleScalarKeys(card, displayedRows)
    const matchesSearch = (row) =>
        rowMatchesQuery(row, normalizedQuery, visibleCols) || (!isTable && chartLabelMatchesQuery(card, row, normalizedQuery))
    const displayedFacets = facetsPresentIn(displayedRows, activeFacets)
    const evidenceCarried = facetsPresentIn(evidence, activeFacets)
    const enclosingFacets = evidenceCarried.filter(([key]) => !displayedFacets.some(([shown]) => shown === key))
    const unrelated = activeFacets.filter(
        ([key]) => !displayedFacets.some(([shown]) => shown === key) && !evidenceCarried.some(([carried]) => carried === key)
    )
    const enclosingKept = evidence.filter((row) => rowMatchesFacets(row, enclosingFacets))
    const excluded = enclosingKept.length === 0 || (isTable && unrelated.length > 0)

    let filteredRows
    if (normalizedQuery) {
        filteredRows = displayedRows.filter((row) => matchesSearch(row) && rowMatchesFacets(row, displayedFacets))
    } else {
        filteredRows = displayedRows.filter((row) => rowMatchesFacets(row, displayedFacets))
    }
    if (excluded) filteredRows = []
    return { rows: filteredRows, evidenceRows: filteredRows.length === 0 ? [] : enclosingKept }
}

// rowsPath cards whose displayed rows are the nested records of envelope evidence (for example
// rowsPath 'deal_details'), as opposed to projected summary rows or plain projections.
function isDirectNestedEnvelope(card, cardSnapshot, displayedRows) {
    if (!card || card.aggregateSql || !card.rowsPath || !Array.isArray(cardSnapshot.evidenceRows)) return false
    if (displayedRows.length === 0 || displayedRows.some(carriesEnvelope)) return false
    if (!cardSnapshot.evidenceRows.some(carriesEnvelope)) return false
    const nested = new Set(nestedEvidenceRecords(cardSnapshot.evidenceRows).map((entry) => JSON.stringify(entry)))
    return displayedRows.every((row) => nested.has(JSON.stringify(row)))
}

// Shared rules for rowsPath tables and charts that display the nested envelope records themselves.
// Displayed rows are narrowed by the visible-column search and by facets they carry. Facets the
// displayed records do not carry are decided by the enclosing evidence rows: the records are kept
// when an enclosing row matches and emptied otherwise. Facets carried nowhere are ignored by charts
// and, like flat tables, empty tables. Evidence keeps the enclosing rows with their nested lists
// narrowed to exactly the records still shown, preserving JSON-string storage.
function filterDirectNestedEnvelope(card, cardSnapshot, normalizedQuery, activeFacets) {
    const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    const evidence = cardSnapshot.evidenceRows
    const isTable = card.kind === 'table'
    const visibleCols = visibleScalarKeys(card, displayedRows)
    const matchesSearch = (row) =>
        rowMatchesQuery(row, normalizedQuery, visibleCols) || (!isTable && chartLabelMatchesQuery(card, row, normalizedQuery))
    const evidenceRecords = evidence.filter(isPlainRecord)
    const displayedFacets = facetsPresentIn(displayedRows, activeFacets)
    const enclosingCarried = facetsPresentIn(evidenceRecords, activeFacets).filter(
        ([key]) => !displayedFacets.some(([shown]) => shown === key)
    )
    const unrelated = activeFacets.filter(
        ([key]) => !displayedFacets.some(([shown]) => shown === key) && !enclosingCarried.some(([carried]) => carried === key)
    )
    const enclosingKept = evidenceRecords.filter((row) => rowMatchesFacets(row, enclosingCarried))
    let filteredRows = displayedRows.filter((row) => isPlainRecord(row) && matchesSearch(row) && rowMatchesFacets(row, displayedFacets))
    if (enclosingKept.length === 0 || (isTable && unrelated.length > 0)) filteredRows = []
    if (filteredRows.length === 0) return { rows: [], evidenceRows: [] }
    const remaining = new Map()
    for (const row of filteredRows) {
        const sig = JSON.stringify(row)
        remaining.set(sig, (remaining.get(sig) || 0) + 1)
    }
    const take = (entry) => {
        if (!isPlainRecord(entry)) return false
        const sig = JSON.stringify(entry)
        const count = remaining.get(sig) || 0
        if (count === 0) return false
        remaining.set(sig, count - 1)
        return true
    }
    const narrowList = (list) => list.filter(take)
    const keptSet = new Set(enclosingKept)
    const evidenceRows = []
    for (const row of evidence) {
        if (!isPlainRecord(row) || !keptSet.has(row)) continue
        const copy = { ...row }
        for (const key of ['deal_details', 'inline_rows']) {
            const parsed = parseArrayField(row[key])
            if (!parsed) continue
            const kept = narrowList(parsed.list)
            copy[key] = parsed.wasString ? JSON.stringify(kept) : kept
        }
        for (const [objKey, arrKey] of [
            ['risk_quarter_payload', 'inline_rows'],
            ['realized_churn_date_range_ranking_payload', 'events']
        ]) {
            const parsedObj = parseObjectField(row[objKey])
            const parsedList = parsedObj ? parseArrayField(parsedObj.obj[arrKey]) : null
            if (!parsedList) continue
            const kept = narrowList(parsedList.list)
            const nextObj = { ...parsedObj.obj, [arrKey]: parsedList.wasString ? JSON.stringify(kept) : kept }
            copy[objKey] = parsedObj.wasString ? JSON.stringify(nextObj) : nextObj
        }
        evidenceRows.push(copy)
    }
    return { rows: filteredRows, evidenceRows }
}

// Harness rowsPath cards whose displayed rows are projected summary rows (not the nested records
// themselves) backed by envelope evidence such as deal_details.
function isRowsPathSummary(card, cardSnapshot, displayedRows, displayedHasEnvelope) {
    return (
        !card.aggregateSql &&
        Boolean(card.rowsPath) &&
        !displayedHasEnvelope &&
        Array.isArray(cardSnapshot.evidenceRows) &&
        extractAuthorizedRows(card, cardSnapshot).kind === 'envelope' &&
        !sameRowSet(displayedRows, extractAuthorizedRows(card, { ...cardSnapshot, rows: [] }).rows)
    )
}

// ONE shared rule set for rowsPath summary tables and charts.
// Facets: only facets carried somewhere on this card apply (displayed summary rows, enclosing evidence
// rows or nested records); unrelated facets are ignored. Facets carried by the evidence (enclosing
// rows or nested records) narrow the evidence; facets carried only by the displayed summary rows
// narrow the displayed rows only.
// Search: when the search matches the displayed summary rows themselves, those rows select the
// result and the evidence is narrowed only by facets (incidental nested matches never replace the
// kept rows' supporting evidence). Otherwise a search that matches nested evidence keeps the
// displayed summary rows allowed by the displayed facets and narrows the evidence by search + facets.
// An empty filtered card never keeps inspectable evidence.
function filterRowsPathSummary(card, cardSnapshot, normalizedQuery, activeFacets) {
    const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    const evidence = cardSnapshot.evidenceRows
    const isChart = card.kind !== 'table'
    const visibleCols = visibleScalarKeys(card, displayedRows)
    const matchesSearch = (row) =>
        rowMatchesQuery(row, normalizedQuery, visibleCols) || (isChart && chartLabelMatchesQuery(card, row, normalizedQuery))
    const displayedFacets = facetsPresentIn(displayedRows, activeFacets)
    const evidenceRecords = evidence.filter(isPlainRecord)
    // A facet the displayed summary rows carry themselves (for example region) is decided by those
    // rows. The evidence still narrows by it when its records carry values the summary rows show
    // (for example one enclosing row per region). An enclosing value no summary row shows (for
    // example region: 'ALL') does not exclude the evidence.
    const nestedRecords = nestedEvidenceRecords(evidence)
    const evidenceFacets = facetsPresentIn([...evidenceRecords, ...nestedRecords], activeFacets).filter(([key]) => {
        if (!displayedFacets.some(([shown]) => shown === key)) return true
        const def = FACET_DEFS.find((item) => item.key === key)
        if (!def) return true
        const shownValues = new Set(displayedRows.filter(isPlainRecord).map((row) => rowFacetValue(row, def.aliases)))
        return [...evidenceRecords, ...nestedRecords].some((row) => {
            const value = rowFacetValue(row, def.aliases)
            return value !== '' && shownValues.has(value)
        })
    })
    const displayedByFacets = displayedRows.filter((row) => rowMatchesFacets(row, displayedFacets))
    const extraKeys = isChart ? chartDisplayedKeys(card) : []

    const narrowEvidence = (query) => {
        const envEv = filterEnvelopeRows(evidence, card, query, evidenceFacets, false, extraKeys)
        if (envEv.sawEnvelope) return envEv.rows
        const cols = [...new Set([...nestedVisibleKeys(evidence), ...extraKeys])]
        const plainFacets = facetsPresentIn(evidenceRecords, evidenceFacets)
        return evidence.filter(
            (row) =>
                isPlainRecord(row) &&
                (rowMatchesQuery(row, query, cols) || (isChart && chartLabelMatchesQuery(card, row, query))) &&
                rowMatchesFacets(row, plainFacets)
        )
    }
    const evidenceCount = (rows) => extractAuthorizedRows(card, { ...cardSnapshot, rows: [], evidenceRows: rows }).rows.length
    const facetEvidence = narrowEvidence('')
    const evidenceExcluded = evidenceFacets.length > 0 && evidenceCount(facetEvidence) === 0

    let filteredRows
    let filteredEvidence
    if (normalizedQuery && displayedRows.some(matchesSearch)) {
        filteredRows = displayedByFacets.filter(matchesSearch)
        filteredEvidence = facetEvidence
        if (evidenceExcluded) filteredRows = []
    } else if (normalizedQuery) {
        filteredEvidence = narrowEvidence(normalizedQuery)
        filteredRows = evidenceCount(filteredEvidence) > 0 ? displayedByFacets : []
    } else {
        filteredRows = evidenceExcluded ? [] : displayedByFacets
        filteredEvidence = facetEvidence
    }
    if (filteredRows.length === 0) filteredEvidence = []
    return { rows: filteredRows, evidenceRows: filteredEvidence }
}

// Supporting evidence of a filtered chart (for example the envelope behind a rowsPath chart) is
// narrowed like the table path, so Inspect evidence and account tabs agree with the visible bars.
// When the search matched the displayed chart rows themselves, the evidence is narrowed only by facets.
function chartEvidence(card, cardSnapshot, normalizedQuery, activeFacets, filteredRows) {
    if (!Array.isArray(cardSnapshot.evidenceRows)) return {}
    const evidence = cardSnapshot.evidenceRows
    // Calculated charts keep the complete inputs behind each retained bar or group.
    if (card.aggregateSql) return { evidenceRows: measureInputRows(cardSnapshot, filteredRows) }
    // An empty filtered chart never keeps inspectable evidence.
    if (filteredRows.length === 0) return { evidenceRows: [] }
    // Like the rowsPath summary table path, facets carried by the displayed summary rows but not by
    // the supporting evidence are decided by the displayed chart rows (which already kept or dropped
    // the bars); the evidence is filtered only by the facets it carries itself.
    let evidenceFacets = activeFacets
    const displayedRows = Array.isArray(cardSnapshot.rows) ? cardSnapshot.rows : []
    if (card.rowsPath && !displayedRows.some(carriesEnvelope)) {
        // Facets the supporting evidence carries itself (on its enclosing rows or nested records) still
        // narrow it; facets carried only by the displayed summary rows, or nowhere on this chart, do not.
        const evidenceRecords = evidence.filter(isPlainRecord)
        const evidenceCarried = facetsPresentIn([...evidenceRecords, ...nestedEvidenceRecords(evidence)], activeFacets)
        evidenceFacets = activeFacets.filter(([key]) => evidenceCarried.some(([carried]) => carried === key))
    }
    const envEv = filterEnvelopeRows(
        evidence,
        card,
        normalizedQuery,
        evidenceFacets,
        false,
        chartDisplayedKeys(card),
        displaysNestedRecords(card, cardSnapshot, displayedRows)
    )
    if (!envEv.sawEnvelope) {
        return {
            evidenceRows: evidence.filter(
                (row) =>
                    isPlainRecord(row) &&
                    (rowMatchesQuery(row, normalizedQuery, visibleScalarKeys(card, evidence)) ||
                        chartLabelMatchesQuery(card, row, normalizedQuery)) &&
                    rowMatchesFacets(row, facetsPresentIn(evidence, activeFacets))
            )
        }
    }
    if (normalizedQuery && filteredRows.length > 0) {
        const nested = extractAuthorizedRows(card, { ...cardSnapshot, rows: [], evidenceRows: envEv.rows }).rows
        const displayedMatched = filteredRows.some(
            (row) =>
                rowMatchesQuery(row, normalizedQuery, visibleScalarKeys(card, filteredRows)) ||
                chartLabelMatchesQuery(card, row, normalizedQuery)
        )
        if (nested.length === 0 && displayedMatched) {
            const facetOnly = filterEnvelopeRows(evidence, card, '', evidenceFacets, false, chartDisplayedKeys(card))
            return { evidenceRows: facetOnly.sawEnvelope ? facetOnly.rows : evidence }
        }
    }
    return { evidenceRows: envEv.rows }
}

// Charts label account_id / opportunity_id rows by their displayed name (rowLabel), so search
// also matches that rendered label.
function chartLabelMatchesQuery(card, row, normalizedQuery) {
    if (!normalizedQuery || !card?.labelField || !isPlainRecord(row)) return false
    if (!['account_id', 'opportunity_id', 'opp_id'].includes(card.labelField)) return false
    const label = rowLabel(row, card.labelField, card)
    return typeof label === 'string' && label.toLowerCase().includes(normalizedQuery)
}

// The toolbar count describes the rows the tables actually display (and the filtered CSV exports).
function displayedTableRowCount(card, snapshot) {
    const report = reportTable(card, snapshot)
    if (report) return report.rows.length
    return Array.isArray(snapshot?.rows) ? snapshot.rows.length : 0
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
        totalRows += displayedTableRowCount(card, baseSnapshot)
        matchedRows += displayedTableRowCount(card, filteredSnapshot)
    }
    return { matchedRows, totalRows }
}

function nestedLists(row) {
    const lists = []
    if (!isPlainRecord(row)) return lists
    for (const key of ['deal_details', 'inline_rows']) {
        const parsed = parseArrayField(row[key])
        if (parsed) lists.push(parsed.list)
    }
    for (const [objKey, arrKey] of [
        ['risk_quarter_payload', 'inline_rows'],
        ['realized_churn_date_range_ranking_payload', 'events']
    ]) {
        const parsedObj = parseObjectField(row[objKey])
        const parsedList = parsedObj ? parseArrayField(parsedObj.obj[arrKey]) : null
        if (parsedList) lists.push(parsedList.list)
    }
    return lists
}

function carriesEnvelope(row) {
    return nestedLists(row).length > 0
}

// Like carriesEnvelope, but empty nested lists ([] or "[]") do not count as an envelope.
function carriesNestedRecords(row) {
    return nestedLists(row).some((list) => list.length > 0)
}

// Nested records of evidence envelope rows (or the evidence rows themselves when they are plain).
function nestedEvidenceRecords(evidenceRows) {
    const out = []
    for (const row of Array.isArray(evidenceRows) ? evidenceRows : []) {
        if (!isPlainRecord(row)) continue
        const lists = nestedLists(row)
        if (lists.length === 0) out.push(row)
        for (const list of lists) out.push(...list.filter(isPlainRecord))
    }
    return out
}

// A facet that only the nested records carry must still be satisfied by one of them.
function outerEnvelopeFacetsOk(row, activeFacets, tableFacets = activeFacets) {
    const nested = nestedLists(row).flat().filter(isPlainRecord)
    const nestedOnly = tableFacets.filter(([key]) => !facetsPresentIn([row], activeFacets).some(([shown]) => shown === key))
    return nestedOnly.length === 0 || nested.some((entry) => rowMatchesFacets(entry, nestedOnly))
}

// filterEnvelopeRows returns shallow copies of kept outer rows; a copy keeps the outer scalar fields
// and only narrows nested lists, so compare the non-nested fields.
function sameOuter(copy, row) {
    const skip = new Set(['deal_details', 'inline_rows', 'risk_quarter_payload', 'realized_churn_date_range_ranking_payload'])
    const keys = new Set([...Object.keys(copy), ...Object.keys(row)])
    for (const key of keys) {
        if (skip.has(key)) continue
        if (JSON.stringify(copy[key]) !== JSON.stringify(row[key])) return false
    }
    return true
}

// Every plain row of a table plus the nested records carried by its envelope rows.
function tableFacetRows(rows) {
    const out = []
    for (const row of Array.isArray(rows) ? rows : []) {
        if (!isPlainRecord(row)) continue
        out.push(row)
        for (const list of nestedLists(row)) out.push(...list.filter(isPlainRecord))
    }
    return out
}

// Copy of an envelope chart row whose nested records are narrowed to those satisfying the active
// facets, matching the table path, so a label search never brings back facet-excluded records.
function facetNarrowedCopy(row, activeFacets) {
    const copy = { ...row }
    const narrow = (list) => {
        const records = list.filter(isPlainRecord)
        const facets = facetsPresentIn(records, activeFacets)
        return list.filter((entry) => isPlainRecord(entry) && rowMatchesFacets(entry, facets))
    }
    for (const key of ['deal_details', 'inline_rows']) {
        const parsed = parseArrayField(row[key])
        if (parsed) copy[key] = parsed.wasString ? JSON.stringify(narrow(parsed.list)) : narrow(parsed.list)
    }
    for (const [objKey, arrKey] of [
        ['risk_quarter_payload', 'inline_rows'],
        ['realized_churn_date_range_ranking_payload', 'events']
    ]) {
        const parsedObj = parseObjectField(row[objKey])
        const parsedList = parsedObj ? parseArrayField(parsedObj.obj[arrKey]) : null
        if (!parsedList) continue
        const narrowed = narrow(parsedList.list)
        const nextObj = { ...parsedObj.obj, [arrKey]: parsedList.wasString ? JSON.stringify(narrowed) : narrowed }
        copy[objKey] = parsedObj.wasString ? JSON.stringify(nextObj) : nextObj
    }
    return copy
}

// Fields a chart displays from its rows: label, series, value and any explicit columns.
function chartDisplayedKeys(card) {
    return [card?.labelField, card?.seriesField, card?.valueField, ...(Array.isArray(card?.columns) ? card.columns : [])].filter(
        (key) => typeof key === 'string' && key
    )
}

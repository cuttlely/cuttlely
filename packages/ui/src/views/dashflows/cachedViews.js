// A selection is a view of the frozen generation, never a save or source call.
export function selectPipelineView(snapshot, key) {
    const view = snapshot?.pipelineViews?.views?.[key]
    if (!view) return snapshot
    const replacements = new Map(
        view.cards.map(({ rowsFromEvidence, ...card }) => [
            card.cardId,
            {
                ...card,
                rows: rowsFromEvidence ? view.evidenceRows : card.rows,
                evidenceRows: view.evidenceRows
            }
        ])
    )
    return { ...snapshot, cards: snapshot.cards.map((card) => replacements.get(card.cardId) || card) }
}

// Use the grouping key from the materialized query. A chart's display label can be a different column.
export function measureInputRows(snapshot, summaries) {
    const inputs = snapshot.evidenceRows || []
    const groupBy = snapshot.source?.groupBy
    if (typeof groupBy === 'string') {
        const keys = new Set(summaries.filter((row) => Object.hasOwn(row, groupBy)).map((row) => row[groupBy]))
        return inputs.filter((row) => Object.hasOwn(row, groupBy) && keys.has(row[groupBy]))
    }
    if (!summaries.length) return []
    // Older frozen cards can still show the whole input set when inspecting the entire card.
    return groupBy === null || summaries === snapshot.rows ? inputs : []
}

export function filterCardSnapshot(card, snapshot, value) {
    if (!snapshot || !card.filterField || value === undefined || value === '') return snapshot
    const matches = (row) => row[card.filterField] != null && String(row[card.filterField]) === value
    const rows = snapshot.rows.filter(matches)
    return {
        ...snapshot,
        rows,
        ...(snapshot.evidenceRows
            ? { evidenceRows: card.aggregateSql ? measureInputRows(snapshot, rows) : snapshot.evidenceRows.filter(matches) }
            : {})
    }
}

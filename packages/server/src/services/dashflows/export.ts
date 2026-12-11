import { AppError } from '../../errors/appError'

function csvCell(value: unknown) {
    if (value === null || value === undefined) return ''
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value)
    if (/^[\s]*[=+@-]/.test(text) && !/^-?\d+(?:\.\d+)?$/.test(text)) text = "'" + text
    return '"' + text.replace(/"/g, '""') + '"'
}

export function publishedCardCsv(publication: any, cardId: string, options: any) {
    const { snapshot, definition } = publication
    if (!snapshot?.id || options.snapshot !== snapshot.id) throw new AppError(409, 'The publication changed. Reload before exporting.')
    const card = definition.cards.find((c: any) => c.id === cardId)
    let data = snapshot.cards.find((c: any) => c.cardId === cardId)
    if (!card || !data) throw new AppError(404, 'Card not found.')
    if (options.view) {
        const views = snapshot.pipelineViews?.views || {}
        if (typeof options.view !== 'string' || !Object.prototype.hasOwnProperty.call(views, options.view))
            throw new AppError(400, 'Unknown prepared view.')
        const view = views[options.view]
        const replacement = view.cards.find((c: any) => c.cardId === cardId)
        if (replacement) data = { ...replacement, rows: replacement.rowsFromEvidence ? view.evidenceRows : replacement.rows }
    }
    let rows: Record<string, unknown>[] = data.rows
    if (options.filterValue !== undefined) {
        if (!card.filterField || typeof options.filterValue !== 'string') throw new AppError(400, 'Choose a declared filter.')
        rows = rows.filter((row) => row[card.filterField] != null && String(row[card.filterField]) === options.filterValue)
    }
    const columns: string[] =
        card.kind === 'table'
            ? card.columns || Array.from(new Set(rows.flatMap(Object.keys)))
            : [card.labelField, card.seriesField, card.valueField].filter(Boolean)
    return [columns.map(csvCell).join(','), ...rows.map((row) => columns.map((name) => csvCell(row[name])).join(','))].join('\r\n')
}

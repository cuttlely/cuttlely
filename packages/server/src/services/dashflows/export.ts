import { AppError } from '../../errors/appError'

function csvCell(value: unknown) {
    if (value === null || value === undefined) return ''
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value)
    if (/^[\s]*[=+@-]/.test(text) && !/^-?\d+(?:\.\d+)?$/.test(text)) text = "'" + text
    return '"' + text.replace(/"/g, '""') + '"'
}

function unpackReportTable(card: any, data: any): { columns: string[]; rows: Record<string, unknown>[] } | null {
    if (
        card.kind !== 'table' ||
        card.columns ||
        card.aggregateSql ||
        card.lookup ||
        card.rowsPath ||
        card.filterField ||
        data?.rows?.length !== 1 ||
        data.evidenceRows ||
        data.source?.selection
    )
        return null
    const row = data.rows[0]
    if (!row?.table_payload || Object.keys(row).some((key) => !['table_payload', 'ready_csv_report'].includes(key))) return null
    let table: any = row.table_payload
    if (typeof table === 'string') {
        try {
            table = JSON.parse(table)
        } catch {
            return null
        }
    }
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
    const fields = headers.map((label: unknown) => {
        if (typeof label !== 'string' || label.length > 80) return ''
        const key = label.trim().toLowerCase().replace(/[ -]+/g, '_')
        return key === 'account' ? 'account_name' : key
    })
    if (
        new Set(fields).size !== fields.length ||
        fields.some(
            (key: string) =>
                !/^[a-z][a-z0-9_]*$/.test(key) ||
                ['constructor', 'prototype', 'account_id', 'original_record'].includes(key) ||
                key.endsWith('_markdown')
        )
    )
        return null
    if (
        !cells.every(
            (line: unknown) =>
                Array.isArray(line) &&
                line.length === fields.length &&
                line.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
        )
    )
        return null
    return {
        columns: fields,
        rows: cells.map((line: unknown[]) => Object.fromEntries(fields.map((key: string, i: number) => [key, line[i]])))
    }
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
    const unpackedReport = unpackReportTable(card, data)
    let rows: Record<string, unknown>[] = unpackedReport ? unpackedReport.rows : data.rows
    if (options.filterValue !== undefined) {
        if (!card.filterField || typeof options.filterValue !== 'string') throw new AppError(400, 'Choose a declared filter.')
        rows = rows.filter((row) => row[card.filterField] != null && String(row[card.filterField]) === options.filterValue)
    }
    const columns: string[] =
        card.kind === 'table'
            ? unpackedReport?.columns || card.columns || Array.from(new Set(rows.flatMap(Object.keys)))
            : [card.labelField, card.seriesField, card.valueField].filter(Boolean)
    return [columns.map(csvCell).join(','), ...rows.map((row) => columns.map((name) => csvCell(row[name])).join(','))].join('\r\n')
}

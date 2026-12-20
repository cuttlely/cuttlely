export function csvCell(value) {
    if (value === null || value === undefined) return ''
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value)
    if (/^[\s]*[=+@-]/.test(text) && !/^-?\d+(?:\.\d+)?$/.test(text)) text = "'" + text
    return '"' + text.replace(/"/g, '""') + '"'
}

export function rowsToCsv(rows, columns) {
    const safeRows = Array.isArray(rows) ? rows : []
    const cols = Array.isArray(columns) && columns.length ? columns : Array.from(new Set(safeRows.flatMap((row) => Object.keys(row || {}))))
    return [cols.map(csvCell).join(','), ...safeRows.map((row) => cols.map((name) => csvCell(row?.[name])).join(','))].join('\r\n')
}

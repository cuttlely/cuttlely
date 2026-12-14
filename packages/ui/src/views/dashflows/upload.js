// Parse locally. Only selected, typed cells leave the browser for preview and saving.
const MAX_ROWS = 5000,
    MAX_FIELDS = 40
const sizeError = () => new Error('Choose up to 5,000 rows and 40 columns. Split a larger sheet into smaller files.')
function csvRows(text) {
    const records = []
    let row = [],
        cell = '',
        quoted = false,
        closed = false
    const delimiter = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
    function push() {
        if (row.length >= MAX_FIELDS) throw sizeError()
        row.push(cell)
        cell = ''
        closed = false
    }
    for (let i = 0; i <= text.length; i++) {
        const char = text[i] ?? '\n'
        if (quoted) {
            if (char === '"') {
                if (text[i + 1] === '"') {
                    cell += '"'
                    i++
                } else {
                    quoted = false
                    closed = true
                }
            } else cell += char
        } else if (char === delimiter) push()
        else if (char === '\n' || char === '\r') {
            push()
            if (row.some((c) => c !== '')) records.push(row)
            if (records.length > MAX_ROWS + 1) throw sizeError()
            row = []
            if (char === '\r' && text[i + 1] === '\n') i++
        } else if (char === '"' && !cell && !closed) quoted = true
        else if (closed || char === '"') throw new Error('Check the quotation marks in row ' + (records.length + 1) + '.')
        else cell += char
    }
    if (quoted) throw new Error('Close the last quoted field in this CSV.')
    return records
}
function jsonRows(text) {
    let records
    try {
        records = JSON.parse(text)
    } catch {
        throw new Error('Choose a JSON array of records.')
    }
    if (!Array.isArray(records) || !records.length || records.some((r) => !r || Array.isArray(r) || typeof r !== 'object'))
        throw new Error('Choose a JSON array of records.')
    if (records.length > MAX_ROWS) throw sizeError()
    const fields = [...new Set(records.flatMap((r) => Object.keys(r)))]
    if (fields.length > MAX_FIELDS) throw sizeError()
    return [fields, ...records.map((r) => fields.map((k) => (Object.hasOwn(r, k) ? r[k] : null)))]
}

// Recognize complete US dollar or grouped decimal values. Keep identifiers as text.
export function plainAmount(value) {
    if (typeof value !== 'string') return value
    const match = /^(-?)(?:\$)?((?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.\d+)?)$/.exec(value.trim())
    return match ? match[1] + match[2].replace(/,/g, '') : value
}

export function inferData([head, ...records]) {
    if (!head?.length || !records.length) throw new Error('Start with a header row followed by one or more data rows.')
    if (head.length > MAX_FIELDS || records.length > MAX_ROWS) throw sizeError()
    const rows = records.map((row, i) => {
        if (row.length !== head.length) throw new Error('Row ' + (i + 2) + ' has a different number of columns. Check the delimiters.')
        return Array.from(row, (v) => {
            if (v == null || v === '') return null
            if (typeof v === 'object') throw new Error('Choose flat columns. Nested lists or objects are unsupported.')
            return String(v)
        })
    })
    const names = new Set()
    const columns = Array.from(head, (h, i) => {
        const label = String(h ?? '').trim()
        const name = label
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
        if (!label || !name || name.length > 63 || names.has(name) || ['constructor', 'prototype'].includes(name))
            throw new Error('Give column ' + (i + 1) + ' a short, unique heading.')
        const key = /^\d/.test(name) ? 'field_' + name : name
        if (key.length > 63 || names.has(key)) throw new Error('Choose distinct headings of up to 63 characters.')
        names.add(key)
        const values = rows.map((row) => row[i]).filter((v) => v !== null)
        const type = !values.length
            ? 'text'
            : values.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))
            ? 'date'
            : !/(^|_)(id|sku|zip|code|phone|year|postal)(_|$)/.test(key) &&
              values.every((v) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(plainAmount(v)))
            ? 'numeric'
            : 'text'
        return { name: key, label, type }
    })
    return { columns, rows }
}

export async function readDataset(file) {
    if (!file?.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a non-empty CSV, XLSX or JSON file up to 5 MB.')
    const ext = file.name.split('.').pop().toLowerCase()
    if (['csv', 'tsv', 'json'].includes(ext)) {
        const raw = (await file.text()).replace(/^\ufeff/, '')
        const data = inferData(ext === 'json' ? jsonRows(raw) : csvRows(raw))
        return { sheets: ['Data'], select: () => data }
    }
    if (ext !== 'xlsx') throw new Error('Choose a CSV, Excel workbook (.xlsx) or JSON file.')
    const bytes = await file.arrayBuffer()
    // Bound expanded workbook size before parsing. Reject multi-disk and ZIP64.
    const view = new DataView(bytes)
    let e = bytes.byteLength - 22
    while (e >= 0 && e >= bytes.byteLength - 65557 && view.getUint32(e, true) !== 0x06054b50) e--
    if (e < 0 || e < bytes.byteLength - 65557 || view.getUint32(e + 4, true) !== 0)
        throw new Error('Choose a standard unencrypted XLSX workbook.')
    let offset = view.getUint32(e + 16, true),
        expanded = 0
    const count = view.getUint16(e + 10, true)
    if (count > 1500) throw sizeError()
    for (let i = 0; i < count; i++) {
        if (offset + 46 > e || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Check the workbook format.')
        expanded += view.getUint32(offset + 24, true)
        if (expanded > 24 * 1024 * 1024) throw new Error('Try a smaller workbook or export the sheet as CSV.')
        offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    }
    const { read, utils, SSF } = await import('xlsx')
    const workbook = read(bytes, { type: 'array', cellHTML: false, cellFormula: true, cellNF: true, sheetRows: MAX_ROWS + 2 })
    const sheets = workbook.SheetNames.filter((_, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden)
    if (!sheets.length) throw new Error('Choose a workbook with a visible worksheet.')
    return {
        sheets,
        select(name) {
            const sheet = workbook.Sheets[name]
            if (!sheet?.['!ref'] || !sheets.includes(name)) throw new Error('Choose a populated sheet.')
            const { s, e } = utils.decode_range(sheet['!fullref'] || sheet['!ref'])
            if (e.c - s.c >= MAX_FIELDS || e.r - s.r > MAX_ROWS) throw sizeError()
            const matrix = []
            for (let r = s.r; r <= e.r; r++) {
                const values = []
                for (let c = s.c; c <= e.c; c++) {
                    const cell = sheet[utils.encode_cell({ r, c })]
                    if (cell?.f || cell?.F || cell?.t === 'e')
                        throw new Error('This sheet has formulas or errors. Paste values only or export it as CSV.')
                    if (cell?.t === 'n' && cell.z && SSF.is_date(cell.z)) {
                        const d = SSF.parse_date_code(cell.v, { date1904: Boolean(workbook.Workbook?.WBProps?.date1904) })
                        if (!d || d.H || d.M || d.S || d.u)
                            throw new Error('Use calendar dates without times, or export the timestamps as CSV.')
                        values.push([d.y, String(d.m).padStart(2, '0'), String(d.d).padStart(2, '0')].join('-'))
                    } else values.push(cell?.v ?? null)
                }
                if (values.some((v) => v !== null && v !== '')) matrix.push(values)
            }
            return inferData(matrix)
        }
    }
}

export function defaultsFor(columns) {
    const amounts = columns.filter((c) => c.type === 'numeric')
    const amount =
        amounts.find((c) => /(^|_)(sales|amount|revenue|acv|arr|total)(_|$)/.test(c.name)) ||
        amounts.find((c) => !/(percent|ratio|rate|score|avg|price|pct)/.test(c.name))
    const categories = columns.filter((c) => c.type === 'text')
    const group =
        categories.find((c) => /region|category|segment|status|product/.test(c.name)) ||
        categories.find((c) => !/(^|_)(id|email|name|code|phone)(_|$)/.test(c.name))
    return {
        measure: amount?.name || '*',
        operation: amount ? 'SUM' : 'COUNT',
        group: group?.name || '',
        date: columns.find((c) => c.type === 'date')?.name || '',
        chart: 'bar'
    }
}
export function fileCards(config, item) {
    const { measure, group, date, operation, chart, specs } = config
    const cards = []
    const name = (k) => k.replace(/_/g, ' ').replace(/\b(acv|arr|tcv)\b/gi, (w) => w.toUpperCase())
    const metricTitle = (op, field) =>
        field === '*' ? 'Records' : { MIN: 'Lowest', MAX: 'Highest', SUM: 'Total', MEDIAN: 'Median' }[op] + ' ' + name(field)
    const metric = specs ? '' : metricTitle(operation, measure)
    const add = (title, kind, dimension = '', field = measure, fn = operation) => {
        const n = cards.length
        const alias = field === '*' ? 'record_count' : 'result_' + field
        const expr = fn + '(' + field + ')'
        const sql =
            'SELECT ' +
            (dimension ? dimension + ', ' : '') +
            expr +
            ' AS ' +
            alias +
            ' FROM source' +
            (dimension ? ' GROUP BY ' + dimension : '')
        cards.push({
            id: 'upload-' + n,
            x: (n % 2) * 400,
            y: Math.floor(n / 2) * 370,
            title,
            kind,
            source: item.key,
            hash: item.hash,
            params: {},
            scope:
                (kind === 'table' ? 'Source records' : expr + (dimension ? ' by ' + name(dimension) : '')) +
                ' · ' +
                (config.population || 'All imported rows'),
            ...(kind === 'table'
                ? {}
                : { aggregateSql: sql, valueField: alias, labelField: dimension, ...(dimension ? { filterField: dimension } : {}) })
        })
    }
    if (specs) {
        for (const spec of specs) {
            const title = metricTitle(spec.operation, spec.measure) + (spec.group ? ' by ' + name(spec.group) : '')
            add(title, spec.chart, spec.group || '', spec.measure, spec.operation)
        }
    } else {
        add(metric, 'metric')
        if (measure !== '*') add('Records', 'metric', '', '*', 'COUNT')
        if (group) add(metric + ' by ' + name(group), chart, group)
        if (date) add(metric + ' by ' + name(date), 'trend', date)
        for (const extra of config.additional || []) if (extra !== group) add(metric + ' by ' + name(extra), 'bar', extra)
    }
    add('Source records', 'table')
    return cards
}

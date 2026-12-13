// Reviewed single-row aggregate contracts. These fingerprints bind the exception
// to exact SQL+parameter definitions; a changed or edited query cannot inherit it.
// No SQL, credentials or business rows are stored here.
const queryName = (slug) => ['pq', slug].join('_')
const aggregates = new Map([
    [queryName('sales_ytd'), '4f85c1e0b2972bd51bfc61bbe2d171805d9ecd051122aa5fafc606fa04255818'],
    [queryName('realized_retention'), '26e29f6d73261b87557576b4ab471ef1dfd76ad9498f78db1f16295145387ab0'],
    [queryName('forecast_churn_year'), 'ca3dd750c86560eda3b54c980c63685463baf7f6329ecf8efa1b74fbf8be1e95'],
    [queryName('pipeline_window'), 'fab02ec5995ae0bdcdc4957457e07f1f09236181e92fe56871e5d49f31140597']
])
export function reviewedAggregate(name, hash, row, rowsPath) {
    const wrappedPipeline =
        name === queryName('pipeline_window') && hash === '0cf2bdc911634ac2b09169b51dd9e09d3244e10c07601f1eb8719e5a60caa015'
    if (name === queryName('gtm_dash_snapshot') && hash === '3579afb69d96a74ac0491eb1f2878809ab4cc9151d9305d8836a45ad193221e6')
        return row.complete === true && !rowsPath
    if (!wrappedPipeline && aggregates.get(name) !== hash) return false
    if (name !== queryName('pipeline_window')) return !rowsPath
    // SQL totals and these two arrays aggregate the full cohort BEFORE pagination.
    // Deal details are deliberately excluded from this completeness exception.
    return row.input_state === 'valid' && (!rowsPath || ['full_cohort_type_summary', 'full_cohort_risk_summary'].includes(rowsPath))
}

// The display wrappers keep the aggregate inside a JSON payload. Only project
// reviewed raw amounts. Never parse rounded currency from a report string.
const salesReport = 'ee024014d670e73031343699149ef02106a96c00c625f52b4a858f07e7d36787'
const amounts = ['total_acv', 'gross_racv', 'nacv', 'direct_racv']
export function reportingColumns(name, hash, columns) {
    if (name !== queryName('sales_ytd') || hash !== salesReport || !columns.some((c) => c.name === 'bookings_total_payload')) return columns
    return [...columns, ...amounts.filter((key) => !columns.some((c) => c.name === key)).map((key) => ({ name: key, type: 'numeric' }))]
}
export function reportingRows(name, hash, rows) {
    if (name !== queryName('sales_ytd') || hash !== salesReport) return rows
    return rows.map((row) => {
        const payload = typeof row.bookings_total_payload === 'string' ? JSON.parse(row.bookings_total_payload) : row.bookings_total_payload
        if (
            payload?.state !== 'valid' ||
            !amounts.every((k) => Object.hasOwn(payload, k) && (payload[k] === null || /^-?\d+(\.\d+)?$/.test(String(payload[k]))))
        )
            throw new Error('Invalid booking summary')
        return { ...row, ...Object.fromEntries(amounts.map((k) => [k, payload[k]])) }
    })
}

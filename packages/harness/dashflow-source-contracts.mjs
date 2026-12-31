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
    const report = reviewedReport(name, hash)
    if (report && columns.some((c) => c.name === report.packet))
        return [...columns, ...report.measures.filter((k) => !columns.some((c) => c.name === k)).map((name) => ({ name, type: 'numeric' }))]
    if (name !== queryName('sales_ytd') || hash !== salesReport || !columns.some((c) => c.name === 'bookings_total_payload')) return columns
    return [...columns, ...amounts.filter((key) => !columns.some((c) => c.name === key)).map((key) => ({ name: key, type: 'numeric' }))]
}
export function reportingRows(name, hash, rows) {
    const report = reviewedReport(name, hash)
    if (report) {
        if (rows.length !== 1) throw Error('Expected one report')
        return [projectMeasures(rows[0], report)]
    }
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

// The counts and amounts below are calculated by the signed queries *before*
// limiting their display rows. A different query version must be reviewed
// again. These projections never relax the normal completeness checks.
const reports = [
    {
        name: queryName('effective_forecast_opportunities'),
        hashes: [
            'dfa8e17dcf7f56199ee32fa81b7cf49d5d35778a519b8a4780540c3fd83dd4d9',
            'eabbccf52c2144c44be63dc2186083ff220e39a5dd83ef40fa5c2d9e8df1d072'
        ],
        packet: 'forecast_payload',
        valid: (p) =>
            p.scope?.identity_state === 'resolved' && p.capability?.source_populated === true && p.capability.column_available === true,
        summary: (p) => p.summary,
        measures: [
            'total_open_opportunities',
            'in_period_open_opportunities',
            'recorded_forecast_opportunities',
            'threshold_matching_opportunities',
            'no_amount_opportunities',
            'total_recorded_forecast_amount'
        ]
    },
    {
        name: queryName('named_bookings_report'),
        hashes: ['b334e48986e3ccd9c073751f76cc213f6f372c7ea8bf4b9169b800291dd15ac9'],
        packet: 'named_booking_payload',
        valid: (p) => p.identity_state === 'resolved' && p.window_status === 'valid',
        measures: ['closed_won_opportunities', 'total_booked_acv', 'nacv', 'direct_racv', 'gross_racv'],
        returned: 'returned_opportunities',
        total: 'closed_won_opportunities'
    },
    {
        name: queryName('realized_churn_scope_named'),
        hashes: [
            '75ca4f9a5952c0c52cb525f4ff62a42966199a7d18658cbe6453294327c609f3',
            '8606175bce9f064cb05d623e6e744c245505a1b8ac1ceaf307fe07c5f122ca74'
        ],
        packet: 'realized_churn_payload',
        valid: (p) => p.identity_state === 'resolved' && p.window_status === 'valid' && p.freshness_status === 'fresh',
        measures: ['realized_churn_events', 'realized_churn_opportunities', 'realized_churn_amount'],
        returned: 'returned_events',
        total: 'realized_churn_events'
    },
    {
        name: queryName('bookings_total'),
        hashes: ['173356b7b67d9d0015cfa416721aa504286709e81945c543f5a01972e6fec4b2'],
        packet: 'bookings_total_payload',
        valid: (p) => p.state === 'valid',
        measures: [...amounts, 'opportunity_count']
    },
    {
        name: queryName('account_monthly_utilization'),
        hashes: ['8720705244608918f181cbc6dada76bc08b02e1e723235a2813a35397c653965'],
        packet: 'monthly_utilization_payload',
        valid: (p) => p.identity_state === 'resolved' && p.window_status === 'valid',
        measures: ['numeric_utilization_rows', 'unavailable_utilization_rows', 'product_records_below_max_pct'],
        returned: 'returned_rows',
        total: 'filtered_monthly_rows'
    }
]
function reviewedReport(name, hash) {
    return reports.find((entry) => entry.name === name && entry.hashes.includes(hash))
}
function reportData(row, contract) {
    const packet = row[contract.packet]
    const data = typeof packet === 'string' ? JSON.parse(packet) : packet
    if (!data || !contract.valid(data)) throw Error('Unverified scope')
    return data
}
function projectMeasures(row, contract) {
    const data = reportData(row, contract)
    const summary = contract.summary ? contract.summary(data) : data
    const result = { ...row }
    for (const field of contract.measures) {
        const value = summary?.[field]
        if (
            Object.hasOwn(row, field) ||
            (value !== null &&
                (!['number', 'string'].includes(typeof value) ||
                    !/^-?\d+(?:\.\d+)?$/.test(String(value)) ||
                    !Number.isFinite(Number(value))))
        )
            throw Error('Unverified measure')
        result[field] = value
    }
    return result
}

// List requests use the recorded selection, never the summary as a single
// deal. Never promote a nested account identifier to a live action.
export function reviewedTable(name, hash, rows, card) {
    if (card.kind !== 'table' || card.aggregateSql || card.lookup || card.columns || card.rowsPath || card.filterField || rows.length !== 1)
        return
    const contract = reviewedReport(name, hash)
    if (!contract) return
    const data = reportData(rows[0], contract)
    let headers, cells, count, total
    if (contract.packet === 'forecast_payload') {
        headers = ['rank', 'opportunity_name', 'contract_renewal_date', 'effective_forecasted_churn_amount', 'opportunity_id']
        count = data.displayed_opportunities
        total = data.summary.in_period_open_opportunities
        if (!Array.isArray(data.rows) || data.rows.some((r) => !r || !headers.every((h) => Object.hasOwn(r, h))))
            throw Error('Invalid forecast detail')
        cells = data.rows.map((row) => headers.map((h) => row[h]))
    } else if (contract.returned) {
        headers = data.headers
        cells = data.complete_rows
        count = data[contract.returned]
        total = data[contract.total]
    } else return
    if (
        !Number.isSafeInteger(count) ||
        !Number.isSafeInteger(total) ||
        total < count ||
        !Array.isArray(cells) ||
        cells.length !== count ||
        count > 10000 ||
        !Array.isArray(headers) ||
        headers.length > 12 ||
        !headers.length ||
        new Set(headers).size !== headers.length ||
        headers.some(
            (k) => typeof k !== 'string' || !/^[a-z][a-z0-9_]*$/.test(k) || ['prototype', 'constructor', 'original_record'].includes(k)
        ) ||
        cells.some(
            (r) =>
                !Array.isArray(r) ||
                r.length !== headers.length ||
                r.some((v) => v !== null && !['string', 'number', 'boolean'].includes(typeof v))
        )
    )
        throw Error('Invalid report selection')
    const keep = (_, i) => headers[i] !== 'account_id'
    return {
        table_payload: {
            headers: headers.filter(keep),
            complete_rows: cells.map((r) => r.filter(keep)),
            complete: true,
            total_rows: count,
            cohort_total_rows: total
        }
    }
}
// Relations are admitted only after review against an exact tested statement.
// This release has no production relation entries.
export function parameterRelation(_name, _hash, _parentParam, _childParam) {
    return null
}

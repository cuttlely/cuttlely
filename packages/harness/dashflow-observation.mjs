// These fields describe source observations. Event dates and the refresh clock have different meanings.
const dateColumns = ['_data_as_of', 'snapshot_as_of', '_fivetran_synced', 'source_as_of']
const isoDate = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d(?::?\d\d)?))?$/i

export function sourceObservation(rows, fields = dateColumns) {
    for (const field of fields) {
        const timestamps = rows.map((row) => row[field]).filter((value) => value != null)
        if (!timestamps.length || !timestamps.every((value) => typeof value === 'string' && isoDate.test(value))) continue
        const millis = timestamps.map((value) =>
            Date.parse(value.length === 10 ? value : value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
        )
        if (!millis.every(Number.isFinite)) continue
        return { field, first: new Date(Math.min(...millis)).toISOString(), last: new Date(Math.max(...millis)).toISOString() }
    }
    return null
}

// Compare two explicit UTC windows on the same complete, tested result.
import { sourceObservation } from './dashflow-observation.mjs'
import { aggregateRows } from './dashflow-aggregate.mjs'

export const periodLabel = 'comparison_period'
const day = 86400000
function boundary(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
    const time = Date.parse(value + 'T00:00:00Z')
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN
}

export function checkedPeriods(value) {
    const { dateField, priorStart, priorEnd, currentStart, currentEnd } = value || {}
    const dates = [priorStart, priorEnd, currentStart, currentEnd]
    const [a, b, c, d] = dates.map(boundary)
    if (typeof dateField !== 'string' || !/^[a-z_]\w*$/i.test(dateField) || !(a < b && b <= c && c < d))
        throw new Error('Choose a date column and two ordered, non-overlapping periods with exclusive end dates.')
    const month = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))
    const wholeMonths =
        dates.every((s) => s.endsWith('-01')) && month(priorEnd) - month(priorStart) === month(currentEnd) - month(currentStart)
    if (b - a !== d - c && !wholeMonths) throw new Error('Compare the same number of days or the same number of whole calendar months.')
    return { dateField, priorStart, priorEnd, currentStart, currentEnd }
}

export function comparisonColumns(periods, measure, columns, valueField) {
    if (valueField !== measure.alias) throw new Error('Choose the calculated measure as the comparison value.')
    if (
        measure.dimension ||
        !columns.some((c) => c.name === periods.dateField && ['date', 'timestamptz', 'timestamp with time zone'].includes(c.type))
    )
        throw new Error('Compare one ungrouped measure using a tested date or timestamp with time zone.')
    if (
        columns.some((c) => c.name === periodLabel) ||
        [periodLabel, 'source_rows', 'known_values', 'period_coverage'].includes(measure.alias)
    )
        throw new Error('The source or measure name conflicts with the comparison output.')
    return [
        { name: periodLabel, type: 'text' },
        ...measure.columns,
        { name: 'source_rows', type: 'int4' },
        { name: 'known_values', type: 'int4' },
        { name: 'period_coverage', type: 'text' }
    ]
}

export function comparePeriods(input, periods, measure) {
    const { dateField, priorStart, priorEnd, currentStart, currentEnd } = periods
    const windows = [
        [priorStart, priorEnd],
        [currentStart, currentEnd]
    ].map(([start, end]) => ({
        start,
        end,
        label: start + ' – ' + new Date(boundary(end) - day).toISOString().slice(0, 10),
        evidence: []
    }))
    for (const row of input) {
        const raw = row[dateField]
        const time =
            typeof raw === 'string' &&
            /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw) &&
            Number.isFinite(boundary(raw.slice(0, 10)))
                ? Date.parse(raw.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
                : boundary(raw)
        if (!Number.isFinite(time))
            throw new Error('A source row has no usable comparison date. Resolve its date or exclude it explicitly in the dataset.')
        const date = new Date(time).toISOString().slice(0, 10)
        const win = windows.find((w) => date >= w.start && date < w.end)
        if (win) win.evidence.push({ ...row, [periodLabel]: win.label })
    }
    // Individual record sync times are not a dataset-wide snapshot cutoff.
    const observation = sourceObservation(input, ['_data_as_of', 'snapshot_as_of', 'source_as_of'])
    const cutoff = observation && input.every((r) => r[observation.field] != null) ? Date.parse(observation.first) : null
    const rows = windows.map(({ label, evidence, end }) => {
        const known = measure.field === '*' ? evidence.length : evidence.filter((r) => r[measure.field] != null).length
        const [summary] = aggregateRows(evidence, measure)
        const partial = cutoff !== null && cutoff < boundary(end)
        const available = !partial && evidence.length > 0 && (measure.operation === 'COUNT' || known === evidence.length)
        return {
            [periodLabel]: label,
            [measure.alias]: available ? summary[measure.alias] : null,
            source_rows: evidence.length,
            known_values: known,
            period_coverage: partial
                ? 'Snapshot precedes period end'
                : cutoff === null
                ? 'Snapshot cutoff unknown'
                : 'Period ended by snapshot'
        }
    })
    let change = null
    if (rows.every((row) => row[measure.alias] !== null)) {
        const prior = String(rows[0][measure.alias])
        const negativePrior = prior.startsWith('-') ? prior.slice(1) : '-' + prior
        const inputs = [{ amount: rows[1][measure.alias] }, { amount: negativePrior }]
        change = aggregateRows(inputs, { operation: 'SUM', field: 'amount', alias: 'change' })[0].change
    }
    return { rows, evidence: windows.flatMap((w) => w.evidence), change }
}

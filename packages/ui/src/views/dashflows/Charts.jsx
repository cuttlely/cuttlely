import PropTypes from 'prop-types'
import ScatterPlot from './ScatterPlot'
import ExecutiveTooltip from './ExecutiveTooltip'
import { displayValue, compareSourceValues, rowLabel } from './presentation'

export function sortedRows(rows, field, order) {
    const list = rows.map((row, index) => ({ row, index }))
    if (order === 'value-desc' || order === 'value-asc')
        list.sort((a, b) => {
            if (a.row[field] == null) return b.row[field] == null ? 0 : 1
            if (b.row[field] == null) return -1
            return compareSourceValues(a.row[field], b.row[field]) * (order === 'value-desc' ? -1 : 1)
        })
    return list
}
/** Raw series retain observation order. Grouped ISO periods have a canonical time order. */
export function chartOrderedRows(card, rows) {
    const ordered = sortedRows(rows, card.valueField, ['pipeline', 'trend'].includes(card.kind) ? 'source' : card.sort)
    if (
        card.kind === 'trend' &&
        card.aggregateSql &&
        (/\bMEDIAN\s*\(/i.test(card.aggregateSql) || rows.every((row) => /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(row[card.labelField])))
    ) {
        ordered.sort((a, b) => compareSourceValues(a.row[card.labelField], b.row[card.labelField]))
    }
    return ordered
}
const NON_ADDITIVE_SQL_RE = /\b(?:AVG|MEDIAN|MIN|MAX)\s*\(/i
const ADDITIVE_SQL_RE = /\b(?:COUNT|SUM)\s*\(/i
const NON_ADDITIVE_TOKENS = new Set([
    'avg',
    'average',
    'mean',
    'median',
    'min',
    'max',
    'rate',
    'ratio',
    'pct',
    'percent',
    'percentage',
    'share',
    'score',
    'index',
    'days',
    'duration',
    'latency',
    'age'
])
const ADDITIVE_TOKENS = new Set([
    'count',
    'cnt',
    'total',
    'sum',
    'qty',
    'quantity',
    'deals',
    'orders',
    'tickets',
    'records',
    'rows',
    'users',
    'items',
    'leads',
    'events',
    'sessions',
    'amount',
    'revenue',
    'sales',
    'cost',
    'spend',
    'volume',
    'units',
    'cases',
    'accounts',
    'customers',
    'value'
])
function fieldTokens(name) {
    return String(name || '')
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
}
function isNonAdditiveField(name) {
    return fieldTokens(name).some((tok) => NON_ADDITIVE_TOKENS.has(tok))
}
function hasAdditiveFieldHint(name) {
    return fieldTokens(name).some((tok) => ADDITIVE_TOKENS.has(tok))
}

export function aggregateBarRows(card, rows) {
    if (!card || card.kind !== 'bar' || card.seriesField || !Array.isArray(rows) || rows.length <= 1) {
        return { rows: Array.isArray(rows) ? rows : [], aggregated: false, nonAdditiveNote: false }
    }
    const groups = new Map()
    rows.forEach((row, index) => {
        const key = rowLabel(row, card.labelField, card)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push({ row, index })
    })
    if (groups.size === rows.length) {
        return { rows, aggregated: false, nonAdditiveNote: false }
    }
    const sql = String(card.aggregateSql || '')
    const nonAdditiveSql = NON_ADDITIVE_SQL_RE.test(sql)
    const additiveSql = ADDITIVE_SQL_RE.test(sql)
    const nonNullValues = rows.map((row) => row[card.valueField]).filter((v) => v != null)
    const looksLikeCounts =
        !sql &&
        !isNonAdditiveField(card.valueField) &&
        hasAdditiveFieldHint(card.valueField) &&
        nonNullValues.length > 0 &&
        nonNullValues.every((v) => {
            const n = Number(v)
            return Number.isFinite(n) && Number.isInteger(n) && n >= 0
        })
    if (!nonAdditiveSql && (additiveSql || looksLikeCounts)) {
        const aggregatedRows = []
        for (const items of groups.values()) {
            const first = items[0]
            let sum = 0
            let hasNumeric = false
            for (const { row } of items) {
                const raw = row[card.valueField]
                if (raw == null || raw === '') continue
                const n = Number(raw)
                if (Number.isFinite(n)) {
                    sum += n
                    hasNumeric = true
                }
            }
            const merged = { ...first.row, [card.valueField]: hasNumeric ? sum : null }
            Object.defineProperty(merged, '__sourceIndex', { value: first.index, enumerable: false })
            Object.defineProperty(merged, '__sourceIndexes', { value: items.map((item) => item.index), enumerable: false })
            Object.defineProperty(merged, '__aggregatedSum', { value: true, enumerable: false })
            aggregatedRows.push(merged)
        }
        return { rows: aggregatedRows, aggregated: true, nonAdditiveNote: false }
    }
    const allDuplicatesEqual = [...groups.values()].every((items) => {
        const vals = new Set(items.map(({ row }) => (row[card.valueField] == null ? null : Number(row[card.valueField]))))
        return vals.size <= 1
    })
    if (allDuplicatesEqual) {
        const deduped = [...groups.values()].map((items) => {
            const merged = { ...items[0].row }
            Object.defineProperty(merged, '__sourceIndex', { value: items[0].index, enumerable: false })
            Object.defineProperty(merged, '__sourceIndexes', { value: items.map((item) => item.index), enumerable: false })
            return merged
        })
        return { rows: deduped, aggregated: true, nonAdditiveNote: false }
    }
    return { rows, aggregated: false, nonAdditiveNote: true }
}

export default function Chart({ card, rows, snapshot, inspect, tallTrend = false }) {
    if (card.kind === 'scatter') return <ScatterPlot card={card} rows={rows} snapshot={snapshot} inspect={inspect} />
    const ordered = chartOrderedRows(card, rows)
    const numeric = ordered.filter(({ row }) => row[card.valueField] != null)
    const values = numeric.map(({ row }) => Number(row[card.valueField]))
    const text = (v) => displayValue(v, card.valueField, card)
    const label = (row) => rowLabel(row, card.labelField, card)
    if (card.kind === 'trend') {
        const low = Math.min(0, ...values),
            high = Math.max(1, ...values)
        const tall = tallTrend
        const vbH = tall ? 240 : 155
        const yTop = tall ? 24 : 25
        const yBottom = tall ? 216 : 130
        const ySpan = yBottom - yTop
        const point = (item, i) =>
            `${20 + (i / Math.max(1, ordered.length - 1)) * 280},${
                yBottom - ((Number(item.row[card.valueField]) - low) / (high - low)) * ySpan
            }`
        return (
            <div className='nodrag df-trend'>
                <svg viewBox={'0 0 320 ' + vbH} role='group' aria-label={card.title}>
                    {(tall ? [24, 120, 216] : [25, 77, 130]).map((y) => (
                        <line key={y} x1='20' x2='300' y1={y} y2={y} stroke='#d8e1d3' strokeDasharray='4 5' />
                    ))}
                    {card.view === 'area' &&
                        ordered.slice(1).map((entry, i) => {
                            if (entry.row[card.valueField] == null || ordered[i].row[card.valueField] == null) return null
                            const base = yBottom + (low / (high - low)) * ySpan
                            const a = point(ordered[i], i),
                                b = point(entry, i + 1)
                            return (
                                <polygon
                                    key={'area-' + i}
                                    points={[a, b, b.split(',')[0] + ',' + base, a.split(',')[0] + ',' + base].join(' ')}
                                    fill='var(--df-accent)'
                                    opacity='.2'
                                />
                            )
                        })}
                    {ordered
                        .slice(1)
                        .map((item, i) =>
                            item.row[card.valueField] != null && ordered[i].row[card.valueField] != null ? (
                                <polyline
                                    key={item.index}
                                    points={`${point(ordered[i], i)} ${point(item, i + 1)}`}
                                    fill='none'
                                    stroke='var(--df-accent, #9b7aff)'
                                    strokeWidth='3'
                                />
                            ) : null
                        )}
                    {ordered.map((item, i) =>
                        item.row[card.valueField] != null ? (
                            <ExecutiveTooltip key={item.index} card={card} row={item.row} snapshot={snapshot}>
                                <circle
                                    cx={point(item, i).split(',')[0]}
                                    cy={point(item, i).split(',')[1]}
                                    r='5'
                                    fill='var(--df-accent, #b596ff)'
                                    tabIndex={0}
                                    role='button'
                                    aria-label={`${label(item.row)}: ${text(item.row[card.valueField])}`}
                                    onClick={() => inspect(item.index)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault()
                                            inspect(item.index)
                                        }
                                    }}
                                ></circle>
                            </ExecutiveTooltip>
                        ) : null
                    )}
                </svg>
                <div className='df-chart-ends'>
                    <span>{ordered[0] ? label(ordered[0].row) : 'Not provided'}</span>
                    <span>{ordered.length ? label(ordered.at(-1).row) : 'Not provided'}</span>
                </div>
            </div>
        )
    }
    if (card.kind === 'donut') {
        const total = values.reduce((a, b) => a + b, 0)
        if (
            numeric.length !== ordered.length ||
            values.some((v) => !Number.isFinite(v) || v < 0) ||
            !Number.isFinite(total) ||
            total <= 0
        ) {
            return (
                <p role='status'>
                    A share needs known, nonnegative amounts and a positive total. Inspect the evidence to check missing or zero values.
                </p>
            )
        }
        const share = (row) =>
            (Number(row[card.valueField]) / total).toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 1 })
        const additive =
            /\b(?:COUNT|SUM)\s*\(/i.test(card.aggregateSql || '') && numeric.length === ordered.length && Number.isFinite(total)
        const center = additive ? text(total) : String(numeric.length)
        const colors = ['#a17aff', '#42c9d9', '#f49d62', '#f06b99', '#6387ff', '#b2d566', '#9babc8']
        let offset = 0
        return (
            <div className='df-composition nodrag nowheel'>
                <svg viewBox='0 0 180 180' role='group' aria-label={card.title}>
                    <circle cx='90' cy='90' r='65' fill='none' stroke='#dce4d6' strokeWidth='24' />
                    {ordered.map((item, i) => {
                        if (item.row[card.valueField] == null) return null
                        const length = total > 0 ? (Number(item.row[card.valueField]) / total) * 408.407 : 0
                        const start = offset
                        offset += length
                        return (
                            <ExecutiveTooltip key={item.index} card={card} row={item.row} snapshot={snapshot}>
                                <circle
                                    cx='90'
                                    cy='90'
                                    r='65'
                                    fill='none'
                                    stroke={colors[i % colors.length]}
                                    strokeWidth='24'
                                    strokeDasharray={`${length} ${408.407 - length}`}
                                    strokeDashoffset={-start}
                                    transform='rotate(-90 90 90)'
                                    role='button'
                                    tabIndex={0}
                                    aria-label={`${label(item.row)}: ${text(item.row[card.valueField])} · ${share(item.row)}`}
                                    onClick={() => inspect(item.index)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault()
                                            inspect(item.index)
                                        }
                                    }}
                                ></circle>
                            </ExecutiveTooltip>
                        )
                    })}
                    <text
                        x='90'
                        y='87'
                        textAnchor='middle'
                        fontSize={Math.min(28, 146 / center.length)}
                        fontWeight='600'
                        fill='currentColor'
                    >
                        {center}
                    </text>
                    <text x='90' y='104' textAnchor='middle' fontSize='11' fill='currentColor'>
                        {additive ? 'Total' : numeric.length === 1 ? 'category' : 'categories'}
                    </text>
                </svg>
                <div className='df-chart-legend'>
                    {ordered.map((item, i) => (
                        <ExecutiveTooltip key={item.index} card={card} row={item.row} snapshot={snapshot}>
                            <button onClick={() => inspect(item.index)}>
                                <i style={{ background: colors[i % colors.length] }} />
                                <span>{label(item.row)}</span>
                                <strong>
                                    {text(item.row[card.valueField])}
                                    <small>{share(item.row)}</small>
                                </strong>
                            </button>
                        </ExecutiveTooltip>
                    ))}
                </div>
            </div>
        )
    }
    if (card.kind === 'pipeline') {
        const largest = Math.max(0, ...values)
        return (
            <div className='df-pipeline nodrag nowheel'>
                {ordered.map(({ row, index }) => (
                    <ExecutiveTooltip key={index} card={card} row={row} snapshot={snapshot}>
                        <button onClick={() => inspect(index)}>
                            <span>{label(row)}</span>
                            <strong>{text(row[card.valueField])}</strong>
                            <i style={{ width: (largest ? (Number(row[card.valueField]) / largest) * 100 : 0) + '%' }} />
                        </button>
                    </ExecutiveTooltip>
                ))}
            </div>
        )
    }
    const barPrep =
        card.kind === 'bar' && !card.seriesField ? aggregateBarRows(card, rows) : { rows, aggregated: false, nonAdditiveNote: false }
    const barOrdered = barPrep.aggregated ? chartOrderedRows(card, barPrep.rows) : ordered
    const barValues = barPrep.aggregated
        ? barOrdered.filter(({ row }) => row[card.valueField] != null).map(({ row }) => Number(row[card.valueField]))
        : values
    const min = Math.min(0, ...barValues)
    const span = Math.max(0, ...barValues) - min || 1
    const origin = (-min / span) * 100
    const barValue = (row) =>
        card.comparison && row[card.valueField] == null
            ? row.period_coverage === 'Snapshot precedes period end'
                ? 'Incomplete period'
                : row.source_rows === 0
                ? 'No source rows'
                : 'Missing measure values'
            : text(row[card.valueField])
    return (
        <div className='df-bars nodrag nowheel'>
            {barPrep.nonAdditiveNote && (
                <p className='df-bar-note' role='note' style={{ margin: '0 0 6px', fontSize: 11.5, color: 'var(--df-muted)' }}>
                    Choose Stacked bars to split by series.
                </p>
            )}
            {barOrdered.map(({ row, index }) => (
                <ExecutiveTooltip key={index} card={card} row={row} snapshot={snapshot}>
                    <button
                        className='df-bar-row'
                        aria-label={`${label(row)}: ${barValue(row)} · View evidence`}
                        onClick={() =>
                            inspect(
                                Array.isArray(row.__sourceIndexes) && row.__sourceIndexes.length > 1
                                    ? {
                                          index: row.__sourceIndex,
                                          indexes: row.__sourceIndexes,
                                          summed: row.__aggregatedSum === true,
                                          value: row[card.valueField]
                                      }
                                    : typeof row.__sourceIndex === 'number'
                                    ? row.__sourceIndex
                                    : index
                            )
                        }
                    >
                        <span>{label(row)}</span>
                        <strong>{barValue(row)}</strong>
                        <span className='df-bar-rail' aria-hidden='true'>
                            {min < 0 && <b style={{ left: `${origin}%` }} />}
                            {row[card.valueField] != null && (
                                <i
                                    style={{
                                        left: `${origin + (Math.min(0, Number(row[card.valueField])) / span) * 100}%`,
                                        width: `${(Math.abs(Number(row[card.valueField])) / span) * 100}%`
                                    }}
                                />
                            )}
                        </span>
                    </button>
                </ExecutiveTooltip>
            ))}
        </div>
    )
}
Chart.propTypes = {
    card: PropTypes.object.isRequired,
    rows: PropTypes.array.isRequired,
    snapshot: PropTypes.object,
    inspect: PropTypes.func.isRequired,
    tallTrend: PropTypes.bool
}

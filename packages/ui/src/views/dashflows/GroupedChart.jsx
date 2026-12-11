import ExecutiveTooltip from './ExecutiveTooltip'
import PropTypes from 'prop-types'
import { compactMoney, formatValue, fieldLabel } from './presentation'

export default function GroupedChart({ card, rows, snapshot, inspect }) {
    const groups = new Map()
    const series = new Set()
    rows.forEach((row, index) => {
        const key = row[card.labelField]
        const category = row[card.seriesField]
        if (!groups.has(key)) groups.set(key, new Map())
        groups.get(key).set(category, { row, index })
        series.add(category)
    })
    const labels = Array.from(series)
    const amount = ({ row }) => compactMoney(row[card.valueField], card.valueField) ?? formatValue(row[card.valueField], card.valueField)
    if (card.kind === 'pivot')
        return (
            <div className='df-table-scroll nodrag nowheel'>
                <table>
                    <thead>
                        <tr>
                            <th>{fieldLabel(card.labelField)}</th>
                            {labels.map((k, i) => (
                                <th key={i}>{String(k ?? 'Unassigned')}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {Array.from(groups, ([key, group], i) => (
                            <tr key={i}>
                                <th scope='row'>{String(key ?? 'Unassigned')}</th>
                                {labels.map((k, j) => {
                                    const item = group.get(k)
                                    return (
                                        <td key={j}>
                                            {item ? (
                                                <ExecutiveTooltip card={card} row={item.row} snapshot={snapshot}>
                                                    <button onClick={() => inspect(item.index)}>{amount(item)}</button>
                                                </ExecutiveTooltip>
                                            ) : (
                                                '—'
                                            )}
                                        </td>
                                    )
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        )
    const totals = [...groups.values()].map((g) => [...g.values()].reduce((sum, { row }) => sum + Number(row[card.valueField] || 0), 0))
    const max = Math.max(1, ...totals)
    const colors = ['#a17aff', '#42c9d9', '#f49d62', '#f06b99', '#6387ff', '#b2d566', '#9babc8']
    return (
        <div className='df-stacked-bars nodrag'>
            {Array.from(groups, ([key, group], i) => (
                <div key={i}>
                    <strong>{String(key ?? 'Unassigned')}</strong>
                    <div className='df-series-track'>
                        {labels.map((k, j) => {
                            const item = group.get(k)
                            if (!item || item.row[card.valueField] == null) return null
                            const caption = String(k ?? 'Unassigned') + ' · ' + amount(item)
                            return (
                                <ExecutiveTooltip key={j} card={card} row={item.row} snapshot={snapshot}>
                                    <button
                                        aria-label={caption}
                                        onClick={() => inspect(item.index)}
                                        style={{
                                            width: (Number(item.row[card.valueField]) / max) * 100 + '%',
                                            backgroundColor: colors[j % colors.length]
                                        }}
                                    />
                                </ExecutiveTooltip>
                            )
                        })}
                    </div>
                </div>
            ))}
            <div className='df-chart-legend'>
                {labels.map((k, j) => (
                    <span key={j}>
                        <i style={{ background: colors[j % colors.length] }} />
                        {String(k ?? 'Unassigned')}
                    </span>
                ))}
            </div>
        </div>
    )
}
GroupedChart.propTypes = {
    card: PropTypes.object.isRequired,
    rows: PropTypes.array.isRequired,
    snapshot: PropTypes.object,
    inspect: PropTypes.func.isRequired
}

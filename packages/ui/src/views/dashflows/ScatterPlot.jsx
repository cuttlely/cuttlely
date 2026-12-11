import PropTypes from 'prop-types'
import ExecutiveTooltip from './ExecutiveTooltip'
import { compactMoney, fieldLabel, formatValue } from './presentation'

function scale(values, start, end) {
    const low = Math.min(...values)
    const high = Math.max(...values)
    // Normalizing first avoids overflow when the two endpoints have opposite signs.
    const magnitude = Math.max(Math.abs(high), Math.abs(low), 1)
    return (n) =>
        high === low
            ? (start + end) / 2
            : start + (end - start) * ((n / magnitude - low / magnitude) / (high / magnitude - low / magnitude))
}

export default function ScatterPlot({ card, rows, snapshot, inspect }) {
    const { labelField: x, valueField: y } = card
    const points = rows.map((row, index) => ({ row, index })).filter(({ row }) => row[x] != null && row[y] != null)
    if (!points.length) return <p>No paired observations for these axes.</p>
    const xs = points.map(({ row }) => Number(row[x])),
        ys = points.map(({ row }) => Number(row[y]))
    const xPos = scale(xs, 48, 306),
        yPos = scale(ys, 132, 16)
    const tick = (n, field) => compactMoney(n, field) ?? formatValue(n, field)
    return (
        <div className='df-scatter nodrag'>
            <svg viewBox='0 0 330 162' aria-label={card.title} role='group'>
                <path d='M48 16 V132 H306' fill='none' stroke='currentColor' />
                <g fill='currentColor' fontSize='9'>
                    <text x='46' y='147'>
                        {tick(Math.min(...xs), x)}
                    </text>
                    <text x='306' y='147' textAnchor='end'>
                        {tick(Math.max(...xs), x)}
                    </text>
                    <text x='44' y='19' textAnchor='end'>
                        {tick(Math.max(...ys), y)}
                    </text>
                    <text x='44' y='130' textAnchor='end'>
                        {tick(Math.min(...ys), y)}
                    </text>
                </g>
                {points.map(({ row, index }) => (
                    <ExecutiveTooltip key={index} card={card} row={row} snapshot={snapshot}>
                        <circle
                            cx={xPos(Number(row[x]))}
                            cy={yPos(Number(row[y]))}
                            r='5'
                            fill='var(--df-accent, #8871dc)'
                            stroke='currentColor'
                            tabIndex={0}
                            role='button'
                            aria-label={fieldLabel(x) + ' ' + row[x] + ', ' + fieldLabel(y) + ' ' + row[y]}
                            onClick={() => inspect(index)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    inspect(index)
                                }
                            }}
                        />
                    </ExecutiveTooltip>
                ))}
            </svg>
            <small>
                X · {fieldLabel(x)} / Y · {fieldLabel(y)}
            </small>
            {rows.length > points.length && <small> · {rows.length - points.length} missing coordinate(s)</small>}
        </div>
    )
}
ScatterPlot.propTypes = {
    card: PropTypes.object.isRequired,
    rows: PropTypes.array.isRequired,
    snapshot: PropTypes.object,
    inspect: PropTypes.func.isRequired
}

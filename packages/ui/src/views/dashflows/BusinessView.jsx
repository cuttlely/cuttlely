import { lazy, Suspense, useState } from 'react'
import PropTypes from 'prop-types'
import { rowLabel } from './presentation'
import { numeric, points, display } from './business'
const Plot = lazy(() => import('./BusinessPlot'))
function BusinessView({ card, rows, inspect }) {
    const [delta, setDelta] = useState(10)
    const { view, target, due, valueField } = card
    const fmt = (v) => display(v, valueField, card)
    const number = rows[0][valueField]
    const actual = Number(number)
    if (card.kind === 'metric') {
        if (!numeric(number)) return <p>No numeric observation</p>
        const progress = target > 0 ? (actual / target) * 100 : null
        const days = due ? Math.round((Date.parse(due) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000) : null
        return (
            <div className='df-business nodrag'>
                <strong>{fmt(number)}</strong>
                {view === 'scenario' ? (
                    <>
                        <label>
                            Model a {delta}% change
                            <input type='range' min='-100' max='100' value={delta} onChange={(e) => setDelta(Number(e.target.value))} />
                        </label>
                        <span>Scenario only · {fmt((actual * (1 + delta / 100)).toFixed(2))}</span>
                    </>
                ) : view === 'countdown' ? (
                    <span>
                        {due
                            ? Math.abs(days) + (days < 0 ? ' days overdue' : ' days left') + ' · ' + due + ' UTC'
                            : 'Set a deadline in card settings'}
                    </span>
                ) : !numeric(target) ? (
                    <span>Set a target in card settings</span>
                ) : (
                    <>
                        {view === 'threshold' ? (
                            <b role='status'>
                                {actual >= target ? 'At or above limit' : 'Below limit'} · {fmt(target)}
                            </b>
                        ) : view === 'variance' ? (
                            <span>
                                {fmt((actual - target).toFixed(2))} vs {fmt(target)}
                            </span>
                        ) : progress == null ? (
                            <span>Choose a positive target</span>
                        ) : (
                            <>
                                <div
                                    role='meter'
                                    aria-label='Target attainment'
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={Math.max(0, Math.min(100, progress))}
                                    className={'df-meter df-' + view}
                                    style={{ '--level': Math.max(0, Math.min(100, progress)) + '%' }}
                                />
                                <span>
                                    {progress.toFixed(1)}% of {fmt(target)}
                                </span>
                            </>
                        )}
                    </>
                )}
            </div>
        )
    }
    const data = points(card, rows)
    if (!data.length) return <p>No numeric observations</p>
    if (['scorecard', 'opportunities', 'outliers'].includes(view)) {
        const sorted = [...data].sort((a, b) => b.value - a.value)
        const q1 = sorted[Math.floor(sorted.length * 0.75)].value,
            q3 = sorted[Math.floor(sorted.length * 0.25)].value
        const items =
            view === 'outliers' ? sorted.filter(({ value }) => value > q3 + 1.5 * (q3 - q1) || value < q1 - 1.5 * (q3 - q1)) : sorted
        return (
            <div className='df-business nodrag nowheel'>
                <small>
                    {view === 'outliers' ? 'Outside 1.5 × IQR · ' : ''}
                    {Math.min(10, items.length)} shown · {items.length} matches across {rows.length} rows
                </small>
                {items.slice(0, 10).map((p) => (
                    <button key={p.index} onClick={() => inspect(p.index)}>
                        {p.name}
                        <b>{fmt(rows[p.index][valueField])}</b>
                    </button>
                ))}
            </div>
        )
    }
    if (view === 'change' || view === 'sparkline') {
        const last = rows.at(-1),
            prior = rows.at(-2)
        if (!numeric(last[valueField]) || (view === 'change' && !numeric(prior?.[valueField])))
            return <p>Latest observation or previous value unavailable</p>
        if (view === 'change')
            return (
                <div className='df-business'>
                    <strong>{fmt((Number(last[valueField]) - Number(prior[valueField])).toFixed(2))}</strong>
                    <span>Change in source order</span>
                    {rows.slice(-2).map((row, i) => (
                        <button key={i} onClick={() => inspect(rows.length - 2 + i)}>
                            {String(row[card.labelField] ?? 'Missing')} <b>{fmt(row[valueField])}</b>
                        </button>
                    ))}
                </div>
            )
    }
    // Keep gaps on a timeline rather than drawing through an unknown observation.
    const plotted =
        view === 'sparkline' && data.length !== rows.length
            ? rows.map((row, index) => ({
                  index,
                  name: rowLabel(row, card.labelField, card),
                  value: numeric(row[valueField]) ? Number(row[valueField]) : null
              }))
            : data
    return (
        <div className='nodrag nowheel'>
            {data.length !== rows.length && <small>{rows.length - data.length} missing values</small>}
            {view === 'sparkline' && <b>Latest in source order · {fmt(rows.at(-1)[valueField])}</b>}
            <Suspense fallback={<p>Drawing chart…</p>}>
                <Plot card={card} data={plotted} inspect={inspect} />
            </Suspense>
        </div>
    )
}
BusinessView.propTypes = { card: PropTypes.object.isRequired, rows: PropTypes.array.isRequired, inspect: PropTypes.func.isRequired }
export default BusinessView

import PropTypes from 'prop-types'
import { IconPlus, IconTrash } from '@tabler/icons-react'
const names = { SUM: 'Total', MEDIAN: 'Median', MIN: 'Lowest', MAX: 'Highest' }
const initial = { operation: 'COUNT', measure: '*', group: null, chart: 'metric' }
export default function FileCardPicker({ specs, columns, update, busy }) {
    const numeric = columns.filter((c) => c.type === 'numeric')
    const dimensions = columns.filter((c) => c.type !== 'numeric')
    return (
        <fieldset className='df-file-picker' disabled={busy}>
            <legend>Choose your cards</legend>
            {specs.map(({ operation, measure, group, chart }, i) => {
                const patch = (change) => update(specs.map((x, n) => (n === i ? { ...x, ...change } : x)))
                const shares = operation === 'SUM' || operation === 'COUNT'
                return (
                    <div key={i} className='df-file-fields'>
                        <label>
                            Measure
                            <select
                                value={measure}
                                onChange={(e) => patch({ measure: e.target.value, operation: e.target.value === '*' ? 'COUNT' : 'SUM' })}
                            >
                                <option value='*'>Record count</option>
                                {numeric.map((c) => (
                                    <option key={c.name} value={c.name}>
                                        {c.label || c.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {measure !== '*' && (
                            <label>
                                Calculation
                                <select
                                    value={operation}
                                    onChange={(e) =>
                                        patch({
                                            operation: e.target.value,
                                            chart: chart === 'donut' && e.target.value !== 'SUM' ? 'bar' : chart
                                        })
                                    }
                                >
                                    {Object.entries(names).map(([op, name]) => (
                                        <option value={op} key={op}>
                                            {name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                        <label>
                            Break down by
                            <select
                                value={group || ''}
                                onChange={(e) => {
                                    const field = dimensions.find((c) => c.name === e.target.value)
                                    patch({
                                        group: field?.name || null,
                                        chart: !field ? 'metric' : field.type === 'date' ? 'trend' : 'bar'
                                    })
                                }}
                            >
                                <option value=''>One number</option>
                                {dimensions.map((c) => (
                                    <option key={c.name} value={c.name}>
                                        {c.label || c.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {group && chart !== 'trend' && shares && (
                            <label>
                                Chart
                                <select value={chart} onChange={(e) => patch({ chart: e.target.value })}>
                                    <option value='bar'>Bar</option>
                                    <option value='donut'>Donut</option>
                                </select>
                            </label>
                        )}
                        <button
                            type='button'
                            disabled={specs.length === 1}
                            aria-label={'Remove card ' + (i + 1)}
                            onClick={() => update(specs.filter((_, n) => n !== i))}
                        >
                            <IconTrash size={16} />
                        </button>
                    </div>
                )
            })}
            {specs.length < 10 && (
                <button type='button' onClick={() => update([...specs, initial])}>
                    <IconPlus size={15} /> Add another card
                </button>
            )}
        </fieldset>
    )
}
FileCardPicker.propTypes = { specs: PropTypes.array, columns: PropTypes.array, update: PropTypes.func, busy: PropTypes.bool }

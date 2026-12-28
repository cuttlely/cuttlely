import PropTypes from 'prop-types'

export default function InteractivePublish({ filters = [], value, onChange, disabled = false }) {
    return (
        <fieldset disabled={disabled || (!filters.length && !value)} className='df-interactive-publish'>
            <label>
                <input
                    type='checkbox'
                    checked={!!value}
                    onChange={(e) => onChange(e.target.checked ? { filters: filters.map((f) => f.id), freshnessSeconds: 300 } : null)}
                />
                Let readers change filters
            </label>
            <p>
                {disabled
                    ? 'Interactive filters need a signed-in team publication.'
                    : 'Frozen by default. Only the selected filters can update data.'}
            </p>
            {value && (
                <>
                    {filters.map((f) => (
                        <label key={f.id}>
                            <input
                                type='checkbox'
                                checked={value.filters.includes(f.id)}
                                onChange={(e) =>
                                    onChange({
                                        ...value,
                                        filters: e.target.checked ? [...value.filters, f.id] : value.filters.filter((id) => id !== f.id)
                                    })
                                }
                            />
                            {f.label}
                        </label>
                    ))}
                    <label>
                        Reuse queried data for
                        <select
                            value={value.freshnessSeconds}
                            onChange={(e) => onChange({ ...value, freshnessSeconds: Number(e.target.value) })}
                        >
                            <option value={0}>Always query (0 seconds)</option>
                            <option value={300}>5 minutes (300 seconds)</option>
                            <option value={3600}>1 hour (3600 seconds)</option>
                            <option value={21600}>6 hours (21600 seconds)</option>
                        </select>
                    </label>
                </>
            )}
            {!filters.length && <p>Define filters in the builder first.</p>}
        </fieldset>
    )
}
InteractivePublish.propTypes = {
    filters: PropTypes.array,
    value: PropTypes.object,
    onChange: PropTypes.func.isRequired,
    disabled: PropTypes.bool
}

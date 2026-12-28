import { useId } from 'react'
import PropTypes from 'prop-types'
import { columnRole } from '../../../../harness/dashflow-card-contract.mjs'
import { fieldCompatibility, safeField } from './paramControls'
export default function FieldSelect({
    card,
    slot,
    source,
    outputColumns,
    compatibility,
    value = card[slot] || '',
    onChange,
    problems = [],
    suggestions = []
}) {
    const id = useId()
    const columns = outputColumns || source?.columns || []
    const fits = compatibility || fieldCompatibility(card.kind, columns)
    const all = slot === 'columns' ? columns.map((c) => c.name) : fits.slots?.[slot] || []
    const preferred = fits.preferred?.[slot] || []
    const choices = [...new Set([...preferred.filter((name) => all.includes(name)), ...all])].filter(
        (name) => slot !== 'seriesField' || name !== card.labelField
    )
    const manual = !!card.rowsPath
    const untested = !!value && !choices.includes(value)
    const error =
        problems
            .filter((p) => p.field === slot || (slot === 'columns' && p.field?.startsWith('columns')))
            .map((p) => p.message)
            .join(' ') || (manual && value && !safeField(value) ? 'Enter a valid field name.' : '')
    const label =
        slot === 'valueField'
            ? card.kind === 'scatter'
                ? 'Vertical axis (Y)'
                : 'Value field'
            : slot === 'labelField'
            ? card.kind === 'scatter'
                ? 'Horizontal axis (X)'
                : 'Label field'
            : slot === 'columns'
            ? 'Table column'
            : 'Series field'
    return (
        <div className='df-field'>
            <label htmlFor={id}>
                {manual ? 'Field inside nested rows' : label}
                {manual && <small> · {label}</small>}
            </label>
            {manual ? (
                <>
                    <input
                        id={id}
                        aria-label={'Field inside nested rows · ' + label}
                        aria-invalid={!!error}
                        value={value}
                        list={id + '-keys'}
                        onChange={(e) => onChange(e.target.value)}
                    />
                    <datalist id={id + '-keys'}>
                        {suggestions.map((name) => (
                            <option key={name} value={name} />
                        ))}
                    </datalist>
                    <small>Nested fields are checked when the dashboard is refreshed.</small>
                </>
            ) : (
                <select id={id} aria-invalid={!!error || untested} value={value} onChange={(e) => onChange(e.target.value)}>
                    <option value=''>Choose a field…</option>
                    {untested && <option value={value}>{value} · Not a tested column</option>}
                    {choices.map((name) => {
                        const col = columns.find((c) => c.name === name)
                        return (
                            <option key={name} value={name}>
                                {name} ({col?.role || columnRole(col?.type)}){preferred.includes(name) ? ' · Preferred type' : ''}
                            </option>
                        )
                    })}
                </select>
            )}
            {!manual && !choices.length && (
                <small>
                    {slot === 'valueField' || (slot === 'labelField' && card.kind === 'scatter')
                        ? 'This source has no numeric column. Choose another source or a table card.'
                        : 'This source has no compatible column. Choose another source.'}
                </small>
            )}
            {error && (
                <span role='alert' className='df-control-error'>
                    {error}
                </span>
            )}
        </div>
    )
}
FieldSelect.propTypes = {
    card: PropTypes.object.isRequired,
    slot: PropTypes.string.isRequired,
    source: PropTypes.object,
    outputColumns: PropTypes.array,
    compatibility: PropTypes.object,
    value: PropTypes.string,
    onChange: PropTypes.func.isRequired,
    problems: PropTypes.array,
    suggestions: PropTypes.array
}

export function TableFields({ card, source, outputColumns, problems, onChange }) {
    const columns = card.columns || []
    const update = (next) => {
        const selected = next.length ? next : undefined
        const priority =
            Array.isArray(card.priorityColumns) && selected
                ? card.priorityColumns.filter((name) => selected.includes(name))
                : card.priorityColumns
        onChange({
            columns: selected,
            ...(Array.isArray(card.priorityColumns) ? { priorityColumns: priority?.length ? priority : undefined } : {})
        })
    }
    return (
        <div className='df-table-fields'>
            {columns.map((value, index) => (
                <div key={index}>
                    <FieldSelect
                        card={card}
                        slot='columns'
                        source={source}
                        outputColumns={outputColumns}
                        problems={problems}
                        value={value}
                        onChange={(value) => update(columns.map((name, i) => (i === index ? value : name)))}
                    />
                    <button type='button' onClick={() => update(columns.filter((_, i) => i !== index))}>
                        Remove column {value || index + 1}
                    </button>
                </div>
            ))}
            <button type='button' disabled={columns.length >= 12} onClick={() => update([...columns, ''])}>
                Add column
            </button>
            {!columns.length && <small>All source columns are displayed.</small>}
        </div>
    )
}
TableFields.propTypes = {
    card: PropTypes.object.isRequired,
    source: PropTypes.object,
    outputColumns: PropTypes.array,
    problems: PropTypes.array,
    onChange: PropTypes.func.isRequired
}

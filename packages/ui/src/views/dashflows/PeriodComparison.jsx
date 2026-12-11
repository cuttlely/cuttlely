import PropTypes from 'prop-types'
import { Button, TextField, MenuItem } from '@mui/material'

export default function PeriodComparison({ editor, source, onChange }) {
    const dates = source.columns.filter((c) => ['date', 'timestamptz', 'timestamp with time zone'].includes(c.type))
    const comparison = editor.comparison
    if (!comparison && (!dates.length || !editor.aggregateSql || /GROUP\s+BY/i.test(editor.aggregateSql))) return null
    if (!comparison)
        return (
            <Button
                onClick={() =>
                    onChange({
                        ...editor,
                        kind: 'bar',
                        labelField: 'comparison_period',
                        columns: undefined,
                        filterField: undefined,
                        comparison: { dateField: dates[0].name, priorStart: '', priorEnd: '', currentStart: '', currentEnd: '' }
                    })
                }
            >
                Compare two periods
            </Button>
        )
    const change = (key, value) => onChange({ ...editor, comparison: { ...comparison, [key]: value } })
    return (
        <fieldset className='df-form'>
            <legend>Period comparison</legend>
            <TextField
                label='Comparison date column'
                select
                value={comparison.dateField}
                onChange={(e) => change('dateField', e.target.value)}
            >
                {dates.map((c) => (
                    <MenuItem key={c.name} value={c.name}>
                        {c.name}
                    </MenuItem>
                ))}
            </TextField>
            {Object.entries({
                priorStart: 'Earlier period start',
                priorEnd: 'Earlier period end (exclusive)',
                currentStart: 'Later period start',
                currentEnd: 'Later period end (exclusive)'
            }).map(([key, label]) => (
                <TextField
                    key={key}
                    label={label}
                    type='date'
                    InputLabelProps={{ shrink: true }}
                    value={comparison[key]}
                    onChange={(e) => change(key, e.target.value)}
                />
            ))}
            <small>Use equal numbers of days or whole calendar months. Dates use UTC.</small>
            <Button onClick={() => onChange({ ...editor, comparison: undefined, kind: 'metric', labelField: '' })}>
                Remove comparison
            </Button>
        </fieldset>
    )
}
PeriodComparison.propTypes = {
    editor: PropTypes.object.isRequired,
    source: PropTypes.object.isRequired,
    onChange: PropTypes.func.isRequired
}

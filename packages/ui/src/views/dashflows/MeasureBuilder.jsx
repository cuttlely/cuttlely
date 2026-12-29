import { useState } from 'react'
import PropTypes from 'prop-types'
import { Button, MenuItem, TextField } from '@mui/material'

export default function MeasureBuilder({ source, editor, onChange }) {
    const fields = (source?.columns || []).filter((column) => /^[a-z_][a-z0-9_]*$/i.test(column.name))
    const [operation, setOperation] = useState('COUNT')
    const [measure, setMeasure] = useState('*')
    const [dimension, setDimension] = useState('')
    const [advanced, setAdvanced] = useState(Boolean(editor.aggregateSql))
    const apply = () => {
        const alias = measure === '*' ? 'row_count' : operation.toLowerCase() + '_' + measure
        const aggregateSql =
            'SELECT ' +
            (dimension ? dimension + ', ' : '') +
            operation +
            '(' +
            measure +
            ') AS ' +
            alias +
            ' FROM source' +
            (dimension ? ' GROUP BY ' + dimension : '')
        onChange({
            ...editor,
            aggregateSql,
            kind: dimension
                ? ['trend', 'donut', 'pipeline'].includes(editor.kind)
                    ? editor.kind
                    : operation === 'MEDIAN'
                    ? 'trend'
                    : 'bar'
                : 'metric',
            valueField: alias,
            labelField: dimension
        })
    }
    return (
        <fieldset className='df-form'>
            <legend>Calculate a measure</legend>
            <TextField
                label='Calculation'
                select
                value={operation}
                onChange={(e) => {
                    setOperation(e.target.value)
                    if (e.target.value !== 'COUNT' && measure === '*') setMeasure('')
                }}
            >
                {['COUNT', 'SUM', 'MIN', 'MAX', 'MEDIAN'].map((name) => (
                    <MenuItem key={name} value={name}>
                        {name}
                    </MenuItem>
                ))}
            </TextField>
            <TextField label='Measure column' select value={measure} onChange={(e) => setMeasure(e.target.value)}>
                {operation === 'COUNT' && <MenuItem value='*'>All rows</MenuItem>}
                {fields
                    .filter(
                        (c) =>
                            operation === 'COUNT' ||
                            /^(int[248]|numeric|decimal|float[48]|integer|bigint|smallint|real|double precision)$/i.test(c.type)
                    )
                    .map((c) => (
                        <MenuItem key={c.name} value={c.name}>
                            {c.name}
                        </MenuItem>
                    ))}
            </TextField>
            <TextField label='Group by' select value={dimension} onChange={(e) => setDimension(e.target.value)}>
                <MenuItem value=''>Entire dataset</MenuItem>
                {fields.map((c) => (
                    <MenuItem key={c.name} value={c.name}>
                        {c.name}
                    </MenuItem>
                ))}
            </TextField>
            <Button disabled={!measure} onClick={apply}>
                Apply calculation
            </Button>
            <Button onClick={() => setAdvanced(!advanced)}>{advanced ? 'Hide SQL' : 'Advanced: edit SQL'}</Button>
            {advanced && (
                <TextField
                    label='Calculation SQL'
                    multiline
                    minRows={2}
                    value={editor.aggregateSql || ''}
                    onChange={(e) => onChange({ ...editor, aggregateSql: e.target.value || undefined })}
                    helperText='Use SELECT with SUM, COUNT, MIN, MAX or MEDIAN over source. Match the output alias to the value field below.'
                />
            )}
            {editor.aggregateSql && (
                <Button onClick={() => onChange({ ...editor, aggregateSql: undefined, valueField: '', labelField: '' })}>
                    Use source columns
                </Button>
            )}
        </fieldset>
    )
}
MeasureBuilder.propTypes = { source: PropTypes.object, editor: PropTypes.object.isRequired, onChange: PropTypes.func.isRequired }

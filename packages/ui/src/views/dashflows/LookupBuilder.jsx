import { useState } from 'react'
import { Autocomplete, Button, MenuItem, TextField } from '@mui/material'
import PropTypes from 'prop-types'

export default function LookupBuilder({ sources, primary, lookup, onChange }) {
    const [parameters, setParameters] = useState(JSON.stringify(lookup?.params || {}, null, 2))
    const [error, setError] = useState('')
    const secondary = sources.find((s) => s.key === lookup?.source)
    const edit = (key, value) => onChange({ ...lookup, [key]: value })
    return (
        <details className='df-form'>
            <summary>Add columns from another dataset</summary>
            <p>Choose one row per lookup key. Duplicate keys stop the refresh so a deal contributes its amount once.</p>
            <Autocomplete
                options={sources.filter((s) => s.columns?.length)}
                value={secondary || null}
                getOptionLabel={(s) => s.displayName || s.name + ' · ' + s.specialist}
                onChange={(_, choice) => {
                    setParameters('{}')
                    setError('')
                    onChange(
                        choice
                            ? { source: choice.key, hash: choice.hash, params: {}, leftKey: '', rightKey: '', field: '', alias: '' }
                            : undefined
                    )
                }}
                renderInput={(props) => <TextField {...props} label='Lookup dataset' />}
            />
            {secondary && (
                <>
                    {[
                        [primary, 'leftKey', 'Key in the primary dataset'],
                        [secondary, 'rightKey', 'Unique key in the lookup'],
                        [secondary, 'field', 'Field to add']
                    ].map(([src, key, label]) => (
                        <TextField key={key} select label={label} value={lookup[key] || ''} onChange={(e) => edit(key, e.target.value)}>
                            {src.columns.map((c) => (
                                <MenuItem key={c.name} value={c.name}>
                                    {c.name}
                                </MenuItem>
                            ))}
                        </TextField>
                    ))}
                    <TextField label='New column name' value={lookup.alias} onChange={(e) => edit('alias', e.target.value)} />
                    {!!secondary.params?.length && (
                        <TextField
                            label='Lookup parameters (JSON)'
                            multiline
                            value={parameters}
                            error={!!error}
                            helperText={error}
                            onChange={(e) => {
                                setParameters(e.target.value)
                                try {
                                    const value = JSON.parse(e.target.value)
                                    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error()
                                    edit('params', value)
                                    setError('')
                                } catch {
                                    edit('params', null)
                                    setError('Enter a JSON object.')
                                }
                            }}
                        />
                    )}
                    <Button onClick={() => onChange(undefined)}>Remove lookup</Button>
                </>
            )}
        </details>
    )
}
LookupBuilder.propTypes = {
    sources: PropTypes.array.isRequired,
    primary: PropTypes.object.isRequired,
    lookup: PropTypes.object,
    onChange: PropTypes.func.isRequired
}

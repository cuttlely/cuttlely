import { useEffect, useId, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { canonicalDigits, paramControl, paramLabel, paramProblem } from './paramControls'

function dateTimeLocalValue(raw) {
    return String(raw).replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2')
}

function DateTimeWithZone({ value, onChange, label, inputProps }) {
    const split = (raw) => {
        const zone = /(Z|[+-]\d{2}:\d{2})$/.exec(raw)
        const local = zone ? raw.slice(0, -zone[0].length) : raw
        return { local: dateTimeLocalValue(local), zone: zone?.[0] || 'Z' }
    }
    const [parts, setParts] = useState(() => split(String(value)))
    const emitted = useRef(String(value))
    useEffect(() => {
        if (String(value) !== emitted.current) {
            emitted.current = String(value)
            setParts(split(String(value)))
        }
    }, [value])
    const edit = (patch) => {
        const next = { ...parts, ...patch }
        setParts(next)
        const result = next.local ? next.local + next.zone : undefined
        emitted.current = result || ''
        onChange(result)
    }
    return (
        <div className='df-datetime'>
            <input {...inputProps} type='datetime-local' step='any' value={parts.local} onChange={(e) => edit({ local: e.target.value })} />
            <input
                type='text'
                aria-label={label + ' time zone'}
                placeholder='Z or +00:00'
                value={parts.zone}
                onChange={(e) => edit({ zone: e.target.value })}
            />
        </div>
    )
}
DateTimeWithZone.propTypes = {
    value: PropTypes.any,
    onChange: PropTypes.func.isRequired,
    label: PropTypes.string.isRequired,
    inputProps: PropTypes.object.isRequired
}

function Parameter({ spec, value, onChange, problems }) {
    const id = useId()
    const [search, setSearch] = useState('')
    const control = spec.type === 'bool' ? 'boolean' : spec.control || paramControl(spec)
    const effective = value ?? spec.default ?? ''
    const [raw, setRaw] = useState(String(effective))
    useEffect(() => {
        setRaw((current) => (canonicalDigits(current) === String(effective) ? current : String(effective)))
    }, [effective])
    const error =
        problems
            .filter((p) => p.field === 'params.' + spec.name || p.field === 'params[' + spec.name + ']' || p.name === spec.name)
            .map((p) => p.message)
            .join(' ') || paramProblem(spec, effective)
    const choices = control === 'boolean' ? [true, false] : spec.allowedValues || []
    const selected = choices.findIndex((v) =>
        ['int8', 'numeric'].includes(spec.type) ? canonicalDigits(v) === canonicalDigits(effective) : v === effective
    )
    const inputProps = { id, 'aria-invalid': !!error, 'aria-describedby': id + '-help' }
    return (
        <div className='df-param'>
            <label htmlFor={id}>
                {paramLabel(spec)} <small>({spec.type})</small>
            </label>
            {control === 'choice' && choices.length > 8 && (
                <input
                    aria-label={'Search ' + paramLabel(spec) + ' choices'}
                    type='search'
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                />
            )}
            {['choice', 'boolean'].includes(control) ? (
                <select
                    {...inputProps}
                    value={selected < 0 ? (effective === '' ? '' : 'saved') : String(selected)}
                    onChange={(e) => {
                        const raw = e.target.value === '' ? undefined : choices[Number(e.target.value)]
                        onChange(
                            ['int8', 'numeric'].includes(spec.type) && raw !== undefined ? canonicalDigits(raw, spec.type === 'int8') : raw
                        )
                    }}
                >
                    <option value=''>{spec.default !== undefined ? 'Use default' : 'Choose…'}</option>
                    {selected < 0 && effective !== '' && (
                        <option disabled value='saved'>
                            {String(effective)}
                        </option>
                    )}
                    {choices.map(
                        (v, index) =>
                            (!search || String(v).toLowerCase().includes(search.toLowerCase()) || index === selected) && (
                                <option key={index} value={String(index)}>
                                    {control === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}
                                </option>
                            )
                    )}
                </select>
            ) : control === 'datetime' && spec.type === 'timestamptz' ? (
                <DateTimeWithZone inputProps={inputProps} label={paramLabel(spec)} value={effective} onChange={onChange} />
            ) : (
                <input
                    {...inputProps}
                    type={control === 'date' ? 'date' : control === 'datetime' && spec.type === 'timestamp' ? 'datetime-local' : 'text'}
                    step={control === 'datetime' ? 'any' : undefined}
                    inputMode={control === 'integer' ? 'numeric' : control === 'decimal' ? 'decimal' : undefined}
                    value={
                        ['integer', 'decimal'].includes(control)
                            ? raw
                            : control === 'datetime' && spec.type === 'timestamp'
                            ? dateTimeLocalValue(effective)
                            : String(effective)
                    }
                    onChange={(e) => {
                        setRaw(e.target.value)
                        onChange(
                            e.target.value === ''
                                ? undefined
                                : ['integer', 'decimal'].includes(control)
                                ? canonicalDigits(e.target.value, control === 'integer')
                                : e.target.value
                        )
                    }}
                />
            )}
            <small id={id + '-help'}>{spec.help}</small>
            {error && (
                <span role='alert' className='df-control-error'>
                    {error}
                </span>
            )}
        </div>
    )
}
Parameter.propTypes = {
    spec: PropTypes.object.isRequired,
    value: PropTypes.any,
    onChange: PropTypes.func.isRequired,
    problems: PropTypes.array.isRequired
}
export default function ParamControls({ specs = [], params = {}, onChange, problems = [] }) {
    return (
        <div className='df-parameter-grid'>
            {specs.map((spec) => (
                <Parameter
                    key={spec.name}
                    spec={spec}
                    value={params[spec.name]}
                    problems={problems}
                    onChange={(value) => {
                        const next = { ...params }
                        if (value === undefined) delete next[spec.name]
                        else next[spec.name] = value
                        onChange(next)
                    }}
                />
            ))}
        </div>
    )
}
ParamControls.propTypes = {
    specs: PropTypes.array,
    params: PropTypes.object,
    onChange: PropTypes.func.isRequired,
    problems: PropTypes.array
}

import { useState } from 'react'
import PropTypes from 'prop-types'
import { defaultType, displayValue, fieldLabel, humanColumns, protectedField, withUnits } from './presentation'

const types = { currency: 'Currency', number: 'Number', percent: 'Percentage', integer: 'Integer', date: 'Date' }
const currencies = [
    'USD',
    'EUR',
    'GBP',
    'CAD',
    'AUD',
    'JPY',
    'INR',
    'BRL',
    'CHF',
    'CNY',
    'DKK',
    'HKD',
    'KRW',
    'MXN',
    'NOK',
    'NZD',
    'SEK',
    'SGD',
    'ZAR'
]
const scales = { auto: 'Automatic', full: 'Full value', thousands: 'Thousands', millions: 'Millions', billions: 'Billions' }
const dates = { short: 'Short', long: 'Long', iso: 'YYYY-MM-DD', regional: 'Regional' }

function Select({ label, value, options, onChange }) {
    return (
        <label>
            {label}
            <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
                {Object.entries(options).map(([key, text]) => (
                    <option key={key} value={key}>
                        {text}
                    </option>
                ))}
            </select>
        </label>
    )
}
Select.propTypes = {
    label: PropTypes.string.isRequired,
    value: PropTypes.string.isRequired,
    options: PropTypes.object.isRequired,
    onChange: PropTypes.func.isRequired
}

export default function DisplaySettings({ card, snapshot, columns, onChange }) {
    const [preferred, select] = useState('')
    const rows = snapshot?.rows || []
    const fields =
        card.kind === 'table'
            ? card.columns?.length
                ? card.columns
                : rows.length
                ? humanColumns(rows)
                : columns || []
            : [card.valueField, card.labelField, card.seriesField]
    const keys = [...new Set(fields.filter((k) => k && !protectedField(k)))].slice(0, 12)
    const field = keys.includes(preferred) ? preferred : keys[0]
    if (!field) return null
    const effective = withUnits(card, snapshot)
    const auto = defaultType(effective, field)
    const setting = card.formats?.[field]
    const row = rows.find((r) => r[field] != null && r[field] !== '')
    function change(next) {
        const formats = Object.fromEntries(Object.entries(card.formats || {}).filter(([k]) => k !== field && keys.includes(k)))
        if (next) formats[field] = next
        onChange(Object.keys(formats).length ? formats : undefined)
    }
    const update = (key, value) => change({ ...setting, [key]: value })
    const sample = row && displayValue(row[field], field, effective, false, row)
    const detail = row && displayValue(row[field], field, effective, true, row)
    return (
        <details className='df-value-settings'>
            <summary>Display formatting</summary>
            <div className='df-value-inputs'>
                {keys.length > 1 && (
                    <Select
                        label='Field'
                        value={field}
                        options={Object.fromEntries(keys.map((k) => [k, fieldLabel(k)]))}
                        onChange={select}
                    />
                )}
                <Select
                    label='Display as'
                    value={setting?.type || 'auto'}
                    options={{ auto: types[auto] ? 'Auto · ' + types[auto] : 'Auto', ...types }}
                    onChange={(type) => change(type === 'auto' ? null : { type })}
                />
                {setting?.type === 'currency' && (
                    <Select
                        label='Currency'
                        value={setting.currency || ''}
                        options={{ '': 'Reporting symbol ($)', ...Object.fromEntries(currencies.map((k) => [k, k])) }}
                        onChange={(v) => update('currency', v || undefined)}
                    />
                )}
                {setting?.type === 'date' && (
                    <Select
                        label='Date style'
                        value={setting.dateStyle || 'short'}
                        options={dates}
                        onChange={(v) => update('dateStyle', v)}
                    />
                )}
                {setting && setting.type !== 'date' && (
                    <>
                        {setting.type !== 'integer' && (
                            <Select
                                label='Decimal places'
                                value={String(setting.decimals ?? 'auto')}
                                options={{ auto: 'Automatic', ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, String(i)])) }}
                                onChange={(v) => update('decimals', v === 'auto' ? undefined : Number(v))}
                            />
                        )}
                        {setting.type !== 'percent' && (
                            <Select
                                label='Display scale'
                                value={setting.scale || 'auto'}
                                options={scales}
                                onChange={(v) => update('scale', v)}
                            />
                        )}
                        <Select
                            label='Negative values'
                            value={setting.accounting ? 'brackets' : 'minus'}
                            options={{ minus: 'Minus sign', brackets: 'Parentheses' }}
                            onChange={(v) => update('accounting', v === 'brackets')}
                        />
                    </>
                )}
                {row && (
                    <output>
                        <span>{fieldLabel(field)}</span>
                        <strong>{sample}</strong>
                        {detail !== sample && <small>In evidence · {detail}</small>}
                    </output>
                )}
                {setting?.type === 'currency' && <small>Source currency codes take priority. No exchange rates are applied.</small>}
                {setting?.type === 'percent' && <small>Values are percentage points. 25 displays as 25%.</small>}
                {setting && (
                    <button type='button' onClick={() => change(null)}>
                        Reset to automatic
                    </button>
                )}
            </div>
        </details>
    )
}
DisplaySettings.propTypes = {
    card: PropTypes.object.isRequired,
    snapshot: PropTypes.object,
    columns: PropTypes.array,
    onChange: PropTypes.func.isRequired
}

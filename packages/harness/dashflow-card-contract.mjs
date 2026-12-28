// Tested PostgreSQL numeric types, shared by validation and configuration.
export const NUMERIC_COLUMN_TYPES = new Set([
    'numeric',
    'int2',
    'int4',
    'int8',
    'float4',
    'float8',
    'smallint',
    'integer',
    'bigint',
    'real',
    'double precision'
])
export function columnRole(type) {
    const value = String(type || '')
        .trim()
        .toLowerCase()
    if (NUMERIC_COLUMN_TYPES.has(value)) return 'number'
    if (['date', 'timestamp', 'timestamptz', 'timestamp with time zone', 'timestamp without time zone'].includes(value)) return 'time'
    if (['bool', 'boolean'].includes(value)) return 'boolean'
    if (['text', 'varchar', 'character varying', 'char', 'character', 'bpchar', 'name', 'citext'].includes(value)) return 'text'
    return 'other'
}
const value = Object.freeze({ required: true, accept: ['number'], prefer: ['number'] })
const label = Object.freeze({ required: true, accept: null, prefer: ['text', 'time'] })
const series = Object.freeze({ required: true, accept: null, prefer: ['text'], differentFrom: 'labelField' })
export const CARD_FIELD_CONTRACT = Object.freeze({
    metric: { valueField: value },
    bar: { valueField: value, labelField: label },
    donut: { valueField: value, labelField: label },
    pipeline: { valueField: value, labelField: label },
    trend: { valueField: value, labelField: { ...label, prefer: ['time'] } },
    scatter: { valueField: value, labelField: { required: true, accept: ['number'], prefer: ['number'] } },
    pivot: { valueField: value, labelField: label, seriesField: series },
    stacked: { valueField: value, labelField: label, seriesField: series },
    table: { valueField: { ...value, required: false } }
})
export function fieldCompatibility(kind, columns) {
    const contract = CARD_FIELD_CONTRACT[kind]
    const slots = { valueField: [], labelField: [], seriesField: [] }
    const preferred = { valueField: [], labelField: [], seriesField: [] }
    const missing = []
    const typed = (columns || []).map((column) => ({ name: column.name, role: columnRole(column.type) }))
    for (const [slot, rule] of Object.entries(contract || {})) {
        const accepted = typed.filter((column) => !rule.accept || rule.accept.includes(column.role))
        slots[slot] = accepted.map((column) => column.name)
        preferred[slot] = rule.prefer.flatMap((role) => accepted.filter((column) => column.role === role).map((column) => column.name))
        if (rule.required && !accepted.length)
            missing.push({
                slot,
                code: slot === 'valueField' ? 'value_field_missing' : slot === 'labelField' ? 'label_field_missing' : 'series_missing'
            })
        if (rule.differentFrom && accepted.length === 1 && slots[rule.differentFrom].length < 2)
            missing.push({ slot, code: 'series_missing' })
    }
    const roles = new Set(typed.map((column) => column.role))
    const explanation = missing.length
        ? missing.some((entry) => entry.slot === 'valueField')
            ? 'No numeric column for a value'
            : missing.some((entry) => entry.slot === 'seriesField')
            ? 'Needs distinct label and series columns'
            : 'No compatible column for the horizontal axis'
        : roles.has('number')
        ? roles.has('time')
            ? 'Contains numeric measures and a date field'
            : 'Contains numeric measures'
        : 'Contains fields for a table'
    return { compatible: !!contract && !missing.length, slots, preferred, missing, explanation }
}
export function paramControl(spec) {
    if (spec.type === 'bool') return 'boolean'
    if (Array.isArray(spec.allowedValues) && spec.allowedValues.length) return 'choice'
    return { date: 'date', timestamp: 'datetime', timestamptz: 'datetime', int8: 'integer', numeric: 'decimal' }[spec.type] || 'text'
}

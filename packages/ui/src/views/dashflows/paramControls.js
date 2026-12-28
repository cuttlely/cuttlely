import { CARD_FIELD_CONTRACT, fieldCompatibility, paramControl } from '../../../../harness/dashflow-card-contract.mjs'
export { fieldCompatibility, paramControl }

export function exactParamsFromJson(text) {
    // Inspect tokens before JSON parsing can round a number. Quoted strings are skipped.
    const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
    for (const [token] of text.matchAll(tokens)) {
        if (token[0] !== '"' && String(Number(token)) !== token) throw Error('Put large or decimal numbers in quotes to keep them exact.')
    }
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Enter a JSON parameter object.')
    return value
}
export const paramLabel = (spec) => spec.label || spec.name.replaceAll('_', ' ')
export const safeField = (value) =>
    typeof value === 'string' && !!value.trim() && value.length <= 160 && !['__proto__', 'prototype', 'constructor'].includes(value)
export function canonicalDigits(value, integer = false) {
    if (!/^-?\d+(\.\d+)?$/.test(String(value)) || (integer && String(value).includes('.'))) return String(value)
    const [whole, fraction = ''] = String(value).split('.')
    const digits = BigInt(whole).toString()
    const decimal = fraction.replace(/0+$/, '')
    const sign = whole.startsWith('-') && digits === '0' && /[1-9]/.test(decimal) ? '-' : ''
    return sign + digits + (decimal ? '.' + decimal : '')
}
function decimalCompare(a, b) {
    const parts = [a, b].map((v) => String(v).split('.'))
    const places = Math.max(...parts.map((p) => (p[1] || '').length))
    const [x, y] = parts.map(([whole, fraction = '']) => BigInt(whole + fraction.padEnd(places, '0')))
    return x < y ? -1 : x > y ? 1 : 0
}
export function paramProblem(spec, value) {
    if (value === undefined || value === null || value === '') return spec.required ? 'This parameter is required.' : ''
    const s = String(value)
    const numeric = ['int8', 'numeric'].includes(spec.type)
    if (spec.type === 'bool' && typeof value !== 'boolean') return 'Choose Yes or No.'
    if (spec.type === 'text' && typeof value !== 'string') return 'Enter text.'
    if (numeric) {
        if (
            !/^-?\d+(\.\d+)?$/.test(s) ||
            (spec.type === 'int8' && (s.includes('.') || (typeof value === 'number' && !Number.isSafeInteger(value))))
        )
            return 'Enter an exact number.'
        if (spec.type === 'int8' && (BigInt(s) < -9223372036854775808n || BigInt(s) > 9223372036854775807n))
            return 'Enter a signed 64-bit integer.'
    }
    if (['date', 'timestamp', 'timestamptz'].includes(spec.type)) {
        const day = s.slice(0, 10)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
            return 'Enter a valid date.'
        if (spec.type === 'date') {
            if (s.length !== 10) return 'Enter a valid date.'
        } else {
            const time =
                spec.type === 'timestamp'
                    ? /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?$/
                    : /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?(Z|[+-](\d{2}):(\d{2}))$/
            const match = time.exec(s)
            if (!match || +match[1] > 23 || +match[2] > 59 || +match[3] > 59 || (match[6] && (+match[6] > 15 || +match[7] > 59)))
                return 'Enter a valid date and time, including the time zone when required.'
        }
    }
    const equal = (choice) => (numeric ? canonicalDigits(choice) === canonicalDigits(value) : choice === value)
    if (spec.allowedValues?.length && !spec.allowedValues.some(equal)) return 'Choose a declared value.'
    try {
        const compare = (bound) => (numeric ? decimalCompare(s, bound) : s < String(bound) ? -1 : s > String(bound) ? 1 : 0)
        if ((spec.min !== undefined && compare(spec.min) < 0) || (spec.max !== undefined && compare(spec.max) > 0))
            return 'Value is outside the allowed bounds.'
    } catch {
        return 'Enter a valid value.'
    }
    return ''
}
export function advancedOpen(card, specs = []) {
    return !!(
        card.rowsPath ||
        card.completePath ||
        card.selectionCountPath ||
        Object.entries(card.params || {}).some(([name, value]) => {
            const spec = specs.find((p) => p.name === name)
            return !spec || !!paramProblem({ ...spec, min: undefined, max: undefined, required: false }, value)
        })
    )
}
export function previousCatalogSource(items, card) {
    return items.find((item) => (item.key === card.source || item.aliasKeys?.includes(card.source)) && item.hash === card.hash) || null
}
export function reconcileCardForSource(card, nextSource, kind, previousSource = null) {
    const next = { ...card, source: nextSource.key, hash: nextSource.hash, params: {} }
    const cleared = []
    const remove = (field) => {
        if (card[field] !== undefined && card[field] !== '') cleared.push({ field, was: card[field] })
        delete next[field]
    }
    const compatibility = fieldCompatibility(kind, nextSource.columns)
    for (const field of ['valueField', 'labelField', 'seriesField']) {
        if (
            card.rowsPath ||
            !CARD_FIELD_CONTRACT[kind]?.[field] ||
            !compatibility.slots[field].includes(card[field]) ||
            (field === 'seriesField' && card[field] === next.labelField)
        )
            remove(field)
    }
    for (const [name, value] of Object.entries(card.params || {})) {
        const before = previousSource?.params?.find((p) => p.name === name)
        const after = nextSource.params?.find((p) => p.name === name)
        if (before && after && before.type === after.type && !paramProblem(after, value)) next.params[name] = value
        else cleared.push({ field: 'params.' + name, was: value })
    }
    for (const field of [
        'rowsPath',
        'completePath',
        'selectionCountPath',
        'selectionTotalPath',
        'aggregateSql',
        'lookup',
        'comparison',
        'columns',
        'priorityColumns',
        'filterField',
        'formats',
        'unitHint',
        'drilldown'
    ])
        remove(field)
    return { card: next, cleared }
}
export function applyStagedCard(draftCard, patch = {}) {
    const card = { ...draftCard }
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete card[key]
        else card[key] = value
    }
    return card
}

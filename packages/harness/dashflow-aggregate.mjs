// Both the visual measure builder and the SQL input save the same expression.
// Evaluate only a complete, verified pin result. Never execute user SQL on the application database.
const query =
    /^SELECT\s+(?:(\w+)\s*,\s*)?(SUM|COUNT|MIN|MAX|MEDIAN)\s*\(\s*(\*|\w+)\s*\)\s+AS\s+(\w+)\s+FROM\s+source(?:\s+GROUP\s+BY\s+(\w+))?\s*;?$/i
const numeric = new Set([
    'int2',
    'int4',
    'int8',
    'float4',
    'float8',
    'numeric',
    'decimal',
    'integer',
    'bigint',
    'smallint',
    'real',
    'double precision'
])
export function describeAggregate(sql, columns) {
    const parts = typeof sql === 'string' && sql.length <= 2000 && query.exec(sql.trim())
    if (!parts)
        throw new Error('Use SELECT [dimension,] SUM, MIN, MAX, MEDIAN or COUNT(field) AS measure FROM source [GROUP BY dimension].')
    const [, dimension, fn, field, alias, group] = parts
    const operation = fn.toUpperCase()
    const available = new Map(columns.map((item) => [item.name, item.type]))
    if (dimension !== group || (dimension && !available.has(dimension)))
        throw new Error('Choose the same tested dimension in SELECT and GROUP BY.')
    if (alias === dimension || ['__proto__', 'constructor', 'prototype'].includes(alias)) throw new Error('Choose a distinct measure name.')
    if (field === '*' ? operation !== 'COUNT' : !available.has(field)) throw new Error('Choose a tested measure field, or COUNT(*).')
    if (operation !== 'COUNT' && !numeric.has(available.get(field))) throw new Error('Choose a numeric field for this measure.')
    return {
        dimension,
        operation,
        field,
        alias,
        columns: [...(dimension ? [{ name: dimension, type: available.get(dimension) }] : []), { name: alias, type: 'numeric' }]
    }
}

function decimal(value) {
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value))
    if (!match || String(value).length > 1000 || Math.abs(Number(match[4] || 0)) > 1000)
        throw new Error('A measure value exceeds the supported decimal range.')
    let scale = (match[3] || '').length - Number(match[4] || 0)
    let units = BigInt(match[1] + match[2] + (match[3] || ''))
    if (scale < 0) {
        units *= 10n ** BigInt(-scale)
        scale = 0
    }
    return { units, scale }
}

// Keep the midpoint exact for even-sized samples, including beyond Number's precision.
function median(sample) {
    if (!sample.length) return null
    const scale = sample.reduce((max, x) => Math.max(max, x.scale), 0)
    const sorted = sample.map((x) => x.units * 10n ** BigInt(scale - x.scale)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const mid = Math.floor(sorted.length / 2)
    if (sorted.length % 2) return { units: sorted[mid], scale }
    const sum = sorted[mid - 1] + sorted[mid]
    return sum % 2n === 0n ? { units: sum / 2n, scale } : { units: sum * 5n, scale: scale + 1 }
}

export function aggregateRows(rows, { dimension, operation, field, alias }) {
    const groups = new Map()
    const empty = () => ({ count: 0, total: null, sample: operation === 'MEDIAN' ? [] : null })
    if (!dimension) groups.set(null, empty())
    for (const row of rows) {
        const key = dimension ? row[dimension] : null
        if (dimension && (key === undefined || (key !== null && typeof key === 'object')))
            throw new Error('The grouping field must be scalar.')
        if (!groups.has(key)) groups.set(key, empty())
        const state = groups.get(key)
        if (field !== '*' && !Object.hasOwn(row, field)) throw new Error('A source row is missing the requested measure.')
        if (field !== '*' && row[field] === null) continue
        state.count++
        if (operation === 'COUNT') continue
        const next = decimal(row[field])
        if (state.sample) {
            state.sample.push(next)
            continue
        }
        if (!state.total) {
            state.total = next
            continue
        }
        const scale = Math.max(next.scale, state.total.scale)
        const a = state.total.units * 10n ** BigInt(scale - state.total.scale)
        const b = next.units * 10n ** BigInt(scale - next.scale)
        const units = operation === 'SUM' ? a + b : operation === 'MIN' ? (a < b ? a : b) : a > b ? a : b
        state.total = { units, scale }
    }
    return Array.from(groups, ([key, state]) => {
        const { count } = state
        const total = state.sample ? median(state.sample) : state.total
        let amount = null
        if (total) {
            const digits = String(total.units < 0n ? -total.units : total.units).padStart(total.scale + 1, '0')
            amount =
                (total.units < 0n ? '-' : '') + (total.scale ? digits.slice(0, -total.scale) + '.' + digits.slice(-total.scale) : digits)
        }
        return { ...(dimension ? { [dimension]: key } : {}), [alias]: operation === 'COUNT' ? count : amount }
    })
}

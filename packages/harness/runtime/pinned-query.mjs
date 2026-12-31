import { checkReadOnlySql } from './analyst-relations.mjs'
import { createHash } from 'node:crypto'

export const PINNED_PREFIX = 'pq_'
export const PINNED_TOOL_RE = /(^|__)pq_[a-z0-9_]+$/
export const PARAM_TYPES = Object.freeze(['text', 'int8', 'numeric', 'date', 'timestamp', 'timestamptz', 'bool'])
export const isPinnedToolName = (name) => typeof name === 'string' && PINNED_TOOL_RE.test(name)
export const pinnedQueriesEnabled = (env = process.env) => env.CUTTLELY_PINNED_QUERIES === '1' || env.CUTTLELY_PINNED_QUERIES === 'true'
export class PinnedQueryError extends Error {
    constructor(message, code = 'invalid_query') {
        super(message)
        this.name = 'PinnedQueryError'
        this.code = code
        this.outcome = 'expected'
        this.cuttlelyOutcome = 'expected'
    }
}
export class PinnedParamError extends PinnedQueryError {
    constructor(message) {
        super(message, 'invalid_params')
        this.name = 'PinnedParamError'
    }
}
const fail = (message, code) => {
    throw new PinnedQueryError(message, code)
}
const canonical = (v) =>
    Array.isArray(v)
        ? v.map(canonical)
        : v && typeof v === 'object'
        ? Object.fromEntries(
              Object.keys(v)
                  .sort()
                  .map((k) => [k, canonical(v[k])])
          )
        : v
const json = (v) => JSON.stringify(canonical(v))
const hash = (v) => createHash('sha256').update(v).digest('hex')
const normal = (s) => {
    const text = String(s).replace(/\s+/g, ' ')
    let end = text.length
    while (end > 0 && (text[end - 1] === ';' || text[end - 1] === ' ')) end--
    return text.slice(0, end).trim()
}

// Position-aware lexer. Quoted text never contributes parameters or clause words.
function scan(sql, allowPositional = false) {
    const tokens = []
    let depth = 0
    for (let i = 0; i < sql.length; ) {
        const start = i,
            c = sql[i],
            pair = sql.slice(i, i + 2)
        if (/\s/.test(c)) {
            i++
            continue
        }
        if (pair === '--') {
            const end = sql.slice(i).search(/[\r\n]/)
            i = end < 0 ? sql.length : i + end
            continue
        }
        if (pair === '/*') {
            let nesting = 1
            i += 2
            while (i < sql.length && nesting) {
                if (sql.slice(i, i + 2) === '/*') {
                    nesting++
                    i += 2
                } else if (sql.slice(i, i + 2) === '*/') {
                    nesting--
                    i += 2
                } else i++
            }
            if (nesting) fail('Unclosed SQL comment.', 'syntax')
            continue
        }
        if (c === "'" || c === '"') {
            const escape = c === "'" && /[eE]/.test(sql[i - 1] || '') && !/[\w$]/.test(sql[i - 2] || '')
            i++
            let closed = false
            while (i < sql.length) {
                if (escape && sql[i] === '\\') {
                    i += 2
                    continue
                }
                if (sql[i] === c) {
                    if (sql[i + 1] === c) {
                        i += 2
                        continue
                    }
                    i++
                    closed = true
                    break
                }
                i++
            }
            if (!closed) fail('Unclosed SQL quote.', 'syntax')
            tokens.push({ text: sql.slice(start, i), start, end: i, depth, quoted: true })
            continue
        }
        if (c === '$') {
            const positional = sql.slice(i).match(/^\$\d+/)?.[0]
            if (positional) {
                if (!allowPositional) fail('Raw positional parameters are not allowed.', 'raw_parameter')
                i += positional.length
                tokens.push({ text: positional, start, end: i, depth, positional: true })
                continue
            }
            const tag = sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0]
            if (tag) {
                const end = sql.indexOf(tag, i + tag.length)
                if (end < 0) fail('Unclosed dollar quote.', 'syntax')
                i = end + tag.length
                tokens.push({ text: sql.slice(start, i), start, end: i, depth, quoted: true })
                continue
            }
        }
        if (pair === '::') {
            tokens.push({ text: pair, start, end: i + 2, depth })
            i += 2
            continue
        }
        if (c === ':' && /^:[A-Za-z_][A-Za-z0-9_]*/.test(sql.slice(i))) {
            const text = sql.slice(i).match(/^:[A-Za-z_][A-Za-z0-9_]*/)[0]
            i += text.length
            tokens.push({ text, param: text.slice(1), start, end: i, depth })
            continue
        }
        const word = sql.slice(i).match(/^(?:[A-Za-z_][A-Za-z0-9_$]*|\d+)/)?.[0]
        if (word) {
            i += word.length
            tokens.push({ text: word, start, end: i, depth })
            continue
        }
        if (c === '(') depth++
        if (c === ')') depth--
        tokens.push({ text: c, start, end: ++i, depth })
    }
    return tokens
}
// Clause words can also be column names or aliases. Require a following count expression.
function countClauseAt(tokens, index) {
    const token = tokens[index],
        before = tokens[index - 1],
        next = tokens[index + 1]
    if (token.quoted || !/^(limit|offset)$/i.test(token.text)) return false
    if (before?.text === '.' || (!before?.quoted && /^as$/i.test(before?.text || '')) || next?.text === '.') return false
    if (!next) return false
    if (next.param || next.positional || next.quoted || /^(\d+|\(|\+|-)$/i.test(next.text)) return true
    return (
        /^[A-Za-z_]/.test(next.text) &&
        !/^(from|where|group|having|window|order|union|intersect|except|offset|fetch|for|limit|into)$/i.test(next.text)
    )
}
export function pinnedStatementLimit(sql) {
    const top = scan(sql, true).filter((t) => t.depth === 0)
    const index = top.findIndex((t, i) => /^limit$/i.test(t.text) && countClauseAt(top, i))
    return index >= 0 && /^\d+$/.test(top[index + 1]?.text || '') ? Number(top[index + 1].text) : null
}
function specs(entry) {
    const params = entry.params ?? []
    if (!Array.isArray(params)) fail('Parameters must be a list.', 'param_spec')
    const seen = new Set()
    for (const p of params) {
        if (
            !p ||
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name) ||
            /^(sql|statement|query|cursor|page|binds|__proto__|constructor|prototype)$/i.test(p.name)
        )
            fail('Invalid or reserved parameter name.', 'param_name')
        if (seen.has(p.name)) fail(`Duplicate parameter ${p.name}.`, 'duplicate_param')
        seen.add(p.name)
        if (!PARAM_TYPES.includes(p.type)) fail(`Unsupported type for ${p.name}.`, 'param_type')
    }
    return params
}
// A parameter right after a subscript "[" would read as a slice bound (tags[:n]). An ARRAY[ constructor element is fine.
function subscriptBefore(sql, start) {
    const before = sql.slice(Math.max(0, start - 64), start).trimEnd()
    if (!before.endsWith('[')) return false
    return !/(?:^|[^A-Za-z0-9_$"])array\s*\[$/i.test(before)
}

export function compilePinned(entry, args) {
    const sql = String(entry.sql || ''),
        params = specs(entry),
        tokens = scan(sql)
    // Preserve the last preceding opener at each depth. Searching the whole
    // token array backwards for every AS made large reporting queries quadratic.
    const openerAtDepth = new Map()
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (token.text === '(') openerAtDepth.set(token.depth, i)
        if (token.text !== '::') {
            if (token.quoted || !/^as$/i.test(token.text)) continue
            const open = openerAtDepth.get(token.depth) ?? -1
            if (open < 1 || tokens[open - 1].quoted || !/^cast$/i.test(tokens[open - 1].text)) continue
        }
        let j = i + 1
        if (tokens[j + 1]?.text === '.') j += 2
        const type = tokens[j]?.text.replace(/^"|"$/g, '').toLowerCase()
        if (
            /^(oid|regclass|regproc|regprocedure|regoper|regoperator|regtype|regnamespace|regrole|regcollation|regconfig|regdictionary)$/.test(
                type || ''
            )
        )
            fail('Object identifier casts are not allowed in pinned SQL.', 'param_cast')
    }
    if (tokens.some((t) => t.text === ';')) fail('Semicolons are not allowed.', 'semicolon')
    const top = tokens.filter((t) => t.depth === 0)
    const limit = top.findIndex((t, i) => /^limit$/i.test(t.text) && countClauseAt(top, i))
    if (
        limit < 0 ||
        !/^\d+$/.test(top[limit + 1]?.text || '') ||
        !['offset', 'for', undefined].includes(top[limit + 2]?.text?.toLowerCase())
    )
        fail('A literal top-level LIMIT is required.', 'limit')
    // LIMIT/OFFSET expressions at every nesting level must be literal, never model parameters.
    for (let i = 0; i < tokens.length; i++)
        if (countClauseAt(tokens, i)) {
            for (let j = i + 1; j < tokens.length && tokens[j].depth >= tokens[i].depth; j++) {
                if (
                    tokens[j].depth === tokens[i].depth &&
                    (countClauseAt(tokens, j) || /^(for|union|except|intersect)$/i.test(tokens[j].text))
                )
                    break
                if (tokens[j].param) fail('Parameters in LIMIT or OFFSET are not allowed.', 'limit_parameter')
            }
        }
    const byName = new Map(params.map((p) => [p.name, p])),
        order = [],
        seen = new Set()
    const spans = []
    let runText = '',
        checkText = '',
        at = 0
    for (const t of tokens.filter((t) => t.param)) {
        if (
            /[A-Za-z0-9_$\u0080-\uffff:]/.test(sql[t.start - 1] || '') ||
            subscriptBefore(sql, t.start) ||
            /[A-Za-z0-9_$\u0080-\uffff[(]/.test(sql[t.end] || '') ||
            (sql[t.end] === ':' && sql.slice(t.end, t.end + 2) !== '::')
        )
            fail('A parameter must be separated from an identifier.', 'param_position')
        const p = byName.get(t.param)
        if (!p) fail(`Missing specification for ${t.param}.`, 'missing_spec')
        if (!seen.has(p.name)) {
            seen.add(p.name)
            order.push(p.name)
        }
        const prefix = sql.slice(at, t.start),
            cast = `::pg_catalog.${p.type}`
        spans.push({
            runStart: runText.length + prefix.length,
            checkStart: checkText.length + prefix.length,
            index: order.indexOf(p.name) + 1,
            type: p.type
        })
        runText += `${prefix}($${order.indexOf(p.name) + 1}${cast})`
        checkText += `${prefix}(NULL${cast})`
        at = t.end
    }
    for (const p of params) if (!seen.has(p.name)) fail(`Unused parameter ${p.name}.`, 'unused_param')
    runText += sql.slice(at)
    checkText += sql.slice(at)
    assertCheckRunPair(runText, checkText, spans)
    return {
        runText,
        checkText,
        binds: args === undefined ? null : validateArgs(entry, args),
        order,
        spans,
        statementHash: hash(normal(runText) + '\n' + json(params))
    }
}
// Spans are offsets emitted while compiling, never discovered by replacing SQL text.
export function assertCheckRunPair(runText, checkText, spans) {
    let r = 0,
        c = 0
    for (const span of spans) {
        const { runStart, checkStart, index, type } = span
        if (!PARAM_TYPES.includes(type) || !Number.isSafeInteger(index) || index < 1 || runStart < r || checkStart < c)
            fail('Invalid parameter span.', 'check_run_pair')
        const run = `($${index}::pg_catalog.${type})`,
            check = `(NULL::pg_catalog.${type})`
        if (
            runText.slice(r, runStart) !== checkText.slice(c, checkStart) ||
            runText.slice(runStart, runStart + run.length) !== run ||
            checkText.slice(checkStart, checkStart + check.length) !== check
        )
            fail('Check and run texts differ outside typed parameter spans.', 'check_run_pair')
        r = runStart + run.length
        c = checkStart + check.length
    }
    if (runText.slice(r) !== checkText.slice(c)) fail('Check and run texts differ.', 'check_run_pair')
    // No raw or uncast positional site may hide outside the emitted spans.
    const sites = scan(runText, true).filter((t) => t.positional)
    if (sites.length !== spans.length || sites.some((t, i) => t.start !== spans[i].runStart + 1))
        fail('Untracked positional parameter.', 'check_run_pair')
    return true
}
export const statementHash = (entry) => compilePinned(entry).statementHash

// Conservative proofs from the tested statement only. Output columns cannot prove
// the type of an operand in WHERE, and parameter casts must preserve their type.
export function paramComparisons(entry) {
    const temporal = (entry.params || []).filter((p) => ['date', 'timestamp', 'timestamptz'].includes(p.type))
    const result = new Map(temporal.map((p) => [p.name, { bound: 'unsupported', operandType: null, dayOperand: false }]))
    let tokens
    try {
        tokens = scan(String(entry.sql || ''))
    } catch {
        return result
    }
    const word = (t) => (t && !t.quoted ? t.text.toUpperCase() : '')
    const isType = (t) => ['DATE', 'TIMESTAMP', 'TIMESTAMPTZ'].includes(word(t))
    const identifier = (t) => t && (t.quoted ? t.text.startsWith('"') : /^[A-Za-z_][A-Za-z0-9_$]*$/.test(t.text))
    const group = (ts, start) => {
        if (ts[start]?.text !== '(' || ts.at(-1)?.text !== ')') return false
        let depth = 0
        for (let i = start; i < ts.length; i++) {
            if (ts[i].text === '(') depth++
            if (ts[i].text === ')') depth--
            if (depth === 0 && i !== ts.length - 1) return false
            if (depth < 0) return false
        }
        return depth === 0
    }
    const bareColumn = (ts) =>
        (ts.length === 1 && identifier(ts[0])) || (ts.length === 3 && identifier(ts[0]) && ts[1].text === '.' && identifier(ts[2]))
    const operand = (ts) => {
        if (!ts.length) return null
        const ps = ts.filter((t) => t.param)
        if (ps.length) {
            if (ps.length !== 1) return null
            const spec = temporal.find((p) => p.name === ps[0].param)
            if (!spec) return null
            const identity = (t) => word(t) === spec.type.toUpperCase()
            if (
                (ts.length === 1 && ts[0].param) ||
                (ts.length === 3 && ts[0].param && ts[1].text === '::' && identity(ts[2])) ||
                (ts.length === 6 &&
                    word(ts[0]) === 'CAST' &&
                    ts[1].text === '(' &&
                    ts[2].param &&
                    word(ts[3]) === 'AS' &&
                    identity(ts[4]) &&
                    ts[5].text === ')')
            )
                return { param: spec.name }
            return null
        }
        if (word(ts[0]) === 'CAST' && group(ts, 1) && word(ts.at(-3)) === 'AS' && isType(ts.at(-2))) {
            const inside = ts.slice(2, -3)
            if (inside.length && inside.every((t) => t.depth > ts[1].depth || !['AS', 'SELECT'].includes(word(t))))
                return { operandType: ts.at(-2).text.toLowerCase() }
            // The expression's AS is at the cast group's depth; nested groups are allowed.
            if (inside.length && !inside.some((t) => t.depth === ts[1].depth && word(t) === 'AS'))
                return { operandType: ts.at(-2).text.toLowerCase() }
        }
        if (ts.at(-2)?.text === '::' && isType(ts.at(-1))) {
            const base = ts.slice(0, -2)
            if (bareColumn(base) || group(base, 0) || (identifier(base[0]) && !base[0].quoted && group(base, 1)))
                return { operandType: ts.at(-1).text.toLowerCase() }
            return null
        }
        if (bareColumn(ts) || (ts.at(-2)?.text === '::' && identifier(ts.at(-1)) && bareColumn(ts.slice(0, -2))))
            return { operandType: null }
        return null
    }
    const leftWords = new Set(['WHERE', 'AND', 'OR', 'ON', 'HAVING'])
    const rightWords = new Set([
        'AND',
        'OR',
        'GROUP',
        'ORDER',
        'HAVING',
        'WINDOW',
        'LIMIT',
        'OFFSET',
        'FETCH',
        'FOR',
        'UNION',
        'INTERSECT',
        'EXCEPT'
    ])
    const left = (i) => {
        const depth = tokens[i].depth
        let j = i - 1
        while (j >= 0) {
            const t = tokens[j]
            if (t.depth < depth || (t.depth === depth && (leftWords.has(word(t)) || t.text === '('))) break
            j--
        }
        return j
    }
    const right = (i) => {
        const depth = tokens[i].depth
        let j = i + 1
        while (j < tokens.length) {
            const t = tokens[j]
            if (t.depth < depth || (t.depth === depth && rightWords.has(word(t)))) break
            j++
        }
        return j
    }
    const seen = new Map()
    const record = (p, other, bound, positions) => {
        if (!p?.param || !other || Object.hasOwn(other, 'param')) return
        const entry = { bound, operandType: other.operandType, dayOperand: other.operandType === 'date' }
        for (const t of positions.filter((t) => t.param === p.param)) seen.set(t.start, entry)
    }
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i]
        if (t.text === '<' || t.text === '>') {
            const equal = tokens[i + 1]?.text === '=' && t.end === tokens[i + 1].start
            const op = t.text + (equal ? '=' : '')
            const l = left(i),
                r = right(i)
            if (l < 0 || (tokens[l].text !== '(' && !leftWords.has(word(tokens[l])))) continue
            const a = tokens.slice(l + 1, i),
                b = tokens.slice(i + (equal ? 2 : 1), r)
            const x = operand(a),
                y = operand(b)
            if (!x || !y) continue
            if (y.param) record(y, x, { '>=': 'lower-inclusive', '<': 'upper-exclusive', '<=': 'upper-inclusive' }[op] || 'unsupported', b)
            if (x.param) record(x, y, { '<=': 'lower-inclusive', '>': 'upper-exclusive', '>=': 'upper-inclusive' }[op] || 'unsupported', a)
        }
        if (word(t) === 'BETWEEN') {
            const l = left(i),
                middle = right(i)
            if (l < 0 || word(tokens[middle]) !== 'AND') continue
            const r = right(middle)
            const column = operand(tokens.slice(l + 1, i)),
                a = tokens.slice(i + 1, middle),
                b = tokens.slice(middle + 1, r)
            record(operand(a), column, 'lower-inclusive', a)
            record(operand(b), column, 'upper-inclusive', b)
        }
    }
    const blocked = new Set(),
        stack = []
    let caseDepth = 0
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (word(token) === 'CASE') caseDepth++
        if (word(token) === 'END') caseDepth = Math.max(0, caseDepth - 1)
        if (token.text === '(') stack.push(word(tokens[i - 1]) === 'NOT' || stack.at(-1) === true)
        if (token.text === ')') stack.pop()
        if (token.param && (caseDepth || stack.at(-1))) blocked.add(token.start)
    }
    for (const p of temporal) {
        const occurrences = tokens.filter((t) => t.param === p.name)
        const proofs = occurrences.map((t) => (blocked.has(t.start) ? undefined : seen.get(t.start)))
        if (!proofs.length || proofs.some((v) => !v) || proofs.some((v) => v.bound !== proofs[0].bound)) continue
        const operandType = proofs.every((v) => v.operandType === proofs[0].operandType) ? proofs[0].operandType : null
        result.set(p.name, { bound: proofs[0].bound, operandType, dayOperand: operandType === 'date' })
    }
    return result
}

// Ordering differs from constraint equality: timestamp spellings and offsets may
// denote the same instant. Exact decimal and integer ordering stays lossless.
export function compareParamValues(type, a, b) {
    const x = valueString(type, a),
        y = valueString(type, b)
    if (type === 'numeric') return decimalCompare(x, y)
    if (type === 'int8') return BigInt(x) < BigInt(y) ? -1 : BigInt(x) > BigInt(y) ? 1 : 0
    if (type === 'timestamp' || type === 'timestamptz') {
        const instant = (s) => {
            const normalized = s.replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?=Z|[+-]|$)/, '$1:00') + (type === 'timestamp' ? 'Z' : '')
            const micros = BigInt((normalized.match(/\.(\d+)/)?.[1] || '').padEnd(6, '0'))
            return BigInt(Date.parse(normalized.replace(/\.\d+/, ''))) * 1000n + micros
        }
        return instant(x) < instant(y) ? -1 : instant(x) > instant(y) ? 1 : 0
    }
    return x < y ? -1 : x > y ? 1 : 0
}

function decimalString(s) {
    const m = /^([+-]?)(\d*(?:\.\d*)?)(?:[eE]([+-]?\d+))?$/.exec(s)
    if (!m || s.length > 4096) throw Error()
    const exponent = Number(m[3] || 0)
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 10000) throw Error()
    const [integer, fraction = ''] = m[2].split('.')
    let digits = integer + fraction
    const point = integer.length + exponent
    let out =
        point <= 0
            ? '0.' + '0'.repeat(-point) + digits
            : point >= digits.length
            ? digits + '0'.repeat(point - digits.length)
            : digits.slice(0, point) + '.' + digits.slice(point)
    out = out.replace(/^0+(?=\d)/, '')
    const dot = out.indexOf('.')
    if (dot >= 0) {
        let end = out.length
        while (end > dot + 1 && out[end - 1] === '0') end--
        if (end === dot + 1) end = dot
        out = out.slice(0, end)
    }
    return (m[1] === '-' && /[1-9]/.test(out) ? '-' : '') + out
}
function decimalCompare(a, b) {
    const places = Math.max((a.split('.')[1] || '').length, (b.split('.')[1] || '').length)
    const integer = (s) => BigInt(s.replace('.', '') + '0'.repeat(places - (s.split('.')[1] || '').length))
    const x = integer(a),
        y = integer(b)
    return x < y ? -1 : x > y ? 1 : 0
}
function valueString(type, value) {
    if (type === 'text') {
        if (typeof value !== 'string' || value.includes('\0') || value.length > 10000) throw Error()
        return value
    }
    if (type === 'bool') {
        if (value === true) return 'true'
        if (value === false) return 'false'
        throw Error()
    }
    if (typeof value !== 'string' && typeof value !== 'number') throw Error()
    const s = String(value)
    if (type === 'int8') {
        if (!/^-?\d+$/.test(s) || (typeof value === 'number' && !Number.isSafeInteger(value))) throw Error()
        const n = BigInt(s)
        if (n < -9223372036854775808n || n > 9223372036854775807n) throw Error()
        return String(n)
    }
    if (type === 'numeric') {
        if ((typeof value === 'string' && !/^-?\d+(\.\d+)?$/.test(s)) || (typeof value === 'number' && !Number.isFinite(value)))
            throw Error()
        return decimalString(s)
    }
    const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
    if (
        !date ||
        +date[1] < 1 ||
        +date[2] < 1 ||
        +date[2] > 12 ||
        +date[3] < 1 ||
        +date[3] > new Date(Date.UTC(+date[1], +date[2], 0)).getUTCDate()
    )
        throw Error()
    if (type === 'date') {
        if (s.length !== 10) throw Error()
        return s
    }
    const time =
        type === 'timestamp'
            ? /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?$/
            : /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?(Z|[+-](\d{2}):(\d{2}))$/
    const m = time.exec(s)
    if (!m || +m[1] > 23 || +m[2] > 59 || +m[3] > 59 || (m[6] && (+m[6] > 15 || +m[7] > 59))) throw Error()
    return s.replace(' ', 'T')
}
function sameAllowedValue(type, allowed, value) {
    try {
        return valueString(type, allowed) === value
    } catch {
        return false
    }
}
function outsideBound(type, value, bound, direction) {
    if (type === 'numeric') return direction * decimalCompare(value, valueString('numeric', bound)) > 0
    if (type === 'int8') return direction * (BigInt(value) < BigInt(bound) ? -1 : BigInt(value) > BigInt(bound) ? 1 : 0) > 0
    const rendered = valueString(type, bound)
    return direction < 0 ? value < rendered : value > rendered
}
// Shared parameter rules for a compiled pin and for a dashboard card. This reads the
// declared specs and the supplied values only: it does not compile SQL or run a query.
export function collectParamProblems(params, args) {
    const problems = []
    const values = new Map()
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
        problems.push({ name: '(arguments)', code: 'param_type' })
        return { problems, values }
    }
    for (const key of Object.keys(args)) {
        if (!params.some((param) => param.name === key)) problems.push({ name: key, code: 'unknown_param' })
    }
    for (const param of params) {
        let value = Object.hasOwn(args, param.name) ? args[param.name] : param.default
        if (value === undefined || value === null) {
            if (param.required) problems.push({ name: param.name, code: 'missing_param' })
            else values.set(param.name, null)
            continue
        }
        try {
            value = valueString(param.type, value)
        } catch {
            problems.push({ name: param.name, code: 'param_type' })
            continue
        }
        // Compare canonical forms, so 1 and '1' match the same int8 or numeric choice.
        if (param.allowedValues && !param.allowedValues.some((allowed) => sameAllowedValue(param.type, allowed, value))) {
            problems.push({ name: param.name, code: 'param_not_allowed' })
        }
        try {
            const tooLow = param.min !== undefined && outsideBound(param.type, value, param.min, -1)
            const tooHigh = param.max !== undefined && outsideBound(param.type, value, param.max, 1)
            if (tooLow || tooHigh) problems.push({ name: param.name, code: 'param_range' })
            else if (!problems.some((problem) => problem.name === param.name)) values.set(param.name, value)
        } catch {
            problems.push({ name: param.name, code: 'param_type' })
        }
    }
    return { problems, values }
}
export function validateArgs(entry, args) {
    const params = specs(entry),
        { order } = compilePinned(entry)
    const checked = collectParamProblems(params, args)
    if (checked.problems.length) {
        const name = checked.problems[0].name
        throw new PinnedParamError(`Invalid parameter ${name}. Expected parameters: ${params.map((p) => p.name).join(', ') || '(none)'}.`)
    }
    return order.map((name) => checked.values.get(name))
}
export function pinnedToolDefinition(entry) {
    if (!/^pq_[a-z0-9_]+$/.test(entry.name) || entry.name.length > 64) fail('Invalid pinned tool name.', 'tool_name')
    compilePinned(entry)
    const properties = Object.fromEntries(
        specs(entry).map((p) => [
            p.name,
            {
                type: p.type === 'bool' ? 'boolean' : p.type === 'int8' || p.type === 'numeric' ? ['string', 'number'] : 'string',
                ...(p.allowedValues ? { enum: p.allowedValues } : {}),
                ...(p.default !== undefined ? { default: p.default } : {})
            }
        ])
    )
    return {
        name: entry.name,
        description: entry.description || entry.purpose || '',
        inputSchema: {
            type: 'object',
            properties,
            required: specs(entry)
                .filter((p) => p.required && p.default === undefined)
                .map((p) => p.name),
            additionalProperties: false
        }
    }
}
// Low-level helper: the caller must first complete the node scope/routine checks on
// checkText, then enter its read-only run transaction on this same connection.
let prepareSequence = 0
export async function suggestParamTypes(client, runner, sqlWithUncastParams) {
    checkReadOnlySql(sqlWithUncastParams)
    const tokens = scan(runner.checkedRunSql || '', true)
    let uncast = '',
        at = 0
    for (let i = 0; i < tokens.length; i++) {
        if (!tokens[i].positional) continue
        const cast = tokens.slice(i + 1, i + 5)
        if (cast[0]?.text !== '::' || cast[1]?.text !== 'pg_catalog' || cast[2]?.text !== '.' || !PARAM_TYPES.includes(cast[3]?.text))
            continue
        uncast += runner.checkedRunSql.slice(at, tokens[i].end)
        at = cast[3].end
    }
    uncast += (runner.checkedRunSql || '').slice(at)
    if (!runner.pinnedChecksComplete || uncast !== sqlWithUncastParams)
        throw new PinnedQueryError('Parameter suggestions require the node checks first.', 'unchecked_suggestion')
    const name = `cuttlely_pinned_types_${++prepareSequence}`
    const protocolName = `${name}_parse`
    const map = {
        int2: 'int8',
        int4: 'int8',
        int8: 'int8',
        smallint: 'int8',
        integer: 'int8',
        bigint: 'int8',
        float4: 'numeric',
        float8: 'numeric',
        real: 'numeric',
        'double precision': 'numeric',
        numeric: 'numeric',
        varchar: 'text',
        bpchar: 'text',
        'character varying': 'text',
        character: 'text',
        text: 'text',
        date: 'date',
        timestamp: 'timestamp',
        'timestamp without time zone': 'timestamp',
        timestamptz: 'timestamptz',
        'timestamp with time zone': 'timestamptz',
        bool: 'bool',
        boolean: 'bool'
    }
    await client.query('SAVEPOINT cuttlely_pinned_types')
    try {
        await client.query({ name: protocolName, text: `PREPARE ${name} AS ${sqlWithUncastParams}` })
        const result = await client.query(
            'SELECT t::text AS type FROM pg_catalog.pg_prepared_statements p, unnest(p.parameter_types) WITH ORDINALITY AS a(t, n) WHERE p.name = $1 ORDER BY n',
            [name]
        )
        return result.rows.map((row) => map[row.type] || null)
    } catch {
        await client.query('ROLLBACK TO SAVEPOINT cuttlely_pinned_types')
        return null
    } finally {
        await client.query(`DEALLOCATE ${name}`).catch(() => {})
        // DEALLOCATE of a PREPARE that failed can itself abort the transaction.
        await client.query('ROLLBACK TO SAVEPOINT cuttlely_pinned_types').catch(() => {})
        await client.query(`DEALLOCATE ${protocolName}`).catch(() => {})
        await client.query('ROLLBACK TO SAVEPOINT cuttlely_pinned_types').catch(() => {})
        await client.query('RELEASE SAVEPOINT cuttlely_pinned_types')
    }
}

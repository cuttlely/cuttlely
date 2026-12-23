import { savedPins } from './savedPins'
import type { ContractDocumentV1, ContractMetric, RelationRef } from './contractValidation'

// Compare a deliberately small family of SELECT shapes. Never use a match for admission,
// execution, stamping or result verification. Unrecognized SQL always goes to human review.
type Finding = { specialist: string; connection: string; pin: string; metric?: string; reason?: string }
export type AdvisoryReport = { findings: Finding[]; limited: boolean }
const MAX_SQL = 16384
const MAX_FINDINGS = 250

function tokenize(sql: string): string[] | undefined {
    if (!sql || sql.length > MAX_SQL) return
    const tokens: string[] = []
    const lexer = /\s+|"(?:[^"]|"")*"|'(?:[^'\\]|'')*'|[a-z_][a-z0-9_$]*|\d+(?:\.\d+)?(?:e[+-]?\d+)?|::|<>|!=|>=|<=|[-+*/(),.=<>]/iy
    for (let i = 0; i < sql.length; ) {
        lexer.lastIndex = i
        const token = lexer.exec(sql)?.[0]
        if (!token || sql.startsWith('--', i) || sql.startsWith('/*', i)) return
        i += token.length
        if (!token.trim()) continue
        tokens.push(token.startsWith("'") || token.startsWith('"') ? token : token.toLowerCase())
    }
    return tokens
}

// The contract validates filters as separate predicates. Protect top-level OR when
// joining them with AND without treating string literals as operators.
function groupPredicate(filter: string): string {
    let depth = 0
    for (const token of tokenize(filter) || []) {
        if (token === '(') depth++
        else if (token === ')') depth--
        else if (token === 'or' && depth === 0) return '(' + filter + ')'
    }
    return filter
}

function signature(sql: string): string | undefined {
    const tokens = tokenize(sql)
    if (!tokens) return
    // Normalize ordinary names only in qualified references. A standalone "true" is a
    // column, whereas TRUE is a constant. Preserve case and quotes everywhere else.
    for (let i = 0; i < tokens.length; i++) {
        if ((tokens[i - 1] === '.' || tokens[i + 1] === '.') && /^"[a-z_][a-z0-9_$]*"$/.test(tokens[i])) {
            tokens[i] = tokens[i].slice(1, -1)
        }
    }
    // A display alias does not change the selected expression.
    const from = tokens.indexOf('from')
    if (from > 3 && tokens[from - 2] === 'as' && /^[a-z_][a-z0-9_$]*$/.test(tokens[from - 1])) tokens.splice(from - 2, 2)
    // PostgreSQL pins require a literal outer LIMIT. Only a single aggregate
    // projection with no grouping, window or offset has at most one output row.
    if (
        tokens[tokens.length - 2] === 'limit' &&
        /^[1-9][0-9]*$/.test(tokens[tokens.length - 1] || '') &&
        tokens[0] === 'select' &&
        ['sum', 'avg', 'min', 'max', 'count'].includes(tokens[1]) &&
        tokens[2] === '(' &&
        tokens[tokens.indexOf('from') - 1] === ')' &&
        !tokens.some((t) => ['over', 'group', 'offset', 'union', 'having', 'window'].includes(t))
    ) {
        let depth = 0
        let single = true
        for (const t of tokens.slice(2, tokens.indexOf('from') - 1)) {
            if (t === '(') depth++
            if (t === ')') depth--
            if (depth <= 0) single = false
        }
        if (single && depth === 1) tokens.splice(-2)
    }
    return JSON.stringify(tokens)
}

function identifier(name: string) {
    return '"' + name.replace(/"/g, '""') + '"'
}

// Contract keys accept both catalog names and explicitly quoted SQL identifiers.
function joinKey(key: string) {
    return key.startsWith('"') ? key : identifier(key)
}

function source(ref: RelationRef) {
    return identifier(ref.schema) + '.' + identifier(ref.name)
}

function* shapes(metric: ContractMetric, contract: ContractDocumentV1, specialist: string): Generator<string> {
    const [left, right] = metric.relations
    if (!left || metric.relations.length > 2) return
    const dimensions = metric.grain.dimensions
    const projection = [...dimensions, metric.expression].join(', ')
    const predicates = metric.filters.length > 1 ? metric.filters.map(groupPredicate) : metric.filters
    const filters = predicates.length ? ' WHERE ' + predicates.join(' AND ') : ''
    const group = dimensions.length ? ' GROUP BY ' + dimensions.join(', ') : ''
    const select = 'SELECT ' + projection + ' FROM ' + source(left)
    if (!right) {
        yield select + filters + group
        return
    }
    const same = (a: RelationRef, b: RelationRef) => source(a) === source(b) && a.catalog === b.catalog
    const allowed = new Set(metric.allowedJoinIds)
    for (const join of contract.joins) {
        if (
            !allowed.has(join.id) ||
            !join.specialistIds.includes(specialist) ||
            join.connectionAlias !== metric.connectionAlias ||
            !same(left, join.left) ||
            !same(right, join.right) ||
            !join.keys.length
        )
            continue
        const keys = join.keys
            .map((pair) => identifier(left.name) + '.' + joinKey(pair.left) + ' = ' + identifier(right.name) + '.' + joinKey(pair.right))
            .join(' AND ')
        for (const kind of new Set(join.joinTypes)) {
            const suffix = ' JOIN ' + source(right) + ' ON ' + keys + filters + group
            yield select + ' ' + kind + suffix
            if (kind === 'inner') yield select + suffix
        }
    }
}

export function reviewSavedPins(flowData: string, contract: ContractDocumentV1): AdvisoryReport {
    try {
        return comparePins(flowData, contract)
    } catch {
        // A malformed legacy payload must not prevent contract editing.
        return { findings: [], limited: true }
    }
}

function comparePins(flowData: string, contract: ContractDocumentV1): AdvisoryReport {
    const findings: Finding[] = []
    const graph = JSON.parse(flowData)
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
    const specialists = new Set(nodes.filter((n: any) => n?.data?.name === 'harnessSpecialist').map((n: any) => n.id))
    const consumers = new Map<string, Set<string>>()
    for (const edge of Array.isArray(graph?.edges) ? graph.edges : []) {
        if (!specialists.has(edge?.target)) continue
        const ids = consumers.get(edge.source) || new Set<string>()
        ids.add(edge.target)
        consumers.set(edge.source, ids)
    }
    let budget = 2_000_000
    for (const node of nodes) {
        if (node?.data?.name !== 'postgreSQLMCP' || !node.data.inputs?.pinnedQueries) continue
        const connection = node.id
        const entries = savedPins(node.data.inputs.pinnedQueries)
        if (
            !entries ||
            !entries.every((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object' && !Array.isArray(entry))
        )
            return { findings, limited: true }
        if (!entries.length) continue
        for (const specialist of consumers.get(connection) || ['']) {
            const approved = new Map<string, ContractMetric | null>()
            for (const metric of contract.metrics) {
                if (metric.connectionAlias !== connection || !metric.specialistIds.includes(specialist)) continue
                for (const sql of shapes(metric, contract, specialist)) {
                    budget -= sql.length
                    if (budget < 0) return { findings, limited: true }
                    const key = signature(sql)
                    if (!key) continue
                    const existing = approved.get(key)
                    approved.set(key, existing === undefined || existing?.id === metric.id ? metric : null)
                }
            }
            for (const entry of entries) {
                if (findings.length >= MAX_FINDINGS) return { findings, limited: true }
                const pin = typeof entry.name === 'string' ? entry.name.slice(0, 150) : 'Unnamed query'
                const raw = typeof entry.sql === 'string' ? entry.sql : ''
                const key = raw.length <= MAX_SQL && signature(raw.trim().replace(/;$/, ''))
                const metric = key ? approved.get(key) : undefined
                const reason =
                    metric === null
                        ? 'Multiple approved metrics share this SQL. Review their grain, unit and null policy.'
                        : !specialist
                        ? 'No connected specialist.'
                        : !approved.size
                        ? 'No comparable metric for this specialist and connection.'
                        : 'Check the expression, filters, grouping, sources and join keys. Complex SQL needs manual review.'
                findings.push({ connection, specialist, pin, ...(metric ? { metric: metric.label } : { reason }) })
            }
        }
    }
    return { findings, limited: false }
}

export function matchingMetric(sql: string, contract: ContractDocumentV1, connection: string, specialist: string) {
    if (typeof sql !== 'string' || sql.length > MAX_SQL) return null
    const key = signature(sql.trim().replace(/;$/, ''))
    if (!key) return null
    let found: ContractMetric | null = null
    let budget = 2_000_000
    for (const metric of contract.metrics) {
        if (metric.connectionAlias !== connection || !metric.specialistIds.includes(specialist)) continue
        for (const shape of shapes(metric, contract, specialist)) {
            budget -= shape.length
            if (budget < 0) return null
            if (signature(shape) !== key) continue
            if (found && found.id !== metric.id) return null
            found = metric
        }
    }
    return found
}

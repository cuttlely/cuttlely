import { QueryLabError } from './types'
import type { ContractMetric } from './contractValidation'
import { savedPins } from './savedPins'

export type ResultRow = Record<string, string | number | boolean | null>
export type ExpectedResult = {
    id: string
    metricId: string
    specialistId: string
    pinId: string
    sampleValues: ResultRow
    rows: ResultRow[]
}
const forbidden = /^(?:__proto__|prototype|constructor|password|api_?key|credential|token|secret|connectionString)$/i
function row(value: unknown): value is ResultRow {
    return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.entries(value).every(
            ([key, cell]) =>
                key.length > 0 &&
                key.length <= 128 &&
                !forbidden.test(key) &&
                (cell === null ||
                    typeof cell === 'boolean' ||
                    (typeof cell === 'string' && cell.length <= 4096) ||
                    (typeof cell === 'number' && Number.isFinite(cell) && Math.abs(cell) <= Number.MAX_SAFE_INTEGER))
        )
    )
}

export function parseExpectations(value: unknown, metrics: ContractMetric[]): ExpectedResult[] {
    if (!Array.isArray(value) || value.length > 50)
        throw new QueryLabError(422, 'QL_CONTRACT_INVALID', 'Supply at most 50 expected results.')
    const ids = new Set()
    return value.map((item, index) => {
        const metric = metrics.find((m) => m.id === item?.metricId)
        if (
            !item ||
            Object.keys(item).some((k) => !['id', 'metricId', 'specialistId', 'pinId', 'sampleValues', 'rows'].includes(k)) ||
            !metric ||
            !metric.specialistIds.includes(item.specialistId) ||
            ![item.id, item.pinId].every((id) => typeof id === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(id)) ||
            ids.has(item.id) ||
            !row(item.sampleValues) ||
            !Array.isArray(item.rows) ||
            item.rows.length > 100 ||
            !item.rows.every((r: unknown) => row(r) && Object.keys(r).length)
        ) {
            throw new QueryLabError(
                422,
                'QL_CONTRACT_INVALID',
                `Check expected result ${
                    index + 1
                }. Use a unique ID, a permitted metric and specialist, a saved pin, scalar inputs and up to 100 rows.`
            )
        }
        ids.add(item.id)
        return item
    })
}

export function resolveCase(flowData: string, test: ExpectedResult, metrics: ContractMetric[]) {
    const metric = metrics.find((m) => m.id === test.metricId && m.specialistIds.includes(test.specialistId))
    const graph = JSON.parse(flowData)
    const nodes = graph.nodes.filter((n: any) => n?.id === metric?.connectionAlias && n?.data?.name === 'postgreSQLMCP')
    const node = nodes[0]
    const pins = savedPins(node?.data?.inputs?.pinnedQueries)?.filter((p: any) => p?.id === test.pinId) as
        | Record<string, unknown>[]
        | undefined
    if (
        !metric ||
        nodes.length !== 1 ||
        pins?.length !== 1 ||
        !graph.edges?.some((edge: any) => edge?.source === node.id && edge.target === test.specialistId) ||
        !graph.nodes.some((n: any) => n?.id === test.specialistId && n.data?.name === 'harnessSpecialist')
    )
        throw new QueryLabError(
            422,
            'QL_CONTRACT_INVALID',
            'Choose a saved PostgreSQL query connected to the approved specialist and metric.'
        )
    const params = pins[0].params ?? []
    if (
        !Array.isArray(params) ||
        params.some(
            (param) => param?.secure && (param.required !== false || Object.prototype.hasOwnProperty.call(test.sampleValues, param.name))
        ) ||
        Object.keys(test.sampleValues).some((name) => !params.some((p) => p?.name === name && !p.secure))
    ) {
        throw new QueryLabError(
            422,
            'QL_CONTRACT_INVALID',
            'Use only declared, non-secure sample parameters. Required secure parameters cannot be evaluated.'
        )
    }
    return { node, entry: pins[0], metric }
}

// Key order and row order are immaterial. Duplicate counts and JSON types are significant.
const keyFor = (r: ResultRow) =>
    JSON.stringify(
        Object.keys(r)
            .sort()
            .map((k) => [k, r[k]])
    )
export function compareRows(expected: ResultRow[], result: Record<string, unknown>) {
    const rows = result.rows
    if (
        !Array.isArray(rows) ||
        result.truncated !== false ||
        result.possiblyTruncated !== false ||
        result.rowCount !== rows.length ||
        (result.total != null && result.total !== rows.length) ||
        !rows.every(row)
    )
        return {
            outcome: 'inconclusive',
            reason: 'The result is incomplete or has unsupported values. Check the row limit and column types.'
        }
    const counts = new Map<string, number>()
    for (const r of expected) {
        const key = keyFor(r)
        counts.set(key, (counts.get(key) || 0) + 1)
    }
    let extra = 0
    for (const r of rows) {
        const key = keyFor(r)
        const count = counts.get(key) || 0
        if (count) counts.set(key, count - 1)
        else extra++
    }
    const missing = expected.length - rows.length + extra
    return { outcome: missing || extra ? 'different' : 'match', actualCount: rows.length, expectedCount: expected.length, missing, extra }
}

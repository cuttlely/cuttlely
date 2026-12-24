import { compareRows, parseExpectations, resolveCase } from './expectedResults'
import type { ContractMetric } from './contractValidation'

const run = {
    rows: [
        { b: 0, a: 'X' },
        { a: null, b: 1 },
        { b: 0, a: 'X' }
    ],
    rowCount: 3,
    truncated: false,
    possiblyTruncated: false
}
it('compares multisets without reordering inputs and preserves nulls, types and duplicates', () => {
    expect(
        compareRows(
            [
                { a: null, b: 1 },
                { a: 'X', b: 0 },
                { a: 'X', b: 0 }
            ],
            run
        )
    ).toMatchObject({ outcome: 'match' })
    expect(
        compareRows(
            [
                { a: null, b: 1 },
                { a: null, b: 1 },
                { a: 'X', b: 0 }
            ],
            run
        )
    ).toMatchObject({ outcome: 'different', extra: 1, missing: 1 })
    expect(
        compareRows(
            [
                { a: null, b: '1' },
                { a: 'X', b: 0 },
                { a: 'X', b: 0 }
            ],
            run
        )
    ).toMatchObject({ outcome: 'different', extra: 1, missing: 1 })
    expect(compareRows([], { ...run, rows: [], rowCount: 0 })).toMatchObject({ outcome: 'match' })
})
it.each([{ total: 5 }, { truncated: true }, { possiblyTruncated: true }, { rowCount: 2 }, { rows: [{ x: [] }], rowCount: 1 }])(
    'refuses to pass incomplete or nested results %j',
    (override) => {
        expect(compareRows([], { ...run, ...override }).outcome).toBe('inconclusive')
    }
)
it('bounds expectations, rejects credentials, unknown fields and unassigned specialists', () => {
    const metrics = [{ id: 'net', specialistIds: ['seller'] }] as ContractMetric[]
    const test = { id: 'test', metricId: 'net', specialistId: 'seller', pinId: 'pin', sampleValues: {}, rows: [] }
    for (const override of [
        { specialistId: 'unauthorized' },
        { sql: 'SELECT 1' },
        { sampleValues: { password: 'fixture' } },
        { rows: Array(101).fill({ a: 1 }) }
    ]) {
        expect(() => parseExpectations([{ ...test, ...override }], metrics)).toThrow()
    }
})

it('refuses required secure inputs and supplied optional secrets before fixture storage', () => {
    const graph = (required: boolean) =>
        JSON.stringify({
            nodes: [
                { id: 's', data: { name: 'harnessSpecialist' } },
                {
                    id: 'db',
                    data: {
                        name: 'postgreSQLMCP',
                        inputs: { pinnedQueries: [{ id: 'p', params: [{ name: 'tenant', secure: true, required }] }] }
                    }
                }
            ],
            edges: [{ source: 'db', target: 's' }]
        })
    const metrics = [{ id: 'm', connectionAlias: 'db', specialistIds: ['s'] }] as ContractMetric[]
    const test = { id: 'check', pinId: 'p', specialistId: 's', metricId: 'm', rows: [], sampleValues: {} }
    expect(() => resolveCase(graph(true), test, metrics)).toThrow()
    expect(() => resolveCase(graph(false), { ...test, sampleValues: { tenant: 'fixture' } }, metrics)).toThrow()
    expect(resolveCase(graph(false), test, metrics).entry.id).toBe('p')
})

it.each(['bigqueryQueryLab', 'databricksQueryLab'])('refuses an expected-result case for %s', (name) => {
    const graph = JSON.stringify({
        nodes: [
            { id: 'db', data: { name, inputs: { pinnedQueries: [{ id: 'p', params: [] }] } } },
            { id: 's', data: { name: 'harnessSpecialist' } }
        ],
        edges: [{ source: 'db', target: 's' }]
    })
    const metrics = [{ id: 'm', connectionAlias: 'db', specialistIds: ['s'] }] as ContractMetric[]
    const test = { id: 'check', pinId: 'p', specialistId: 's', metricId: 'm', rows: [], sampleValues: {} }
    expect(() => resolveCase(graph, test, metrics)).toThrow()
})

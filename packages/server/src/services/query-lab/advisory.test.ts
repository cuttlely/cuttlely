import { reviewSavedPins } from './advisory'
import type { ContractDocumentV1 } from './contractValidation'

const orders = { catalog: null, schema: 'sales', name: 'orders' }
const accounts = { ...orders, name: 'accounts' }
const doc: ContractDocumentV1 = {
    schemaVersion: 1,
    ownerId: 'owner',
    terms: [],
    metrics: [
        {
            id: 'sales',
            label: 'Revenue',
            definition: 'Sales by region',
            specialistIds: ['rep'],
            dialect: 'postgres',
            connectionAlias: 'db',
            relations: [orders, accounts],
            expression: 'sum(orders.acv)',
            filters: ["orders.stage = 'Won'"],
            grain: { entityKeys: ['orders.id'], dimensions: ['accounts.region'], timeZone: 'UTC' },
            unit: 'USD',
            nullPolicy: 'skip',
            allowedJoinIds: ['accounts']
        }
    ],
    joins: [
        {
            id: 'accounts',
            connectionAlias: 'db',
            left: orders,
            right: accounts,
            keys: [{ left: 'customer', right: 'id' }],
            joinTypes: ['left'],
            cardinality: 'many-to-one',
            specialistIds: ['rep']
        }
    ]
}
const query =
    "SELECT accounts.region, SUM(orders.acv) AS revenue FROM sales.orders LEFT JOIN sales.accounts ON orders.customer = accounts.id WHERE orders.stage = 'Won' GROUP BY accounts.region"
function inspect(sql: string, contract = doc, count = 1) {
    const graph = {
        nodes: [
            {
                id: 'db',
                data: { name: 'postgreSQLMCP', inputs: { pinnedQueries: JSON.stringify(Array(count).fill({ name: 'pq_sales', sql })) } }
            },
            ...['rep', 'other'].map((id) => ({ id, data: { name: 'harnessSpecialist' } }))
        ],
        edges: ['rep', 'other'].map((target) => ({ source: 'db', target }))
    }
    return reviewSavedPins(JSON.stringify(graph), contract)
}
it('checks each connected specialist independently without returning SQL or rows', () => {
    const report = inspect(query)
    expect(report.findings[0].metric).toBe('Revenue')
    expect(report.findings[1].reason).toBeTruthy()
    expect(JSON.stringify(report)).not.toContain('Won')
})
it.each([
    ['LEFT', 'RIGHT'],
    ['accounts.id', 'accounts.ref'],
    ['acv', 'arr'],
    ['Won', 'won'],
    ['sales.orders', 'other.orders'],
    ['GROUP BY accounts.region', ''],
    ['SELECT', 'WITH x AS (SELECT 1) SELECT'],
    ['SUM', 'MAX'],
    ['SELECT', 'SELECT /* complex */']
])('requires review for %s changed to %s', (a, b) => {
    expect(inspect(query.replace(a, b)).findings[0].reason).toBeTruthy()
})
it('requires the metric, join and database to allow this specialist', () => {
    for (const change of ['permission', 'metric', 'connection']) {
        const other = structuredClone(doc)
        if (change === 'permission') other.joins[0].specialistIds = ['other']
        if (change === 'metric') other.metrics[0].allowedJoinIds = []
        if (change === 'connection') other.metrics[0].connectionAlias = 'another'
        expect(inspect(query, other).findings[0].reason).toBeTruthy()
    }
})
it('labels incomplete reports when the review budget is exhausted', () => {
    const result = inspect(query, doc, 260)
    expect(result.limited).toBe(true)
    expect(result.findings).toHaveLength(250)
})

it('does not guess between business definitions with the same SQL', () => {
    const ambiguous = structuredClone(doc)
    ambiguous.metrics.push({ ...ambiguous.metrics[0], id: 'gross', label: 'Gross sales' })
    expect(inspect(query, ambiguous).findings[0].reason).toMatch(/Multiple approved metrics/)
})
it('keeps contract reads available when the saved graph is unreadable', () => {
    expect(reviewSavedPins('{', doc)).toEqual({ findings: [], limited: true })
})

it('reports invalid stored lists instead of claiming there are no findings', () => {
    const data = { nodes: [{ id: 'db', data: { name: 'postgreSQLMCP', inputs: { pinnedQueries: '{}' } } }] }
    expect(reviewSavedPins(JSON.stringify(data), doc)).toEqual({ findings: [], limited: true })
})

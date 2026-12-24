import { reviewSavedPins, matchingMetric } from './advisory'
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

it('keeps a quoted column distinct from a PostgreSQL constant', () => {
    const contract = structuredClone(doc)
    contract.metrics[0].expression = 'COUNT("true")'
    const sql = query.replace('SUM(orders.acv)', 'COUNT("true")')
    expect(inspect(sql, contract).findings[0].metric).toBe('Revenue')
    expect(inspect(sql.replace('"true"', 'TRUE'), contract).findings[0].reason).toBeTruthy()
})

it('compares quoted join keys once, preserving catalog case', () => {
    const contract = structuredClone(doc)
    contract.joins[0].keys[0].left = '"CustomerID"'
    const sql = query.replace('orders.customer', '"orders"."CustomerID"')
    expect(inspect(sql, contract).findings[0].metric).toBe('Revenue')
    expect(inspect(sql.replace('"CustomerID"', 'CustomerID'), contract).findings[0].reason).toBeTruthy()
    expect(inspect(sql.replace('"CustomerID"', '"""CustomerID"""'), contract).findings[0].reason).toBeTruthy()
})

it('requires an OR filter to remain grouped when combining filters', () => {
    const contract = structuredClone(doc)
    const stages = "orders.stage = 'Won' OR orders.stage = 'Pending'"
    const region = "accounts.region = 'West'"
    contract.metrics[0].filters = [stages, region]
    const sql = query.replace("orders.stage = 'Won'", '(' + stages + ') AND ' + region)
    expect(inspect(sql, contract).findings[0].metric).toBe('Revenue')
    expect(inspect(sql.replace('(' + stages + ')', stages), contract).findings[0].reason).toBeTruthy()
})

it('does not add grouping to an already grouped predicate or an OR inside a literal', () => {
    const contract = structuredClone(doc)
    const filters = ["(orders.stage = 'Won' OR orders.stage = 'Pending')", "accounts.region = 'OR'"]
    contract.metrics[0].filters = filters
    const sql = query.replace("orders.stage = 'Won'", filters.join(' AND '))
    expect(inspect(sql, contract).findings[0].metric).toBe('Revenue')
})

it('recognizes real aggregate pins with a required positive literal LIMIT but does not erase meaningful limits', () => {
    const aggregate = structuredClone(doc)
    const metric = aggregate.metrics[0]
    metric.relations = [orders]
    metric.grain.dimensions = []
    metric.filters = []
    const query = 'SELECT SUM(orders.acv) AS net FROM sales.orders'
    expect(matchingMetric(query + ' LIMIT 100;', aggregate, 'db', 'rep')?.id).toBe(metric.id)
    for (const suffix of [' LIMIT 0', ' LIMIT 1 OFFSET 1', ' LIMIT :n'])
        expect(matchingMetric(query + suffix, aggregate, 'db', 'rep')).toBeNull()
    metric.expression = 'orders.acv'
    expect(matchingMetric('SELECT orders.acv FROM sales.orders LIMIT 2', aggregate, 'db', 'rep')).toBeNull()
})

it.each(['bigqueryQueryLab', 'databricksQueryLab'])('keeps %s outside PostgreSQL advisory checks', (name) => {
    const graph = {
        nodes: [
            { id: 'db', data: { name, inputs: { pinnedQueries: [{ name: 'pq_sales', sql: query }] } } },
            { id: 'rep', data: { name: 'harnessSpecialist' } }
        ],
        edges: [{ source: 'db', target: 'rep' }]
    }
    expect(reviewSavedPins(JSON.stringify(graph), doc)).toEqual({ findings: [], limited: false })
})

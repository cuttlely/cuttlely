import {
    CONTRACT_LIMITS,
    contentIdentity,
    parseContractDocument,
    diffContracts,
    validateContractReferences,
    validateSqlFragments,
    extractSqlColumnRefs
} from './contractValidation'

const ownerId = '11111111-1111-4111-8111-111111111111'

const sample = () => ({
    schemaVersion: 1,
    ownerId,
    terms: [
        {
            id: 'completed-order',
            label: 'Completed order',
            definition: 'An order whose status is completed; cancelled orders are excluded.',
            specialistIds: ['sp_1'],
            metricIds: ['net-revenue']
        }
    ],
    metrics: [
        {
            id: 'net-revenue',
            label: 'Net revenue',
            definition:
                'Completed order amounts after refunds, excluding tax. Additive across days; not additive across overlapping grains.',
            specialistIds: ['sp_1'],
            dialect: 'postgres',
            connectionAlias: 'pg_1',
            relations: [{ catalog: null, schema: 'zz_test', name: 'orders' }],
            expression: 'SUM(orders.amount - orders.refund_amount)',
            filters: ["orders.status = 'completed'"],
            grain: { entityKeys: ['orders.id'], dimensions: ['orders.order_day'], timeZone: 'UTC' },
            unit: 'USD',
            nullPolicy: 'Refund values must be non-null; otherwise report unavailable.',
            allowedJoinIds: ['orders-customer']
        }
    ],
    joins: [
        {
            id: 'orders-customer',
            connectionAlias: 'pg_1',
            left: { catalog: null, schema: 'zz_test', name: 'orders' },
            right: { catalog: null, schema: 'zz_test', name: 'customers' },
            keys: [{ left: 'customer_id', right: 'id' }],
            joinTypes: ['inner', 'left'],
            cardinality: 'many-to-one',
            specialistIds: ['sp_1']
        }
    ]
})

describe('semantic contract schema', () => {
    it('accepts the v1 shape and rejects unknown versions, wildcards and approval fields', () => {
        const parsed = parseContractDocument(sample())
        expect(parsed.issues).toEqual([])
        expect(contentIdentity(parsed.document)).toHaveLength(64)
        expect(() => parseContractDocument({ ...sample(), schemaVersion: 2 })).toThrow(/Unknown contract schema/)
        const wildcard = sample()
        wildcard.terms[0].specialistIds = ['*']
        expect(parseContractDocument(wildcard).issues.some((issue) => issue.path.includes('specialistIds'))).toBe(true)
        expect(parseContractDocument({ ...sample(), approverId: ownerId }).issues.some((issue) => issue.code === 'unsupported')).toBe(true)
    })

    it('enforces size limits and required grain, filters and join keys', () => {
        const missingGrain = sample()
        missingGrain.metrics[0].grain.entityKeys = []
        expect(parseContractDocument(missingGrain).issues.some((issue) => issue.path.includes('entityKeys'))).toBe(true)
        const missingKeys = sample()
        missingKeys.joins[0].keys = []
        expect(parseContractDocument(missingKeys).issues.some((issue) => issue.path.includes('keys'))).toBe(true)
        const huge = sample()
        huge.terms = Array.from({ length: CONTRACT_LIMITS.maxTerms + 1 }, (_, index) => ({
            id: `term-${index}`,
            label: 'Term',
            definition: 'Definition',
            specialistIds: ['sp_1'],
            metricIds: ['net-revenue']
        }))
        expect(parseContractDocument(huge).issues.some((issue) => issue.path === 'terms')).toBe(true)
    })

    it('parses metric expressions as read-only fragments and refuses writes', async () => {
        const ok = parseContractDocument(sample()).document
        expect(await validateSqlFragments(ok)).toEqual([])
        const bad = parseContractDocument(sample()).document
        bad.metrics[0].expression = 'SUM(amount); DROP TABLE orders'
        expect((await validateSqlFragments(bad)).length).toBeGreaterThan(0)
    })

    it('flags unknown specialists, owners and unverified catalog columns', () => {
        const document = parseContractDocument(sample()).document
        const missing = validateContractReferences(
            document,
            { specialistIds: new Set(['other']), connectionAliases: new Set(['pg_1']), ownerIds: new Set() },
            null
        )
        expect(missing.issues.some((issue) => issue.code === 'unknown_specialist')).toBe(true)
        expect(missing.issues.some((issue) => issue.code === 'unknown_owner')).toBe(true)
        expect(missing.unresolved.length).toBeGreaterThan(0)
        const verified = validateContractReferences(
            document,
            { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
            { columnsFor: () => ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day'] }
        )
        expect(verified.issues).toEqual([])
        expect(verified.unresolved).toEqual([])
        const missingGrain = parseContractDocument(sample()).document
        missingGrain.metrics[0].grain.entityKeys = ['orders.missing']
        const unknown = validateContractReferences(
            missingGrain,
            { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
            { columnsFor: () => ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day'] }
        )
        expect(unknown.issues.some((issue) => issue.code === 'unknown_column')).toBe(true)
    })

    it('refuses approval references when metric expressions or filters name missing catalog columns', () => {
        expect(extractSqlColumnRefs('SUM(orders.missing_amount)')).toEqual([
            { relation: 'orders', column: 'missing_amount', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.missing_status = 'completed'")).toEqual([
            { relation: 'orders', column: 'missing_status', quoted: false, relationQuoted: false }
        ])
        const missingExpression = parseContractDocument(sample()).document
        missingExpression.metrics[0].expression = 'SUM(orders.missing_amount)'
        const unknownExpression = validateContractReferences(
            missingExpression,
            { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
            {
                columnsFor: (alias, relation) =>
                    relation.name === 'customers' ? ['id'] : ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day']
            }
        )
        expect(unknownExpression.issues.some((issue) => issue.path === 'metrics[0].expression' && issue.code === 'unknown_column')).toBe(
            true
        )
        const missingFilter = parseContractDocument(sample()).document
        missingFilter.metrics[0].filters = ['orders.missing_status = 1']
        const unknownFilter = validateContractReferences(
            missingFilter,
            { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
            {
                columnsFor: (alias, relation) =>
                    relation.name === 'customers' ? ['id'] : ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day']
            }
        )
        expect(unknownFilter.issues.some((issue) => issue.path === 'metrics[0].filters[0]' && issue.code === 'unknown_column')).toBe(true)
    })

    it('accepts PostgreSQL casts, extract fields and uppercase unquoted columns', () => {
        expect(extractSqlColumnRefs('SUM(orders.amount::numeric)')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('CAST(orders.amount AS numeric)')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('EXTRACT(YEAR FROM orders.created_at)')).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('SUM(ORDERS.AMOUNT)')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        const catalog = {
            columnsFor: (_alias: string, relation: { name: string }) =>
                relation.name === 'customers'
                    ? ['id']
                    : ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day', 'created_at']
        }
        const context = { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) }
        for (const expression of [
            'SUM(orders.amount::numeric)',
            'CAST(orders.amount AS numeric)',
            'EXTRACT(YEAR FROM orders.created_at)',
            'SUM(ORDERS.AMOUNT)'
        ]) {
            const document = parseContractDocument(sample()).document
            document.metrics[0].expression = expression
            const result = validateContractReferences(document, context, catalog)
            expect(result.issues.filter((issue) => issue.path === 'metrics[0].expression')).toEqual([])
        }
    })

    it('accepts multiword PostgreSQL types and typed date literals', () => {
        expect(extractSqlColumnRefs('CAST(orders.amount AS double precision)')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('SUM(orders.amount::double precision)')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.created_at >= DATE '2026-01-01'")).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('CAST(orders.created_at AS timestamp with time zone)')).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('orders.created_at::timestamp without time zone')).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('CAST(orders.status AS character varying)')).toEqual([
            { relation: 'orders', column: 'status', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.order_day >= TIME '12:00:00'")).toEqual([
            { relation: 'orders', column: 'order_day', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.created_at >= TIMESTAMP '2026-01-01 00:00:00'")).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.created_at >= TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:00+00'")).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.created_at + INTERVAL '1 day'")).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs("orders.created_at + INTERVAL '1' DAY")).toEqual([
            { relation: 'orders', column: 'created_at', quoted: false, relationQuoted: false }
        ])
        expect(extractSqlColumnRefs('CAST(orders.amount AS numeric(10,2)[])')).toEqual([
            { relation: 'orders', column: 'amount', quoted: false, relationQuoted: false }
        ])
        const catalog = {
            columnsFor: (_alias: string, relation: { name: string }) =>
                relation.name === 'customers'
                    ? ['id']
                    : ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day', 'created_at']
        }
        const context = { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) }
        for (const expression of [
            'CAST(orders.amount AS double precision)',
            'SUM(orders.amount::double precision)',
            'CAST(orders.created_at AS timestamp with time zone)',
            'CAST(orders.status AS character varying)'
        ]) {
            const document = parseContractDocument(sample()).document
            document.metrics[0].expression = expression
            const result = validateContractReferences(document, context, catalog)
            expect(result.issues.filter((issue) => issue.path === 'metrics[0].expression')).toEqual([])
        }
        for (const filter of [
            "orders.created_at >= DATE '2026-01-01'",
            "orders.order_day >= TIME '12:00:00'",
            "orders.created_at >= TIMESTAMP '2026-01-01 00:00:00'",
            "orders.created_at + INTERVAL '1 day' > DATE '2026-01-02'"
        ]) {
            const document = parseContractDocument(sample()).document
            document.metrics[0].filters = [filter]
            const result = validateContractReferences(document, context, catalog)
            expect(result.issues.filter((issue) => issue.path === 'metrics[0].filters[0]')).toEqual([])
        }
    })

    it('refuses date-part names and quoted columns that are not catalog columns', () => {
        expect(extractSqlColumnRefs('SUM(year)')).toEqual([{ relation: '', column: 'year', quoted: false, relationQuoted: false }])
        expect(extractSqlColumnRefs('year = 2026')).toEqual([{ relation: '', column: 'year', quoted: false, relationQuoted: false }])
        expect(extractSqlColumnRefs('orders."Amount"')).toEqual([
            { relation: 'orders', column: 'Amount', quoted: true, relationQuoted: false }
        ])
        const catalog = {
            columnsFor: (_alias: string, relation: { name: string }) =>
                relation.name === 'customers'
                    ? ['id']
                    : ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day', 'created_at']
        }
        const context = { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) }
        const yearExpression = parseContractDocument(sample()).document
        yearExpression.metrics[0].expression = 'SUM(year)'
        expect(
            validateContractReferences(yearExpression, context, catalog).issues.some(
                (issue) => issue.path === 'metrics[0].expression' && issue.code === 'unknown_column'
            )
        ).toBe(true)
        const yearFilter = parseContractDocument(sample()).document
        yearFilter.metrics[0].filters = ['year = 2026']
        expect(
            validateContractReferences(yearFilter, context, catalog).issues.some(
                (issue) => issue.path === 'metrics[0].filters[0]' && issue.code === 'unknown_column'
            )
        ).toBe(true)
        const quoted = parseContractDocument(sample()).document
        quoted.metrics[0].expression = 'SUM(orders."Amount")'
        expect(
            validateContractReferences(quoted, context, catalog).issues.some(
                (issue) => issue.path === 'metrics[0].expression' && issue.code === 'unknown_column'
            )
        ).toBe(true)
        const extractOk = parseContractDocument(sample()).document
        extractOk.metrics[0].expression = 'EXTRACT(YEAR FROM orders.created_at)'
        expect(
            validateContractReferences(extractOk, context, catalog).issues.filter((issue) => issue.path === 'metrics[0].expression')
        ).toEqual([])
        const datePartOk = parseContractDocument(sample()).document
        datePartOk.metrics[0].expression = "DATE_PART('year', orders.created_at)"
        expect(
            validateContractReferences(datePartOk, context, catalog).issues.filter((issue) => issue.path === 'metrics[0].expression')
        ).toEqual([])
    })

    it('rejects grain keys whose relation qualifier is not a declared catalog relation', () => {
        const document = parseContractDocument(sample()).document
        document.metrics[0].grain.entityKeys = ['ghost.id']
        document.metrics[0].grain.dimensions = ['ghost.order_day']
        const result = validateContractReferences(
            document,
            { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
            { columnsFor: () => ['id', 'customer_id', 'amount', 'refund_amount', 'status', 'order_day'] }
        )
        expect(result.issues.some((issue) => issue.path === 'metrics[0].grain.entityKeys[0]' && issue.code === 'unknown_column')).toBe(true)
        expect(result.issues.some((issue) => issue.path === 'metrics[0].grain.dimensions[0]' && issue.code === 'unknown_column')).toBe(true)
    })

    it('includes source-binding changes in the review diff', () => {
        const before = parseContractDocument(sample()).document
        const after = parseContractDocument(sample()).document
        after.metrics[0].connectionAlias = 'pg_2'
        after.metrics[0].relations = [{ catalog: null, schema: 'zz_test', name: 'refunds' }]
        after.metrics[0].dialect = 'postgres'
        after.joins[0].connectionAlias = 'pg_2'
        const changes = diffContracts(before, after)
        expect(changes.some((change) => change.kind === 'metrics' && change.field === 'connectionAlias')).toBe(true)
        expect(changes.some((change) => change.kind === 'metrics' && change.field === 'relations')).toBe(true)
        expect(changes.some((change) => change.kind === 'joins' && change.field === 'connectionAlias')).toBe(true)
    })
})

describe('catalog identifiers and SQL tokens', () => {
    it.each(['customerId', '"customerId"'])('matches exact case for join keys %s', (key) => {
        const doc = sample()
        doc.joins[0].keys[0].left = key
        const parsed = parseContractDocument(doc)
        expect(parsed.issues).toEqual([])
        const context = { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) }
        const check = (name: string) =>
            validateContractReferences(parsed.document, context, {
                columnsFor: () => ['id', name, 'amount', 'refund_amount', 'status', 'order_day']
            }).issues
        expect(check('customerId')).toEqual([])
        expect(check('CUSTOMERID').some((issue) => issue.code === 'unknown_column')).toBe(true)
    })
    it('skips nested block comments and numeric exponents while preserving real column references', () => {
        expect(extractSqlColumnRefs('SUM(orders.amount) /* total /* nested */ rest */ + 1e3 - 2.5E-4 + .5e+2 + missing')).toEqual(
            extractSqlColumnRefs('SUM(orders.amount) + missing')
        )
    })
})

describe('semantic contract source boundaries', () => {
    it('checks every allowed join regardless of declaration order', () => {
        const draft = sample()
        draft.joins.push({ ...draft.joins[0], id: 'other', connectionAlias: 'pg_2' })
        draft.metrics[0].allowedJoinIds.push('other')
        for (const joins of [draft.joins, [...draft.joins].reverse()]) {
            expect(parseContractDocument({ ...draft, joins }).issues).toContainEqual(expect.objectContaining({ code: 'cross_connection' }))
        }
    })

    it('checks schema qualifiers for expressions, filters and grain against the exact declared relation', () => {
        const draft = sample()
        const metric = draft.metrics[0]
        const check = () =>
            validateContractReferences(
                parseContractDocument(draft).document,
                { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
                { columnsFor: () => ['id', 'amount', 'customer_id', 'order_day', 'status'] }
            )
        metric.expression = 'SUM(other_schema.orders.amount)'
        metric.filters = ["other_schema.orders.status = 'completed'"]
        metric.grain.entityKeys = ['other_schema.orders.id']
        expect(check().issues.map((issue) => issue.path)).toEqual(
            expect.arrayContaining(['metrics[0].expression', 'metrics[0].filters[0]', 'metrics[0].grain.entityKeys[0]'])
        )
        metric.expression = 'SUM(ZZ_TEST.orders.amount)'
        metric.filters = ["zz_test.orders.status = 'completed'"]
        metric.grain.entityKeys = ['"zz_test".orders.id']
        expect(check()).toEqual({ issues: [], unresolved: [] })
    })
})

it.each(['soql', 'snowflake', 'bigquery', 'databricks'])(
    'accepts a single exact field aggregate in %s, rejects free-form fragments and missing fields',
    async (dialect) => {
        const form = sample()
        const metric = form.metrics[0]
        metric.dialect = dialect
        metric.grain.entityKeys = ['Id']
        metric.grain.dimensions = []
        metric.expression = 'SUM(NetAmount)'
        metric.filters = []
        metric.allowedJoinIds = []
        form.joins = []
        const doc = parseContractDocument(form).document
        const validate = () =>
            validateContractReferences(
                doc,
                { specialistIds: new Set(['sp_1']), connectionAliases: new Set(['pg_1']), ownerIds: new Set([ownerId]) },
                { columnsFor: () => ['Id', 'NetAmount'] }
            )
        expect(validate().issues).toEqual([])
        expect(await validateSqlFragments(doc)).toEqual([])
        doc.metrics[0].expression = 'SUM(netamount)'
        expect(validate().issues.some((x) => x.code === 'unknown_column')).toBe(true)
        doc.metrics[0].expression = 'SUM(x) FROM unreviewed'
        expect(await validateSqlFragments(doc)).toHaveLength(1)
    }
)

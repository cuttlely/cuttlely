import test from 'node:test'
import assert from 'node:assert/strict'
import { QUERY_LAB_RELATIONS_SQL, QueryLabCatalogError, readQueryLabCatalog } from './query-lab-catalog.mjs'

function clientFor(relations, options = {}) {
    const calls = []
    const client = {
        calls,
        on() {},
        async connect() {
            calls.push(['connect'])
        },
        async end() {
            calls.push(['end'])
        },
        async query(sql, binds) {
            calls.push([sql, binds])
            if (String(sql).includes('FROM pg_catalog.pg_rewrite')) {
                if (options.denied) throw new Error('not visible')
                return { rows: options.edges || [] }
            }
            if (options.fail && String(sql).includes('FROM pg_catalog.pg_class c\n')) throw new Error('catalog unavailable')
            if (sql === 'SHOW transaction_read_only')
                return { rows: [{ transaction_read_only: options.readOnly === false ? 'off' : 'on' }] }
            if (String(sql).includes('FROM pg_catalog.pg_class c\n')) return { rows: relations }
            if (String(sql).includes('pg_attribute a') && String(sql).includes('format_type')) return { rows: options.columns || [] }
            if (String(sql).includes('pg_constraint con')) return { rows: options.keys || [] }
            if (String(sql).includes('pg_index i')) return { rows: options.unique || [] }
            return { rows: [] }
        }
    }
    return client
}

const rows = [
    {
        schema_name: 'Exact.Schema',
        relation_name: 'Base.Table',
        canonical_name: '"Exact.Schema"."Base.Table"',
        snapshot_oid: '10',
        relkind: 'r',
        relispartition: false,
        reltuples: 11,
        relation_comment: 'base'
    },
    {
        schema_name: 'Exact.Schema',
        relation_name: 'Part',
        canonical_name: '"Exact.Schema"."Part"',
        snapshot_oid: '11',
        relkind: 'p',
        relispartition: true,
        reltuples: 4,
        relation_comment: null
    },
    {
        schema_name: 'Exact.Schema',
        relation_name: 'View',
        canonical_name: '"Exact.Schema"."View"',
        snapshot_oid: '12',
        relkind: 'v',
        relispartition: false,
        reltuples: -1,
        relation_comment: null
    },
    {
        schema_name: 'Exact.Schema',
        relation_name: 'Materialized',
        canonical_name: '"Exact.Schema"."Materialized"',
        snapshot_oid: '13',
        relkind: 'm',
        relispartition: false,
        reltuples: 7,
        relation_comment: null
    }
]

test('the relation query has the fixed kinds, privileges, ordering, and overflow limit', () => {
    assert.match(QUERY_LAB_RELATIONS_SQL, /relkind IN \('r', 'p', 'v', 'm'\)/)
    assert.match(QUERY_LAB_RELATIONS_SQL, /has_schema_privilege/)
    assert.match(QUERY_LAB_RELATIONS_SQL, /has_table_privilege/)
    assert.match(QUERY_LAB_RELATIONS_SQL, /LIMIT 2001/)
    assert.doesNotMatch(QUERY_LAB_RELATIONS_SQL, /COUNT|REFRESH|ANALYZE/i)
})

test('catalog collection preserves exact names and reports relation kinds and partitions', async () => {
    const client = clientFor(rows, {
        columns: [
            { snapshot_oid: '10', column_name: 'Mixed.Name', ordinal: 1, type_name: 'text', nullable: false, column_comment: 'column' }
        ],
        keys: [
            {
                source_oid: '10',
                contype: 'p',
                conname: 'base_pk',
                position: 1,
                column_name: 'Mixed.Name',
                target_oid: '0',
                target_column: null
            }
        ],
        unique: [{ source_oid: '10', key_name: 'base_unique', position: 1, column_name: 'Mixed.Name' }]
    })
    const result = await readQueryLabCatalog('postgres://example.invalid/db', { clientFactory: () => client })
    assert.deepEqual(
        result.relations.map((item) => item.kind),
        ['table', 'table', 'view', 'materialized_view']
    )
    assert.equal(result.relations[1].isPartition, true)
    assert.equal(result.relations[0].name, '"Exact.Schema"."Base.Table"')
    const detail = result.details.get(result.relations[0].name)
    assert.equal(detail.columns[0].name, 'Mixed.Name')
    assert.deepEqual(detail.primaryKey, ['Mixed.Name'])
    assert.deepEqual(detail.uniqueKeys, [{ name: 'base_unique', columns: ['Mixed.Name'] }])
    assert.equal(client.calls.at(-2)[0], 'ROLLBACK')
    assert.equal(client.calls.at(-1)[0], 'end')
})

test('more than two thousand relations is refused and always rolls back', async () => {
    const client = clientFor(
        Array.from({ length: 2001 }, (_, index) => ({
            ...rows[0],
            snapshot_oid: String(index),
            relation_name: String(index),
            canonical_name: `public.${index}`
        }))
    )
    await assert.rejects(
        () => readQueryLabCatalog('postgres://example.invalid/db', { clientFactory: () => client }),
        (error) => error instanceof QueryLabCatalogError && error.code === 'QL_CATALOG_TOO_LARGE'
    )
    assert.equal(client.calls.at(-2)[0], 'ROLLBACK')
})

test('a transaction that is not read only is refused before catalog queries', async () => {
    const client = clientFor(rows, { readOnly: false })
    await assert.rejects(() => readQueryLabCatalog('postgres://example.invalid/db', { clientFactory: () => client }), {
        code: 'QL_READ_ONLY_REQUIRED'
    })
    assert.equal(
        client.calls.some(([sql]) => String(sql).includes('FROM pg_catalog.pg_class c\n')),
        false
    )
    assert.equal(client.calls.at(-2)[0], 'ROLLBACK')
})

test('catalog errors still roll back and close the connection', async () => {
    const client = clientFor(rows, { fail: true })
    await assert.rejects(() => readQueryLabCatalog('postgres://example.invalid/db', { clientFactory: () => client }))
    assert.equal(client.calls.at(-2)[0], 'ROLLBACK')
    assert.equal(client.calls.at(-1)[0], 'end')
})

test('the application database is refused before opening a connection', async () => {
    const client = clientFor(rows)
    await assert.rejects(
        () =>
            readQueryLabCatalog('postgres://reader@example.invalid/db', {
                clientFactory: () => client,
                env: { DATABASE_TYPE: 'postgres', DATABASE_HOST: 'example.invalid', DATABASE_NAME: 'db', DATABASE_USER: 'app' }
            }),
        /application database/
    )
    assert.deepEqual(client.calls, [])
})

test('lineage expands only complete, readable catalog paths and falls back when metadata is unavailable', async () => {
    const edges = [
        { source_oid: '13', target_oid: '12' },
        { source_oid: '12', target_oid: '10' }
    ]
    const fetch = async (options) => readQueryLabCatalog('postgres://example.invalid/db', { clientFactory: () => clientFor(rows, options) })
    const name = rows[3].canonical_name
    assert.deepEqual((await fetch({ edges })).details.get(name).baseRelations, [rows[0].canonical_name])
    assert.equal((await fetch({ edges: [...edges, { source_oid: '13', target_oid: null }] })).details.get(name).baseRelations, undefined)
    assert.equal((await fetch({ denied: true })).details.get(name).baseRelations, undefined)
})

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { resolveAnalystPostgresUrl } from './analyst-postgres.mjs'

const require = createRequire(import.meta.url)
const { Client } = require('pg')

export const QUERY_LAB_RELATIONS_SQL = `SELECT
    n.nspname AS schema_name,
    c.relname AS relation_name,
    pg_catalog.quote_ident(n.nspname) || '.' || pg_catalog.quote_ident(c.relname) AS canonical_name,
    c.oid::text AS snapshot_oid,
    c.relkind,
    c.relispartition,
    c.reltuples,
    d.description AS relation_comment
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_description d
    ON d.classoid = 'pg_catalog.pg_class'::pg_catalog.regclass
   AND d.objoid = c.oid AND d.objsubid = 0
WHERE c.relkind IN ('r', 'p', 'v', 'm')
  AND n.nspname <> 'information_schema'
  AND n.nspname !~ '^pg_'
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  AND pg_catalog.has_table_privilege(c.oid, 'SELECT')
  AND ($1::text[] IS NULL OR n.nspname = ANY($1::text[]))
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
LIMIT 2001`

// Resolve dependencies through PostgreSQL's rewrite metadata. Never expose a hidden
// relation, its name or the SQL definition. Partial expansion falls back to the view.
const DEPENDENCIES_SQL = `SELECT DISTINCT r.ev_class::text AS source_oid,
    CASE WHEN d.refobjid = ANY($1::oid[]) THEN d.refobjid::text END AS target_oid
FROM pg_catalog.pg_rewrite r
JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_rewrite'::pg_catalog.regclass
    AND d.objid = r.oid AND d.refclassid = 'pg_catalog.pg_class'::pg_catalog.regclass
WHERE r.ev_class = ANY($1::oid[]) AND r.rulename = '_RETURN'
    AND d.refobjid <> r.ev_class
ORDER BY 1, 2 LIMIT 10001`

function mapDependencies(edges, byOid, details) {
    if (edges.length > 10000) return
    const links = grouped(
        edges,
        (r) => String(r.source_oid),
        (r) => String(r.target_oid)
    )
    for (const [id, view] of byOid) {
        if (!['view', 'materialized_view'].includes(view.kind)) continue
        const pending = [id],
            visited = new Set(),
            leaves = new Set()
        let complete = true
        while (pending.length) {
            const current = pending.pop()
            if (visited.has(current)) continue
            visited.add(current)
            const relation = byOid.get(current)
            if (!relation || visited.size > 128) {
                complete = false
                break
            }
            if (relation.kind === 'table') {
                leaves.add(relation.name)
                continue
            }
            const next = links.get(current)
            if (!next?.length) {
                complete = false
                break
            }
            pending.push(...next)
        }
        if (complete && leaves.size) details.get(view.name).baseRelations = [...leaves].sort()
    }
}

const COLUMNS_SQL = `SELECT a.attrelid::text AS snapshot_oid, a.attname AS column_name,
    a.attnum AS ordinal, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type_name,
    NOT a.attnotnull AS nullable, d.description AS column_comment
FROM pg_catalog.pg_attribute a
LEFT JOIN pg_catalog.pg_description d
    ON d.classoid = 'pg_catalog.pg_class'::pg_catalog.regclass
   AND d.objoid = a.attrelid AND d.objsubid = a.attnum
WHERE a.attrelid = ANY($1::oid[]) AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY a.attrelid, a.attnum`

const KEYS_SQL = `SELECT con.conrelid::text AS source_oid, con.contype,
    con.conname, pos.ordinality AS position, a.attname AS column_name,
    con.confrelid::text AS target_oid, ta.attname AS target_column
FROM pg_catalog.pg_constraint con
JOIN LATERAL pg_catalog.unnest(con.conkey) WITH ORDINALITY pos(attnum, ordinality) ON true
JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = pos.attnum
LEFT JOIN LATERAL pg_catalog.unnest(con.confkey) WITH ORDINALITY tpos(attnum, ordinality)
    ON con.contype = 'f' AND tpos.ordinality = pos.ordinality
LEFT JOIN pg_catalog.pg_attribute ta ON ta.attrelid = con.confrelid AND ta.attnum = tpos.attnum
WHERE con.conrelid = ANY($1::oid[]) AND con.contype IN ('p', 'f')
ORDER BY con.conrelid, con.conname, pos.ordinality`

const UNIQUE_SQL = `SELECT i.indrelid::text AS source_oid, ci.relname AS key_name,
    pos.ordinality AS position, a.attname AS column_name
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class ci ON ci.oid = i.indexrelid
JOIN LATERAL pg_catalog.unnest(i.indkey) WITH ORDINALITY pos(attnum, ordinality)
    ON pos.ordinality <= i.indnkeyatts
JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = pos.attnum
WHERE i.indrelid = ANY($1::oid[]) AND i.indisunique AND i.indisvalid
  AND i.indpred IS NULL AND i.indexprs IS NULL AND NOT i.indisprimary
ORDER BY i.indrelid, ci.relname COLLATE "C", pos.ordinality`

function displayComment(value) {
    if (typeof value !== 'string' || !value) return { comment: null, commentTruncated: false }
    const clean = Array.from(value)
        .filter((ch) => {
            const code = ch.codePointAt(0)
            return code >= 32 && code !== 127 && !(code >= 0x200b && code <= 0x200f) && !(code >= 0x202a && code <= 0x202e)
        })
        .join('')
    return { comment: clean.slice(0, 1000), commentTruncated: clean.length > 1000 }
}

function kindOf(value) {
    if (value === 'v') return 'view'
    if (value === 'm') return 'materialized_view'
    return 'table'
}

function estimate(row) {
    if (row.relkind === 'v') return null
    const value = Number(row.reltuples)
    return Number.isFinite(value) && value >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(value)) : null
}

function grouped(rows, identity, value) {
    const out = new Map()
    for (const row of rows) {
        const key = identity(row)
        if (!out.has(key)) out.set(key, [])
        out.get(key).push(value(row))
    }
    return out
}

export class QueryLabCatalogError extends Error {
    constructor(code, message, statusCode = 422) {
        super(message)
        this.name = 'QueryLabCatalogError'
        this.code = code
        this.statusCode = statusCode
    }
}

export async function readQueryLabCatalog(postgresUrl, options = {}) {
    if (typeof postgresUrl !== 'string' || !postgresUrl.trim()) {
        throw new QueryLabCatalogError('QL_CREDENTIAL_REQUIRED', 'A PostgreSQL URL credential is required.', 400)
    }
    const checkedUrl = resolveAnalystPostgresUrl({ credentialUrl: postgresUrl, analystUrl: '', env: options.env || process.env })
    const factory = options.clientFactory || ((config) => new Client(config))
    const client = factory({
        connectionString: checkedUrl,
        application_name: 'cuttlely-query-lab',
        connectionTimeoutMillis: 5000,
        query_timeout: 10000
    })
    client.on?.('error', () => {})
    let began = false
    try {
        await client.connect()
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        began = true
        await client.query('SET LOCAL statement_timeout = 5000; SET LOCAL lock_timeout = 1000; SET LOCAL search_path = pg_catalog')
        const mode = await client.query('SHOW transaction_read_only')
        if (String(mode.rows?.[0]?.transaction_read_only || '').toLowerCase() !== 'on') {
            throw new QueryLabCatalogError('QL_READ_ONLY_REQUIRED', 'The catalog transaction is not read only.', 503)
        }
        const schemas = Array.isArray(options.schemas) && options.schemas.length ? options.schemas : null
        const listed = await client.query(QUERY_LAB_RELATIONS_SQL, [schemas])
        if (listed.rows.length > 2000) {
            throw new QueryLabCatalogError('QL_CATALOG_TOO_LARGE', 'Narrow the catalog to fewer schemas.')
        }
        const oids = listed.rows.map((row) => String(row.snapshot_oid))
        const [columnResult, keyResult, uniqueResult] = oids.length
            ? await Promise.all([client.query(COLUMNS_SQL, [oids]), client.query(KEYS_SQL, [oids]), client.query(UNIQUE_SQL, [oids])])
            : [{ rows: [] }, { rows: [] }, { rows: [] }]
        if (columnResult.rows.length > 50000) throw new QueryLabCatalogError('QL_CATALOG_TOO_LARGE', 'Narrow the catalog to fewer schemas.')

        const columns = grouped(
            columnResult.rows,
            (row) => String(row.snapshot_oid),
            (row) => ({
                name: row.column_name,
                ordinal: Number(row.ordinal),
                type: row.type_name,
                nullable: Boolean(row.nullable),
                ...displayComment(row.column_comment)
            })
        )
        const constraints = grouped(
            keyResult.rows,
            (row) => `${row.source_oid}\0${row.contype}\0${row.conname}`,
            (row) => row
        )
        const unique = grouped(
            uniqueResult.rows,
            (row) => `${row.source_oid}\0${row.key_name}`,
            (row) => row
        )
        const byOid = new Map()
        const relations = listed.rows.map((row) => {
            const item = {
                name: row.canonical_name,
                schema: row.schema_name,
                relation: row.relation_name,
                kind: kindOf(row.relkind),
                isPartition: Boolean(row.relispartition),
                ...displayComment(row.relation_comment),
                estimatedRows: estimate(row),
                estimateSource: estimate(row) === null ? null : 'pg_class.reltuples',
                columnCount: (columns.get(String(row.snapshot_oid)) || []).length,
                snapshotOid: String(row.snapshot_oid)
            }
            byOid.set(item.snapshotOid, item)
            return item
        })
        const details = new Map(
            relations.map((relation) => [
                relation.name,
                { relation, columns: columns.get(relation.snapshotOid) || [], primaryKey: [], uniqueKeys: [], foreignKeys: [] }
            ])
        )
        for (const [key, rows] of constraints) {
            const [oid, type] = key.split('\0')
            const relation = byOid.get(oid)
            if (!relation) continue
            const detail = details.get(relation.name)
            const names = rows.map((row) => row.column_name)
            if (type === 'p') detail.primaryKey = names
            else {
                const target = byOid.get(String(rows[0].target_oid))
                if (target)
                    detail.foreignKeys.push({ columns: names, target: target.name, targetColumns: rows.map((row) => row.target_column) })
            }
        }
        for (const [key, rows] of unique) {
            const [oid, name] = key.split('\0')
            const relation = byOid.get(oid)
            if (relation) details.get(relation.name).uniqueKeys.push({ name, columns: rows.map((row) => row.column_name) })
        }
        if (relations.some((r) => r.kind !== 'table')) {
            await client.query('SAVEPOINT query_lab_lineage')
            try {
                const dependencies = await client.query(DEPENDENCIES_SQL, [oids])
                mapDependencies(dependencies.rows, byOid, details)
            } catch {
                await client.query('ROLLBACK TO SAVEPOINT query_lab_lineage')
            }
            await client.query('RELEASE SAVEPOINT query_lab_lineage')
        }
        const fingerprint = createHash('sha256')
            .update(
                JSON.stringify(
                    relations.map(
                        ({
                            snapshotOid: _oid,
                            comment: _comment,
                            commentTruncated: _cut,
                            estimatedRows: _rows,
                            estimateSource: _source,
                            ...row
                        }) => ({
                            ...row,
                            columns: details.get(row.name).columns.map(({ comment: _c, commentTruncated: _t, ...column }) => column),
                            primaryKey: details.get(row.name).primaryKey,
                            uniqueKeys: details.get(row.name).uniqueKeys,
                            foreignKeys: details.get(row.name).foreignKeys,
                            baseRelations: details.get(row.name).baseRelations
                        })
                    )
                )
            )
            .digest('hex')
        return { relations, details, fingerprint }
    } finally {
        if (began) await client.query('ROLLBACK').catch(() => {})
        await client.end().catch(() => {})
    }
}

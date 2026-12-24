import { createHash } from 'node:crypto'
import { QueryLabError } from '../query-lab/types'

import { postgresCatalog } from '../query-lab/catalogAdapter'
import { withQueryLabLease } from '../query-lab/rateLimit'

import { loadHarness } from '../harnesses'

// The owner-only one-time summary and the published dataset guide use the same
// two calculations. Never accept expressions, fragments, URLs or column types from a browser.
type Column = { name: string; type: string }
const numeric = /^(?:smallint|integer|bigint|real|double precision|int[248]|float[48]|(?:numeric|decimal)(?:\(\d+,\s*\d+\))?)$/i
const grouping =
    /^(?:text|char|varchar|character varying|character|boolean|bool|date|timestamp(?: with(?:out)? time zone)?|timestamptz)(?:\(\d+\))?$/i
const simple = /^[a-z_][a-z0-9_]{0,62}$/
const relationName = /^[a-z_][a-z0-9_]{0,62}\.[a-z_][a-z0-9_]{0,62}$/
const quote = (s: string) => '"' + s.replace(/"/g, '""') + '"'
const bad = (message: string) => new QueryLabError(422, 'QL_INVALID_SUMMARY', message)
export function guideFields(columns: Column[]) {
    return columns
        .filter((c) => typeof c.name === 'string' && c.name && c.name.length <= 63 && (numeric.test(c.type) || grouping.test(c.type)))
        .map(({ name, type }) => ({
            name,
            role: numeric.test(type) ? 'amount' : /^(date|timestamp)/i.test(type) ? 'date' : 'category'
        }))
}
export function guideQuery(relation: string, columns: Column[], measure: unknown, group: unknown) {
    if (!relationName.test(relation)) throw bad('Choose a table with a simple schema and table name, or use the SQL editor.')
    const fields = guideFields(columns)
    const value = fields.find((f) => f.name === measure && f.role === 'amount')
    const label = fields.find((f) => f.name === group && f.role !== 'amount')
    if (measure !== null && !value) throw bad('Choose a numeric field or count records.')
    if (group !== null && !label) throw bad('Choose a category or a date from this table.')
    const total = value ? 'SUM(' + quote(value.name) + ')' : 'COUNT(*)'
    const dimension = label?.role === 'date' ? 'CAST(' + quote(label.name) + ' AS date)' : label ? quote(label.name) : ''
    const from = relation.split('.').map(quote).join('.')
    return (
        'SELECT ' +
        (dimension ? dimension + ' AS category, ' : '') +
        total +
        ' AS result_value FROM ' +
        from +
        (dimension ? ' GROUP BY 1 ORDER BY ' + (label?.role === 'date' ? '1' : '2 DESC NULLS LAST, 1') + ' LIMIT 101' : ' LIMIT 2')
    )
}
export function checkedSummary(result: any, grouped: boolean) {
    const parsed = typeof result === 'string' ? JSON.parse(result) : result
    if (!Array.isArray(parsed?.rows) || !parsed.rows.length) throw bad('No rows came back. Try another table.')
    if (
        parsed.truncated ||
        parsed.possiblyTruncated ||
        parsed.cursor ||
        parsed.rows.length > 100 ||
        (typeof parsed.total === 'number' && parsed.total > parsed.rows.length)
    )
        throw bad('The result is incomplete. Choose a field with fewer groups or remove the breakdown. No partial totals were used.')
    if (!grouped && parsed.rows.length !== 1) throw bad('The total could not be verified.')
    const rows = parsed.rows.map((row: any) => {
        if (
            row?.result_value == null ||
            !/^-?\d{1,24}(?:\.\d{1,16})?$/.test(String(row.result_value)) ||
            (typeof row.result_value === 'number' && Math.abs(row.result_value) > Number.MAX_SAFE_INTEGER)
        )
            throw bad('A total is missing or outside the supported range. Choose another amount or count records.')
        if (grouped && (row.category == null || !String(row.category).trim() || String(row.category).length > 240))
            throw bad('This breakdown has missing or very long labels. Choose another breakdown or remove it.')
        return { ...(grouped ? { category: String(row.category) } : {}), result_value: String(row.result_value) }
    })
    return { rows, count: rows.length }
}

export async function runSummary(workspaceId: string, actor: string, body: any, preview: boolean) {
    const { credentialId, schema = '', relation, measure, group, revision } = body || {}
    const allowed = preview ? ['credentialId', 'schema', 'relation', 'measure', 'group', 'revision'] : ['credentialId', 'schema']
    if (
        !workspaceId ||
        !actor ||
        typeof credentialId !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(credentialId) ||
        typeof schema !== 'string' ||
        (schema !== '' && !simple.test(schema)) ||
        Object.keys(body).some((k) => !allowed.includes(k))
    )
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Choose a saved connection and a valid optional schema.')
    const { summaryConnection } = await import('../query-lab/catalog')
    const { db, url, updatedDate } = await summaryConnection(workspaceId, credentialId)
    return withQueryLabLease(
        db,
        {
            workspaceId,
            actorKey: actor,
            chatflowId: credentialId,
            credentialId,
            kind: 'catalog',
            workspaceCap: 4,
            actorHarnessCap: 1,
            credentialCap: 1
        },
        async () => {
            let catalog: Awaited<ReturnType<typeof postgresCatalog.read>>
            try {
                catalog = await postgresCatalog.read(url, schema ? [schema] : [])
            } catch (e: any) {
                if (e?.code === 'QL_CATALOG_TOO_LARGE') throw bad('This catalog is large. Enter one schema and try again.')
                throw bad('Could not inspect this database. Check the read-only login, TLS, network access and schema.')
            }
            const current = createHash('sha256')
                .update(JSON.stringify([workspaceId, credentialId, updatedDate, schema, catalog.fingerprint]))
                .digest('hex')
            const available = catalog.relations.filter((r: { name: string }) => relationName.test(r.name))
            if (!preview) {
                const tables = available.map((r: { name: string }) => ({
                    name: r.name,
                    fields: guideFields(catalog.details.get(r.name)?.columns || [])
                }))
                if (Buffer.byteLength(JSON.stringify(tables)) > 2 * 1024 * 1024)
                    throw bad('Choose a single schema to narrow the table list.')
                return { revision: current, tables }
            }
            if (current !== revision)
                throw new QueryLabError(
                    409,
                    'QL_CONFIG_CHANGED',
                    'The connection or its columns changed. Load the tables again before continuing.'
                )
            if (typeof relation !== 'string' || !available.some((r: { name: string }) => r.name === relation))
                throw bad('Choose a table from this catalog.')
            const sql = guideQuery(relation, catalog.details.get(relation)?.columns || [], measure, group)
            const store = await loadHarness('runtime/analyst-store.mjs')
            let result
            try {
                result = await store.queryAnalystUrl(url, sql, {
                    relations: [relation],
                    readOnlySql: true,
                    rowCap: 101,
                    statementTimeoutMs: 15000
                })
            } catch {
                throw bad('The read-only summary failed. Check SELECT access and try a smaller table or a reporting view.')
            }
            return checkedSummary(result, group !== null)
        }
    )
}

import type { RequestInit } from 'node-fetch'
import { createHash } from 'crypto'
import { secureFetch } from './httpSecurity'

type Dialect = 'snowflake' | 'soql'
type Credential = Record<string, unknown>
type Scalar = string | number | boolean | null
type Row = Record<string, Scalar>
type Request = (path: string, body?: object) => Promise<Record<string, any>>
const sfApi = '/services/data/v62.0'
const noComment = { comment: null, commentTruncated: false }

function check(condition: unknown): asserts condition {
    if (!condition) throw new Error('Invalid remote Query Lab input or response.')
}

function id(value: unknown, dialect: Dialect = 'snowflake'): string {
    check(
        typeof value === 'string' &&
            (dialect === 'snowflake' ? /^[A-Za-z_][A-Za-z0-9_$]{0,254}$/ : /^[A-Za-z][A-Za-z0-9_]{0,127}$/).test(value)
    )
    check(!['__proto__', 'constructor', 'prototype'].includes(value))
    return value
}

function approvedObjects(data: Credential) {
    check(typeof data.objects === 'string' && data.objects.length <= 3000)
    const objects = data.objects.split(',').map((s) => id(s.trim(), 'soql'))
    check(objects.length <= 20 && new Set(objects.map((s) => s.toLowerCase())).size === objects.length)
    return objects.sort()
}

async function withProvider<T>(dialect: Dialect, data: Credential, work: (request: Request) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        check(dialect === 'snowflake' || dialect === 'soql')
        const snowflake = dialect === 'snowflake'
        const label = snowflake ? data.account : data.myDomain
        check(typeof label === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
        check(snowflake ? label.includes('-') : !['login', 'test', 'www'].includes(label.toLowerCase()))
        const origin = 'https://' + label.toLowerCase() + (snowflake ? '.snowflakecomputing.com' : '.my.salesforce.com')
        const token = data.accessToken
        check(typeof token === 'string' && /^[\x21-\x7e]{1,8192}$/.test(token))
        let remaining = 8 * 1024 * 1024
        const request: Request = async (path, body) => {
            check(!controller.signal.aborted && remaining > 0)
            const response = await secureFetch(
                origin + path,
                {
                    method: body ? 'POST' : 'GET',
                    headers: {
                        Accept: 'application/json',
                        Authorization: 'Bearer ' + token,
                        'User-Agent': 'Cuttlely/2.7',
                        ...(snowflake ? { 'Content-Type': 'application/json', 'X-Snowflake-Authorization-Token-Type': 'OAUTH' } : {})
                    },
                    body: body ? JSON.stringify(body) : undefined,
                    signal: controller.signal as RequestInit['signal'],
                    size: remaining
                },
                0,
                { publicPageOrigin: origin }
            )
            // Neither statementStatusUrl nor nextRecordsUrl is a trusted destination.
            check(response.status === 200)
            const text = await response.text()
            remaining -= Buffer.byteLength(text)
            check(remaining >= 0)
            return JSON.parse(text)
        }
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                controller.abort()
                reject(new Error('Timeout'))
            }, 15000)
        })
        return await Promise.race([work(request), timeout])
    } catch {
        // Provider messages and network errors can echo queries or credentials.
        throw new Error('Query Lab remote read failed. Check the credential, scope and result size.')
    } finally {
        clearTimeout(timer)
        controller.abort()
    }
}

function newDetail(schema: string, relation: string, kind: 'view' | 'materialized_view' | 'table' = 'table') {
    const name = schema + '.' + relation
    return {
        relation: {
            name,
            schema,
            relation,
            kind,
            isPartition: false,
            ...noComment,
            estimatedRows: null,
            estimateSource: null,
            columnCount: 0,
            snapshotOid: name
        },
        columns: [] as Array<{ name: string; ordinal: number; type: string; nullable: boolean } & typeof noComment>,
        primaryKey: [] as string[],
        uniqueKeys: [] as Array<{ name: string; columns: string[] }>,
        foreignKeys: [] as Array<{ columns: string[]; target: string; targetColumns: string[] }>
    }
}
type Details = Map<string, ReturnType<typeof newDetail>>

async function describeObjects(request: Request, data: Credential, schemas: string[]): Promise<Details> {
    check(schemas.length <= 200 && Array.from(schemas).every((s) => s === 'sfdc'))
    const details: Details = new Map()
    let count = 0
    for (const object of approvedObjects(data)) {
        const result = await request(sfApi + '/sobjects/' + object + '/describe/')
        check(result.name === object && result.queryable === true && Array.isArray(result.fields) && result.fields.length > 0)
        count += result.fields.length
        check(count <= 50000)
        const detail = newDetail('sfdc', object)
        details.set(detail.relation.name, detail)
        for (const field of result.fields) {
            const name = id(field.name, 'soql')
            check(typeof field.nillable === 'boolean' && (field.type !== 'reference' || Array.isArray(field.referenceTo)))
            detail.columns.push({
                name,
                ordinal: detail.columns.length + 1,
                type: id(field.type, 'soql'),
                nullable: field.nillable,
                ...noComment
            })
            if (name === 'Id') detail.primaryKey = [name]
            else if (field.unique === true) detail.uniqueKeys.push({ name, columns: [name] })
            if (field.type === 'reference' && Array.isArray(field.referenceTo) && field.referenceTo.length === 1) {
                detail.foreignKeys.push({ columns: [name], target: 'sfdc.' + id(field.referenceTo[0], 'soql'), targetColumns: ['Id'] })
            }
        }
    }
    for (const detail of details.values()) {
        detail.foreignKeys = detail.foreignKeys.filter((key) => details.get(key.target)?.primaryKey[0] === 'Id')
    }
    return details
}

// Only internally generated, single statements reach this helper.
async function snowRows(
    request: Request,
    data: Credential,
    statement: string,
    params: string[] = [],
    projection?: string[]
): Promise<Row[]> {
    const result = await request('/api/v2/statements', {
        statement,
        timeout: 10,
        database: id(data.database),
        warehouse: id(data.warehouse),
        ...(data.role ? { role: id(data.role) } : {}),
        ...(params.length ? { bindings: Object.fromEntries(params.map((value, i) => [String(i + 1), { type: 'TEXT', value }])) } : {})
    })
    const meta = result.resultSetMetaData
    check(Array.isArray(result.data) && result.data.length === meta.numRows && Array.isArray(meta.rowType))
    check(meta.partitionInfo === undefined || (Array.isArray(meta.partitionInfo) && meta.partitionInfo.length <= 1))
    const names: string[] = meta.rowType.map((col: { name: string }) => (projection ? id(col.name) : id(col.name).toLowerCase()))
    check(names.length > 0 && new Set(names).size === names.length)
    if (projection) check(projection.length === names.length && projection.every((field, i) => field === names[i]))
    return result.data.map((values: unknown[]) => {
        check(Array.isArray(values) && values.length === names.length)
        return Object.fromEntries(
            names.map((name, i) => {
                const value = values[i]
                check(typeof value === 'string' || value === null)
                return [name, value]
            })
        )
    })
}

async function addSnowKeys(request: Request, data: Credential, details: Details, kind: 'PRIMARY' | 'UNIQUE' | 'IMPORTED') {
    const rows = await snowRows(request, data, 'SHOW ' + kind + ' KEYS IN DATABASE "' + id(data.database) + '"')
    check(rows.length < 10000)
    const groups = new Map<string, Row[]>()
    const prefix = kind === 'IMPORTED' ? 'fk_' : ''
    for (const row of rows) {
        check(
            row[prefix + 'database_name'] === data.database &&
                typeof row[prefix + 'schema_name'] === 'string' &&
                typeof row[prefix + 'table_name'] === 'string'
        )
        const source = row[prefix + 'schema_name'] + '.' + row[prefix + 'table_name']
        if (!details.has(source)) continue
        const key = kind === 'IMPORTED' ? row.fk_name : row.constraint_name
        check(typeof key === 'string' && key.length > 0)
        const group = JSON.stringify([source, key])
        if (!groups.has(group)) groups.set(group, [])
        groups.get(group)!.push(row)
    }
    for (const group of [...groups.keys()].sort()) {
        const [source, name] = JSON.parse(group)
        const detail = details.get(source)!
        const parts = groups.get(group)!.sort((a, b) => Number(a.key_sequence) - Number(b.key_sequence))
        const columns = parts.map((row, i) => {
            check(Number(row.key_sequence) === i + 1)
            const column = id(row[prefix + 'column_name'])
            check(detail.columns.some((c) => c.name === column))
            return column
        })
        if (kind === 'PRIMARY') {
            check(!detail.primaryKey.length)
            detail.primaryKey = columns
        } else if (kind === 'UNIQUE') detail.uniqueKeys.push({ name, columns })
        else {
            const target = parts[0].pk_schema_name + '.' + parts[0].pk_table_name
            const parent = details.get(target)
            if (!parent || parts[0].pk_database_name !== data.database) continue
            const targetColumns = parts.map((row) => {
                check(row.pk_database_name === data.database && row.pk_schema_name + '.' + row.pk_table_name === target)
                const column = id(row.pk_column_name)
                check(parent.columns.some((c) => c.name === column))
                return column
            })
            detail.foreignKeys.push({ columns, target, targetColumns })
        }
    }
}

async function describeSnow(request: Request, data: Credential, schemas: string[]): Promise<Details> {
    check(schemas.length <= 200)
    const scoped = Array.from(schemas, (schema) => id(schema))
    const statement =
        'SELECT c.TABLE_SCHEMA, c.TABLE_NAME, t.TABLE_TYPE, c.COLUMN_NAME, c.ORDINAL_POSITION, c.DATA_TYPE, c.IS_NULLABLE ' +
        'FROM INFORMATION_SCHEMA.COLUMNS c JOIN INFORMATION_SCHEMA.TABLES t ON c.TABLE_SCHEMA=t.TABLE_SCHEMA AND c.TABLE_NAME=t.TABLE_NAME ' +
        "WHERE c.TABLE_SCHEMA <> 'INFORMATION_SCHEMA' " +
        (scoped.length ? 'AND c.TABLE_SCHEMA IN (' + scoped.map(() => '?').join(',') + ') ' : '') +
        'ORDER BY c.TABLE_SCHEMA,c.TABLE_NAME,c.ORDINAL_POSITION LIMIT 50001'
    const rows = await snowRows(request, data, statement, scoped)
    check(rows.length <= 50000)
    const details: Details = new Map()
    for (const row of rows) {
        const schema = id(row.table_schema),
            table = id(row.table_name)
        check(schema !== 'INFORMATION_SCHEMA' && (!scoped.length || scoped.includes(schema)))
        const name = schema + '.' + table
        const kind = row.table_type === 'VIEW' ? 'view' : row.table_type === 'MATERIALIZED VIEW' ? 'materialized_view' : 'table'
        if (!details.has(name)) details.set(name, newDetail(schema, table, kind))
        check(details.size <= 2000)
        const ordinal = Number(row.ordinal_position)
        check(
            Number.isSafeInteger(ordinal) && ordinal > 0 && typeof row.data_type === 'string' && /^(YES|NO)$/.test(String(row.is_nullable))
        )
        details
            .get(name)!
            .columns.push({ name: id(row.column_name), ordinal, type: row.data_type, nullable: row.is_nullable === 'YES', ...noComment })
    }
    if (details.size) {
        for (const kind of ['PRIMARY', 'UNIQUE', 'IMPORTED'] as const) await addSnowKeys(request, data, details, kind)
    }
    return details
}

export async function readRemoteCatalog(dialect: Dialect, data: Credential, schemas: string[]) {
    return withProvider(dialect, data, async (request) => {
        check(Array.isArray(schemas))
        const details = dialect === 'soql' ? await describeObjects(request, data, schemas) : await describeSnow(request, data, schemas)
        const relations = [...details.values()].map(({ relation, columns }) => {
            check(new Set(columns.map((c) => c.name)).size === columns.length)
            relation.columnCount = columns.length
            return relation
        })
        // Keep the metadata identity in sync with harness/runtime/query-lab-catalog.mjs.
        const identity = [...details.values()].map(({ relation, columns, primaryKey, uniqueKeys, foreignKeys }) => ({
            name: relation.name,
            schema: relation.schema,
            relation: relation.relation,
            kind: relation.kind,
            isPartition: relation.isPartition,
            columnCount: relation.columnCount,
            columns: columns.map(({ name, ordinal, type, nullable }) => ({ name, ordinal, type, nullable })),
            primaryKey,
            uniqueKeys,
            foreignKeys
        }))
        const fingerprint = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
        return { relations, details, fingerprint }
    })
}

export async function readRemoteProjection(
    dialect: Dialect,
    data: Credential,
    relation: string,
    fields: string[],
    limit: number
): Promise<Row[]> {
    return withProvider(dialect, data, async (request) => {
        check(Number.isInteger(limit) && limit >= 1 && limit <= 100)
        check(Array.isArray(fields) && fields.length >= 1 && fields.length <= 50)
        const names = Array.from(fields, (f) => id(f, dialect))
        check(new Set(names).size === names.length)
        check(typeof relation === 'string' && relation.length <= 511)
        const parts = relation.split('.').map((s) => id(s, dialect))
        check(parts.length === 2)
        if (dialect === 'snowflake') {
            const quote = (s: string) => '"' + s + '"'
            const rows = await snowRows(
                request,
                data,
                'SELECT ' + names.map(quote).join(', ') + ' FROM ' + parts.map(quote).join('.') + ' LIMIT ' + limit,
                [],
                names
            )
            check(rows.length <= limit)
            return rows
        }
        check(parts[0] === 'sfdc' && approvedObjects(data).includes(parts[1]))
        check(new Set(names.map((name) => name.toLowerCase())).size === names.length)
        const query = 'SELECT ' + names.join(', ') + ' FROM ' + parts[1] + ' LIMIT ' + limit
        const result = await request(sfApi + '/query?q=' + encodeURIComponent(query))
        check(
            result.done === true &&
                Array.isArray(result.records) &&
                result.totalSize === result.records.length &&
                result.records.length <= limit
        )
        return result.records.map((row: Row) =>
            Object.fromEntries(
                names.map((name) => {
                    check(Object.prototype.hasOwnProperty.call(row, name))
                    const value = row[name]
                    check(value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))
                    return [name, value]
                })
            )
        )
    })
}

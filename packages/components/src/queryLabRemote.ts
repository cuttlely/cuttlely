import { Response, type RequestInit } from 'node-fetch'
import { JWT } from 'google-auth-library'
import { createHash } from 'crypto'
import { secureFetch } from './httpSecurity'

type Dialect = 'snowflake' | 'soql' | 'bigquery' | 'databricks'
type Credential = Record<string, unknown>
type Scalar = string | number | boolean | null
type Value = Scalar | Value[] | { [key: string]: Value }
type Row = Record<string, Value>
type Request = (path: string, body?: object) => Promise<Record<string, any>>
export const BIGQUERY_SCAN_BUDGET_MESSAGE =
    'The BigQuery scan-byte budget was exceeded. Select fewer fields, lower the row limit, or raise the scan-byte budget on the credential.'
export class QueryLabScanBudgetError extends Error {
    constructor() {
        super(BIGQUERY_SCAN_BUDGET_MESSAGE)
    }
}

export const QUERY_LAB_PERMISSION_MESSAGE =
    'The source refused access. Check the service principal access to the SQL warehouse, catalog and allowed schemas.'
export class QueryLabPermissionError extends Error {
    readonly code = 'QL_SOURCE_PERMISSION'
    constructor() {
        super(QUERY_LAB_PERMISSION_MESSAGE)
    }
}
export const QUERY_LAB_TIMEOUT_MESSAGE =
    'The Databricks read timed out. Check that the SQL warehouse is running, then retry. Cancellation was requested where a statement ID was available.'
export class QueryLabTimeoutError extends Error {
    readonly code = 'QL_SOURCE_TIMEOUT'
    constructor() {
        super(QUERY_LAB_TIMEOUT_MESSAGE)
    }
}
export const QUERY_LAB_RESULT_BUDGET_MESSAGE =
    'The Databricks result exceeded the read budget. Select fewer fields or schemas, or lower the row limit.'
export class QueryLabResultBudgetError extends Error {
    readonly code = 'QL_SOURCE_RESULT_BUDGET'
    constructor() {
        super(QUERY_LAB_RESULT_BUDGET_MESSAGE)
    }
}

const sfApi = '/services/data/v62.0'
const noComment = { comment: null, commentTruncated: false }
const bigQueryIdentifier = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/

function check(condition: unknown): asserts condition {
    if (!condition) throw new Error('Invalid remote Query Lab input or response.')
}

function id(value: unknown, dialect: Dialect = 'snowflake'): string {
    check(
        typeof value === 'string' &&
            (dialect === 'snowflake'
                ? /^[A-Za-z_][A-Za-z0-9_$]{0,254}$/
                : dialect === 'databricks'
                ? /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
                : dialect === 'bigquery'
                ? bigQueryIdentifier
                : /^[A-Za-z][A-Za-z0-9_]{0,127}$/
            ).test(value)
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

function bigQueryConfig(data: Credential) {
    check(typeof data.project === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(data.project))
    check(typeof data.datasets === 'string' && data.datasets.length <= 3000)
    const datasets = data.datasets
        .split(',')
        .map((s) => id(s.trim(), 'bigquery'))
        .sort()
    check(datasets.length >= 1 && datasets.length <= 20 && new Set(datasets).size === datasets.length)
    check(typeof data.location === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/.test(data.location))
    const maximumBytesBilled = data.maximumBytesBilled ?? 100000000
    check(
        (typeof maximumBytesBilled === 'number' || typeof maximumBytesBilled === 'string') &&
            /^[0-9]{1,12}$/.test(String(maximumBytesBilled)) &&
            Number.isSafeInteger(Number(maximumBytesBilled)) &&
            Number(maximumBytesBilled) >= 1 &&
            Number(maximumBytesBilled) <= 10000000000
    )
    return { project: data.project, datasets, location: data.location, maximumBytesBilled: String(maximumBytesBilled) }
}

function checkBigQueryBudget(result: Record<string, any>) {
    const errors = result.error?.errors ?? result.errors
    if (!Array.isArray(errors)) return
    if (
        errors.some(
            (error) =>
                ['billingTierLimitExceeded', 'bytesBilledLimitExceeded'].includes(error?.reason) ||
                (['invalid', 'invalidQuery', 'quotaExceeded'].includes(error?.reason) &&
                    typeof error.message === 'string' &&
                    /bytes billed|maximumBytesBilled|maximum bytes billed/i.test(error.message.slice(0, 8192)))
        )
    )
        throw new QueryLabScanBudgetError()
}

function databricksConfig(data: Credential) {
    check(typeof data.host === 'string' && data.host.length <= 253)
    const host = data.host.toLowerCase()
    check(
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloud\.databricks\.com$/.test(host) ||
            /^adb-[0-9]{1,20}\.[0-9]{1,10}\.azuredatabricks\.net$/.test(host) ||
            /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,2}gcp\.databricks\.com$/.test(host)
    )
    check(!['accounts', 'login', 'www'].includes(host.split('.')[0]))
    check(typeof data.warehouseId === 'string' && /^[a-f0-9]{16}$/i.test(data.warehouseId))
    const catalog = id(data.catalog, 'databricks')
    check(catalog.toLowerCase() !== 'system')
    check(typeof data.schemas === 'string' && data.schemas.length <= 3000)
    const schemas = data.schemas
        .split(',')
        .map((value) => id(value.trim(), 'databricks'))
        .sort()
    check(schemas.length >= 1 && schemas.length <= 20 && new Set(schemas.map((v) => v.toLowerCase())).size === schemas.length)
    check(schemas.every((schema) => schema.toLowerCase() !== 'information_schema'))
    check(typeof data.clientId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.clientId))
    check(typeof data.clientSecret === 'string' && /^[\x21-\x7e]{1,8192}$/.test(data.clientSecret))
    return { host, warehouseId: data.warehouseId, catalog, schemas }
}

function databricksStatementId(value: unknown): string {
    check(typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))
    return value
}

async function withProvider<T>(dialect: Dialect, data: Credential, work: (request: Request) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelStatement: (() => Promise<void>) | undefined
    try {
        check(dialect === 'snowflake' || dialect === 'soql' || dialect === 'bigquery' || dialect === 'databricks')
        const snowflake = dialect === 'snowflake'
        const bigquery = dialect === 'bigquery'
        const databricks = dialect === 'databricks'
        let origin: string
        if (bigquery) {
            bigQueryConfig(data)
            origin = 'https://bigquery.googleapis.com'
        } else if (databricks) {
            origin = 'https://' + databricksConfig(data).host
        } else {
            const label = snowflake ? data.account : data.myDomain
            check(typeof label === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
            check(snowflake ? label.includes('-') : !['login', 'test', 'www'].includes(label.toLowerCase()))
            origin = 'https://' + label.toLowerCase() + (snowflake ? '.snowflakecomputing.com' : '.my.salesforce.com')
        }
        let remaining = 8 * 1024 * 1024
        const boundedFetch = async (url: string, init: RequestInit, publicPageOrigin: string) => {
            check(!controller.signal.aborted)
            if (databricks && remaining <= 0) throw new QueryLabResultBudgetError()
            check(remaining > 0)
            const response = await secureFetch(url, { ...init, signal: controller.signal as RequestInit['signal'], size: remaining }, 0, {
                publicPageOrigin
            })
            const text = await response.text()
            remaining -= Buffer.byteLength(text)
            if (databricks && remaining < 0) throw new QueryLabResultBudgetError()
            check(remaining >= 0)
            return new Response(text, { status: response.status, headers: response.headers })
        }
        const run = async () => {
            let token = data.accessToken
            if (bigquery) {
                check(typeof data.serviceAccount === 'string' && data.serviceAccount.length <= 32768)
                const key = JSON.parse(data.serviceAccount)
                check(key?.type === 'service_account')
                check(
                    typeof key.client_email === 'string' &&
                        /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(key.client_email)
                )
                check(typeof key.private_key === 'string' && key.private_key.length <= 16384)
                // Only these two fields reach the SDK. JSON endpoint, file, universe and delegation settings are never accepted.
                const auth = new JWT({
                    email: key.client_email,
                    key: key.private_key,
                    scopes: ['https://www.googleapis.com/auth/bigquery.readonly'],
                    transporterOptions: {
                        retry: false,
                        retryConfig: { retry: 0 },
                        fetchImplementation: async (url, init) => {
                            check(String(url) === 'https://www.googleapis.com/oauth2/v4/token')
                            return boundedFetch(String(url), init as RequestInit, 'https://www.googleapis.com')
                        }
                    }
                })
                token = (await auth.authorize()).access_token
            }
            if (databricks) {
                const response = await boundedFetch(
                    origin + '/oidc/v1/token',
                    {
                        method: 'POST',
                        headers: {
                            Authorization: 'Basic ' + Buffer.from(data.clientId + ':' + data.clientSecret).toString('base64'),
                            'Content-Type': 'application/x-www-form-urlencoded',
                            Accept: 'application/json'
                        },
                        body: 'grant_type=client_credentials&scope=all-apis'
                    },
                    origin
                )
                if (response.status !== 200) throw new QueryLabPermissionError()
                const result = JSON.parse(await response.text())
                if (result.error) throw new QueryLabPermissionError()
                check(typeof result.token_type === 'string' && result.token_type.toLowerCase() === 'bearer')
                token = result.access_token
            }
            check(typeof token === 'string' && /^[\x21-\x7e]{1,8192}$/.test(token))
            let statementId: string | undefined
            if (databricks)
                cancelStatement = async () => {
                    if (!statementId) return
                    const cancellation = new AbortController()
                    let cancellationTimer: ReturnType<typeof setTimeout> | undefined
                    const deadline = new Promise<void>((resolve) => {
                        cancellationTimer = setTimeout(() => {
                            cancellation.abort()
                            resolve()
                        }, 1000)
                    })
                    try {
                        // Separate short deadline; the read's controller may already be aborted or its byte budget exhausted.
                        await Promise.race([
                            secureFetch(
                                origin + '/api/2.0/sql/statements/' + statementId + '/cancel',
                                {
                                    method: 'POST',
                                    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
                                    signal: cancellation.signal as RequestInit['signal'],
                                    size: 1024
                                },
                                0,
                                { publicPageOrigin: origin }
                            ).then((response) => response.text()),
                            deadline
                        ])
                    } catch {
                        // Best effort only. Never expose provider diagnostics or credentials.
                    } finally {
                        clearTimeout(cancellationTimer)
                    }
                }
            const request: Request = async (path, body) => {
                const response = await boundedFetch(
                    origin + path,
                    {
                        method: body ? 'POST' : 'GET',
                        headers: {
                            Accept: 'application/json',
                            Authorization: 'Bearer ' + token,
                            'User-Agent': 'Cuttlely/2.7',
                            ...(snowflake || bigquery || databricks ? { 'Content-Type': 'application/json' } : {}),
                            ...(snowflake ? { 'X-Snowflake-Authorization-Token-Type': 'OAUTH' } : {})
                        },
                        body: body ? JSON.stringify(body) : undefined
                    },
                    origin
                )
                if (databricks && (response.status === 401 || response.status === 403)) throw new QueryLabPermissionError()
                const result = JSON.parse(await response.text())
                if (databricks && result.statement_id !== undefined) {
                    const receivedId = databricksStatementId(result.statement_id)
                    if (body) statementId = receivedId
                    else check(receivedId === statementId)
                }
                if (bigquery) checkBigQueryBudget(result)
                // Provider pagination and status URLs are never trusted destinations.
                check(response.status === 200)
                return result
            }
            return work(request)
        }
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                controller.abort()
                reject(dialect === 'databricks' ? new QueryLabTimeoutError() : new Error('Timeout'))
            }, 15000)
        })
        return await Promise.race([run(), timeout])
    } catch (error) {
        if (dialect === 'databricks') {
            controller.abort()
            if (cancelStatement) await cancelStatement()
        }
        if (error instanceof QueryLabPermissionError || error instanceof QueryLabTimeoutError || error instanceof QueryLabResultBudgetError)
            throw error
        if (dialect === 'databricks' && (error as any)?.type === 'max-size') throw new QueryLabResultBudgetError()
        if (error instanceof QueryLabScanBudgetError) throw error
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
    const groups = new Map<string, Record<string, Scalar>[]>()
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
        groups.get(group)!.push(row as Record<string, Scalar>)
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

type BigQueryField = { name: string; type: string; mode: string; fields: BigQueryField[] }
const BIGQUERY_TYPES = new Set([
    'STRING',
    'BYTES',
    'INTEGER',
    'INT64',
    'FLOAT',
    'FLOAT64',
    'BOOLEAN',
    'BOOL',
    'TIMESTAMP',
    'DATE',
    'TIME',
    'DATETIME',
    'GEOGRAPHY',
    'NUMERIC',
    'BIGNUMERIC',
    'JSON',
    'RECORD',
    'STRUCT'
])

function supportedBigQueryIdentifier(value: string) {
    return bigQueryIdentifier.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value)
}

function bigQueryTableId(value: unknown): string {
    // BigQuery permits names that the projection identifier grammar cannot express.
    check(typeof value === 'string' && /^[\p{L}\p{N}\p{M}\p{Pc}\p{Pd}\p{Zs}]{1,1024}$/u.test(value))
    return value
}

function bigQueryFields(value: unknown, budget = { remaining: 50000 }, depth = 0, support?: { supported: boolean }): BigQueryField[] {
    check(Array.isArray(value) && value.length > 0 && depth <= 10)
    budget.remaining -= value.length
    check(budget.remaining >= 0)
    const fields = value.map((field) => {
        check(typeof field?.name === 'string' && field.name.length > 0 && typeof field.type === 'string' && field.type.length > 0)
        const name = field.name
        const supported = supportedBigQueryIdentifier(name) && BIGQUERY_TYPES.has(field.type)
        if (support) support.supported = support.supported && supported
        else check(supported)
        const mode = field.mode ?? 'NULLABLE'
        check(['NULLABLE', 'REQUIRED', 'REPEATED'].includes(mode))
        const nested = field.type === 'RECORD' || field.type === 'STRUCT'
        return { name, type: field.type, mode, fields: nested ? bigQueryFields(field.fields, budget, depth + 1, support) : [] }
    })
    check(new Set(fields.map((field) => field.name.toLowerCase())).size === fields.length)
    return fields
}

async function describeBigQuery(request: Request, data: Credential, schemas: string[], relation?: string): Promise<Details> {
    const config = bigQueryConfig(data)
    check(schemas.length <= 20 && schemas.every((schema) => config.datasets.includes(schema)))
    const details: Details = new Map()
    const budget = { remaining: 50000 }
    const datasets = schemas.length ? [...new Set(schemas)].sort() : config.datasets
    let selected: { dataset: string; name: string } | undefined
    if (relation !== undefined) {
        check(typeof relation === 'string')
        const parts = relation.split('.')
        check(parts.length === 2 && datasets.includes(parts[0]))
        selected = { dataset: parts[0], name: bigQueryTableId(parts[1]) }
    }
    let tableCount = 0
    for (const dataset of selected ? [selected.dataset] : datasets) {
        const base = '/bigquery/v2/projects/' + config.project + '/datasets/' + dataset + '/tables'
        let names: string[]
        if (selected) names = [selected.name]
        else {
            const listed = await request(base + '?maxResults=2001')
            check(!listed.nextPageToken && (listed.tables === undefined || Array.isArray(listed.tables)))
            const tables = listed.tables ?? []
            tableCount += tables.length
            check(tableCount <= 2000)
            names = tables.map((table: any) => {
                const reference = table?.tableReference
                check(reference?.projectId === config.project && reference.datasetId === dataset)
                return bigQueryTableId(reference.tableId)
            })
            check(new Set(names).size === names.length)
        }
        const described: Array<ReturnType<typeof newDetail> | undefined> = new Array(names.length)
        let next = 0
        const describe = async (name: string) => {
            const result = await request(base + '/' + encodeURIComponent(name))
            check(
                result.tableReference?.projectId === config.project &&
                    result.tableReference.datasetId === dataset &&
                    result.tableReference.tableId === name &&
                    !result.nextPageToken &&
                    typeof result.location === 'string' &&
                    result.location.toLowerCase() === config.location.toLowerCase()
            )
            check(typeof result.type === 'string' && result.type.length > 0)
            const support = {
                supported:
                    supportedBigQueryIdentifier(name) &&
                    ['TABLE', 'VIEW', 'MATERIALIZED_VIEW', 'EXTERNAL', 'SNAPSHOT', 'CLONE'].includes(result.type)
            }
            // Validate the entire schema even when a table or field is unsupported.
            const fields = bigQueryFields(result.schema?.fields, budget, 0, support)
            if (!support.supported) return undefined
            const kind = result.type === 'VIEW' ? 'view' : result.type === 'MATERIALIZED_VIEW' ? 'materialized_view' : 'table'
            const detail = newDetail(dataset, name, kind)
            detail.columns = fields.map((field, i) => ({
                name: field.name,
                ordinal: i + 1,
                type: (field.mode === 'REPEATED' ? 'REPEATED ' : '') + field.type,
                nullable: field.mode !== 'REQUIRED',
                ...noComment
            }))
            return detail
        }
        await Promise.all(
            Array.from({ length: Math.min(12, names.length) }, async () => {
                while (next < names.length) {
                    const index = next++
                    described[index] = await describe(names[index])
                }
            })
        )
        for (const detail of described) {
            if (detail) details.set(detail.relation.name, detail)
        }
    }
    return details
}

function bigQueryValue(value: unknown, field: BigQueryField, budget: { remaining: number }, depth = 0): Value {
    check(depth <= 12 && --budget.remaining >= 0)
    if (value === null) return null
    if (field.mode === 'REPEATED') {
        check(Array.isArray(value) && value.length <= 1000)
        return value.map((item) => {
            check(item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, 'v'))
            return bigQueryValue(item.v, { ...field, mode: 'NULLABLE' }, budget, depth + 1)
        })
    }
    if (field.type === 'RECORD' || field.type === 'STRUCT') {
        const record = value as { f?: Array<{ v: unknown }> }
        check(record && Array.isArray(record.f) && record.f.length === field.fields.length)
        return Object.fromEntries(
            field.fields.map((child, i) => {
                check(Object.prototype.hasOwnProperty.call(record.f![i], 'v'))
                return [child.name, bigQueryValue(record.f![i].v, child, budget, depth + 1)]
            })
        )
    }
    // Keep integer and decimal strings exact, including values beyond Number.MAX_SAFE_INTEGER.
    check(typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
    if (field.type === 'INTEGER' || field.type === 'INT64') check(typeof value === 'string' && /^-?[0-9]{1,20}$/.test(value))
    return value
}

async function bigQueryRows(request: Request, data: Credential, parts: string[], names: string[], limit: number): Promise<Row[]> {
    const config = bigQueryConfig(data)
    check(config.datasets.includes(parts[0]))
    check(new Set(names.map((name) => name.toLowerCase())).size === names.length)
    const query =
        'SELECT ' +
        names.map((name) => '`' + name + '`').join(', ') +
        ' FROM `' +
        config.project +
        '.' +
        parts.join('.') +
        '` LIMIT ' +
        limit
    const result = await request('/bigquery/v2/projects/' + config.project + '/queries', {
        query,
        useLegacySql: false,
        location: config.location,
        maximumBytesBilled: config.maximumBytesBilled,
        maxResults: limit,
        timeoutMs: 10000,
        jobTimeoutMs: '10000'
    })
    checkBigQueryBudget(result)
    check(result.jobComplete === true && !result.pageToken && !result.errors?.length)
    const rows = result.rows ?? []
    check(Array.isArray(rows) && rows.length <= limit && String(rows.length) === result.totalRows)
    const fields = bigQueryFields(result.schema?.fields)
    check(fields.length === names.length && fields.every((field, i) => field.name === names[i]))
    const budget = { remaining: 10000 }
    return rows.map((row) => {
        check(Array.isArray(row.f) && row.f.length === fields.length)
        return Object.fromEntries(
            fields.map((field, i) => {
                check(row.f[i] && Object.prototype.hasOwnProperty.call(row.f[i], 'v'))
                return [field.name, bigQueryValue(row.f[i].v, field, budget)]
            })
        )
    })
}

function databricksSchemas(data: Credential, requested: string[]): string[] {
    const config = databricksConfig(data)
    check(Array.isArray(requested) && requested.length <= 20)
    check(Array.from(requested).every((schema) => config.schemas.includes(id(schema, 'databricks'))))
    return requested.length ? [...new Set(requested)].sort() : config.schemas
}

const databricksQuote = (name: string) => '`' + id(name, 'databricks') + '`'

function databricksProjection(data: Credential, relation: string, fields: string[], limit: number): string {
    const config = databricksConfig(data)
    check(Number.isInteger(limit) && limit >= 1 && limit <= 100)
    check(Array.isArray(fields) && fields.length >= 1 && fields.length <= 50)
    const names = Array.from(fields, (name) => id(name, 'databricks'))
    check(new Set(names.map((name) => name.toLowerCase())).size === names.length)
    check(typeof relation === 'string' && relation.length <= 257)
    const parts = relation.split('.').map((part) => id(part, 'databricks'))
    check(parts.length === 2 && config.schemas.includes(parts[0]))
    return (
        'SELECT ' +
        names.map(databricksQuote).join(', ') +
        ' FROM ' +
        [config.catalog, ...parts].map(databricksQuote).join('.') +
        ' LIMIT ' +
        limit
    )
}

const DATABRICKS_PERMISSION_CODES = new Set([
    'PERMISSION_DENIED',
    'UNAUTHORIZED',
    'UNAUTHENTICATED',
    'INSUFFICIENT_PERMISSIONS',
    'INSUFFICIENT_PRIVILEGES'
])

// Only internally generated SELECT statements reach this helper. The shared provider deadline covers all polling and chunks.
async function databricksRows(request: Request, data: Credential, statement: string, names: string[], rowLimit: number): Promise<Row[]> {
    const config = databricksConfig(data)
    let result = await request('/api/2.0/sql/statements', {
        warehouse_id: config.warehouseId,
        catalog: config.catalog,
        statement,
        disposition: 'INLINE',
        format: 'JSON_ARRAY',
        wait_timeout: '5s',
        on_wait_timeout: 'CONTINUE',
        row_limit: rowLimit,
        byte_limit: 4 * 1024 * 1024
    })
    const statementId = databricksStatementId(result.statement_id)
    const base = '/api/2.0/sql/statements/' + statementId
    const state = () => {
        check(result.statement_id === statementId)
        if (DATABRICKS_PERMISSION_CODES.has(result.status?.error?.error_code)) throw new QueryLabPermissionError()
        const value = result.status?.state
        const message = result.status?.error?.message
        if (
            value === 'FAILED' &&
            (result.status.sql_state === '42501' ||
                (typeof message === 'string' && /^\s*\[(INSUFFICIENT_PERMISSIONS|PERMISSION_DENIED)\]/.test(message)))
        )
            throw new QueryLabPermissionError()
        if (value === 'CANCELED' || value === 'CLOSED') throw new QueryLabTimeoutError()
        check(value === 'PENDING' || value === 'RUNNING' || value === 'SUCCEEDED')
        return value
    }
    while (state() !== 'SUCCEEDED') {
        await new Promise((resolve) => setTimeout(resolve, 250))
        result = await request(base)
    }
    const manifest = result.manifest
    check(manifest?.format === 'JSON_ARRAY')
    if (manifest.truncated === true) throw new QueryLabResultBudgetError()
    check(manifest.truncated === false)
    const count = manifest.total_row_count
    const chunks = manifest.chunks ?? (count === 0 ? [] : undefined)
    const chunkCount = manifest.total_chunk_count === undefined && count === 0 && chunks?.length === 0 ? 0 : manifest.total_chunk_count
    check(Number.isSafeInteger(count) && count >= 0)
    if (count > rowLimit || chunkCount > 64) throw new QueryLabResultBudgetError()
    check(Number.isInteger(chunkCount) && chunkCount >= 0 && Array.isArray(chunks))
    check(chunks.length === chunkCount)
    const columns = manifest.schema?.columns
    check(Array.isArray(columns) && columns.length === names.length && manifest.schema.column_count === names.length)
    check(columns.every((column, index) => column.position === index && column.name === names[index]))
    let offset = 0
    for (let index = 0; index < chunks.length; index++) {
        const chunk = chunks[index]
        check(chunk?.chunk_index === index && chunk.row_offset === offset && Number.isSafeInteger(chunk.row_count) && chunk.row_count >= 0)
        offset += chunk.row_count
        if (offset > rowLimit) throw new QueryLabResultBudgetError()
    }
    check(offset === count && (count === 0 || chunks.length > 0))
    if (!chunks.length) {
        check(
            result.result == null ||
                (!result.result.external_links &&
                    (result.result.data_array == null ||
                        (Array.isArray(result.result.data_array) && result.result.data_array.length === 0)) &&
                    result.result.next_chunk_index == null &&
                    result.result.next_chunk_internal_link == null)
        )
        return []
    }
    const rows: Row[] = []
    let page = result.result
    for (let index = 0; index < chunks.length; index++) {
        if (index > 0) page = await request(base + '/result/chunks/' + index)
        const chunk = chunks[index]
        check(page && !page.external_links && page.chunk_index === index && page.row_offset === chunk.row_offset)
        const valuesArray = page.data_array ?? (chunk.row_count === 0 ? [] : undefined)
        check(page.row_count === chunk.row_count && Array.isArray(valuesArray) && valuesArray.length === chunk.row_count)
        const next = index + 1 < chunks.length ? index + 1 : null
        check(next === null ? page.next_chunk_index == null : page.next_chunk_index === next)
        // Links are checked for consistency, never used as request destinations.
        if (page.next_chunk_internal_link != null) {
            check(next !== null)
            const nextPath = base + '/result/chunks/' + next
            check(
                page.next_chunk_internal_link === nextPath ||
                    page.next_chunk_internal_link === nextPath + '?row_offset=' + chunks[next].row_offset
            )
        }
        for (const values of valuesArray) {
            check(Array.isArray(values) && values.length === names.length)
            rows.push(
                Object.fromEntries(
                    names.map((name, i) => {
                        check(values[i] === null || typeof values[i] === 'string')
                        return [name, values[i]]
                    })
                )
            )
        }
    }
    check(rows.length === count)
    return rows
}

function supportedDatabricksIdentifier(value: string) {
    return /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value)
}

async function describeDatabricks(request: Request, data: Credential, requested: string[]): Promise<Details> {
    const config = databricksConfig(data)
    const schemas = databricksSchemas(data, requested)
    const info = databricksQuote(config.catalog) + '.`information_schema`.'
    const statement =
        'SELECT t.table_catalog, t.table_schema, t.table_name, t.table_type, c.column_name, c.ordinal_position, c.data_type, c.is_nullable ' +
        'FROM ' +
        info +
        '`tables` t JOIN ' +
        info +
        '`columns` c ' +
        'ON t.table_catalog=c.table_catalog AND t.table_schema=c.table_schema AND t.table_name=c.table_name ' +
        "WHERE t.table_catalog='" +
        config.catalog +
        "' AND t.table_schema IN (" +
        schemas.map((schema) => "'" + schema + "'").join(',') +
        ') ' +
        'ORDER BY t.table_schema,t.table_name,c.ordinal_position LIMIT 50001'
    const rows = await databricksRows(
        request,
        data,
        statement,
        ['table_catalog', 'table_schema', 'table_name', 'table_type', 'column_name', 'ordinal_position', 'data_type', 'is_nullable'],
        50001
    )
    if (rows.length > 50000) throw new QueryLabResultBudgetError()
    const details: Details = new Map()
    const visible = new Set<string>()
    const discovered = new Map<string, { tableType: string; columnCount: number; supported: boolean }>()
    for (const row of rows) {
        check(row.table_catalog === config.catalog)
        const schema = row.table_schema,
            table = row.table_name
        check(typeof schema === 'string' && schemas.includes(schema))
        visible.add(schema)
        check(typeof table === 'string' && typeof row.table_type === 'string' && typeof row.column_name === 'string')
        const name = schema + '.' + table
        if (!discovered.has(name)) {
            discovered.set(name, {
                tableType: row.table_type,
                columnCount: 0,
                supported:
                    supportedDatabricksIdentifier(table) &&
                    [
                        'BASE TABLE',
                        'MANAGED',
                        'EXTERNAL',
                        'VIEW',
                        'MATERIALIZED_VIEW',
                        'STREAMING_TABLE',
                        'FOREIGN',
                        'MANAGED_SHALLOW_CLONE',
                        'EXTERNAL_SHALLOW_CLONE'
                    ].includes(row.table_type)
            })
        }
        check(discovered.size <= 2000)
        const found = discovered.get(name)!
        check(row.table_type === found.tableType)
        check(typeof row.ordinal_position === 'string' && /^(0|[1-9][0-9]*)$/.test(row.ordinal_position))
        const ordinal = Number(row.ordinal_position)
        check(Number.isSafeInteger(ordinal) && ordinal === found.columnCount)
        found.columnCount++
        check(typeof row.data_type === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(row.data_type))
        check(row.is_nullable === 'YES' || row.is_nullable === 'NO')
        found.supported = found.supported && supportedDatabricksIdentifier(row.column_name)
        if (!found.supported) {
            details.delete(name)
            continue
        }
        const kind = row.table_type === 'VIEW' ? 'view' : row.table_type === 'MATERIALIZED_VIEW' ? 'materialized_view' : 'table'
        if (!details.has(name)) details.set(name, newDetail(schema, table, kind))
        const detail = details.get(name)!
        check(ordinal === detail.columns.length)
        detail.columns.push({
            name: row.column_name,
            // Databricks metadata is zero-based; catalog details use one-based positions across sources.
            ordinal: ordinal + 1,
            type: row.data_type,
            nullable: row.is_nullable === 'YES',
            ...noComment
        })
    }
    // Information schema hides inaccessible objects. An absent schema cannot prove access, even if it might be empty.
    if (schemas.some((schema) => !visible.has(schema))) throw new QueryLabPermissionError()
    return details
}

export async function readRemoteCatalog(dialect: Dialect, data: Credential, schemas: string[], relation?: string) {
    if (dialect === 'databricks') databricksSchemas(data, schemas)
    return withProvider(dialect, data, async (request) => {
        check(Array.isArray(schemas))
        const details =
            dialect === 'soql'
                ? await describeObjects(request, data, schemas)
                : dialect === 'bigquery'
                ? await describeBigQuery(request, data, schemas, relation)
                : dialect === 'databricks'
                ? await describeDatabricks(request, data, schemas)
                : await describeSnow(request, data, schemas)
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
    if (dialect === 'databricks') databricksProjection(data, relation, fields, limit)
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
        if (dialect === 'bigquery') return bigQueryRows(request, data, parts, names, limit)
        if (dialect === 'databricks')
            return databricksRows(request, data, databricksProjection(data, relation, fields, limit), names, limit)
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

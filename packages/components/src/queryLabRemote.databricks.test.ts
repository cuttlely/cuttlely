import dns from 'dns/promises'
import fetch, { Response } from 'node-fetch'
import {
    readRemoteCatalog,
    readRemoteProjection,
    QueryLabPermissionError,
    QueryLabTimeoutError,
    QueryLabResultBudgetError,
    QUERY_LAB_PERMISSION_MESSAGE,
    QUERY_LAB_TIMEOUT_MESSAGE,
    QUERY_LAB_RESULT_BUDGET_MESSAGE
} from './queryLabRemote'

jest.mock('node-fetch', () => {
    const actual = jest.requireActual<typeof import('node-fetch')>('node-fetch')
    return { ...actual, __esModule: true, default: jest.fn() }
})
const remote = fetch as jest.MockedFunction<typeof fetch>
const secret = 'synthetic-client-secret'
const token = 'synthetic-access-token'
const data = {
    host: 'dbc-example.cloud.databricks.com',
    warehouseId: 'a1b2c3d4e5f67890',
    catalog: 'analytics',
    schemas: 'sales,reporting',
    clientId: 'synthetic-client-id',
    clientSecret: secret
}
const statementId = '01ee4b3f-4f56-1648-825a-c261d31be5f1'
const origin = 'https://' + data.host
const api = origin + '/api/2.0/sql/statements'
const queue: Array<{ body: any; status: number }> = []
const respond = (body: any, status = 200) => queue.push({ body, status })
const result = (names = ['Id'], values: Array<Array<string | null>> = [['9007199254740993']]) => ({
    statement_id: statementId,
    status: { state: 'SUCCEEDED' },
    manifest: {
        format: 'JSON_ARRAY',
        truncated: false,
        total_row_count: values.length,
        total_chunk_count: 1,
        schema: { column_count: names.length, columns: names.map((name, position) => ({ name, position, type_name: 'STRING' })) },
        chunks: [{ chunk_index: 0, row_offset: 0, row_count: values.length }]
    },
    result: { chunk_index: 0, row_offset: 0, row_count: values.length, data_array: values }
})
const metadataNames = [
    'table_catalog',
    'table_schema',
    'table_name',
    'table_type',
    'column_name',
    'ordinal_position',
    'data_type',
    'is_nullable'
]
const metadataRow = (schema = 'sales', field = 'Id', ordinal = '1') => [
    data.catalog,
    schema,
    'orders',
    'BASE TABLE',
    field,
    ordinal,
    'BIGINT',
    'NO'
]
const read = (relation = 'sales.orders', fields = ['Id'], limit = 1, credential: Record<string, unknown> = data) =>
    readRemoteProjection('databricks', credential, relation, fields, limit)
const submitted = () => remote.mock.calls.filter(([url, init]) => String(url) === api && init?.method === 'POST')
const cancelled = () => remote.mock.calls.filter(([url]) => String(url).endsWith('/cancel'))

beforeEach(() => {
    queue.length = 0
    jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    remote.mockImplementation(async (url) => {
        if (String(url).endsWith('/cancel')) return new Response('{}')
        if (String(url).endsWith('/oidc/v1/token')) return new Response(JSON.stringify({ access_token: token, token_type: 'Bearer' }))
        const next = queue.shift()
        if (!next) throw new Error('Unexpected request: ' + secret)
        return new Response(JSON.stringify(next.body), { status: next.status })
    })
})
afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    remote.mockReset()
})

it.each([
    'https://dbc-example.cloud.databricks.com',
    'dbc-example.cloud.databricks.com:443',
    'dbc-example.cloud.databricks.com/path',
    'dbc-example.cloud.databricks.com?x=1',
    'user@dbc-example.cloud.databricks.com',
    'dbc-example.cloud.databricks.com.evil.example',
    'adb-123456.azuredatabricks.net',
    'example.7.azuredatabricks.net',
    'adb-123456.x.azuredatabricks.net',
    'adb-123456.7.azuredatabricks.net.evil.example',
    'evil.example',
    'localhost',
    '127.0.0.1',
    'accounts.cloud.databricks.com',
    'cloud.databricks.com',
    '-bad.cloud.databricks.com',
    'bad..cloud.databricks.com',
    'dbc-example.cloud.databricks.com#fragment',
    'dbc-example.cloud.databricks.com.'
])('refuses a non-workspace host before I/O: %s', async (host) => {
    await expect(read('sales.orders', ['Id'], 1, { ...data, host })).rejects.toThrow()
    expect(remote).not.toHaveBeenCalled()
})

it.each([
    'dbc-example.cloud.databricks.com',
    'adb-123456.7.azuredatabricks.net',
    '123456.7.gcp.databricks.com',
    'example.gcp.databricks.com'
])('accepts the fixed AWS, Azure and GCP workspace domains: %s', async (host) => {
    respond(result())
    expect(await read('sales.orders', ['Id'], 1, { ...data, host })).toEqual([{ Id: '9007199254740993' }])
    expect(remote.mock.calls.every(([url]) => String(url).startsWith('https://' + host + '/'))).toBe(true)
})

it('requires all credential fields and valid opt-in configuration before I/O', async () => {
    for (const key of Object.keys(data)) {
        for (const value of [undefined, '', null])
            await expect(read('sales.orders', ['Id'], 1, { ...data, [key]: value })).rejects.toThrow()
    }
    for (const schemas of [
        'sales,',
        'sales,sales',
        'sales,Sales',
        'information_schema',
        Array.from({ length: 21 }, (_, i) => 's' + i).join(',')
    ])
        await expect(read('sales.orders', ['Id'], 1, { ...data, schemas })).rejects.toThrow()
    for (const warehouseId of ['abc', 'warehouse with spaces', '1234567890123456/path'])
        await expect(read('sales.orders', ['Id'], 1, { ...data, warehouseId })).rejects.toThrow()
    expect(remote).not.toHaveBeenCalled()
})

it('refuses scope escapes, injection, raw SQL, duplicate fields and excessive limits before authentication', async () => {
    for (const name of ['orders;DELETE', 'or ders', 'orders--comment', 'orders/*x*/', '`orders`', '"orders"', '__proto__']) {
        await expect(read('sales.' + name)).rejects.toThrow()
        await expect(read('sales.orders', [name])).rejects.toThrow()
        await expect(read('sales.orders', ['Id'], 1, { ...data, catalog: name })).rejects.toThrow()
        await expect(read('sales.orders', ['Id'], 1, { ...data, schemas: name })).rejects.toThrow()
    }
    for (const relation of ['private.orders', 'sales.orders.other', 'DELETE FROM sales.orders'])
        await expect(read(relation)).rejects.toThrow()
    for (const fields of [[], ['*'], ['Id', 'id'], Array.from({ length: 51 }, (_, i) => 'f' + i)])
        await expect(read('sales.orders', fields)).rejects.toThrow()
    for (const limit of [0, 101, 1.5, NaN, Infinity]) await expect(read('sales.orders', ['Id'], limit)).rejects.toThrow()
    await expect(readRemoteCatalog('databricks', data, ['private'])).rejects.toThrow()
    await expect(readRemoteCatalog('databricks', data, Array<string>(1))).rejects.toThrow()
    await expect(read('sales.orders', Array<string>(1))).rejects.toThrow()
    expect(remote).not.toHaveBeenCalled()
})

it('exchanges M2M credentials through bounded secureFetch and generates a catalog-qualified SELECT only', async () => {
    respond(result(['Id', 'amount'], [['9007199254740993', null]]))
    const output = await read('sales.orders', ['Id', 'amount'])
    expect(output).toEqual([{ Id: '9007199254740993', amount: null }])
    expect(remote.mock.calls[0]).toEqual([
        origin + '/oidc/v1/token',
        expect.objectContaining({
            method: 'POST',
            redirect: 'manual',
            size: 8 * 1024 * 1024,
            headers: expect.objectContaining({ Authorization: 'Basic ' + Buffer.from(data.clientId + ':' + secret).toString('base64') }),
            body: 'grant_type=client_credentials&scope=all-apis'
        })
    ])
    expect(JSON.parse(String(submitted()[0][1]?.body))).toEqual({
        warehouse_id: data.warehouseId,
        catalog: data.catalog,
        statement: 'SELECT `Id`, `amount` FROM `analytics`.`sales`.`orders` LIMIT 1',
        disposition: 'INLINE',
        format: 'JSON_ARRAY',
        wait_timeout: '5s',
        on_wait_timeout: 'CONTINUE',
        row_limit: 1,
        byte_limit: 4 * 1024 * 1024
    })
    expect(submitted()[0][1]).toMatchObject({ redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Bearer ' + token }) })
    expect(JSON.stringify(output)).not.toMatch(/synthetic-client-secret|synthetic-access-token/)
    expect(cancelled()).toHaveLength(0)
})

it('queries only opted-in information schema tables and columns, with requested schemas and no enumeration', async () => {
    respond(result(metadataNames, [metadataRow()]))
    const catalog = await readRemoteCatalog('databricks', data, ['sales'])
    expect(catalog.relations.map((relation) => relation.name)).toEqual(['sales.orders'])
    expect(catalog.details.get('sales.orders')?.columns).toMatchObject([{ name: 'Id', type: 'BIGINT', ordinal: 1, nullable: false }])
    const statement = JSON.parse(String(submitted()[0][1]?.body)).statement
    expect(statement).toContain('`analytics`.`information_schema`.`tables`')
    expect(statement).toContain('`analytics`.`information_schema`.`columns`')
    expect(statement).toContain("t.table_schema IN ('sales')")
    expect(statement).not.toMatch(/reporting|SHOW|schemata|warehouses/i)
    respond(result(metadataNames, [metadataRow('reporting'), metadataRow()]))
    await readRemoteCatalog('databricks', data, [])
    expect(JSON.parse(String(submitted()[1][1]?.body)).statement).toContain("t.table_schema IN ('reporting','sales')")
    expect(remote.mock.calls.every(([url]) => url === origin + '/oidc/v1/token' || url === api)).toBe(true)
    expect(JSON.stringify({ ...catalog, details: [...catalog.details] })).not.toMatch(/synthetic-client-secret|synthetic-access-token/)
})

it.each(['schema', 'catalog'])('fails closed on metadata outside the requested %s', async (boundary) => {
    const row = metadataRow()
    row[boundary === 'catalog' ? 0 : 1] = boundary === 'catalog' ? 'other' : 'reporting'
    respond(result(metadataNames, [row]))
    await expect(readRemoteCatalog('databricks', data, ['sales'])).rejects.toThrow('remote read failed')
    expect(cancelled()).toHaveLength(1)
})

it('reports missing schema visibility explicitly instead of returning an empty or partial catalog', async () => {
    respond(result(metadataNames, []))
    await expect(readRemoteCatalog('databricks', data, ['sales'])).rejects.toMatchObject({
        code: 'QL_SOURCE_PERMISSION',
        message: QUERY_LAB_PERMISSION_MESSAGE
    })
    respond(result(metadataNames, [metadataRow()]))
    await expect(readRemoteCatalog('databricks', data, [])).rejects.toBeInstanceOf(QueryLabPermissionError)
})

it('assembles multiple chunks in order using constructed paths and validates row offsets', async () => {
    const first = result(metadataNames, [metadataRow()])
    first.manifest.total_row_count = 2
    first.manifest.total_chunk_count = 2
    first.manifest.chunks.push({ chunk_index: 1, row_offset: 1, row_count: 1 })
    Object.assign(first.result, {
        next_chunk_index: 1,
        next_chunk_internal_link: '/api/2.0/sql/statements/' + statementId + '/result/chunks/1'
    })
    respond(first)
    respond({ chunk_index: 1, row_offset: 1, row_count: 1, data_array: [metadataRow('sales', 'amount', '2')] })
    const catalog = await readRemoteCatalog('databricks', data, ['sales'])
    expect(catalog.details.get('sales.orders')?.columns.map((column) => column.name)).toEqual(['Id', 'amount'])
    expect(remote.mock.calls[2][0]).toBe(api + '/' + statementId + '/result/chunks/1')
})

it.each(['missing', 'offset', 'next', 'link', 'external', 'count', 'overflow', 'truncated', 'rows', 'fields', 'id', 'values'])(
    'fails closed for inconsistent or excessive results: %s',
    async (kind) => {
        const body: any = result()
        if (kind === 'missing') {
            body.manifest.total_chunk_count = 2
            body.manifest.chunks.push({ chunk_index: 1, row_offset: 1, row_count: 0 })
            body.result.next_chunk_index = 1
        }
        if (kind === 'offset') body.result.row_offset = 1
        if (kind === 'next') body.result.next_chunk_index = 1
        if (kind === 'link') body.result.next_chunk_internal_link = 'https://evil.example/' + secret
        if (kind === 'external') body.result.external_links = [{ external_link: 'https://evil.example' }]
        if (kind === 'count') body.manifest.chunks[0].row_count = 2
        if (kind === 'overflow') body.manifest.total_chunk_count = 65
        if (kind === 'truncated') body.manifest.truncated = true
        if (kind === 'rows') body.manifest.total_row_count = 101
        if (kind === 'fields') body.manifest.schema.columns[0].name = 'Other'
        if (kind === 'id') body.statement_id = '../escape'
        if (kind === 'values') body.result.data_array = [[{ secret }]]
        respond(body)
        await expect(read()).rejects.toThrow()
        expect(remote.mock.calls.every(([url]) => String(url).startsWith(origin + '/'))).toBe(true)
    }
)

it('enforces the cumulative 8 MB response budget and preserves fixed budget guidance', async () => {
    respond({ ...result(), padding: 'x'.repeat(8 * 1024 * 1024) })
    await expect(read()).rejects.toBeInstanceOf(QueryLabResultBudgetError)
    respond({ ...result(), manifest: { ...result().manifest, truncated: true } })
    await expect(read()).rejects.toMatchObject({ code: 'QL_SOURCE_RESULT_BUDGET', message: QUERY_LAB_RESULT_BUDGET_MESSAGE })
})

it.each([400, 401, 403])('keeps token rejection %s explicit without disclosing response text', async (status) => {
    remote.mockResolvedValueOnce(new Response(secret + token, { status }))
    await expect(read()).rejects.toMatchObject({ code: 'QL_SOURCE_PERMISSION', message: QUERY_LAB_PERMISSION_MESSAGE })
    expect(submitted()).toHaveLength(0)
})

it.each([401, 403])('maps HTTP %s to the fixed permission error before parsing provider text', async (status) => {
    respond({ message: secret + token }, status)
    await expect(read()).rejects.toBeInstanceOf(QueryLabPermissionError)
})

it.each(['PERMISSION_DENIED', 'UNAUTHORIZED', 'UNAUTHENTICATED', 'INSUFFICIENT_PERMISSIONS', 'INSUFFICIENT_PRIVILEGES'])(
    'maps statement permission code %s and cancels without exposing provider messages',
    async (error_code) => {
        respond({ statement_id: statementId, status: { state: 'FAILED', error: { error_code, message: secret + token } } })
        await expect(read()).rejects.toMatchObject({ message: QUERY_LAB_PERMISSION_MESSAGE })
        expect(cancelled()).toHaveLength(1)
    }
)

it('polls a pending statement inside the same read deadline', async () => {
    jest.useFakeTimers()
    respond({ statement_id: statementId, status: { state: 'PENDING' } })
    respond(result())
    const reading = read()
    await jest.advanceTimersByTimeAsync(250)
    await expect(reading).resolves.toEqual([{ Id: '9007199254740993' }])
    expect(remote.mock.calls[2][0]).toBe(api + '/' + statementId)
})

it('cancels a stalled statement on a short separate deadline and returns the fixed timeout', async () => {
    jest.useFakeTimers()
    const original = remote.getMockImplementation()!
    remote.mockImplementation(async (url, init) => {
        if (String(url) === api || String(url) === api + '/' + statementId)
            return new Response(JSON.stringify({ statement_id: statementId, status: { state: 'RUNNING' } }))
        return original(url, init)
    })
    const reading = expect(read()).rejects.toMatchObject({ code: 'QL_SOURCE_TIMEOUT', message: QUERY_LAB_TIMEOUT_MESSAGE })
    await jest.advanceTimersByTimeAsync(15001)
    await reading
    expect(cancelled()).toHaveLength(1)
    expect(cancelled()[0][1]).toMatchObject({ method: 'POST', redirect: 'manual', size: 1024 })
    expect((cancelled()[0][1]?.signal as AbortSignal).aborted).toBe(false)
})

it('keeps cancellation failure and other provider diagnostics private', async () => {
    respond({ statement_id: statementId, status: { state: 'FAILED', error: { error_code: 'UNKNOWN', message: secret + token } } })
    remote.mockImplementationOnce(async () => new Response(JSON.stringify({ access_token: token, token_type: 'Bearer' })))
    const original = remote.getMockImplementation()!
    remote.mockImplementation(async (url, init) => {
        if (String(url).endsWith('/cancel')) throw new Error(secret + token)
        return original(url, init)
    })
    await expect(read()).rejects.toThrow('Query Lab remote read failed. Check the credential, scope and result size.')
    expect(cancelled()).toHaveLength(1)
    expect(new QueryLabTimeoutError().message).not.toMatch(/synthetic-client-secret|synthetic-access-token/)
})

it('bounds cancellation even when its transport never answers', async () => {
    jest.useFakeTimers()
    respond({ statement_id: statementId, status: { state: 'FAILED', error: { error_code: 'PERMISSION_DENIED', message: secret } } })
    const original = remote.getMockImplementation()!
    remote.mockImplementation((url, init) => (String(url).endsWith('/cancel') ? new Promise(() => {}) : original(url, init)))
    const reading = expect(read()).rejects.toBeInstanceOf(QueryLabPermissionError)
    await jest.advanceTimersByTimeAsync(1001)
    await reading
    expect(cancelled()).toHaveLength(1)
    expect(cancelled()[0][1]?.signal?.aborted).toBe(true)
})

it('counts response bytes across result chunks and cancels after a chunk read fails', async () => {
    const first: any = result(['Id'], [['1']])
    first.manifest.total_row_count = 2
    first.manifest.total_chunk_count = 2
    first.manifest.chunks.push({ chunk_index: 1, row_offset: 1, row_count: 1 })
    first.result.next_chunk_index = 1
    first.padding = 'x'.repeat(5 * 1024 * 1024)
    respond(first)
    respond({ chunk_index: 1, row_offset: 1, row_count: 1, data_array: [['2']], padding: 'x'.repeat(4 * 1024 * 1024) })
    await expect(read('sales.orders', ['Id'], 2)).rejects.toBeInstanceOf(QueryLabResultBudgetError)
    expect(cancelled()).toHaveLength(1)
})

it('maps a permission failure while polling and a token error envelope to fixed errors', async () => {
    jest.useFakeTimers()
    respond({ statement_id: statementId, status: { state: 'RUNNING' } })
    respond({ message: secret }, 403)
    const reading = expect(read()).rejects.toMatchObject({ message: QUERY_LAB_PERMISSION_MESSAGE })
    await jest.advanceTimersByTimeAsync(251)
    await reading
    expect(cancelled()).toHaveLength(1)
    remote.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_client', error_description: secret })))
    await expect(read()).rejects.toBeInstanceOf(QueryLabPermissionError)
})

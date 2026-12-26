import dns from 'dns/promises'
import { generateKeyPairSync } from 'crypto'
import fetch, { Response } from 'node-fetch'
import { readRemoteCatalog, readRemoteProjection, BIGQUERY_SCAN_BUDGET_MESSAGE } from './queryLabRemote'

jest.mock('node-fetch', () => {
    const actual = jest.requireActual<typeof import('node-fetch')>('node-fetch')
    return { ...actual, __esModule: true, default: jest.fn() }
})
const remote = fetch as jest.MockedFunction<typeof fetch>
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const data = {
    project: 'test-project',
    datasets: 'sales,reporting',
    location: 'US',
    serviceAccount: JSON.stringify({
        type: 'service_account',
        client_email: 'reader@test-project.iam.gserviceaccount.com',
        private_key: privateKey
    })
}
const tokenUrl = 'https://www.googleapis.com/oauth2/v4/token'
const api = 'https://bigquery.googleapis.com/bigquery/v2/projects/test-project'
const results: Array<{ body: object; status: number }> = []
const respond = (body: object, status = 200) => results.push({ body, status })
const field = (name = 'Id', type = 'INTEGER', mode = 'NULLABLE') => ({ name, type, mode })
const rows = (values: unknown[] = ['9007199254740993'], fields: object[] = [field()]) => ({
    jobComplete: true,
    totalRows: '1',
    schema: { fields },
    rows: [{ f: values.map((v) => ({ v })) }]
})
const tableReference = { projectId: data.project, datasetId: 'sales', tableId: 'orders' }
const apiCalls = () => remote.mock.calls.filter(([url]) => String(url).startsWith(api))
const read = (relation = 'sales.orders', fields = ['Id'], limit = 1, credential = data) =>
    readRemoteProjection('bigquery', credential, relation, fields, limit)

beforeEach(() => {
    results.length = 0
    jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
    remote.mockImplementation(async (url) => {
        if (String(url) === tokenUrl) return new Response(JSON.stringify({ access_token: 'synthetic-access-token', expires_in: 3600 }))
        const next = results.shift()
        if (!next) throw new Error('Unexpected request')
        return new Response(JSON.stringify(next.body), { status: next.status })
    })
})
afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    remote.mockReset()
})

it('requires explicit project, datasets and location before any network request', async () => {
    for (const key of ['project', 'datasets', 'location']) {
        for (const value of [undefined, '', 'https://invalid.example']) {
            await expect(read('sales.orders', ['Id'], 1, { ...data, [key]: value } as any)).rejects.toThrow('remote read failed')
        }
    }
    for (const datasets of ['sales,', 'sales,sales', Array.from({ length: 21 }, (_, i) => 'd' + i).join(',')]) {
        await expect(read('sales.orders', ['Id'], 1, { ...data, datasets })).rejects.toThrow('remote read failed')
    }
    expect(remote).not.toHaveBeenCalled()
})

it('uses the fixed Google auth and API hosts, configured location and bounded scan budget', async () => {
    respond(rows())
    expect(await read()).toEqual([{ Id: '9007199254740993' }])
    expect(remote.mock.calls.map(([url]) => url)).toEqual([tokenUrl, api + '/queries'])
    expect(JSON.parse(String(apiCalls()[0][1]?.body))).toEqual({
        query: 'SELECT `Id` FROM `test-project.sales.orders` LIMIT 1',
        useLegacySql: false,
        location: 'US',
        maximumBytesBilled: '100000000',
        maxResults: 1,
        timeoutMs: 10000,
        jobTimeoutMs: '10000'
    })
    expect(remote.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'manual', size: 8 * 1024 * 1024 })
    expect(apiCalls()[0][1]).toMatchObject({
        redirect: 'manual',
        headers: expect.objectContaining({ Authorization: 'Bearer synthetic-access-token' })
    })
    const claims = JSON.parse(
        Buffer.from(new URLSearchParams(String(remote.mock.calls[0][1]?.body)).get('assertion')!.split('.')[1], 'base64url').toString()
    )
    expect(claims.scope).toBe('https://www.googleapis.com/auth/bigquery.readonly')
    expect(claims.sub).toBeUndefined()
    respond(rows())
    await read('sales.orders', ['Id'], 1, { ...data, maximumBytesBilled: 10000000000 } as any)
    expect(JSON.parse(String(apiCalls()[1][1]?.body)).maximumBytesBilled).toBe('10000000000')
})

it('discovers only opted-in datasets and validates metadata identity and location', async () => {
    respond({ tables: [{ tableReference }] })
    respond({
        tableReference,
        location: 'US',
        type: 'TABLE',
        schema: { fields: [field(), { ...field('items', 'RECORD', 'REPEATED'), fields: [field('value', 'STRING')] }] },
        description: data.serviceAccount
    })
    const catalog = await readRemoteCatalog('bigquery', data, ['sales'])
    expect(catalog.relations.map((relation) => relation.name)).toEqual(['sales.orders'])
    expect(catalog.details.get('sales.orders')?.columns).toMatchObject([
        { name: 'Id', type: 'INTEGER' },
        { name: 'items', type: 'REPEATED RECORD' }
    ])
    expect(apiCalls().map(([url]) => url)).toEqual([api + '/datasets/sales/tables?maxResults=2001', api + '/datasets/sales/tables/orders'])
    expect(JSON.stringify({ ...catalog, details: [...catalog.details] })).not.toMatch(
        /private_key|synthetic-access-token|BEGIN PRIVATE KEY/
    )
    await expect(readRemoteCatalog('bigquery', data, ['private'])).rejects.toThrow('remote read failed')
    expect(apiCalls()).toHaveLength(2)
    respond({ tables: [] })
    respond({ tables: [] })
    await readRemoteCatalog('bigquery', data, [])
    expect(
        apiCalls()
            .slice(2)
            .map(([url]) => url)
    ).toEqual([api + '/datasets/reporting/tables?maxResults=2001', api + '/datasets/sales/tables?maxResults=2001'])
    expect(remote.mock.calls.every(([url]) => String(url) === tokenUrl || /\/datasets\/[^/]+\/tables/.test(String(url)))).toBe(true)
})

it('describes only the selected relation without listing its dataset', async () => {
    respond({ tableReference, location: 'US', type: 'TABLE', schema: { fields: [field()] } })
    const catalog = await readRemoteCatalog('bigquery', data, ['sales'], 'sales.orders')
    expect(catalog.relations.map((relation) => relation.name)).toEqual(['sales.orders'])
    expect(catalog.details.get('sales.orders')?.columns).toMatchObject([{ name: 'Id', type: 'INTEGER' }])
    expect(apiCalls().map(([url]) => url)).toEqual([api + '/datasets/sales/tables/orders'])
})

it('discovers many tables with bounded concurrency and preserves list order despite out-of-order responses', async () => {
    const names = Array.from({ length: 240 }, (_, i) => 'orders_' + (240 - i))
    let active = 0
    let peak = 0
    const completed: string[] = []
    const original = remote.getMockImplementation()!
    respond({ tables: names.map((tableId) => ({ tableReference: { ...tableReference, tableId } })) })
    remote.mockImplementation(async (url, init) => {
        const index = names.findIndex((name) => String(url) === api + '/datasets/sales/tables/' + name)
        if (index === -1) return original(url, init)
        active++
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, index === 0 ? 30 : 1))
        active--
        completed.push(names[index])
        return new Response(
            JSON.stringify({
                tableReference: { ...tableReference, tableId: names[index] },
                location: 'US',
                type: 'TABLE',
                schema: { fields: [field()] }
            })
        )
    })
    const catalog = await readRemoteCatalog('bigquery', data, ['sales'])
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(12)
    expect(completed[0]).not.toBe(names[0])
    expect(active).toBe(0)
    expect(catalog.relations.map((relation) => relation.name)).toEqual(names.map((name) => 'sales.' + name))
    expect([...catalog.details.keys()]).toEqual(names.map((name) => 'sales.' + name))
    expect(apiCalls()).toHaveLength(names.length + 1)
})

it('omits unsupported tables while retaining ordinary tables in the dataset', async () => {
    const metadata = [
        { name: 'orders-archive', type: 'TABLE', fields: [field()] },
        { name: '2026_orders', type: 'TABLE', fields: [field()] },
        { name: 'ranges', type: 'TABLE', fields: [field('period', 'RANGE')] },
        { name: 'intervals', type: 'TABLE', fields: [field('duration', 'INTERVAL')] },
        { name: 'flexible', type: 'TABLE', fields: [field('order id')] },
        { name: 'nested', type: 'TABLE', fields: [{ ...field('record', 'RECORD'), fields: [field('order id')] }] },
        { name: 'other', type: 'OTHER', fields: [field()] },
        { name: 'orders', type: 'TABLE', fields: [field()] }
    ]
    respond({ tables: metadata.map(({ name }) => ({ tableReference: { ...tableReference, tableId: name } })) })
    for (const { name, type, fields } of metadata) {
        respond({ tableReference: { ...tableReference, tableId: name }, location: 'US', type, schema: { fields } })
    }
    const catalog = await readRemoteCatalog('bigquery', data, ['sales'])
    expect(catalog.relations.map((relation) => relation.name)).toEqual(['sales.orders'])
    expect([...catalog.details.keys()]).toEqual(['sales.orders'])
})

it.each([
    { relation: 'sales.orders-archive', type: 'TABLE', fields: [field()] },
    { relation: 'sales.2026_orders', type: 'TABLE', fields: [field()] },
    { relation: 'sales.orders', type: 'TABLE', fields: [field('period', 'RANGE')] },
    { relation: 'sales.orders', type: 'TABLE', fields: [field('order id')] },
    { relation: 'sales.orders', type: 'OTHER', fields: [field()] }
])('omits an unsupported selected relation: %j', async ({ relation, type, fields }) => {
    respond({ tableReference: { ...tableReference, tableId: relation.split('.')[1] }, location: 'US', type, schema: { fields } })
    const catalog = await readRemoteCatalog('bigquery', data, ['sales'], relation)
    expect(catalog.relations).toEqual([])
    expect(catalog.details.size).toBe(0)
    expect(apiCalls().map(([url]) => url)).toEqual([api + '/datasets/sales/tables/' + relation.split('.')[1]])
})

it('rejects selected relations outside the opted-in dataset or requested schema before metadata calls', async () => {
    for (const relation of [
        'private.orders',
        'reporting.orders',
        'sales.orders/other',
        'sales.orders?nextPageToken=other',
        'sales.orders.other'
    ]) {
        await expect(readRemoteCatalog('bigquery', data, ['sales'], relation)).rejects.toThrow('remote read failed')
    }
    expect(apiCalls()).toHaveLength(0)
})

it.each([
    { tableReference: { ...tableReference, projectId: 'other-project' } },
    { tableReference: { ...tableReference, datasetId: 'private' } },
    { tableReference: { ...tableReference, tableId: 'other' } },
    { location: 'EU' },
    { schema: { fields: [field('Id', 'RANGE'), { name: 'broken' }] } },
    { schema: { fields: [field('order id'), { ...field('nested', 'RECORD'), fields: [] }] } },
    { schema: { fields: [field(), field()] } },
    { schema: {} },
    { type: null }
])('still fails closed on invalid metadata: %j', async (override) => {
    respond({ tables: [{ tableReference }] })
    respond({ tableReference, location: 'US', type: 'TABLE', schema: { fields: [field()] }, ...override })
    await expect(readRemoteCatalog('bigquery', data, ['sales'])).rejects.toThrow('remote read failed')
})

it('refuses out-of-scope datasets, raw SQL, writes, multiple statements and unbounded projections', async () => {
    for (const relation of [
        'private.orders',
        'sales.orders; DELETE FROM sales.orders',
        'DELETE FROM sales.orders',
        'sales.orders.other',
        'test-project.sales.orders'
    ]) {
        await expect(read(relation)).rejects.toThrow('remote read failed')
    }
    for (const fields of [
        [],
        ['*'],
        ['Id; DROP TABLE orders'],
        ['Id', 'id'],
        ['__proto__'],
        Array.from({ length: 51 }, (_, i) => 'f' + i)
    ]) {
        await expect(read('sales.orders', fields)).rejects.toThrow('remote read failed')
    }
    for (const limit of [0, 101, NaN, 1.5]) await expect(read('sales.orders', ['Id'], limit)).rejects.toThrow('remote read failed')
    for (const maximumBytesBilled of [0, 10000000001, NaN, -1, 1.1, '']) {
        await expect(read('sales.orders', ['Id'], 1, { ...data, maximumBytesBilled } as any)).rejects.toThrow('remote read failed')
    }
    expect(apiCalls()).toHaveLength(0)
})

it('returns only bounded integer, nested RECORD and REPEATED values', async () => {
    const fields = [field(), { ...field('record', 'RECORD'), fields: [field('name', 'STRING'), field('counts', 'INTEGER', 'REPEATED')] }]
    respond(rows(['9223372036854775807', { f: [{ v: 'test' }, { v: [{ v: '9007199254740993' }, { v: null }] }] }], fields))
    expect(await read('sales.orders', ['Id', 'record'])).toEqual([
        { Id: '9223372036854775807', record: { name: 'test', counts: ['9007199254740993', null] } }
    ])
    respond(rows([Array.from({ length: 1001 }, () => ({ v: '1' }))], [field('Id', 'INTEGER', 'REPEATED')]))
    await expect(read()).rejects.toThrow('remote read failed')
    respond(rows([9007199254740992]))
    await expect(read()).rejects.toThrow('remote read failed')
})

it('refuses incomplete results, extra rows, mismatched fields, excessive depth and response bytes', async () => {
    for (const result of [
        { ...rows(), jobComplete: false, jobReference: { jobId: 'untrusted' } },
        { ...rows(), pageToken: 'untrusted' },
        { ...rows(), totalRows: '2', rows: [{ f: [{ v: '1' }] }, { f: [{ v: '2' }] }] },
        rows(['1'], [field('Other')]),
        { ...rows(), padding: 'x'.repeat(8 * 1024 * 1024) }
    ]) {
        respond(result)
        await expect(read()).rejects.toThrow('remote read failed')
    }
    let nested: any = field('Id')
    for (let i = 0; i < 12; i++) nested = { ...field('Id', 'RECORD'), fields: [nested] }
    respond(rows([null], [nested]))
    await expect(read()).rejects.toThrow('remote read failed')
})

it('reports scan-budget refusal with safe actionable guidance and suppresses provider errors', async () => {
    for (const status of [400, 403, 200]) {
        const errors = [
            { reason: 'bytesBilledLimitExceeded', message: 'Query exceeded limit for bytes billed: private_key synthetic-access-token' }
        ]
        respond(status === 200 ? { errors } : { error: { errors } }, status)
        await expect(read()).rejects.toThrow(BIGQUERY_SCAN_BUDGET_MESSAGE)
    }
    for (const reason of ['billingTierLimitExceeded', 'invalid', 'invalidQuery', 'quotaExceeded']) {
        respond({ error: { errors: [{ reason, message: 'Query exceeded limit for bytes billed: synthetic-access-token' }] } }, 400)
        await expect(read()).rejects.toThrow(BIGQUERY_SCAN_BUDGET_MESSAGE)
    }
    respond({ error: { errors: [{ reason: 'accessDenied', message: data.serviceAccount }] } }, 403)
    await expect(read()).rejects.toThrow(/^Query Lab remote read failed\. Check the credential, scope and result size\.$/)
})

it('ignores credential endpoint and delegation fields and refuses unsafe auth/network responses', async () => {
    const serviceAccount = JSON.stringify({
        ...JSON.parse(data.serviceAccount),
        token_uri: 'http://private.example',
        universe_domain: 'private.example',
        subject: 'another-user'
    })
    respond(rows())
    await read('sales.orders', ['Id'], 1, { ...data, serviceAccount })
    expect(remote.mock.calls.map(([url]) => url)).toEqual([tokenUrl, api + '/queries'])
    jest.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '10.0.0.1', family: 4 }] as never)
    await expect(read()).rejects.toThrow('remote read failed')
    remote.mockResolvedValueOnce(new Response('', { status: 302, headers: { location: 'https://invalid.example' } }))
    await expect(read()).rejects.toThrow('remote read failed')
    expect(apiCalls()).toHaveLength(1)
})

it('accepts the 50-field and 100-row boundaries and refuses catalog scope drift or incomplete discovery', async () => {
    const fields = Array.from({ length: 50 }, (_, i) => field('F' + i))
    const result = rows(
        Array.from({ length: 50 }, () => '1'),
        fields
    )
    result.rows = Array.from({ length: 100 }, () => result.rows[0])
    result.totalRows = '100'
    respond(result)
    expect(
        await read(
            'sales.orders',
            fields.map((f) => f.name),
            100
        )
    ).toHaveLength(100)
    for (const metadata of [
        { tableReference, location: 'EU', type: 'TABLE', schema: { fields: [field()] } },
        { tableReference: { ...tableReference, projectId: 'other-project' }, location: 'US', type: 'TABLE', schema: { fields: [field()] } }
    ]) {
        respond({ tables: [{ tableReference }] })
        respond(metadata)
        await expect(readRemoteCatalog('bigquery', data, ['sales'])).rejects.toThrow('remote read failed')
    }
    respond({ tables: [], nextPageToken: 'untrusted-page' })
    await expect(readRemoteCatalog('bigquery', data, ['sales'])).rejects.toThrow('remote read failed')
    expect(remote.mock.calls.every(([url]) => String(url) === tokenUrl || String(url).startsWith(api + '/'))).toBe(true)
})

it('bounds the complete authentication and query deadline and never returns malformed service-account material', async () => {
    for (const serviceAccount of [
        '',
        '{',
        JSON.stringify({ type: 'external_account', private_key: privateKey }),
        JSON.stringify({ type: 'service_account', client_email: 'invalid', private_key: privateKey })
    ]) {
        await expect(read('sales.orders', ['Id'], 1, { ...data, serviceAccount })).rejects.toThrow(
            /^Query Lab remote read failed\. Check the credential, scope and result size\.$/
        )
    }
    expect(remote).not.toHaveBeenCalled()
    jest.useFakeTimers()
    remote.mockReturnValueOnce(new Promise<Response>(() => {}))
    const call = expect(read()).rejects.toThrow('remote read failed')
    await jest.advanceTimersByTimeAsync(15000)
    await call
    expect(remote.mock.calls[0][1]?.signal?.aborted).toBe(true)
})

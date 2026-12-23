import dns from 'dns/promises'
import fetch, { Response } from 'node-fetch'
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { readRemoteCatalog, readRemoteProjection } from './queryLabRemote'

jest.mock('node-fetch', () => {
    const actual = jest.requireActual<typeof import('node-fetch')>('node-fetch')
    return { ...actual, __esModule: true, default: jest.fn() }
})

const remote = fetch as jest.MockedFunction<typeof fetch>
const sf = { myDomain: 'example', objects: 'Opportunity,Account', accessToken: 'synthetic!token' }
const snow = { account: 'org-account', database: 'TEST', warehouse: 'WH', role: 'READER', accessToken: 'fixture' }
const failure = 'Query Lab remote read failed'
function respond(value: object) {
    remote.mockResolvedValueOnce(new Response(JSON.stringify(value)))
}
function rows(names: string[], data: (string | null)[][]) {
    return { resultSetMetaData: { numRows: data.length, rowType: names.map((name) => ({ name })), partitionInfo: [{}] }, data }
}
function posted(i: number) {
    return JSON.parse(String(remote.mock.calls[i][1]?.body))
}
beforeEach(() => {
    jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
})
afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    remote.mockReset()
})

describe('Salesforce Query Lab', () => {
    function describeFixture() {
        const pk = { name: 'Id', type: 'id', nillable: false }
        const ref = { type: 'reference', nillable: true }
        respond({ name: 'Account', queryable: true, fields: [pk, { name: 'Code__c', type: 'string', unique: true, nillable: true }] })
        respond({
            name: 'Opportunity',
            queryable: true,
            fields: [
                pk,
                { ...ref, name: 'AccountId', referenceTo: ['Account'] },
                { ...ref, name: 'WhoId', referenceTo: ['Contact', 'Lead'] },
                { ...ref, name: 'OwnerId', referenceTo: ['User'] }
            ]
        })
    }
    it('maps approved objects and only their unambiguous relationships', async () => {
        describeFixture()
        const first = await readRemoteCatalog('soql', sf, ['sfdc'])
        expect(first.relations.map((r) => r.name)).toEqual(['sfdc.Account', 'sfdc.Opportunity'])
        expect(first.details.get('sfdc.Account')).toMatchObject({
            relation: { columnCount: 2, schema: 'sfdc', relation: 'Account', kind: 'table', snapshotOid: 'sfdc.Account' },
            primaryKey: ['Id'],
            uniqueKeys: [{ name: 'Code__c', columns: ['Code__c'] }],
            columns: [
                { name: 'Id', ordinal: 1, type: 'id', nullable: false },
                { name: 'Code__c', ordinal: 2, type: 'string', nullable: true }
            ]
        })
        expect(first.details.get('sfdc.Opportunity')?.foreignKeys).toEqual([
            { columns: ['AccountId'], target: 'sfdc.Account', targetColumns: ['Id'] }
        ])
        expect(remote.mock.calls[0][0]).toBe('https://example.my.salesforce.com/services/data/v62.0/sobjects/Account/describe/')
        describeFixture()
        const second = await readRemoteCatalog('soql', { ...sf, objects: 'Account,Opportunity', accessToken: 'different' }, [])
        expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/)
        expect(second.fingerprint).toEqual(first.fingerprint)
    })
    it('queries exactly approved fields and drops provider attributes', async () => {
        respond({
            records: [{ Id: '1', Amount: 0, Active: false, Missing: null, attributes: { url: 'ignore' }, extra: 'ignore' }],
            totalSize: 1,
            done: true
        })
        await expect(readRemoteProjection('soql', sf, 'sfdc.Opportunity', ['Id', 'Amount', 'Active', 'Missing'], 1)).resolves.toEqual([
            { Id: '1', Amount: 0, Active: false, Missing: null }
        ])
        expect(remote).toHaveBeenCalledWith(
            'https://example.my.salesforce.com/services/data/v62.0/query?q=' +
                encodeURIComponent('SELECT Id, Amount, Active, Missing FROM Opportunity LIMIT 1'),
            expect.objectContaining({
                method: 'GET',
                redirect: 'manual',
                headers: expect.objectContaining({ Authorization: 'Bearer synthetic!token' })
            })
        )
    })
    it('refuses unknown objects, invalid scopes, query fragments or malformed lists before I/O', async () => {
        for (const relation of ['sfdc.User', 'other.Account', 'Account', 'sfdc.Account LIMIT 2', 'sfdc.Account.Owner']) {
            await expect(readRemoteProjection('soql', sf, relation, ['Id'], 1)).rejects.toThrow(failure)
        }
        await expect(readRemoteProjection('soql', sf, 'sfdc.Account', ['Name FROM User'], 1)).rejects.toThrow(failure)
        await expect(readRemoteCatalog('soql', sf, ['public'])).rejects.toThrow(failure)
        await expect(readRemoteCatalog('soql', { ...sf, objects: 'Account,../contacts' }, [])).rejects.toThrow(failure)
        expect(remote).not.toHaveBeenCalled()
    })
    it('rejects incomplete pages, unexpected nested records, and missing fields', async () => {
        for (const result of [
            { done: false, totalSize: 2, records: [{ Id: '1' }], nextRecordsUrl: 'https://invalid.example' },
            { done: true, totalSize: 1, records: [{ Id: { value: 1 } }] },
            { done: true, totalSize: 1, records: [{}] }
        ]) {
            respond(result)
            await expect(readRemoteProjection('soql', sf, 'sfdc.Account', ['Id'], 1)).rejects.toThrow(failure)
        }
        expect(remote).toHaveBeenCalledTimes(3)
    })
})
describe('Snowflake Query Lab', () => {
    it('binds schema filters and preserves composite key order and in-scope relationships', async () => {
        respond(
            rows(
                ['TABLE_SCHEMA', 'TABLE_NAME', 'TABLE_TYPE', 'COLUMN_NAME', 'ORDINAL_POSITION', 'DATA_TYPE', 'IS_NULLABLE'],
                [
                    ['CRM', 'ACCOUNT', 'BASE TABLE', 'TENANT', '1', 'TEXT', 'NO'],
                    ['CRM', 'ACCOUNT', 'BASE TABLE', 'ID', '2', 'NUMBER', 'NO'],
                    ['CRM', 'DEAL', 'BASE TABLE', 'TENANT', '1', 'TEXT', 'NO'],
                    ['CRM', 'DEAL', 'BASE TABLE', 'ACCOUNT_ID', '2', 'NUMBER', 'YES'],
                    ['CRM', 'TOTALS', 'VIEW', 'TOTAL', '1', 'NUMBER', 'YES']
                ]
            )
        )
        const keys = ['database_name', 'schema_name', 'table_name', 'column_name', 'key_sequence', 'constraint_name']
        respond(
            rows(keys, [
                ['TEST', 'CRM', 'ACCOUNT', 'ID', '2', 'PK'],
                ['TEST', 'CRM', 'ACCOUNT', 'TENANT', '1', 'PK']
            ])
        )
        respond(rows(keys, [['TEST', 'CRM', 'ACCOUNT', 'ID', '1', 'UK']]))
        respond(
            rows(
                [
                    'fk_database_name',
                    'fk_schema_name',
                    'fk_table_name',
                    'fk_column_name',
                    'key_sequence',
                    'fk_name',
                    'pk_database_name',
                    'pk_schema_name',
                    'pk_table_name',
                    'pk_column_name'
                ],
                [
                    ['TEST', 'CRM', 'DEAL', 'ACCOUNT_ID', '2', 'FK', 'TEST', 'CRM', 'ACCOUNT', 'ID'],
                    ['TEST', 'CRM', 'DEAL', 'TENANT', '1', 'FK', 'TEST', 'CRM', 'ACCOUNT', 'TENANT'],
                    ['TEST', 'CRM', 'DEAL', 'ACCOUNT_ID', '1', 'OTHER', 'OTHER_DB', 'CRM', 'ACCOUNT', 'ID']
                ]
            )
        )
        const catalog = await readRemoteCatalog('snowflake', snow, ['CRM'])
        expect(catalog.relations.map((r) => r.kind)).toEqual(['table', 'table', 'view'])
        expect(catalog.details.get('CRM.ACCOUNT')).toMatchObject({
            primaryKey: ['TENANT', 'ID'],
            uniqueKeys: [{ name: 'UK', columns: ['ID'] }]
        })
        expect(catalog.details.get('CRM.DEAL')?.foreignKeys).toEqual([
            { columns: ['TENANT', 'ACCOUNT_ID'], target: 'CRM.ACCOUNT', targetColumns: ['TENANT', 'ID'] }
        ])
        expect(posted(0)).toMatchObject({
            statement: expect.stringContaining('c.TABLE_SCHEMA IN (?)'),
            bindings: { '1': { type: 'TEXT', value: 'CRM' } }
        })
        expect([1, 2, 3].map((i) => posted(i).statement)).toEqual([
            'SHOW PRIMARY KEYS IN DATABASE "TEST"',
            'SHOW UNIQUE KEYS IN DATABASE "TEST"',
            'SHOW IMPORTED KEYS IN DATABASE "TEST"'
        ])
    })
    it('quotes all names, uses OAuth and preserves exact numeric strings', async () => {
        respond(rows(['Value', 'NOTE'], [['9007199254740993', null]]))
        await expect(readRemoteProjection('snowflake', snow, 'CRM.Orders', ['Value', 'NOTE'], 10)).resolves.toEqual([
            { Value: '9007199254740993', NOTE: null }
        ])
        expect(posted(0)).toEqual({
            database: 'TEST',
            warehouse: 'WH',
            role: 'READER',
            timeout: 10,
            statement: 'SELECT "Value", "NOTE" FROM "CRM"."Orders" LIMIT 10'
        })
        expect(remote).toHaveBeenCalledWith(
            'https://org-account.snowflakecomputing.com/api/v2/statements',
            expect.objectContaining({
                method: 'POST',
                redirect: 'manual',
                headers: expect.objectContaining({ 'X-Snowflake-Authorization-Token-Type': 'OAUTH' })
            })
        )
    })
    it('rejects raw fragments, unsafe identifiers, unbounded projections and malformed credentials', async () => {
        for (const fields of [
            [],
            ['*'],
            ['ID', 'ID'],
            ['__proto__'],
            ['ID" FROM "OTHER'],
            ['COUNT(ID)'],
            Array.from({ length: 51 }, (_, i) => 'F' + i)
        ]) {
            await expect(readRemoteProjection('snowflake', snow, 'CRM.DEAL', fields, 1)).rejects.toThrow(failure)
        }
        for (const limit of [0, 1.1, NaN, 101])
            await expect(readRemoteProjection('snowflake', snow, 'CRM.DEAL', ['ID'], limit)).rejects.toThrow(failure)
        await expect(readRemoteCatalog('snowflake', snow, ["CRM') OR 1=1"])).rejects.toThrow(failure)
        await expect(readRemoteCatalog('snowflake', { ...snow, database: 'TEST"; DROP' }, [])).rejects.toThrow(failure)
        expect(remote).not.toHaveBeenCalled()
    })
    it('fails closed when returned Snowflake metadata exceeds the requested scope', async () => {
        respond(
            rows(
                ['TABLE_SCHEMA', 'TABLE_NAME', 'TABLE_TYPE', 'COLUMN_NAME', 'ORDINAL_POSITION', 'DATA_TYPE', 'IS_NULLABLE'],
                [['OTHER', 'ACCOUNT', 'BASE TABLE', 'TENANT', '1', 'TEXT', 'NO']]
            )
        )
        await expect(readRemoteCatalog('snowflake', snow, ['CRM'])).rejects.toThrow(failure)
        expect(remote).toHaveBeenCalledTimes(1)
    })
    it('fails closed for incomplete result partitions and field mismatches', async () => {
        const partial = rows(['ID'], [['1']])
        partial.resultSetMetaData.partitionInfo.push({})
        respond(partial)
        respond(rows(['OTHER'], [['1']]))
        for (let i = 0; i < 2; i++) await expect(readRemoteProjection('snowflake', snow, 'CRM.DEAL', ['ID'], 1)).rejects.toThrow(failure)
        expect(remote).toHaveBeenCalledTimes(2)
    })
})
describe('remote network policy', () => {
    it('rejects arbitrary hostnames, ports, paths, userinfo, and private DNS', async () => {
        for (const invalid of [
            'https://org-example',
            'org-example.example.com',
            'org-example@private',
            'org-example:888',
            'org-example/path',
            'org-example?x=1'
        ]) {
            await expect(readRemoteCatalog('snowflake', { ...snow, account: invalid }, [])).rejects.toThrow(failure)
            await expect(readRemoteCatalog('soql', { ...sf, myDomain: invalid }, [])).rejects.toThrow(failure)
        }
        expect(dns.lookup).not.toHaveBeenCalled()
        jest.spyOn(dns, 'lookup').mockResolvedValueOnce([{ address: '10.0.0.1', family: 4 }] as never)
        await expect(readRemoteCatalog('soql', sf, [])).rejects.toThrow(failure)
        expect(remote).not.toHaveBeenCalled()
    })
    it('refuses redirects, provider error details and asynchronous status URLs', async () => {
        remote.mockResolvedValueOnce(new Response('', { status: 302, headers: { location: 'https://invalid.example' } }))
        remote.mockRejectedValueOnce(new Error('synthetic!token'))
        remote.mockResolvedValueOnce(new Response(JSON.stringify({ statementStatusUrl: 'https://invalid.example' }), { status: 202 }))
        for (let i = 0; i < 3; i++)
            await expect(readRemoteCatalog('snowflake', snow, [])).rejects.toThrow(
                /^Query Lab remote read failed\. Check the credential, scope and result size\.$/
            )
        expect(remote).toHaveBeenCalledTimes(3)
    })
    it('enforces a shared response budget across catalog calls', async () => {
        const object = { queryable: true, fields: [{ name: 'Id', type: 'id', nillable: false }], padding: 'x'.repeat(4 * 1024 * 1024) }
        respond({ ...object, name: 'Account' })
        respond({ ...object, name: 'Opportunity' })
        await expect(readRemoteCatalog('soql', sf, [])).rejects.toThrow(failure)
        expect(remote.mock.calls[0][1]?.size).toBe(8 * 1024 * 1024)
        expect(remote.mock.calls[1][1]?.size).toBeLessThan(4 * 1024 * 1024)
    })
    it('aborts a stalled read on the shared deadline', async () => {
        jest.useFakeTimers()
        remote.mockReturnValueOnce(new Promise<Response>(() => {}))
        const call = expect(readRemoteCatalog('soql', sf, [])).rejects.toThrow(failure)
        await jest.advanceTimersByTimeAsync(15000)
        await call
        expect(remote.mock.calls[0][1]?.signal?.aborted).toBe(true)
    })
})

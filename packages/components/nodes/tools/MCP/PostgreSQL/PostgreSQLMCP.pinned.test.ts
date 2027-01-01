// NODE_OPTIONS=--experimental-vm-modules is required. Jest runs this file in a VM, and the node loads the harness ESM files with import().
import crypto from 'crypto'
import fs from 'fs'
import net from 'net'
import path from 'path'
import { pathToFileURL } from 'url'
import { Client } from 'pg'
import { getCredentialData, getPinnedQueryKey } from '../../../../src/utils'

const { nodeClass: PostgreSQLMCP, attestReadOnlyQueryResult } = require('./PostgreSQLMCP')

const OVERWRITE = 'CUTTLELY_SECRETKEY_OVERWRITE'
const SECRET = 'ZZ-TEST-node-key'
const WORKSPACE = 'ZZ-TEST-ws'
const OFF_ERROR = 'Pinned queries are turned off on this server.'
const AUTO_ERROR = 'Pinned queries need a Postgres URL on this node. Isolated analyst storage cannot run them.'
const COLUMN_WARNING = 'The columns from this pinned query differ from the columns recorded when it was tested.'
const SALES_SQL = 'SELECT region, revenue FROM public.demo_sales ORDER BY region LIMIT 10'
const CANONICAL_ROWS = [
    { region: 'east', revenue: 12 },
    { region: 'north', revenue: 7 },
    { region: 'west', revenue: 3 }
]

type PinnedModule = {
    compilePinned: (
        entry: Record<string, unknown>,
        args?: Record<string, unknown>
    ) => {
        runText: string
        statementHash: string
        binds: unknown[] | null
    }
    stampPayload: (input: Record<string, unknown>) => string
    computeStamp: (key: Buffer, payload: string) => string
    sqlTraceFields: (sql: string) => { sqlHash: string }
}

type Sink = { url: string; hits: { n: number }; close: () => Promise<void> }

const root = path.resolve(__dirname, '../../../../../../')
const saved: Record<string, string | undefined> = {}

// The same file the server route test reads (packages/server/src/controllers/pinned-queries/index.test.ts).
const GUARD_PARITY = JSON.parse(fs.readFileSync(path.join(root, 'scripts/fixtures/pinned/guard-parity.json'), 'utf8'))

let pq: PinnedModule
let withAnalystScope: (scope: string, fn: () => Promise<string>, options: { timings: Record<string, unknown>[] }) => Promise<string>
// Jest rewrites import() into its own resolver, which cannot load the harness ESM files.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>

jest.setTimeout(60000)

beforeAll(async () => {
    for (const key of [
        OVERWRITE,
        'CUTTLELY_PINNED_QUERIES',
        'CUTTLELY_POSTGRES_URL',
        'CUTTLELY_ANALYST',
        'CUTTLELY_ANALYST_TRACE_PREVIEW'
    ]) {
        saved[key] = process.env[key]
    }
    process.env[OVERWRITE] = SECRET
    pq = Object.assign(
        {},
        await importEsm(pathToFileURL(path.join(root, 'packages/harness/runtime/pinned-query.mjs')).href),
        await importEsm(pathToFileURL(path.join(root, 'packages/harness/runtime/pinned-stamp.mjs')).href),
        await importEsm(pathToFileURL(path.join(root, 'packages/harness/analyst-capture.mjs')).href)
    ) as PinnedModule
    const store = (await importEsm(pathToFileURL(path.join(root, 'packages/harness/runtime/analyst-store.mjs')).href)) as {
        withAnalystScope: typeof withAnalystScope
    }
    withAnalystScope = store.withAnalystScope
})

afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
    try {
        await getPinnedQueryKey()
    } catch {
        // The restored key file may be absent. The cache still follows the restored secret.
    }
})

beforeEach(() => {
    delete process.env.CUTTLELY_PINNED_QUERIES
    delete process.env.CUTTLELY_POSTGRES_URL
    delete process.env.CUTTLELY_ANALYST
})

function node() {
    return new PostgreSQLMCP()
}

function listenSink(): Promise<Sink> {
    return new Promise((resolve, reject) => {
        const hits = { n: 0 }
        const server = net.createServer((socket) => {
            hits.n += 1
            socket.destroy()
        })
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            const address = server.address()
            if (!address || typeof address === 'string') {
                reject(new Error('The pinned query sink did not bind.'))
                return
            }
            resolve({
                hits,
                url: `postgres://postgres@127.0.0.1:${address.port}/zz_test_node_closed`,
                close: () =>
                    new Promise((done) => {
                        server.close(() => done())
                    })
            })
        })
    })
}

async function stamped(entry: Record<string, unknown>, { relations = [] as string[], functions = [] as string[], cred = '' } = {}) {
    const compiled = pq.compilePinned(entry)
    const payload = pq.stampPayload({
        workspaceId: WORKSPACE,
        cred,
        statementHash: compiled.statementHash,
        params: Array.isArray(entry.params) ? entry.params : [],
        relations,
        allowedFunctions: functions,
        testedColumns: entry.testedColumns
    })
    const key = await getPinnedQueryKey()
    return { entry: { ...entry, testedStamp: pq.computeStamp(key, payload) }, compiled }
}

function data(inputs: Record<string, unknown>, credential = '') {
    return { inputs, credential }
}

function options() {
    return { workspaceId: WORKSPACE }
}

function namesOf(tools: { name?: string }[]) {
    return tools.map((tool) => tool.name)
}

function viewOf(tools: { name?: string; description?: string; schema?: unknown }[]) {
    return tools.map((tool) => ({ name: tool.name, description: tool.description, schema: tool.schema }))
}

async function initAt(url: string, inputs: Record<string, unknown>, credential = '') {
    process.env.CUTTLELY_POSTGRES_URL = url
    return node().init(data(inputs, credential), '', options())
}

describe('PostgreSQL MCP pinned queries', () => {
    it('interactive cancellation reaches the runner before connecting and returns its marked envelope', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        process.env.CUTTLELY_POSTGRES_URL = 'postgres://postgres@127.0.0.1:1/synthetic_cancel'
        const { entry } = await stamped({
            id: 'synthetic-cancel',
            name: 'pq_cancel',
            version: 1,
            sql: 'SELECT 1 AS amount LIMIT 10',
            params: [],
            testedColumns: [{ name: 'amount', type: 'int4' }]
        })
        const controller = new AbortController()
        controller.abort(Object.assign(new Error('Synthetic execution cancelled.'), { cuttlelyOutcome: 'expected' }))
        const tools = await node().init(data({ mcpActions: [], pinnedQueries: [entry] }), '', {
            ...options(),
            dashflowSignal: controller.signal
        })
        const text = await tools.find((tool: any) => tool.name === 'pq_cancel').invoke({})
        expect(typeof text).toBe('string')
        expect(JSON.parse(text)).toMatchObject({ error: 'Synthetic execution cancelled.', cuttlelyOutcome: 'expected' })
    })
    it('ZZ-TEST-reads the guard settings exactly as the pinned query test route does', async () => {
        const sink = await listenSink()
        const urlTools = jest.spyOn(PostgreSQLMCP.prototype, 'urlTools').mockResolvedValue([])
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { inputs, expected } = GUARD_PARITY
            const pin = {
                id: 'ZZ-TEST-parity',
                name: 'pq_parity',
                version: 1,
                sql: 'SELECT region FROM public.demo_sales LIMIT 5',
                params: []
            }
            // Stamped with what the route stamps for these inputs, so the node accepts it only if it reads them the same.
            const matching = await stamped(pin, { relations: expected.relations, functions: expected.stampFunctions })
            const notes = await stamped(
                { ...pin, id: 'ZZ-TEST-parity-b', name: 'pq_parity_b' },
                { relations: expected.relations, functions: ['public.zz_test_lower(text)'] }
            )
            const tools = await initAt(sink.url, {
                ...inputs,
                mcpActions: ['query'],
                pinnedQueries: JSON.stringify([matching.entry, notes.entry])
            })
            expect(namesOf(tools)).toEqual(['pq_parity'])
            expect(urlTools).toHaveBeenCalledTimes(1)
            expect(urlTools.mock.calls[0].slice(1)).toEqual([expected.requested, expected.relations, expected.allowedFunctions])
            expect(sink.hits.n).toBe(0)
        } finally {
            urlTools.mockRestore()
            warn.mockRestore()
            await sink.close()
        }
    })

    it('ZZ-TEST-refuses a credential id from another workspace before connecting', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            process.env.CUTTLELY_POSTGRES_URL = sink.url
            const count = jest.fn().mockResolvedValue(0)
            const appDataSource = {
                getRepository: (entity: { kind?: string }) =>
                    entity?.kind === 'share'
                        ? { count }
                        : { findOneBy: async () => ({ id: 'ZZ-TEST-cred-team-b', workspaceId: 'ZZ-TEST-ws-b', encryptedData: '' }) },
                entityMetadatas: [{ name: 'WorkspaceShared', target: { kind: 'share' } }]
            }
            await expect(
                node().init(data({ mcpActions: ['query'] }, 'ZZ-TEST-cred-team-b'), '', {
                    workspaceId: WORKSPACE,
                    appDataSource,
                    databaseEntities: { Credential: { kind: 'credential' } }
                })
            ).rejects.toThrow('Credential ZZ-TEST-cred-team-b not found')
            expect(count).toHaveBeenCalledWith({
                where: { workspaceId: WORKSPACE, sharedItemId: 'ZZ-TEST-cred-team-b', itemType: 'credential' }
            })
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('requires the saved credential for a Dashflow dataset even when a server connection exists', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_POSTGRES_URL = sink.url
            await expect(node().connection(data({ datasetCredentialRequired: true }), {})).rejects.toThrow(
                'The approved dataset credential is unavailable.'
            )
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('stamp verified without a DB round trip', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const tools = await initAt(sink.url, { mcpActions: [], pinnedQueries: JSON.stringify([entry]) })
            expect(namesOf(tools)).toEqual(['pq_revenue'])
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('logs and diagnoses saved queries that need a tested stamp', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        const logger = { warn: jest.fn() }
        const onNodeDiagnostic = jest.fn()
        const tools = await node().pinnedTools(
            {
                id: 'ZZ-TEST-node',
                label: 'ZZ-TEST reporting database',
                inputs: {
                    pinnedQueries: JSON.stringify([
                        { id: 'ZZ-TEST-a', name: 'pq_orders', version: 1, sql: 'SELECT 1 LIMIT 1' },
                        { id: 'ZZ-TEST-b', name: 'pq_returns', version: 1, sql: 'SELECT 2 LIMIT 1' }
                    ])
                }
            },
            { ...options(), logger, onNodeDiagnostic }
        )
        expect(tools).toEqual([])
        const message =
            'PostgreSQL MCP node ZZ-TEST-node (ZZ-TEST reporting database) dropped 2 saved queries without a tested stamp: pq_orders, pq_returns. Retest them before running this card.'
        expect(logger.warn).toHaveBeenCalledWith(message)
        expect(onNodeDiagnostic).toHaveBeenCalledWith({
            code: 'postgres_saved_queries_need_retest',
            nodeId: 'ZZ-TEST-node',
            nodeLabel: 'ZZ-TEST reporting database',
            count: 2,
            names: ['pq_orders', 'pq_returns'],
            message
        })
    })

    it('forged or stale stamp is not offered', async () => {
        const sink = await listenSink()
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            process.env.CUTTLELY_PINNED_QUERIES = '1'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const forged = {
                ...entry,
                testedStamp: `${String(entry.testedStamp).slice(0, -1)}${String(entry.testedStamp).endsWith('a') ? 'b' : 'a'}`
            }
            const stale = { ...entry, sql: 'SELECT 2 AS n LIMIT 1' }
            const forgedTools = await initAt(sink.url, { mcpActions: ['query'], pinnedQueries: JSON.stringify([forged]) })
            const staleTools = await initAt(sink.url, { mcpActions: ['query'], pinnedQueries: JSON.stringify([stale]) })
            expect(namesOf(forgedTools).some((name) => String(name).startsWith('pq_'))).toBe(false)
            expect(namesOf(staleTools).some((name) => String(name).startsWith('pq_'))).toBe(false)
            expect(sink.hits.n).toBe(0)
            const warnings = warn.mock.calls.map((call) => call.map(String).join(' ')).join('\n')
            expect(warnings).toContain('pq_revenue')
            expect(warnings).not.toContain('SELECT')
        } finally {
            warn.mockRestore()
            await sink.close()
        }
    })

    it('Auto mode with pins configured errors and registers no pq_ tools', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        process.env.CUTTLELY_ANALYST = 'auto'
        const inputs = { mcpActions: ['query'], pinnedQueries: JSON.stringify([{ name: 'pq_revenue', sql: 'SELECT 1 AS n LIMIT 1' }]) }
        let tools: unknown[] | undefined
        try {
            tools = await node().init(data(inputs), '', options())
        } catch (error) {
            expect((error as Error).message).toBe(AUTO_ERROR)
            expect((error as { cuttlelyOutcome?: string }).cuttlelyOutcome).toBe('expected')
        }
        expect(tools).toBeUndefined()
    })

    it('returns only an opted-in, offered pin definition without secrets or a database call', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry, compiled } = await stamped({
                id: 'ZZ-TEST-definition',
                name: 'pq_definition',
                version: 3,
                purpose: 'Sales above a minimum in the requested region.',
                description: 'Source metric and scope definition.',
                sql: 'SELECT region, revenue FROM public.demo_sales WHERE revenue > :minimum AND region <> :secret_region LIMIT 10',
                params: [
                    { name: 'minimum', type: 'numeric', required: false, default: 4, min: 0 },
                    {
                        name: 'secret_region',
                        type: 'text',
                        required: false,
                        secure: true,
                        default: 'ZZ-TEST-secret-default',
                        allowedValues: ['ZZ-TEST-secret-enum'],
                        arbitrarySecret: 'ZZ-TEST-hidden-metadata'
                    }
                ]
            })
            const inputs = { mcpActions: [], pinnedQueries: [entry] }
            for (const flag of [undefined, false, 'true']) {
                const tools = await initAt(sink.url, { ...inputs, allowPinDefinitions: flag })
                expect(namesOf(tools)).toEqual(['pq_definition'])
            }
            const tools = await initAt(sink.url, { ...inputs, allowPinDefinitions: true })
            expect(namesOf(tools)).toEqual(['pq_definition', 'pin_definition'])
            const lookup = tools.find((item: { name: string }) => item.name === 'pin_definition')
            const result = JSON.parse(await lookup.invoke({ name: 'pq_definition' }))
            expect(result).toMatchObject({
                id: 'ZZ-TEST-definition',
                name: 'pq_definition',
                version: 3,
                statementHash: compiled.statementHash,
                purpose: (entry as Record<string, unknown>).purpose,
                description: (entry as Record<string, unknown>).description,
                sqlTemplate: (entry as Record<string, unknown>).sql,
                params: [
                    { name: 'minimum', type: 'numeric', required: false, default: 4, min: 0 },
                    { name: 'secret_region', type: 'text', required: false, secure: true }
                ]
            })
            const encoded = JSON.stringify(result)
            for (const secret of [
                String(entry.testedStamp),
                sink.url,
                'ZZ-TEST-secret-default',
                'ZZ-TEST-secret-enum',
                'ZZ-TEST-hidden-metadata'
            ])
                expect(encoded).not.toContain(secret)
            expect(result).not.toHaveProperty('testedStamp')
            expect(result).not.toHaveProperty('credential')
            expect(result.note).toContain('not a tested pin')
            expect(JSON.parse(await lookup.invoke({ name: 'pq_unknown' }))).toEqual({
                error: 'This pinned definition is not offered.',
                cuttlelyOutcome: 'expected'
            })
            delete process.env.CUTTLELY_PINNED_QUERIES
            expect(JSON.parse(await lookup.invoke({ name: 'pq_definition' }))).toEqual({
                error: OFF_ERROR,
                cuttlelyOutcome: 'expected'
            })
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('cannot expose definitions for forged, stale or another-workspace stamps', async () => {
        const sink = await listenSink()
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-definition',
                name: 'pq_definition',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const inputs = { mcpActions: [], allowPinDefinitions: true, pinnedQueries: [entry] }
            const forged = { ...entry, testedStamp: 'ZZ-TEST-invalid-stamp' }
            const stale = { ...entry, sql: 'SELECT 2 AS n LIMIT 1' }
            for (const invalid of [forged, stale]) {
                const tools = await initAt(sink.url, { ...inputs, pinnedQueries: [invalid] })
                expect(namesOf(tools)).toEqual([])
            }
            process.env.CUTTLELY_POSTGRES_URL = sink.url
            const otherWorkspace = await node().init(data(inputs), '', { workspaceId: 'ZZ-TEST-other-workspace' })
            expect(namesOf(otherWorkspace)).toEqual([])
            expect(sink.hits.n).toBe(0)
        } finally {
            warn.mockRestore()
            await sink.close()
        }
    })

    it('refuses an oversized SQL definition rather than exposing a truncated template', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-large-definition',
                name: 'pq_large_definition',
                version: 1,
                sql: `SELECT 1 AS n ${' '.repeat(128 * 1024)}LIMIT 1`,
                params: []
            })
            const tools = await initAt(sink.url, { mcpActions: [], allowPinDefinitions: true, pinnedQueries: [entry] })
            const lookup = tools.find((item: { name: string }) => item.name === 'pin_definition')
            expect(lookup).toBeTruthy()
            expect(JSON.parse(await lookup.invoke({ name: 'pq_large_definition' }))).toEqual({
                error: 'This SQL definition exceeds the template size limit.',
                cuttlelyOutcome: 'expected'
            })
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('attests only successful native read-only query rows and does not mutate source values', () => {
        const source = { rows: [{ label: 'west', amount: '12.30' }], totalRows: 1 }
        const limits = { rowCap: 100, timeoutMs: 15000 }
        expect(attestReadOnlyQueryResult(source, limits)).toEqual({
            ...source,
            _cuttlelyReadOnlyQuery: { readOnly: true, rowCap: 100, statementTimeoutMs: 15000 }
        })
        expect(source).not.toHaveProperty('_cuttlelyReadOnlyQuery')
        expect(attestReadOnlyQueryResult({ rows: [] }, limits)).toHaveProperty('_cuttlelyReadOnlyQuery.readOnly', true)
        for (const failure of [
            { error: 'Query refused', rows: [] },
            { status: 'error', rows: [] },
            { cuttlelyOutcome: 'expected', rows: [] },
            { columnsChanged: true, rows: [] },
            { summary: 'No actual rows' }
        ]) {
            const forged = { ...failure, _cuttlelyReadOnlyQuery: { readOnly: true } }
            expect(attestReadOnlyQueryResult(forged, limits)).not.toHaveProperty('_cuttlelyReadOnlyQuery')
        }
        expect(attestReadOnlyQueryResult({ rows: Array(101).fill({ n: 1 }) }, limits)).not.toHaveProperty('_cuttlelyReadOnlyQuery')
        expect(attestReadOnlyQueryResult(source, { rowCap: 0, timeoutMs: 15000 })).not.toHaveProperty('_cuttlelyReadOnlyQuery')
        expect(attestReadOnlyQueryResult(source, { rowCap: 100, timeoutMs: 0 })).not.toHaveProperty('_cuttlelyReadOnlyQuery')
    })

    it('opts only saved native URL nodes into attestation while preserving default query preparation', async () => {
        const sink = await listenSink()
        const urlTools = jest.spyOn(PostgreSQLMCP.prototype, 'urlTools').mockResolvedValue([])
        try {
            await initAt(sink.url, { mcpActions: ['query'] })
            expect(urlTools.mock.calls[0]).toHaveLength(4)
            await initAt(sink.url, { mcpActions: ['query'], allowPinDefinitions: true })
            expect(urlTools.mock.calls[1]).toEqual([sink.url, {}, [], '', true])
            await initAt(sink.url, { mcpActions: ['query'], allowPinDefinitions: 'true' })
            expect(urlTools.mock.calls[2]).toHaveLength(4)
            expect(sink.hits.n).toBe(0)
        } finally {
            urlTools.mockRestore()
            await sink.close()
        }
    })

    it('does not attest a query refused by the native URL read-only guard', async () => {
        const sink = await listenSink()
        try {
            const tools = await node().urlTools(sink.url, { rowCap: 100, statementTimeoutMs: 15000 }, [], '', true)
            const query = tools.find((item: { name: string }) => item.name === 'query')
            const body = JSON.parse(await query.invoke({ sql: 'SELECT pg_sleep(0) LIMIT 1' }))
            expect(body).toEqual({
                error: 'Cuttlely refused this query: pg_sleep is not allowed.',
                cuttlelyOutcome: 'expected'
            })
            expect(body).not.toHaveProperty('_cuttlelyReadOnlyQuery')
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('every pinned call site passes readOnlySql: true', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_sleep',
                version: 1,
                sql: 'SELECT pg_sleep(0) LIMIT 1',
                params: []
            })
            const tools = await initAt(sink.url, { mcpActions: [], pinnedQueries: JSON.stringify([entry]) })
            const pin = tools.find((tool: { name?: string }) => tool.name === 'pq_sleep')
            expect(pin).toBeTruthy()
            const text = await pin.invoke({})
            const body = JSON.parse(text)
            expect(body.cuttlelyOutcome).toBe('expected')
            expect(body.error).toBe('Cuttlely refused this query: pg_sleep is not allowed.')
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('flag off: no pq_ tools and calls refused', async () => {
        const sink = await listenSink()
        try {
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const inputs = { mcpActions: ['query'], pinnedQueries: JSON.stringify([entry]) }
            for (const value of [undefined, '', 'false', 'yes', 'on', 'TRUE']) {
                if (value === undefined) delete process.env.CUTTLELY_PINNED_QUERIES
                else process.env.CUTTLELY_PINNED_QUERIES = value
                const tools = await initAt(sink.url, inputs)
                expect(namesOf(tools).some((name) => String(name).startsWith('pq_'))).toBe(false)
            }
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const offered = await initAt(sink.url, inputs)
            const pin = offered.find((tool: { name?: string }) => tool.name === 'pq_revenue')
            delete process.env.CUTTLELY_PINNED_QUERIES
            const body = JSON.parse(await pin.invoke({}))
            expect(body).toEqual({ error: OFF_ERROR, cuttlelyOutcome: 'expected' })
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('flag on, no pins: byte-identical tools, prompts, descriptions', async () => {
        const sink = await listenSink()
        try {
            const inputs = { mcpActions: ['query'] }
            delete process.env.CUTTLELY_PINNED_QUERIES
            const off = viewOf(await initAt(sink.url, inputs))
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const on = viewOf(await initAt(sink.url, inputs))
            const empty = viewOf(await initAt(sink.url, { ...inputs, pinnedQueries: '' }))
            const none = viewOf(await initAt(sink.url, { ...inputs, pinnedQueries: '[]' }))
            expect(on).toEqual(off)
            expect(empty).toEqual(off)
            expect(none).toEqual(off)
            expect(off.map((tool) => tool.name)).toEqual(['query'])
            expect(Object.keys((off[0].schema as { properties: Record<string, unknown> }).properties).sort()).toEqual([
                'cursor',
                'page',
                'query',
                'sql',
                'statement'
            ])
            expect(node().version).toBe(1.5)
            const profile = (await importEsm(pathToFileURL(path.join(root, 'packages/harness/profile.mjs')).href)) as {
                specialistSoul: (specialist: unknown, env: Record<string, string>) => string
            }
            const analyst = {
                name: 'analyst',
                instructions: 'ZZ-TEST',
                mcpServers: [{ nodeName: 'postgreSQLMCP', credential: 'ZZ-TEST-cred' }]
            }
            const envOff = { DATABASE_TYPE: 'sqlite', CUTTLELY_POSTGRES_URL: 'postgres://demo/warehouse' }
            const envOn = { ...envOff, CUTTLELY_PINNED_QUERIES: 'true' }
            expect(profile.specialistSoul(analyst, envOn)).toBe(profile.specialistSoul(analyst, envOff))
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('two pins with query unticked are the only tools', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const first = await stamped({
                id: 'ZZ-TEST-pin-a',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS revenue LIMIT 1',
                params: []
            })
            const second = await stamped({
                id: 'ZZ-TEST-pin-b',
                name: 'pq_orders',
                version: 1,
                sql: 'SELECT 2 AS orders LIMIT 1',
                params: []
            })
            const tools = await initAt(sink.url, {
                mcpActions: [],
                pinnedQueries: JSON.stringify([first.entry, second.entry])
            })
            expect(namesOf(tools)).toEqual(['pq_revenue', 'pq_orders'])
            for (const tool of tools) {
                expect(String(tool.description || '')).not.toMatch(/\bsql\b/i)
            }
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('bad parameters are an expected error', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT :region AS region LIMIT 1',
                params: [{ name: 'region', type: 'int8', required: true }]
            })
            const tools = await initAt(sink.url, { mcpActions: [], pinnedQueries: JSON.stringify([entry]) })
            const body = JSON.parse(await tools[0].invoke({ region: 'nope' }))
            expect(body.cuttlelyOutcome).toBe('expected')
            expect(body.error).toContain('Invalid parameter region')
            expect(body.sourceExecution).toBe('not_executed')
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('a next-page call with only a cursor passes the schema of a pin with required parameters', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT :region AS region LIMIT 1',
                params: [{ name: 'region', type: 'int8', required: true }]
            })
            const tools = await initAt(sink.url, { mcpActions: [], pinnedQueries: JSON.stringify([entry]) })
            expect((tools[0].schema as { required?: unknown }).required).toBeUndefined()
            expect(tools[0].description).toContain('Required on a first call: region.')
            const missing = JSON.parse(await tools[0].invoke({}))
            expect(missing.cuttlelyOutcome).toBe('expected')
            expect(missing.error).toContain('region')
            const next = JSON.parse(await tools[0].invoke({ cursor: 'ZZ-TEST-cursor', page: 2 }))
            expect(next.error || '').not.toContain('region')
        } finally {
            await sink.close()
        }
    })

    it('listActions does not offer pinned tools', async () => {
        const sink = await listenSink()
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const pinned = data({ pinnedQueries: JSON.stringify([entry]) })
            const plain = data({})
            process.env.CUTTLELY_POSTGRES_URL = sink.url
            const withPins = await node().loadMethods.listActions(pinned, options())
            const without = await node().loadMethods.listActions(plain, options())
            expect(withPins).toEqual(without)
            expect(withPins.some((item: { name?: string }) => String(item.name).startsWith('pq_'))).toBe(false)
            expect(sink.hits.n).toBe(0)
        } finally {
            await sink.close()
        }
    })

    it('a tool list that fails says Could not list tools', async () => {
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const instance = node()
            jest.spyOn(instance as any, 'getTools').mockRejectedValue(new Error('ZZ-TEST made-up list failure'))
            const listed = await instance.loadMethods.listActions(data({}), options())
            expect(listed).toEqual([{ label: 'Could not list tools', name: 'error', description: 'ZZ-TEST made-up list failure' }])
        } finally {
            quiet.mockRestore()
        }
    })

    it('duplicate names on one node are not offered', async () => {
        const sink = await listenSink()
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            process.env.CUTTLELY_PINNED_QUERIES = 'true'
            const { entry } = await stamped({
                id: 'ZZ-TEST-pin',
                name: 'pq_revenue',
                version: 1,
                sql: 'SELECT 1 AS n LIMIT 1',
                params: []
            })
            const tools = await initAt(sink.url, {
                mcpActions: ['query'],
                pinnedQueries: JSON.stringify([entry, { ...entry, id: 'ZZ-TEST-other' }])
            })
            expect(namesOf(tools).some((name) => String(name).startsWith('pq_'))).toBe(false)
            expect(warn.mock.calls.map((call) => call.join(' ')).join('\n')).toContain('pq_revenue')
            expect(sink.hits.n).toBe(0)
        } finally {
            warn.mockRestore()
            await sink.close()
        }
    })
})

// The pinned query test route (defaultLoadCredentialUrl in packages/server/src/services/pinned-queries/index.ts) and
// this node load a credential through getCredentialData with the flow's workspace. These run the real loader with the
// options the route builds; only the database is a stand-in. A credential id from another workspace is refused before
// anything is decrypted.
const FLOW_WORKSPACE = WORKSPACE
const OTHER_WORKSPACE = 'ZZ-TEST-ws-b'

function storeWith(row: { id: string; workspaceId: string } | null, shares = 0) {
    const reads = { encryptedData: 0 }
    const credential = row
        ? Object.defineProperty({ ...row }, 'encryptedData', {
              enumerable: true,
              get() {
                  reads.encryptedData += 1
                  return 'ZZ-TEST-not-decryptable'
              }
          })
        : null
    const findOneBy = jest.fn().mockResolvedValue(credential)
    const count = jest.fn().mockResolvedValue(shares)
    const appDataSource = {
        getRepository: jest.fn((entity: { kind?: string }) => (entity?.kind === 'share' ? { count } : { findOneBy })),
        entityMetadatas: [{ name: 'WorkspaceShared', target: { kind: 'share' } }]
    }
    return { appDataSource, databaseEntities: { Credential: { kind: 'credential' } }, findOneBy, count, reads }
}

describe('ZZ-TEST-pinned query credential scope (the real getCredentialData)', () => {
    it('ZZ-TEST-refuses a canvas credential id that belongs to another workspace', async () => {
        const store = storeWith({ id: 'ZZ-TEST-cred-team-b', workspaceId: OTHER_WORKSPACE })
        await expect(
            getCredentialData('ZZ-TEST-cred-team-b', {
                appDataSource: store.appDataSource,
                databaseEntities: store.databaseEntities,
                workspaceId: FLOW_WORKSPACE
            })
        ).rejects.toThrow('Credential ZZ-TEST-cred-team-b not found')
        expect(store.findOneBy).toHaveBeenCalledWith({ id: 'ZZ-TEST-cred-team-b' })
        // The share check asks about the flow's workspace, and nothing is decrypted.
        expect(store.count).toHaveBeenCalledWith({
            where: { workspaceId: FLOW_WORKSPACE, sharedItemId: 'ZZ-TEST-cred-team-b', itemType: 'credential' }
        })
        expect(store.reads.encryptedData).toBe(0)
    })

    it('ZZ-TEST-refuses an unknown credential id', async () => {
        const store = storeWith(null)
        await expect(
            getCredentialData('ZZ-TEST-cred-missing', {
                appDataSource: store.appDataSource,
                databaseEntities: store.databaseEntities,
                workspaceId: FLOW_WORKSPACE
            })
        ).rejects.toThrow('Credential ZZ-TEST-cred-missing not found')
    })

    it('ZZ-TEST-passes the scope check for its own workspace and for a share into it', async () => {
        for (const store of [
            storeWith({ id: 'ZZ-TEST-cred-team-a', workspaceId: FLOW_WORKSPACE }),
            storeWith({ id: 'ZZ-TEST-cred-team-a', workspaceId: OTHER_WORKSPACE }, 1)
        ]) {
            // The stand-in row cannot be decrypted. Reaching the decrypt step shows the workspace check let it through.
            const outcome = await getCredentialData('ZZ-TEST-cred-team-a', {
                appDataSource: store.appDataSource,
                databaseEntities: store.databaseEntities,
                workspaceId: FLOW_WORKSPACE
            }).then(
                () => '',
                (error: Error) => error.message
            )
            expect(outcome).not.toContain('not found')
            expect(store.reads.encryptedData).toBe(1)
        }
    })
})

// The fixture database comes from CUTTLELY_TEST_PG_URL (an admin login that may create a database).
// Without it these tests are skipped, unless CUTTLELY_TEST_PG_REQUIRED=1 says the database must be there.
const fixtureAdminUrl = process.env.CUTTLELY_TEST_PG_URL || ''
const describeFixture = fixtureAdminUrl || process.env.CUTTLELY_TEST_PG_REQUIRED === '1' ? describe : describe.skip

describeFixture('PostgreSQL MCP pinned queries against a fixture database', () => {
    let url = ''
    let admin: Client | undefined
    let database = ''

    beforeAll(async () => {
        if (!fixtureAdminUrl) throw new Error('CUTTLELY_TEST_PG_URL is required when CUTTLELY_TEST_PG_REQUIRED=1.')
        admin = new Client({ connectionString: fixtureAdminUrl })
        await admin.connect()
        database = `zz_test_node_${crypto.randomBytes(4).toString('hex')}`
        await admin.query(`CREATE DATABASE ${database}`)
        const connection = new URL(fixtureAdminUrl)
        connection.pathname = `/${database}`
        url = connection.href
        const db = new Client({ connectionString: url })
        await db.connect()
        await db.query('CREATE TABLE public.demo_sales (region text NOT NULL, revenue integer NOT NULL)')
        await db.query("INSERT INTO public.demo_sales (region, revenue) VALUES ('east', 12), ('north', 7), ('west', 3)")
        await db.query('CREATE TABLE public.demo_regions (region text NOT NULL)')
        await db.end()
    })

    afterAll(async () => {
        if (!admin || !database) return
        await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [
            database
        ])
        await admin.query(`DROP DATABASE ${database}`)
        await admin.end()
    })

    it('interactive range proofs preserve final-day rows with source-specific end values', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        const db = new Client({ connectionString: url })
        await db.connect()
        const filters: any = await importEsm(pathToFileURL(path.join(root, 'packages/harness/dashflow-filters.mjs')).href)
        const compiler: any = pq
        try {
            await db.query('CREATE TABLE public.interactive_days (id integer, occurred_at timestamp, at_z timestamptz)')
            await db.query(
                "INSERT INTO public.interactive_days VALUES (1, '2026-12-30 09:00:00', '2026-12-30T22:30:00Z'), (2, '2026-12-31 12:00:00', '2026-12-30T23:00:00Z'), (3, '2026-12-31 23:30:00', '2026-12-31T22:30:00Z'), (4, '2027-01-01 00:00:00', '2026-12-31T23:00:00Z')"
            )
            await db.query("SET TimeZone = 'UTC'")
            const days = { start: '2026-12-01', end: '2026-12-31' }
            for (const [index, condition] of [
                'occurred_at BETWEEN :start AND :end',
                'occurred_at::timestamp >= :start AND occurred_at::timestamp < :end',
                'occurred_at::date BETWEEN :start AND :end'
            ].entries()) {
                const params = [
                    { name: 'start', type: 'date' },
                    { name: 'end', type: 'date' }
                ]
                const entry = {
                    id: `synthetic-range-${index}`,
                    name: `pq_range_${index}`,
                    version: 1,
                    sql: `SELECT id FROM public.interactive_days WHERE ${condition} ORDER BY id LIMIT 100`,
                    params,
                    testedColumns: [{ name: 'id', type: 'int4' }]
                }
                const comparisons = compiler.paramComparisons(entry)
                const specs = params.map((p) => ({ ...p, comparison: comparisons.get(p.name) }))
                if (index === 0) {
                    expect(filters.rangeSemanticsProblem(...specs)).toContain('not proven to hold whole days')
                    const compiled = compiler.compilePinned(entry, days)
                    expect((await db.query(compiled.runText, compiled.binds)).rows.map((r: any) => r.id)).toEqual([1])
                    continue
                }
                const converted = filters.rangeParamValues(...specs, days)
                expect(converted.end).toBe(index === 1 ? '2027-01-01' : '2026-12-31')
                const signed = await stamped(entry, { relations: ['public.interactive_days'] })
                const tools = await initAt(url, {
                    mcpActions: [],
                    analystRelations: ['public.interactive_days'],
                    pinnedQueries: [signed.entry]
                })
                const body = JSON.parse(await tools.find((tool: any) => tool.name === entry.name).invoke(converted))
                expect(body.rows.map((r: any) => r.id)).toEqual([1, 2, 3])
            }
            for (const [column, type, accepted] of [
                ['at_z::timestamptz', 'timestamptz', true],
                ['occurred_at::timestamp', 'timestamptz', false],
                ['at_z::timestamptz', 'timestamp', false],
                ['at_z::timestamptz', 'date', false]
            ] as const) {
                const entry = {
                    sql: `SELECT id FROM public.interactive_days WHERE ${column} >= :start AND ${column} < :end ORDER BY id LIMIT 100`,
                    params: [
                        { name: 'start', type },
                        { name: 'end', type }
                    ]
                }
                const comparisons = compiler.paramComparisons(entry)
                const specs = entry.params.map((p) => ({ ...p, comparison: comparisons.get(p.name) }))
                if (!accepted) {
                    expect(filters.rangeSemanticsProblem(...specs)).toBeTruthy()
                    continue
                }
                const converted = filters.rangeParamValues(...specs, { start: '2026-12-31', end: '2026-12-31' }, 'Europe/Berlin')
                const compiled = compiler.compilePinned(entry, converted)
                for (const zone of ['UTC', 'Asia/Tokyo']) {
                    await db.query("SELECT set_config('TimeZone', $1, false)", [zone])
                    expect((await db.query(compiled.runText, compiled.binds)).rows.map((r: any) => r.id)).toEqual([2, 3])
                }
            }
            const cast = {
                sql: 'SELECT id FROM public.interactive_days WHERE at_z >= :start::date AND at_z < :end::date LIMIT 100',
                params: [
                    { name: 'start', type: 'timestamptz' },
                    { name: 'end', type: 'timestamptz' }
                ]
            }
            expect(compiler.paramComparisons(cast).get('end').bound).toBe('unsupported')
            await db.query("SET TimeZone = 'UTC'")
            const control = compiler.compilePinned(cast, { start: '2026-12-31T00:00:00+01:00', end: '2027-01-01T00:00:00+01:00' })
            expect((await db.query(control.runText, control.binds)).rows.some((r: any) => r.id === 3)).toBe(false)
        } finally {
            await db.query('DROP TABLE IF EXISTS public.interactive_days')
            await db.end()
        }
    })

    it('interactive signal cancels a lock-blocked statement while the lock remains held', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        process.env.CUTTLELY_POSTGRES_URL = url
        const lock = new Client({ connectionString: url }),
            observer = new Client({ connectionString: url })
        await lock.connect()
        await observer.connect()
        const controller = new AbortController()
        let running: Promise<any> | undefined
        try {
            await lock.query('CREATE TABLE public.interactive_cancel (id integer)')
            const signed = await stamped(
                {
                    id: 'synthetic-blocked',
                    name: 'pq_blocked',
                    version: 1,
                    sql: 'SELECT id FROM public.interactive_cancel LIMIT 1',
                    params: [],
                    testedColumns: [{ name: 'id', type: 'int4' }]
                },
                { relations: ['public.interactive_cancel'] }
            )
            const tools = await node().init(
                data({
                    mcpActions: [],
                    analystRelations: ['public.interactive_cancel'],
                    analystStatementTimeoutMs: 30000,
                    pinnedQueries: [signed.entry]
                }),
                '',
                { ...options(), dashflowSignal: controller.signal }
            )
            await lock.query('BEGIN; LOCK TABLE public.interactive_cancel IN ACCESS EXCLUSIVE MODE')
            running = tools.find((tool: any) => tool.name === 'pq_blocked').invoke({})
            let waiting: number[] = []
            const deadline = performance.now() + 5000
            while (!waiting.length && performance.now() < deadline) {
                waiting = (
                    await observer.query(
                        "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%interactive_cancel%' "
                    )
                ).rows.map((r) => r.pid)
                if (!waiting.length) await new Promise((resolve) => setTimeout(resolve, 20))
            }
            expect(waiting.length).toBeGreaterThan(0)
            const start = performance.now()
            controller.abort()
            const body = JSON.parse(await running)
            expect(body.cuttlelyOutcome).toBe('expected')
            expect(body.error).toBeTruthy()
            expect(performance.now() - start).toBeLessThan(5000)
            expect(
                (await observer.query("SELECT pid FROM pg_stat_activity WHERE pid=ANY($1::integer[]) AND state='active'", [waiting])).rows
            ).toEqual([])
        } finally {
            controller.abort()
            await lock.query('ROLLBACK')
            await running?.catch(() => {})
            await lock.query('DROP TABLE IF EXISTS public.interactive_cancel')
            await lock.end()
            await observer.end()
        }
    })

    it('1.3 query flow is unchanged', async () => {
        delete process.env.CUTTLELY_PINNED_QUERIES
        const tools = await initAt(url, { mcpActions: ['query'] })
        expect(namesOf(tools)).toEqual(['query'])
        const timings: Record<string, unknown>[] = []
        const text = await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-chat', () => tools[0].invoke({ sql: SALES_SQL }), { timings })
        const body = JSON.parse(text)
        expect(body.rows).toEqual(CANONICAL_ROWS)
        expect(body.pinned).toBeUndefined()
        expect(typeof timings[0].dbMs).toBe('number')
        expect(typeof timings[0].guardMs).toBe('number')
        expect(typeof timings[0].roundTrips).toBe('number')
        expect(typeof timings[0].serializeMs).toBe('number')
    })

    it('pinned-only fixture returns canonical rows and the server hash', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        const relations = ['public.demo_sales']
        const testedColumns = [
            { name: 'region', type: 'text' },
            { name: 'revenue', type: 'int4' }
        ]
        const correct = await stamped(
            {
                id: 'ZZ-TEST-pin',
                name: 'pq_sales',
                version: 3,
                sql: SALES_SQL,
                params: [],
                testedColumns
            },
            { relations }
        )
        const drifted = await stamped(
            {
                id: 'ZZ-TEST-drift',
                name: 'pq_drift',
                version: 1,
                sql: SALES_SQL,
                params: [],
                testedColumns: [{ name: 'region', type: 'text' }]
            },
            { relations }
        )
        const tools = await initAt(url, {
            mcpActions: [],
            analystRelations: JSON.stringify(relations),
            pinnedQueries: JSON.stringify([correct.entry, drifted.entry])
        })
        expect(namesOf(tools)).toEqual(['pq_sales', 'pq_drift'])
        const timings: Record<string, unknown>[] = []
        const text = await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-chat', () => tools[0].invoke({}), { timings })
        const body = JSON.parse(text)
        expect(body.rows).toEqual(CANONICAL_ROWS)
        expect(body.pinned).toEqual({ id: 'ZZ-TEST-pin', name: 'pq_sales', version: 3, hash: correct.compiled.statementHash })
        expect(body.sqlHash).toBe(pq.sqlTraceFields(correct.compiled.runText).sqlHash)
        expect(body.sqlHash).not.toBe(body.pinned.hash)
        expect(body._cuttlelyTraceSql).toBe(correct.compiled.runText)
        expect(body.columnsChanged).toBeUndefined()
        expect(body.warning).toBeUndefined()
        expect(typeof timings[0].dbMs).toBe('number')
        expect(typeof timings[0].guardMs).toBe('number')
        expect(typeof timings[0].roundTrips).toBe('number')
        expect(typeof timings[0].serializeMs).toBe('number')
        const driftTimings: Record<string, unknown>[] = []
        const drift = JSON.parse(
            await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-chat', () => tools[1].invoke({}), { timings: driftTimings })
        )
        expect(drift.rows).toEqual(CANONICAL_ROWS)
        expect(drift.columnsChanged).toBe(true)
        expect(drift.warning).toBe(COLUMN_WARNING)
        expect(typeof driftTimings[0].serializeMs).toBe('number')
    })

    it('pins do not change guard round trips', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        const relations = ['public.demo_sales']
        const { entry } = await stamped(
            {
                id: 'ZZ-TEST-pin',
                name: 'pq_sales',
                version: 1,
                sql: SALES_SQL,
                params: [],
                testedColumns: [
                    { name: 'region', type: 'text' },
                    { name: 'revenue', type: 'int4' }
                ]
            },
            { relations }
        )
        const tools = await initAt(url, {
            mcpActions: ['query'],
            analystRelations: JSON.stringify(relations),
            pinnedQueries: JSON.stringify([entry])
        })
        const query = tools.find((tool: { name?: string }) => tool.name === 'query')
        const pin = tools.find((tool: { name?: string }) => tool.name === 'pq_sales')
        const freeTimings: Record<string, unknown>[] = []
        const pinTimings: Record<string, unknown>[] = []
        const freeText = await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-free', () => query.invoke({ sql: SALES_SQL }), {
            timings: freeTimings
        })
        const pinText = await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-pin', () => pin.invoke({}), { timings: pinTimings })
        expect(JSON.parse(freeText).rows).toEqual(CANONICAL_ROWS)
        expect(JSON.parse(pinText).rows).toEqual(CANONICAL_ROWS)
        expect(pinTimings[0].roundTrips).toBe(freeTimings[0].roundTrips)
        expect(typeof pinTimings[0].guardMs).toBe('number')
        expect(typeof freeTimings[0].guardMs).toBe('number')
    })

    it('ZZ-TEST-a decimal row cap and a pin row cap give the rows the test route reports', async () => {
        process.env.CUTTLELY_PINNED_QUERIES = 'true'
        const { inputs, expected, pin: capped } = GUARD_PARITY
        const base = { version: 1, sql: SALES_SQL, params: [] }
        const nodeCap = await stamped(
            { ...base, id: 'ZZ-TEST-node-cap', name: 'pq_node_cap' },
            { relations: expected.relations, functions: expected.stampFunctions }
        )
        const pinCap = await stamped(
            { ...base, id: 'ZZ-TEST-pin-cap', name: 'pq_pin_cap', rowCap: capped.rowCap },
            { relations: expected.relations, functions: expected.stampFunctions }
        )
        const tools = await initAt(url, {
            ...inputs,
            mcpActions: [],
            pinnedQueries: JSON.stringify([nodeCap.entry, pinCap.entry])
        })
        expect(namesOf(tools)).toEqual(['pq_node_cap', 'pq_pin_cap'])
        const run = async (index: number) =>
            JSON.parse(await withAnalystScope('ZZ-TEST-harness:ZZ-TEST-cap', () => tools[index].invoke({}), { timings: [] }))
        // analystRowCap "2.5" is two rows here and in the route; the pin's own cap of 1 lowers it to one.
        expect((await run(0)).rows).toEqual(CANONICAL_ROWS.slice(0, expected.limits.rowCap))
        expect((await run(1)).rows).toEqual(CANONICAL_ROWS.slice(0, capped.limits.rowCap))
    })
})

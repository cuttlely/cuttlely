import crypto from 'crypto'
import { spawnSync } from 'child_process'
import path from 'path'
import express from 'express'
import request from 'supertest'

const mockSuggestPinTestSamples = jest.fn()
jest.mock('./sample-model', () => ({ suggestPinTestSamples: (...args: unknown[]) => mockSuggestPinTestSamples(...args) }), {
    virtual: true
})

jest.mock(
    '@cuttlely/components',
    () => ({
        MissingModelCredentialError: class extends Error {},
        StorageProviderFactory: {
            getProvider: () => ({
                getLoggerTransports: () => []
            })
        }
    }),
    { virtual: true }
)

import errorHandlerMiddleware from '../../middlewares/errors'
import { setTeamPermissionLookup } from '../../identity/rbac'
import { setHarnessFlowLookup } from '../../services/harnesses/apiAccess'
import pinnedQueriesRouter from '../../routes/pinned-queries'
import { setPinnedQueryDeps } from './index'
import { _clearBulkJobsForTest, _setBulkTestOverrides, describePinServer, sanitizeBulkError } from './bulk'

const FLOW = '11111111-2222-3333-4444-555555555555'
const CRED_URL = ['postgres://', 'demo', ':', 'placeholder@127.0.0.1:5432/demo_db'].join('')
const HMAC_KEY = Buffer.from('0123456789abcdef0123456789abcdef')

function makePin(overrides: Record<string, unknown> = {}) {
    return {
        id: 'pin-1',
        name: 'pq_orders',
        purpose: 'Orders by region',
        description: '',
        sql: 'SELECT region, count(*) AS deals FROM orders GROUP BY region LIMIT 100',
        params: [],
        version: 1,
        ...overrides
    }
}

function makeNode(id: string, pins: any[], extraInputs: Record<string, unknown> = {}, credential = 'cred-1') {
    return {
        id,
        data: {
            id,
            name: 'postgreSQLMCP',
            credential,
            inputs: {
                analystRelations: 'orders, accounts',
                analystAllowedFunctions: 'count, sum',
                analystRowCap: 100,
                analystTimeoutSeconds: 15,
                pinnedQueries: JSON.stringify(pins),
                ...extraInputs
            }
        }
    }
}

function buildApp(user: any) {
    const app = express()
    // Match the production default JSON parser (50mb) so bulk size-guard tests reach parseBulkBody.
    app.use(express.json({ limit: '50mb' }))
    app.use((req, _res, next) => {
        if (user) (req as any).user = user
        ;(req as any).cuttlelyIdentity = Boolean(user)
        next()
    })
    app.use('/api/v1/pinned-queries', pinnedQueriesRouter)
    app.use(errorHandlerMiddleware)
    return app
}

function signedInUser(overrides: Record<string, unknown> = {}) {
    return {
        id: 'user-1',
        activeWorkspaceId: 'ws-a',
        activeOrganizationId: 'org-a',
        permissions: [],
        isOrganizationAdmin: false,
        ...overrides
    }
}

describe('Bulk pinned-query testing (routes, plan, dedupe, job, stamping)', () => {
    let queryCalls: any[] = []
    let auditCalls: any[] = []
    let flowNodesData: any[] = []
    let featureOn = true
    const validateSample = jest.fn()

    beforeEach(() => {
        _clearBulkJobsForTest()
        _setBulkTestOverrides(null)
        mockSuggestPinTestSamples.mockReset()
        validateSample.mockReset().mockReturnValue([])
        queryCalls = []
        auditCalls = []
        featureOn = true
        flowNodesData = [
            makeNode('pg-1', [makePin({ id: 'p1', name: 'pq_orders', purpose: 'Orders by region' })]),
            makeNode('pg-2', [makePin({ id: 'p2', name: 'pq_orders_copy', purpose: 'Orders copy', description: 'Hand-written summary' })]),
            makeNode('pg-3', [makePin({ id: 'p3', name: 'pq_orders_3', purpose: 'Orders third copy', importedVerification: 'untrusted' })])
        ]

        setTeamPermissionLookup({
            async accessFor() {
                return { owner: false, permissions: ['chatflows:update', 'agentflows:update'] }
            }
        })
        setHarnessFlowLookup(async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' } as any))

        setPinnedQueryDeps({
            pinnedQueriesEnabled: () => featureOn,
            hasAnyPermission: async () => true,
            getChatflowByIdForWorkspace: async (id, ws) => {
                if (id !== FLOW || ws !== 'ws-a') {
                    const err: any = new Error('Not found')
                    err.statusCode = 404
                    throw err
                }
                return { id: FLOW, type: 'HARNESS', workspaceId: ws }
            },
            flowDataForTestChat: async () => JSON.stringify({ nodes: flowNodesData, edges: [] }),
            loadCredentialUrl: async (credId, ws) => (ws === 'ws-a' && credId ? CRED_URL : ''),
            resolveAnalystConnection: ({ credentialUrl }) => ({ kind: 'url', postgresUrl: credentialUrl || CRED_URL }),
            analystCallLimits: ({ rowCap, statementTimeoutMs }) => ({
                rowCap: rowCap || 100,
                timeoutMs: statementTimeoutMs || 15000
            }),
            compilePinned: (entry: any) => {
                const normalizedSql = String(entry.sql || '')
                    .replace(/\s+/g, ' ')
                    .trim()
                if (/INVALID_SQL/i.test(normalizedSql)) throw new Error('Syntax error in SQL')
                const statementHash = crypto.createHash('sha256').update(normalizedSql).digest('hex').slice(0, 16)
                return { runText: normalizedSql, checkText: normalizedSql, binds: [], order: [], statementHash }
            },
            validateArgs: validateSample,
            stampPayload: (fields) => JSON.stringify(fields),
            computeStamp: (key, payload) => crypto.createHmac('sha256', key).update(payload).digest('hex'),
            pinnedToolDefinition: (entry: any) => ({ name: entry.name, description: entry.description || entry.purpose, inputSchema: {} }),
            getPinnedQueryKey: async () => HMAC_KEY,
            queryAnalystUrl: async (_url, sql, opts: any) => {
                queryCalls.push({ sql, opts })
                if (typeof opts?.capturePageColumns === 'function') {
                    opts.capturePageColumns([
                        { name: 'region', type: 'text' },
                        { name: 'deals', type: 'int8' }
                    ])
                }
                return { rows: [{ region: 'North', deals: 12 }], total: 1, truncated: false }
            },
            recordTest: async (event) => {
                auditCalls.push(event)
            }
        })
    })

    afterEach(() => {
        _clearBulkJobsForTest()
        _setBulkTestOverrides(null)
        setPinnedQueryDeps(null)
        setTeamPermissionLookup(null)
    })

    it('enforces auth, API-key refusal, workspace isolation, feature flag, and strict node keys', async () => {
        // View-only role refused by route RBAC
        setTeamPermissionLookup({
            async accessFor() {
                return { owner: false, permissions: ['chatflows:view'] }
            }
        })
        let res = await request(buildApp(signedInUser()))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all/plan`)
            .send({ mode: 'untested', nodes: [] })
        expect(res.status).toBe(403)

        // Restore update permissions
        setTeamPermissionLookup({
            async accessFor() {
                return { owner: false, permissions: ['chatflows:update'] }
            }
        })

        // API-key caller refused with 403
        res = await request(buildApp(signedInUser({ apiKeyId: 'key-1' })))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all`)
            .send({ mode: 'untested', nodes: [] })
        expect(res.status).toBe(403)
        expect(res.body.message).toMatch(/Sign in to test pinned queries/i)

        // Other workspace -> 404
        res = await request(buildApp(signedInUser({ activeWorkspaceId: 'ws-other' })))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all/plan`)
            .send({ mode: 'untested', nodes: [] })
        expect(res.status).toBe(404)

        // Feature off -> 404
        featureOn = false
        res = await request(buildApp(signedInUser()))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all/plan`)
            .send({ mode: 'untested', nodes: [] })
        expect(res.status).toBe(404)
        featureOn = true

        // Bad node keys (connection URL) -> 400
        res = await request(buildApp(signedInUser()))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all/plan`)
            .send({ mode: 'untested', nodes: [{ nodeId: 'pg-1', postgresUrl: 'postgres://evil/db' }] })
        expect(res.status).toBe(400)
    })

    it('deduplicates identical SQL across 3 specialists into 1 unique query, does not merge different guards, and classifies needs-sample', async () => {
        // Add a 4th node with different guard relations and a 5th pin requiring a secure param
        flowNodesData.push(
            makeNode(
                'pg-4',
                [
                    makePin({ id: 'p4', name: 'pq_orders_diff_guard', purpose: 'Orders restricted' }),
                    makePin({
                        id: 'p5',
                        name: 'pq_secret_param',
                        purpose: 'Filtered by token',
                        sql: 'SELECT * FROM orders WHERE token = :tok LIMIT 10',
                        params: [{ name: 'tok', type: 'text', required: true, secure: true }]
                    })
                ],
                { analystRelations: 'orders' }
            )
        )

        const nodesPayload = flowNodesData.map((n) => ({
            nodeId: n.id,
            credential: n.data.credential,
            inputs: n.data.inputs
        }))

        const res = await request(buildApp(signedInUser()))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all/plan`)
            .send({ mode: 'untested', nodes: nodesPayload })

        expect(res.status).toBe(200)
        expect(res.body.totalPins).toBe(5)
        expect(res.body.untestedPins).toBe(5)
        expect(res.body.needsSampleCount).toBe(1)
        expect(res.body.needsSample[0]).toMatchObject({ nodeId: 'pg-4', pinId: 'p5', missingParams: ['tok'] })
        // 3 identical copies on pg-1/2/3 -> 1 unique; pg-4 has different guard -> 1 separate unique = 2 unique
        expect(res.body.uniqueQueries).toBe(2)
        expect(res.body.runnablePins).toBe(4)
        // Dry run executes zero pinned SQL statements
        expect(queryCalls).toHaveLength(0)
    })

    it('runs each unique query once, stamps each copy independently, preserves hand-written descriptions, and audits each copy', async () => {
        const nodesPayload = flowNodesData.map((n) => ({
            nodeId: n.id,
            credential: n.data.credential,
            inputs: n.data.inputs
        }))

        const app = buildApp(signedInUser())
        const startRes = await request(app).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send({ mode: 'untested', nodes: nodesPayload })
        expect(startRes.status).toBe(200)
        const { jobId } = startRes.body

        let statusBody = startRes.body
        for (let i = 0; i < 30 && statusBody.status === 'running'; i++) {
            await new Promise((r) => setTimeout(r, 15))
            const poll = await request(app).get(`/api/v1/pinned-queries/${FLOW}/test-all/${jobId}`)
            expect(poll.status).toBe(200)
            statusBody = poll.body
        }

        expect(statusBody.status).toBe('completed')
        expect(statusBody.counts.passed).toBe(3)
        expect(statusBody.totalGroups).toBe(1)
        // Identical SQL executed ONCE across all 3 nodes
        expect(queryCalls).toHaveLength(1)
        // Audit recorded per copy with names/hashes only
        expect(auditCalls).toHaveLength(3)
        expect(auditCalls.map((a) => a.node).sort()).toEqual(['pg-1', 'pg-2', 'pg-3'])

        const byNode = new Map<string, any>(statusBody.results.map((r: any) => [r.nodeId, r]))
        // Auto description generated for empty description
        expect(byNode.get('pg-1').entry.description).toBe(
            describePinServer(
                'Orders by region',
                [],
                [
                    { name: 'region', type: 'text' },
                    { name: 'deals', type: 'int8' }
                ]
            )
        )
        // Hand-written description preserved
        expect(byNode.get('pg-2').entry.description).toBe('Hand-written summary')
        // Stamps verify with HMAC key
        for (const r of statusBody.results) {
            expect(r.entry.testedStamp).toMatch(/^[a-f0-9]{64}$/)
            expect(r.entry.needsRetest).toBe(false)
            expect(r.entry.testedColumns).toEqual([
                { name: 'region', type: 'text' },
                { name: 'deals', type: 'int8' }
            ])
        }
    })

    it('asks once for unresolved scalar samples on start, keeps secure inputs manual, and tests the SQL before stamping', async () => {
        const datePin = makePin({
            id: 'p-date',
            name: 'pq_report',
            sql: 'SELECT CAST(:reporting_date AS date) AS report_date',
            params: [{ name: 'reporting_date', type: 'date', required: true }]
        })
        const securePin = makePin({
            id: 'p-secure',
            name: 'pq_secure',
            sql: 'SELECT CAST(:reporting_date AS date), :secret_value',
            params: [
                { name: 'reporting_date', type: 'date', required: true },
                { name: 'secret_value', type: 'text', secure: true, required: true }
            ]
        })
        const boundedPin = makePin({
            ...datePin,
            id: 'p-bounded',
            name: 'pq_bounded_report',
            params: [{ name: 'reporting_date', type: 'date', required: true, min: '2026-04-01' }]
        })
        validateSample.mockImplementation((pin, args) => {
            if (pin.id === boundedPin.id && args.reporting_date < '2026-04-01') throw new Error('outside the saved date range')
            return []
        })
        flowNodesData = [makeNode('pg-1', [datePin, securePin, boundedPin]), makeNode('pg-2', [datePin])]
        mockSuggestPinTestSamples.mockResolvedValue({ '0': { reporting_date: '2026-01-30', unrelated: 'ignored' } })
        const app = buildApp(signedInUser())
        const endpoint = `/api/v1/pinned-queries/${FLOW}/test-all`
        const payload = { mode: 'all', nodes: flowNodesData.map(({ id }) => ({ nodeId: id })) }
        const plan = await request(app).post(`${endpoint}/plan`).send(payload)
        expect(plan.status).toBe(200)
        expect(mockSuggestPinTestSamples).not.toHaveBeenCalled()

        const start = await request(app).post(endpoint).send(payload)
        expect(start.status).toBe(200)
        let snapshot = start.body
        for (let i = 0; i < 30 && snapshot.status === 'running'; i++) {
            await new Promise((resolve) => setTimeout(resolve, 15))
            snapshot = (await request(app).get(`${endpoint}/${start.body.jobId}`)).body
        }
        expect(snapshot.status).toBe('completed')
        expect(mockSuggestPinTestSamples).toHaveBeenCalledTimes(1)
        expect(mockSuggestPinTestSamples.mock.calls[0][1]).toEqual([{ id: '0', params: [{ name: 'reporting_date', type: 'date' }] }])
        expect(snapshot.counts).toMatchObject({ passed: 2, needsSampleInputs: 2 })
        expect(snapshot.results.find((row: any) => row.pinName === 'pq_secure')).toMatchObject({ missingParams: ['secret_value'] })
        expect(snapshot.results.find((row: any) => row.pinName === 'pq_bounded_report')).toMatchObject({
            missingParams: ['reporting_date']
        })
        expect(queryCalls).toHaveLength(1)
        expect(queryCalls[0].opts.pinned.args).toEqual({ reporting_date: '2026-01-30' })
        const passing = snapshot.results.filter((row: any) => row.outcome === 'passed')
        expect(passing.every((row: any) => row.entry.testedStamp && row.entry.params[0].default === undefined)).toBe(true)
    })

    it('enforces concurrency <= 3, handles per-query timeout, cancel, reattach, and restart -> incomplete', async () => {
        _setBulkTestOverrides({ concurrency: 3, timeoutCapMs: 80 })
        const pins = Array.from({ length: 6 }, (_, i) =>
            makePin({
                id: `p-${i}`,
                name: `pq_q_${i}`,
                purpose: `Query ${i}`,
                sql: `SELECT ${i} AS val LIMIT 10`
            })
        )
        flowNodesData = [makeNode('pg-1', pins)]

        let inFlight = 0
        let maxInFlight = 0
        setPinnedQueryDeps({
            pinnedQueriesEnabled: () => true,
            hasAnyPermission: async () => true,
            getChatflowByIdForWorkspace: async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }),
            flowDataForTestChat: async () => JSON.stringify({ nodes: flowNodesData, edges: [] }),
            loadCredentialUrl: async () => CRED_URL,
            resolveAnalystConnection: ({ credentialUrl }) => ({ kind: 'url', postgresUrl: credentialUrl || CRED_URL }),
            analystCallLimits: () => ({ rowCap: 100, timeoutMs: 15000 }),
            compilePinned: (entry: any) => ({
                runText: entry.sql,
                checkText: entry.sql,
                binds: [],
                order: [],
                statementHash: crypto.createHash('sha256').update(entry.sql).digest('hex').slice(0, 16)
            }),
            validateArgs: () => [],
            stampPayload: (f) => JSON.stringify(f),
            computeStamp: (k, p) => crypto.createHmac('sha256', k).update(p).digest('hex'),
            pinnedToolDefinition: (e: any) => ({ name: e.name, description: e.purpose, inputSchema: {} }),
            getPinnedQueryKey: async () => HMAC_KEY,
            queryAnalystUrl: async (_url, _sql, opts: any) => {
                inFlight += 1
                maxInFlight = Math.max(maxInFlight, inFlight)
                const tool = opts?.pinned?.tool || ''
                try {
                    if (tool === 'pq_q_1') {
                        // Exceeds 80ms timeout cap
                        await new Promise((r) => setTimeout(r, 250))
                    } else {
                        await new Promise((r) => setTimeout(r, 20))
                    }
                    if (typeof opts?.capturePageColumns === 'function') {
                        opts.capturePageColumns([{ name: 'val', type: 'int8' }])
                    }
                    return { rows: [{ val: 1 }], total: 1, truncated: false }
                } finally {
                    inFlight -= 1
                }
            },
            recordTest: async () => {}
        })

        const app = buildApp(signedInUser())
        const payload = { mode: 'all', nodes: [{ nodeId: 'pg-1', credential: 'cred-1', inputs: flowNodesData[0].data.inputs }] }

        const start1 = await request(app).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(payload)
        expect(start1.status).toBe(200)
        // Second start by same user returns running job
        const start2 = await request(app).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(payload)
        expect(start2.status).toBe(200)
        expect(start2.body.jobId).toBe(start1.body.jobId)

        // Second start by different user returns 409
        const otherUserRes = await request(buildApp(signedInUser({ id: 'user-2' })))
            .post(`/api/v1/pinned-queries/${FLOW}/test-all`)
            .send(payload)
        expect(otherUserRes.status).toBe(409)

        let snap = start1.body
        for (let i = 0; i < 40 && snap.status === 'running'; i++) {
            await new Promise((r) => setTimeout(r, 20))
            snap = (await request(app).get(`/api/v1/pinned-queries/${FLOW}/test-all/${start1.body.jobId}`)).body
        }
        expect(snap.status).toBe('completed')
        expect(maxInFlight).toBeLessThanOrEqual(3)
        expect(snap.counts.passed).toBe(5)
        expect(snap.counts.failed).toBe(1)
        const timedOut = snap.results.find((r: any) => r.pinName === 'pq_q_1')
        expect(timedOut.outcome).toBe('failed')
        expect(timedOut.error).toMatch(/timed out/i)

        // Server restart (cleared in-memory map) -> status returns incomplete
        _clearBulkJobsForTest()
        const afterRestart = await request(app).get(`/api/v1/pinned-queries/${FLOW}/test-all/${start1.body.jobId}`)
        expect(afterRestart.status).toBe(200)
        expect(afterRestart.body.status).toBe('incomplete')

        // URL redaction helper strips postgres:// and https:// URLs
        expect(sanitizeBulkError(new Error('Failed connecting to ' + ['postgres://', 'u', ':', 'p@host:5432/db'].join('')))).not.toContain(
            'postgres://'
        )
    })

    it('cancel stops remaining groups while keeping already-passed results', async () => {
        _setBulkTestOverrides({ concurrency: 1 })
        const pins = Array.from({ length: 4 }, (_, i) =>
            makePin({ id: `c-${i}`, name: `pq_c_${i}`, purpose: `Cancel ${i}`, sql: `SELECT ${i} AS v LIMIT 5` })
        )
        flowNodesData = [makeNode('pg-1', pins)]
        setPinnedQueryDeps({
            pinnedQueriesEnabled: () => true,
            hasAnyPermission: async () => true,
            getChatflowByIdForWorkspace: async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }),
            flowDataForTestChat: async () => JSON.stringify({ nodes: flowNodesData, edges: [] }),
            loadCredentialUrl: async () => CRED_URL,
            resolveAnalystConnection: ({ credentialUrl }) => ({ kind: 'url', postgresUrl: credentialUrl || CRED_URL }),
            analystCallLimits: () => ({ rowCap: 100, timeoutMs: 15000 }),
            compilePinned: (e: any) => ({
                runText: e.sql,
                checkText: e.sql,
                binds: [],
                order: [],
                statementHash: crypto.createHash('sha256').update(e.sql).digest('hex').slice(0, 16)
            }),
            validateArgs: () => [],
            stampPayload: (f) => JSON.stringify(f),
            computeStamp: (k, p) => crypto.createHmac('sha256', k).update(p).digest('hex'),
            pinnedToolDefinition: (e: any) => ({ name: e.name, description: e.purpose, inputSchema: {} }),
            getPinnedQueryKey: async () => HMAC_KEY,
            queryAnalystUrl: async (_url, _sql, opts: any) => {
                await new Promise((r) => setTimeout(r, 35))
                if (typeof opts?.capturePageColumns === 'function') opts.capturePageColumns([{ name: 'v', type: 'int8' }])
                return { rows: [{ v: 1 }], total: 1, truncated: false }
            },
            recordTest: async () => {}
        })

        const app = buildApp(signedInUser())
        const payload = { mode: 'all', nodes: [{ nodeId: 'pg-1', credential: 'cred-1', inputs: flowNodesData[0].data.inputs }] }
        const start = await request(app).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(payload)
        await new Promise((r) => setTimeout(r, 55))
        const cancelled = await request(app).post(`/api/v1/pinned-queries/${FLOW}/test-all/${start.body.jobId}/cancel`)
        expect(cancelled.status).toBe(200)
        expect(cancelled.body.status).toBe('cancelled')
        expect(cancelled.body.counts.passed).toBeGreaterThanOrEqual(1)
        expect(cancelled.body.counts.cancelled).toBeGreaterThanOrEqual(1)
    })

    it('classifies discovery failures as Failed and cancellation during discovery as Cancelled', async () => {
        const paramPins = [
            makePin({
                id: 'dp-1',
                name: 'pq_by_region',
                purpose: 'By region',
                sql: 'SELECT count(*) AS deals FROM orders WHERE region = :region LIMIT 10',
                params: [{ name: 'region', type: 'text', required: true }]
            }),
            makePin({
                id: 'dp-2',
                name: 'pq_by_stage',
                purpose: 'By stage',
                sql: 'SELECT count(*) AS deals FROM orders WHERE stage = :stage LIMIT 10',
                params: [{ name: 'stage', type: 'text', required: true }]
            })
        ]
        flowNodesData = [makeNode('pg-1', paramPins)]
        setPinnedQueryDeps({
            pinnedQueriesEnabled: () => true,
            hasAnyPermission: async () => true,
            getChatflowByIdForWorkspace: async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }),
            flowDataForTestChat: async () => JSON.stringify({ nodes: flowNodesData, edges: [] }),
            loadCredentialUrl: async () => CRED_URL,
            resolveAnalystConnection: ({ credentialUrl }) => ({ kind: 'url', postgresUrl: credentialUrl || CRED_URL }),
            analystCallLimits: () => ({ rowCap: 100, timeoutMs: 15000 }),
            compilePinned: (e: any) => ({
                runText: e.sql,
                checkText: e.sql,
                binds: [],
                order: [],
                statementHash: crypto.createHash('sha256').update(e.sql).digest('hex').slice(0, 16)
            }),
            validateArgs: () => [],
            stampPayload: (f) => JSON.stringify(f),
            computeStamp: (k, p) => crypto.createHmac('sha256', k).update(p).digest('hex'),
            pinnedToolDefinition: (e: any) => ({ name: e.name, description: e.purpose, inputSchema: {} }),
            getPinnedQueryKey: async () => HMAC_KEY,
            queryAnalystUrl: async () => {
                throw new Error('ECONNREFUSED connecting to database')
            },
            recordTest: async () => {}
        })

        const app = buildApp(signedInUser())
        const payload = { mode: 'all', nodes: [{ nodeId: 'pg-1', credential: 'cred-1', inputs: flowNodesData[0].data.inputs }] }
        const startFail = await request(app)
            .post('/api/v1/pinned-queries/' + FLOW + '/test-all')
            .send(payload)
        let snap = startFail.body
        for (let i = 0; i < 30 && snap.status === 'running'; i++) {
            await new Promise((r) => setTimeout(r, 15))
            snap = (await request(app).get('/api/v1/pinned-queries/' + FLOW + '/test-all/' + startFail.body.jobId)).body
        }
        expect(snap.status).toBe('completed')
        expect(snap.counts.failed).toBe(2)
        expect(snap.counts.needsSampleInputs).toBe(0)

        // Now test cancel during slow discovery -> all selected pins receive Cancelled outcome
        setPinnedQueryDeps({
            pinnedQueriesEnabled: () => true,
            hasAnyPermission: async () => true,
            getChatflowByIdForWorkspace: async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }),
            flowDataForTestChat: async () => JSON.stringify({ nodes: flowNodesData, edges: [] }),
            loadCredentialUrl: async () => CRED_URL,
            resolveAnalystConnection: ({ credentialUrl }) => ({ kind: 'url', postgresUrl: credentialUrl || CRED_URL }),
            analystCallLimits: () => ({ rowCap: 100, timeoutMs: 15000 }),
            compilePinned: (e: any) => ({
                runText: e.sql,
                checkText: e.sql,
                binds: [],
                order: [],
                statementHash: crypto.createHash('sha256').update(e.sql).digest('hex').slice(0, 16)
            }),
            validateArgs: () => [],
            stampPayload: (f) => JSON.stringify(f),
            computeStamp: (k, p) => crypto.createHmac('sha256', k).update(p).digest('hex'),
            pinnedToolDefinition: (e: any) => ({ name: e.name, description: e.purpose, inputSchema: {} }),
            getPinnedQueryKey: async () => HMAC_KEY,
            queryAnalystUrl: async () => {
                await new Promise((r) => setTimeout(r, 60))
                return { rows: [] }
            },
            recordTest: async () => {}
        })
        const startCancel = await request(app)
            .post('/api/v1/pinned-queries/' + FLOW + '/test-all')
            .send(payload)
        await new Promise((r) => setTimeout(r, 10))
        await request(app).post('/api/v1/pinned-queries/' + FLOW + '/test-all/' + startCancel.body.jobId + '/cancel')
        let cancelSnap = (await request(app).get('/api/v1/pinned-queries/' + FLOW + '/test-all/' + startCancel.body.jobId)).body
        for (let i = 0; i < 30 && cancelSnap.status === 'running'; i++) {
            await new Promise((r) => setTimeout(r, 15))
            cancelSnap = (await request(app).get('/api/v1/pinned-queries/' + FLOW + '/test-all/' + startCancel.body.jobId)).body
        }
        expect(cancelSnap.status).toBe('cancelled')
        expect(cancelSnap.completedPins).toBe(2)
        expect(cancelSnap.counts.cancelled).toBe(2)
    })

    it('cancel and timeout reach the real PostgreSQL runner through options.signal', () => {
        // Jest cannot import the ESM harness runner, so the scenario runs in a child Node process that loads the
        // real runner (see bulk.real-runner.child.mjs).
        const child = path.join(__dirname, 'bulk.real-runner.child.mjs')
        const result = spawnSync(process.execPath, [child], { encoding: 'utf8', env: process.env, timeout: 60000 })
        if (result.status !== 0) {
            throw new Error(`real-runner child exited ${result.status}
stdout:
${result.stdout}
stderr:
${result.stderr}`)
        }
        const out = JSON.parse(result.stdout.trim().split('\n').pop() as string)
        expect(out.accepted).toBeGreaterThanOrEqual(1)
        expect(out.cancelStatus).toBe('cancelled')
        expect(out.cancelCount).toBe(1)
        // Without the signal reaching the runner, the call would wait for the 15s statement budget.
        expect(out.cancelMs).toBeLessThan(5000)
        expect(out.timeoutStatus).toBe('completed')
        expect(out.timeoutFailed).toBe(1)
        expect(out.timeoutError).toMatch(/timed out/i)
        expect(out.timeoutMs).toBeLessThan(5000)
    }, 70000)

    it('accepts a bulk test payload over 2 MiB with about 205 pins across 21 specialists', async () => {
        const TWO_MIB = 2 * 1024 * 1024
        const TWENTY_FIVE_MIB = 25 * 1024 * 1024
        const specialistCount = 21
        const pinCount = 205
        const pinsPerNode = Array.from({ length: specialistCount }, (_, i) =>
            i < pinCount % specialistCount ? Math.ceil(pinCount / specialistCount) : Math.floor(pinCount / specialistCount)
        )
        // 205 / 21 = 9 remainder 16, so the first 16 nodes get 10 pins and the rest get 9.
        expect(pinsPerNode.reduce((sum, n) => sum + n, 0)).toBe(pinCount)

        const pad = 'x'.repeat(12000)
        flowNodesData = pinsPerNode.map((count, nodeIndex) =>
            makeNode(
                `pg-${nodeIndex + 1}`,
                Array.from({ length: count }, (_, pinIndex) =>
                    makePin({
                        id: `p-${nodeIndex + 1}-${pinIndex + 1}`,
                        name: `pq_s${nodeIndex + 1}_${pinIndex + 1}`,
                        purpose: `Synthetic specialist ${nodeIndex + 1} pin ${pinIndex + 1}`,
                        sql: `SELECT ${pinIndex + 1} AS val FROM orders LIMIT 10 -- ${pad}`
                    })
                )
            )
        )
        const nodesPayload = flowNodesData.map((n) => ({
            nodeId: n.id,
            credential: n.data.credential,
            inputs: n.data.inputs
        }))
        const body = { mode: 'untested', nodes: nodesPayload }
        const byteSize = Buffer.byteLength(JSON.stringify(body), 'utf8')
        expect(byteSize).toBeGreaterThan(TWO_MIB)
        expect(byteSize).toBeLessThan(TWENTY_FIVE_MIB)
        expect(pinCount).toBeLessThan(2000)

        const startRes = await request(buildApp(signedInUser())).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(body)
        expect(startRes.status).toBe(200)
        expect(startRes.body.jobId).toBeTruthy()
        expect(startRes.body.message || '').not.toMatch(/2,000 pinned queries/i)
        _clearBulkJobsForTest()
    }, 30000)

    it('rejects a bulk test payload over 25 MB with a size-limit error, not the query-count error', async () => {
        const TWENTY_FIVE_MIB = 25 * 1024 * 1024
        flowNodesData = [makeNode('pg-1', [makePin({ id: 'p-oversize', name: 'pq_oversize', purpose: 'Oversize payload' })])]
        const body = {
            mode: 'untested',
            nodes: [
                {
                    nodeId: 'pg-1',
                    credential: 'cred-1',
                    inputs: {
                        ...flowNodesData[0].data.inputs,
                        analystRelations: 'x'.repeat(TWENTY_FIVE_MIB + 1024)
                    }
                }
            ]
        }
        const byteSize = Buffer.byteLength(JSON.stringify(body), 'utf8')
        expect(byteSize).toBeGreaterThan(TWENTY_FIVE_MIB)
        expect(body.nodes).toHaveLength(1)

        const res = await request(buildApp(signedInUser())).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(body)
        expect(res.status).toBe(413)
        expect(res.body.message).toMatch(/too large/i)
        expect(res.body.message).toMatch(/25 MB/i)
        expect(res.body.message).not.toMatch(/2,000/)
        expect(res.body.message).not.toMatch(/pinned queries at a time/i)
    }, 30000)

    it('still rejects more than 2,000 pinned queries with the count-limit error', async () => {
        const pins = Array.from({ length: 2001 }, (_, i) =>
            makePin({
                id: `count-${i + 1}`,
                name: `pq_count_${i + 1}`,
                purpose: `Count pin ${i + 1}`,
                sql: `SELECT ${i + 1} AS val LIMIT 1`
            })
        )
        flowNodesData = [makeNode('pg-1', pins)]
        const body = {
            mode: 'all',
            nodes: [{ nodeId: 'pg-1', credential: 'cred-1', inputs: flowNodesData[0].data.inputs }]
        }
        expect(Buffer.byteLength(JSON.stringify(body), 'utf8')).toBeLessThan(25 * 1024 * 1024)

        const res = await request(buildApp(signedInUser())).post(`/api/v1/pinned-queries/${FLOW}/test-all`).send(body)
        expect(res.status).toBe(422)
        expect(res.body.message).toMatch(/Too many pinned queries in one run \(maximum 2000\)/)
        expect(res.body.message).not.toMatch(/too large/i)
        expect(res.body.message).not.toMatch(/25 MB/i)
    }, 30000)
})

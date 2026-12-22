import express from 'express'
import http from 'http'
import { createQueryLabSuggestionsRouter, requireInteractiveQueryLabUser } from './suggestions'
import { sanitizeLoggedObject, suppressLoggedRequestBody } from '../../utils/logger'
import { InMemorySuggestionLimiter, StoredHarnessRecord, SuggestionDeps } from '../../services/query-lab/suggestions'

const VALID_LLM = {
    provider: 'chatOpenAI',
    model: 'gpt-4o-mini',
    credentialId: 'llm-cred-1',
    temperature: 0
}

const FAKE_COMPONENT_NODES = {
    chatOpenAI: {
        category: 'Chat Models',
        filePath: '/unused',
        credential: { credentialNames: ['openAIApi'] },
        inputs: [
            { name: 'modelName', type: 'string' },
            { name: 'temperature', type: 'number' }
        ]
    }
}

function makeHarness(): StoredHarnessRecord {
    return {
        id: 'flow-1',
        type: 'HARNESS',
        workspaceId: 'ws-1',
        updatedDate: '2026-12-22T06:00:00.000Z',
        chatbotConfig: JSON.stringify({
            queryLab: { version: 1, enabled: true, llm: VALID_LLM, revision: 1 }
        }),
        flowData: JSON.stringify({
            nodes: [
                { id: 'pg-1', data: { name: 'postgreSQLMCP', credential: 'pg-cred-1', inputs: {} } },
                {
                    id: 'spec-1',
                    data: {
                        name: 'harnessSpecialist',
                        inputs: { specialistName: 'ZZ-TEST-summary-metrics', instructions: 'Summarize sales.' }
                    }
                }
            ],
            edges: [{ source: 'pg-1', target: 'spec-1' }]
        })
    }
}

function makeDeps(invokeModel?: jest.Mock): SuggestionDeps {
    const flow = makeHarness()
    return {
        getChatflowByIdForWorkspace: async (id, ws) => (id === 'flow-1' && ws === 'ws-1' ? flow : null),
        resolveFlowData: async (f) => ({ flowData: f.flowData || '{}', draftHash: null }),
        hasWorkspacePermissions: async () => true,
        loadCatalogSnapshot: async () => ({
            catalogId: 'cat-1',
            catalogFingerprint: 'fp-1',
            fetchedAt: '2026-12-22T06:00:00.000Z',
            totalRelations: 1,
            relations: [
                {
                    name: '"public"."orders"',
                    schema: 'public',
                    relation: 'orders',
                    kind: 'table',
                    isPartition: false,
                    comment: 'Customer orders',
                    commentTruncated: false,
                    estimatedRows: 100,
                    estimateSource: 'pg_class.reltuples',
                    columnCount: 2,
                    columns: [
                        { name: 'id', ordinal: 1, type: 'bigint', nullable: false, comment: null, commentTruncated: false },
                        { name: 'total', ordinal: 2, type: 'numeric', nullable: false, comment: null, commentTruncated: false }
                    ]
                }
            ]
        }),
        limiter: new InMemorySuggestionLimiter({ perMinuteLimit: 6, maxProcessConcurrent: 4, queueWaitMs: 100 }),
        modelDeps: {
            getWorkspaceContext: async () => ({
                componentNodes: FAKE_COMPONENT_NODES as any,
                flowOptions: { workspaceId: 'ws-1' }
            }),
            assertCredentialInWorkspace: async () => {},
            getWorkspaceCredentials: async () => [{ id: 'llm-cred-1', credentialName: 'openAIApi' }],
            invokeModel:
                invokeModel ??
                jest.fn(async () => ({
                    text: JSON.stringify({
                        suggestions: [
                            {
                                relationName: '"public"."orders"',
                                rationale: 'Stores order totals.',
                                confidence: 0.9,
                                citations: [{ relationName: '"public"."orders"', columns: ['id', 'total'] }]
                            }
                        ],
                        starterQuestions: ['What is total order volume?']
                    }),
                    usage: { inputTokens: 120, outputTokens: 40 }
                }))
        }
    }
}

async function startServer(app: express.Express): Promise<{ url: string; close: () => Promise<void> }> {
    const server = http.createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    return {
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
    }
}

describe('Query Lab suggestions Express route & controller', () => {
    const validPayload = {
        nodeId: 'pg-1',
        credentialId: 'pg-cred-1',
        specialistNodeId: 'spec-1',
        catalogId: 'cat-1',
        configRevision: 1,
        purpose: 'question',
        question: 'Which table has order totals?'
    }

    test('returns 401 when unauthenticated and 403 for API-key callers', async () => {
        const app = express()
        app.use((req: any, _res, next) => {
            if (req.headers['x-test-auth'] === 'apikey') {
                req.apiKey = { id: 'key-1' }
                req.user = { id: 'u1', activeWorkspaceId: 'ws-1' }
            }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(),
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const unauth = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validPayload)
            })
            expect(unauth.status).toBe(401)

            const apiKey = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-test-auth': 'apikey' },
                body: JSON.stringify(validPayload)
            })
            expect(apiKey.status).toBe(403)
            const body = await apiKey.json()
            expect(body.code).toBe('QL_FORBIDDEN')
            expect(body.message).toBe('Sign in to use Query Lab.')
        } finally {
            await srv.close()
        }
    })

    test('returns 200 SuggestionResult on valid authenticated request', async () => {
        const app = express()
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1' }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(),
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const res = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validPayload)
            })
            expect(res.status).toBe(200)
            const data = await res.json()
            expect(data.suggestions).toHaveLength(1)
            expect(data.suggestions[0].relation.name).toBe('"public"."orders"')
            expect(data.model).toEqual({ provider: 'chatOpenAI', model: 'gpt-4o-mini' })
        } finally {
            await srv.close()
        }
    })

    test('rejects forbidden secret keys at any depth with 400 QL_BAD_REQUEST and never leaks secrets into response or logs', async () => {
        const syntheticKey = 'zz-synthetic-SYNTHETIC-QL-PR2-SECRET-KEY-987654'
        const loggedSummaries: any[] = []

        const app = express()
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1' }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(),
                logger: { error: (s) => loggedSummaries.push(s) },
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const res = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    ...validPayload,
                    apiKey: syntheticKey,
                    nested: { plainDataObj: { openAIApiKey: syntheticKey } }
                })
            })
            expect(res.status).toBe(400)
            const text = await res.text()
            expect(text).not.toContain(syntheticKey)
            const parsed = JSON.parse(text)
            expect(parsed.code).toBe('QL_BAD_REQUEST')
            expect(parsed.fields.length).toBeGreaterThan(0)
            expect(JSON.stringify(loggedSummaries)).not.toContain(syntheticKey)
        } finally {
            await srv.close()
        }
    })

    test('sanitizes secret-bearing provider exceptions and returns fixed 502 QL_MODEL_UNAVAILABLE with zero leakage in response or logs', async () => {
        const syntheticProviderSecret = 'zz-synthetic-PROVIDER-EXCEPTION-SECRET-444555'
        const loggedSummaries: any[] = []

        const failingInvoke = jest.fn(async () => {
            throw new Error(`Upstream failure: Bearer ${syntheticProviderSecret} at https://internal.invalid/v1`)
        })

        const app = express()
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1' }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(failingInvoke),
                logger: { error: (s) => loggedSummaries.push(s) },
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const res = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validPayload)
            })
            expect(res.status).toBe(502)
            const text = await res.text()
            expect(text).not.toContain(syntheticProviderSecret)
            expect(text).not.toContain('internal.invalid')
            const parsed = JSON.parse(text)
            expect(parsed.code).toBe('QL_MODEL_UNAVAILABLE')
            expect(parsed.retryable).toBe(true)
            expect(loggedSummaries).toHaveLength(1)
            expect(loggedSummaries[0].code).toBe('QL_MODEL_UNAVAILABLE')
            expect(JSON.stringify(loggedSummaries)).not.toContain(syntheticProviderSecret)
        } finally {
            await srv.close()
        }
    })

    test('rejects Cuttlely user.apiKeyId sessions with 403 QL_FORBIDDEN', async () => {
        const app = express()
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1', apiKeyId: 'key-123' }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(),
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const res = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(validPayload)
            })
            expect(res.status).toBe(403)
            const data = await res.json()
            expect(data.code).toBe('QL_FORBIDDEN')
        } finally {
            await srv.close()
        }
    })

    test('suppresses suggestion request bodies and keeps synthetic secrets out of debug/error logs across success, refusal, and error paths', async () => {
        const syntheticSecret = 'zz-synthetic-zz-synthetic-suggestion-debug-secret-777'
        const requestLogs: string[] = []
        const errorLogs: string[] = []

        const simulateDebugLogger = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
            const url = req.originalUrl || req.url
            const body = suppressLoggedRequestBody(req.method, url) ? '[redacted]' : sanitizeLoggedObject(req.body)
            requestLogs.push(JSON.stringify({ method: req.method, url, body }))
            next()
        }

        const app = express()
        app.use(express.json())
        app.use(simulateDebugLogger)
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1' }
            next()
        })

        let mode: 'success' | 'error' = 'success'
        const invoke = jest.fn(async () => {
            if (mode === 'error') {
                const err: any = new Error(`Upstream failure using ${syntheticSecret}`)
                err.config = { apiKey: syntheticSecret }
                err.config.self = err.config
                throw err
            }
            return {
                text: JSON.stringify({
                    suggestions: [
                        {
                            relationName: 'public.orders',
                            rationale: 'Contains order totals.',
                            confidence: 0.9,
                            citations: [{ relationName: 'public.orders', columns: ['id'] }]
                        }
                    ],
                    starterQuestions: ['Total orders?']
                }),
                usage: { inputTokens: 100, outputTokens: 40 }
            }
        })

        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(invoke),
                logger: { error: (summary) => errorLogs.push(JSON.stringify(sanitizeLoggedObject(summary, new WeakSet(), false))) },
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            // 1. Success path with synthetic secret in question body
            const okRes = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...validPayload, question: `Show orders for ${syntheticSecret}` })
            })
            expect(okRes.status).toBe(200)

            // 2. Refusal path (invalid purpose) with synthetic secret in payload
            const badRes = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...validPayload, purpose: 'invalid', apiKey: syntheticSecret })
            })
            expect(badRes.status).toBe(400)

            // 3. Provider error path throwing secret-bearing circular exception
            mode = 'error'
            const errRes = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...validPayload, question: `Trigger error ${syntheticSecret}` })
            })
            expect(errRes.status).toBe(502)

            expect(requestLogs.length).toBe(3)
            expect(errorLogs.length).toBeGreaterThanOrEqual(2)
            expect(requestLogs.join('\n')).not.toContain(syntheticSecret)
            expect(errorLogs.join('\n')).not.toContain(syntheticSecret)
        } finally {
            await srv.close()
        }
    })

    test('returns 400 QL_BAD_REQUEST on malformed JSON', async () => {
        const app = express()
        app.use((req: any, _res, next) => {
            req.user = { id: 'user-1', activeWorkspaceId: 'ws-1' }
            next()
        })
        app.use(
            '/api/v1/query-lab',
            createQueryLabSuggestionsRouter({
                deps: makeDeps(),
                authMiddleware: [requireInteractiveQueryLabUser]
            })
        )
        const srv = await startServer(app)
        try {
            const res = await fetch(`${srv.url}/api/v1/query-lab/flow-1/suggestions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{bad json'
            })
            expect(res.status).toBe(400)
            const data = await res.json()
            expect(data.code).toBe('QL_BAD_REQUEST')
        } finally {
            await srv.close()
        }
    })
})

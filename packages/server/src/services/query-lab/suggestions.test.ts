import {
    InMemorySuggestionLimiter,
    StoredHarnessRecord,
    SuggestionActor,
    SuggestionAuditEvent,
    SuggestionDeps,
    suggestQueryLabRelations,
    testQueryLabModelInvocation
} from './suggestions'
import { CatalogSnapshot, QueryLabError } from './suggestionTypes'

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

function makeFlowData(specialistName = 'ZZ-TEST-summary-metrics', instructions = 'Summarize regional sales metrics.') {
    return JSON.stringify({
        nodes: [
            {
                id: 'pg-node-1',
                data: {
                    name: 'postgreSQLMCP',
                    credential: 'pg-cred-1',
                    inputs: {
                        FLOWISE_CREDENTIAL_ID: 'pg-cred-1',
                        analystRelations: ['"analytics"."daily_sales_mv"']
                    }
                }
            },
            {
                id: 'spec-node-1',
                data: {
                    name: 'harnessSpecialist',
                    inputs: {
                        specialistName,
                        routingSummary: 'Handles regional revenue and summary metrics.',
                        instructions
                    }
                }
            }
        ],
        edges: [{ source: 'pg-node-1', target: 'spec-node-1' }]
    })
}

function makeHarness(overrides: Partial<StoredHarnessRecord> = {}): StoredHarnessRecord {
    return {
        id: 'flow-1',
        type: 'HARNESS',
        workspaceId: 'ws-1',
        updatedDate: '2026-12-22T06:00:00.000Z',
        chatbotConfig: JSON.stringify({
            queryLab: {
                version: 1,
                enabled: true,
                llm: VALID_LLM,
                revision: 3
            }
        }),
        flowData: makeFlowData(),
        ...overrides
    }
}

function makeCatalog(): CatalogSnapshot {
    return {
        catalogId: 'cat-1',
        catalogFingerprint: 'fp-abc123',
        fetchedAt: '2026-12-22T06:00:00.000Z',
        totalRelations: 2,
        relations: [
            {
                name: '"analytics"."daily_sales_mv"',
                schema: 'analytics',
                relation: 'daily_sales_mv',
                kind: 'materialized_view',
                isPartition: false,
                comment: 'Daily regional sales summary',
                commentTruncated: false,
                estimatedRows: 500,
                estimateSource: 'pg_class.reltuples',
                columnCount: 3,
                columns: [
                    { name: 'day', ordinal: 1, type: 'date', nullable: false, comment: null, commentTruncated: false },
                    { name: 'region', ordinal: 2, type: 'text', nullable: false, comment: null, commentTruncated: false },
                    { name: 'revenue', ordinal: 3, type: 'numeric', nullable: false, comment: null, commentTruncated: false }
                ]
            },
            {
                name: '"public"."risk_events"',
                schema: 'public',
                relation: 'risk_events',
                kind: 'table',
                isPartition: false,
                comment: 'Operational risk incidents',
                commentTruncated: false,
                estimatedRows: 1200,
                estimateSource: 'pg_class.reltuples',
                columnCount: 2,
                columns: [
                    { name: 'event_id', ordinal: 1, type: 'bigint', nullable: false, comment: null, commentTruncated: false },
                    { name: 'severity', ordinal: 2, type: 'text', nullable: false, comment: null, commentTruncated: false }
                ]
            }
        ]
    }
}

const DEFAULT_ACTOR: SuggestionActor = {
    userId: 'user-1',
    workspaceId: 'ws-1',
    organizationId: 'org-1'
}

const DEFAULT_BODY = {
    nodeId: 'pg-node-1',
    credentialId: 'pg-cred-1',
    specialistNodeId: 'spec-node-1',
    catalogId: 'cat-1',
    configRevision: 3,
    purpose: 'question' as const,
    question: 'Which tables track daily regional revenue?'
}

function makeDeps(overrides: Partial<SuggestionDeps> = {}): {
    deps: SuggestionDeps
    audits: SuggestionAuditEvent[]
    invokeMock: jest.Mock
} {
    const audits: SuggestionAuditEvent[] = []
    const invokeMock = jest.fn(async () => ({
        text: JSON.stringify({
            suggestions: [
                {
                    relationName: '"analytics"."daily_sales_mv"',
                    rationale: 'Provides daily regional revenue metrics.',
                    confidence: 0.91,
                    citations: [{ relationName: '"analytics"."daily_sales_mv"', columns: ['day', 'region', 'revenue'] }]
                }
            ],
            starterQuestions: ['What was total revenue by region last week?']
        }),
        usage: { inputTokens: 410, outputTokens: 95 }
    }))

    const flow = makeHarness()
    const deps: SuggestionDeps = {
        getChatflowByIdForWorkspace: async () => flow,
        resolveFlowData: async (f) => ({ flowData: f.flowData || '{}', draftHash: null }),
        hasWorkspacePermissions: async () => true,
        loadCatalogSnapshot: async () => makeCatalog(),
        limiter: new InMemorySuggestionLimiter({ perMinuteLimit: 6, maxProcessConcurrent: 4, queueWaitMs: 100 }),
        onAudit: (ev) => {
            audits.push(ev)
        },
        modelDeps: {
            getWorkspaceContext: async () => ({
                componentNodes: FAKE_COMPONENT_NODES as any,
                flowOptions: { workspaceId: 'ws-1' }
            }),
            assertCredentialInWorkspace: async () => {},
            getWorkspaceCredentials: async () => [{ id: 'llm-cred-1', credentialName: 'openAIApi' }],
            invokeModel: invokeMock
        },
        ...overrides
    }
    return { deps, audits, invokeMock }
}

describe('Query Lab suggestQueryLabRelations service', () => {
    test('returns verified suggestions with measured usage, inputRevision, and secret-free audit events', async () => {
        const { deps, audits, invokeMock } = makeDeps()
        const result = await suggestQueryLabRelations({
            chatflowId: 'flow-1',
            actor: DEFAULT_ACTOR,
            body: DEFAULT_BODY,
            deps
        })

        expect(invokeMock).toHaveBeenCalledTimes(1)
        expect(result.catalogId).toBe('cat-1')
        expect(result.catalogFingerprint).toBe('fp-abc123')
        expect(result.configRevision).toBe(3)
        expect(result.inputRevision).toMatch(/^[a-f0-9]{24}$/)
        expect(result.suggestions).toHaveLength(1)
        expect(result.suggestions[0].relation.name).toBe('"analytics"."daily_sales_mv"')
        expect(result.suggestions[0].relation.kind).toBe('materialized_view')
        expect(result.model).toEqual({ provider: 'chatOpenAI', model: 'gpt-4o-mini' })
        expect(result.usage.inputTokens).toBe(410)
        expect(result.usage.outputTokens).toBe(95)
        expect(result.usage.estimatedInputTokens).toBeGreaterThan(0)
        expect(result.catalogCoverage).toEqual({ candidates: 2, total: 2, omitted: 0 })

        // Audit records contain only safe IDs/counts/timings/provider/model — no relation names, comments, or questions
        expect(audits.map((a) => a.action)).toEqual(['suggestion-requested', 'suggestion-completed'])
        const auditJson = JSON.stringify(audits)
        expect(auditJson).not.toContain('daily_sales_mv')
        expect(auditJson).not.toContain('Which tables track')
        expect(auditJson).not.toContain('Daily regional sales')
    })

    test('supports purpose=role reading specialist instructions from authorized graph (ZZ-TEST-detail-risk)', async () => {
        const flow = makeHarness({
            flowData: makeFlowData('ZZ-TEST-detail-risk', 'Analyze operational risk incidents and severity trends.')
        })
        const { deps, invokeMock } = makeDeps({
            getChatflowByIdForWorkspace: async () => flow
        })
        invokeMock.mockResolvedValueOnce({
            text: JSON.stringify({
                suggestions: [
                    {
                        relationName: '"public"."risk_events"',
                        rationale: 'Tracks operational risk incidents and severity.',
                        confidence: 0.88,
                        citations: [{ relationName: '"public"."risk_events"', columns: ['event_id', 'severity'] }]
                    }
                ],
                starterQuestions: ['How many high-severity risk events occurred this month?']
            }),
            usage: { inputTokens: null, outputTokens: null }
        })

        const result = await suggestQueryLabRelations({
            chatflowId: 'flow-1',
            actor: DEFAULT_ACTOR,
            body: {
                nodeId: 'pg-node-1',
                credentialId: 'pg-cred-1',
                specialistNodeId: 'spec-node-1',
                catalogId: 'cat-1',
                configRevision: 3,
                purpose: 'role'
            },
            deps
        })

        expect(result.suggestions).toHaveLength(1)
        expect(result.suggestions[0].relation.name).toBe('"public"."risk_events"')
        // Honest null measured usage when provider omits token counts
        expect(result.usage.inputTokens).toBeNull()
        expect(result.usage.outputTokens).toBeNull()
        expect(result.usage.estimatedInputTokens).toBeGreaterThan(0)
    })

    test('enforces strict two-part gate: refuses missing block, enabled=false, incomplete llm, and mismatched revision', async () => {
        // Missing block -> 404 QL_DISABLED
        const { deps: noBlockDeps, invokeMock: m1 } = makeDeps({
            getChatflowByIdForWorkspace: async () => makeHarness({ chatbotConfig: '{}' })
        })
        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: noBlockDeps })
        ).rejects.toMatchObject({ statusCode: 404, code: 'QL_DISABLED' })
        expect(m1).not.toHaveBeenCalled()

        // enabled: false -> 404 QL_DISABLED
        const { deps: disabledDeps, invokeMock: m2 } = makeDeps({
            getChatflowByIdForWorkspace: async () =>
                makeHarness({
                    chatbotConfig: JSON.stringify({ queryLab: { version: 1, enabled: false, llm: VALID_LLM, revision: 3 } })
                })
        })
        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: disabledDeps })
        ).rejects.toMatchObject({ statusCode: 404, code: 'QL_DISABLED' })
        expect(m2).not.toHaveBeenCalled()

        // enabled: true but incomplete llm -> 422 QL_CONFIG_INCOMPLETE
        const { deps: incompleteDeps, invokeMock: m3 } = makeDeps({
            getChatflowByIdForWorkspace: async () =>
                makeHarness({
                    chatbotConfig: JSON.stringify({
                        queryLab: { version: 1, enabled: true, llm: { provider: 'chatOpenAI' }, revision: 3 }
                    })
                })
        })
        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: incompleteDeps })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_CONFIG_INCOMPLETE' })
        expect(m3).not.toHaveBeenCalled()

        // configRevision mismatch -> 409 QL_CONFIG_CHANGED
        const { deps: staleRevDeps, invokeMock: m4 } = makeDeps()
        await expect(
            suggestQueryLabRelations({
                chatflowId: 'flow-1',
                actor: DEFAULT_ACTOR,
                body: { ...DEFAULT_BODY, configRevision: 2 },
                deps: staleRevDeps
            })
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CONFIG_CHANGED' })
        expect(m4).not.toHaveBeenCalled()
    })

    test('rechecks config, permissions, and credential at response time and refuses if revoked mid-call', async () => {
        let calls = 0
        const { deps } = makeDeps({
            getChatflowByIdForWorkspace: async () => {
                calls += 1
                if (calls === 1) return makeHarness()
                // Disabled mid-call!
                return makeHarness({
                    chatbotConfig: JSON.stringify({ queryLab: { version: 1, enabled: false, llm: VALID_LLM, revision: 4 } })
                })
            }
        })

        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })
        ).rejects.toMatchObject({ statusCode: 404, code: 'QL_DISABLED' })

        // Credential revoked mid-call!
        let credChecks = 0
        const { deps: credRevokedDeps } = makeDeps({
            modelDeps: {
                getWorkspaceContext: async () => ({
                    componentNodes: FAKE_COMPONENT_NODES as any,
                    flowOptions: { workspaceId: 'ws-1' }
                }),
                assertCredentialInWorkspace: async () => {
                    credChecks += 1
                    if (credChecks >= 2) throw new Error('revoked')
                },
                getWorkspaceCredentials: async () => [{ id: 'llm-cred-1', credentialName: 'openAIApi' }],
                invokeModel: async () => ({
                    text: JSON.stringify({ suggestions: [], starterQuestions: [] }),
                    usage: { inputTokens: 10, outputTokens: 5 }
                })
            }
        })
        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: credRevokedDeps })
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CREDENTIAL_CHANGED' })
    })

    test('returns 504 QL_MODEL_TIMEOUT on timeout/abort with zero automatic retries', async () => {
        const { deps, invokeMock } = makeDeps({
            timeoutMs: 50
        })
        invokeMock.mockImplementationOnce(async () => {
            const err = new Error('timed out')
            err.name = 'TimeoutError'
            throw err
        })

        await expect(
            suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })
        ).rejects.toMatchObject({ statusCode: 504, code: 'QL_MODEL_TIMEOUT', retryable: true })
        expect(invokeMock).toHaveBeenCalledTimes(1)
    })

    test('enforces rate limit (429 QL_RATE_LIMIT) and concurrency cap (503 QL_BUSY) with Retry-After', async () => {
        const limiter = new InMemorySuggestionLimiter({ perMinuteLimit: 2, maxProcessConcurrent: 1, queueWaitMs: 60 })
        const { deps } = makeDeps({ limiter })

        await suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })
        await suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })

        let rateErr: unknown
        try {
            await suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })
        } catch (err) {
            rateErr = err
        }
        expect(rateErr).toBeInstanceOf(QueryLabError)
        expect((rateErr as QueryLabError).statusCode).toBe(429)
        expect((rateErr as QueryLabError).code).toBe('QL_RATE_LIMIT')
        expect((rateErr as QueryLabError).retryAfterSeconds).toBeGreaterThanOrEqual(1)

        // Concurrency cap: hold 1 slot and try a second concurrent call -> 503 QL_BUSY
        const busyLimiter = new InMemorySuggestionLimiter({ perMinuteLimit: 6, maxProcessConcurrent: 1, queueWaitMs: 60 })
        let releaseFirst!: () => void
        const firstStarted = new Promise<void>((r) => {
            releaseFirst = r
        })
        let finishModel!: () => void
        const holdModel = new Promise<void>((r) => {
            finishModel = r
        })

        const { deps: busyDeps, invokeMock: busyInvoke } = makeDeps({ limiter: busyLimiter })
        busyInvoke.mockImplementationOnce(async () => {
            releaseFirst()
            await holdModel
            return {
                text: JSON.stringify({ suggestions: [], starterQuestions: [] }),
                usage: { inputTokens: 10, outputTokens: 2 }
            }
        })

        const p1 = suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: busyDeps })
        await firstStarted

        let busyErr: unknown
        try {
            await suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps: busyDeps })
        } catch (err) {
            busyErr = err
        } finally {
            finishModel()
            await p1
        }
        expect(busyErr).toBeInstanceOf(QueryLabError)
        expect((busyErr as QueryLabError).statusCode).toBe(503)
        expect((busyErr as QueryLabError).code).toBe('QL_BUSY')
        expect((busyErr as QueryLabError).retryAfterSeconds).toBeGreaterThanOrEqual(1)
    })

    test('testQueryLabModelInvocation validates exact {"ok":true} response and rejects invalid output', async () => {
        const baseModelDeps = {
            getWorkspaceContext: async () => ({
                componentNodes: FAKE_COMPONENT_NODES as any,
                flowOptions: { workspaceId: 'ws-1' }
            }),
            assertCredentialInWorkspace: async () => {},
            getWorkspaceCredentials: async () => [{ id: 'llm-cred-1', credentialName: 'openAIApi' }]
        }

        const okRes = await testQueryLabModelInvocation({
            llm: VALID_LLM,
            workspaceId: 'ws-1',
            deps: {
                ...baseModelDeps,
                invokeModel: async () => ({ text: '{"ok":true}', usage: { inputTokens: 5, outputTokens: 3 } })
            }
        })
        expect(okRes).toEqual({ ok: true })

        await expect(
            testQueryLabModelInvocation({
                llm: VALID_LLM,
                workspaceId: 'ws-1',
                deps: {
                    ...baseModelDeps,
                    invokeModel: async () => ({ text: '{"ok":false}', usage: { inputTokens: 5, outputTokens: 3 } })
                }
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_OUTPUT_INVALID' })
    })
})

const mockPreferences = jest.fn()
jest.mock('../harnesses', () => ({ loadHarness: async () => ({ dashStore: () => ({ designerSettings: mockPreferences }) }) }))
test('resolves the opted-in workspace assistant twice, never leaking its reference and dropping responses after rotation', async () => {
    const flow = makeHarness({
        chatbotConfig: JSON.stringify({ queryLab: { version: 1, enabled: true, workspaceModel: true, revision: 3 } })
    })
    const { deps, invokeMock } = makeDeps({ getChatflowByIdForWorkspace: async () => flow })
    const suggest = () => suggestQueryLabRelations({ chatflowId: 'flow-1', actor: DEFAULT_ACTOR, body: DEFAULT_BODY, deps })
    mockPreferences.mockResolvedValue({ queryLabModel: VALID_LLM })
    const result = await suggest()
    expect(invokeMock).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result)).not.toContain(VALID_LLM.credentialId)
    expect(mockPreferences.mock.calls).toEqual([['ws-1'], ['ws-1']])
    mockPreferences
        .mockResolvedValueOnce({ queryLabModel: VALID_LLM })
        .mockResolvedValueOnce({ queryLabModel: { ...VALID_LLM, model: 'changed' } })
    await expect(suggest()).rejects.toMatchObject({ code: 'QL_CONFIG_CHANGED' })
    mockPreferences.mockResolvedValueOnce({})
    await expect(suggest()).rejects.toMatchObject({ code: 'QL_CONFIG_INCOMPLETE' })
    expect(invokeMock).toHaveBeenCalledTimes(2)
})

import { adapterForNode } from './catalogAdapter'
import crypto from 'crypto'
import {
    CatalogSnapshot,
    QueryLabError,
    QueryLabLlm,
    QueryLabSettingsV1,
    queryLabVisible,
    SuggestionRequest,
    SuggestionResult,
    validateSuggestionRequest
} from './suggestionTypes'
import { buildSuggestionPrompt, parseAndValidateSuggestionOutput } from './promptDefense'
import {
    DEFAULT_MODEL_TIMEOUT_MS,
    invokeQueryLabModel,
    ModelAdapterDeps,
    resolveModelContextTokens,
    validateQueryLabLlm
} from './modelAdapter'

export interface SuggestionActor {
    userId: string
    workspaceId: string
    organizationId?: string
}

export interface StoredHarnessRecord {
    id: string
    type: string
    workspaceId: string
    chatbotConfig?: string | null
    flowData?: string | null
    updatedDate?: Date | string
}

export interface SuggestionAuditEvent {
    action: 'suggestion-requested' | 'suggestion-completed' | 'suggestion-refused'
    chatflowId: string
    nodeId: string
    specialistNodeId: string
    organizationId?: string
    workspaceId: string
    userId: string
    provider?: string
    model?: string
    configRevision?: number
    catalogFingerprint?: string
    candidateCount?: number
    suggestionCount?: number
    rejectedCount?: number
    durationMs?: number
    reasonCode?: string
}

export interface SuggestionLease {
    release: () => Promise<void> | void
}

export interface SuggestionLimiter {
    acquire: (input: { workspaceId: string; actorKey: string; chatflowId: string; requestId: string }) => Promise<SuggestionLease>
}

export interface SuggestionDeps {
    getChatflowByIdForWorkspace: (chatflowId: string, workspaceId: string) => Promise<StoredHarnessRecord | null>
    resolveFlowData: (flow: StoredHarnessRecord) => Promise<{ flowData: string; draftHash: string | null }>
    hasWorkspacePermissions: (actor: SuggestionActor, flow: StoredHarnessRecord) => Promise<boolean>
    loadCatalogSnapshot: (input: {
        chatflowId: string
        workspaceId: string
        nodeId: string
        credentialId: string
        catalogId: string
        requestId: string
    }) => Promise<CatalogSnapshot | null>
    limiter?: SuggestionLimiter
    modelDeps?: Partial<ModelAdapterDeps>
    onAudit?: (event: SuggestionAuditEvent) => Promise<void> | void
    timeoutMs?: number
    modelContextTokens?: number
}

/**
 * Default single-process rate & concurrency limiter matching §5.7:
 * - 6 requests / minute per authenticated actor+workspace
 * - 1 concurrent model call per actor+harness
 * - 4 concurrent model calls per process
 * - 2-second bounded queue wait -> 503 QL_BUSY with Retry-After
 * Replicated deployments swap in PR 1's PostgreSQL query_lab_lease + ql_model limiter via deps.limiter.
 */
export class InMemorySuggestionLimiter implements SuggestionLimiter {
    private readonly perMinuteLimit: number
    private readonly maxProcessConcurrent: number
    private readonly queueWaitMs: number
    private readonly windows = new Map<string, { minute: number; count: number }>()
    private readonly activePerActorHarness = new Set<string>()
    private activeProcess = 0

    constructor(options: { perMinuteLimit?: number; maxProcessConcurrent?: number; queueWaitMs?: number } = {}) {
        this.perMinuteLimit = options.perMinuteLimit ?? 6
        this.maxProcessConcurrent = options.maxProcessConcurrent ?? 4
        this.queueWaitMs = options.queueWaitMs ?? 2_000
    }

    async acquire(input: { workspaceId: string; actorKey: string; chatflowId: string; requestId: string }): Promise<SuggestionLease> {
        const now = Date.now()
        const currentMinute = Math.floor(now / 60_000)
        const rateKey = `${input.workspaceId}:${input.actorKey}`
        const entry = this.windows.get(rateKey)
        if (!entry || entry.minute !== currentMinute) {
            this.windows.set(rateKey, { minute: currentMinute, count: 1 })
        } else if (entry.count >= this.perMinuteLimit) {
            const resetSeconds = Math.max(1, Math.ceil(((currentMinute + 1) * 60_000 - now) / 1000))
            throw new QueryLabError(429, 'QL_RATE_LIMIT', 'Too many Query Lab model requests. Wait before trying again.', {
                requestId: input.requestId,
                retryable: true,
                retryAfterSeconds: resetSeconds
            })
        } else {
            entry.count += 1
        }

        const slotKey = `${input.workspaceId}:${input.actorKey}:${input.chatflowId}`
        const deadline = Date.now() + this.queueWaitMs

        while (this.activePerActorHarness.has(slotKey) || this.activeProcess >= this.maxProcessConcurrent) {
            if (Date.now() >= deadline) {
                throw new QueryLabError(503, 'QL_BUSY', 'Another Query Lab model request is already in progress. Retry shortly.', {
                    requestId: input.requestId,
                    retryable: true,
                    retryAfterSeconds: 3
                })
            }
            await new Promise((resolve) => setTimeout(resolve, 25))
        }

        this.activePerActorHarness.add(slotKey)
        this.activeProcess += 1
        let released = false

        return {
            release: () => {
                if (released) return
                released = true
                this.activePerActorHarness.delete(slotKey)
                this.activeProcess = Math.max(0, this.activeProcess - 1)
            }
        }
    }
}

const defaultLimiter = new InMemorySuggestionLimiter()

function parseQueryLabSettings(chatbotConfig: string | null | undefined): QueryLabSettingsV1 | null {
    if (!chatbotConfig || typeof chatbotConfig !== 'string') return null
    try {
        const parsed = JSON.parse(chatbotConfig)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        return (parsed as Record<string, unknown>).queryLab as QueryLabSettingsV1 | null
    } catch {
        return null
    }
}

async function assertEnabledSettings(
    flow: StoredHarnessRecord,
    expectedRevision: number,
    requestId: string
): Promise<QueryLabSettingsV1 & { llm: QueryLabLlm }> {
    if (flow.type !== 'HARNESS') {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.', { requestId })
    }
    const settings = parseQueryLabSettings(flow.chatbotConfig)
    if (!settings || settings.version !== 1 || settings.enabled !== true) {
        throw new QueryLabError(404, 'QL_DISABLED', 'Query Lab is not enabled for this harness.', { requestId })
    }
    const llm = await (await import('./workspaceModel')).resolveLabModel(settings, flow.workspaceId).catch(() => {
        throw new QueryLabError(
            422,
            'QL_CONFIG_INCOMPLETE',
            'The workspace assistant is unavailable. Ask the owner to review Query Lab in Server Settings.',
            { requestId }
        )
    })
    const resolved = { ...settings, llm }
    if (!queryLabVisible(flow.type, resolved)) {
        throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Query Lab model configuration is incomplete.', { requestId })
    }
    if (settings.revision !== expectedRevision) {
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Query Lab configuration changed. Reload and try again.', {
            requestId,
            retryable: false
        })
    }
    return resolved
}

interface ParsedGraphContext {
    specialistName: string | undefined
    roleText: string
    selectedRelationNames: string[]
    graphHash: string
}

function inspectAuthorizedGraph(input: {
    flowDataRaw: string
    nodeId: string
    credentialId: string
    specialistNodeId: string
    requestId: string
}): ParsedGraphContext {
    let graph: { nodes?: any[]; edges?: any[] }
    try {
        graph = JSON.parse(input.flowDataRaw || '{}')
    } catch {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Canvas graph is not valid JSON.', { requestId: input.requestId })
    }
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
    const edges = Array.isArray(graph?.edges) ? graph.edges : []

    const pgNode = nodes.find((n) => n?.id === input.nodeId)
    if (!pgNode || !adapterForNode(pgNode?.data?.name)) {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'Query Lab node not found on this harness.', {
            requestId: input.requestId
        })
    }

    const effectiveCredential = pgNode?.data?.credential || pgNode?.data?.inputs?.FLOWISE_CREDENTIAL_ID
    if (effectiveCredential !== input.credentialId) {
        throw new QueryLabError(409, 'QL_CREDENTIAL_CHANGED', 'Node credential does not match the requested credential.', {
            requestId: input.requestId
        })
    }

    const specialistNode = nodes.find((n) => n?.id === input.specialistNodeId)
    if (!specialistNode || specialistNode?.data?.name !== 'harnessSpecialist') {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'Specialist node not found on this harness.', {
            requestId: input.requestId
        })
    }

    const connected = edges.some(
        (e) =>
            (e?.source === input.nodeId && e?.target === input.specialistNodeId) ||
            (e?.source === input.specialistNodeId && e?.target === input.nodeId)
    )
    if (!connected) {
        throw new QueryLabError(409, 'QL_GRAPH_CHANGED', 'The specialist is not connected to the specified Query Lab node.', {
            requestId: input.requestId
        })
    }

    const inputs = specialistNode?.data?.inputs || {}
    const specialistName =
        typeof inputs.specialistName === 'string' && inputs.specialistName.trim() ? inputs.specialistName.trim() : undefined
    const routingSummary = typeof inputs.routingSummary === 'string' ? inputs.routingSummary.trim() : ''
    const instructions = typeof inputs.instructions === 'string' ? inputs.instructions.trim() : ''
    const roleParts = [
        specialistName ? `Specialist: ${specialistName}` : '',
        routingSummary ? `Routing summary: ${routingSummary}` : '',
        instructions ? `Instructions: ${instructions}` : ''
    ].filter(Boolean)

    // Collect already-selected relations as context (from managed binding or node analystRelations).
    const selectedSet = new Set<string>()
    const bindings = specialistNode?.data?.queryLab?.bindings
    if (Array.isArray(bindings)) {
        for (const b of bindings) {
            if (b?.postgresNodeId === input.nodeId && Array.isArray(b.relations)) {
                for (const rel of b.relations) {
                    if (typeof rel?.name === 'string' && rel.name) selectedSet.add(rel.name)
                }
            }
        }
    }
    const rawRelations = pgNode?.data?.inputs?.analystRelations
    if (Array.isArray(rawRelations)) {
        for (const r of rawRelations) {
            if (typeof r === 'string' && r.trim()) selectedSet.add(r.trim())
        }
    }

    const graphHash = crypto
        .createHash('sha256')
        .update(input.flowDataRaw || '')
        .digest('hex')
        .slice(0, 16)

    return {
        specialistName,
        roleText: roleParts.join('\n'),
        selectedRelationNames: Array.from(selectedSet),
        graphHash
    }
}

async function emitAuditBestEffort(onAudit: SuggestionDeps['onAudit'], event: SuggestionAuditEvent): Promise<void> {
    if (!onAudit) return
    try {
        await onAudit(event)
    } catch {
        // Best-effort audit per §5.7; never turn a valid response into a failure.
    }
}

/**
 * Full 10-step Query Lab LLM suggestion pipeline (§5.6).
 * Read-only: never mutates graph, mappings, checkboxes, pins, analystRelations, or credentials.
 */
export async function suggestQueryLabRelations(input: {
    chatflowId: string
    actor: SuggestionActor
    body: unknown
    deps: SuggestionDeps
    signal?: AbortSignal
    requestId?: string
}): Promise<SuggestionResult> {
    const requestId = input.requestId || crypto.randomUUID()
    const startedAt = Date.now()

    if (!input.actor?.userId || !input.actor?.workspaceId) {
        throw new QueryLabError(403, 'QL_FORBIDDEN', 'Sign in to use Query Lab.', { requestId })
    }

    const req: SuggestionRequest = validateSuggestionRequest(input.body, requestId)

    const flow = await input.deps.getChatflowByIdForWorkspace(input.chatflowId, input.actor.workspaceId)
    if (!flow || flow.workspaceId !== input.actor.workspaceId || flow.type !== 'HARNESS') {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.', { requestId })
    }

    const permitted = await input.deps.hasWorkspacePermissions(input.actor, flow)
    if (!permitted) {
        throw new QueryLabError(403, 'QL_FORBIDDEN', 'Missing permissions to use Query Lab on this harness.', { requestId })
    }

    const settings = await assertEnabledSettings(flow, req.configRevision, requestId)

    // Verify graph base when canvas overlay is supplied.
    const stored = await input.deps.resolveFlowData(flow)
    if (req.canvas) {
        const liveInstant = flow.updatedDate ? new Date(flow.updatedDate) : null
        const liveUpdatedIso =
            liveInstant && !Number.isNaN(liveInstant.getTime()) ? liveInstant.toISOString() : String(flow.updatedDate || '')
        if (
            req.canvas.base.expectedDraftHash !== stored.draftHash ||
            (liveUpdatedIso && req.canvas.base.expectedLiveUpdatedDate !== liveUpdatedIso)
        ) {
            throw new QueryLabError(
                409,
                'QL_GRAPH_CHANGED',
                'The harness graph changed on the server. Reload before requesting suggestions.',
                {
                    requestId
                }
            )
        }
    }

    const effectiveFlowData = req.canvas ? req.canvas.flowData : stored.flowData
    const graphCtx = inspectAuthorizedGraph({
        flowDataRaw: effectiveFlowData,
        nodeId: req.nodeId,
        credentialId: req.credentialId,
        specialistNodeId: req.specialistNodeId,
        requestId
    })

    if (req.purpose === 'role' && !graphCtx.roleText.trim()) {
        throw new QueryLabError(
            422,
            'QL_CONFIG_INCOMPLETE',
            'The selected specialist has no role instructions or routing summary to base suggestions on.',
            { requestId }
        )
    }

    // Validate registered provider adapter + credential before admission & model call.
    const validatedProvider = await validateQueryLabLlm(settings.llm, input.actor.workspaceId, input.deps.modelDeps, requestId)

    const limiter = input.deps.limiter ?? defaultLimiter
    const lease = await limiter.acquire({
        workspaceId: input.actor.workspaceId,
        actorKey: input.actor.userId,
        chatflowId: input.chatflowId,
        requestId
    })

    await emitAuditBestEffort(input.deps.onAudit, {
        action: 'suggestion-requested',
        chatflowId: input.chatflowId,
        nodeId: req.nodeId,
        specialistNodeId: req.specialistNodeId,
        organizationId: input.actor.organizationId,
        workspaceId: input.actor.workspaceId,
        userId: input.actor.userId,
        provider: settings.llm.provider,
        model: settings.llm.model,
        configRevision: settings.revision
    })

    try {
        // Step 2: Load trusted introspection metadata; never trust caller-supplied catalog.
        const catalog = await input.deps.loadCatalogSnapshot({
            chatflowId: input.chatflowId,
            workspaceId: input.actor.workspaceId,
            nodeId: req.nodeId,
            credentialId: req.credentialId,
            catalogId: req.catalogId,
            requestId
        })
        if (!catalog || catalog.catalogId !== req.catalogId) {
            throw new QueryLabError(
                409,
                'QL_CATALOG_STALE',
                'Catalog snapshot is stale or unavailable. Refresh the catalog and try again.',
                {
                    requestId
                }
            )
        }

        // Steps 3-6: Build deterministic, bounded, prompt-injection-hardened prompt.
        const prompt = buildSuggestionPrompt({
            purpose: req.purpose,
            question: req.question,
            roleText: graphCtx.roleText,
            specialistName: graphCtx.specialistName,
            relations: catalog.relations,
            totalRelations: catalog.totalRelations,
            selectedRelationNames: graphCtx.selectedRelationNames,
            modelContextTokens: input.deps.modelContextTokens ?? resolveModelContextTokens(settings.llm.provider, settings.llm.model)
        })

        // Step 7: Bounded single invocation with 20s deadline and AbortSignal (zero retries).
        const modelResult = await invokeQueryLabModel({
            validated: validatedProvider,
            messages: prompt.messages,
            signal: input.signal,
            timeoutMs: input.deps.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS,
            requestId,
            deps: input.deps.modelDeps
        })

        // Steps 8-9: Strict JSON output parsing & exact catalog/citation validation.
        const validatedOutput = parseAndValidateSuggestionOutput(modelResult.text, prompt.candidateMap, requestId)

        // Step 10: Response-time recheck of workspace permissions, config enabled/revision, and credential validity.
        const freshFlow = await input.deps.getChatflowByIdForWorkspace(input.chatflowId, input.actor.workspaceId)
        if (!freshFlow || freshFlow.workspaceId !== input.actor.workspaceId || freshFlow.type !== 'HARNESS') {
            throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.', { requestId })
        }
        const stillPermitted = await input.deps.hasWorkspacePermissions(input.actor, freshFlow)
        if (!stillPermitted) {
            throw new QueryLabError(403, 'QL_FORBIDDEN', 'Permissions changed while generating suggestions.', { requestId })
        }
        const freshSettings = await assertEnabledSettings(freshFlow, req.configRevision, requestId)
        if (JSON.stringify(settings.llm) !== JSON.stringify(freshSettings.llm))
            throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'The assistant changed during this request. Try again.', { requestId })
        await validateQueryLabLlm(freshSettings.llm, input.actor.workspaceId, input.deps.modelDeps, requestId)

        const inputRevision = crypto
            .createHash('sha256')
            .update(
                JSON.stringify({
                    configRevision: freshSettings.revision,
                    catalogFingerprint: catalog.catalogFingerprint,
                    editorRevision: req.canvas?.editorRevision ?? null,
                    graphHash: graphCtx.graphHash,
                    nodeId: req.nodeId,
                    specialistNodeId: req.specialistNodeId
                })
            )
            .digest('hex')
            .slice(0, 24)

        const warnings = [...prompt.warnings, ...validatedOutput.warnings]
        const rejectedCount = validatedOutput.rejected.reduce((sum, r) => sum + r.count, 0)

        await emitAuditBestEffort(input.deps.onAudit, {
            action: 'suggestion-completed',
            chatflowId: input.chatflowId,
            nodeId: req.nodeId,
            specialistNodeId: req.specialistNodeId,
            organizationId: input.actor.organizationId,
            workspaceId: input.actor.workspaceId,
            userId: input.actor.userId,
            provider: freshSettings.llm.provider,
            model: freshSettings.llm.model,
            configRevision: freshSettings.revision,
            catalogFingerprint: catalog.catalogFingerprint,
            candidateCount: prompt.catalogCoverage.candidates,
            suggestionCount: validatedOutput.suggestions.length,
            rejectedCount,
            durationMs: Date.now() - startedAt
        })

        return {
            suggestionId: crypto.randomUUID(),
            catalogId: catalog.catalogId,
            catalogFingerprint: catalog.catalogFingerprint,
            configRevision: freshSettings.revision,
            inputRevision,
            suggestions: validatedOutput.suggestions,
            rejected: validatedOutput.rejected,
            starterQuestions: validatedOutput.starterQuestions,
            model: {
                provider: freshSettings.llm.provider,
                model: freshSettings.llm.model
            },
            usage: {
                inputTokens: modelResult.usage.inputTokens,
                outputTokens: modelResult.usage.outputTokens,
                estimatedInputTokens: prompt.estimatedInputTokens
            },
            catalogCoverage: prompt.catalogCoverage,
            warnings
        }
    } catch (error) {
        const reasonCode = error instanceof QueryLabError ? error.code : 'QL_INTERNAL_ERROR'
        await emitAuditBestEffort(input.deps.onAudit, {
            action: 'suggestion-refused',
            chatflowId: input.chatflowId,
            nodeId: req.nodeId,
            specialistNodeId: req.specialistNodeId,
            organizationId: input.actor.organizationId,
            workspaceId: input.actor.workspaceId,
            userId: input.actor.userId,
            provider: settings.llm.provider,
            model: settings.llm.model,
            configRevision: settings.revision,
            durationMs: Date.now() - startedAt,
            reasonCode
        })
        throw error
    } finally {
        await lease.release()
    }
}

/**
 * Tiny explicit model validation test for POST /:chatflowId/config/test (§3.4, §5.3).
 * Never persists settings or returns secrets.
 */
export async function testQueryLabModelInvocation(input: {
    llm: unknown
    workspaceId: string
    signal?: AbortSignal
    timeoutMs?: number
    requestId?: string
    deps?: Partial<ModelAdapterDeps>
}): Promise<{ ok: true }> {
    const requestId = input.requestId || crypto.randomUUID()
    const validated = await validateQueryLabLlm(input.llm, input.workspaceId, input.deps, requestId)
    const result = await invokeQueryLabModel({
        validated,
        messages: [
            { role: 'system', content: 'Respond with strict JSON only: {"ok":true}' },
            { role: 'user', content: 'Return {"ok":true}' }
        ],
        signal: input.signal,
        timeoutMs: input.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS,
        maxOutputTokens: 64,
        requestId,
        deps: input.deps
    })
    try {
        if (Buffer.byteLength(result.text, 'utf8') > 512) throw new Error('oversize')
        const parsed = JSON.parse(result.text.trim())
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.ok !== true || Object.keys(parsed).length !== 1) {
            throw new Error('bad')
        }
    } catch {
        throw new QueryLabError(422, 'QL_MODEL_OUTPUT_INVALID', 'The model did not return a valid test response.', {
            requestId
        })
    }
    return { ok: true }
}

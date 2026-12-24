import crypto from 'crypto'
import { Request } from 'express'
import {
    CALLER_URL_MESSAGE,
    CANVAS_INPUT_KEYS,
    CANVAS_KEYS,
    NormalizedEntry,
    PinnedRequestError,
    assertExactKeys,
    columnProbeSql,
    findPostgresNode,
    flowNodes,
    normalizeEntry,
    plainGuard,
    sameSpec,
    sampleArgs,
    updatePermissionFor
} from './sql'
import { CompiledPin, PinnedDeps, _bulkInternals } from './index'
import { PinTestSampleRequest, suggestPinTestSamples } from './sample-model'
import {
    ParamSpec,
    expressionLookups,
    literalSamples,
    missingRequired,
    planDiscovery,
    valuesFromDiscovery
} from '../import-verify/discover'

const BULK_BODY_KEYS = new Set(['mode', 'nodes'])
const BULK_NODE_KEYS = new Set(['nodeId', 'credential', 'inputs'])
const MAX_PINS_PER_REQUEST = 2000
const MAX_BODY_BYTES = 25 * 1024 * 1024
const PER_QUERY_TIMEOUT_CAP_MS = 20_000
const JOB_WALL_CLOCK_CAP_MS = 30 * 60 * 1000
const JOB_RETENTION_MS = 30 * 60 * 1000
const DEFAULT_CONCURRENCY = 3
const MAX_CONCURRENCY = 4
const MAX_SAMPLE_REQUESTS = 16
const SAMPLE_TYPES = new Set(['bool', 'date', 'int8', 'numeric', 'timestamp', 'timestamptz'])
const SAMPLE_NAME = /^[a-z][a-z0-9_]{0,63}$/i
const SENSITIVE_SAMPLE_NAME = /password|secret|token|credential|ssn|api_?key|authorization/i

export type BulkMode = 'untested' | 'all'
export type BulkPinOutcome = 'passed' | 'needs-sample-inputs' | 'failed' | 'cancelled'
export type BulkJobStatus = 'running' | 'completed' | 'cancelled' | 'incomplete'

export interface BulkPinResult {
    nodeId: string
    pinId: string
    pinName: string
    purpose: string
    outcome: BulkPinOutcome
    entry?: Record<string, unknown>
    statementHash?: string
    missingParams?: string[]
    error?: string
}

export interface BulkPlanResponse {
    mode: BulkMode
    totalPins: number
    untestedPins: number
    selectedPins: number
    runnablePins: number
    uniqueQueries: number
    needsSampleCount: number
    needsSample: {
        nodeId: string
        pinId: string
        pinName: string
        purpose: string
        missingParams: string[]
    }[]
}

export interface BulkJobSnapshot {
    jobId: string
    status: BulkJobStatus
    mode: BulkMode
    totalPins: number
    totalGroups: number
    completedGroups: number
    completedPins: number
    counts: {
        passed: number
        needsSampleInputs: number
        failed: number
        cancelled: number
    }
    results: BulkPinResult[]
    startedAt: string
    finishedAt?: string
    message?: string
}

interface PreparedPin {
    nodeId: string
    node: any
    pinId: string
    rawPin: Record<string, unknown>
    entry: NormalizedEntry
    testedEntry: NormalizedEntry
    prevTestedColumns: { name: string; type: string }[]
    credentialId: string
    postgresUrl: string
    credentialVersion: string
    guard: {
        relations: string[]
        allowedFunctions: string
        stampFunctions: string[]
        limits: { rowCap: number; timeoutMs: number }
        storedCap?: number
    }
    bindingIdentity: string
    timeoutMs: number
}

interface PreparedGroup {
    key: string
    representative: PreparedPin
    copies: PreparedPin[]
    sampleValues: Record<string, unknown>
    statementHash: string
    compileError?: string
    needsSampleParams?: string[]
    cancelled?: boolean
}

type DiscoveredSamples = Awaited<ReturnType<typeof discoverSamplesForPin>>
type SampleSuggester = (requests: PinTestSampleRequest[], signal?: AbortSignal) => Promise<Record<string, unknown>>

interface RunningJob {
    jobId: string
    workspaceId: string
    chatflowId: string
    userId: string
    organizationId: string
    mode: BulkMode
    status: BulkJobStatus
    totalPins: number
    totalGroups: number
    completedGroups: number
    completedPins: number
    results: BulkPinResult[]
    startedAt: string
    finishedAt?: string
    expiresAt?: number
    message?: string
    controller: AbortController
    pendingGroups: Set<PreparedGroup>
    promise?: Promise<void>
}

const jobs = new Map<string, RunningJob>()
const activeByFlow = new Map<string, string>()

let bulkConcurrencyOverride: number | null = null
let bulkTimeoutCapOverride: number | null = null

export function _setBulkTestOverrides(opts: { concurrency?: number | null; timeoutCapMs?: number | null } | null): void {
    bulkConcurrencyOverride = opts?.concurrency ?? null
    bulkTimeoutCapOverride = opts?.timeoutCapMs ?? null
}

export function _clearBulkJobsForTest(): void {
    for (const job of jobs.values()) {
        try {
            job.controller.abort()
        } catch {
            // ignore
        }
    }
    jobs.clear()
    activeByFlow.clear()
}

function purgeExpiredJobs(): void {
    const now = Date.now()
    for (const [id, job] of jobs.entries()) {
        if (job.expiresAt && job.expiresAt <= now) {
            jobs.delete(id)
        }
    }
}

function configuredConcurrency(): number {
    if (typeof bulkConcurrencyOverride === 'number' && bulkConcurrencyOverride >= 1) {
        return Math.min(bulkConcurrencyOverride, MAX_CONCURRENCY)
    }
    const raw = Number(process.env.CUTTLELY_PINNED_BULK_CONCURRENCY)
    if (Number.isInteger(raw) && raw >= 1) return Math.min(raw, MAX_CONCURRENCY)
    return DEFAULT_CONCURRENCY
}

function timeoutCapMs(): number {
    return typeof bulkTimeoutCapOverride === 'number' && bulkTimeoutCapOverride > 0 ? bulkTimeoutCapOverride : PER_QUERY_TIMEOUT_CAP_MS
}

export function describePinServer(
    purpose: string,
    params: { name?: string }[] = [],
    columns: ({ name?: string; type?: string } | string)[] = []
): string {
    const names = (params || []).map((param) => param?.name).filter(Boolean)
    const cols = (columns || []).map((column) => (typeof column === 'string' ? column : column?.name)).filter(Boolean)
    const parts: string[] = []
    if (purpose && String(purpose).trim()) parts.push(String(purpose).trim())
    if (names.length) parts.push(`Parameters: ${names.join(', ')}.`)
    if (cols.length) parts.push(`Columns: ${cols.join(', ')}.`)
    return parts.join(' ')
}

export function sanitizeBulkError(error: unknown, fallback = 'The pinned query failed.'): string {
    const raw =
        error instanceof PinnedRequestError
            ? error.message
            : error instanceof Error
            ? plainGuard(error)
            : typeof error === 'string'
            ? error
            : fallback
    const cleaned = String(raw || fallback)
        .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted-url]')
        .replace(/https?:\/\/\S+/gi, '[redacted-url]')
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned || fallback
}

function hasNamedTestedColumns(pin: Record<string, unknown>): boolean {
    if (!Array.isArray(pin?.testedColumns)) return false
    return pin.testedColumns.some((col: any) => typeof col?.name === 'string' && col.name.trim().length > 0)
}

export function isPinUntestedServer(pin: Record<string, unknown>): boolean {
    if (!pin || typeof pin !== 'object') return true
    if (!pin.testedStamp) return true
    if (pin.needsRetest === true || pin.columnsChanged === true || pin.importedVerification === 'untrusted') return true
    if (!hasNamedTestedColumns(pin)) return true
    return false
}

function bindingIdentityFor(
    node: any,
    credentialId: string,
    guard: { relations: string[]; allowedFunctions: string; limits: { rowCap: number; timeoutMs: number } }
): string {
    const rawInputs = node?.data?.inputs && typeof node.data.inputs === 'object' ? node.data.inputs : {}
    const connectionEntries = Object.entries(rawInputs)
        .filter(([k]) => k !== 'pinnedQueries')
        .sort(([a], [b]) => a.localeCompare(b))
    const payload = JSON.stringify({
        credential: credentialId,
        inputs: connectionEntries,
        guard: {
            relations: guard.relations,
            allowedFunctions: guard.allowedFunctions,
            rowCap: guard.limits.rowCap,
            timeoutMs: guard.limits.timeoutMs
        }
    })
    return crypto.createHash('sha256').update(payload).digest('hex')
}

async function runCancellableQuery<T>(
    invoke: (querySignal: AbortSignal) => Promise<T>,
    ms: number,
    parentSignal?: AbortSignal
): Promise<T> {
    if (parentSignal?.aborted) {
        throw Object.assign(new Error('Cancelled'), { cancelled: true })
    }
    const queryController = new AbortController()
    let timedOut = false
    const onParentAbort = () => queryController.abort()
    parentSignal?.addEventListener('abort', onParentAbort, { once: true })
    const timer = setTimeout(() => {
        timedOut = true
        queryController.abort()
    }, ms)

    const underlying = invoke(queryController.signal)
    let outcome: { ok: true; value: T } | { ok: false; error: unknown }
    try {
        const value = await Promise.race<T>([
            underlying,
            new Promise<never>((_resolve, reject) => {
                queryController.signal.addEventListener(
                    'abort',
                    () => {
                        if (timedOut) reject(new PinnedRequestError(408, 'Query timed out after ' + Math.round(ms / 1000) + 's.'))
                        else reject(Object.assign(new Error('Cancelled'), { cancelled: true }))
                    },
                    { once: true }
                )
            })
        ])
        outcome = { ok: true, value }
    } catch (error) {
        // Retain concurrency slot until underlying runner cleanup settles so we never oversubscribe.
        await underlying.catch(() => undefined)
        outcome = { ok: false, error }
    } finally {
        clearTimeout(timer)
        parentSignal?.removeEventListener('abort', onParentAbort)
    }

    if (outcome.ok) return outcome.value
    throw outcome.error
}

async function authorizeBulkRequest(req: Request): Promise<{
    used: PinnedDeps
    flow: any
    canvas: string
    canvasNodes: any[]
    workspaceId: string
    chatflowId: string
    userId: string
    organizationId: string
}> {
    if (!req.user?.id || req.user?.apiKeyId) {
        throw new PinnedRequestError(403, 'Sign in to test pinned queries.')
    }
    const used = _bulkInternals.deps()
    await _bulkInternals.ensureRuntime(used)
    _bulkInternals.refuseIfOff(process.env, used.pinnedQueriesEnabled)
    const workspaceId = typeof req.user.activeWorkspaceId === 'string' ? req.user.activeWorkspaceId : ''
    if (!workspaceId) throw new PinnedRequestError(404, 'Workspace not found.')
    const chatflowId = String(req.params.chatflowId || '')
    const flow = await used.getChatflowByIdForWorkspace(chatflowId, workspaceId)
    const allowed = await used.hasAnyPermission(req, updatePermissionFor(flow?.type))
    if (!allowed) throw new PinnedRequestError(403, 'You do not have permission to change this type of flow.')
    const canvas = await used.flowDataForTestChat(flow)
    return {
        used,
        flow,
        canvas,
        canvasNodes: flowNodes(canvas),
        workspaceId,
        chatflowId,
        userId: req.user.id,
        organizationId: String(req.user.activeOrganizationId || '')
    }
}

function parseBulkBody(
    body: unknown,
    canvasNodes: any[]
): {
    mode: BulkMode
    resolvedNodes: { nodeId: string; node: any; pins: Record<string, unknown>[] }[]
    totalPins: number
    untestedPins: number
} {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new PinnedRequestError(400, 'Invalid bulk test request.')
    }
    const byteSize = Buffer.byteLength(JSON.stringify(body), 'utf8')
    if (byteSize > MAX_BODY_BYTES) {
        throw new PinnedRequestError(413, 'Request is too large. The bulk pinned-query request must be at most 25 MB.')
    }
    assertExactKeys(body, BULK_BODY_KEYS, CALLER_URL_MESSAGE)
    const raw = body as { mode?: unknown; nodes?: unknown }
    const mode: BulkMode = raw.mode === 'all' ? 'all' : raw.mode === undefined || raw.mode === 'untested' ? 'untested' : ('' as BulkMode)
    if (!mode) throw new PinnedRequestError(400, 'Choose mode "untested" or "all".')
    if (!Array.isArray(raw.nodes)) throw new PinnedRequestError(400, 'Send the list of PostgreSQL MCP nodes to test.')

    const seenNodeIds = new Set<string>()
    const resolvedNodes: { nodeId: string; node: any; pins: Record<string, unknown>[] }[] = []
    let totalPins = 0
    let untestedPins = 0

    for (const item of raw.nodes) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new PinnedRequestError(400, CALLER_URL_MESSAGE)
        }
        assertExactKeys(item, BULK_NODE_KEYS, CALLER_URL_MESSAGE)
        const rec = item as { nodeId?: unknown; credential?: unknown; inputs?: unknown }
        const nodeId = String(rec.nodeId || '').trim()
        if (!nodeId || seenNodeIds.has(nodeId)) {
            throw new PinnedRequestError(400, 'Each PostgreSQL MCP node must have a unique nodeId.')
        }
        seenNodeIds.add(nodeId)
        const saved = findPostgresNode(canvasNodes, nodeId)
        if (!saved || saved?.data?.name !== 'postgreSQLMCP') {
            throw new PinnedRequestError(400, 'Pinned queries run on a PostgreSQL MCP node in this flow.')
        }
        const canvasOverlay: Record<string, unknown> = {}
        if (rec.credential !== undefined) canvasOverlay.credential = rec.credential
        if (rec.inputs !== undefined) {
            if (!rec.inputs || typeof rec.inputs !== 'object' || Array.isArray(rec.inputs)) {
                throw new PinnedRequestError(400, CALLER_URL_MESSAGE)
            }
            assertExactKeys(rec.inputs, CANVAS_INPUT_KEYS, CALLER_URL_MESSAGE)
            canvasOverlay.inputs = rec.inputs
        }
        assertExactKeys(canvasOverlay, CANVAS_KEYS, CALLER_URL_MESSAGE)
        const overlaid = _bulkInternals.withCanvas(saved, canvasOverlay)
        const pins = _bulkInternals.savedPins((overlaid?.data?.inputs || {}) as Record<string, unknown>) as Record<string, unknown>[]
        totalPins += pins.length
        if (totalPins > MAX_PINS_PER_REQUEST) {
            throw new PinnedRequestError(422, `Too many pinned queries in one run (maximum ${MAX_PINS_PER_REQUEST}).`)
        }
        for (const pin of pins) {
            if (isPinUntestedServer(pin)) untestedPins += 1
        }
        resolvedNodes.push({ nodeId, node: overlaid, pins })
    }

    return { mode, resolvedNodes, totalPins, untestedPins }
}

async function discoverSamplesForPin(
    used: PinnedDeps,
    pin: PreparedPin,
    signal?: AbortSignal
): Promise<{ sample: Record<string, unknown>; missing: string[]; discoveryError?: string; cancelled?: boolean }> {
    if (signal?.aborted) return { sample: {}, missing: [], cancelled: true }
    const params = (pin.testedEntry.params || []) as ParamSpec[]
    if (!params.length) return { sample: {}, missing: [] }

    // Secure params are never auto-filled or echoed -> always Needs sample inputs.
    const secureRequired = params.filter((p: any) => p.secure && p.required !== false).map((p) => p.name)
    if (secureRequired.length) {
        return { sample: {}, missing: secureRequired }
    }

    const nonSecureParams = params.filter((p: any) => !p.secure)
    let sample: Record<string, unknown> = { ...valuesFromDiscovery(nonSecureParams, [], []) }
    const stillMissingAfterDefaults = missingRequired(nonSecureParams, sample)
    if (!stillMissingAfterDefaults.length) {
        return { sample, missing: [] }
    }

    sample = { ...sample, ...literalSamples(String(pin.entry.sql || ''), nonSecureParams) }
    if (!missingRequired(nonSecureParams, sample).length) {
        return { sample, missing: [] }
    }

    const runDiscoveryQuery = async (sql: string): Promise<{ rows: Record<string, unknown>[] }> => {
        const raw = await runCancellableQuery(
            (querySignal) =>
                used.queryAnalystUrl(
                    pin.postgresUrl,
                    sql,
                    _bulkInternals.analystOptions({
                        readOnlySql: true,
                        relations: pin.guard.relations,
                        allowedFunctions: pin.guard.allowedFunctions,
                        rowCap: Math.min(20, pin.guard.limits.rowCap),
                        statementTimeoutMs: pin.timeoutMs,
                        signal: querySignal
                    })
                ),
            pin.timeoutMs,
            signal
        )
        return { rows: _bulkInternals.rowsOf(raw).rows }
    }

    let discoveryError = ''
    const planned = planDiscovery(String(pin.entry.sql || ''), pin.guard.relations)
    if ('text' in planned) {
        try {
            const found = await runDiscoveryQuery(planned.text)
            sample = {
                ...sample,
                ...valuesFromDiscovery(
                    nonSecureParams.filter((p) => p.required !== false),
                    found.rows || [],
                    planned.bindings
                )
            }
        } catch (error: any) {
            if (error?.cancelled || signal?.aborted) return { sample: {}, missing: [], cancelled: true }
            discoveryError = sanitizeBulkError(error, 'Sample discovery failed.')
        }
    }

    if (!discoveryError) {
        const remaining = nonSecureParams.filter((p) => p.required !== false && sample[p.name] === undefined)
        for (const lookup of expressionLookups(String(pin.entry.sql || ''), pin.guard.relations, remaining)) {
            if (signal?.aborted) return { sample: {}, missing: [], cancelled: true }
            const name = lookup.bindings[0]?.param
            if (!name || sample[name] !== undefined) continue
            try {
                const found = await runDiscoveryQuery(lookup.text)
                Object.assign(
                    sample,
                    valuesFromDiscovery(
                        nonSecureParams.filter((p) => p.name === name),
                        found.rows || [],
                        lookup.bindings
                    )
                )
            } catch (error: any) {
                if (error?.cancelled || signal?.aborted) return { sample: {}, missing: [], cancelled: true }
                discoveryError = sanitizeBulkError(error, 'Sample discovery failed.')
                break
            }
        }
    }

    const missing = missingRequired(nonSecureParams, sample)
    return { sample, missing, ...(discoveryError ? { discoveryError } : {}) }
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    let cursor = 0
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const idx = cursor++
            await worker(items[idx])
        }
    })
    await Promise.all(workers)
}

function isScalarSample(value: unknown): boolean {
    if (typeof value === 'string') return value.trim().length > 0 && value.length <= 64
    return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

async function fillMissingSamples(
    used: PinnedDeps,
    selectedPins: PreparedPin[],
    discovered: Map<PreparedPin, DiscoveredSamples>,
    suggest: SampleSuggester,
    signal?: AbortSignal
): Promise<void> {
    const batches = new Map<string, { request: PinTestSampleRequest; pins: PreparedPin[] }>()
    for (const pin of selectedPins) {
        const result = discovered.get(pin)
        if (!result || result.cancelled || result.discoveryError || !result.missing.length || result.missing.length > 6) continue
        const params = pin.entry.params.filter((param) => result.missing.includes(param.name))
        if (
            params.length !== result.missing.length ||
            params.some(
                (param) =>
                    param.secure || !SAMPLE_TYPES.has(param.type) || !SAMPLE_NAME.test(param.name) || SENSITIVE_SAMPLE_NAME.test(param.name)
            )
        )
            continue
        const fields = params.map(({ name, type }) => ({ name, type })).sort((a, b) => a.name.localeCompare(b.name))
        const key = JSON.stringify(fields)
        const existing = batches.get(key)
        if (existing) existing.pins.push(pin)
        else if (batches.size < MAX_SAMPLE_REQUESTS)
            batches.set(key, { request: { id: String(batches.size), params: fields }, pins: [pin] })
    }
    if (!batches.size || signal?.aborted) return
    let suggestions: Record<string, unknown>
    try {
        suggestions = await suggest(
            Array.from(batches.values(), ({ request }) => request),
            signal
        )
    } catch {
        // Testing with discovered or manually supplied values still works if the model is unavailable.
        return
    }
    if (signal?.aborted) return

    for (const { request, pins } of batches.values()) {
        const values = suggestions[request.id]
        if (!values || typeof values !== 'object' || Array.isArray(values)) continue
        const candidate = values as Record<string, unknown>
        const entries = request.params.map(
            ({ name }) => [name, Object.prototype.hasOwnProperty.call(candidate, name) ? candidate[name] : undefined] as const
        )
        if (entries.some(([, value]) => !isScalarSample(value))) continue
        for (const pin of pins) {
            const sample = { ...discovered.get(pin)?.sample, ...Object.fromEntries(entries) }
            try {
                used.validateArgs(pin.testedEntry, sampleArgs(sample))
                discovered.set(pin, { sample, missing: [] })
            } catch {
                // A suggestion is only a sample. Keep asking for input when it fails the pin's parameter contract.
            }
        }
    }
}

async function buildPreparedGroups(
    used: PinnedDeps,
    workspaceId: string,
    mode: BulkMode,
    resolvedNodes: { nodeId: string; node: any; pins: Record<string, unknown>[] }[],
    signal?: AbortSignal,
    suggest?: SampleSuggester
): Promise<{
    selectedCount: number
    groups: PreparedGroup[]
    immediateFailures: BulkPinResult[]
}> {
    const selectedPins: PreparedPin[] = []
    const immediateFailures: BulkPinResult[] = []

    for (const { nodeId, node, pins } of resolvedNodes) {
        const targetPins = mode === 'all' ? pins : pins.filter((p) => isPinUntestedServer(p))
        if (!targetPins.length) continue

        let conn: { postgresUrl: string; credentialId: string; credentialVersion: string }
        try {
            conn = await _bulkInternals.connectionFor(node, workspaceId, used)
        } catch (error) {
            const message = sanitizeBulkError(error, 'The saved connection could not be resolved.')
            for (const rawPin of targetPins) {
                immediateFailures.push({
                    nodeId,
                    pinId: String(rawPin?.id || ''),
                    pinName: String(rawPin?.name || ''),
                    purpose: String(rawPin?.purpose || rawPin?.name || ''),
                    outcome: 'failed',
                    error: message
                })
            }
            continue
        }

        for (const rawPin of targetPins) {
            try {
                const { importedVerification: _iv, verifiedHere: _vh, ...cleanPin } = rawPin as Record<string, unknown>
                const entry = normalizeEntry(cleanPin)
                const originalParams = structuredClone((rawPin as any).params || [])
                const testedEntry = { ...entry, params: originalParams as NormalizedEntry['params'] }
                const guard = _bulkInternals.guardOptions(node, entry, used)
                const bindingIdentity = bindingIdentityFor(node, conn.credentialId, guard)
                const prevTestedColumns = Array.isArray((rawPin as any).testedColumns)
                    ? (rawPin as any).testedColumns
                          .filter((c: any) => c && typeof c.name === 'string')
                          .map((c: any) => ({ name: String(c.name), type: String(c.type || '') }))
                    : []
                selectedPins.push({
                    nodeId,
                    node,
                    pinId: entry.id,
                    rawPin,
                    entry,
                    testedEntry,
                    prevTestedColumns,
                    credentialId: conn.credentialId,
                    postgresUrl: conn.postgresUrl,
                    credentialVersion: conn.credentialVersion,
                    guard,
                    bindingIdentity,
                    timeoutMs: Math.min(guard.limits.timeoutMs, timeoutCapMs())
                })
            } catch (error) {
                immediateFailures.push({
                    nodeId,
                    pinId: String(rawPin?.id || ''),
                    pinName: String(rawPin?.name || ''),
                    purpose: String(rawPin?.purpose || rawPin?.name || ''),
                    outcome: 'failed',
                    error: sanitizeBulkError(error, 'Invalid pinned query definition.')
                })
            }
        }
    }

    // Discover sample inputs & compile to build canonical deduplication groups
    const groupMap = new Map<string, PreparedGroup>()
    const standaloneGroups: PreparedGroup[] = []

    // Run discovery under the same concurrency limit
    const discovered = new Map<PreparedPin, DiscoveredSamples>()
    await runWithConcurrency(selectedPins, configuredConcurrency(), async (pin) => {
        if (signal?.aborted) {
            discovered.set(pin, { sample: {}, missing: [], cancelled: true })
            return
        }
        try {
            const res = await discoverSamplesForPin(used, pin, signal)
            discovered.set(pin, res)
        } catch (error: any) {
            if (error?.cancelled || signal?.aborted) {
                discovered.set(pin, { sample: {}, missing: [], cancelled: true })
            } else {
                discovered.set(pin, { sample: {}, missing: [], discoveryError: sanitizeBulkError(error, 'Sample discovery failed.') })
            }
        }
    })
    if (suggest) await fillMissingSamples(used, selectedPins, discovered, suggest, signal)

    for (const pin of selectedPins) {
        const disc = discovered.get(pin) || (signal?.aborted ? { sample: {}, missing: [], cancelled: true } : { sample: {}, missing: [] })
        if (disc.cancelled || signal?.aborted) {
            standaloneGroups.push({
                key: 'cancelled:' + pin.nodeId + ':' + pin.pinId,
                representative: pin,
                copies: [pin],
                sampleValues: {},
                statementHash: '',
                cancelled: true
            })
            continue
        }
        if (disc.discoveryError) {
            standaloneGroups.push({
                key: 'discerr:' + pin.nodeId + ':' + pin.pinId,
                representative: pin,
                copies: [pin],
                sampleValues: {},
                statementHash: '',
                compileError: disc.discoveryError
            })
            continue
        }
        if (disc.missing.length) {
            standaloneGroups.push({
                key: 'missing:' + pin.nodeId + ':' + pin.pinId,
                representative: pin,
                copies: [pin],
                sampleValues: {},
                statementHash: '',
                needsSampleParams: disc.missing
            })
            continue
        }
        const args = sampleArgs(disc.sample)
        let compiled: CompiledPin
        try {
            compiled = used.compilePinned(pin.testedEntry, args)
        } catch (error) {
            standaloneGroups.push({
                key: `compileerr:${pin.nodeId}:${pin.pinId}`,
                representative: pin,
                copies: [pin],
                sampleValues: args,
                statementHash: '',
                compileError: sanitizeBulkError(error, 'The pinned query could not be compiled.')
            })
            continue
        }

        const dedupeKey = JSON.stringify([pin.bindingIdentity, compiled.statementHash, pin.entry.params, args])
        const existing = groupMap.get(dedupeKey)
        if (existing) {
            existing.copies.push(pin)
        } else {
            groupMap.set(dedupeKey, {
                key: dedupeKey,
                representative: pin,
                copies: [pin],
                sampleValues: args,
                statementHash: compiled.statementHash
            })
        }
    }

    const groups = [...groupMap.values(), ...standaloneGroups]
    return {
        selectedCount: selectedPins.length + immediateFailures.length,
        groups,
        immediateFailures
    }
}

function snapshotJob(job: RunningJob): BulkJobSnapshot {
    let passed = 0
    let needsSampleInputs = 0
    let failed = 0
    let cancelled = 0
    for (const r of job.results) {
        if (r.outcome === 'passed') passed += 1
        else if (r.outcome === 'needs-sample-inputs') needsSampleInputs += 1
        else if (r.outcome === 'failed') failed += 1
        else if (r.outcome === 'cancelled') cancelled += 1
    }
    return {
        jobId: job.jobId,
        status: job.status,
        mode: job.mode,
        totalPins: job.totalPins,
        totalGroups: job.totalGroups,
        completedGroups: job.completedGroups,
        completedPins: job.completedPins,
        counts: { passed, needsSampleInputs, failed, cancelled },
        results: job.results,
        startedAt: job.startedAt,
        ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
        ...(job.message ? { message: job.message } : {})
    }
}

async function executeGroup(
    used: PinnedDeps,
    job: RunningJob,
    group: PreparedGroup,
    flow: any,
    user: Request['user']
): Promise<BulkPinResult[]> {
    const rep = group.representative
    if (group.cancelled) {
        return group.copies.map((copy) => ({
            nodeId: copy.nodeId,
            pinId: copy.pinId,
            pinName: copy.entry.name,
            purpose: copy.entry.purpose,
            outcome: 'cancelled' as const
        }))
    }
    if (group.needsSampleParams?.length) {
        return group.copies.map((copy) => ({
            nodeId: copy.nodeId,
            pinId: copy.pinId,
            pinName: copy.entry.name,
            purpose: copy.entry.purpose,
            outcome: 'needs-sample-inputs' as const,
            missingParams: group.needsSampleParams
        }))
    }
    if (group.compileError) {
        return group.copies.map((copy) => ({
            nodeId: copy.nodeId,
            pinId: copy.pinId,
            pinName: copy.entry.name,
            purpose: copy.entry.purpose,
            outcome: 'failed' as const,
            error: group.compileError
        }))
    }

    const runOptions = {
        readOnlySql: true,
        relations: rep.guard.relations,
        allowedFunctions: rep.guard.allowedFunctions,
        rowCap: rep.guard.limits.rowCap,
        statementTimeoutMs: rep.timeoutMs
    }

    let pageColumns: { name: string; type: string }[] = []
    let raw: unknown
    try {
        raw = await runCancellableQuery(
            (querySignal) =>
                used.queryAnalystUrl(
                    rep.postgresUrl,
                    null,
                    _bulkInternals.analystOptions({
                        ...runOptions,
                        signal: querySignal,
                        capturePageColumns: (fields: typeof pageColumns) => {
                            pageColumns = fields
                        },
                        pinned: { entry: rep.testedEntry, args: group.sampleValues, tool: rep.entry.name }
                    })
                ),
            rep.timeoutMs,
            job.controller.signal
        )
    } catch (error: any) {
        if (error?.cancelled || job.controller.signal.aborted) {
            return group.copies.map((copy) => ({
                nodeId: copy.nodeId,
                pinId: copy.pinId,
                pinName: copy.entry.name,
                purpose: copy.entry.purpose,
                outcome: 'cancelled' as const
            }))
        }
        let message = ''
        try {
            _bulkInternals.refuseRunner(error)
        } catch (mapped) {
            message = sanitizeBulkError(mapped)
        }
        if (!message) message = sanitizeBulkError(error)
        return group.copies.map((copy) => ({
            nodeId: copy.nodeId,
            pinId: copy.pinId,
            pinName: copy.entry.name,
            purpose: copy.entry.purpose,
            outcome: 'failed' as const,
            error: message
        }))
    }

    const shaped = _bulkInternals.rowsOf(raw)
    const names = shaped.rows[0] ? Object.keys(shaped.rows[0]) : []
    const driverColumns =
        pageColumns.length &&
        new Set(pageColumns.map((column) => column.name)).size === pageColumns.length &&
        (!names.length || (pageColumns.length === names.length && pageColumns.every((column) => names.includes(column.name))))
            ? pageColumns
            : []
    let columns = driverColumns.length ? driverColumns : names.map((name) => ({ name, type: '' }))
    if (names.length && columns.some((column) => !column.type)) {
        try {
            const probeEntry = {
                id: rep.entry.id,
                version: rep.entry.version,
                sql: columnProbeSql(rep.entry.sql, names),
                params: rep.testedEntry.params
            }
            const probed = _bulkInternals.rowsOf(
                await runCancellableQuery(
                    (querySignal) =>
                        used.queryAnalystUrl(
                            rep.postgresUrl,
                            null,
                            _bulkInternals.analystOptions({
                                ...runOptions,
                                signal: querySignal,
                                pinned: { entry: probeEntry, args: group.sampleValues, tool: rep.entry.name }
                            })
                        ),
                    rep.timeoutMs,
                    job.controller.signal
                )
            )
            const first = probed.rows[0] || {}
            columns = columns.map((column) => ({
                ...column,
                type: typeof first[column.name] === 'string' ? String(first[column.name]) : column.type
            }))
        } catch {
            // Preserve types already identified by PostgreSQL RowDescription.
        }
    }

    const testedColumns = columns.filter((column) => column.name && column.type)
    const testedAt = new Date().toISOString()
    const testedBy = job.userId
    const key = await used.getPinnedQueryKey()

    const results: BulkPinResult[] = []
    for (const copy of group.copies) {
        try {
            await _bulkInternals.assertCredentialUnchanged(copy.node, job.workspaceId, copy.credentialVersion, used)
        } catch (error) {
            results.push({
                nodeId: copy.nodeId,
                pinId: copy.pinId,
                pinName: copy.entry.name,
                purpose: copy.entry.purpose,
                outcome: 'failed',
                error: sanitizeBulkError(error)
            })
            continue
        }
        const inputs = (copy.node?.data?.inputs || {}) as Record<string, unknown>
        const saved = _bulkInternals.savedPins(inputs).find((p) => p && p.id === copy.entry.id)
        const version = saved
            ? sameSpec(saved, copy.testedEntry)
                ? Number(saved.version) || 1
                : (Number(saved.version) || 1) + 1
            : copy.entry.version

        const prevDesc = String(copy.entry.description || '').trim()
        const autoPrev = describePinServer(copy.entry.purpose, copy.testedEntry.params, copy.prevTestedColumns).trim()
        const autoPrevNoCols = describePinServer(copy.entry.purpose, copy.testedEntry.params, []).trim()
        const isAutoDesc = !prevDesc || prevDesc === autoPrev || prevDesc === autoPrevNoCols
        const description = isAutoDesc
            ? describePinServer(copy.entry.purpose, copy.testedEntry.params, testedColumns)
            : copy.entry.description

        const payload = used.stampPayload({
            workspaceId: job.workspaceId,
            cred: copy.credentialId,
            statementHash: group.statementHash,
            params: copy.testedEntry.params,
            relations: copy.guard.relations,
            allowedFunctions: copy.guard.stampFunctions,
            testedColumns
        })
        const stamp = used.computeStamp(key, payload)
        const stored: Record<string, unknown> = {
            id: copy.entry.id,
            name: copy.entry.name,
            purpose: copy.entry.purpose,
            description,
            sql: copy.entry.sql,
            params: copy.testedEntry.params,
            version,
            testedStamp: stamp,
            testedAt,
            testedBy,
            testedColumns,
            needsRetest: false
        }
        if (copy.guard.storedCap) stored.rowCap = copy.guard.storedCap

        try {
            await used.recordTest({
                organizationId: job.organizationId,
                workspaceId: job.workspaceId,
                userId: testedBy,
                flow: String(flow.id),
                node: copy.nodeId,
                pin: copy.entry.name,
                version,
                hash: group.statementHash,
                cred: copy.credentialId,
                paramNames: copy.entry.params.map((p) => p.name)
            })
        } catch {
            // Audit failure stays off the builder's result.
        }

        results.push({
            nodeId: copy.nodeId,
            pinId: copy.pinId,
            pinName: copy.entry.name,
            purpose: copy.entry.purpose,
            outcome: 'passed',
            statementHash: group.statementHash,
            entry: stored
        })
    }

    return results
}

export async function planBulkPinnedTests(req: Request): Promise<BulkPlanResponse> {
    const auth = await authorizeBulkRequest(req)
    const { mode, resolvedNodes, totalPins, untestedPins } = parseBulkBody(req.body, auth.canvasNodes)
    const { selectedCount, groups } = await buildPreparedGroups(auth.used, auth.workspaceId, mode, resolvedNodes)

    const needsSample: BulkPlanResponse['needsSample'] = []
    let uniqueRunnable = 0
    for (const group of groups) {
        if (group.needsSampleParams?.length) {
            for (const copy of group.copies) {
                needsSample.push({
                    nodeId: copy.nodeId,
                    pinId: copy.pinId,
                    pinName: copy.entry.name,
                    purpose: copy.entry.purpose,
                    missingParams: group.needsSampleParams
                })
            }
        } else if (!group.compileError) {
            uniqueRunnable += 1
        }
    }

    return {
        mode,
        totalPins,
        untestedPins,
        selectedPins: selectedCount,
        runnablePins: Math.max(0, selectedCount - needsSample.length),
        uniqueQueries: uniqueRunnable,
        needsSampleCount: needsSample.length,
        needsSample
    }
}

export async function startBulkPinnedTest(req: Request): Promise<BulkJobSnapshot> {
    purgeExpiredJobs()
    const auth = await authorizeBulkRequest(req)
    const flowKey = `${auth.workspaceId}:${auth.chatflowId}`
    const existingId = activeByFlow.get(flowKey)
    if (existingId) {
        const existing = jobs.get(existingId)
        if (existing && existing.status === 'running') {
            if (existing.userId === auth.userId) return snapshotJob(existing)
            throw new PinnedRequestError(409, 'A pinned-query test is already running for this harness.')
        }
        activeByFlow.delete(flowKey)
    }

    const parsed = parseBulkBody(req.body, auth.canvasNodes)
    const mode = parsed.mode
    const initialSelectedCount = mode === 'all' ? parsed.totalPins : parsed.untestedPins
    const controller = new AbortController()
    const jobId = crypto.randomUUID()
    const job: RunningJob = {
        jobId,
        workspaceId: auth.workspaceId,
        chatflowId: auth.chatflowId,
        userId: auth.userId,
        organizationId: auth.organizationId,
        mode,
        status: 'running',
        totalPins: initialSelectedCount,
        totalGroups: 0,
        completedGroups: 0,
        completedPins: 0,
        results: [],
        startedAt: new Date().toISOString(),
        controller,
        pendingGroups: new Set()
    }

    jobs.set(jobId, job)
    activeByFlow.set(flowKey, jobId)

    const wallClockTimer = setTimeout(() => {
        if (job.status === 'running') {
            job.message = 'Bulk test reached the 30-minute time limit.'
            job.controller.abort()
        }
    }, JOB_WALL_CLOCK_CAP_MS)
    if (typeof wallClockTimer.unref === 'function') wallClockTimer.unref()

    const run = async () => {
        try {
            const { selectedCount, groups, immediateFailures } = await buildPreparedGroups(
                auth.used,
                auth.workspaceId,
                mode,
                parsed.resolvedNodes,
                controller.signal,
                (requests, signal) => suggestPinTestSamples(auth, requests, signal)
            )
            job.totalPins = selectedCount
            if (immediateFailures.length) {
                job.results.push(...immediateFailures)
                job.completedPins += immediateFailures.length
            }
            const runnableGroups = groups.filter((g) => !g.cancelled && !g.needsSampleParams?.length && !g.compileError)
            job.totalGroups = runnableGroups.length
            for (const g of groups) job.pendingGroups.add(g)

            if (job.controller.signal.aborted) {
                for (const group of groups) {
                    job.pendingGroups.delete(group)
                    const cancelled = group.copies.map((copy) => ({
                        nodeId: copy.nodeId,
                        pinId: copy.pinId,
                        pinName: copy.entry.name,
                        purpose: copy.entry.purpose,
                        outcome: 'cancelled' as const
                    }))
                    job.results.push(...cancelled)
                    job.completedPins += cancelled.length
                }
                job.status = 'cancelled'
                return
            }

            const nonRunnable = groups.filter((g) => g.cancelled || g.needsSampleParams?.length || g.compileError)
            for (const g of nonRunnable) {
                job.pendingGroups.delete(g)
                const res = await executeGroup(auth.used, job, g, auth.flow, req.user)
                job.results.push(...res)
                job.completedPins += res.length
            }

            await runWithConcurrency(runnableGroups, configuredConcurrency(), async (group) => {
                job.pendingGroups.delete(group)
                if (job.controller.signal.aborted) {
                    const cancelled = group.copies.map((copy) => ({
                        nodeId: copy.nodeId,
                        pinId: copy.pinId,
                        pinName: copy.entry.name,
                        purpose: copy.entry.purpose,
                        outcome: 'cancelled' as const
                    }))
                    job.results.push(...cancelled)
                    job.completedPins += cancelled.length
                    return
                }
                const res = await executeGroup(auth.used, job, group, auth.flow, req.user)
                job.results.push(...res)
                if (!job.controller.signal.aborted) job.completedGroups += 1
                job.completedPins += res.length
            })

            job.status = job.controller.signal.aborted ? 'cancelled' : 'completed'
        } catch {
            job.status = job.controller.signal.aborted ? 'cancelled' : 'completed'
        } finally {
            clearTimeout(wallClockTimer)
            job.finishedAt = new Date().toISOString()
            job.expiresAt = Date.now() + JOB_RETENTION_MS
            if (activeByFlow.get(flowKey) === jobId) activeByFlow.delete(flowKey)
        }
    }

    job.promise = run()
    return snapshotJob(job)
}

export async function getBulkPinnedTestStatus(req: Request): Promise<BulkJobSnapshot> {
    purgeExpiredJobs()
    const auth = await authorizeBulkRequest(req)
    const jobId = String(req.params.jobId || '').trim()
    if (!jobId) throw new PinnedRequestError(400, 'Job id is required.')
    const job = jobs.get(jobId)
    if (!job) {
        return {
            jobId,
            status: 'incomplete',
            mode: 'untested',
            totalPins: 0,
            totalGroups: 0,
            completedGroups: 0,
            completedPins: 0,
            counts: { passed: 0, needsSampleInputs: 0, failed: 0, cancelled: 0 },
            results: [],
            startedAt: new Date().toISOString(),
            message:
                'The test job is no longer running (the server may have restarted). Any results already applied to your canvas were kept.'
        }
    }
    if (job.workspaceId !== auth.workspaceId || job.chatflowId !== auth.chatflowId) {
        throw new PinnedRequestError(404, 'Bulk test job not found.')
    }
    return snapshotJob(job)
}

export async function cancelBulkPinnedTest(req: Request): Promise<BulkJobSnapshot> {
    purgeExpiredJobs()
    const auth = await authorizeBulkRequest(req)
    const jobId = String(req.params.jobId || '').trim()
    if (!jobId) throw new PinnedRequestError(400, 'Job id is required.')
    const job = jobs.get(jobId)
    if (!job || job.workspaceId !== auth.workspaceId || job.chatflowId !== auth.chatflowId) {
        throw new PinnedRequestError(404, 'Bulk test job not found.')
    }
    if (job.status === 'running') {
        job.controller.abort()
        if (job.promise) {
            await Promise.race([job.promise, new Promise((resolve) => setTimeout(resolve, 100))])
        }
    }
    return snapshotJob(job)
}

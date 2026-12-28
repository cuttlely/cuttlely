import { designReader } from './discovery'
import { resolveCardSources } from './sourceResolution'
import { isUpload } from './uploadedData'
import { runtime } from './index'

const MAX_KEYS = 8
const MAX_KEY_LENGTH = 300
const MAX_PREVIEW_ROWS = 25
const PER_REQUEST_CONCURRENCY = 2
const PROCESS_CONCURRENCY = 4
const DEFAULT_TIMEOUT_MS = 15_000
const CACHE_MAX_ENTRIES = 256
const CACHE_TTL_MS = 5 * 60 * 1000

export interface QueryPreviewPayload {
    count: number
    rows: Record<string, unknown>[]
    truncated: boolean
    observation: string
}

export interface QueryPreviewItem {
    key: string
    name?: string
    title?: string
    purpose?: string
    version?: string
    hash?: string
    params?: Array<{
        name: string
        type: string
        required?: boolean
        default?: unknown
        allowedValues?: unknown[]
        min?: number
        max?: number
    }>
    columns?: Array<{ name: string; type: string }>
    dataset?: boolean
    status: 'ready' | 'needs_params' | 'failed' | 'unavailable' | 'no_columns'
    preview?: QueryPreviewPayload
    missingParams?: string[]
    message?: string
}

export interface QueryPreviewsResponse {
    harness: string
    total: number
    nextKeys: string[]
    queries: QueryPreviewItem[]
}

export interface QueryPreviewOptions {
    signal?: AbortSignal
    timeoutMs?: number
    readerFactory?: (mod: any, record: any) => (item: any, params: Record<string, unknown>) => Promise<any>
}

interface CacheEntry {
    expiresAt: number
    preview: QueryPreviewPayload
}

const previewCache = new Map<string, CacheEntry>()

export function clearQueryPreviewCache() {
    previewCache.clear()
}

function getCached(cacheKey: string): QueryPreviewPayload | undefined {
    const entry = previewCache.get(cacheKey)
    if (!entry) return undefined
    if (Date.now() > entry.expiresAt) {
        previewCache.delete(cacheKey)
        return undefined
    }
    // Refresh LRU recency.
    previewCache.delete(cacheKey)
    previewCache.set(cacheKey, entry)
    return entry.preview
}

function setCached(cacheKey: string, preview: QueryPreviewPayload) {
    if (previewCache.has(cacheKey)) previewCache.delete(cacheKey)
    while (previewCache.size >= CACHE_MAX_ENTRIES) {
        const oldest = previewCache.keys().next().value
        if (oldest === undefined) break
        previewCache.delete(oldest)
    }
    previewCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, preview })
}

export class Semaphore {
    private active = 0
    private queue: Array<{
        resolve: () => void
        reject: (err: Error) => void
        signal?: AbortSignal
        onAbort?: () => void
    }> = []

    constructor(private readonly max: number) {}

    acquire(signal?: AbortSignal): Promise<void> {
        if (signal?.aborted) return Promise.reject(new Error('Preview aborted.'))
        if (this.active < this.max) {
            this.active++
            return Promise.resolve()
        }
        return new Promise<void>((resolve, reject) => {
            const waiter: {
                resolve: () => void
                reject: (err: Error) => void
                signal?: AbortSignal
                onAbort?: () => void
            } = { resolve, reject, signal }
            if (signal) {
                waiter.onAbort = () => {
                    const idx = this.queue.indexOf(waiter)
                    if (idx !== -1) this.queue.splice(idx, 1)
                    reject(new Error('Preview aborted.'))
                }
                signal.addEventListener('abort', waiter.onAbort, { once: true })
            }
            this.queue.push(waiter)
        })
    }

    release() {
        this.active = Math.max(0, this.active - 1)
        while (this.active < this.max && this.queue.length > 0) {
            const next = this.queue.shift()!
            if (next.signal && next.onAbort) {
                next.signal.removeEventListener('abort', next.onAbort)
            }
            if (next.signal?.aborted) {
                next.reject(new Error('Preview aborted.'))
                continue
            }
            this.active++
            next.resolve()
        }
    }
}

export const processPreviewSemaphore = new Semaphore(PROCESS_CONCURRENCY)

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function humanizeQueryTitle(item: { displayName?: string; purpose?: string; name?: string }): string {
    const raw = (item.displayName || item.purpose || '').trim()
    if (raw) return raw.slice(0, 120)
    const stripped = String(item.name || '')
        .replace(/^pq_/i, '')
        .replace(/_/g, ' ')
        .trim()
    if (!stripped) return 'Saved query'
    return (stripped[0].toUpperCase() + stripped.slice(1)).slice(0, 120)
}

function canonicalParams(params: Record<string, unknown>): string {
    return JSON.stringify(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)))
}

function parseBody(
    body: unknown,
    fail: (status: number, message: string) => never
): { keys?: string[]; params: Record<string, Record<string, unknown>> } {
    if (body === undefined || body === null) return { params: {} }
    if (!isPlainObject(body)) fail(422, 'Provide a JSON object for query previews.')
    for (const field of Object.keys(body)) {
        if (field !== 'keys' && field !== 'params') {
            fail(422, 'Unknown field in query preview request.')
        }
    }
    let keys: string[] | undefined
    if (body.keys !== undefined) {
        if (!Array.isArray(body.keys) || body.keys.length === 0 || body.keys.length > MAX_KEYS) {
            fail(422, `Request between 1 and ${MAX_KEYS} query keys.`)
        }
        const seen = new Set<string>()
        keys = []
        for (const entry of body.keys) {
            if (typeof entry !== 'string' || !entry.trim() || entry.length > MAX_KEY_LENGTH) {
                fail(422, 'Each query key must be a non-empty string.')
            }
            if (!seen.has(entry)) {
                seen.add(entry)
                keys.push(entry)
            }
        }
    }
    const params: Record<string, Record<string, unknown>> = {}
    if (body.params !== undefined) {
        if (!isPlainObject(body.params)) {
            fail(422, 'Query preview params must be an object keyed by source key.')
        }
        for (const [k, v] of Object.entries(body.params)) {
            if (typeof k !== 'string' || !k || k.length > MAX_KEY_LENGTH || !isPlainObject(v)) {
                fail(422, 'Each query parameter map must be an object.')
            }
            params[k] = v
        }
    }
    return { keys, params }
}

function buildEffectiveParams(
    declared: Array<{ name: string; required?: boolean; default?: unknown }>,
    supplied?: Record<string, unknown>
): { effective: Record<string, unknown>; missing: string[] } {
    const effective: Record<string, unknown> = {}
    const missing: string[] = []
    for (const param of declared) {
        const hasSupplied =
            supplied !== undefined &&
            Object.prototype.hasOwnProperty.call(supplied, param.name) &&
            supplied[param.name] !== undefined &&
            supplied[param.name] !== null &&
            supplied[param.name] !== ''
        if (hasSupplied) {
            effective[param.name] = supplied![param.name]
        } else if (param.default !== undefined && param.default !== null && param.default !== '') {
            effective[param.name] = param.default
        } else if (param.required) {
            missing.push(param.name)
        }
    }
    return { effective, missing }
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            work,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('PREVIEW_TIMEOUT')), timeoutMs)
            })
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

export async function previewHarnessQueries(
    name: string,
    body: unknown,
    workspace: string,
    _actor?: string,
    options: QueryPreviewOptions = {}
): Promise<QueryPreviewsResponse> {
    const mod = await runtime()
    const fail = (status: number, message: string): never => {
        throw new mod.DashFlowError(message, status)
    }
    if (!name || typeof name !== 'string' || isUpload(name)) {
        fail(404, 'Team harness not found.')
    }
    const { keys: requestedKeys, params: suppliedParams } = parseBody(body, fail)
    const resolved = await resolveCardSources(name, workspace, { mode: 'execute', strictWorkspace: true })
    if (resolved.kind !== 'harness') fail(404, 'Team harness not found.')
    const {
        record,
        items: catalog,
        bindingFingerprints,
        connectionFingerprints
    } = resolved as Extract<typeof resolved, { kind: 'harness' }>
    const byKey = new Map<string, { item: any; index: number }>()
    catalog.forEach((item, index) => byKey.set(item.key, { item, index }))

    const targetKeys = requestedKeys ?? catalog.slice(0, MAX_KEYS).map((item) => item.key)
    let nextKeys: string[] = []
    if (!requestedKeys) {
        nextKeys = catalog.slice(MAX_KEYS, MAX_KEYS * 2).map((item) => item.key)
    } else {
        let maxIdx = -1
        for (const k of targetKeys) {
            const found = byKey.get(k)
            if (found && found.index > maxIdx) maxIdx = found.index
        }
        if (maxIdx >= 0) {
            const requestedSet = new Set(targetKeys)
            nextKeys = catalog
                .slice(maxIdx + 1)
                .filter((item) => !requestedSet.has(item.key))
                .slice(0, MAX_KEYS)
                .map((item) => item.key)
        }
    }

    let read: ReturnType<typeof designReader> | undefined
    const requestSemaphore = new Semaphore(PER_REQUEST_CONCURRENCY)
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const signal = options.signal

    const queries = await Promise.all(
        targetKeys.map(async (key): Promise<QueryPreviewItem> => {
            const found = byKey.get(key)
            if (!found) {
                return { key, status: 'unavailable', message: 'Saved query is not available.' }
            }
            const item = found.item
            const title = humanizeQueryTitle(item)
            const base: Omit<QueryPreviewItem, 'status'> = {
                key: item.key,
                name: item.name,
                title,
                purpose: item.purpose || item.name,
                version: item.version != null ? String(item.version) : '1',
                hash: item.hash,
                params: Array.isArray(item.params) ? item.params : [],
                columns: Array.isArray(item.columns) ? item.columns : [],
                dataset: Boolean(item.datasetMetadata || item.displayName)
            }
            if (!base.columns!.length) {
                return { ...base, status: 'no_columns', message: 'Re-test this saved query to use it.' }
            }
            const { effective, missing } = buildEffectiveParams(base.params!, suppliedParams[key])
            if (missing.length > 0) {
                return { ...base, status: 'needs_params', missingParams: missing }
            }

            if (typeof mod.checkSourceArguments === 'function') {
                try {
                    mod.checkSourceArguments(item, effective)
                } catch (err: any) {
                    return {
                        ...base,
                        status: 'failed',
                        message: err instanceof mod.DashFlowError ? err.message : 'Check the parameter values for this saved query.'
                    }
                }
            }

            const bindingKey = `${item.specialist}:${item.bindingIndex}`
            const bindingFingerprint = bindingFingerprints.get(bindingKey)
            const connectionFingerprint = connectionFingerprints.get(bindingKey)
            const cacheKey =
                bindingFingerprint && connectionFingerprint
                    ? JSON.stringify([
                          workspace,
                          name,
                          item.key,
                          item.hash,
                          bindingFingerprint,
                          connectionFingerprint,
                          canonicalParams(effective)
                      ])
                    : null
            const cached = cacheKey ? getCached(cacheKey) : undefined
            if (cached) {
                return { ...base, status: 'ready', preview: cached }
            }

            if (signal?.aborted) {
                return { ...base, status: 'failed', message: 'Preview cancelled.' }
            }

            let gotReq = false
            let gotProc = false
            let deferredRelease = false
            const releasePermits = () => {
                if (gotProc) {
                    gotProc = false
                    processPreviewSemaphore.release()
                }
                if (gotReq) {
                    gotReq = false
                    requestSemaphore.release()
                }
            }
            try {
                await requestSemaphore.acquire(signal)
                gotReq = true
                await processPreviewSemaphore.acquire(signal)
                gotProc = true

                const readPromise = Promise.resolve().then(() =>
                    (read ??= (options.readerFactory ?? designReader)(mod, record))(item, effective)
                )
                let raw: any
                try {
                    raw = await withTimeout(readPromise, timeoutMs)
                } catch (timeoutErr: any) {
                    if (timeoutErr?.message === 'PREVIEW_TIMEOUT') {
                        deferredRelease = true
                        readPromise.catch(() => {}).finally(releasePermits)
                    }
                    throw timeoutErr
                }
                const { pin } = mod.sourceFor(record, item.key)
                const tableCard = {
                    id: 'palette',
                    kind: 'table',
                    title,
                    source: item.key,
                    hash: item.hash,
                    params: effective,
                    scope: 'Saved query preview',
                    x: 0,
                    y: 0
                }
                const validated = mod.validateSnapshot(raw, pin, tableCard)
                const allRows = Array.isArray(validated?.rows) ? validated.rows : []
                const rows = allRows.slice(0, MAX_PREVIEW_ROWS)
                const preview: QueryPreviewPayload = {
                    count: allRows.length,
                    rows,
                    truncated: allRows.length > rows.length,
                    observation: validated?.source?.observation || new Date().toISOString()
                }
                if (cacheKey) setCached(cacheKey, preview)
                return { ...base, status: 'ready', preview }
            } catch (err: any) {
                if (err?.message === 'PREVIEW_TIMEOUT') {
                    return { ...base, status: 'failed', message: 'Preview timed out.' }
                }
                if (signal?.aborted || err?.message === 'Preview aborted.') {
                    return { ...base, status: 'failed', message: 'Preview cancelled.' }
                }
                if (err instanceof mod.DashFlowError) {
                    return { ...base, status: 'failed', message: err.message }
                }
                return { ...base, status: 'failed', message: 'Could not preview this saved query.' }
            } finally {
                if (!deferredRelease) releasePermits()
            }
        })
    )

    return {
        harness: name,
        total: catalog.length,
        nextKeys,
        queries
    }
}

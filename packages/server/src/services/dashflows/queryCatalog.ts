import crypto from 'crypto'
import { resolveCardSources } from './sourceResolution'
import { sourceMetadata } from './sourceMetadata'
import { isUpload } from './uploadedData'
import { runtime } from './index'

const MAX_SEARCH_LENGTH = 200

export interface QueryCatalogColumn {
    name: string
    type: string
    role?: string
}

export interface QueryCatalogParam {
    name: string
    type: string
    required?: boolean
    default?: unknown
    allowedValues?: unknown[]
    min?: number
    max?: number
    control?: string
    help?: string
}

export interface QueryCatalogItem {
    key: string
    name: string
    title: string
    displayName?: string
    purpose: string
    specialist: string
    specialists: string[]
    version: string
    hash: string
    bindingHash?: string
    params: QueryCatalogParam[]
    columns: QueryCatalogColumn[]
    dataset: boolean
    ready: boolean
    copies: number
    aliasKeys: string[]
    compatibility?: any
    current?: true
}

export interface QueryCatalogResponse {
    harness: string
    total: number
    readyCount: number
    untestedCount: number
    duplicatesRemoved: number
    queries: QueryCatalogItem[]
    currentMissing?: true
}

export interface ListHarnessQueriesParams {
    q?: unknown
    readyOnly?: unknown
    kind?: unknown
    current?: unknown
}

export function namedColumns(item: any): QueryCatalogColumn[] {
    if (!Array.isArray(item?.columns)) return []
    return item.columns
        .filter((col: any) => col && typeof col.name === 'string' && col.name.trim() !== '')
        .map((col: any) => ({ name: col.name, type: String(col.type || '') }))
}

export function hasNamedColumns(item: any): boolean {
    return namedColumns(item).length > 0
}

export function humanizeQueryTitle(item: any): string {
    const explicit = String(item?.displayName || item?.title || item?.purpose || '').trim()
    if (explicit) return explicit.slice(0, 120)
    const cleaned = String(item?.name || '')
        .replace(/^pq_/i, '')
        .replace(/_/g, ' ')
        .trim()
    if (!cleaned) return 'Saved query'
    return (cleaned[0].toUpperCase() + cleaned.slice(1)).slice(0, 120)
}

export function normalizeQueryName(name: unknown): string {
    return String(name || '')
        .trim()
        .toLowerCase()
}

export function bindingFingerprintMap(record: any): Map<string, string> {
    const map = new Map<string, string>()
    for (const specialist of record?.specialists || []) {
        const bindings = [...(specialist?.modules || []), ...(specialist?.mcpServers || [])]
        for (const [bindingIndex, binding] of bindings.entries()) {
            if (!binding || binding.nodeName !== 'postgreSQLMCP') continue
            const rawInputs = binding.inputs && typeof binding.inputs === 'object' ? binding.inputs : {}
            const connectionEntries = Object.entries(rawInputs)
                .filter(([k]) => k !== 'pinnedQueries')
                .sort(([a], [b]) => a.localeCompare(b))
            const payload = JSON.stringify({
                credential: binding.credential ?? '',
                inputs: connectionEntries
            })
            const digest = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16)
            map.set(`${specialist.name}:${bindingIndex}`, digest)
        }
    }
    return map
}

export function canonicalQueryKey(item: any): string {
    const normName = normalizeQueryName(item?.name)
    const binding = typeof item?.bindingHash === 'string' ? item.bindingHash.trim() : ''
    const prefix = binding ? `${binding}|` : ''
    const hash = typeof item?.hash === 'string' ? item.hash.trim() : ''
    if (hash) return `${prefix}${normName}|${hash}`
    const version = item?.version != null ? String(item.version).trim() : ''
    return `${prefix}${normName}|${version}`
}

function compareVersions(a: unknown, b: unknown): number {
    const sa = String(a ?? '').trim()
    const sb = String(b ?? '').trim()
    if (sa === sb) return 0
    const na = Number(sa)
    const nb = Number(sb)
    if (sa !== '' && sb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
        return na - nb
    }
    return sa.localeCompare(sb)
}

function parseTimestamp(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value !== 'string' || !value.trim()) return Number.NEGATIVE_INFINITY
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
}

function isBetterCandidate(candidate: any, incumbent: any): boolean {
    const candReady = hasNamedColumns(candidate)
    const incReady = hasNamedColumns(incumbent)
    if (candReady !== incReady) return candReady

    const verCmp = compareVersions(candidate?.version, incumbent?.version)
    if (verCmp !== 0) return verCmp > 0

    const candTested = parseTimestamp(candidate?.testedAt)
    const incTested = parseTimestamp(incumbent?.testedAt)
    if (candTested !== incTested) return candTested > incTested

    // Keep first in catalog order on tie.
    return false
}

export function dedupeCatalog(rawItems: any[]): {
    items: Array<{ item: any; copies: number; aliasKeys: string[]; specialists: string[] }>
    duplicatesRemoved: number
} {
    // First collapse exact duplicate keys, keeping the first occurrence.
    const uniqueByKey: any[] = []
    const seenKeys = new Set<string>()
    for (const item of rawItems) {
        if (!item || typeof item.key !== 'string' || !item.key) continue
        if (seenKeys.has(item.key)) continue
        seenKeys.add(item.key)
        uniqueByKey.push(item)
    }

    const groups = new Map<string, { winner: any; keys: string[]; specialists: string[] }>()
    const groupOrder: string[] = []
    for (const item of uniqueByKey) {
        const canonical = canonicalQueryKey(item)
        const existing = groups.get(canonical)
        const names = specialistNamesOf(item)
        if (!existing) {
            groups.set(canonical, { winner: item, keys: [item.key], specialists: names })
            groupOrder.push(canonical)
        } else {
            existing.keys.push(item.key)
            for (const n of names) if (!existing.specialists.includes(n)) existing.specialists.push(n)
            if (isBetterCandidate(item, existing.winner)) {
                existing.winner = item
            }
        }
    }

    const items = groupOrder.map((canonical) => {
        const group = groups.get(canonical)!
        const aliasKeys = group.keys.filter((k) => k !== group.winner.key)
        const winnerName = String(group.winner?.specialist || '').trim()
        const specialists = winnerName ? [winnerName, ...group.specialists.filter((n) => n !== winnerName)] : [...group.specialists]
        return {
            item: group.winner,
            copies: group.keys.length,
            aliasKeys,
            specialists
        }
    })

    const duplicatesRemoved = Math.max(0, rawItems.length - items.length)
    return { items, duplicatesRemoved }
}

export function specialistNamesOf(item: any): string[] {
    const names: string[] = []
    const add = (value: unknown) => {
        const n = typeof value === 'string' ? value.trim() : ''
        if (n && !names.includes(n)) names.push(n)
    }
    add(item?.specialist)
    if (Array.isArray(item?.specialists)) for (const s of item.specialists) add(s)
    return names
}

export function matchesCatalogQuery(item: QueryCatalogItem, query: string): boolean {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) return true
    const terms = trimmed.split(/\s+/).filter(Boolean)
    if (!terms.length) return true
    const cols = Array.isArray(item.columns) ? item.columns.map((c) => c.name).join(' ') : ''
    const haystack = [
        item.title,
        item.name,
        item.purpose,
        item.displayName,
        item.specialist,
        ...(Array.isArray(item.specialists) ? item.specialists : []),
        cols
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
    return terms.every((term) => haystack.includes(term))
}

export function sortCatalogItems(items: QueryCatalogItem[]): QueryCatalogItem[] {
    return [...items].sort((a, b) => {
        if (a.ready !== b.ready) return a.ready ? -1 : 1
        const titleCmp = a.title.toLowerCase().localeCompare(b.title.toLowerCase())
        if (titleCmp !== 0) return titleCmp
        const nameCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase())
        if (nameCmp !== 0) return nameCmp
        return a.key.localeCompare(b.key)
    })
}

function parseQueryParams(
    raw: ListHarnessQueriesParams,
    fail: (status: number, message: string) => never
): { q: string; readyOnly: boolean; kind?: string; current?: string } {
    let q = ''
    if (raw.q !== undefined) {
        if (typeof raw.q !== 'string') {
            fail(422, 'Search query must be a string.')
        }
        q = raw.q.trim()
        if (q.length > MAX_SEARCH_LENGTH) {
            fail(422, `Search query must be ${MAX_SEARCH_LENGTH} characters or fewer.`)
        }
    }

    let readyOnly = false
    if (raw.readyOnly !== undefined && raw.readyOnly !== '') {
        if (raw.readyOnly === true || raw.readyOnly === 'true') {
            readyOnly = true
        } else if (raw.readyOnly === false || raw.readyOnly === 'false') {
            readyOnly = false
        } else {
            fail(422, 'readyOnly must be true or false.')
        }
    }

    const kinds = ['metric', 'bar', 'donut', 'pipeline', 'trend', 'scatter', 'pivot', 'stacked', 'table']
    if (raw.kind !== undefined && (typeof raw.kind !== 'string' || !kinds.includes(raw.kind))) fail(422, 'Choose a valid card kind.')
    if (raw.current !== undefined && (typeof raw.current !== 'string' || raw.current.length > 300))
        fail(422, 'Current source must be a string of 300 characters or fewer.')
    return { q, readyOnly, kind: raw.kind as string | undefined, current: raw.current as string | undefined }
}

export async function listHarnessQueries(
    name: string,
    workspace: string,
    queryParams: ListHarnessQueriesParams = {}
): Promise<QueryCatalogResponse> {
    const mod = await runtime()
    const fail = (status: number, message: string): never => {
        throw new mod.DashFlowError(message, status)
    }

    if (!name || typeof name !== 'string' || isUpload(name)) {
        fail(404, 'Team harness not found.')
    }

    const { q, readyOnly, kind, current } = parseQueryParams(queryParams, fail)
    const resolved = await resolveCardSources(name, workspace, { mode: 'metadata', strictWorkspace: true })
    const rawCatalog = resolved.items
    const bindingMap = resolved.bindingFingerprints
    const annotatedCatalog = rawCatalog.map((item) => {
        const bindingHash = item?.bindingHash || bindingMap.get(`${item?.specialist ?? ''}:${item?.bindingIndex ?? ''}`) || ''
        return bindingHash ? { ...item, bindingHash } : item
    })
    const { items: deduped, duplicatesRemoved } = dedupeCatalog(annotatedCatalog)

    const mapped: QueryCatalogItem[] = deduped.map(({ item, copies, aliasKeys, specialists }) => {
        const cols = namedColumns(item)
        const ready = cols.length > 0
        const title = humanizeQueryTitle(item)
        return {
            key: item.key,
            name: String(item.name || ''),
            title,
            ...(item.displayName ? { displayName: String(item.displayName) } : {}),
            purpose: String(item.purpose || item.name || ''),
            specialist: String(item.specialist || ''),
            specialists,
            version: item.version != null ? String(item.version) : '1',
            hash: typeof item.hash === 'string' ? item.hash : '',
            ...(item.bindingHash ? { bindingHash: String(item.bindingHash) } : {}),
            params: Array.isArray(item.params) ? item.params : [],
            columns: cols,
            dataset: Boolean(item.datasetMetadata || item.displayName),
            ready,
            copies,
            aliasKeys
        }
    })

    const allItems: QueryCatalogItem[] = (await sourceMetadata(mapped, kind)).map((item) => ({
        ...item,
        ...(current !== undefined && (item.key === current || item.aliasKeys.includes(current)) ? { current: true as const } : {})
    }))
    const total = allItems.length
    const readyCount = allItems.filter((item) => item.ready).length
    const untestedCount = total - readyCount

    const sorted = sortCatalogItems(allItems)
    const filtered = sorted.filter((item) => {
        if (item.current) return true
        if (readyOnly && !item.ready) return false
        if (q && !matchesCatalogQuery(item, q)) return false
        return true
    })

    return {
        harness: name,
        total,
        readyCount,
        untestedCount,
        duplicatesRemoved,
        queries: filtered,
        ...(current !== undefined && !allItems.some((item) => item.current) ? { currentMissing: true as const } : {})
    }
}

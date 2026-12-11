import { BoxOperationError } from './errors'
import {
    BOX_API_ORIGIN,
    BOX_MESSAGES,
    BOX_PAGE_LIMIT,
    BOX_REQUEST_TIMEOUT_MS,
    BOX_SEARCH_MAX_LIMIT,
    BOX_SEARCH_MAX_OFFSET,
    BOX_UPLOAD_ORIGIN
} from './messages'
import { BoxClient, BoxItem, BoxPage } from './types'

type ByteReader = {
    read: () => Promise<{ done: boolean; value?: Uint8Array }>
    cancel: () => Promise<void>
}

type FetchImpl = (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: Buffer; signal?: AbortSignal }
) => Promise<{
    ok: boolean
    status: number
    headers: { get(name: string): string | null }
    text(): Promise<string>
    arrayBuffer(): Promise<ArrayBuffer>
    body?: { getReader?: () => ByteReader } | null
}>

const FIELDS = 'id,type,name,etag,size,sha1,modified_at,parent,path_collection,file_version'

function quotedEtag(etag: string): string {
    if (etag.startsWith('"') && etag.endsWith('"')) return etag
    return `"${etag}"`
}

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, unknown>
}

function mapStatus(status: number, code: string, method: string, retryAfterMs?: number): BoxOperationError {
    const write = method !== 'GET' && method !== 'HEAD'
    if (status === 401) return new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
    if (status === 403) {
        if (/encrypt|password/i.test(code)) return new BoxOperationError('encrypted', BOX_MESSAGES.encrypted)
        return new BoxOperationError('access_denied', BOX_MESSAGES.access)
    }
    if (status === 404) return new BoxOperationError('not_found', BOX_MESSAGES.missing)
    if (status === 409) return new BoxOperationError('conflict', BOX_MESSAGES.nameConflict)
    if (status === 412) return new BoxOperationError('conflict', BOX_MESSAGES.versionConflict)
    if (status === 429) return new BoxOperationError('rate_limit', BOX_MESSAGES.rate, { retryable: true, retryAfterMs })
    if (status === 408 || status >= 500) {
        return new BoxOperationError('transient', BOX_MESSAGES.transient, { retryable: !write, uncertain: write })
    }
    return new BoxOperationError('transient', BOX_MESSAGES.transient, { retryable: !write, uncertain: write })
}

async function throwForStatus(
    response: { status: number; headers: { get(name: string): string | null }; text(): Promise<string> },
    method: string
): Promise<never> {
    let code = ''
    let retryAfterMs: number | undefined
    const header = response.headers.get('retry-after')
    if (header && /^\d+$/.test(header)) retryAfterMs = Math.min(Number(header) * 1000, 2000)
    try {
        const text = await response.text()
        const parsed = JSON.parse(text) as { code?: unknown }
        if (typeof parsed.code === 'string' && /^[a-z0-9_]{1,64}$/i.test(parsed.code)) code = parsed.code
    } catch {
        code = ''
    }
    throw mapStatus(response.status, code, method, retryAfterMs)
}

function textField(record: Record<string, unknown> | null, key: string): string {
    const value = record?.[key]
    return typeof value === 'string' ? value : ''
}

function ancestorIdsOf(record: Record<string, unknown>): string[] | null {
    const path = asRecord(record.path_collection)
    if (!path || !Array.isArray(path.entries)) return null
    const ids: string[] = []
    for (const entry of path.entries) {
        const row = asRecord(entry)
        const id = textField(row, 'id')
        if (!id) return null
        ids.push(id)
    }
    return ids
}

function withParent(ancestorIds: string[], parentId: string): string[] {
    if (parentId && !ancestorIds.includes(parentId)) ancestorIds.push(parentId)
    return ancestorIds
}

function incompleteItem(): never {
    throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
}

function itemSize(record: Record<string, unknown>): number {
    return typeof record.size === 'number' && Number.isFinite(record.size) ? record.size : 0
}

function parseFileItem(value: unknown): BoxItem {
    const record = asRecord(value)
    const id = textField(record, 'id')
    const name = textField(record, 'name')
    const ancestorIds = record ? ancestorIdsOf(record) : null
    const parentId = textField(asRecord(record?.parent), 'id')
    const etag = textField(record, 'etag')
    const versionId = textField(asRecord(record?.file_version), 'id')
    if (!record || textField(record, 'type') !== 'file' || !id || !name || !ancestorIds || !parentId || (!etag && !versionId))
        incompleteItem()
    return {
        id,
        type: 'file',
        name,
        etag,
        version: versionId || etag,
        size: itemSize(record),
        sha1: textField(record, 'sha1'),
        modifiedAt: textField(record, 'modified_at'),
        parentId,
        ancestorIds: withParent(ancestorIds, parentId)
    }
}

function parseFolderItem(value: unknown): BoxItem {
    const record = asRecord(value)
    const id = textField(record, 'id')
    const name = textField(record, 'name')
    if (!record || textField(record, 'type') !== 'folder' || !id || !name) incompleteItem()
    const root = id === '0'
    const path = asRecord(record.path_collection)
    let ancestorIds = ancestorIdsOf(record)
    if (ancestorIds === null && root && !path) ancestorIds = []
    const parentId = textField(asRecord(record.parent), 'id')
    if (!ancestorIds || (!root && !parentId)) incompleteItem()
    return {
        id,
        type: 'folder',
        name,
        etag: textField(record, 'etag'),
        version: textField(record, 'etag') || '0',
        size: itemSize(record),
        sha1: '',
        modifiedAt: textField(record, 'modified_at'),
        parentId,
        ancestorIds: withParent(ancestorIds, parentId)
    }
}

function parseListedItem(value: unknown): BoxItem {
    const record = asRecord(value)
    const id = textField(record, 'id')
    const type = textField(record, 'type')
    const name = textField(record, 'name')
    const ancestorIds = record ? ancestorIdsOf(record) : null
    if (!id || !type || !name || !ancestorIds) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const parentId = textField(asRecord(record?.parent), 'id')
    const versionRecord = asRecord(record?.file_version)
    const etag = textField(record, 'etag')
    const versionId = textField(versionRecord, 'id')
    if (type === 'file' && !etag && !versionId) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const size = typeof record?.size === 'number' && Number.isFinite(record.size) ? record.size : 0
    return {
        id,
        type,
        name,
        etag,
        version: versionId || etag || '0',
        size,
        sha1: textField(record, 'sha1'),
        modifiedAt: textField(record, 'modified_at'),
        parentId,
        ancestorIds: withParent(ancestorIds, parentId)
    }
}

function countField(record: Record<string, unknown> | null, key: string): number | undefined {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function parsePage(payload: unknown): BoxPage {
    const record = asRecord(payload)
    if (!record || !Array.isArray(record.entries)) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const items = record.entries.map((entry) => parseListedItem(entry))
    const marker = typeof record.next_marker === 'string' && record.next_marker ? record.next_marker : undefined
    return { items, nextMarker: marker }
}

// Box search pages by offset, limit, and total_count. Folder listing keeps marker pages.
// The response offset must be a whole number at or after the offset that was requested. A missing,
// text, negative, fractional, or out-of-range offset stops the scan instead of repeating a page.
function parseSearchPage(payload: unknown, requestedOffset: number): BoxPage {
    const record = asRecord(payload)
    if (!record || !Array.isArray(record.entries)) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const items = record.entries.map((entry) => parseListedItem(entry))
    const offset = countField(record, 'offset')
    const offsetOk = Number.isSafeInteger(offset) && (offset as number) >= requestedOffset && (offset as number) <= BOX_SEARCH_MAX_OFFSET
    if (!offsetOk) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const total = countField(record, 'total_count')
    const limit = countField(record, 'limit')
    const limitOk = Number.isSafeInteger(limit) && (limit as number) >= 1 && (limit as number) <= BOX_SEARCH_MAX_LIMIT
    const nextOffset = limitOk ? (offset as number) + (limit as number) : Number.NaN
    const more = Number.isSafeInteger(total) && Number.isSafeInteger(nextOffset) && nextOffset < (total as number)
    const inRange = Number.isSafeInteger(nextOffset) && nextOffset <= BOX_SEARCH_MAX_OFFSET
    const next = more && inRange ? String(nextOffset) : undefined
    const truncated = Boolean(more && !inRange)
    return { items, nextMarker: next, ...(truncated ? { truncated: true } : {}) }
}

// A search offset is a canonical non-negative safe integer inside Box's search range.
function searchOffset(token: string | undefined): number {
    if (token === undefined) return 0
    if (!/^(0|[1-9][0-9]*)$/.test(token)) throw new BoxOperationError('bad_input', BOX_MESSAGES.badSearchPage)
    const value = Number(token)
    if (!Number.isSafeInteger(value) || value < 0 || value > BOX_SEARCH_MAX_OFFSET) {
        throw new BoxOperationError('bad_input', BOX_MESSAGES.badSearchPage)
    }
    return value
}

function parseUploaded(payload: unknown): BoxItem {
    const record = asRecord(payload)
    const entries = record?.entries
    if (!Array.isArray(entries) || !entries.length) throw uncertainUpload()
    const entry = asRecord(entries[0])
    const id = textField(entry, 'id')
    const name = textField(entry, 'name')
    const ancestorIds = entry ? ancestorIdsOf(entry) : null
    const parentId = textField(asRecord(entry?.parent), 'id')
    const etag = textField(entry, 'etag')
    const versionId = textField(asRecord(entry?.file_version), 'id')
    if (!entry || !id || textField(entry, 'type') !== 'file' || !name || !ancestorIds || !parentId || (!etag && !versionId)) {
        throw uncertainUpload()
    }
    const size = typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : 0
    return {
        id,
        type: 'file',
        name,
        etag,
        version: versionId || etag,
        size,
        sha1: textField(entry, 'sha1'),
        modifiedAt: textField(entry, 'modified_at'),
        parentId,
        ancestorIds: withParent(ancestorIds, parentId)
    }
}

function uncertainUpload(): BoxOperationError {
    return new BoxOperationError('transient', BOX_MESSAGES.transient, { uncertain: true })
}

async function readUploaded(response: { text(): Promise<string> }): Promise<BoxItem> {
    let text = ''
    try {
        text = await response.text()
    } catch {
        throw uncertainUpload()
    }
    let payload: unknown
    try {
        payload = JSON.parse(text) as unknown
    } catch {
        throw uncertainUpload()
    }
    try {
        return parseUploaded(payload)
    } catch (error) {
        if (error instanceof BoxOperationError && error.uncertain) throw error
        throw uncertainUpload()
    }
}

export function createBoxHttpClient(args: { accessToken: string; fetch?: FetchImpl; maxBytes?: number; timeoutMs?: number }): BoxClient {
    const fetchImpl: FetchImpl = args.fetch ?? ((url, init) => fetch(url, init) as ReturnType<FetchImpl>)
    const timeoutMs = args.timeoutMs && args.timeoutMs > 0 ? args.timeoutMs : BOX_REQUEST_TIMEOUT_MS
    const headers = (extra?: Record<string, string>): Record<string, string> => {
        if (!args.accessToken) throw new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
        return { Authorization: `Bearer ${args.accessToken}`, Accept: 'application/json', ...extra }
    }

    async function send(method: string, url: string, extra?: { headers?: Record<string, string>; body?: Buffer }) {
        const write = method !== 'GET' && method !== 'HEAD'
        let response: Awaited<ReturnType<FetchImpl>>
        try {
            response = await fetchImpl(url, {
                method,
                headers: headers(extra?.headers),
                body: extra?.body,
                signal: AbortSignal.timeout(timeoutMs)
            })
        } catch (error) {
            const name = error instanceof Error ? error.name : ''
            const timedOut = name === 'TimeoutError' || name === 'AbortError'
            throw new BoxOperationError('transient', timedOut ? BOX_MESSAGES.timeout : BOX_MESSAGES.transient, {
                retryable: !write,
                uncertain: write
            })
        }
        if (!response.ok) await throwForStatus(response, method)
        return response
    }

    async function readLimited(response: Awaited<ReturnType<FetchImpl>>, maxBytes?: number): Promise<Buffer> {
        const reader = response.body?.getReader?.()
        if (!reader) {
            const buffered = Buffer.from(await response.arrayBuffer())
            if (maxBytes && maxBytes > 0 && buffered.length > maxBytes) throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
            return buffered
        }
        const chunks: Buffer[] = []
        let total = 0
        for (;;) {
            const step = await reader.read()
            if (step.done) break
            const piece = Buffer.from(step.value ?? new Uint8Array())
            total += piece.length
            if (maxBytes && maxBytes > 0 && total > maxBytes) {
                await reader.cancel().catch(() => undefined)
                throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
            }
            chunks.push(piece)
        }
        return Buffer.concat(chunks)
    }

    async function getJson(url: string): Promise<unknown> {
        const response = await send('GET', url)
        try {
            return JSON.parse(await response.text()) as unknown
        } catch {
            throw new BoxOperationError('transient', BOX_MESSAGES.transient)
        }
    }

    function itemUrl(kind: 'files' | 'folders', id: string): string {
        const url = new URL(`${BOX_API_ORIGIN}/2.0/${kind}/${encodeURIComponent(id)}`)
        url.searchParams.set('fields', FIELDS)
        return url.toString()
    }

    async function listFolder(folderId: string, marker?: string): Promise<BoxPage> {
        const url = new URL(`${BOX_API_ORIGIN}/2.0/folders/${encodeURIComponent(folderId)}/items`)
        url.searchParams.set('usemarker', 'true')
        url.searchParams.set('limit', String(BOX_PAGE_LIMIT))
        url.searchParams.set('fields', FIELDS)
        if (marker) url.searchParams.set('marker', marker)
        return parsePage(await getJson(url.toString()))
    }

    return {
        async currentUser() {
            const payload = asRecord(await getJson(`${BOX_API_ORIGIN}/2.0/users/me?fields=id`))
            const id = typeof payload?.id === 'string' ? payload.id : ''
            if (!id) throw new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
            return { id }
        },
        listFolder,
        async search(query, ancestorFolderIds, marker) {
            const requested = searchOffset(marker)
            const url = new URL(`${BOX_API_ORIGIN}/2.0/search`)
            url.searchParams.set('query', query)
            url.searchParams.set('ancestor_folder_ids', ancestorFolderIds.join(','))
            url.searchParams.set('limit', String(BOX_PAGE_LIMIT))
            url.searchParams.set('offset', String(requested))
            url.searchParams.set('fields', FIELDS)
            return parseSearchPage(await getJson(url.toString()), requested)
        },
        async getFile(fileId) {
            return parseFileItem(await getJson(itemUrl('files', fileId)))
        },
        async getFolder(folderId) {
            return parseFolderItem(await getJson(itemUrl('folders', folderId)))
        },
        async download(fileId, version) {
            const url = new URL(`${BOX_API_ORIGIN}/2.0/files/${encodeURIComponent(fileId)}/content`)
            if (version) url.searchParams.set('version', version)
            const response = await send('GET', url.toString())
            return readLimited(response, args.maxBytes)
        },
        async findByName(folderId, name) {
            let marker: string | undefined
            for (let page = 0; page < 50; page += 1) {
                const listed = await listFolder(folderId, marker)
                const found = listed.items.find((item) => item.type === 'file' && item.name === name)
                if (found) return found
                if (!listed.nextMarker) return null
                marker = listed.nextMarker
            }
            throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
        },
        async uploadNew(input) {
            const built = multipart(input.name, input.bytes, { name: input.name, parent: { id: input.folderId } })
            const response = await send('POST', `${BOX_UPLOAD_ORIGIN}/api/2.0/files/content`, {
                headers: { 'Content-Type': built.contentType },
                body: built.body
            })
            return readUploaded(response)
        },
        async uploadVersion(input) {
            const built = multipart(input.name || 'upload.txt', input.bytes, input.name ? { name: input.name } : {})
            const response = await send('POST', `${BOX_UPLOAD_ORIGIN}/api/2.0/files/${encodeURIComponent(input.fileId)}/content`, {
                headers: { 'Content-Type': built.contentType, 'If-Match': quotedEtag(input.etag) },
                body: built.body
            })
            return readUploaded(response)
        }
    }
}

function multipart(filename: string, bytes: Buffer, attributes: Record<string, unknown>): { contentType: string; body: Buffer } {
    const boundary = `cuttlelybox${Date.now().toString(16)}`
    const chunks: Buffer[] = []
    const push = (value: string | Buffer) => chunks.push(typeof value === 'string' ? Buffer.from(value) : value)
    push(`--${boundary}\r\nContent-Disposition: form-data; name="attributes"\r\nContent-Type: application/json\r\n\r\n`)
    push(JSON.stringify(attributes))
    push('\r\n')
    push(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`
    )
    push(bytes)
    push('\r\n')
    push(`--${boundary}--\r\n`)
    return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(chunks) }
}

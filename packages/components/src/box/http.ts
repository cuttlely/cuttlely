import { BoxOperationError } from './errors'
import { BOX_API_ORIGIN, BOX_MESSAGES, BOX_PAGE_LIMIT, BOX_UPLOAD_ORIGIN } from './messages'
import { BoxClient, BoxItem, BoxPage } from './types'

type FetchImpl = (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: Buffer }
) => Promise<{
    ok: boolean
    status: number
    headers: { get(name: string): string | null }
    text(): Promise<string>
    arrayBuffer(): Promise<ArrayBuffer>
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

function parseItem(value: unknown): BoxItem {
    const record = asRecord(value)
    const id = typeof record?.id === 'string' ? record.id : ''
    if (!id) throw new BoxOperationError('scan_incomplete', BOX_MESSAGES.incomplete)
    const type = record?.type === 'folder' ? 'folder' : 'file'
    const parent = asRecord(record?.parent)
    const path = asRecord(record?.path_collection)
    const entries = Array.isArray(path?.entries) ? path.entries : []
    const ancestorIds: string[] = []
    for (const entry of entries) {
        const row = asRecord(entry)
        if (typeof row?.id === 'string' && row.id) ancestorIds.push(row.id)
    }
    const parentId = typeof parent?.id === 'string' ? parent.id : ''
    if (parentId && !ancestorIds.includes(parentId)) ancestorIds.push(parentId)
    const versionRecord = asRecord(record?.file_version)
    const etag = typeof record?.etag === 'string' ? record.etag : ''
    const version = typeof versionRecord?.id === 'string' && versionRecord.id ? versionRecord.id : etag || '0'
    const size = typeof record?.size === 'number' && Number.isFinite(record.size) ? record.size : 0
    return {
        id,
        type,
        name: typeof record?.name === 'string' ? record.name : id,
        etag,
        version,
        size,
        sha1: typeof record?.sha1 === 'string' ? record.sha1 : '',
        modifiedAt: typeof record?.modified_at === 'string' ? record.modified_at : '',
        parentId,
        ancestorIds
    }
}

function parsePage(payload: unknown): BoxPage {
    const record = asRecord(payload)
    const entries = Array.isArray(record?.entries) ? record.entries : []
    const items = entries.map((entry) => parseItem(entry))
    const marker = typeof record?.next_marker === 'string' && record.next_marker ? record.next_marker : undefined
    return { items, nextMarker: marker }
}

function parseUploaded(payload: unknown): BoxItem {
    const record = asRecord(payload)
    const entries = Array.isArray(record?.entries) ? record.entries : []
    if (entries.length) return parseItem(entries[0])
    return parseItem(payload)
}

export function createBoxHttpClient(args: { accessToken: string; fetch?: FetchImpl }): BoxClient {
    const fetchImpl: FetchImpl = args.fetch ?? ((url, init) => fetch(url, init) as ReturnType<FetchImpl>)
    const headers = (extra?: Record<string, string>): Record<string, string> => {
        if (!args.accessToken) throw new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
        return { Authorization: `Bearer ${args.accessToken}`, Accept: 'application/json', ...extra }
    }

    async function send(method: string, url: string, extra?: { headers?: Record<string, string>; body?: Buffer }) {
        let response: Awaited<ReturnType<FetchImpl>>
        try {
            response = await fetchImpl(url, { method, headers: headers(extra?.headers), body: extra?.body })
        } catch {
            const write = method !== 'GET' && method !== 'HEAD'
            throw new BoxOperationError('transient', BOX_MESSAGES.transient, { retryable: !write, uncertain: write })
        }
        if (!response.ok) await throwForStatus(response, method)
        return response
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
            const url = new URL(`${BOX_API_ORIGIN}/2.0/search`)
            url.searchParams.set('query', query)
            url.searchParams.set('ancestor_folder_ids', ancestorFolderIds.join(','))
            url.searchParams.set('usemarker', 'true')
            url.searchParams.set('limit', String(BOX_PAGE_LIMIT))
            url.searchParams.set('fields', FIELDS)
            if (marker) url.searchParams.set('marker', marker)
            return parsePage(await getJson(url.toString()))
        },
        async getFile(fileId) {
            return parseItem(await getJson(itemUrl('files', fileId)))
        },
        async getFolder(folderId) {
            return parseItem(await getJson(itemUrl('folders', folderId)))
        },
        async download(fileId) {
            const response = await send('GET', `${BOX_API_ORIGIN}/2.0/files/${encodeURIComponent(fileId)}/content`)
            return Buffer.from(await response.arrayBuffer())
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
            return parseUploaded(JSON.parse(await response.text()) as unknown)
        },
        async uploadVersion(input) {
            const built = multipart(input.name || 'upload.txt', input.bytes, input.name ? { name: input.name } : {})
            const response = await send('POST', `${BOX_UPLOAD_ORIGIN}/api/2.0/files/${encodeURIComponent(input.fileId)}/content`, {
                headers: { 'Content-Type': built.contentType, 'If-Match': quotedEtag(input.etag) },
                body: built.body
            })
            return parseUploaded(JSON.parse(await response.text()) as unknown)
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

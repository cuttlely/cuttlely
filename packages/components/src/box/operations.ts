import { createHash } from 'crypto'
import { asBoxError, BoxAuditRecord, BoxOperationError } from './errors'
import {
    BOX_DEFAULT_MAX_FILES,
    BOX_DEFAULT_MAX_PAGES,
    BOX_MAX_ATTEMPTS,
    BOX_MESSAGES,
    BOX_SUPPORTED_EXTENSIONS,
    BOX_TEXT_EXTENSIONS
} from './messages'
import {
    BoxCall,
    BoxConnectionStatus,
    BoxDocument,
    BoxItem,
    BoxReference,
    BoxWriteResult,
    extensionOf,
    IndexedBoxFile,
    IngestResult,
    toBoxReference,
    withinFolders
} from './types'

const refreshLocks = new Map<string, Promise<unknown>>()

export function coordinateTokenRefresh<T>(credentialId: string, refresh: () => Promise<T>): Promise<T> {
    const key = credentialId.trim()
    if (!key) return refresh()
    const existing = refreshLocks.get(key) as Promise<T> | undefined
    if (existing) return existing
    const run = refresh().finally(() => {
        if (refreshLocks.get(key) === run) refreshLocks.delete(key)
    })
    refreshLocks.set(key, run)
    return run
}

export function parseFolderIds(value: unknown): string[] {
    const raw = Array.isArray(value) ? value.join(',') : String(value ?? '')
    const ids = raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    if (!ids.length) throw new BoxOperationError('folder_boundary', BOX_MESSAGES.folderRequired)
    if (ids.some((id) => id.length > 128 || /[\s/\\]/.test(id))) {
        throw new BoxOperationError('folder_boundary', BOX_MESSAGES.folderInvalid)
    }
    return [...new Set(ids)]
}

export function parsePreviousVersions(value: unknown): IndexedBoxFile[] {
    if (value === undefined || value === null || value === '') return []
    let parsed: unknown = value
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value) as unknown
        } catch {
            throw new BoxOperationError('bad_input', BOX_MESSAGES.badPrevious)
        }
    }
    if (!Array.isArray(parsed)) throw new BoxOperationError('bad_input', BOX_MESSAGES.badPrevious)
    const rows: IndexedBoxFile[] = []
    for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') throw new BoxOperationError('bad_input', BOX_MESSAGES.badPrevious)
        const fileId = String((entry as { fileId?: unknown }).fileId ?? '').trim()
        const version = String((entry as { version?: unknown }).version ?? '').trim()
        if (!fileId || !version) throw new BoxOperationError('bad_input', BOX_MESSAGES.badPrevious)
        rows.push({ fileId, version })
    }
    return rows
}

export function selectedActions(value: unknown): string[] | undefined {
    if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean)
    if (typeof value !== 'string' || !value.trim()) return undefined
    try {
        const parsed = JSON.parse(value) as unknown
        if (Array.isArray(parsed)) return parsed.map((item) => String(item)).filter(Boolean)
    } catch {
        return value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
    }
    return undefined
}

const READ_ACTIONS = ['search', 'listFolder', 'getMetadata', 'readContent']
const WRITE_ACTIONS = ['uploadNew', 'uploadVersion']

export function enabledBoxActions(allowWrites: boolean, requested: string[] | undefined): string[] {
    const list = requested === undefined ? READ_ACTIONS : requested
    const allowed = new Set<string>(READ_ACTIONS)
    if (allowWrites) for (const name of WRITE_ACTIONS) allowed.add(name)
    const out: string[] = []
    for (const name of list) if (allowed.has(name) && !out.includes(name)) out.push(name)
    return out
}

export async function defaultTextExtractor(item: BoxItem, bytes: Buffer): Promise<string> {
    const ext = extensionOf(item.name)
    if (!BOX_TEXT_EXTENSIONS.includes(ext)) throw new BoxOperationError('unsupported', BOX_MESSAGES.unsupported)
    if (!bytes.length || bytes.includes(0)) throw new BoxOperationError('unreadable', BOX_MESSAGES.unreadable)
    const text = bytes.toString('utf8')
    if (!text.trim()) throw new BoxOperationError('unreadable', BOX_MESSAGES.unreadable)
    return text
}

function sleepOf(call: BoxCall): (ms: number) => Promise<void> {
    return call.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
}

function assertCall(call: BoxCall): void {
    if (!call.workspaceId || !call.connection.workspaceId || call.workspaceId !== call.connection.workspaceId) {
        throw new BoxOperationError('workspace_mismatch', BOX_MESSAGES.workspace)
    }
    if (!call.connection.folderIds.length) throw new BoxOperationError('folder_boundary', BOX_MESSAGES.folderRequired)
}

async function retryRead<T>(fn: () => Promise<T>, sleep: (ms: number) => Promise<void>): Promise<T> {
    let last: unknown
    for (let attempt = 0; attempt < BOX_MAX_ATTEMPTS; attempt += 1) {
        try {
            return await fn()
        } catch (error) {
            last = error
            const box = asBoxError(error)
            if (!box.retryable || box.uncertain || attempt === BOX_MAX_ATTEMPTS - 1) throw box
            const wait = Math.min(box.retryAfterMs ?? 200 * 2 ** attempt, 2000)
            await sleep(wait)
        }
    }
    throw asBoxError(last)
}

function isFatal(error: BoxOperationError): boolean {
    return error.code === 'auth_failure' || error.code === 'rate_limit' || error.code === 'workspace_mismatch'
}

function contentSha1(bytes: Buffer): string {
    return createHash('sha1').update(bytes).digest('hex')
}

function sameBytes(item: BoxItem, bytes: Buffer): boolean {
    const digest = typeof item.sha1 === 'string' ? item.sha1.trim().toLowerCase() : ''
    if (!digest) return false
    return digest === contentSha1(bytes)
}

function audit(action: string, targetId: string, outcome: string, identity: string, workspaceId: string): BoxAuditRecord {
    return { action, targetId, outcome, identity, workspaceId }
}

function assertName(name: string): void {
    if (!name || name.length > 255 || /["\r\n\\/]/.test(name)) throw new BoxOperationError('bad_input', BOX_MESSAGES.badName)
}

async function actor(call: BoxCall): Promise<string> {
    const user = await retryRead(() => call.client.currentUser(), sleepOf(call))
    if (!user.id) throw new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
    return user.id
}

function allowedExtensions(call: BoxCall): Set<string> {
    const list = call.extensions === undefined ? BOX_SUPPORTED_EXTENSIONS : call.extensions
    return new Set(list.map((ext) => ext.toLowerCase().replace(/^\./, '')))
}

export async function testBoxConnection(call: BoxCall): Promise<BoxConnectionStatus> {
    assertCall(call)
    const user = await actor(call)
    const detail = call.connection.connectionKind === 'shared' ? BOX_MESSAGES.shared : BOX_MESSAGES.connected
    return {
        code: 'connected',
        message: BOX_MESSAGES.connected,
        detail,
        userId: user,
        connectionKind: call.connection.connectionKind,
        folderCount: call.connection.folderIds.length
    }
}

export async function listBoxFolder(
    call: BoxCall,
    folderId: string,
    marker?: string
): Promise<{ items: BoxReference[]; nextMarker?: string }> {
    assertCall(call)
    const folder = await retryRead(() => call.client.getFolder(folderId), sleepOf(call))
    if (!withinFolders(folder, call.connection.folderIds)) throw new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)
    const page = await retryRead(() => call.client.listFolder(folderId, marker), sleepOf(call))
    const items = page.items
        .filter((item) => (item.type === 'file' || item.type === 'folder') && withinFolders(item, call.connection.folderIds))
        .map((item) => toBoxReference(item, call.connection))
    return { items, nextMarker: page.nextMarker }
}

export async function searchBox(
    call: BoxCall,
    query: string,
    marker?: string
): Promise<{ items: BoxReference[]; nextMarker?: string; truncated?: boolean }> {
    assertCall(call)
    const text = query.trim()
    if (!text) throw new BoxOperationError('bad_input', 'Enter words to search for.')
    const page = await retryRead(() => call.client.search(text, call.connection.folderIds, marker), sleepOf(call))
    const items = page.items
        .filter((item) => (item.type === 'file' || item.type === 'folder') && withinFolders(item, call.connection.folderIds))
        .map((item) => toBoxReference(item, call.connection))
    return { items, nextMarker: page.nextMarker, ...(page.truncated ? { truncated: true } : {}) }
}

export async function getBoxMetadata(call: BoxCall, fileId: string): Promise<BoxReference> {
    assertCall(call)
    const item = await retryRead(() => call.client.getFile(fileId), sleepOf(call))
    if (!withinFolders(item, call.connection.folderIds)) throw new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)
    return toBoxReference(item, call.connection)
}

function assertBoxItem(call: BoxCall, item: BoxItem, kind: 'file' | 'folder'): BoxItem {
    if (item.type !== kind || !withinFolders(item, call.connection.folderIds)) {
        throw new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)
    }
    return item
}

async function loadBoxFile(call: BoxCall, fileId: string): Promise<BoxItem> {
    const item = await retryRead(() => call.client.getFile(fileId), sleepOf(call))
    return assertBoxItem(call, item, 'file')
}

async function loadBoxFolder(call: BoxCall, folderId: string): Promise<BoxItem> {
    const folder = await retryRead(() => call.client.getFolder(folderId), sleepOf(call))
    return assertBoxItem(call, folder, 'folder')
}

export async function readBoxFile(call: BoxCall, fileId: string): Promise<{ text: string; reference: BoxReference }> {
    assertCall(call)
    const item = await loadBoxFile(call, fileId)
    if (item.size > call.connection.maxBytes) throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
    if (!allowedExtensions(call).has(extensionOf(item.name))) throw new BoxOperationError('unsupported', BOX_MESSAGES.unsupported)
    const version = item.version
    const bytes = await retryRead(() => call.client.download(fileId, version), sleepOf(call))
    if (bytes.length > call.connection.maxBytes) throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
    await loadBoxFile(call, fileId)
    const extract = call.extract ?? defaultTextExtractor
    const text = await extract(item, bytes)
    if (!text.trim()) throw new BoxOperationError('unreadable', BOX_MESSAGES.unreadable)
    return { text, reference: { ...toBoxReference(item, call.connection), version } }
}

export function boxUnitFingerprint(fileId: string, version: string): string {
    return `${fileId}:${version}`
}

function toDocument(item: BoxItem, text: string, call: BoxCall): BoxDocument {
    const reference = toBoxReference(item, call.connection)
    return {
        pageContent: text,
        metadata: {
            source: reference.link,
            boxFileId: item.id,
            boxVersion: item.version,
            boxEtag: item.etag,
            boxName: item.name,
            boxFolderId: item.parentId,
            boxLink: reference.link,
            boxConnectionKind: call.connection.connectionKind,
            boxAudience: 'destination',
            boxWorkspaceId: call.connection.workspaceId,
            boxSharedConnection: call.connection.connectionKind === 'shared'
        }
    }
}

export interface IngestSelection {
    fileIds?: string[]
    folderIds?: string[]
    recursive?: boolean
    maxFiles?: number
    maxPages?: number
}

export async function ingestBox(
    call: BoxCall,
    selection: IngestSelection,
    previous: IndexedBoxFile[],
    options?: { metadataOnly?: boolean; pinnedVersion?: string }
): Promise<IngestResult> {
    assertCall(call)
    await actor(call)
    const maxFiles = selection.maxFiles && selection.maxFiles > 0 ? selection.maxFiles : BOX_DEFAULT_MAX_FILES
    const maxPages = selection.maxPages && selection.maxPages > 0 ? selection.maxPages : BOX_DEFAULT_MAX_PAGES
    const failures: { fileId: string; code: string }[] = []
    const skipped: { fileId: string; code: string }[] = []
    const candidates: BoxItem[] = []
    let block = false
    let status: 'complete' | 'partial' = 'complete'
    let pages = 0

    const noteFailure = (fileId: string, code: string, blocking = true) => {
        failures.push({ fileId, code })
        if (blocking) block = true
    }

    const consider = (item: BoxItem) => {
        if (item.type !== 'file') return 'keep'
        if (candidates.some((existing) => existing.id === item.id)) return 'keep'
        if (candidates.length >= maxFiles) return 'partial'
        candidates.push(item)
        return candidates.length >= maxFiles ? 'at-cap' : 'keep'
    }

    if (selection.fileIds?.length) {
        for (const fileId of selection.fileIds) {
            if (candidates.length >= maxFiles) {
                status = 'partial'
                break
            }
            try {
                const item = await retryRead(() => call.client.getFile(fileId), sleepOf(call))
                if (!withinFolders(item, call.connection.folderIds)) {
                    noteFailure(fileId, 'outside_boundary')
                    continue
                }
                if (consider(item) === 'partial') {
                    status = 'partial'
                    break
                }
            } catch (error) {
                const box = asBoxError(error)
                if (isFatal(box)) throw box
                if (box.code === 'not_found') continue
                noteFailure(fileId, box.code)
            }
        }
    }

    const roots = selection.folderIds?.length ? selection.folderIds : selection.fileIds?.length ? [] : call.connection.folderIds
    const queue: string[] = []
    const seen = new Set<string>()
    for (const folderId of roots) {
        try {
            const folder = await retryRead(() => call.client.getFolder(folderId), sleepOf(call))
            if (!withinFolders(folder, call.connection.folderIds)) {
                throw new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)
            }
            queue.push(folderId)
        } catch (error) {
            const box = asBoxError(error)
            if (isFatal(box) || box.code === 'outside_boundary' || box.code === 'not_found') throw box
            status = 'partial'
        }
    }

    while (queue.length && status === 'complete') {
        const folderId = queue.shift() as string
        if (seen.has(folderId)) continue
        seen.add(folderId)
        let marker: string | undefined
        for (;;) {
            if (pages >= maxPages) {
                status = 'partial'
                break
            }
            pages += 1
            let page
            try {
                page = await retryRead(() => call.client.listFolder(folderId, marker), sleepOf(call))
            } catch (error) {
                const box = asBoxError(error)
                if (isFatal(box)) throw box
                status = 'partial'
                break
            }
            for (let index = 0; index < page.items.length; index += 1) {
                const item = page.items[index]
                if (!withinFolders(item, call.connection.folderIds)) continue
                if (item.type === 'folder' && selection.recursive) queue.push(item.id)
                if (item.type !== 'file') continue
                const room = consider(item)
                const more = index < page.items.length - 1 || Boolean(page.nextMarker) || queue.length > 0
                if (room === 'partial' || (room === 'at-cap' && more)) {
                    status = 'partial'
                    break
                }
            }
            if (status !== 'complete' || !page.nextMarker) break
            marker = page.nextMarker
        }
    }

    const previousById = new Map(previous.map((row) => [row.fileId, row.version]))
    const kept: { item: BoxItem; text: string }[] = []
    const unchangedItems: BoxItem[] = []
    const listed: BoxItem[] = []
    if (status === 'complete') {
        const allowed = allowedExtensions(call)
        const pinned = options?.pinnedVersion || ''
        for (const item of candidates) {
            const ext = extensionOf(item.name)
            if (!allowed.has(ext)) {
                skipped.push({ fileId: item.id, code: 'unsupported' })
                continue
            }
            if (item.size > call.connection.maxBytes) {
                skipped.push({ fileId: item.id, code: 'too_large' })
                continue
            }
            if (options?.metadataOnly) {
                listed.push(item)
                continue
            }
            if (!pinned && previousById.get(item.id) === item.version) {
                unchangedItems.push(item)
                continue
            }
            if (item.size === 0) {
                noteFailure(item.id, 'unreadable')
                continue
            }
            try {
                const bytes = await retryRead(() => call.client.download(item.id, pinned || item.version), sleepOf(call))
                await loadBoxFile(call, item.id)
                if (bytes.length > call.connection.maxBytes) {
                    skipped.push({ fileId: item.id, code: 'too_large' })
                    continue
                }
                const extract = call.extract ?? defaultTextExtractor
                const text = await extract(item, bytes)
                if (!text.trim()) {
                    noteFailure(item.id, 'unreadable')
                    continue
                }
                kept.push({ item, text })
            } catch (error) {
                const box = asBoxError(error)
                if (isFatal(box)) throw box
                if (box.code === 'unsupported' || box.code === 'too_large') {
                    skipped.push({ fileId: item.id, code: box.code })
                    continue
                }
                noteFailure(item.id, box.code)
            }
        }
    }

    const documents: BoxDocument[] = []
    const outcomes: IngestResult['outcomes'] = []
    for (const item of listed) outcomes.push({ fileId: item.id, version: item.version, outcome: 'processed' })
    for (const item of unchangedItems) outcomes.push({ fileId: item.id, version: item.version, outcome: 'unchanged' })
    for (const row of kept) {
        const version = options?.pinnedVersion || row.item.version
        outcomes.push({ fileId: row.item.id, version, outcome: 'processed' })
        documents.push(toDocument({ ...row.item, version }, row.text, call))
    }
    const keepIds = new Set<string>([
        ...listed.map((item) => item.id),
        ...unchangedItems.map((item) => item.id),
        ...kept.map((row) => row.item.id),
        ...skipped.map((row) => row.fileId)
    ])
    const deleteIndexed = status === 'complete' && !block
    const removedIds = deleteIndexed ? previous.map((row) => row.fileId).filter((id) => !keepIds.has(id)) : []
    return {
        counts: {
            processed: outcomes.filter((row) => row.outcome === 'processed').length,
            unchanged: outcomes.filter((row) => row.outcome === 'unchanged').length,
            skipped: skipped.length,
            failed: failures.length,
            removed: removedIds.length
        },
        documents,
        outcomes,
        removedIds,
        deleteIndexed,
        failures,
        skipped
    }
}

export function documentsForIndex(
    result: IngestResult
): BoxDocument[] & { boxCounts: IngestResult['counts']; boxFiles: IngestResult['outcomes']; boxSkippedIds?: string[] } {
    if (!result.deleteIndexed) {
        const encrypted = result.failures.some(
            (row) => row.code === 'encrypted' || row.code === 'unreadable' || row.code === 'access_denied'
        )
        throw new BoxOperationError('scan_incomplete', encrypted ? BOX_MESSAGES.blocked : BOX_MESSAGES.incomplete)
    }
    const docs = result.documents as BoxDocument[] & {
        boxCounts: IngestResult['counts']
        boxFiles: IngestResult['outcomes']
        boxSkippedIds?: string[]
    }
    docs.boxCounts = result.counts
    docs.boxFiles = result.outcomes
    return docs
}

export async function createBoxFile(call: BoxCall, input: { folderId: string; name: string; bytes: Buffer }): Promise<BoxWriteResult> {
    assertCall(call)
    if (!call.connection.allowWrites) throw new BoxOperationError('write_disabled', BOX_MESSAGES.writeOff)
    assertName(input.name)
    if (!input.bytes.length) throw new BoxOperationError('bad_input', BOX_MESSAGES.emptyFile)
    if (input.bytes.length > call.connection.maxBytes) throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
    if (!call.connection.folderIds.includes(input.folderId)) throw new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)
    const identity = await actor(call)
    await loadBoxFolder(call, input.folderId)
    const existing = await retryRead(() => call.client.findByName(input.folderId, input.name), sleepOf(call))
    if (existing) {
        throw new BoxOperationError('conflict', BOX_MESSAGES.nameConflict, {
            audit: audit('upload', existing.id, 'conflict', identity, call.workspaceId)
        })
    }
    const send = async () => {
        await loadBoxFolder(call, input.folderId)
        const created = await call.client.uploadNew({ folderId: input.folderId, name: input.name, bytes: input.bytes })
        return assertBoxItem(call, created, 'file')
    }
    try {
        const created = await send()
        return {
            reference: toBoxReference(created, call.connection),
            audit: audit('upload', created.id, 'created', identity, call.workspaceId)
        }
    } catch (error) {
        const box = asBoxError(error)
        if (box.code === 'conflict') {
            throw new BoxOperationError('conflict', BOX_MESSAGES.nameConflict, {
                audit: audit('upload', input.folderId, 'conflict', identity, call.workspaceId)
            })
        }
        if (!box.uncertain) throw box
        const found = await retryRead(() => call.client.findByName(input.folderId, input.name), sleepOf(call))
        if (found && sameBytes(found, input.bytes)) {
            assertBoxItem(call, found, 'file')
            return {
                reference: toBoxReference(found, call.connection),
                audit: audit('upload', found.id, 'reconciled', identity, call.workspaceId)
            }
        }
        if (found) {
            throw new BoxOperationError('conflict', BOX_MESSAGES.nameConflict, {
                audit: audit('upload', found.id, 'conflict', identity, call.workspaceId)
            })
        }
        try {
            const created = await send()
            return {
                reference: toBoxReference(created, call.connection),
                audit: audit('upload', created.id, 'created', identity, call.workspaceId)
            }
        } catch (second) {
            const again = asBoxError(second)
            if (again.uncertain) {
                throw new BoxOperationError('uncertain', BOX_MESSAGES.uncertain, {
                    audit: audit('upload', input.folderId, 'uncertain', identity, call.workspaceId)
                })
            }
            throw again
        }
    }
}

export async function updateBoxFile(call: BoxCall, input: { fileId: string; bytes: Buffer; name?: string }): Promise<BoxWriteResult> {
    assertCall(call)
    if (!call.connection.allowWrites) throw new BoxOperationError('write_disabled', BOX_MESSAGES.writeOff)
    if (input.name) assertName(input.name)
    if (!input.bytes.length) throw new BoxOperationError('bad_input', BOX_MESSAGES.emptyFile)
    if (input.bytes.length > call.connection.maxBytes) throw new BoxOperationError('too_large', BOX_MESSAGES.tooLarge)
    const identity = await actor(call)
    const current = await loadBoxFile(call, input.fileId)
    const conflict = (): never => {
        throw new BoxOperationError('conflict', BOX_MESSAGES.versionConflict, {
            audit: audit('upload_version', input.fileId, 'conflict', identity, call.workspaceId)
        })
    }
    const send = async () => {
        const latest = await loadBoxFile(call, input.fileId)
        if (latest.etag !== current.etag) conflict()
        const updated = await call.client.uploadVersion({ fileId: input.fileId, bytes: input.bytes, etag: latest.etag, name: input.name })
        return assertBoxItem(call, updated, 'file')
    }
    try {
        const updated = await send()
        return {
            reference: toBoxReference(updated, call.connection),
            audit: audit('upload_version', updated.id, 'version_created', identity, call.workspaceId)
        }
    } catch (error) {
        const box = asBoxError(error)
        if (box.code === 'conflict') conflict()
        if (!box.uncertain) throw box
        const latest = await loadBoxFile(call, input.fileId)
        if (sameBytes(latest, input.bytes) && latest.etag !== current.etag) {
            return {
                reference: toBoxReference(latest, call.connection),
                audit: audit('upload_version', latest.id, 'reconciled', identity, call.workspaceId)
            }
        }
        if (latest.etag !== current.etag) conflict()
        try {
            const updated = await send()
            return {
                reference: toBoxReference(updated, call.connection),
                audit: audit('upload_version', updated.id, 'version_created', identity, call.workspaceId)
            }
        } catch (second) {
            const again = asBoxError(second)
            if (again.code === 'conflict') conflict()
            if (again.uncertain) {
                throw new BoxOperationError('uncertain', BOX_MESSAGES.uncertain, {
                    audit: audit('upload_version', input.fileId, 'uncertain', identity, call.workspaceId)
                })
            }
            throw again
        }
    }
}

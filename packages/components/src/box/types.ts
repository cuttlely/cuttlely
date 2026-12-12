import { BOX_APP_ORIGIN, BOX_MESSAGES } from './messages'

export interface BoxItem {
    id: string
    type: string
    name: string
    etag: string
    version: string
    size: number
    sha1: string
    modifiedAt: string
    parentId: string
    ancestorIds: string[]
}

export interface BoxPage {
    items: BoxItem[]
    nextMarker?: string
    /** More matches exist past Box's search offset limit. */
    truncated?: boolean
}

export interface BoxClient {
    currentUser(): Promise<{ id: string }>
    listFolder(folderId: string, marker?: string): Promise<BoxPage>
    search(query: string, ancestorFolderIds: string[], marker?: string): Promise<BoxPage>
    getFile(fileId: string): Promise<BoxItem>
    getFolder(folderId: string): Promise<BoxItem>
    download(fileId: string, version?: string): Promise<Buffer>
    findByName(folderId: string, name: string): Promise<BoxItem | null>
    uploadNew(input: { folderId: string; name: string; bytes: Buffer }): Promise<BoxItem>
    uploadVersion(input: { fileId: string; bytes: Buffer; etag: string; name?: string }): Promise<BoxItem>
}

export type BoxConnectionKind = 'user' | 'shared'

export interface BoxConnection {
    workspaceId: string
    connectionKind: BoxConnectionKind
    folderIds: string[]
    allowWrites: boolean
    maxBytes: number
}

export type BoxTextExtractor = (item: BoxItem, bytes: Buffer) => Promise<string>

export interface BoxCall {
    client: BoxClient
    connection: BoxConnection
    workspaceId: string
    sleep?: (ms: number) => Promise<void>
    extract?: BoxTextExtractor
    extensions?: string[]
}

export interface BoxReference {
    fileId: string
    name: string
    version: string
    etag: string
    link: string
    folderId: string
    size: number
    permissionNote?: string
}

export interface BoxDocument {
    pageContent: string
    metadata: {
        source: string
        boxFileId: string
        boxVersion: string
        boxEtag: string
        boxName: string
        boxFolderId: string
        boxLink: string
        boxConnectionKind: BoxConnectionKind
        boxAudience: 'destination'
        boxWorkspaceId: string
        boxSharedConnection: boolean
    }
}

export interface IndexedBoxFile {
    fileId: string
    version: string
}

export interface IngestCounts {
    processed: number
    unchanged: number
    skipped: number
    failed: number
    removed: number
}

export interface IngestResult {
    counts: IngestCounts
    documents: BoxDocument[]
    outcomes: { fileId: string; version: string; outcome: 'processed' | 'unchanged' }[]
    removedIds: string[]
    deleteIndexed: boolean
    failures: { fileId: string; code: string }[]
    skipped: { fileId: string; code: string }[]
}

export interface BoxWriteResult {
    reference: BoxReference
    audit: {
        action: string
        targetId: string
        outcome: string
        identity: string
        workspaceId: string
    }
}

export interface BoxConnectionStatus {
    code: 'connected'
    message: string
    detail: string
    userId: string
    connectionKind: BoxConnectionKind
    folderCount: number
}

export function boxItemLink(item: BoxItem): string {
    const kind = item.type === 'folder' ? 'folder' : 'file'
    return `${BOX_APP_ORIGIN}/${kind}/${encodeURIComponent(item.id)}`
}

export function toBoxReference(item: BoxItem, connection: BoxConnection): BoxReference {
    return {
        fileId: item.id,
        name: item.name,
        version: item.version,
        etag: item.etag,
        link: boxItemLink(item),
        folderId: item.type === 'folder' ? item.id : item.parentId,
        size: item.size,
        ...(connection.connectionKind === 'shared' ? { permissionNote: BOX_MESSAGES.shared } : {})
    }
}

export function withinFolders(item: BoxItem, folderIds: string[]): boolean {
    const allowed = new Set(folderIds)
    if (item.type === 'folder' && allowed.has(item.id)) return true
    return item.ancestorIds.some((id) => allowed.has(id))
}

export function extensionOf(name: string): string {
    const base = name.split(/[/\\]/).pop() || ''
    const dot = base.lastIndexOf('.')
    if (dot <= 0) return ''
    return base.slice(dot + 1).toLowerCase()
}

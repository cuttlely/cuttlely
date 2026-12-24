import type { EntityManager } from 'typeorm'
import { adapterForCredential, adapterForNode, catalogAdapters, postgresCatalog } from './catalogAdapter'
import { savedPins } from './savedPins'
import { createHash, randomUUID } from 'node:crypto'
import { Credential } from '../../database/entities/Credential'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { databaseEntities, decryptCredentialData } from '../../utils'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import credentialsService from '../credentials'
import flowDraftsService from '../flow-drafts'
import { QueryLabError } from './types'
import { assertExactRequest, parseSettings, queryLabVisible } from './validation'
import { withQueryLabLease } from './rateLimit'

export type CatalogDescriptor = {
    v: 1
    id: string
    w: string
    c: string
    u: string
    s: string[]
    f: string
    e: number
}

type CatalogSnapshot = {
    catalogId: string
    key: string
    workspaceId: string
    credentialId: string
    credentialUpdatedDate: string
    schemas: string[]
    fingerprint: string
    fetchedAt: number
    expiresAt: number
    size: number
    relations: any[]
    details: Map<string, any>
}

const TTL_MS = 30_000
const MAX_SNAPSHOTS = 100
const MAX_TOTAL_BYTES = 16 * 1024 * 1024
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024
const snapshots = new Map<string, CatalogSnapshot>()
// Keep only the last observed fingerprint when the short-lived column cache expires.
// It can detect drift but cannot authorize a new approval or provide catalog details.
const observed = new Map<string, { fingerprint: string; expires: number }>()
const observationKey = (workspace: string, credential: string, revision: string) => JSON.stringify([workspace, credential, revision])
function remember(snapshot: CatalogSnapshot) {
    const key = observationKey(snapshot.workspaceId, snapshot.credentialId, snapshot.credentialUpdatedDate)
    observed.delete(key)
    observed.set(key, { fingerprint: snapshot.fingerprint, expires: Date.now() + 3600000 })
    if (observed.size > MAX_SNAPSHOTS) observed.delete(observed.keys().next().value as string)
}
export function lastCatalogFingerprint(workspace: string, credential: string, revision: string) {
    const entry = observed.get(observationKey(workspace, credential, revision))
    return entry && entry.expires > Date.now() ? entry.fingerprint : null
}
const byKey = new Map<string, string>()
let totalBytes = 0

function stableStringify(value: any): string {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
    if (value && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
            .join(',')}}`
    }
    return JSON.stringify(value == null ? null : value)
}

function fingerprintOf(relations: any[], details: Map<string, any>): string {
    const identity = relations.map((relation) => {
        const detail = details.get(relation.name)
        return {
            name: relation.name,
            schema: relation.schema,
            relation: relation.relation,
            kind: relation.kind,
            isPartition: relation.isPartition,
            columns: (detail?.columns || []).map((column: any) => ({
                name: column.name,
                ordinal: column.ordinal,
                type: column.type,
                nullable: column.nullable
            })),
            primaryKey: detail?.primaryKey || [],
            uniqueKeys: detail?.uniqueKeys || [],
            foreignKeys: detail?.foreignKeys || [],
            baseRelations: detail?.baseRelations
        }
    })
    return createHash('sha256').update(JSON.stringify(identity)).digest('hex')
}

function removeSnapshot(id: string): void {
    const current = snapshots.get(id)
    if (!current) return
    snapshots.delete(id)
    if (byKey.get(current.key) === id) byKey.delete(current.key)
    totalBytes -= current.size
}

function sweep(now = Date.now()): void {
    for (const [id, snapshot] of snapshots) if (snapshot.expiresAt <= now) removeSnapshot(id)
    while (snapshots.size > MAX_SNAPSHOTS || totalBytes > MAX_TOTAL_BYTES) removeSnapshot(snapshots.keys().next().value as string)
}

function touch(snapshot: CatalogSnapshot): void {
    snapshots.delete(snapshot.catalogId)
    snapshots.set(snapshot.catalogId, snapshot)
}

const CATALOG_ID_PREFIX = 'qlc1_'
const MAX_CATALOG_ID_BYTES = 4096

export function encodeCatalogId(descriptor: CatalogDescriptor): string {
    return CATALOG_ID_PREFIX + Buffer.from(JSON.stringify(descriptor), 'utf8').toString('base64url')
}

export function decodeCatalogId(value: unknown): CatalogDescriptor | null {
    if (typeof value !== 'string' || !value.startsWith(CATALOG_ID_PREFIX) || Buffer.byteLength(value, 'utf8') > MAX_CATALOG_ID_BYTES) {
        return null
    }
    try {
        const parsed = JSON.parse(Buffer.from(value.slice(CATALOG_ID_PREFIX.length), 'base64url').toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.v !== 1) return null
        if (
            typeof parsed.id !== 'string' ||
            !parsed.id ||
            parsed.id.length > 64 ||
            typeof parsed.w !== 'string' ||
            !parsed.w ||
            parsed.w.length > 128 ||
            typeof parsed.c !== 'string' ||
            !parsed.c ||
            parsed.c.length > 128 ||
            typeof parsed.u !== 'string' ||
            !parsed.u ||
            parsed.u.length > 64 ||
            typeof parsed.f !== 'string' ||
            !/^[0-9a-f]{64}$/.test(parsed.f) ||
            !Array.isArray(parsed.s) ||
            parsed.s.length > 20 ||
            parsed.s.some((item: unknown) => typeof item !== 'string' || !item || item.length > 128) ||
            typeof parsed.e !== 'number' ||
            !Number.isInteger(parsed.e) ||
            parsed.e <= 0
        ) {
            return null
        }
        return {
            v: 1,
            id: parsed.id,
            w: parsed.w,
            c: parsed.c,
            u: parsed.u,
            s: parsed.s,
            f: parsed.f,
            e: parsed.e
        }
    } catch {
        return null
    }
}

function cursor(catalogId: string, offset: number): string {
    return Buffer.from(JSON.stringify({ v: 1, catalogId, offset }), 'utf8').toString('base64url')
}

function readCursor(value: unknown): { catalogId: string; offset: number } | null {
    if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > MAX_CATALOG_ID_BYTES + 256) return null
    try {
        const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
        if (parsed?.v !== 1 || typeof parsed.catalogId !== 'string' || !Number.isInteger(parsed.offset) || parsed.offset < 0) return null
        return parsed
    } catch {
        return null
    }
}

async function authorizedCredential(credentialId: string, workspaceId: string, manager?: EntityManager): Promise<Credential> {
    await credentialsService.assertCredentialInWorkspace(credentialId, workspaceId, manager).catch(() => {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'The Query Lab credential is unavailable.')
    })
    const credential = await (manager ?? getRunningExpressApp().AppDataSource).getRepository(Credential).findOneBy({ id: credentialId })
    if (!credential || !catalogAdapters.some((a) => a.credentialName === credential.credentialName)) {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'The Query Lab credential is unavailable.')
    }
    return credential
}

async function connectionReader(credentialId: string, workspaceId: string, credentialName: string) {
    const { getCredentialData, readRemoteCatalog } = await import('@cuttlely/components')
    const app = getRunningExpressApp()
    const data = await getCredentialData(credentialId, { appDataSource: app.AppDataSource, databaseEntities, workspaceId })
    const adapter = adapterForCredential(credentialName)
    if (adapter.dialect === 'postgres') {
        const url = await postgresCatalog.resolve(data)
        return (schemas: string[]) => postgresCatalog.read(url, schemas)
    }
    return (schemas: string[]) => readRemoteCatalog(adapter.dialect, data, schemas)
}

async function authorizedFlow(chatflowId: string, workspaceId: string, configRevision: unknown) {
    const flow = await getRunningExpressApp().AppDataSource.getRepository(ChatFlow).findOneBy({ id: chatflowId, workspaceId })
    const settings = flow ? parseSettings(flow.chatbotConfig) : null
    if (!flow || flow.type !== 'HARNESS') throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.')
    if (!queryLabVisible(flow.type, settings)) throw new QueryLabError(404, 'QL_DISABLED', 'Query Lab is not enabled for this harness.')
    if (settings!.revision !== configRevision)
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Query Lab settings changed. Reload and try again.')
    return flow
}

async function graphFor(flow: ChatFlow, canvas?: unknown): Promise<any> {
    let text: unknown
    if (canvas === undefined) text = await flowDraftsService.flowDataForTestChat(flow)
    else {
        if (!canvas || typeof canvas !== 'object' || Array.isArray(canvas)) {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The editor snapshot is invalid.')
        }
        const snapshot = canvas as Record<string, any>
        if (
            Object.keys(snapshot).some((key) => !['flowData', 'base', 'editorRevision'].includes(key)) ||
            typeof snapshot.flowData !== 'string' ||
            Buffer.byteLength(snapshot.flowData, 'utf8') > 2 * 1024 * 1024 ||
            !Number.isInteger(snapshot.editorRevision) ||
            snapshot.editorRevision < 0 ||
            !snapshot.base ||
            typeof snapshot.base !== 'object' ||
            Array.isArray(snapshot.base) ||
            Object.keys(snapshot.base).some((key) => !['expectedDraftHash', 'expectedLiveUpdatedDate'].includes(key))
        ) {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The editor snapshot is invalid.')
        }
        const status = await flowDraftsService.getDraftStatus(flow)
        const currentDraft = status.draft?.hash || null
        const currentLive = new Date(flow.updatedDate).toISOString()
        if (snapshot.base.expectedDraftHash !== currentDraft || snapshot.base.expectedLiveUpdatedDate !== currentLive) {
            throw new QueryLabError(409, 'QL_GRAPH_CHANGED', 'The harness changed after this editor snapshot. Refresh and try again.')
        }
        text = snapshot.flowData
    }
    try {
        const graph = typeof text === 'string' ? JSON.parse(text) : text
        if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error('bad graph')
        return graph
    } catch {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The harness canvas is invalid.')
    }
}

function assertNode(graph: any, nodeId: unknown, credentialId: unknown, credentialName: string): void {
    const node = graph.nodes.find((item: any) => item?.id === nodeId)
    if (!node || adapterForNode(node.data?.name)?.credentialName !== credentialName || node.data?.credential !== credentialId) {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'The Query Lab connection is unavailable on this harness.')
    }
}

async function loadSnapshot(
    chatflowId: string,
    workspaceId: string,
    request: Record<string, unknown>,
    refresh: boolean,
    actorKey: string
): Promise<CatalogSnapshot> {
    const credentialId = String(request.credentialId || '')
    const credential = await authorizedCredential(credentialId, workspaceId)
    const flow = await authorizedFlow(chatflowId, workspaceId, request.configRevision)
    assertNode(await graphFor(flow, request.canvas), request.nodeId, credentialId, credential.credentialName)
    const schemas = Array.isArray(request.schemas) ? [...new Set(request.schemas.map(String))].sort() : []
    if (schemas.length > 20 || schemas.some((value) => !value || value.length > 128))
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The schema filter is invalid.')
    const credentialUpdatedDate = new Date(credential.updatedDate).toISOString()
    const key = JSON.stringify([workspaceId, credentialId, credentialUpdatedDate, schemas])
    sweep()
    const currentId = byKey.get(key)
    const current = currentId ? snapshots.get(currentId) : undefined
    if (!refresh && current && current.expiresAt > Date.now()) {
        touch(current)
        return current
    }
    const loaded = await introspectAuthorizedConnection({
        chatflowId,
        workspaceId,
        credentialId,
        schemas,
        actorKey,
        credentialName: credential.credentialName
    })
    const fingerprint = fingerprintOf(loaded.relations, loaded.details)
    const fetchedAt = Date.now()
    const expiresAt = fetchedAt + TTL_MS
    const serialized = JSON.stringify({ relations: loaded.relations, details: [...loaded.details] })
    const size = Buffer.byteLength(serialized, 'utf8')
    if (size > MAX_SNAPSHOT_BYTES)
        throw new QueryLabError(422, 'QL_CATALOG_TOO_LARGE', 'Narrow the schema selection before loading this catalog.')
    const catalogId = encodeCatalogId({
        v: 1,
        id: randomUUID(),
        w: workspaceId,
        c: credentialId,
        u: credentialUpdatedDate,
        s: schemas,
        f: fingerprint,
        e: expiresAt
    })
    const snapshot: CatalogSnapshot = {
        catalogId,
        key,
        workspaceId,
        credentialId,
        credentialUpdatedDate,
        schemas,
        fingerprint,
        fetchedAt,
        expiresAt,
        size,
        relations: loaded.relations,
        details: loaded.details
    }
    if (currentId) removeSnapshot(currentId)
    snapshots.set(snapshot.catalogId, snapshot)
    remember(snapshot)
    byKey.set(key, snapshot.catalogId)
    totalBytes += size
    sweep()
    return snapshot
}

async function introspectAuthorizedConnection(params: {
    credentialName: string
    chatflowId: string
    workspaceId: string
    credentialId: string
    schemas: string[]
    actorKey: string
}) {
    const read = await connectionReader(params.credentialId, params.workspaceId, params.credentialName)
    try {
        return await withQueryLabLease(
            getRunningExpressApp().AppDataSource,
            {
                workspaceId: params.workspaceId,
                actorKey: params.actorKey,
                chatflowId: params.chatflowId,
                credentialId: params.credentialId,
                kind: 'catalog',
                workspaceCap: 4,
                actorHarnessCap: 1,
                credentialCap: 1
            },
            async () => {
                return read(params.schemas)
            }
        )
    } catch (error) {
        if (error instanceof QueryLabError) throw error
        if ((error as any)?.code === 'QL_CATALOG_TOO_LARGE')
            throw new QueryLabError(422, 'QL_CATALOG_TOO_LARGE', 'Narrow the schema selection before loading this catalog.')
        if ((error as any)?.code === 'QL_SOURCE_PERMISSION')
            throw new QueryLabError(
                403,
                'QL_SOURCE_PERMISSION',
                'Check the service principal access to the SQL warehouse, catalog and allowed schemas.'
            )
        if ((error as any)?.code === 'QL_SOURCE_TIMEOUT')
            throw new QueryLabError(
                504,
                'QL_SOURCE_TIMEOUT',
                'The Databricks catalog read timed out. Check that the SQL warehouse is running, then retry.',
                { retryable: true }
            )
        if ((error as any)?.code === 'QL_SOURCE_RESULT_BUDGET')
            throw new QueryLabError(422, 'QL_SOURCE_RESULT_BUDGET', 'Narrow the schema selection before loading the Databricks catalog.')
        throw new QueryLabError(502, 'QL_DATABASE_UNAVAILABLE', 'The source catalog is unavailable.', { retryable: true })
    }
}

async function resolveSnapshotByCatalogId(params: {
    catalogId: string
    chatflowId: string
    workspaceId: string
    credentialId: string
    actorKey: string
    missingCode: 'QL_CATALOG_STALE' | 'QL_SYNC_REQUIRED'
    missingMessage: string
    credentialChangedCode: 'QL_CATALOG_STALE' | 'QL_CREDENTIAL_CHANGED'
    credentialChangedMessage: string
}): Promise<{ snapshot: CatalogSnapshot; currentVersion: string }> {
    const local = snapshots.get(params.catalogId)
    if (local) {
        if (local.expiresAt <= Date.now()) throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
        if (local.workspaceId !== params.workspaceId || local.credentialId !== params.credentialId) {
            throw new QueryLabError(404, 'QL_NOT_FOUND', 'Catalog not found.')
        }
        const credential = await authorizedCredential(params.credentialId, params.workspaceId)
        const currentVersion = new Date(credential.updatedDate).toISOString()
        if (currentVersion !== local.credentialUpdatedDate) {
            throw new QueryLabError(409, params.credentialChangedCode, params.credentialChangedMessage)
        }
        touch(local)
        return { snapshot: local, currentVersion }
    }

    // Replica / restart / cache miss: decode bounded descriptor, re-authorize, re-introspect, and verify fingerprint.
    const desc = decodeCatalogId(params.catalogId)
    if (!desc) throw new QueryLabError(409, params.missingCode, params.missingMessage)
    if (desc.w !== params.workspaceId || desc.c !== params.credentialId) {
        throw new QueryLabError(404, 'QL_NOT_FOUND', 'Catalog not found.')
    }
    if (desc.e <= Date.now()) throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
    const credential = await authorizedCredential(params.credentialId, params.workspaceId)
    const currentVersion = new Date(credential.updatedDate).toISOString()
    if (currentVersion !== desc.u) {
        throw new QueryLabError(409, params.credentialChangedCode, params.credentialChangedMessage)
    }
    const schemas = [...new Set(desc.s)].sort()
    const loaded = await introspectAuthorizedConnection({
        credentialName: credential.credentialName,
        chatflowId: params.chatflowId,
        workspaceId: params.workspaceId,
        credentialId: params.credentialId,
        schemas,
        actorKey: params.actorKey
    })
    const fingerprint = fingerprintOf(loaded.relations, loaded.details)
    if (fingerprint !== desc.f) {
        throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
    }
    const now = Date.now()
    const expiresAt = Math.min(desc.e, now + TTL_MS)
    if (expiresAt <= now) throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
    const serialized = JSON.stringify({ relations: loaded.relations, details: [...loaded.details] })
    const size = Buffer.byteLength(serialized, 'utf8')
    if (size > MAX_SNAPSHOT_BYTES)
        throw new QueryLabError(422, 'QL_CATALOG_TOO_LARGE', 'Narrow the schema selection before loading this catalog.')
    const key = JSON.stringify([params.workspaceId, params.credentialId, currentVersion, schemas])
    const reconstructed: CatalogSnapshot = {
        catalogId: params.catalogId,
        key,
        workspaceId: params.workspaceId,
        credentialId: params.credentialId,
        credentialUpdatedDate: currentVersion,
        schemas,
        fingerprint,
        fetchedAt: now,
        expiresAt,
        size,
        relations: loaded.relations,
        details: loaded.details
    }
    const existingId = byKey.get(key)
    if (existingId && existingId !== params.catalogId) removeSnapshot(existingId)
    snapshots.set(reconstructed.catalogId, reconstructed)
    remember(reconstructed)
    byKey.set(key, reconstructed.catalogId)
    totalBytes += size
    sweep()
    return { snapshot: reconstructed, currentVersion }
}

function page(snapshot: CatalogSnapshot, offset: number) {
    const relations = snapshot.relations.slice(offset, offset + 50).map(({ snapshotOid: _snapshotOid, ...relation }) => relation)
    const next = offset + relations.length < snapshot.relations.length ? cursor(snapshot.catalogId, offset + relations.length) : null
    const schemaCounts = new Map<string, number>()
    for (const relation of snapshot.relations) schemaCounts.set(relation.schema, (schemaCounts.get(relation.schema) || 0) + 1)
    return {
        catalogId: snapshot.catalogId,
        catalogFingerprint: snapshot.fingerprint,
        fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
        expiresAt: new Date(snapshot.expiresAt).toISOString(),
        schemas: [...schemaCounts].map(([name, relationCount]) => ({ name, relationCount })),
        relations,
        nextCursor: next,
        complete: true
    }
}

export async function introspectQueryLabCatalog(chatflowId: string, workspaceId: string, actorKey: string, body: unknown) {
    const request = assertExactRequest(body, ['nodeId', 'credentialId', 'configRevision', 'canvas', 'schemas', 'refresh', 'cursor'])
    if (
        typeof request.nodeId !== 'string' ||
        !request.nodeId ||
        typeof request.credentialId !== 'string' ||
        !request.credentialId ||
        !Number.isInteger(request.configRevision)
    ) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The catalog request is invalid.')
    }
    const decoded = readCursor(request.cursor)
    if (request.cursor !== undefined && !decoded) throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
    if (decoded) {
        const flow = await authorizedFlow(chatflowId, workspaceId, request.configRevision)
        assertNode(
            await graphFor(flow, request.canvas),
            request.nodeId,
            request.credentialId,
            (await authorizedCredential(String(request.credentialId), workspaceId)).credentialName
        )
        const { snapshot } = await resolveSnapshotByCatalogId({
            catalogId: decoded.catalogId,
            chatflowId,
            workspaceId,
            credentialId: String(request.credentialId),
            actorKey,
            missingCode: 'QL_CATALOG_STALE',
            missingMessage: 'Refresh the source catalog.',
            credentialChangedCode: 'QL_CATALOG_STALE',
            credentialChangedMessage: 'Refresh the source catalog.'
        })
        return page(snapshot, decoded.offset)
    }
    return page(await loadSnapshot(chatflowId, workspaceId, request, request.refresh === true, actorKey), 0)
}

export async function describeQueryLabRelation(chatflowId: string, workspaceId: string, body: unknown, actorKey = 'relation') {
    const request = assertExactRequest(body, [
        'nodeId',
        'credentialId',
        'catalogId',
        'relationName',
        'columnCursor',
        'configRevision',
        'canvas'
    ])
    if (
        typeof request.nodeId !== 'string' ||
        !request.nodeId ||
        typeof request.credentialId !== 'string' ||
        !request.credentialId ||
        typeof request.catalogId !== 'string' ||
        !request.catalogId ||
        typeof request.relationName !== 'string' ||
        !request.relationName ||
        !Number.isInteger(request.configRevision)
    ) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The relation request is invalid.')
    }
    const flow = await authorizedFlow(chatflowId, workspaceId, request.configRevision)
    assertNode(
        await graphFor(flow, request.canvas),
        request.nodeId,
        request.credentialId,
        (await authorizedCredential(String(request.credentialId), workspaceId)).credentialName
    )
    const { snapshot } = await resolveSnapshotByCatalogId({
        catalogId: String(request.catalogId || ''),
        chatflowId,
        workspaceId,
        credentialId: String(request.credentialId || ''),
        actorKey,
        missingCode: 'QL_CATALOG_STALE',
        missingMessage: 'Refresh the source catalog.',
        credentialChangedCode: 'QL_CATALOG_STALE',
        credentialChangedMessage: 'Refresh the source catalog.'
    })
    const detail = snapshot.details.get(String(request.relationName || ''))
    if (!detail) throw new QueryLabError(422, 'QL_RELATION_UNAVAILABLE', 'The selected relation is unavailable.')
    let offset = 0
    if (request.columnCursor !== undefined) {
        const decoded = readCursor(request.columnCursor)
        if (!decoded || decoded.catalogId !== snapshot.catalogId)
            throw new QueryLabError(409, 'QL_CATALOG_STALE', 'Refresh the source catalog.')
        offset = decoded.offset
    }
    const columns = detail.columns.slice(offset, offset + 200)
    const nextColumnCursor = offset + columns.length < detail.columns.length ? cursor(snapshot.catalogId, offset + columns.length) : null
    touch(snapshot)
    const { snapshotOid: _snapshotOid, ...relation } = detail.relation
    return { catalogId: snapshot.catalogId, ...detail, relation, columns, nextColumnCursor }
}

export async function validateQueryLabCatalogSelections(
    workspaceId: string,
    catalogs: Array<{ nodeId: string; catalogId: string }>,
    canvas: any,
    changes: any[],
    context: { chatflowId?: string; actorKey?: string } = {}
): Promise<number> {
    const references = new Map<string, string>()
    for (const reference of catalogs) {
        if (
            !reference ||
            typeof reference.nodeId !== 'string' ||
            !reference.nodeId ||
            typeof reference.catalogId !== 'string' ||
            !reference.catalogId ||
            references.has(reference.nodeId)
        ) {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The catalog references are invalid.')
        }
        references.set(reference.nodeId, reference.catalogId)
    }
    let verified = 0
    for (const change of changes) {
        const sourceNodeId = String(change.sourceNodeId || change.nodeId || '')
        const node = canvas.nodes.find((item: any) => item?.id === sourceNodeId)
        const catalogId = references.get(sourceNodeId) || ''
        if (!catalogId) throw new QueryLabError(409, 'QL_SYNC_REQUIRED', 'Load the source catalog before applying this scope.')
        const { snapshot, currentVersion } = await resolveSnapshotByCatalogId({
            catalogId,
            chatflowId: context.chatflowId || 'preview',
            workspaceId,
            credentialId: String(node?.data?.credential || ''),
            actorKey: context.actorKey || 'preview',
            missingCode: 'QL_SYNC_REQUIRED',
            missingMessage: 'Load the source catalog before applying this scope.',
            credentialChangedCode: 'QL_CREDENTIAL_CHANGED',
            credentialChangedMessage: 'The Query Lab credential changed. Refresh its catalog.'
        })
        const available = new Set(snapshot.relations.map((relation) => relation.name))
        if (change.after.relations.some((name: string) => !available.has(name))) {
            throw new QueryLabError(422, 'QL_RELATION_UNAVAILABLE', 'A selected relation is unavailable.')
        }
        change.credentialUpdatedDate = currentVersion
        const priorCredentialVersion = node?.data?.queryLabManaged?.credentialUpdatedDate
        if (shouldInvalidatePinsForCredential(priorCredentialVersion, currentVersion)) {
            change.invalidatePinIds = (savedPins(node?.data?.inputs?.pinnedQueries) || [])
                .map((pin: any) => pin?.id)
                .filter((id: unknown) => typeof id === 'string')
        }
        change.materializedFingerprint = createHash('sha256')
            .update(
                stableStringify({
                    version: 1,
                    credentialId: node?.data?.credential || '',
                    credentialUpdatedDate: currentVersion,
                    analystRelations: change.after.relations,
                    analystDenyAll: change.after.denyAll
                })
            )
            .digest('hex')
        verified += change.after.relations.length
        touch(snapshot)
    }
    return verified
}

export function shouldInvalidatePinsForCredential(priorCredentialVersion: unknown, currentVersion: string): boolean {
    return typeof priorCredentialVersion === 'string' && Boolean(priorCredentialVersion) && priorCredentialVersion !== currentVersion
}

export function resetQueryLabCatalogForTests(): void {
    snapshots.clear()
    observed.clear()
    byKey.clear()
    totalBytes = 0
}

export async function lookupQueryLabCredentialRevision(
    credentialId: string,
    workspaceId: string,
    manager?: EntityManager
): Promise<string> {
    try {
        const credential = await authorizedCredential(credentialId, workspaceId, manager)
        return new Date(credential.updatedDate).toISOString()
    } catch (error) {
        if (error instanceof QueryLabError && error.statusCode === 404) return ''
        throw error
    }
}

export function lookupLiveQueryLabCatalogIdentity(workspaceId: string, credentialId: string, credentialUpdatedDate: string) {
    sweep()
    // Map order is LRU, so choose by fetch time, never by cache position.
    let latest: CatalogSnapshot | undefined
    for (const snapshot of snapshots.values()) {
        if (
            snapshot.workspaceId !== workspaceId ||
            snapshot.credentialId !== credentialId ||
            snapshot.credentialUpdatedDate !== credentialUpdatedDate
        )
            continue
        if (!latest || snapshot.fetchedAt >= latest.fetchedAt) latest = snapshot
    }
    return latest ? { catalogId: latest.catalogId, fingerprint: latest.fingerprint } : null
}

export function catalogSources(workspaceId: string, credentialId: string, catalogId: string, schema: string, name: string): string[] {
    const snapshot = snapshots.get(catalogId)
    if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.credentialId !== credentialId || snapshot.expiresAt <= Date.now())
        return []
    const relation = snapshot.relations.find((item) => item.schema === schema && item.relation === name)
    if (!relation) return []
    const bases = snapshot.details.get(relation.name)?.baseRelations
    return Array.isArray(bases) && bases.length ? bases : [relation.name]
}

export function lookupQueryLabCatalogColumns(
    workspaceId: string,
    credentialId: string,
    catalogId: string,
    schema: string,
    name: string
): string[] | null {
    const snapshot = snapshots.get(catalogId)
    if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.credentialId !== credentialId || snapshot.expiresAt <= Date.now())
        return null
    const relation = snapshot.relations.find((item) => item.schema === schema && item.relation === name)
    if (!relation) return null
    const columns = snapshot.details.get(relation.name)?.columns || []
    return columns.map((column: any) => String(column?.name || '')).filter(Boolean)
}

export function seedQueryLabCatalogSnapshotForTest(input: {
    workspaceId: string
    credentialId: string
    relations: Array<{ schema: string; relation: string; columns: string[] }>
    ttlMs?: number
    fingerprint?: string
    credentialUpdatedDate?: string
}): void {
    const fetchedAt = Date.now()
    const expiresAt = fetchedAt + (input.ttlMs ?? TTL_MS)
    const relations = input.relations.map((item) => ({
        name: `${item.schema}.${item.relation}`,
        schema: item.schema,
        relation: item.relation,
        kind: 'table'
    }))
    const details = new Map(
        relations.map((relation, index) => [
            relation.name,
            { relation, columns: input.relations[index].columns.map((name) => ({ name })), primaryKey: [], uniqueKeys: [], foreignKeys: [] }
        ])
    )
    const catalogId = `test-${randomUUID()}`
    const snapshot: CatalogSnapshot = {
        catalogId,
        key: JSON.stringify([input.workspaceId, input.credentialId, 'test', []]),
        workspaceId: input.workspaceId,
        credentialId: input.credentialId,
        credentialUpdatedDate: input.credentialUpdatedDate || 'test',
        schemas: [],
        fingerprint: input.fingerprint || 'test',
        fetchedAt,
        expiresAt,
        size: 1,
        relations,
        details
    }
    snapshots.set(catalogId, snapshot)
    remember(snapshot)
    byKey.set(snapshot.key, catalogId)
}

export async function loadQueryLabCatalogSnapshotForSuggestions(input: {
    chatflowId: string
    workspaceId: string
    nodeId: string
    credentialId: string
    catalogId: string
    actorKey?: string
}) {
    const { snapshot } = await resolveSnapshotByCatalogId({
        catalogId: input.catalogId,
        chatflowId: input.chatflowId,
        workspaceId: input.workspaceId,
        credentialId: input.credentialId,
        actorKey: input.actorKey || 'suggestions',
        missingCode: 'QL_CATALOG_STALE',
        missingMessage: 'Catalog snapshot is stale or unavailable. Refresh the catalog and try again.',
        credentialChangedCode: 'QL_CREDENTIAL_CHANGED',
        credentialChangedMessage: 'The Query Lab credential changed. Refresh its catalog.'
    })
    return {
        catalogId: snapshot.catalogId,
        catalogFingerprint: snapshot.fingerprint,
        fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
        relations: snapshot.relations.map(({ snapshotOid: _snapshotOid, ...relation }) => ({
            ...relation,
            columns: snapshot.details.get(relation.name)?.columns || []
        })),
        totalRelations: snapshot.relations.length
    }
}

// Personal summaries require explicit consent on a local credential. A
// workspace share or a specialist's table grant alone cannot authorize them.
export async function summaryConnection(workspaceId: string, credentialId: string) {
    const db = getRunningExpressApp().AppDataSource
    const credential = await db.getRepository(Credential).findOneBy({ id: credentialId, workspaceId, credentialName: 'PostgresUrl' })
    const denied = () =>
        new QueryLabError(
            403,
            'QL_FORBIDDEN',
            'Choose a PostgreSQL connection created in this workspace with private dashboard summaries enabled.'
        )
    if (!credential || credential.workspaceId !== workspaceId || credential.credentialName !== 'PostgresUrl') throw denied()
    const data = await decryptCredentialData(credential.encryptedData, undefined, undefined, ['credential', credential.id]).catch(
        () => null
    )
    if (data?.allowDashboardSummaries !== true) throw denied()
    const url = await postgresCatalog.resolve(data).catch(() => {
        throw new QueryLabError(422, 'QL_APPLICATION_DATABASE', 'Use a separate reporting database with a read-only PostgreSQL login.')
    })
    return { db, url, updatedDate: credential.updatedDate }
}

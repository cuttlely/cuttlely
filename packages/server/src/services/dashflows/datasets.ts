import { DashUpload } from '../../database/entities/DashUpload'
import { parseFileData, fileHash, fileSource } from './uploadedData'
import { createHash, randomUUID } from 'node:crypto'
import { Request } from 'express'
import { DashDatasetVersion } from '../../database/entities/DashDatasetVersion'
import { AppError } from '../../errors/appError'
import { nodeGuard, testDatasetPin, describeDatasetRelation, datasetCredentialReadable, pinnedSourceVerifier } from '../pinned-queries'
import { loadHarness } from '../harnesses'
import { queryReady, type SavedQuery } from '../import-verify/stamps'
import { assertExactKeys } from '../pinned-queries/sql'

async function repository() {
    const { getRunningExpressApp } = await import('../../utils/getRunningExpressApp')
    return getRunningExpressApp().AppDataSource.getRepository(DashDatasetVersion)
}

// Only persisted inputs from a published, explicitly granted node may supply the connection and SQL guard.
function bindings(record: any) {
    const result = new Map<string, { binding: any; relations: string[]; guardHash: string }>()
    for (const specialist of record?.specialists || []) {
        for (const binding of [...(specialist.modules || []), ...(specialist.mcpServers || [])]) {
            const inputs = binding.inputs || {}
            if (binding.nodeName !== 'postgreSQLMCP' || inputs.allowDashflowDatasets !== true || !binding.nodeId || !binding.credential)
                continue
            const guard = nodeGuard().nodeGuardSettings(inputs)
            if (
                !guard.relations.length ||
                Object.keys(binding.upstream || {}).length ||
                (binding.nodeData?.credential && binding.nodeData.credential !== binding.credential)
            )
                continue
            const guardHash = createHash('sha256')
                .update(JSON.stringify([binding.credential, guard]))
                .digest('hex')
            result.set(binding.nodeId, { binding, relations: guard.relations, guardHash })
        }
    }
    return result
}
// Called only with IDs from the scoped editor inventory. No credential identifiers leave the server.
export function sameDatasetConnection(record: any, ids: string[]) {
    const approved = bindings(record)
    const first = approved.get(ids[0])
    return !!first && ids.every((id) => approved.get(id)?.binding.credential === first.binding.credential)
}

async function removeUnreadable(granted: ReturnType<typeof bindings>, workspaceId: string) {
    // Reuse the credential check only within this workspace request. Keep every node's own query guard.
    const access = new Map<string, boolean>()
    for (const [id, { binding }] of granted) {
        const key = binding.credential
        if (!access.has(key)) access.set(key, await datasetCredentialReadable(key, workspaceId))
        if (!access.get(key)) granted.delete(id)
    }
}

function scope(record: any, workspaceId: string) {
    if (!workspaceId || record.workspaceId !== workspaceId || !record.chatflowId || record.orphaned)
        throw new AppError(404, 'Team harness was not found.')
    return { workspaceId, harnessId: record.chatflowId as string }
}

export async function datasetEditor(record: any, workspaceId: string) {
    const where = scope(record, workspaceId)
    const granted = bindings(record)
    await removeUnreadable(granted, workspaceId)
    const versions = await (await repository()).find({ where, order: { title: 'ASC', version: 'DESC' } })
    return {
        connections: Array.from(granted, ([nodeId, { binding, relations }]) => ({
            nodeId,
            ...(typeof binding.label === 'string' && binding.label.trim() ? { label: binding.label.trim().slice(0, 120) } : {}),
            relations
        })),
        versions: versions
            .filter((v) => granted.has(v.nodeId) && granted.get(v.nodeId)!.guardHash === v.guardHash)
            .map((v) => {
                const { sql, params, testedColumns, datasetMetadata } = JSON.parse(v.specification)
                return {
                    datasetId: v.datasetId,
                    version: v.version,
                    nodeId: v.nodeId,
                    title: v.title,
                    sql,
                    params,
                    columns: testedColumns,
                    metadata: datasetMetadata
                }
            })
    }
}

export async function datasetSchema(record: any, workspaceId: string, nodeId: string, relation: string) {
    scope(record, workspaceId)
    const source = bindings(record).get(nodeId)
    if (!source || !source.relations.includes(relation)) throw new AppError(403, 'Choose a table from an approved connection.')
    return describeDatasetRelation(
        workspaceId,
        { data: { credential: source.binding.credential, inputs: { ...source.binding.inputs, datasetCredentialRequired: true } } },
        relation
    )
}

// Optional author declarations are checked against typed output, never inferred from sample values.
function datasetMetadata(raw: any, columns: { name: string; type: string }[]) {
    if (raw === undefined) return undefined
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(422, 'Dataset metadata must be an object.')
    assertExactKeys(raw, new Set(['grain', 'keys', 'measures']))
    const { grain = '', keys = [], measures = [] } = raw
    const fields = new Map(columns.map((c) => [c.name, c.type]))
    if (
        typeof grain !== 'string' ||
        grain.length > 300 ||
        !Array.isArray(keys) ||
        keys.length > 12 ||
        new Set(keys).size !== keys.length ||
        !keys.every((k) => fields.has(k))
    )
        throw new AppError(422, 'Describe the row grain and choose distinct key columns from the result.')
    if (
        !Array.isArray(measures) ||
        measures.length > 40 ||
        measures.some(
            (m) =>
                !m ||
                !fields.has(m.field) ||
                !['currency', 'percent', 'count', 'number'].includes(m.unit) ||
                !/^(numeric|decimal|int[248]|float[48]|integer|smallint|bigint|real|double precision)$/i.test(fields.get(m.field) || '')
        ) ||
        new Set(measures.map((m) => m.field)).size !== measures.length
    )
        throw new AppError(422, 'Each measure needs a distinct numeric output column and a supported unit.')
    return { grain: grain.trim(), keys, measures: measures.map(({ field, unit }: any) => ({ field, unit })) }
}

export async function testDataset(record: any, workspaceId: string, user: Request['user'], body: any, save: boolean) {
    if (!user?.id || user.apiKeyId || user.activeWorkspaceId !== workspaceId) throw new AppError(403, 'Sign in to the active team.')
    const where = scope(record, workspaceId)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'Provide a dataset definition.')
    assertExactKeys(body, new Set(['title', 'nodeId', 'sql', 'params', 'sampleValues', 'datasetId', 'baseVersion', 'metadata']))
    if (Array.isArray(body.params) && body.params.some((p: any) => p?.secure)) throw new AppError(422, 'Use non-secret dataset parameters.')
    const target = bindings(record).get(body.nodeId)
    if (!target) throw new AppError(403, 'Choose an approved dataset connection.')
    const title = typeof body.title === 'string' && body.title.trim()
    if (!title || title.length > 160) throw new AppError(400, 'Enter a dataset title of up to 160 characters.')
    const existing = body.datasetId !== undefined
    if (existing && (typeof body.datasetId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.datasetId)))
        throw new AppError(400, 'Invalid dataset ID.')
    const datasetId = existing ? body.datasetId : randomUUID()
    const store = await repository()
    const latest = existing ? await store.findOne({ where: { ...where, datasetId }, order: { version: 'DESC' } }) : null
    if (existing && !latest) throw new AppError(404, 'Dataset was not found in this team and harness.')
    if (existing && (latest!.nodeId !== body.nodeId || latest!.guardHash !== target.guardHash))
        throw new AppError(409, 'The dataset source changed. Create a new dataset on the approved source.')
    if ((body.baseVersion ?? 0) !== (latest?.version || 0)) throw new AppError(409, 'Reload the latest dataset version before saving.')
    const version = (latest?.version || 0) + 1
    const id = 'ds_' + datasetId.replace(/-/g, '') + '_v' + version
    const node = {
        id: body.nodeId,
        data: { credential: target.binding.credential, inputs: { ...target.binding.inputs, datasetCredentialRequired: true } }
    }
    const result = await testDatasetPin(
        { flow: { id: where.harnessId }, node, workspaceId },
        {
            entry: { id, name: 'pq_' + id, version, purpose: title, sql: body.sql, params: body.params ?? [] },
            sampleValues: body.sampleValues
        },
        user
    )
    const pin = result.entry as any
    if (!pin.testedColumns?.length || pin.testedColumns.length !== result.columns.length)
        throw new AppError(422, 'Use typed output columns.')
    pin.datasetMetadata = datasetMetadata(body.metadata, pin.testedColumns)
    const { sourceObservation } = await loadHarness('dashflow-observation.mjs')
    const observation = sourceObservation(result.rows)
    if (save) {
        try {
            await store.insert({
                ...where,
                datasetId,
                version,
                title,
                nodeId: body.nodeId,
                guardHash: target.guardHash,
                specification: JSON.stringify(pin)
            })
        } catch (error) {
            if (await store.findOneBy({ ...where, datasetId, version }))
                throw new AppError(409, 'Another author saved this version. Reload before saving.')
            throw error
        }
    }
    return {
        observation,
        datasetId: save ? datasetId : body.datasetId,
        version,
        title,
        columns: pin.testedColumns,
        rows: result.rows.slice(0, 20),
        count: result.rowCount,
        limited: result.truncated || result.possiblyTruncated
    }
}

function claimedSourceKeys(definition: any): string[] {
    const keys = new Set<string>()
    for (const card of definition?.cards || []) {
        if (typeof card?.source === 'string') keys.add(card.source)
        if (typeof card?.lookup?.source === 'string') keys.add(card.lookup.source)
    }
    return [...keys].sort()
}

/** Pin plus the binding credential guard for every source the claimed cards name. */
export function sourceFingerprint(record: any, definition: any): string {
    const { readPinnedEntries, nodeGuardSettings } = nodeGuard()
    const parts = claimedSourceKeys(definition).map((key) => {
        const parsed = /^([^:]+):(\d+):(.+)$/.exec(key)
        if (!parsed) throw new Error('Unreadable dashboard source.')
        const specialist = (record?.specialists || []).find((item: any) => item?.name === parsed[1])
        const bindings = [...(specialist?.modules || []), ...(specialist?.mcpServers || [])]
        const binding = bindings[Number(parsed[2])]
        const pins = readPinnedEntries(binding?.inputs?.pinnedQueries)
        if (pins.invalid) throw new Error('Unreadable pinned source.')
        const pin = pins.entries.find((item: any) => `${parsed[1]}:${parsed[2]}:${item.id}` === key)
        if (!specialist || !binding || !pin) return { key, missing: true }
        const guard = nodeGuardSettings(binding.inputs, pin)
        const sql = typeof pin.sql === 'string' ? pin.sql : ''
        return {
            key,
            pin: {
                id: pin.id,
                name: pin.name ?? null,
                version: pin.version ?? null,
                hash: pin.hash ?? null,
                statementHash: pin.statementHash ?? null,
                sqlDigest: sql ? createHash('sha256').update(sql).digest('hex') : null,
                testedStamp: pin.testedStamp ?? null,
                needsRetest: pin.needsRetest === true
            },
            guard: {
                nodeId: binding.nodeId ?? null,
                credential: binding.credential ?? null,
                recordedCredential: binding.nodeData?.credential ?? null,
                guardHash: createHash('sha256')
                    .update(JSON.stringify([binding.credential ?? null, guard]))
                    .digest('hex')
            }
        }
    })
    return JSON.stringify(parts)
}

function claimedCredentialIds(record: any, definition: any): string[] {
    const ids = new Set<string>()
    for (const key of claimedSourceKeys(definition)) {
        const parsed = /^([^:]+):(\d+):(.+)$/.exec(key)
        if (!parsed) throw new Error('Unreadable dashboard source.')
        const specialist = (record?.specialists || []).find((item: any) => item?.name === parsed[1])
        const bindings = [...(specialist?.modules || []), ...(specialist?.mcpServers || [])]
        const binding = bindings[Number(parsed[2])]
        for (const value of [binding?.credential, binding?.nodeData?.credential]) {
            if (typeof value === 'string' && value.trim()) ids.add(value)
        }
    }
    return [...ids].sort()
}

/** Opaque credential revision for the claimed bindings. Missing or unreadable credentials fail closed. */
export async function claimedCredentialProof(record: any, definition: any, workspaceId: string): Promise<string> {
    const ids = claimedCredentialIds(record, definition)
    if (!ids.length) return ''
    const { loadHarness } = await import('../harnesses')
    const mod = await loadHarness('credential-store.mjs')
    const stamp = String(await mod.credentialStampAsync(ids))
    if (!stamp || stamp.split(',').some((part) => part.endsWith('@missing') || part.endsWith('@error'))) {
        throw new Error('credential unavailable')
    }
    const readable =
        typeof mod.credentialReadableAsync === 'function'
            ? mod.credentialReadableAsync
            : (await import('../pinned-queries')).datasetCredentialReadable
    for (const id of ids) {
        if (!(await readable(id, workspaceId))) throw new Error('credential unreadable')
    }
    return stamp
}

// Rehydrate on each request or scheduled refresh. The normal pinned runner verifies the signature again.
export async function withDatasetVersions(record: any, workspaceId: string, cards?: { source: string; lookup?: { source: string } }[]) {
    if (cards?.length) await claimedCredentialProof(record, { cards }, workspaceId)
    const requested = cards && new Set(cards.flatMap((c) => [c.source, c.lookup?.source].filter(Boolean)))
    if (requested && !Array.from(requested).some((key) => key?.startsWith('dataset_ds_'))) return record
    const granted = bindings(record)
    if (!granted.size) return record
    const where = scope(record, workspaceId)
    await removeUnreadable(granted, workspaceId)
    const versions = await (await repository()).findBy(where)
    const specialists = [...record.specialists]
    for (const version of versions) {
        const source = granted.get(version.nodeId)
        if (!source || source.guardHash !== version.guardHash) continue
        const pin = JSON.parse(version.specification)
        const name = 'dataset_' + pin.id
        if (requested && !requested.has(name + ':0:' + pin.id)) continue
        if (specialists.some((s) => s.name === name)) throw new AppError(409, 'A harness specialist conflicts with a dataset identifier.')
        specialists.push({
            name,
            dashboardDataset: true,
            modules: [{ ...source.binding, inputs: { ...source.binding.inputs, datasetCredentialRequired: true, pinnedQueries: [pin] } }]
        })
    }
    return { ...record, specialists }
}

async function uploadRepo(workspaceId: string, ownerId: string | undefined) {
    if (!workspaceId || !ownerId) throw new AppError(403, 'Sign in to manage your private datasets.')
    const { getRunningExpressApp } = await import('../../utils/getRunningExpressApp')
    return { where: { workspaceId, ownerId }, repo: getRunningExpressApp().AppDataSource.getRepository(DashUpload) }
}
export async function listUploads(workspace: string, actor?: string) {
    const { where, repo } = await uploadRepo(workspace, actor)
    return repo.find({ where, select: ['id', 'title', 'importedAt', 'rowCount'], order: { importedAt: 'DESC' } })
}
export async function storeUpload(workspace: string, actor: string | undefined, body: any) {
    const { where, repo } = await uploadRepo(workspace, actor)
    if (typeof body?.title !== 'string' || !body.title.trim() || body.title.length > 120 || /[\u0000-\u001f]/.test(body.title))
        throw new AppError(422, 'Name the dataset using up to 120 characters.')
    let data
    try {
        data = parseFileData(body)
    } catch (e) {
        throw new AppError(422, (e as Error).message)
    }
    const content = JSON.stringify(data)
    const file = {
        ...where,
        id: randomUUID(),
        title: body.title.trim(),
        hash: fileHash(content),
        rowCount: data.rows.length,
        importedAt: new Date().toISOString(),
        content
    }
    await repo.insert(file)
    return fileSource(file).item
}
export async function openUpload(workspace: string, actor: string | undefined, name: string) {
    const { where, repo } = await uploadRepo(workspace, actor)
    if (!/^upload:[a-f0-9-]{36}$/.test(name)) throw new AppError(404, 'Private dataset not found.')
    const file = await repo.findOneBy({ ...where, id: name.slice(7) })
    if (!file) throw new AppError(404, 'Private dataset not found.')
    return fileSource(file)
}
export async function removeUpload(workspace: string, actor: string | undefined, id: string) {
    const { where, repo } = await uploadRepo(workspace, actor)
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new AppError(404, 'Private dataset not found.')
    const boards = await (await loadHarness('./dashflows.mjs')).dashStore().list(workspace, actor)
    if (boards.some((b: any) => b.definition.harness === 'upload:' + id))
        throw new AppError(409, 'Remove the dashboards that use this dataset before deleting it.')
    const deleted = await repo.delete({ ...where, id })
    if (!deleted.affected) throw new AppError(404, 'Private dataset not found.')
    return { deleted: true }
}

// Project discovery and publication require an active, verified pin. A saved
// stamp alone cannot authorize a changed query, workspace or SQL guard.
export async function datasetSourceVerifier(workspaceId: string) {
    const verify = await pinnedSourceVerifier(workspaceId)
    return (pin: SavedQuery, inputs: Record<string, unknown>, credential: string) =>
        queryReady(pin) &&
        !!pin.id &&
        pin.version != null &&
        !!pin.name &&
        /^pq_[a-z0-9_]{1,61}$/.test(pin.name) &&
        verify(pin, inputs, credential)
}

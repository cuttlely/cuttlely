import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import type { ChatFlow } from '../accessKeys/resources'
import { workspaceCredentialBindings, type ScopedCredential } from '../../utils/credentialSource'
import { AppError } from '../accessKeys/errors'
import { accessContext } from '../accessKeys/authorization'
import { accessData } from '../accessKeys/data'
import { recheckProject } from '../accessKeys/projects'
import { draftNodeRegistry, portableSnapshot } from './index'
import { changedSource, pins, pinVerifier, restoreQueries } from './projectPins'

type Options = { manager: EntityManager; flow?: ChatFlow; allowBoundIds?: boolean }
type ErrorCode = 'permissions' | 'invalid_binding' | 'missing_credential' | 'ambiguous_credential'
const messages = {
    permissions: 'Select a private project granted to this key in its workspace.',
    invalid_binding: 'Use a supported connection from project discovery.',
    missing_credential: 'Select a connection already approved for this component on the current project.',
    ambiguous_credential: 'The approved connection cannot be uniquely resolved. Rename it in Studio.'
}
function refuse(code: ErrorCode = 'invalid_binding'): never {
    const error = new AppError(code === 'permissions' ? 403 : 422, messages[code])
    error.code = code
    throw error
}

const field = (value: unknown): value is string =>
    typeof value === 'string' &&
    !!value &&
    value.length <= 255 &&
    value.trim() === value &&
    !/[\p{Cc}\p{Cf}]|:\/\/|(?:bearer|basic)\s|(?:sk-|npm_|gh[pousr]_|github_pat_|glpat-|rnd_|ctu_|xox[baprs]-)[a-z0-9_-]{8,}|(?:password|access_token|secret|api[_-]?key|authorization)\s*[:=]|-----BEGIN .*PRIVATE KEY/iu.test(
        value.normalize('NFKC')
    )
const pair = (row: { name: string; credentialName: string }) => JSON.stringify([row.name, row.credentialName])

function target(req: Request) {
    const ctx = accessContext(req)
    const route = ctx?.routeAdmission
    // Express restores params once a checks request returns. The original, charged
    // grant stays on this request and the worker rechecks its exact locked target.
    const check = route?.operation === 'project:check' ? route.resource : undefined
    const id = req.params?.id ?? check?.resourceId
    const kind = req.params?.kind ?? check?.resourceType.toLowerCase()
    if (
        !ctx ||
        !route ||
        !ctx.admitted.has('charged') ||
        !route.operation.startsWith('project:') ||
        !kind ||
        !['chatflow', 'harness', 'dashflow'].includes(kind) ||
        !id ||
        !route.workspaceId ||
        route.workspaceId !== ctx.key.workspaceId ||
        route.resource?.resourceId !== id ||
        route.resource.resourceType !== kind.toUpperCase()
    )
        refuse('permissions')
    return { id, kind: route.resource.resourceType, workspaceId: route.workspaceId, route }
}

function dataOf(flow: ChatFlow) {
    let value
    try {
        value = JSON.parse(flow.flowData)
    } catch {
        refuse()
    }
    if (!Array.isArray(value?.nodes) || value.nodes.some((node: any) => !node?.data?.name || !node.data.inputs)) refuse()
    return value.nodes.map((node: any) => node.data) as any[]
}

function credentialSlot(data: any) {
    const direct = data.credential
    const nested = data.inputs?.FLOWISE_CREDENTIAL_ID
    if ([direct, nested].some((slot) => slot != null && typeof slot !== 'string' && (typeof slot !== 'object' || Array.isArray(slot))))
        refuse()
    if (direct && nested && !isDeepStrictEqual(direct, nested)) refuse()
    return direct || nested
}

function liveId(data: any) {
    const value = credentialSlot(data)
    if (value != null && typeof value !== 'string') refuse()
    return value || ''
}

// Select an exact Live credential first. Names are unique only within the owner's
// workspace plus explicit credential shares. Never discover by caller-supplied IDs.
async function credentialScope(manager: EntityManager, workspaceId: string, live: any[], hashContent = false) {
    const ids = [...new Set<string>(live.map(liveId).filter(Boolean))]
    const rows = new Map<string, ScopedCredential>()
    if (!ids.length) return rows
    const { granted, visible } = await workspaceCredentialBindings(manager, workspaceId, ids, hashContent)
    const counts = new Map<string, number>()
    for (const row of visible) counts.set(pair(row), (counts.get(pair(row)) || 0) + 1)
    for (const row of granted) {
        if (!field(row.name) || !field(row.credentialName)) refuse()
        if (counts.get(pair(row)) !== 1) refuse('ambiguous_credential')
        rows.set(row.id, row)
    }
    if (rows.size !== ids.length) refuse('missing_credential')
    return rows
}

function resolveSlot(data: any, rows: Map<string, ScopedCredential>, live: any[], allowIds: boolean) {
    const slot = credentialSlot(data)
    const registry = draftNodeRegistry()
    const spec = Object.prototype.hasOwnProperty.call(registry, data.name) ? registry[data.name]?.credential : undefined
    if (!slot) {
        if (spec && !spec.optional) refuse('missing_credential')
        return
    }
    let row: ScopedCredential | undefined
    if (allowIds && typeof slot === 'string') row = rows.get(slot)
    else {
        const mark = slot?.$credential
        if (
            allowIds ||
            !mark ||
            Object.keys(slot).length !== 1 ||
            Object.keys(mark).sort().join(',') !== 'credentialName,name' ||
            !field(mark.name) ||
            !field(mark.credentialName)
        )
            refuse()
        row = [...rows.values()].find((entry) => pair(entry) === pair(mark))
    }
    if (!row || !live.some((source) => source.name === data.name && liveId(source) === row!.id)) refuse('missing_credential')
    if (!spec?.credentialNames?.includes(row.credentialName)) refuse()
    data.credential = row.id
    if (data.inputs.FLOWISE_CREDENTIAL_ID) data.inputs.FLOWISE_CREDENTIAL_ID = row.id
}

async function current(req: Request, options: Options) {
    const { id, workspaceId, kind } = target(req)
    if (!options?.manager?.queryRunner?.isTransactionActive || kind === 'DASHFLOW') refuse('permissions')
    const flow = options.flow ?? (await portableSnapshot(workspaceId, id, options.manager)).flow
    if (flow.id !== id || flow.workspaceId !== workspaceId || flow.type !== kind || flow.isPublic || flow.apiAccessMode !== 'private')
        refuse('permissions')
    return flow
}

// Called by plan/write/publish after recheckProject in the same locked transaction.
// Only a stored server draft can use IDs. Editing a Studio file requires named references.
export async function resolveProjectBindings(req: Request, canvas: any, options?: Options): Promise<any> {
    if (!options) {
        const { id, workspaceId, kind, route } = target(req)
        if (kind === 'DASHFLOW' || route.operation !== 'project:read') refuse('permissions')
        return (await accessData()).transaction(async (manager) => {
            const { flow } = await portableSnapshot(workspaceId, id, manager)
            await recheckProject(req, manager, 'project:read', flow)
            return resolveProjectBindings(req, canvas, { flow, manager })
        })
    }
    const flow = await current(req, options)
    const live = dataOf(flow)
    const rows = await credentialScope(options.manager, flow.workspaceId, live)
    if (
        !Array.isArray(canvas?.nodes) ||
        canvas.nodes.some((node: any) => typeof node?.data?.inputs !== 'object' || !node.data.inputs || Array.isArray(node.data.inputs))
    )
        refuse()
    const output = {
        ...canvas,
        nodes: canvas.nodes.map((node: any) => ({ ...node, data: { ...node?.data, inputs: { ...node?.data?.inputs } } }))
    }
    let verify
    for (const node of output.nodes) {
        const data = node?.data
        if (!data?.name || !data.inputs) refuse()
        resolveSlot(data, rows, live, options.allowBoundIds === true)
        if (pins(data.inputs.pinnedQueries).length) {
            verify ??= await pinVerifier(flow.workspaceId)
            restoreQueries(data, live, verify)
        }
    }
    if (output.importVerification !== undefined && output.importVerification !== 'unverified') refuse()
    delete output.importVerification
    return output
}

export async function projectDependencyHash(req: Request, canvas: any, manager: EntityManager, flow?: ChatFlow) {
    const locked = await current(req, { manager, flow })
    const bound = await resolveProjectBindings(req, canvas, { manager, flow: locked, allowBoundIds: true })
    if (!isDeepStrictEqual(bound, canvas)) changedSource()
    const rows = await credentialScope(
        manager,
        locked.workspaceId,
        bound.nodes.map((node: any) => node.data),
        true
    )
    return credentialHash(rows)
}

// Caller already locked and checked the exact dashboard and backing Harness.
// Rotation at the same credential ID must also invalidate a dashboard check.
type Ref = { source: string; hash: string }
type Card = Ref & { lookup?: Ref }
export async function projectCredentialHash(manager: EntityManager, workspaceId: string, record: any, cards?: Card[]) {
    if (
        !workspaceId ||
        record?.workspaceId !== workspaceId ||
        record.orphaned ||
        !record.chatflowId ||
        !manager.queryRunner?.isTransactionActive
    )
        refuse('permissions')
    if (cards) {
        const checked = await approvedSources(record, workspaceId, cards)
        const byKey = new Map(checked.approved.map((item) => [item.key, item.hash]))
        for (const ref of cards.flatMap((card) => (card.lookup ? [card, card.lookup] : [card]))) {
            if (!ref.source || !ref.hash || byKey.get(ref.source) !== ref.hash) changedSource()
        }
        const identity = credentialHash(await credentialScope(manager, workspaceId, [...checked.connections], true))
        return createHash('sha256')
            .update(JSON.stringify([identity, [...checked.stamps.entries()].sort()]))
            .digest('hex')
    }
    const tools = (record.specialists || [])
        .flatMap((role: any) => [...(role.modules || []), ...(role.mcpServers || [])])
        .filter((binding: any) => binding.nodeName === 'postgreSQLMCP')
    return credentialHash(await credentialScope(manager, workspaceId, tools, true))
}

function credentialHash(rows: Map<string, ScopedCredential>) {
    const hash = createHash('sha256')
    for (const id of [...rows.keys()].sort()) {
        const row = rows.get(id)!
        hash.update(JSON.stringify([row.id, row.workspaceId, row.name, row.credentialName, row.updatedDate, row.revision]))
    }
    return hash.digest('hex')
}

function models(live: any[], rows: Map<string, ScopedCredential>) {
    const registry = draftNodeRegistry()
    type Choice = { name: string; label: string; modelNames: string[]; credentialNames: string[] }
    const choices = new Map<string, Choice>()
    for (const data of live) {
        const part = Object.prototype.hasOwnProperty.call(registry, data.name) ? registry[data.name] : undefined
        if (part?.category !== 'Chat Models' || !field(part.name)) continue
        const name = part.name
        const entry: Choice = choices.get(name) ?? {
            name,
            label: field(part.label) ? part.label : name,
            modelNames: [],
            credentialNames: []
        }
        const modelName = data.inputs.modelName
        const credential = rows.get(liveId(data))
        if (field(modelName) && !entry.modelNames.includes(modelName)) entry.modelNames.push(modelName)
        if (credential && !entry.credentialNames.includes(credential.credentialName)) entry.credentialNames.push(credential.credentialName)
        choices.set(name, entry)
    }
    return [...choices.values()]
}

type Source = {
    key: string
    name: string
    hash: string
    columns: { name: string; type: string }[]
    params: { name: string; type: string; required: boolean }[]
}

// Restrict discovery to a single authorized runtime record. The public projection is
// intentionally smaller than the editor catalog (no SQL, sample data, defaults or labels).
async function sources(manager: EntityManager, workspaceId: string, name: string, id: string): Promise<Source[]> {
    const { default: service } = await import('../harnesses')
    const record = await service.getHarness(name, workspaceId).catch(() => null)
    if (!record || record.workspaceId !== workspaceId || record.orphaned || record.chatflowId !== id || record.name !== name)
        refuse('permissions')
    const checked = await approvedSources(record, workspaceId)
    await credentialScope(manager, workspaceId, [...checked.connections])
    return checked.approved
}

async function approvedSources(record: any, workspaceId: string, cards?: Card[]) {
    const approved: Source[] = []
    const connections = new Set<any>()
    const stamps = new Map<string, string>()
    try {
        const { loadHarness } = await import('../harnesses')
        const { withDatasetVersions } = await import('../dashflows/datasets')
        const scoped = await withDatasetVersions(record, workspaceId, cards)
        const mod = await loadHarness('dashflows.mjs')
        const keys = cards?.flatMap((card) => (card.lookup ? [card.source, card.lookup.source] : [card.source]))
        const items = await mod.catalogAsync(scoped, { requireColumns: true, keys })
        if (!items.length) return { approved, connections, stamps }
        const verify = await pinVerifier(workspaceId)
        const bindings = new Map<string, any>()
        for (const specialist of scoped.specialists) {
            const cards = [...(specialist.modules || []), ...(specialist.mcpServers || [])]
            for (const [index, binding] of cards.entries()) {
                if (binding.nodeName !== 'postgreSQLMCP') continue
                for (const pin of pins(binding.inputs?.pinnedQueries)) {
                    const key = specialist.name + ':' + index + ':' + pin.id
                    if (bindings.has(key)) changedSource()
                    bindings.set(key, { pin, binding })
                }
            }
        }
        for (const item of items) {
            const entry = bindings.get(item.key)
            if (!entry || !field(item.key) || !field(item.name) || !/^[a-f0-9]{64}$/.test(item.hash)) continue
            const { pin, binding } = entry
            if (!verify(pin, binding.inputs, liveId(binding))) continue
            if (!item.columns.every((column: any) => field(column?.name)) || !item.params.every((param: any) => field(param?.name)))
                continue
            connections.add(binding)
            stamps.set(item.key, pin.testedStamp)
            approved.push({
                key: item.key,
                name: item.name,
                hash: item.hash,
                columns: item.columns.map((column: any) => ({ name: column.name, type: field(column.type) ? column.type : 'unknown' })),
                params: item.params.map((param: any) => ({
                    name: param.name,
                    type: field(param.type) ? param.type : 'unknown',
                    required: !!param.required && param.default === undefined
                }))
            })
        }
        return { approved, connections, stamps }
    } catch (error) {
        if (error instanceof AppError && error.code === 'permissions') throw error
        return changedSource()
    }
}

// Route middleware performs quota admission once. Recheck the active key, owner,
// exact target and Harness reference grants under the same locks as this snapshot.
export async function projectDiscovery(req: Request) {
    const { id, kind, workspaceId, route } = target(req)
    if (route.operation !== 'project:read') refuse('permissions')
    return (await accessData()).transaction(async (manager) => {
        if (kind === 'DASHFLOW') {
            const { lockDashboardProject } = await import('../dashflows/cliProject')
            const { target: dashboard } = await lockDashboardProject(manager, id, workspaceId)
            await recheckProject(req, manager, 'project:read', dashboard)
            const harness = dashboard.definition.harness
            const harnessId = route.harnessIds[harness]
            if (!field(harness) || !harnessId) refuse('permissions')
            return { kind, id, harness, credentials: [], models: [], sources: await sources(manager, workspaceId, harness, harnessId) }
        }
        const { flow } = await portableSnapshot(workspaceId, id, manager)
        await recheckProject(req, manager, 'project:read', flow)
        const live = dataOf(flow)
        const rows = await credentialScope(manager, workspaceId, live)
        const credentials = [...rows.values()].map(({ name, credentialName }) => ({ name, credentialName }))
        const includeSources =
            kind === 'HARNESS' && live.some((data) => data.name === 'postgreSQLMCP' && pins(data.inputs.pinnedQueries).length)
        return {
            kind,
            id,
            credentials,
            models: models(live, rows),
            sources: includeSources ? await sources(manager, workspaceId, flow.name, id) : []
        }
    })
}

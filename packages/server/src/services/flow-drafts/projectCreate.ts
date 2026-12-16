import { randomUUID } from 'node:crypto'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { CliFlowRequest } from '../../database/entities/CliFlowRequest'
import { publishCheckEnabled } from '../../settings/runtime'
import { accessContext } from '../accessKeys/authorization'
import { accessData } from '../accessKeys/data'
import { AppError } from '../accessKeys/errors'
import { grantCreatedProject, projectCreationReferences, recheckProjectCreation } from '../accessKeys/projects'
import { ChatFlow } from '../accessKeys/resources'
import { checkFlowQuota } from './create'
import { canvasHash, isDraftsEnabled, isUniqueViolation } from './index'
import { projectCreationPolicy } from './projectPolicy'

type Kind = 'CHATFLOW' | 'HARNESS' | 'DASHFLOW'
type Input = { name: string; requestId: string; definition: object }
type Initial = { kind: string; id: string; liveRevision: string; draftHash: string | null; liveChanged: boolean }
type References = { id: string; name: string }[]
const hash = (value: unknown) => canvasHash(JSON.stringify(value))
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

function reject(code: 'project_name_taken' | 'project_request_conflict'): never {
    const error = new AppError(409, 'Choose a unique project name or review the original creation request.')
    error.code = code
    throw error
}

function readInput(body: Input) {
    if (
        !body ||
        Object.keys(body).sort().join(',') !== 'definition,name,requestId' ||
        typeof body.name !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(body.name) ||
        body.name !== body.name.trim() ||
        typeof body.requestId !== 'string' ||
        !uuid.test(body.requestId) ||
        !body.definition ||
        typeof body.definition !== 'object' ||
        Array.isArray(body.definition)
    )
        throw new AppError(400, 'Supply a plain project name, complete definition and request UUID.')
    return { ...body, requestId: body.requestId.toLowerCase() }
}

function enabled(kind: Kind) {
    if (kind !== 'DASHFLOW' && (!isDraftsEnabled() || !publishCheckEnabled())) throw new AppError(409, 'Enable drafts and Anchor checks.')
}

async function reserveName(manager: EntityManager, workspaceId: string, name: string, kind: 'HARNESS' | 'CHATFLOW') {
    const duplicate = await manager
        .getRepository(ChatFlow)
        .createQueryBuilder('flow')
        .where('flow.workspaceId = :workspaceId AND lower(btrim(flow.name)) = lower(:name)', { workspaceId, name })
        .getCount()
    if (duplicate) reject('project_name_taken')
    await checkFlowQuota(manager, workspaceId, kind)
}

async function createOrRecover(
    req: Request,
    manager: EntityManager,
    workspaceId: string,
    principalId: string,
    kind: Kind,
    refs: References,
    input: Input
) {
    const { name, definition, requestId } = input
    const key = { workspaceId, principalId, requestId }
    if (kind === 'DASHFLOW') await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [hash(key)])
    const baseDigest = hash(definition)
    const approvals = kind === 'DASHFLOW' ? undefined : await projectCreationPolicy(workspaceId, principalId, kind)
    const policyHash = approvals?.policyHash ?? hash([...refs].sort((a, b) => a.id.localeCompare(b.id)))
    const requests = manager.getRepository(CliFlowRequest)
    const previous = await requests.findOne({ where: key, lock: { mode: 'pessimistic_write' } })
    const stateId = previous?.id ?? randomUUID()
    let incarnation = previous?.liveIncarnation ?? randomUUID()
    let result: Initial
    if (previous) {
        if (previous.operation !== kind || previous.policyHash !== policyHash) reject('project_request_conflict')
        const grant = await manager
            .getRepository(ApiKeyResource)
            .findOne({ where: { principalId, resourceType: kind, resourceId: previous.flowId }, lock: { mode: 'pessimistic_read' } })
        if (!grant) reject('project_request_conflict')
        if (kind === 'DASHFLOW') {
            result = await (
                await import('../dashflows/cliProject')
            ).initialDashboardState(manager, workspaceId, principalId, previous.flowId, refs)
        } else {
            const initial = await (
                await import('./projectFlow')
            ).initialFlowState(manager, workspaceId, principalId, previous.flowId, incarnation, stateId)
            if (initial.name !== name) reject('project_request_conflict')
            result = initial
        }
    } else if (kind === 'DASHFLOW') {
        result = await (
            await import('../dashflows/cliProject')
        ).createDashboardProject(manager, workspaceId, principalId, name, definition, refs)
        incarnation = result.id
    } else {
        if (!approvals) throw new AppError(403, 'Missing creation policy.')
        await reserveName(manager, workspaceId, name, kind)
        const { datasetId, evaluatorIds, threshold, nodes } = approvals
        result = await (
            await import('./projectFlow')
        ).createFlowProject(manager, req, {
            id: randomUUID(),
            workspaceId,
            kind,
            name,
            definition,
            principalId,
            datasetId,
            evaluatorIds,
            threshold,
            liveIncarnation: incarnation,
            stateId,
            approvedNodes: nodes
        })
    }
    const { id, liveRevision, draftHash } = result
    if (result.kind !== kind || result.liveChanged !== false || !uuid.test(id) || !draftHash || !liveRevision)
        reject('project_request_conflict')
    // Persist only the digest. Even an identical request cannot recover a different
    // draft, an edited-and-reverted generation, or a removed grant.
    const digest = hash([key, kind, name, baseDigest, id, liveRevision, draftHash])
    if (previous) {
        if (previous.digest !== digest || previous.flowId !== id) reject('project_request_conflict')
    } else {
        await requests.insert({ ...key, id: stateId, operation: kind, digest, flowId: id, liveIncarnation: incarnation, policyHash })
        await grantCreatedProject(req, manager, req.params.kind, id)
    }
    if (kind !== 'DASHFLOW' && (await projectCreationPolicy(workspaceId, principalId, kind)).policyHash !== policyHash)
        reject('project_request_conflict')
    return { kind, id, liveRevision, draftHash, baseDigest, requestId, created: !previous, liveChanged: false }
}

export async function projectCreate(req: Request, action: 'catalog' | 'create') {
    const workspaceId = accessContext(req)?.key.workspaceId
    const route = req.params.kind
    if (!workspaceId || !['chatflow', 'harness', 'dashflow'].includes(route)) throw new AppError(403, 'Project access denied.')
    const kind = route.toUpperCase() as Kind
    const input = action === 'create' ? readInput(req.body) : undefined
    enabled(kind)
    const source = await accessData()
    if (source.options.type !== 'postgres') throw new AppError(409, 'Project creation requires transactional PostgreSQL storage.')
    try {
        return await source.transaction('READ COMMITTED', async (manager) => {
            await manager.query("SET LOCAL lock_timeout = '2s'")
            // Studio writes do not take CLI locks. Use the same order as portable creation.
            if (input && kind !== 'DASHFLOW') await manager.query('LOCK TABLE chat_flow IN SHARE ROW EXCLUSIVE MODE')
            const principal = await recheckProjectCreation(req, manager, route)
            const refs = await projectCreationReferences(req, manager, route)
            if (!input) {
                if (kind === 'DASHFLOW')
                    return (await import('../dashflows/cliProject')).dashboardProjectCatalog(manager, workspaceId, refs)
                const policy = await projectCreationPolicy(workspaceId, principal, kind)
                return (await import('./projectDiscovery')).projectCatalog(manager, workspaceId, kind, policy.nodes)
            }
            const result = await createOrRecover(req, manager, workspaceId, principal, kind, refs, input)
            if ((await recheckProjectCreation(req, manager, route)) !== principal) throw new AppError(403, 'Creation approval changed.')
            enabled(kind)
            return result
        })
    } catch (error) {
        if (error instanceof AppError) throw error
        if (isUniqueViolation(error)) reject('project_request_conflict')
        throw new AppError(503, 'Project request could not be confirmed. Retry the identical input with the same request ID.')
    }
}

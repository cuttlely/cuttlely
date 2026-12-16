import { randomUUID } from 'node:crypto'
import type { Request } from 'express'
import { In, type EntityManager } from 'typeorm'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { CliFlowRequest } from '../../database/entities/CliFlowRequest'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { Organization, Workspace } from '../../database/entities/identity'
import { AppError } from '../../errors/appError'
import { publishCheckEnabled } from '../../settings/runtime'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { checkUsageLimit } from '../../utils/quotaUsage'
import { completeAccessKeyAdmission } from '../accessKeys/authorization'
import { recheckDraftCreate } from '../accessKeys/draftWrite'
import { loadCheckInputs } from './checkInputs'
import { canvasHash, draftBase, draftNodeRegistry, isDraftsEnabled, isUniqueViolation, portableSnapshot } from './index'
import { baseRevision, decodePortable } from './plan'

const SHELL = '{"nodes":[],"edges":[]}'
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
type Creation = { operation: 'create' | 'import'; kind: 'AGENTFLOW'; name: string; requestId: string; flowData?: string }
type Authority = Awaited<ReturnType<typeof recheckDraftCreate>>

function readCreation(body: Creation) {
    const importing = body?.operation === 'import'
    if (
        !body ||
        Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).sort().join(',') !== (importing ? 'flowData,kind,name,operation,requestId' : 'kind,name,operation,requestId') ||
        (!importing && body.operation !== 'create') ||
        body.kind !== 'AGENTFLOW' ||
        typeof body.name !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(body.name) ||
        body.name !== body.name.trim() ||
        typeof body.requestId !== 'string' ||
        !UUID.test(body.requestId)
    )
        throw new AppError(400, 'Supply a create or import operation, AGENTFLOW kind, plain name and request UUID.')
    if (importing) decodePortable(body.flowData, draftNodeRegistry())
    return { ...body, requestId: body.requestId.toLowerCase() }
}

function requireChecks() {
    if (!isDraftsEnabled() || !publishCheckEnabled())
        throw new AppError(409, 'Enable drafts and Anchor checks before creating a private flow.')
}

export async function checkFlowQuota(
    manager: EntityManager,
    workspaceId: string,
    type: 'AGENTFLOW' | 'HARNESS' | 'CHATFLOW' = 'AGENTFLOW'
) {
    const workspace = await manager.getRepository(Workspace).findOne({ where: { id: workspaceId }, lock: { mode: 'pessimistic_read' } })
    if (!workspace) throw new AppError(403, 'Workspace unavailable.')
    const org = await manager
        .getRepository(Organization)
        .findOne({ where: { id: workspace.organizationId }, lock: { mode: 'pessimistic_read' } })
    if (!org) throw new AppError(403, 'Organization unavailable.')
    const team = await manager.getRepository(Workspace).findBy({ organizationId: org.id })
    const existing = await manager.getRepository(ChatFlow).countBy({ type, workspaceId: In(team.map((row) => row.id)) })
    await checkUsageLimit('flows', org.subscriptionId || '', getRunningExpressApp().usageCacheManager, existing + 1)
}

const conflict = () => new AppError(409, 'That request ID is already in use or its original flow is unavailable.')

// Use the request row ID as the initial state row ID. A discarded and recreated draft
// cannot masquerade as the original response even if its canvas and generation match.
async function initialResult(manager: EntityManager, request: Creation, entry: CliFlowRequest, auth: Authority) {
    const { workspaceId, principalId, datasetId, evaluatorId } = auth
    const grant = await manager.getRepository(ApiKeyResource).findOne({
        where: { principalId, resourceType: 'AGENTFLOW', resourceId: entry.flowId },
        lock: { mode: 'pessimistic_read' }
    })
    if (!grant) throw conflict()
    const { flow, state } = await portableSnapshot(workspaceId, entry.flowId, manager).catch((error) => {
        if (error instanceof AppError && error.statusCode === 404) throw conflict()
        throw error
    })
    if (flow.liveIncarnation !== entry.liveIncarnation || flow.type !== 'AGENTFLOW') throw conflict()
    const changed = () => new AppError(409, 'The authorized flow ' + flow.id + ' or its policy has changed. Pull its latest revisions.')
    if (
        !state ||
        state.id !== entry.id ||
        state.workspaceId !== workspaceId ||
        state.chatflowId !== flow.id ||
        flow.liveGeneration !== 1 ||
        state.draftGeneration !== 1 ||
        flow.name !== request.name ||
        !flow.cliUnpublished ||
        flow.flowData !== SHELL ||
        flow.apiAccessMode !== 'private' ||
        flow.isPublic !== false ||
        flow.deployed !== false ||
        flow.apikeyid ||
        flow.webhookSecretConfigured ||
        flow.mcpServerConfig ||
        (state.cliDraftPrincipalId ?? null) !== (request.flowData ? principalId : null) ||
        (state.draftFlowData ?? null) !== (request.flowData ?? null) ||
        (state.draftBaseHash ?? null) !== (request.flowData ? draftBase(flow) : null) ||
        state.publishGateDatasetId !== datasetId ||
        state.publishGateEvaluatorIds !== JSON.stringify([evaluatorId])
    )
        throw changed()
    const policy = await loadCheckInputs(manager, flow, state, true)
    if (entry.policyHash !== policy.dependencyHash) throw changed()
    return {
        flowId: flow.id,
        kind: request.kind,
        name: flow.name,
        liveRevision: baseRevision(flow, state),
        draftHash: state.draftFlowData ? canvasHash(state.draftFlowData) : null,
        liveChanged: false,
        requestId: request.requestId,
        operation: request.operation
    }
}

async function createInTransaction(req: Request, manager: EntityManager, input: Creation) {
    if (!manager.queryRunner?.isTransactionActive || manager.connection.options.type !== 'postgres')
        throw new AppError(409, 'Private creation requires a PostgreSQL transaction.')
    // Ordinary Studio saves share this table but do not take a CLI advisory lock.
    // Serialize their writes with the name check, organization count and request recovery.
    await manager.query("SET LOCAL lock_timeout = '2s'")
    await manager.query('LOCK TABLE chat_flow IN SHARE ROW EXCLUSIVE MODE')
    const auth = await recheckDraftCreate(req, manager)
    const { workspaceId, principalId, datasetId, evaluatorId } = auth
    const { requestId, operation, kind, name, flowData } = input
    const key = { workspaceId, principalId, requestId }
    const digest = canvasHash(JSON.stringify([workspaceId, principalId, operation, kind, name, flowData ?? null]))
    const requests = manager.getRepository(CliFlowRequest)
    let entry = await requests.findOne({ where: key, lock: { mode: 'pessimistic_write' } })
    if (entry) {
        if (entry.digest !== digest || entry.operation !== operation) throw conflict()
    } else {
        const flows = manager.getRepository(ChatFlow)
        const duplicate = await flows
            .createQueryBuilder('flow')
            .where('flow.workspaceId = :workspaceId AND lower(btrim(flow.name)) = lower(:name)', { workspaceId, name })
            .getCount()
        if (duplicate) throw new AppError(409, 'Choose a different name. That name is already in use.')
        await checkFlowQuota(manager, workspaceId)
        const flowId = randomUUID()
        const liveIncarnation = randomUUID()
        const id = randomUUID()
        const flow = Object.assign(new ChatFlow(), {
            id: flowId,
            workspaceId,
            liveIncarnation,
            name,
            type: kind,
            flowData: SHELL,
            apiAccessMode: 'private',
            cliUnpublished: true,
            isPublic: false,
            deployed: false,
            webhookSecretConfigured: false
        })
        const state = Object.assign(new FlowVersionState(), {
            id,
            workspaceId,
            chatflowId: flowId,
            publishInstantly: false,
            publishGate: true,
            publishGateDatasetId: datasetId,
            publishGateEvaluatorIds: JSON.stringify([evaluatorId]),
            publishGateThreshold: 100,
            cliDraftPrincipalId: flowData ? principalId : null,
            draftFlowData: flowData ?? null,
            draftBaseHash: flowData ? draftBase(flow) : null,
            draftUpdatedDate: flowData ? new Date() : null
        })
        const { dependencyHash: policyHash } = await loadCheckInputs(manager, flow, state, true)
        entry = Object.assign(new CliFlowRequest(), { ...key, id, operation, digest, flowId, liveIncarnation, policyHash })
        // No generic save, history, transport setup, schedules or other post-save side effects.
        await flows.insert(flow)
        await manager.getRepository(FlowVersionState).insert(state)
        await manager.getRepository(ApiKeyResource).insert({ principalId, resourceType: 'AGENTFLOW', resourceId: flowId })
        await requests.insert(entry)
    }
    const result = await initialResult(manager, input, entry, auth)
    const current = await recheckDraftCreate(req, manager)
    if (
        current.workspaceId !== workspaceId ||
        current.principalId !== principalId ||
        current.datasetId !== datasetId ||
        current.evaluatorId !== evaluatorId
    )
        throw new AppError(403, 'The creation policy changed during this request.')
    requireChecks()
    return result
}

export async function createPortable(req: Request) {
    const input = readCreation(req.body)
    requireChecks()
    const source = getRunningExpressApp().AppDataSource
    if (source.options.type !== 'postgres') throw new AppError(409, 'Private creation requires PostgreSQL.')
    await completeAccessKeyAdmission(req, ['agentflows:create'])
    try {
        return await source.transaction('READ COMMITTED', (manager) => createInTransaction(req, manager, input))
    } catch (error) {
        if (error instanceof AppError) throw error
        if (isUniqueViolation(error)) throw conflict()
        // Never include SQL, the candidate, user data or an uncertain transaction outcome.
        throw new AppError(503, 'Creation could not be confirmed. Retry the identical request with the same request ID.')
    }
}

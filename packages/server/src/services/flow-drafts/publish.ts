import { isVersioningEnabled, stageFlowPublication } from '@cuttlely/versioning'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { CliFlowRequest } from '../../database/entities/CliFlowRequest'
import { AppError } from '../../errors/appError'
import { publishCheckEnabled } from '../../settings/runtime'
import { accessContext, completeAccessKeyAdmission } from '../accessKeys/authorization'
import { recheckDraftContributor, recheckDraftPublish } from '../accessKeys/draftWrite'
import { canvasHash, draftNodeRegistry, draftWrite, NO_DRAFT, portableSnapshot, withChatflowLock } from './index'
import { assertPortableTarget, baseRevision, decodePortable } from './plan'
import { binding, expectedCheck, verifyReceipt } from './verifiedCheck'
import { loadCheckInputs } from './checkInputs'
import { postProcessHash } from './gate'

type Release = { expectedLiveRevision: string; expectedDraftHash: string; checkId: string }
const conflict = () => new AppError(409, 'The current draft needs a new approved check. Review flow plan and test it again.')
export function releaseRequest(input: Release): Release {
    if (
        !input ||
        Object.keys(input).sort().join(',') !== 'checkId,expectedDraftHash,expectedLiveRevision' ||
        typeof input.checkId !== 'string' ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(input.checkId)
    )
        throw new AppError(400, 'Supply a check ID and both exact revisions.')
    const { checkId, ...rest } = input
    return { checkId, ...expectedCheck(rest) }
}

async function authorizeRelease(req: Request, manager: EntityManager, input: Release) {
    if (
        !isVersioningEnabled() ||
        !publishCheckEnabled() ||
        manager.connection.options.type !== 'postgres' ||
        !manager.queryRunner?.isTransactionActive
    )
        throw new AppError(409, 'Verified publication requires an enabled Anchor gate and PostgreSQL version history.')
    const { flow, state } = await portableSnapshot(accessContext(req)!.key.workspaceId, req.params.chatflowId, manager)
    const publisher = await recheckDraftPublish(req, manager, flow)
    assertPortableTarget(flow, state)
    if (
        !state?.draftFlowData ||
        !flow.liveIncarnation ||
        !state.cliDraftPrincipalId ||
        baseRevision(flow, state) !== input.expectedLiveRevision ||
        canvasHash(state.draftFlowData) !== input.expectedDraftHash
    )
        throw conflict()
    const receipt = binding(state.publishGateResult)
    if (!receipt?.owner) throw conflict()
    const registry = draftNodeRegistry()
    decodePortable(state.draftFlowData, registry)
    if (!flow.cliUnpublished) decodePortable(flow.flowData, registry)
    const inputs = await loadCheckInputs(manager, flow, state, true)
    const result = verifyReceipt(
        state,
        {
            checkId: input.checkId,
            owner: receipt.owner,
            draftHash: input.expectedDraftHash,
            liveRevision: input.expectedLiveRevision,
            dependencyHash: inputs.dependencyHash,
            total: inputs.total
        },
        inputs,
        postProcessHash(flow.chatbotConfig)
    )
    if (result.verdict !== 'passed' || result.passed !== inputs.total || result.failed || result.errored) throw conflict()
    await recheckDraftContributor(manager, flow, receipt.owner, 'draft:check', publisher)
    await recheckDraftContributor(manager, flow, state.cliDraftPrincipalId, 'draft:write', publisher)
    if (flow.cliUnpublished) {
        const creation = await manager.getRepository(CliFlowRequest).findOne({
            where: { workspaceId: flow.workspaceId, flowId: flow.id, liveIncarnation: flow.liveIncarnation },
            lock: { mode: 'pessimistic_read' }
        })
        if (!creation || creation.id !== state.id || creation.policyHash !== inputs.dependencyHash) throw conflict()
        await recheckDraftContributor(manager, flow, creation.principalId, 'flow:create', publisher, inputs)
    }
    return { flow, state, publisher, candidate: state.draftFlowData }
}

// The durable history bundle, Live bytes, version marker and draft clear are a
// single commit. Neither the request nor a generic Live save supplies the canvas.
export async function publishPortable(req: Request) {
    const context = accessContext(req)
    if (context?.routeAdmission?.operation !== 'draft:publish' || context.key.accessPolicy?.legacy || req.user?.id)
        throw new AppError(403, 'A separate release key is required.')
    const input = releaseRequest(req.body)
    await completeAccessKeyAdmission(req, ['agentflows:update'])
    const id = req.params.chatflowId
    const { history, response } = await withChatflowLock(
        id,
        async (manager) => {
            const { flow, state, publisher, candidate } = await authorizeRelease(req, manager, input)
            const history = await stageFlowPublication(manager, { ...flow, flowData: candidate }, input.expectedDraftHash, {
                id: publisher,
                name: 'Cuttlely release principal'
            }).catch(() => {
                throw new AppError(409, 'Could not verify the PostgreSQL history entry. Check version storage and the candidate layout.')
            })
            // Staging can wait for history. Recheck authority and all preconditions before committing.
            const latest = await authorizeRelease(req, manager, input)
            if (
                latest.publisher !== publisher ||
                latest.candidate !== candidate ||
                latest.state.publishGateResult !== state.publishGateResult
            )
                throw conflict()
            if (!flow.liveIncarnation || !flow.liveGeneration || typeof flow.cliUnpublished !== 'boolean') throw conflict()
            const workspaceId = flow.workspaceId
            const live = await manager.getRepository(ChatFlow).update(
                {
                    id,
                    workspaceId,
                    liveGeneration: flow.liveGeneration,
                    liveIncarnation: flow.liveIncarnation,
                    apiAccessMode: 'private',
                    cliUnpublished: flow.cliUnpublished
                },
                { flowData: candidate, cliUnpublished: false }
            )
            if (live.affected !== 1) throw conflict()
            const saved = await manager.getRepository(FlowVersionState).update(
                {
                    id: state.id,
                    workspaceId,
                    chatflowId: id,
                    draftGeneration: state.draftGeneration,
                    publishInstantly: false,
                    publishGate: true
                },
                draftWrite({ ...NO_DRAFT, liveSha: history.sha, publishedDate: new Date(), publishGateResult: null })
            )
            if (saved.affected !== 1) throw conflict()
            const next = await portableSnapshot(workspaceId, id, manager)
            if (
                next.flow.cliUnpublished ||
                next.flow.flowData !== candidate ||
                !next.state ||
                next.state.liveSha !== history.sha ||
                next.state.draftFlowData != null
            )
                throw conflict()
            return {
                history,
                response: {
                    flowId: id,
                    kind: 'AGENTFLOW',
                    checkId: input.checkId,
                    liveRevision: baseRevision(next.flow, next.state),
                    version: history.sha,
                    publishedHash: input.expectedDraftHash,
                    liveChanged: true
                }
            }
        },
        true
    )
    // Never imply that a committed release can be retried because a local cache refresh failed.
    try {
        await history.refreshAfterCommit()
    } catch {
        return { ...response, historyRefreshPending: true }
    }
    return response
}

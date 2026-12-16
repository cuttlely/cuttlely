import type { EntityManager } from 'typeorm'
import type { Request } from 'express'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../../errors/appError'
import { accessContext, completeAccessKeyAdmission } from '../accessKeys/authorization'
import { recheckDraftCheck } from '../accessKeys/draftWrite'
import { getPortableCheck, startCheck, stopPortableCheck, type CheckView, type PortableGateResult } from '../flow-check'
import { canvasHash, portableSnapshot, withChatflowLock } from './index'
import { gateResultRecord, postProcessHash, readGateResult } from './gate'
import { assertPortableTarget, baseRevision } from './plan'
import { loadCheckInputs } from './checkInputs'

type Expected = { expectedLiveRevision: string; expectedDraftHash: string }
const stale = () => new AppError(409, 'The candidate, approved test set or current check changed. Plan and test again.')
const hash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export function expectedCheck(body: Expected) {
    if (
        !body ||
        Object.keys(body).sort().join(',') !== 'expectedDraftHash,expectedLiveRevision' ||
        !hash(body.expectedDraftHash) ||
        !hash(body.expectedLiveRevision)
    )
        throw new AppError(400, 'Supply the two exact revisions from flow plan.')
    return body
}

// Both the actor and server snapshot are bound to the current check. We store only
// digests, IDs and the existing Anchor verdict, never the questions or responses.
type Binding = { checkId: string; owner: string; draftHash: string; liveRevision: string; dependencyHash: string; total: number }
type Inputs = Awaited<ReturnType<typeof loadCheckInputs>>

function binding(stored: string | null | undefined) {
    try {
        return JSON.parse(stored || '{}')?.portable as Binding | undefined
    } catch {
        return undefined
    }
}
export function requireBinding(state: FlowVersionState, expected: Binding) {
    const saved = binding(state.publishGateResult)
    if (!saved || (Object.keys(expected) as (keyof Binding)[]).some((key) => saved[key] !== expected[key])) throw stale()
}
export function verifyReceipt(state: FlowVersionState, expected: Binding, inputs: Inputs, postHash: string) {
    requireBinding(state, expected)
    const result = readGateResult(state.publishGateResult, 'portable')
    if (
        !result ||
        result.draftHash !== expected.draftHash ||
        result.checkId !== expected.checkId ||
        result.threshold !== 100 ||
        result.contentHash !== inputs.contentHash ||
        result.postProcessHash !== postHash ||
        result.datasetId !== inputs.datasetId ||
        result.evaluatorIds.length !== 1 ||
        result.evaluatorIds[0] !== inputs.evaluatorId ||
        ![result.passed, result.failed, result.errored].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        result.passed + result.failed + result.errored !== inputs.total ||
        inputs.total < 1 ||
        (result.verdict === 'passed' && result.passed !== inputs.total)
    )
        throw stale()
    return result
}

async function snapshot(manager: EntityManager, req: Request) {
    const workspaceId = accessContext(req)!.key.workspaceId
    const { flow, state } = await portableSnapshot(workspaceId, req.params.chatflowId, manager)
    const owner = await recheckDraftCheck(req, manager, flow)
    assertPortableTarget(flow, state)
    if (!state?.draftFlowData) throw stale()
    const inputs = await loadCheckInputs(manager, flow, state)
    const identity = {
        owner,
        draftHash: canvasHash(state.draftFlowData),
        liveRevision: baseRevision(flow, state),
        dependencyHash: inputs.dependencyHash,
        total: inputs.total
    }
    return { flow, state, inputs, identity }
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>

async function writeResult(manager: EntityManager, state: FlowVersionState, value: string) {
    const result = await manager
        .getRepository(FlowVersionState)
        .update(
            {
                id: state.id,
                chatflowId: state.chatflowId,
                workspaceId: state.workspaceId,
                draftGeneration: state.draftGeneration,
                publishGate: true
            },
            { publishGateResult: value }
        )
    if (result.affected !== 1) throw stale()
}

function projection(s: Snapshot, view: CheckView) {
    const { identity, flow, inputs, state } = s
    const expected = { ...identity, checkId: view.id }
    requireBinding(state, expected)
    if (view.draftChanged || view.total !== inputs.total) throw stale()
    const result = view.status === 'done' ? verifyReceipt(state, expected, inputs, postProcessHash(flow.chatbotConfig)) : null
    return {
        flowId: flow.id,
        checkId: view.id,
        draftHash: identity.draftHash,
        liveRevision: identity.liveRevision,
        status: view.status,
        verdict: result?.verdict ?? null,
        total: inputs.total,
        passed: result?.passed ?? 0,
        failed: result?.failed ?? 0,
        errored: result?.errored ?? 0
    }
}

export async function verifiedCheck(req: Request, action: 'start' | 'read' | 'stop') {
    const ctx = accessContext(req)
    if (!ctx || ctx.routeAdmission?.operation !== 'draft:check' || req.user?.id || ctx.key.accessPolicy?.legacy)
        throw new AppError(403, 'A scoped check key is required.')
    const requested = action === 'start' ? expectedCheck(req.body) : null
    if (!requested && Object.keys(req.body ?? {}).length) throw new AppError(400, 'This operation accepts no options.')
    await completeAccessKeyAdmission(req)
    const locked = <T>(work: (s: Snapshot, manager: EntityManager) => Promise<T>) =>
        withChatflowLock(req.params.chatflowId, async (manager) => work(await snapshot(manager, req), manager), true)
    const initial = await locked(async (s) => s)
    const { flow, identity, inputs } = initial
    let view: CheckView
    if (requested) {
        if (requested.expectedDraftHash !== identity.draftHash || requested.expectedLiveRevision !== identity.liveRevision) throw stale()
        const confirm = (checkId: string, action: 'claim' | 'dispatch' | 'settle', result?: PortableGateResult) =>
            locked(async (s, manager) => {
                const current = { ...s.identity, checkId }
                const expected = { ...identity, checkId }
                if (
                    current.liveRevision !== expected.liveRevision ||
                    current.draftHash !== expected.draftHash ||
                    current.owner !== expected.owner ||
                    current.dependencyHash !== expected.dependencyHash ||
                    current.total !== expected.total
                )
                    throw stale()
                if (action === 'claim') {
                    // Invalidate an older pass before allowing the first execution.
                    if (s.state.publishGateResult !== initial.state.publishGateResult) throw stale()
                    await writeResult(manager, s.state, JSON.stringify({ portable: expected }))
                    return
                }
                requireBinding(s.state, expected)
                if (readGateResult(s.state.publishGateResult, 'portable')) throw stale()
                if (result) {
                    const value = JSON.stringify({ ...JSON.parse(gateResultRecord(result)), portable: expected })
                    verifyReceipt({ ...s.state, publishGateResult: value }, expected, s.inputs, postProcessHash(s.flow.chatbotConfig))
                    await writeResult(manager, s.state, value)
                }
            })
        view = await startCheck(flow, {}, '', {
            caller: { via: 'api_key', apiKeyId: identity.owner, harnesses: [] },
            portable: {
                draftHash: identity.draftHash,
                datasetId: inputs.datasetId,
                evaluatorId: inputs.evaluatorId,
                contentHash: inputs.contentHash,
                firstPublication: false,
                claim: (id) => confirm(id, 'claim'),
                recheck: (id) => confirm(id, 'dispatch'),
                settle: (result) => confirm(result.checkId, 'settle', result)
            }
        })
    } else {
        const checkId = req.params.checkId
        if (binding(initial.state.publishGateResult)?.owner !== identity.owner) throw new AppError(404, 'Check not found.')
        requireBinding(initial.state, { ...identity, checkId })
        view = await (action === 'stop' ? stopPortableCheck : getPortableCheck)(flow, checkId, identity.owner)
    }
    return locked(async (s) => projection(s, view))
}

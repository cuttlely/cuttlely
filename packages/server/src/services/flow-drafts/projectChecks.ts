import { createHash } from 'node:crypto'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import { loadProjectInputs } from './checkInputs'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../accessKeys/errors'
import { publishCheckEnabled } from '../../settings/runtime'
import { accessContext } from '../accessKeys/authorization'
import { recheckProject } from '../accessKeys/projects'
import { getPortableCheck, startCheck, type PortableGateResult } from '../flow-check'
import type { CheckCase } from '../flow-check/compare'
import { isDraftsEnabled, portableSnapshot, withChatflowLock } from './index'
import { postProcessHash, projectEvaluatorIds, readEvaluatorIdList } from './gate'
import { assertProjectTarget, projectRevisions } from './projectFlow'
import { validateProjectCanvas } from './projectAuthority'
import { projectDependencyHash } from './projectDiscovery'
import { initialProjectPolicy } from './projectPolicy'

type ChatFlow = Awaited<ReturnType<typeof portableSnapshot>>['flow']
const stale = () => new AppError(409, 'The draft, Live revision, approved sources or Anchor tests changed. Plan and check again.')
const notFound = () => new AppError(404, 'Check not found.')
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const repairs = {
    evaluation_failed: 'Review the draft against this case in Anchor. Edit the relevant prompt or routing and check again.',
    evaluation_error: 'Inspect the evaluator configuration and expected answer in Anchor before retrying.',
    replay_error: 'Verify the approved model and source connections, then retry in Studio.',
    check_incomplete: 'Check execution limits and rerun the complete approved test set.',
    stale_check: 'Plan against the current revisions and run the approved checks again.'
}
type Failure = { caseIndex: number; code: keyof typeof repairs }
type Counts = { passed: number; failed: number; errored: number }
type Verdict = Counts & { failures: Failure[] }
type Revisions = { live: string; draft: string | null }
type Claim = { checkId: string; owner: string; stamp: string; verdict?: Verdict }
const empty = { passed: 0, failed: 0, errored: 0 }

function claimFor(state: FlowVersionState): Claim | undefined {
    try {
        // Separate envelope. Studio and portable Agentflow checks cannot consume this pass.
        const claim = JSON.parse(state.publishGateResult || '{}')?.projectCheck as Claim | undefined
        if (!claim || typeof claim.owner !== 'string' || !claim.owner || typeof claim.checkId !== 'string' || !isHash(claim.stamp))
            return undefined
        const result = claim.verdict
        if (
            result !== undefined &&
            (![result.passed, result.failed, result.errored].every((n) => Number.isSafeInteger(n) && n >= 0) ||
                !Array.isArray(result.failures) ||
                result.failures.some(
                    (item) =>
                        !Number.isSafeInteger(item.caseIndex) ||
                        item.caseIndex < 0 ||
                        typeof item.code !== 'string' ||
                        !Object.prototype.hasOwnProperty.call(repairs, item.code)
                ))
        )
            return undefined
        return claim
    } catch {
        return undefined
    }
}

function policy(flow: ChatFlow, state: FlowVersionState) {
    const datasetId = state.publishGateDatasetId
    const threshold = state.publishGateThreshold
    const ids = state.publishGateEvaluatorIds
    const evaluatorIds = flow.type === 'HARNESS' ? projectEvaluatorIds(ids) : readEvaluatorIdList(ids)
    if (
        !state.publishGate ||
        !datasetId ||
        !evaluatorIds?.length ||
        !Number.isInteger(threshold) ||
        threshold == null ||
        threshold < 1 ||
        threshold > 100 ||
        evaluatorIds.length !== new Set(evaluatorIds).size ||
        (flow.type === 'CHATFLOW' && JSON.stringify(evaluatorIds) !== ids)
    )
        throw new AppError(409, 'Configure an Anchor dataset, evaluators and a positive passing threshold before checking this project.')
    return { datasetId, evaluatorIds, threshold }
}

// A replay may not silently grade a clipped row, an incomplete set or another team's
// evaluator. Lock the same inputs when accepting a pass, including inserts without a parent FK.
async function evidence(
    manager: EntityManager,
    flow: ChatFlow,
    state: FlowVersionState,
    revisions: Revisions,
    req: Request,
    publishing = false
) {
    assertProjectTarget(flow, state, String(flow.type))
    if (
        !['HARNESS', 'CHATFLOW'].includes(String(flow.type)) ||
        !state.draftFlowData ||
        !state.cliDraftPrincipalId ||
        !revisions.draft ||
        state.chatflowId !== flow.id ||
        state.workspaceId !== flow.workspaceId ||
        !flow.workspaceId ||
        !publishCheckEnabled() ||
        !isDraftsEnabled() ||
        !manager.queryRunner?.isTransactionActive
    )
        throw stale()
    const { datasetId, evaluatorIds, threshold } = policy(flow, state)
    const pg = manager.connection.options.type === 'postgres'
    if ((!pg && publishing) || (!pg && !['sqlite', 'better-sqlite3'].includes(manager.connection.options.type))) throw stale()
    const workspaceId = flow.workspaceId
    const draftHash = revisions.draft
    const liveRevision = revisions.live
    // The operator grant, not the empty Live graph, is the first draft's authority.
    // Re-read it while locked on every admission, replay, settlement and publication.
    const firstPublication = flow.cliUnpublished === true
    const baseline = firstPublication ? await initialProjectPolicy(manager, flow, state) : undefined
    if (firstPublication) {
        if (
            !baseline ||
            !baseline.nodes.length ||
            !baseline.policyHash ||
            baseline.workspaceId !== workspaceId ||
            baseline.kind !== flow.type ||
            baseline.datasetId !== datasetId ||
            baseline.threshold !== threshold ||
            JSON.stringify(baseline.evaluatorIds) !== JSON.stringify(evaluatorIds) ||
            flow.deployed !== false ||
            flow.flowData !== '{"nodes":[],"edges":[]}'
        )
            throw stale()
        await validateProjectCanvas(flow, state.draftFlowData, baseline.nodes)
    }
    const dependency = await projectDependencyHash(req, JSON.parse(state.draftFlowData), manager, flow, baseline?.nodes)
    const liveDependency = firstPublication ? null : await projectDependencyHash(req, JSON.parse(flow.flowData), manager, flow)
    const harnessIds = accessContext(req)?.routeAdmission?.harnessIds ?? {}
    const { contentHash, versions, total } = await loadProjectInputs(
        manager,
        workspaceId,
        flow.id,
        harnessIds,
        datasetId,
        evaluatorIds,
        publishing
    )
    const stamp = digest([
        'project-check-v1',
        workspaceId,
        flow.id,
        flow.type,
        liveRevision,
        draftHash,
        dependency,
        liveDependency,
        firstPublication,
        baseline?.policyHash,
        datasetId,
        evaluatorIds,
        threshold,
        postProcessHash(flow.chatbotConfig),
        contentHash,
        versions
    ])
    return { stamp, datasetId, evaluatorIds, threshold, contentHash, draftHash, liveRevision, total, firstPublication }
}
type Evidence = Awaited<ReturnType<typeof evidence>>

// Persist only score counts and fixed failure codes. Case indices are zero based in
// Anchor sequence order; prompts, answers, evaluator details and provider errors never leave the runner.
function score(result: PortableGateResult, cases: CheckCase[], input: Evidence): Verdict {
    const { total, evaluatorIds, threshold } = input
    if (
        result.total !== total ||
        cases.length !== total ||
        result.draftHash !== input.draftHash ||
        result.contentHash !== input.contentHash ||
        result.datasetId !== input.datasetId ||
        result.threshold !== threshold ||
        JSON.stringify(result.evaluatorIds) !== JSON.stringify(evaluatorIds)
    )
        throw stale()
    const verdict: Verdict = { ...empty, failures: [] }
    for (const [caseIndex, row] of cases.entries()) {
        const scores = row.draft?.scores
        const covered = (side: CheckCase['draft']) =>
            side?.scores?.length === evaluatorIds.length && evaluatorIds.every((id) => side.scores?.some((s) => s.id === id))
        let code: Failure['code'] | undefined
        if (row.draft?.error || row.live?.error) code = 'replay_error'
        else if (!covered(row.draft) || (input.firstPublication ? row.live != null : !covered(row.live))) code = 'check_incomplete'
        else if (row.live?.scores?.some((s) => s.result === 'Error') || scores?.some((s) => s.result === 'Error')) code = 'evaluation_error'
        else if (scores?.some((s) => s.result === 'Fail')) code = 'evaluation_failed'
        if (code) verdict.failures.push({ caseIndex, code })
        for (const s of scores || []) {
            if (s.result === 'Pass') verdict.passed++
            else if (s.result === 'Fail') verdict.failed++
            else verdict.errored++
        }
    }
    if (verdict.passed !== result.passed || verdict.failed !== result.failed || verdict.errored !== result.errored) throw stale()
    return verdict
}

function passed(v: Verdict, input: Evidence) {
    const count = input.total * input.evaluatorIds.length
    return (
        Number.isSafeInteger(v.passed) &&
        v.passed > 0 &&
        Number.isSafeInteger(v.failed) &&
        v.failed >= 0 &&
        v.errored === 0 &&
        v.passed + v.failed === count &&
        v.passed * 100 >= input.threshold * count &&
        Array.isArray(v.failures) &&
        v.failures.every((f) => f.code === 'evaluation_failed') &&
        Boolean(v.failed) === Boolean(v.failures.length)
    )
}

export async function verifyProjectCheck(
    manager: EntityManager,
    flow: ChatFlow,
    state: FlowVersionState,
    revisions: Revisions,
    checkId: string,
    req: Request
): Promise<string> {
    const claim = claimFor(state)
    if (!claim?.owner || claim.checkId !== checkId || !claim.verdict) throw stale()
    const current = projectRevisions(flow, state)
    if (current.live !== revisions.live || current.draft !== revisions.draft) throw stale()
    const input = await evidence(manager, flow, state, current, req, true)
    if (claim.stamp !== input.stamp || !passed(claim.verdict, input)) throw stale()
    return claim.owner
}

async function write(manager: EntityManager, state: FlowVersionState, projectCheck: Claim) {
    const repo = manager.getRepository(FlowVersionState)
    const result = await repo.update(
        {
            id: state.id,
            chatflowId: state.chatflowId,
            workspaceId: state.workspaceId,
            draftGeneration: state.draftGeneration,
            publishGate: true
        },
        { publishGateResult: JSON.stringify({ projectCheck }) }
    )
    if (result.affected !== 1) throw stale()
}

export async function flowProjectCheck(req: Request, action: 'checks' | 'check') {
    const { kind, id } = req.params
    const ctx = accessContext(req)
    if (!ctx || ctx.key.accessPolicy?.legacy || req.user?.id) throw new AppError(403, 'Use a scoped project key.')
    const workspace = ctx.key.workspaceId
    if (!workspace || !['chatflow', 'harness'].includes(kind)) throw notFound()
    const start = action === 'checks'
    if (
        start
            ? Object.keys(req.body || {})
                  .sort()
                  .join(',') !== 'expectDraft,expectLive' ||
              !isHash(req.body.expectDraft) ||
              !isHash(req.body.expectLive)
            : Object.keys(req.body || {}).length || !req.params.checkId
    )
        throw new AppError(400, 'Supply only the exact draft and Live revisions for a new check.')
    const locked = <T>(fn: (flow: ChatFlow, state: FlowVersionState, owner: string, manager: EntityManager) => Promise<T>) =>
        withChatflowLock(
            id,
            async (manager) => {
                const { flow, state } = await portableSnapshot(workspace, id, manager)
                const owner = await recheckProject(req, manager, 'project:check', flow)
                if (!state || !owner || flow.type !== kind.toUpperCase() || flow.apiAccessMode !== 'private' || flow.isPublic)
                    throw notFound()
                return fn(flow, state, owner, manager)
            },
            true
        )
    const initial = await locked(async (flow, state, owner, manager) => {
        if (start) {
            assertProjectTarget(flow, state, kind.toUpperCase())
            if (!state.draftFlowData || !state.cliDraftPrincipalId) throw stale()
            if (!flow.cliUnpublished) await validateProjectCanvas(flow, state.draftFlowData)
        } else {
            const current = claimFor(state)
            if (!current || current.owner !== owner || current.checkId !== req.params.checkId) throw notFound()
        }
        const input = await evidence(manager, flow, state, projectRevisions(flow, state), req)
        if (start && (input.draftHash !== req.body.expectDraft || input.liveRevision !== req.body.expectLive)) throw stale()
        return { flow, state, owner, input }
    })
    const { flow, owner, input } = initial
    const confirm = (checkId: string, operation: 'claim' | 'dispatch' | 'settle', verdict?: Verdict) =>
        locked(async (current, state, principal, manager) => {
            if (
                owner !== principal ||
                input.stamp !== (await evidence(manager, current, state, projectRevisions(current, state), req)).stamp
            )
                throw stale()
            const claim = { owner, checkId, stamp: input.stamp }
            if (operation === 'claim') {
                if (state.publishGateResult !== initial.state.publishGateResult) throw stale()
                return write(manager, state, claim)
            }
            const saved = claimFor(state)
            if (!saved || saved.verdict || saved.owner !== owner || saved.stamp !== input.stamp || saved.checkId !== checkId) throw stale()
            if (operation === 'settle') await write(manager, state, { ...claim, verdict })
        })
    let checkId = req.params.checkId
    if (start) {
        try {
            const view = await startCheck(flow, {}, '', {
                caller: {
                    via: 'api_key',
                    apiKeyId: owner,
                    harnesses: Object.keys(ctx.routeAdmission?.harnessIds ?? {}),
                    harnessIds: { ...ctx.routeAdmission?.harnessIds }
                },
                project: {
                    project: true,
                    firstPublication: input.firstPublication,
                    draftHash: input.draftHash,
                    contentHash: input.contentHash,
                    datasetId: input.datasetId,
                    evaluatorIds: input.evaluatorIds,
                    threshold: input.threshold,
                    claim: (id) => confirm(id, 'claim'),
                    recheck: (id) => confirm(id, 'dispatch'),
                    settle: (result, cases) => confirm(result.checkId, 'settle', score(result, cases, input))
                }
            })
            checkId = view.id
        } catch (error) {
            if (error instanceof AppError && [401, 403, 429].includes(error.statusCode)) throw error
            throw new AppError(409, 'The approved checks could not start. Review the private draft, test set and allowed steps in Studio.')
        }
    }
    const report = (status: 'running' | 'passed' | 'failed' | 'stale', completed: number, v: Verdict = { ...empty, failures: [] }) => ({
        kind: flow.type,
        id,
        checkId,
        status,
        liveRevision: input.liveRevision,
        draftHash: input.draftHash,
        total: input.total,
        completed,
        passed: v.passed,
        failed: v.failed,
        errored: v.errored,
        failures: v.failures.map(({ caseIndex, code }) => ({ caseIndex, code, repair: repairs[code] }))
    })
    const stored = start ? await locked(async (_flow, state) => claimFor(state)) : claimFor(initial.state)
    if (stored?.owner !== owner || stored.checkId !== checkId) throw notFound()
    if (stored.stamp !== input.stamp) return report('stale', 0, { ...empty, failures: [{ caseIndex: -1, code: 'stale_check' }] })
    if (stored.verdict) return report(passed(stored.verdict, input) ? 'passed' : 'failed', input.total, stored.verdict)
    const view = await getPortableCheck(flow, checkId, owner)
    if (view.draftChanged) return report('stale', 0, { ...empty, failures: [{ caseIndex: -1, code: 'stale_check' }] })
    if (view.status === 'failed' || view.status === 'stopped')
        return report('failed', view.completed, { ...empty, failures: [{ caseIndex: -1, code: 'check_incomplete' }] })
    return report('running', view.completed)
}

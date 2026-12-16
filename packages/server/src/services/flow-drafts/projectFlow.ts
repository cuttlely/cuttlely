import { isVersioningEnabled, stageProjectPublication } from '@cuttlely/versioning'
import { isDeepStrictEqual } from 'node:util'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import { ChatFlow } from '../accessKeys/resources'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../accessKeys/errors'
import { publishCheckEnabled } from '../../settings/runtime'
import { stampNodePack } from '../../utils/nodePacks'
import { accessContext } from '../accessKeys/authorization'
import { recheckProject, recheckProjectContributor } from '../accessKeys/projects'
import {
    canvasHash,
    draftBase,
    draftWrite,
    isDraftsEnabled,
    isUniqueViolation,
    NO_DRAFT,
    portableSnapshot,
    withChatflowLock
} from './index'
import { baseRevision } from './plan'
import { resolveProjectBindings } from './projectDiscovery'
import { verifyProjectCheck } from './projectChecks'
import { validateProjectCanvas, parseProjectCanvas } from './projectAuthority'
import { harnessPublication } from './projectHarness'

type Action = 'state' | 'plan' | 'draft' | 'publish'
const operation = { state: 'project:read', plan: 'project:read', draft: 'project:write', publish: 'project:publish' } as const
const keys = { plan: 'definition', draft: 'definition,expectDraft,expectLive', publish: 'checkId,expectDraft,expectLive' }
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const sha = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const conflict = () => new AppError(409, 'The target, draft or check has changed. Review project state and plan again.')

export function projectRevisions(flow: ChatFlow, state: FlowVersionState | null) {
    return { live: baseRevision(flow, state), draft: state?.draftFlowData != null ? canvasHash(state.draftFlowData) : null }
}

export function assertProjectTarget(flow: ChatFlow, state: FlowVersionState | null, kind: string) {
    if (
        !['CHATFLOW', 'HARNESS'].includes(kind) ||
        flow.type !== kind ||
        (state && (state.chatflowId !== flow.id || state.workspaceId !== flow.workspaceId))
    )
        throw new AppError(404, 'Resource not found.')
    if (
        flow.cliUnpublished !== false ||
        flow.apiAccessMode !== 'private' ||
        flow.isPublic ||
        !isDraftsEnabled() ||
        state?.publishInstantly ||
        state?.importVerify != null
    )
        throw new AppError(409, 'Choose an existing private canvas with private API access, drafts enabled and no pending import.')
    if (state?.draftFlowData != null && state.draftBaseHash !== draftBase(flow)) throw conflict()
}

function status(flow: ChatFlow, state: FlowVersionState | null) {
    const { live, draft } = projectRevisions(flow, state)
    return { kind: flow.type, id: flow.id, liveRevision: live, draftHash: draft }
}

function readRequest(req: Request, action: Action) {
    const { id, kind } = req.params
    const body = req.body
    if (typeof id !== 'string' || !uuid.test(id) || !['chatflow', 'harness'].includes(kind))
        throw new AppError(400, 'Supply a project kind and canvas UUID.')
    if (
        action !== 'state' &&
        (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== keys[action])
    )
        throw new AppError(400, 'Supply the exact fields for this operation.')
    if (action === 'draft' || action === 'publish') {
        if (!sha(body.expectLive) || !(sha(body.expectDraft) || (action === 'draft' && body.expectDraft === null)))
            throw new AppError(400, 'Supply both exact revisions. Only a first draft can use null.')
        if (action === 'publish' && (typeof body.checkId !== 'string' || !uuid.test(body.checkId)))
            throw new AppError(400, 'Supply a project check UUID.')
    }
    const context = accessContext(req)
    if (!context?.key.workspaceId || context.key.accessPolicy?.legacy || req.user?.id) throw new AppError(403, 'Use a scoped project key.')
    return { id, kind: kind.toUpperCase(), workspaceId: context.key.workspaceId }
}

async function save(req: Request, manager: EntityManager, flow: ChatFlow, state: FlowVersionState | null, source: string, author: string) {
    const { id, workspaceId } = flow
    const repo = manager.getRepository(FlowVersionState)
    const patch = {
        draftFlowData: source,
        draftBaseHash: draftBase(flow),
        draftUpdatedBy: null,
        draftUpdatedDate: new Date(),
        cliDraftPrincipalId: author,
        publishGateResult: null
    }
    if (state) {
        const result = await repo.update(
            { id: state.id, workspaceId, chatflowId: id, draftGeneration: state.draftGeneration, publishInstantly: false },
            draftWrite(patch)
        )
        if (result.affected !== 1) throw conflict()
    } else {
        try {
            await repo.insert({ ...patch, workspaceId, chatflowId: id, publishInstantly: false, publishGate: false })
        } catch (err) {
            if (isUniqueViolation(err)) throw conflict()
            throw err
        }
    }
    const next = await portableSnapshot(workspaceId, id, manager)
    if (
        next.flow.liveIncarnation !== flow.liveIncarnation ||
        next.flow.liveGeneration !== flow.liveGeneration ||
        next.state?.draftFlowData !== source ||
        next.state.cliDraftPrincipalId !== author ||
        next.state.draftGeneration !== (state?.draftGeneration ?? 0) + 1 ||
        (await recheckProject(req, manager, 'project:write', next.flow)) !== author
    )
        throw conflict()
    assertProjectTarget(next.flow, next.state, flow.type!)
    return status(next.flow, next.state)
}

// This service is called after the central project router has completed admission.
// Never pass a supplied canvas through a generic Live update or return stored definitions.
export async function flowProject(req: Request, action: Action) {
    const { id, workspaceId, kind } = readRequest(req, action)
    const body = req.body
    const roster = harnessPublication()
    let history: Awaited<ReturnType<typeof stageProjectPublication>> | undefined
    const run = async (manager: EntityManager) => {
        if (
            !manager.queryRunner?.isTransactionActive ||
            !['postgres', 'sqlite', 'better-sqlite3'].includes(manager.connection.options.type)
        )
            throw new AppError(409, 'Use PostgreSQL or persistent SQLite for project state and drafts.')
        const snapshot = async () => {
            const { flow, state } = await portableSnapshot(workspaceId, id, manager)
            const principal = await recheckProject(req, manager, operation[action], flow)
            assertProjectTarget(flow, state, kind)
            const current = status(flow, state)
            if (
                (action === 'draft' || action === 'publish') &&
                (current.liveRevision !== body.expectLive || current.draftHash !== body.expectDraft)
            )
                throw conflict()
            return { flow, state, principal, current }
        }
        const { flow, state, principal, current } = await snapshot()
        if (action === 'state') return current
        const candidate = async (input: unknown, bound: boolean) => {
            const canvas = parseProjectCanvas(input)
            const resolved = await resolveProjectBindings(req, canvas, { manager, flow, allowBoundIds: bound })
            const source = stampNodePack(JSON.stringify(resolved))
            await validateProjectCanvas(flow, source)
            return source
        }
        if (action !== 'publish') {
            const baseDigest = canvasHash(JSON.stringify(parseProjectCanvas(body.definition)))
            const source = await candidate(body.definition, false)
            const changed = !isDeepStrictEqual(JSON.parse(source), parseProjectCanvas(JSON.parse(state?.draftFlowData ?? flow.flowData)))
            if (action === 'plan') return { ...current, changed, baseDigest, readOnly: true }
            const after = await save(req, manager, flow, state, source, principal)
            return { ...after, changed, baseDigest, liveChanged: false }
        }
        if (!isVersioningEnabled() || !publishCheckEnabled() || manager.connection.options.type !== 'postgres')
            throw new AppError(409, 'Verified publication requires Anchor and PostgreSQL version history.')
        if (!state?.draftFlowData || !state.cliDraftPrincipalId || !state.publishGate || !current.draftHash || !flow.liveIncarnation)
            throw conflict()
        const source = state.draftFlowData
        const verify = async () => {
            if ((await candidate(JSON.parse(source), true)) !== source) throw conflict()
            const checker = await verifyProjectCheck(
                manager,
                flow,
                state,
                { live: current.liveRevision, draft: current.draftHash! },
                body.checkId,
                req
            )
            await recheckProjectContributor(manager, flow, state.cliDraftPrincipalId!, 'project:write', principal)
            await recheckProjectContributor(manager, flow, checker, 'project:check', principal)
        }
        await verify()
        const proposed = { ...flow, flowData: source }
        history = await stageProjectPublication(manager, proposed, current.draftHash, {
            id: principal,
            name: 'Cuttlely release principal'
        }).catch(() => {
            throw new AppError(409, 'Could not verify a recoverable history entry for this project.')
        })
        const latest = await snapshot()
        if (latest.principal !== principal || latest.state?.publishGateResult !== state.publishGateResult) throw conflict()
        await verify()
        const written = await manager.getRepository(ChatFlow).update(
            {
                id,
                workspaceId,
                liveGeneration: flow.liveGeneration,
                liveIncarnation: flow.liveIncarnation,
                apiAccessMode: 'private',
                cliUnpublished: false
            },
            { flowData: source }
        )
        if (written.affected !== 1) throw conflict()
        const cleared = await manager.getRepository(FlowVersionState).update(
            {
                id: state.id,
                chatflowId: id,
                workspaceId,
                draftGeneration: state.draftGeneration,
                publishInstantly: false,
                publishGate: true
            },
            draftWrite({ ...NO_DRAFT, liveSha: history.sha, publishedDate: new Date(), publishGateResult: null })
        )
        if (cleared.affected !== 1) throw conflict()
        const next = await portableSnapshot(workspaceId, id, manager)
        if (
            next.flow.flowData !== source ||
            next.flow.liveGeneration !== flow.liveGeneration! + 1 ||
            !next.state ||
            next.state.liveSha !== history.sha ||
            next.state.draftFlowData != null ||
            next.state.draftGeneration !== state.draftGeneration! + 1
        )
            throw conflict()
        if (kind === 'HARNESS') await roster.sync(proposed, principal)
        return {
            ...status(next.flow, next.state),
            checkId: body.checkId,
            liveChanged: true,
            publishedHash: current.draftHash,
            version: history.sha
        }
    }
    const result = await roster.transaction(() => withChatflowLock(id, run, true))
    if (history) {
        try {
            await history.refreshAfterCommit()
        } catch {
            return { ...result, historyRefreshPending: true }
        }
    }
    return result
}

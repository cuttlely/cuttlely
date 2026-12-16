import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import { AppError } from '../accessKeys/errors'
import { isDraining, isShuttingDown, trackBackgroundRun } from '../../settings/runs'
import { accessContext } from '../accessKeys/authorization'
import { accessData } from '../accessKeys/data'
import { recheckProject, recheckProjectContributor } from '../accessKeys/projects'
import harnessesService, { loadHarness } from '../harnesses'
import { auditDashboard } from './audit'
import { dashFlowsEnabled } from './enabled'
import { refreshDashboard, runtime, validateDashboardJson } from '.'

type Action = 'state' | 'plan' | 'draft' | 'checks' | 'check' | 'publish'
type Revision = { liveRevision: string; draftHash: string }
type Receipt = Revision & { dependency: string; author?: string; tester?: string; checkId?: string; snapshotHash?: string }
type Locked = {
    store: any
    row: any
    owner: string
    sequence: number
    publicationHash: string
    receipt: Receipt | null
    saveReceipt: (value: Receipt) => Promise<void>
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const failure = (status: number, code: string, message: string) => Object.assign(new AppError(status, message), { code })
const conflict = () => failure(409, 'DASHFLOW_STALE_REVISION', 'Reload the dashboard and review the current plan before continuing.')
const bindingError = () =>
    failure(409, 'DASHFLOW_SOURCE_BINDING', 'Keep the existing tested source, parameters, fields and scope. Review changes in Studio.')
const stale = () => failure(409, 'DASHFLOW_STALE_CHECK', 'Save the current project draft and run a new check before publication.')
const invalid = () =>
    failure(422, 'DASHFLOW_INVALID_DESIGN', 'Check the portable design and the fields and arguments of each tested source.')
const unsupported = () => failure(409, 'DASHFLOW_STORE_REQUIRED', 'Dashboard projects require the application PostgreSQL store.')
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

function inputFor(req: Request, action: Action) {
    const body = req.body === undefined ? {} : req.body
    const fields: string[] = {
        state: [],
        plan: ['definition'],
        draft: ['definition', 'expectDraft', 'expectLive'],
        checks: ['expectDraft', 'expectLive'],
        check: [],
        publish: ['checkId', 'expectDraft', 'expectLive']
    }[action]
    const checkId = action === 'check' ? req.params.checkId : body?.checkId
    if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length !== fields.length ||
        fields.some((key) => !Object.prototype.hasOwnProperty.call(body, key)) ||
        (fields.includes('expectDraft') &&
            [body.expectLive, body.expectDraft].some((value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))) ||
        ((action === 'publish' || action === 'check') && (typeof checkId !== 'string' || !uuid.test(checkId)))
    )
        throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
    if (fields.includes('definition') && Buffer.byteLength(JSON.stringify(body.definition) || '') > 512 * 1024) throw invalid()
    return { ...body, checkId }
}

// The native adapter checks connection identity, then takes both Studio's advisory
// lock and a row lock. A SQLite side store cannot participate in this transaction.
export async function lockDashboardProject(manager: EntityManager, id: string, workspaceId: string) {
    if (!dashFlowsEnabled() || !workspaceId || !id) throw failure(403, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
    const mod = await runtime()
    const native = mod.dashStore()
    if (
        manager.connection.options.type !== 'postgres' ||
        !manager.queryRunner?.isTransactionActive ||
        native.backend !== 'postgres' ||
        !native.lockProject
    )
        throw unsupported()
    let locked: Locked
    try {
        locked = await native.lockProject(manager, id, workspaceId)
    } catch (error) {
        if ((error as any)?.status === 404) throw failure(404, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
        throw unsupported()
    }
    const { row, owner, sequence, publicationHash } = locked
    const { definition, publicToken } = row
    if (
        row.id !== id ||
        !owner ||
        publicToken !== null ||
        row.publicMode ||
        definition.archived ||
        definition.delivery ||
        ![undefined, 'team'].includes(definition.visibility) ||
        !definition.harness ||
        definition.harness.startsWith('upload:')
    )
        throw failure(403, 'DASHFLOW_UNAVAILABLE', 'Choose an active team dashboard without a public link.')
    const target = { id, workspaceId, definition, publicToken }
    const revisions = {
        liveRevision: digest([workspaceId, id, owner, sequence, row.revision, publicationHash]),
        draftHash: digest(definition)
    }
    return { ...locked, target, mod, native, revisions }
}
type Project = Awaited<ReturnType<typeof lockDashboardProject>>
function sameVersion(receipt: Receipt | null, rev: Revision): receipt is Receipt {
    return receipt?.draftHash === rev.draftHash && receipt?.liveRevision === rev.liveRevision
}
function summary(p: Project) {
    return { kind: 'DASHFLOW' as const, id: p.target.id, ...p.revisions }
}

async function dependency(req: Request, manager: EntityManager, p: Project, cards = p.target.definition.cards) {
    const { workspaceId, definition } = p.target
    const expected = accessContext(req)?.routeAdmission?.harnessIds?.[definition.harness]
    const record = await harnessesService.getHarness(definition.harness, workspaceId).catch(() => null)
    if (
        !expected ||
        !record ||
        record.workspaceId !== workspaceId ||
        record.orphaned ||
        record.chatflowId !== expected ||
        record.name !== definition.harness
    )
        throw bindingError()
    const { projectCredentialHash } = await import('../flow-drafts/projectDiscovery')
    const credentials = await projectCredentialHash(manager, workspaceId, record, cards).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'source_changed') throw bindingError()
        throw error
    })
    return { record, hash: digest([record, credentials]) }
}

function binding(c: any) {
    const { source, hash, params, scope, lookup, rowsPath, completePath, selectionCountPath, selectionTotalPath } = c
    return { source, hash, params, scope, lookup, rowsPath, completePath, selectionCountPath, selectionTotalPath }
}
function fields(c: any): string[] {
    return [c.valueField, c.labelField, c.seriesField, c.filterField, ...(c.columns || [])].filter(Boolean)
}
async function design(p: Project, input: any) {
    const current = p.target.definition
    if (!input || input.harness !== current.harness) throw bindingError()
    let checked: any
    try {
        checked = await validateDashboardJson(input, p.target.workspaceId)
    } catch {
        throw invalid()
    }
    if (!checked.cards.length || checked.harness !== current.harness) throw invalid()
    const restricted = current.audience?.field || p.row.publicationAudience?.field
    for (const card of checked.cards) {
        const approved = current.cards.find(
            (prior: any) =>
                isDeepStrictEqual(binding(prior), binding(card)) &&
                (!restricted || fields(card).every((field) => fields(prior).includes(field)))
        )
        if (!approved) throw bindingError()
        const prior = current.cards.find((old: any) => old.id === card.id && old.source === card.source)
        if (prior?.review) card.review = prior.review
    }
    // A portable design cannot replace Studio's sharing or refresh settings.
    for (const key of ['visibility', 'intervalSeconds', 'refreshOnOpenSeconds', 'audience']) {
        if (current[key] === undefined) delete checked[key]
        else checked[key] = current[key]
    }
    try {
        return p.mod.validateDefinition(checked)
    } catch {
        throw invalid()
    }
}
async function verifySaved(p: Project) {
    const portable = p.mod.publicationLayout(p.target.definition)
    const input = { ...portable, visibility: 'personal', intervalSeconds: 0 }
    delete input.audience
    delete input.refreshOnOpenSeconds
    const validated = await design(p, input)
    if (!isDeepStrictEqual(validated, p.target.definition)) throw bindingError()
}

function publicationAudience(p: Project) {
    const previous = p.row.publicationAudience
    const selected = p.target.definition.audience
    if (p.row.published && selected && !isDeepStrictEqual(previous, selected)) throw bindingError()
    return previous || selected
}

async function verifySnapshot(p: Project, snapshot: any) {
    const definition = p.target.definition
    const audience = publicationAudience(p)
    if (
        !snapshot?.id ||
        !Array.isArray(snapshot.cards) ||
        snapshot.cards.length !== definition.cards.length ||
        definition.cards.some((card: any, index: number) => {
            const result = snapshot.cards[index]
            return (
                result?.cardId !== card.id ||
                !Array.isArray(result.rows) ||
                result.source?.hash !== card.hash ||
                result.source.harness !== definition.harness ||
                result.source.scope !== card.scope ||
                result.source.lookup?.hash !== card.lookup?.hash
            )
        }) ||
        (definition.cards.some((card: any) => card.source.endsWith(':pq_pipeline_window')) &&
            Object.keys(snapshot.pipelineViews?.views || {}).length !== 20) ||
        (audience && !(await loadHarness('./dashflow-audience.mjs')).scopeReady({ ...definition, audience }, snapshot))
    )
        throw stale()
}

async function status(req: Request, manager: EntityManager, p: Project, checkId: string) {
    const { row, receipt } = p
    const progress = row.refreshProgress
    const result = { ...summary(p), checkId }
    const obsolete = { ...result, status: 'stale', code: 'DASHFLOW_STALE_CHECK' }
    if (!sameVersion(receipt, p.revisions) || !receipt.tester || receipt.checkId !== checkId || progress?.runId !== checkId) return obsolete
    if (row.refreshing && progress.status === 'running') return { ...result, status: 'running' }
    if (progress.status === 'failed' || row.error) return { ...result, status: 'failed', code: 'DASHFLOW_REFRESH_FAILED' }
    if (row.refreshing || progress.status !== 'completed' || !receipt.snapshotHash || receipt.snapshotHash !== digest(row.snapshot))
        return obsolete
    try {
        if (receipt.dependency !== (await dependency(req, manager, p)).hash) return obsolete
        await verifySaved(p)
        await verifySnapshot(p, row.snapshot)
    } catch {
        return obsolete
    }
    return { ...result, status: 'passed' }
}

// Only this claim may seal the result. A scheduled refresh or a later Studio
// refresh replaces the native run ID and cannot satisfy a project publication.
function startCheck(req: Request, p: Project, claim: any, record: any, receipt: Receipt) {
    const { id, workspaceId } = p.target
    const store = {
        ...p.native,
        settle: async (_id: string, _workspace: string, _claim: any, snapshot: any, error: string | null) => {
            if (error) return p.native.settle(id, workspaceId, claim, null, error)
            return (await accessData()).transaction(async (manager) => {
                const current = await lockDashboardProject(manager, id, workspaceId)
                const tester = await recheckProject(req, manager, 'project:check', current.target)
                if (
                    tester !== receipt.tester ||
                    !sameVersion(receipt, current.revisions) ||
                    !isDeepStrictEqual(current.receipt, receipt) ||
                    receipt.dependency !== (await dependency(req, manager, current)).hash
                )
                    throw stale()
                await current.store.assertActive(id, workspaceId, claim)
                await verifySaved(current)
                await verifySnapshot(current, snapshot)
                const settled = await current.store.settle(id, workspaceId, claim, snapshot, null)
                const snapshotHash = digest(snapshot)
                if (
                    settled.error ||
                    settled.refreshProgress?.runId !== claim.token ||
                    settled.refreshProgress.status !== 'completed' ||
                    digest(settled.snapshot) !== snapshotHash
                )
                    throw stale()
                await current.saveReceipt({ ...receipt, snapshotHash })
                return settled
            })
        }
    }
    void trackBackgroundRun(refreshDashboard(id, workspaceId, { mod: p.mod, store, claim, harnessRecord: record })).catch(() => {
        // The native refresh writes a sanitized failure and retains its last good snapshot.
    })
}

export async function dashboardProject(req: Request, action: Action) {
    const input = inputFor(req, action)
    const id = req.params.id
    const workspace = req.user?.activeWorkspaceId
    if (!workspace) throw failure(403, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
    let start: (() => void) | undefined
    const response = await (
        await accessData()
    )
        .transaction(async (manager) => {
            const p = await lockDashboardProject(manager, id, workspace)
            const { target, row, store, receipt, revisions } = p
            const operation =
                action === 'draft'
                    ? 'project:write'
                    : action === 'publish'
                    ? 'project:publish'
                    : action === 'check' || action === 'checks'
                    ? 'project:check'
                    : 'project:read'
            const principal = await recheckProject(req, manager, operation, target)
            if (action === 'state') return summary(p)
            if (action === 'check') return status(req, manager, p, input.checkId)
            if (
                action !== 'plan' &&
                (input.expectLive !== revisions.liveRevision || input.expectDraft !== revisions.draftHash || row.refreshing)
            )
                throw conflict()
            if (action === 'plan' || action === 'draft') {
                publicationAudience(p)
                const candidate = await design(p, input.definition)
                const source = await dependency(req, manager, p, candidate.cards)
                const changed = !isDeepStrictEqual(candidate, target.definition)
                if (action === 'plan') return { ...summary(p), changed }
                await store.save(id, workspace, principal, candidate, row.revision)
                const next = await lockDashboardProject(manager, id, workspace)
                if (
                    next.row.revision !== row.revision + 1 ||
                    next.row.lastEditor !== principal ||
                    !isDeepStrictEqual(next.target.definition, candidate) ||
                    next.publicationHash !== p.publicationHash ||
                    source.hash !== (await dependency(req, manager, next)).hash ||
                    (await recheckProject(req, manager, 'project:write', next.target)) !== principal
                )
                    throw conflict()
                await next.saveReceipt({ ...next.revisions, dependency: source.hash, author: principal })
                return { ...summary(next), changed, liveChanged: false }
            }
            if (action === 'checks') {
                const source = await dependency(req, manager, p)
                if (isDraining() || isShuttingDown()) throw failure(503, 'DASHFLOW_RESTART', 'Wait for the server to finish restarting.')
                await verifySaved(p)
                publicationAudience(p)
                const author =
                    sameVersion(receipt, revisions) && receipt.dependency === source.hash && receipt.author === row.lastEditor
                        ? receipt.author
                        : undefined
                const claim = await store.claim(id, workspace)
                if (claim.revision !== row.revision || !isDeepStrictEqual(claim.definition, target.definition)) throw conflict()
                claim.resumeSince = null
                const next = {
                    ...revisions,
                    ...(author ? { author } : {}),
                    dependency: source.hash,
                    tester: principal,
                    checkId: claim.token
                }
                await p.saveReceipt(next)
                start = () => startCheck(req, p, claim, source.record, next)
                return { ...summary(p), checkId: claim.token, status: 'running' }
            }
            if (
                action !== 'publish' ||
                !receipt?.author ||
                receipt.author !== row.lastEditor ||
                !receipt.tester ||
                (await status(req, manager, p, input.checkId)).status !== 'passed'
            )
                throw stale()
            const authorize = async () => {
                if ((await recheckProject(req, manager, 'project:publish', target)) !== principal) throw stale()
                await recheckProjectContributor(manager, target, receipt.author!, 'project:write', principal)
                await recheckProjectContributor(manager, target, receipt.tester!, 'project:check', principal)
            }
            await authorize()
            const audience = publicationAudience(p)
            const options = audience && !target.definition.audience ? { audience } : {}
            const publication = await store.publish(id, workspace, row.revision, false, options)
            const next = await lockDashboardProject(manager, id, workspace)
            if (
                publication.publicToken !== null ||
                !isDeepStrictEqual(publication.definition.audience, audience) ||
                digest(publication.snapshot) !== receipt.snapshotHash ||
                !next.row.published ||
                next.revisions.draftHash !== revisions.draftHash ||
                next.publicationHash === p.publicationHash ||
                (await dependency(req, manager, next)).hash !== receipt.dependency
            )
                throw stale()
            await authorize()
            return { ...summary(next), checkId: input.checkId, liveChanged: true }
        })
        .catch((error: unknown) => {
            if (error instanceof AppError) throw error
            throw failure(409, 'DASHFLOW_PROJECT_FAILED', 'Check the dashboard revision, tested sources and refresh status.')
        })
    start?.()
    if (action === 'publish') await auditDashboard(req, workspace, id, 'publish-team')
    return response
}

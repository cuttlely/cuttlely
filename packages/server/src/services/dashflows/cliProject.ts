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
type LifecycleAction = 'lifecycle' | 'archive' | 'delete'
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

// Storage is text, but Studio lists and filters use PostgreSQL jsonb casts.
// Do not allow a malformed card ID or parameter to break subsequent reads.
function checkDesignInput(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid()
    const badText = (s: string) => s.includes('\0') || /\p{Cs}/u.test(s)
    try {
        const serialized = JSON.stringify(value, (key, item) => {
            if (badText(key) || (typeof item === 'string' && badText(item))) throw invalid()
            return item
        })
        if (Buffer.byteLength(serialized) > 512 * 1024) throw invalid()
    } catch {
        throw invalid()
    }
}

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
    if (fields.includes('definition')) checkDesignInput(body.definition)
    return { ...body, checkId }
}

async function projectStore(manager: EntityManager) {
    if (!dashFlowsEnabled()) throw failure(403, 'DASHFLOW_UNAVAILABLE', 'Dashflows is disabled.')
    const mod = await runtime()
    const native = mod.dashStore()
    if (
        manager.connection.options.type !== 'postgres' ||
        !manager.queryRunner?.isTransactionActive ||
        native.backend !== 'postgres' ||
        !native.lockProject
    )
        throw unsupported()
    return { mod, native }
}

// The native adapter checks connection identity, then takes both Studio's advisory
// lock and a row lock. A SQLite side store cannot participate in this transaction.
export async function lockDashboardProject(manager: EntityManager, id: string, workspaceId: string) {
    if (!workspaceId || typeof id !== 'string' || !uuid.test(id))
        throw failure(403, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
    const { mod, native } = await projectStore(manager)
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
async function lockDashboardLifecycle(manager: EntityManager, id: string, workspaceId: string) {
    if (!workspaceId || typeof id !== 'string' || !uuid.test(id))
        throw failure(403, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
    const { native } = await projectStore(manager)
    let locked: Locked
    try {
        locked = await native.lockProject(manager, id, workspaceId)
    } catch (error) {
        if ((error as any)?.status === 404) throw failure(404, 'DASHFLOW_NOT_FOUND', 'Dashboard not found.')
        throw unsupported()
    }
    const { row, owner } = locked
    const { definition, publicToken } = row
    if (
        row.id !== id ||
        !owner ||
        publicToken !== null ||
        row.publicMode ||
        definition.delivery ||
        ![undefined, 'team'].includes(definition.visibility) ||
        !definition.harness ||
        definition.harness.startsWith('upload:')
    )
        throw failure(403, 'DASHFLOW_UNAVAILABLE', 'Choose a team dashboard without a public link.')
    const target = { id, workspaceId, definition, publicToken }
    return { ...locked, target, native }
}

function lifecycleView(row: { id: string; revision: number; definition: { title?: string; archived?: boolean } }) {
    return {
        id: row.id,
        title: row.definition.title || 'Untitled dashboard',
        archived: Boolean(row.definition.archived),
        revision: row.revision
    }
}

function lifecycleInput(req: Request, action: LifecycleAction) {
    const body = req.body === undefined ? {} : req.body
    if (!body || typeof body !== 'object' || Array.isArray(body))
        throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
    if (action === 'lifecycle') {
        if (Object.keys(body).length)
            throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
        return {}
    }
    if (action === 'delete') {
        if (Object.keys(body).length !== 1 || !Number.isSafeInteger(body.revision) || body.revision < 1)
            throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
        return { revision: body.revision as number }
    }
    if (Object.keys(body).length !== 2 || !Number.isSafeInteger(body.revision) || body.revision < 1 || typeof body.archived !== 'boolean')
        throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
    return { revision: body.revision as number, archived: body.archived as boolean }
}

function storeFailure(error: unknown): never {
    const status = (error as { status?: number })?.status
    const message = error instanceof Error ? error.message : ''
    if (status === 404) throw failure(404, 'DASHFLOW_NOT_FOUND', 'Dashboard not found.')
    if (status === 409 && message === 'Archive this dashboard before deleting it.') throw failure(409, 'DASHFLOW_NOT_ARCHIVED', message)
    if (status === 409 && message === 'Reload this dashboard before deleting it.') throw failure(409, 'DASHFLOW_DELETE_STALE', message)
    if (status === 409 && message === 'Reload this dashboard before changing its archive state.')
        throw failure(409, 'DASHFLOW_ARCHIVE_STALE', message)
    if (error instanceof AppError) throw error
    throw failure(409, 'DASHFLOW_PROJECT_FAILED', 'Check the dashboard revision, tested sources and refresh status.')
}

export async function dashboardLifecycle(req: Request, action: LifecycleAction) {
    const input = lifecycleInput(req, action)
    const id = req.params.id
    const workspace = req.user?.activeWorkspaceId
    if (!workspace) throw failure(403, 'DASHFLOW_UNAVAILABLE', 'The dashboard is unavailable.')
    const operation = action === 'lifecycle' ? 'project:read' : action === 'archive' ? 'project:publish' : 'project:delete'
    const response = await (
        await accessData()
    )
        .transaction(async (manager) => {
            const locked = await lockDashboardLifecycle(manager, id, workspace)
            await recheckProject(req, manager, operation, locked.target)
            if (action === 'lifecycle') return lifecycleView(locked.row)
            const revision = input.revision
            if (!Number.isSafeInteger(revision))
                throw failure(400, 'DASHFLOW_REQUEST', 'Supply only the project fields and exact revisions needed for this action.')
            try {
                if (action === 'archive') {
                    const row = await locked.store.archive(id, workspace, revision, input.archived === true)
                    return lifecycleView(row)
                }
                return await locked.store.remove(id, workspace, revision)
            } catch (error) {
                storeFailure(error)
            }
        })
        .catch((error: unknown) => {
            if (error instanceof AppError) throw error
            storeFailure(error)
        })
    if (action === 'archive') await auditDashboard(req, workspace, id, input.archived ? 'archive' : 'restore')
    if (action === 'delete') await auditDashboard(req, workspace, id, 'delete')
    return response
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
    return verifiedSource(manager, workspaceId, definition.harness, expected, cards)
}

async function verifiedSource(manager: EntityManager, workspaceId: string, harness: string, expected: string | undefined, cards: any[]) {
    const record = await harnessesService.getHarness(harness, workspaceId).catch(() => null)
    if (
        !expected ||
        !record ||
        record.workspaceId !== workspaceId ||
        record.orphaned ||
        record.chatflowId !== expected ||
        record.name !== harness
    )
        throw bindingError()
    const { projectCredentialHash } = await import('../flow-drafts/projectDiscovery')
    const credentials = await projectCredentialHash(manager, workspaceId, record, cards).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'source_changed') throw bindingError()
        throw error
    })
    return { record, hash: digest([record, credentials]) }
}

// The coordinator resolves only current, locked HARNESS_REF grants, and commits
// the new target grant and idempotency marker in this same application transaction.
type Reference = { id: string; name: string }

function reference(refs: Reference[], harness: unknown) {
    const matches = refs.filter((item) => item.name === harness)
    if (matches.length !== 1 || !matches[0].id || !matches[0].name || matches[0].name.startsWith('upload:')) throw bindingError()
    return matches[0]
}

export async function dashboardProjectCatalog(manager: EntityManager, workspaceId: string, refs: Reference[]) {
    await projectStore(manager)
    if (!workspaceId) throw bindingError()
    const { sources } = await import('../flow-drafts/projectDiscovery')
    const items = []
    for (const ref of refs) {
        const { id, name } = reference(refs, ref.name)
        const catalog = await sources(manager, workspaceId, name, id)
        for (const item of catalog) items.push({ ...item, harness: name })
    }
    return { kind: 'DASHFLOW' as const, credentials: [], models: [], nodes: [], sources: items }
}

export async function createDashboardProject(
    manager: EntityManager,
    workspaceId: string,
    author: string,
    name: string,
    definition: unknown,
    refs: Reference[]
) {
    const { mod, native } = await projectStore(manager)
    if (
        !workspaceId ||
        !author ||
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 160 ||
        name !== name.trim() ||
        /[\p{Cc}\p{Cf}\p{Cs}]/u.test(name)
    )
        throw invalid()
    checkDesignInput(definition)
    const ref = reference(refs, (definition as { harness?: unknown }).harness)
    let candidate
    try {
        const checked = await validateDashboardJson(definition, workspaceId)
        if (
            checked.harness !== ref.name ||
            !checked.cards.length ||
            checked.audience ||
            checked.delivery ||
            checked.refreshOnOpenSeconds ||
            checked.intervalSeconds
        )
            throw invalid()
        const team = { ...checked, title: name }
        delete team.visibility
        candidate = mod.validateDefinition(team)
    } catch {
        throw invalid()
    }
    const source = await verifiedSource(manager, workspaceId, ref.name, ref.id, candidate.cards)
    const created = await native.createProject(manager, workspaceId, author, candidate).catch((error: unknown) => {
        if ((error as { status?: number })?.status === 409)
            throw failure(409, 'project_name_taken', 'Check the workspace and choose a unique title.')
        if ((error as { status?: number })?.status === 422) throw invalid()
        throw failure(503, 'DASHFLOW_UNAVAILABLE', 'Could not create the dashboard. Retry with the same request ID.')
    })
    const next = await lockDashboardProject(manager, created.id, workspaceId)
    if (
        next.row.revision !== 1 ||
        next.owner !== author ||
        next.row.lastEditor !== author ||
        next.row.published ||
        next.row.snapshot ||
        next.row.nextRefresh ||
        next.receipt ||
        !isDeepStrictEqual(next.target.definition, candidate) ||
        source.hash !== (await verifiedSource(manager, workspaceId, ref.name, ref.id, next.target.definition.cards)).hash
    )
        throw conflict()
    await next.saveReceipt({ ...next.revisions, dependency: source.hash, author })
    return { ...summary(next), liveChanged: false as const }
}

export async function initialDashboardState(manager: EntityManager, workspaceId: string, author: string, id: string, refs: Reference[]) {
    const current = await lockDashboardProject(manager, id, workspaceId)
    const { receipt, revisions, row, target } = current
    if (
        !author ||
        current.owner !== author ||
        row.lastEditor !== author ||
        row.published ||
        row.revision !== 1 ||
        !sameVersion(receipt, revisions) ||
        receipt.author !== author
    )
        throw conflict()
    const ref = reference(refs, target.definition.harness)
    const source = await verifiedSource(manager, workspaceId, ref.name, ref.id, target.definition.cards)
    if (receipt.dependency !== source.hash) throw conflict()
    return { ...summary(current), liveChanged: false as const }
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

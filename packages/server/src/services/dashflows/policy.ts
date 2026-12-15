import { Request, RequestHandler } from 'express'
import { AppError } from '../../errors/appError'
import { builtInPermissionKeys } from '../../identity/builtInRoles'
import { resolveTeamAccess } from '../../identity/rbac'
import { listActiveWorkspaceMembers } from '../../identity/workspaceScope'

/**
 * Dashboard actions. Add a member here when a later change needs a new check;
 * every caller should keep using authorizeDashboard instead of an inline grant list.
 * `session` is the signed-in path. A later change can add a verified key-and-end-user transport
 * beside it without a second policy.
 */
export const DASHBOARD_ACTIONS = ['view', 'edit', 'refresh', 'publish', 'manage-access', 'readPublication', 'report'] as const
export type DashboardAction = (typeof DASHBOARD_ACTIONS)[number]

export type WorkspaceGate = DashboardAction | 'review' | 'share' | 'export' | 'sql' | 'archive' | 'design'

export type DashboardRecordMode = 'draft' | 'published' | 'edit' | 'refresh' | 'publish' | 'manage' | 'archive' | 'status'

export interface DashboardActor {
    /** Null for an access key that has no end user. Personal dashboards stay invisible to that caller. */
    id: string | null
    workspaceId: string
    permissions?: readonly string[] | null
}

export interface DashboardSubject {
    id?: string
    workspace: string
    owner: string | null
    visibility?: string | null
    /** Anonymous read of a published public link. */
    publicLink?: boolean
    /** Publisher recheck for a public account report. */
    publicReport?: boolean
    /** Publication requested a public link. */
    publicShare?: boolean
    /** The saved publication names readers. */
    audience?: boolean
}

export interface DashboardDecision {
    allowed: boolean
    status: 200 | 403 | 404
    message: string
}

const VIEW = ['chatflows:view', 'dashflows:view']
const EDIT = ['chatflows:update', 'dashflows:design']
const PUBLISH = ['chatflows:update', 'dashflows:publish']
const SHARE = ['chatflows:update', 'dashflows:share-public']
const REVIEW = ['chatflows:update', 'dashflows:design', 'dashflows:publish', 'dashflows:manage']
const PUBLIC_REPORT = ['chatflows:create', 'chatflows:update', 'agentflows:create']
const PERSONAL = 'dashflows:personal'
const MANAGE = 'dashflows:manage'

const GRANTS: Record<DashboardAction, readonly string[]> = {
    view: VIEW,
    edit: EDIT,
    refresh: EDIT,
    publish: PUBLISH,
    'manage-access': [MANAGE],
    readPublication: VIEW,
    report: ['chatflows:update']
}

function allow(): DashboardDecision {
    return { allowed: true, status: 200, message: '' }
}

function deny(status: 403 | 404, message: string): DashboardDecision {
    return { allowed: false, status, message }
}

function grantsOf(value: unknown): string[] {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
    if (typeof value !== 'string' || !value) return []
    try {
        const parsed = JSON.parse(value) as unknown
        if (Array.isArray(parsed)) return grantsOf(parsed)
    } catch {
        return value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
    }
    return []
}

function hasAny(grants: readonly string[] | null | undefined, required: readonly string[]): boolean {
    if (!grants) return false
    return required.some((permission) => grants.includes(permission))
}

function isPersonal(dashboard: DashboardSubject | null | undefined): boolean {
    return dashboard?.visibility === 'personal'
}

interface Access {
    owner: boolean
    permissions: string[] | null
}

async function loadAccess(actor: DashboardActor): Promise<Access> {
    if (actor.id === null) return { owner: false, permissions: grantsOf(actor.permissions) }
    return resolveTeamAccess(actor.id, actor.workspaceId)
}

function inactive(access: Access): boolean {
    return !access.owner && access.permissions === null
}

const PERSONAL_ACCESS = ['dashflows:personal', 'dashflows:view', 'chatflows:view', 'dashflows:design', 'chatflows:update'] as const

function grantsForPersonal(user: { owner?: boolean; permissions?: readonly string[] | null }): readonly string[] {
    // A workspace owner is stored with an empty grant list. Use the Owner role's grants for their own dashboard only.
    if (user.owner) return builtInPermissionKeys('owner') || []
    return user.permissions || []
}

/** An active member who holds any personal-dashboard grant. Dashboard ownership alone does not pass. */
export function personalAccess(user: { owner?: boolean; permissions?: readonly string[] | null } | null | undefined): boolean {
    if (!user || (!user.owner && user.permissions == null)) return false
    return hasAny(grantsForPersonal(user), PERSONAL_ACCESS)
}

async function publicationRead(actor: DashboardActor, access: Access, dashboard: DashboardSubject | null): Promise<DashboardDecision> {
    if (!dashboard) return deny(403, 'Forbidden')
    if (actor.id === null) {
        if (isPersonal(dashboard)) return deny(404, 'Dashboard not found.')
        if (dashboard.audience) return deny(403, 'This account has no access to this publication.')
        if (access.owner || hasAny(access.permissions, VIEW)) return allow()
        return deny(403, 'Forbidden')
    }
    if (isPersonal(dashboard) && !dashboard.audience && actor.id !== dashboard.owner) return deny(404, 'Dashboard not found.')
    if (!access.owner && !hasAny(access.permissions, VIEW))
        return deny(isPersonal(dashboard) ? 404 : 403, isPersonal(dashboard) ? 'Dashboard not found.' : 'Forbidden')
    if (dashboard.audience) {
        const members = await listActiveWorkspaceMembers(dashboard.workspace)
        if (!members.some((member) => member.id === actor.id)) return deny(403, 'This account has no access to this publication.')
    }
    return allow()
}

function personalOwnerAllowed(access: Access, action: DashboardAction): boolean {
    if (action === 'publish') return false
    return personalAccess(access)
}

/** The person receiving a transferred dashboard must be able to use a personal dashboard. */
export async function memberMayOwnPersonal(userId: string, workspaceId: string): Promise<boolean> {
    return personalAccess(await resolveTeamAccess(userId, workspaceId))
}

function workspaceAction(access: Access, action: DashboardAction): boolean {
    if (access.owner) return true
    const grants = access.permissions || []
    if ((action === 'edit' || action === 'refresh') && grants.includes(PERSONAL)) return true
    return hasAny(grants, GRANTS[action])
}

/**
 * One decision for dashboard view, edit, refresh, publish and manage-access.
 * Pass a null actor for an anonymous public link. Pass id null for an access key with no end user.
 * Pass a null dashboard for a workspace-level check that is not about one saved dashboard.
 */
export async function authorizeDashboard(
    actor: DashboardActor | null,
    dashboard: DashboardSubject | null,
    action: DashboardAction
): Promise<DashboardDecision> {
    if (!actor) {
        if (action === 'view' && dashboard?.publicLink) return allow()
        return deny(404, 'Dashboard not found.')
    }
    if (!actor.workspaceId) return deny(403, 'Forbidden')
    if (dashboard && dashboard.workspace !== actor.workspaceId) return deny(404, 'Dashboard not found.')
    const access = await loadAccess(actor)
    if (dashboard?.publicReport) {
        if (isPersonal(dashboard)) return deny(404, 'Dashboard not found.')
        if (inactive(access)) return deny(403, 'Report access revoked.')
        if (access.owner || hasAny(access.permissions, PUBLIC_REPORT)) return allow()
        return deny(403, 'Report access revoked.')
    }
    if (actor.id !== null && inactive(access))
        return deny(isPersonal(dashboard) ? 404 : 403, isPersonal(dashboard) ? 'Dashboard not found.' : 'Forbidden')
    if (action === 'readPublication') return publicationRead(actor, access, dashboard)
    if (action === 'report' && actor.id === null) {
        if (!dashboard) return deny(403, 'Forbidden')
        if (isPersonal(dashboard)) return deny(404, 'Dashboard not found.')
        if (dashboard.audience) return deny(403, 'This publication requires a named reader.')
        if (access.owner || hasAny(access.permissions, GRANTS.report)) return allow()
        return deny(403, 'Forbidden')
    }
    if (!dashboard) return workspaceAction(access, action) ? allow() : deny(403, 'Forbidden')
    if (actor.id === null && isPersonal(dashboard)) return deny(404, 'Dashboard not found.')
    if (isPersonal(dashboard)) {
        const owner = !!actor.id && actor.id === dashboard.owner
        if (action === 'publish') {
            if (!owner) return deny(404, 'Dashboard not found.')
            const grants = grantsForPersonal(access)
            if (!hasAny(grants, PUBLISH) || (dashboard.publicShare && !hasAny(grants, SHARE))) return deny(403, 'Forbidden')
            return allow()
        }
        const admin = access.owner || !!access.permissions?.includes(MANAGE)
        if (owner && personalOwnerAllowed(access, action)) return allow()
        if (admin && action === 'manage-access') return allow()
        return deny(404, 'Dashboard not found.')
    }
    if (access.owner) return allow()
    const grants = access.permissions || []
    if (action === 'publish' && dashboard.publicShare) {
        if (hasAny(grants, PUBLISH) && hasAny(grants, SHARE)) return allow()
        return deny(403, 'Forbidden')
    }
    if (!hasAny(grants, GRANTS[action])) return deny(403, 'Forbidden')
    return allow()
}

export interface DashboardCapabilities {
    view: boolean
    edit: boolean
    refresh: boolean
    publish: boolean
    publicShare: boolean
    manageAccess: boolean
}

/** A public link needs the share grant. On a personal dashboard only the owner can hold it. */
export async function mayPublicShare(actor: DashboardActor | null, dashboard: DashboardSubject | null): Promise<boolean> {
    if (!actor?.id || !dashboard) return false
    const access = await loadAccess(actor)
    if (inactive(access)) return false
    if (isPersonal(dashboard)) {
        if (actor.id !== dashboard.owner) return false
        return hasAny(grantsForPersonal(access), SHARE)
    }
    if (access.owner) return true
    return hasAny(access.permissions, SHARE)
}

/** Caller capabilities for one dashboard the caller is already allowed to see. */
export async function dashboardCapabilities(actor: DashboardActor, dashboard: DashboardSubject): Promise<DashboardCapabilities> {
    const names = { view: 'view', edit: 'edit', refresh: 'refresh', publish: 'publish', 'manage-access': 'manageAccess' } as const
    const can = { view: false, edit: false, refresh: false, publish: false, publicShare: false, manageAccess: false }
    for (const action of ['view', 'edit', 'refresh', 'publish', 'manage-access'] as const) {
        can[names[action]] = (await authorizeDashboard(actor, dashboard, action)).allowed
    }
    can.publicShare = await mayPublicShare(actor, dashboard)
    return can
}

/**
 * The only session path into a published snapshot.
 * Draft view stays separate and owner-only for a personal dashboard.
 * A named reader must still be an active workspace member, and must still be on the publication.
 */
export async function readPublication(actor: DashboardActor, workspace: string, id: string): Promise<any> {
    const store = await loadStore()
    if (typeof store.accessRecord !== 'function') throw new AppError(404, 'Dashboard not found.')
    const meta = await store.accessRecord(id, workspace)
    if (!meta) throw new AppError(404, 'Dashboard not found.')
    const decision = await authorizeDashboard(
        actor,
        {
            id,
            workspace: meta.workspace || workspace,
            owner: meta.owner ?? null,
            visibility: meta.visibility || 'team',
            audience: !!meta.audience
        },
        'readPublication'
    )
    if (!decision.allowed) throw new AppError(decision.status, decision.message)
    const publication = await store.published(id, workspace)
    const definition = publication?.definition
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        throw new AppError(403, 'This account has no access to this publication.')
    }
    // Metadata can go stale while the publication loads. The loaded snapshot is the authority.
    const loaded = await authorizeDashboard(
        actor,
        {
            id,
            workspace: meta.workspace || workspace,
            owner: meta.owner ?? null,
            visibility: definition.visibility === 'personal' ? 'personal' : 'team',
            audience: !!definition.audience
        },
        'readPublication'
    )
    if (!loaded.allowed) throw new AppError(loaded.status, loaded.message)
    if (!definition.audience) return publication
    if (!actor.id) throw new AppError(403, 'This account has no access to this publication.')
    const members = await listActiveWorkspaceMembers(workspace)
    if (!members.some((member) => member.id === actor.id)) throw new AppError(403, 'This account has no access to this publication.')
    const { runtime } = await import('./index')
    const scoped = (await runtime()).readerPublication(publication, actor.id)
    if (!scoped) throw new AppError(403, 'This account has no access to this publication.')
    return scoped
}

export async function authorizeWorkspace(actor: DashboardActor | null, gate: WorkspaceGate): Promise<DashboardDecision> {
    if (!actor?.workspaceId) return deny(403, 'Forbidden')
    const access = await loadAccess(actor)
    if (actor.id !== null && inactive(access)) return deny(403, 'Forbidden')
    if (access.owner) return allow()
    const grants = access.permissions || []
    const personal = personalAccess(access)
    const allowed =
        gate === 'view'
            ? hasAny(grants, VIEW)
            : gate === 'edit'
            ? hasAny(grants, EDIT) || personal
            : gate === 'design'
            ? hasAny(grants, EDIT) || grants.includes(PERSONAL)
            : gate === 'refresh'
            ? hasAny(grants, EDIT) || personal
            : gate === 'review'
            ? hasAny(grants, REVIEW) || grants.includes(PERSONAL)
            : gate === 'publish'
            ? hasAny(grants, PUBLISH)
            : gate === 'share'
            ? hasAny(grants, SHARE)
            : gate === 'manage-access'
            ? grants.includes(MANAGE) || personal
            : gate === 'archive'
            ? hasAny(grants, PUBLISH) || grants.includes(MANAGE) || personal
            : gate === 'export'
            ? hasAny(grants, VIEW) && grants.includes('dashflows:export')
            : grants.includes('dashflows:author-sql')
    return allowed ? allow() : deny(403, 'Forbidden')
}

/** Team draft lists stay on the review grant set. Personal management does not open those drafts. */
export async function canReviewTeamDashboards(actor: DashboardActor | null): Promise<boolean> {
    if (!actor?.workspaceId) return false
    const access = await loadAccess(actor)
    if (actor.id !== null && inactive(access)) return false
    if (access.owner) return true
    return hasAny(access.permissions, REVIEW)
}

export function actorFrom(req: Request): DashboardActor {
    const workspaceId = typeof req.user?.activeWorkspaceId === 'string' ? req.user.activeWorkspaceId : ''
    const permissions = grantsOf(req.user?.permissions)
    if (req.user?.apiKeyId || !req.user?.id) return { id: null, workspaceId, permissions }
    return { id: String(req.user.id), workspaceId, permissions }
}

async function loadStore(): Promise<any> {
    const mod = await import('./index')
    return (await mod.runtime()).dashStore()
}

async function asHttpError(error: unknown): Promise<unknown> {
    if (error instanceof AppError) return error
    try {
        const { runtime } = await import('./index')
        const mod = await runtime()
        if (error instanceof mod.DashFlowError) {
            const status = (error as { status?: number }).status || 500
            return new AppError(status, (error as Error).message)
        }
    } catch {
        /* The store module failed to load; the original error still answers the request. */
    }
    return error
}

function rejected(decision: DashboardDecision): AppError | null {
    if (decision.allowed) return null
    return new AppError(decision.status, decision.message)
}

async function authorizeAny(actor: DashboardActor, dashboard: DashboardSubject, actions: DashboardAction[]): Promise<DashboardDecision> {
    let last = deny(403, 'Forbidden')
    for (const action of actions) {
        const decision = await authorizeDashboard(actor, dashboard, action)
        if (decision.allowed) return decision
        if (decision.status === 404) return decision
        last = decision
    }
    return last
}

/** Visibility and ownership for one saved dashboard, then the action policy. */
export async function enforceDashboardRecord(
    actor: DashboardActor,
    workspace: string,
    id: string,
    mode: DashboardRecordMode,
    publicShare = false
): Promise<void> {
    const store = await loadStore()
    if (typeof store.accessRecord !== 'function') throw new AppError(404, 'Dashboard not found.')
    const record = await store.accessRecord(id, workspace)
    if (!record) throw new AppError(404, 'Dashboard not found.')
    const subject: DashboardSubject = { ...record, workspace, publicShare: publicShare && mode === 'publish' }
    let decision: DashboardDecision
    if (mode === 'draft') {
        decision = isPersonal(subject)
            ? await authorizeDashboard(actor, subject, 'view')
            : await authorizeAny(actor, subject, ['edit', 'publish', 'manage-access'])
    } else if (mode === 'archive') {
        // Personal archive follows manage-access: the owner or an admin. Team archive stays on publish.
        decision = isPersonal(subject)
            ? await authorizeDashboard(actor, subject, 'manage-access')
            : await authorizeDashboard(actor, subject, 'publish')
    } else if (mode === 'status') {
        decision = await authorizeDashboard(actor, subject, actor.id === null ? 'view' : 'edit')
    } else if (mode === 'published') {
        decision = await authorizeDashboard(actor, subject, 'view')
    } else if (mode === 'manage') {
        decision = await authorizeDashboard(actor, subject, 'manage-access')
    } else if (mode === 'refresh') {
        decision = await authorizeDashboard(actor, subject, 'refresh')
    } else if (mode === 'publish') {
        decision = await authorizeDashboard(actor, subject, 'publish')
    } else {
        decision = await authorizeDashboard(actor, subject, 'edit')
    }
    const error = rejected(decision)
    if (error) throw error
}

async function activeMember(actor: DashboardActor): Promise<DashboardDecision> {
    if (!actor.workspaceId) return deny(403, 'Forbidden')
    if (actor.id === null) return allow()
    const access = await loadAccess(actor)
    if (inactive(access)) return deny(403, 'Forbidden')
    return allow()
}

/** Record routes decide from the saved dashboard. The workspace grant list is not a second policy. */
export function guardRecord(mode: DashboardRecordMode): RequestHandler {
    return (req, res, next) => {
        void (async () => {
            const actor = actorFrom(req)
            const member = rejected(await activeMember(actor))
            if (member) return next(member)
            if (req.params.id) {
                await enforceDashboardRecord(actor, actor.workspaceId, req.params.id, mode, req.body?.public === true)
            }
            next()
        })().catch(async (error) => next(await asHttpError(error)))
    }
}

/** List admission: reviewers and admins keep team rows; any personal-dashboard grant lists that member's own rows. */
export async function canListDashboards(actor: DashboardActor | null): Promise<boolean> {
    if (!actor?.workspaceId) return false
    const access = await loadAccess(actor)
    if (actor.id !== null && inactive(access)) return false
    if (access.owner || (await canReviewTeamDashboards(actor))) return true
    if (personalAccess(access)) return true
    return (await authorizeDashboard(actor, null, 'manage-access')).allowed
}

export function guardDashboard(gate: WorkspaceGate, record?: DashboardRecordMode): RequestHandler {
    return (req, res, next) => {
        void (async () => {
            const actor = actorFrom(req)
            const gateDecision = await authorizeWorkspace(actor, gate)
            const denied = rejected(gateDecision)
            if (denied) return next(denied)
            if (record && req.params.id) {
                const workspace = typeof req.user?.activeWorkspaceId === 'string' ? req.user.activeWorkspaceId : ''
                await enforceDashboardRecord(actor, workspace, req.params.id, record, req.body?.public === true)
            }
            next()
        })().catch(async (error) => next(await asHttpError(error)))
    }
}

/** Snapshot and draft reads call this on every response, including a repeat read of the same id. */
export async function recheckDashboardRead(
    actor: DashboardActor | null,
    workspace: string,
    row: { id?: string; owner?: string | null; visibility?: string | null; definition?: { visibility?: string } } | null | undefined,
    mode: 'draft' | 'published' | 'public' | 'refresh'
): Promise<void> {
    if (!row) return
    let owner = row.owner ?? null
    let visibility = row.definition?.visibility || row.visibility || null
    if (owner == null && row.id && mode !== 'public') {
        try {
            const store = await loadStore()
            if (typeof store.accessRecord === 'function') {
                const meta = await store.accessRecord(row.id, workspace)
                owner = meta.owner
                visibility = visibility || meta.visibility
            }
        } catch (error) {
            throw await asHttpError(error)
        }
    }
    const subject: DashboardSubject = {
        id: row.id,
        workspace,
        owner,
        visibility: visibility || 'team',
        publicLink: mode === 'public'
    }
    const decision =
        mode === 'draft' && !isPersonal(subject) && actor
            ? await authorizeAny(actor, subject, ['edit', 'publish', 'manage-access'])
            : await authorizeDashboard(actor, subject, mode === 'refresh' ? 'refresh' : 'view')
    const error = rejected(decision)
    if (error) throw error
}

/** True when the owner may still run a refresh. A missing owner is not an active member. */
export async function ownerMayRefresh(
    workspace: string,
    owner: string | null | undefined,
    definition?: { visibility?: string | null } | null
): Promise<boolean> {
    if (!owner) return false
    const decision = await authorizeDashboard(
        { id: owner, workspaceId: workspace },
        { workspace, owner, visibility: definition?.visibility || 'team' },
        'refresh'
    )
    return decision.allowed
}

export async function settleIfAuthorized(
    store: any,
    id: string,
    workspace: string,
    claim: any,
    snapshot: unknown,
    sourceLost = false
): Promise<any> {
    const allowed = !sourceLost && (await ownerMayRefresh(workspace, claim?.owner, claim?.definition))
    if (!allowed) return store.settle(id, workspace, claim, null, 'Refresh authority changed. Last good snapshot retained.')
    return store.settle(id, workspace, claim, snapshot, null)
}

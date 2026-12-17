import { randomUUID } from 'crypto'
import type { Request, RequestHandler } from 'express'
import type { DataSource } from 'typeorm'
import { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyCredential } from '../../database/entities/ApiKeyCredential'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { ChatFlow } from './resources'
import { Workspace } from '../../database/entities/identity'
import { resolveTeamAccess } from '../../identity/rbac'
import { dashFlowsEnabled } from '../dashflows/enabled'
import { authenticateRequest, callerToken } from './authorization'
import { bindCliCredential, CLI_SESSION_SERVICE, isCliToken } from './credentials'
import { accessData } from './data'
import { recheckOwner } from './draftWrite'
import { AccessKeyPolicyError, AccessKeyUnavailableError, AppError } from './errors'
import { serial } from './limiter'
import { audit } from './management'
import { operationPermissions, parseGrants, parsePolicy, ResourceGrant } from './policy'
import { checkCliTarget, cliProject, ProjectTarget } from './projects'
import { requireAccessRollout } from './rollout'

const duration = 8 * 60 * 60 * 1000
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const handle =
    (action: (req: Request, data: DataSource) => Promise<unknown>): RequestHandler =>
    (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store')
        void (async () => {
            try {
                requireAccessRollout()
            } catch (error) {
                if (!(error instanceof AppError) || error.statusCode !== 503) throw error
                res.status(503).json({ code: 'CLI_ENFORCEMENT_REQUIRED', message: 'CLI sign-in requires access-key enforcement.' })
                return
            }
            return action(req, await accessData())
        })().then(
            (result) => {
                if (!res.headersSent) res.json(result)
            },
            (error) => next(error instanceof AppError ? error : new AppError(503, 'CLI session service unavailable.'))
        )
    }
function actor(req: Request) {
    const user = req.user
    if (!user?.id || !user.activeWorkspaceId || user.apiKeyId || req.headers.authorization)
        throw new AppError(401, 'Sign in through the browser to approve CLI access.')
    return { userId: user.id, workspaceId: user.activeWorkspaceId }
}
async function workspaceName(data: DataSource, workspaceId: string) {
    const workspace = await data.getRepository(Workspace).findOneBy({ id: workspaceId })
    if (!workspace) throw new AppError(403, 'Workspace unavailable.')
    return workspace.name
}

export const cliOptions: RequestHandler = handle(async (req, data) => {
    const { userId, workspaceId } = actor(req)
    const name = await workspaceName(data, workspaceId)
    const access = await resolveTeamAccess(userId, workspaceId)
    const has = (permission: string) => access.owner || access.permissions?.includes(permission) === true
    const projects: { id: string; kind: string; name: string; canEdit: boolean }[] = []
    const unavailable: { kind: string; name: string }[] = []
    // Only disclose labels already visible to this user. Never return a linked name, ID or server error.
    async function offer(target: ProjectTarget, kind: string, name: string, canEdit: boolean) {
        if (target.workspaceId !== workspaceId) return
        const references = new Set<string>()
        try {
            await checkCliTarget(data, target, references)
        } catch (error) {
            if (!(error instanceof AccessKeyPolicyError || error instanceof AccessKeyUnavailableError)) throw error
            unavailable.push({ kind, name })
            return
        }
        if (references.size >= 500) unavailable.push({ kind, name })
        else projects.push({ id: target.id, kind, name, canEdit })
    }
    if (has('chatflows:view')) {
        // Canvas JSON can be large. Keep only one page in memory and never send it to the browser.
        const take = 25
        for (let skip = 0; ; skip += take) {
            const flows = await data.getRepository(ChatFlow).find({
                where: { workspaceId, apiAccessMode: 'private' },
                select: {
                    id: true,
                    name: true,
                    type: true,
                    isPublic: true,
                    cliUnpublished: true,
                    workspaceId: true,
                    apiAccessMode: true,
                    flowData: true
                },
                order: { id: 'ASC' },
                take,
                skip
            })
            for (const flow of flows) {
                if (!uuid.test(flow.id) || flow.isPublic || flow.cliUnpublished || (flow.type !== 'HARNESS' && flow.type !== 'CHATFLOW'))
                    continue
                await offer(flow, flow.type, flow.name, has('chatflows:update'))
            }
            if (flows.length < take) break
        }
        if (has('dashflows:design') && dashFlowsEnabled()) {
            const { runtime } = await import('../dashflows')
            const store = (await runtime()).dashStore()
            for (const row of await store.list(workspaceId)) {
                if (!uuid.test(row.id) || !row.definition?.harness || row.definition.harness.startsWith('upload:')) continue
                const publicToken = row.published ? (await store.get(row.id, workspaceId)).publicToken : null
                if (publicToken !== null) continue
                await offer(
                    { id: row.id, definition: row.definition, workspaceId, publicToken },
                    'DASHFLOW',
                    row.definition.title || row.id,
                    true
                )
            }
        }
    }
    const workspaces = req.user?.assignedWorkspaces?.map(({ id, name }) => ({ id, name })) || []
    if (!workspaces.some((w) => w.id === workspaceId)) workspaces.push({ id: workspaceId, name })
    return { userId, userEmail: req.user?.email, workspaceId, workspaceName: name, workspaces, projects, unavailable }
})

function selection(req: Request) {
    const { workspaceId, userId } = actor(req)
    const body = req.body
    if (!body || body.workspaceId !== workspaceId || body.userId !== userId)
        throw new AppError(409, 'Your account or workspace changed. Review the projects again.')
    const { projects, challenge, edit } = body
    if (
        typeof challenge !== 'string' ||
        !/^[0-9a-f]{64}$/.test(challenge) ||
        typeof edit !== 'boolean' ||
        Object.keys(body).some((k) => !['projects', 'challenge', 'edit', 'workspaceId', 'userId'].includes(k)) ||
        !Array.isArray(projects) ||
        !projects.length ||
        projects.length > 500
    )
        throw new AppError(400, 'Check the pairing code and select one or more projects.')
    const seen = new Set<string>()
    const targets: ResourceGrant[] = projects.map((project) => {
        if (
            !project ||
            typeof project.id !== 'string' ||
            !uuid.test(project.id) ||
            !['HARNESS', 'CHATFLOW', 'DASHFLOW'].includes(project.kind) ||
            Object.keys(project).some((k) => k !== 'kind' && k !== 'id') ||
            seen.has(project.kind + project.id)
        )
            throw new AppError(400, 'Invalid CLI project selection.')
        seen.add(project.kind + project.id)
        return { resourceId: project.id, resourceType: project.kind }
    })
    return { workspaceId, userId, challenge, targets, edit }
}

async function describe(data: DataSource, key: ApiKey, targets: ResourceGrant[]) {
    const references = new Set<string>()
    const projects = []
    for (const target of targets) {
        const name = await cliProject(data, key.workspaceId, target, references)
        if (references.size + targets.length > 500) throw new AppError(400, 'Too many dependencies. Select fewer projects.')
        projects.push({ id: target.resourceId, kind: target.resourceType, name })
    }
    return {
        references,
        session: {
            workspaceId: key.workspaceId,
            workspaceName: await workspaceName(data, key.workspaceId),
            expiresAt: new Date(key.expiresAt!).toISOString(),
            projects,
            scopes: key.accessPolicy!.scopes
        }
    }
}

// The browser chooses projects, never permissions, workspace-wide grants, run authority, or a TTL.
export const cliApprove: RequestHandler = handle(async (req, data) => {
    const { workspaceId, userId, challenge, targets, edit } = selection(req)
    const accessPolicy = parsePolicy({ service: CLI_SESSION_SERVICE, scopes: edit ? ['project:read', 'project:write'] : ['project:read'] })
    const permissions = [...new Set(targets.flatMap((t) => accessPolicy.scopes.flatMap((s) => operationPermissions(s, t))))]
    const access = await resolveTeamAccess(userId, workspaceId)
    if (!access.owner && !permissions.every((p) => access.permissions?.includes(p)))
        throw new AppError(403, 'Check your current workspace permissions.')
    const key = data.getRepository(ApiKey).create({
        id: randomUUID(),
        keyName: 'CLI session',
        workspaceId,
        ownerUserId: userId,
        apiKey: '',
        apiSecret: '',
        permissions,
        accessPolicy,
        expiresAt: new Date(Date.now() + duration),
        harnesses: []
    })
    const { references, session } = await describe(data, key, targets)
    const grants = parseGrants([...targets, ...Array.from(references, (resourceId) => ({ resourceType: 'HARNESS_REF', resourceId }))])
    try {
        await serial(() =>
            data.transaction(async (manager) => {
                await recheckOwner(manager, key, permissions)
                await manager.getRepository(ApiKey).save(key)
                await bindCliCredential(manager, key, challenge)
                await manager.getRepository(ApiKeyResource).save(grants.map((g) => ({ principalId: key.id, ...g })))
            })
        )
    } catch (error) {
        if (['23505', 'ER_DUP_ENTRY', 'SQLITE_CONSTRAINT'].includes((error as { code?: string }).code || ''))
            throw new AppError(409, 'Pairing already used. Start a new login.')
        throw error
    }
    await audit(req, key, 'CLI session authorized', { projects: targets, edit })
    return session
})

async function current(req: Request) {
    const key = isCliToken(callerToken(req)) && (await authenticateRequest(req))
    if (!key || key.accessPolicy?.service !== CLI_SESSION_SERVICE || !key.ownerUserId || !key.expiresAt)
        throw new AppError(401, 'CLI session unavailable.')
    return key
}

export const cliSession: RequestHandler = handle(async (req, data) => {
    const key = await current(req)
    const grants = parseGrants(await data.getRepository(ApiKeyResource).findBy({ principalId: key.id }))
    const targets = grants.filter((g) => g.resourceType !== 'HARNESS_REF')
    if (
        !targets.length ||
        !targets.every((t) => key.accessPolicy!.scopes.every((s) => operationPermissions(s, t).every((p) => key.permissions.includes(p))))
    )
        throw new AppError(403, 'Your project permissions changed. Sign in again.')
    const { references, session } = await describe(data, key, targets)
    for (const id of references) {
        if (!grants.some((g) => g.resourceType === 'HARNESS_REF' && g.resourceId === id))
            throw new AppError(403, 'A Harness reference changed. Sign in again.')
    }
    return session
})

export const cliLogout: RequestHandler = handle(async (req, data) => {
    const key = await current(req)
    const now = new Date()
    await serial(() =>
        data.transaction(async (manager) => {
            await manager
                .getRepository(ApiKey)
                .update({ id: key.id, workspaceId: key.workspaceId, ownerUserId: key.ownerUserId! }, { disabledAt: now })
            await manager.getRepository(ApiKeyCredential).update({ principalId: key.id }, { revokedAt: now })
        })
    )
    await audit(req, key, 'CLI session revoked')
    return { revoked: true }
})

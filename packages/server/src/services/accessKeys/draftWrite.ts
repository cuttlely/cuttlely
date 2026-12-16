import type { Request } from 'express'
import { DataSource, EntityManager, IsNull, MoreThanOrEqual } from 'typeorm'
import { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyCredential } from '../../database/entities/ApiKeyCredential'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import { Workspace, Organization, User, OrganizationUser, WorkspaceUser, Role } from '../../database/entities/identity'
import { resolveTeamAccess } from '../../identity/rbac'
import { bearerApiKey } from '../../utils/apiKey'
import { accessContext } from './authorization'
import { credentialActive, findCredential, principalActive } from './credentials'
import { CreatorBinding, creatorBinding } from './creators'
import { AccessKeyAuthenticationError, AccessKeyPolicyError, AccessKeyUnavailableError } from './errors'
import { authoringConflict, callerPolicyAllows, OPERATIONS, readPolicy } from './policy'
import { accessRollout } from './rollout'

type ContributorOperation = 'flow:create' | 'draft:write' | 'draft:check'
type AuthoringOperation = ContributorOperation | 'draft:publish'

export function recheckDraftWrite(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
    return recheckDraftOperation(req, manager, 'draft:write', flow)
}

export function recheckDraftCheck(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
    return recheckDraftOperation(req, manager, 'draft:check', flow)
}

export function recheckDraftPublish(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
    return recheckDraftOperation(req, manager, 'draft:publish', flow)
}

export async function recheckDraftCreate(req: Request, manager: EntityManager): Promise<CreatorBinding> {
    const principalId = await recheckDraftOperation(req, manager, 'flow:create')
    return creatorBinding(accessContext(req)!.key.workspaceId, principalId)
}

export function lockRows(manager: EntityManager): boolean {
    return !!manager.queryRunner?.isTransactionActive && ['postgres', 'mysql', 'mariadb'].includes(manager.connection.options.type)
}

export function deny(error: unknown): never {
    if (error instanceof AccessKeyAuthenticationError || error instanceof AccessKeyPolicyError) throw error
    throw new AccessKeyUnavailableError()
}

/** Re-read the credential and the original owner on the connection committing the change. */
export async function currentCredential(req: Request, manager: EntityManager, admitted: ApiKey) {
    const current = await findCredential(manager, bearerApiKey(req.headers.authorization), lockRows(manager))
    if (
        !current ||
        current.key.id !== admitted.id ||
        current.key.workspaceId !== admitted.workspaceId ||
        current.key.ownerUserId !== admitted.ownerUserId ||
        current.key.ownerUserId !== req.user?.apiKeyOwnerUserId
    )
        throw new AccessKeyAuthenticationError()
    return current
}

/** Recheck every save and check dispatch using the current manager, without charging a second request. */
async function recheckDraftOperation(
    req: Request,
    manager: EntityManager,
    operation: AuthoringOperation,
    flow?: ChatFlow
): Promise<string> {
    const context = accessContext(req)
    const admission = context?.routeAdmission
    if (
        !context ||
        !context.admitted.has('charged') ||
        req.user?.id ||
        req.user?.apiKeyId !== context.key.id ||
        req.user.activeWorkspaceId !== context.key.workspaceId ||
        admission?.workspaceId !== context.key.workspaceId ||
        admission.operation !== operation ||
        (operation === 'flow:create'
            ? flow || admission.resource
            : !flow || admission.resource?.resourceType !== 'AGENTFLOW' || admission.resource.resourceId !== flow.id)
    )
        throw new AccessKeyAuthenticationError()
    try {
        const { key, credential } = await currentCredential(req, manager, context.key)
        await currentAuthority(manager, key, operation, flow, req)
        if (!credentialActive(credential)) throw new AccessKeyAuthenticationError()
        return key.id
    } catch (error) {
        deny(error)
    }
}

/** A membership or role change must serialize with the PostgreSQL authoring commit.
 * Lock the exact identity rows before resolving RBAC. An organization owner may have
 * no team row, but a new, unlocked team row must never grant authority mid-transaction.
 */
async function lockOwner(manager: EntityManager, workspaceId: string, userId: string): Promise<boolean> {
    if (!manager.queryRunner?.isTransactionActive) throw new AccessKeyUnavailableError()
    const lock = { mode: 'pessimistic_read' as const }
    const user = await manager.getRepository(User).findOne({ select: { status: true }, where: { id: userId }, lock })
    if (user?.status?.toLowerCase() !== 'active') throw new AccessKeyAuthenticationError()
    const workspace = await manager.getRepository(Workspace).findOne({ select: { organizationId: true }, where: { id: workspaceId }, lock })
    const organizationId = workspace?.organizationId
    if (
        !organizationId ||
        !(await manager.getRepository(Organization).findOne({ select: { id: true }, where: { id: organizationId }, lock }))
    )
        throw new AccessKeyAuthenticationError()
    const org = await manager.getRepository(OrganizationUser).findOne({ select: { roleId: true }, where: { organizationId, userId }, lock })
    if (!org?.roleId) throw new AccessKeyAuthenticationError()
    const team = await manager.getRepository(WorkspaceUser).findOne({ select: { roleId: true }, where: { workspaceId, userId }, lock })
    const roles = new Set([org.roleId])
    if (team?.roleId) roles.add(team.roleId)
    for (const id of [...roles].sort()) {
        if (!(await manager.getRepository(Role).findOne({ select: { id: true }, where: { id }, lock })))
            throw new AccessKeyAuthenticationError()
    }
    return !!team?.roleId
}

async function currentAuthority(manager: EntityManager, key: ApiKey, operation: AuthoringOperation, flow?: ChatFlow, req?: Request) {
    const permissions = OPERATIONS[operation]
    const policy = readPolicy(key.accessPolicy)
    if (
        !key.ownerUserId ||
        policy.legacy ||
        policy.allResources ||
        authoringConflict(policy) ||
        !policy.scopes.includes(operation) ||
        !Array.isArray(key.permissions) ||
        !permissions.every((permission) => key.permissions.includes(permission)) ||
        (req && !callerPolicyAllows(policy, req.headers.origin, req.ip || ''))
    )
        throw new AccessKeyPolicyError('The current key policy does not allow this draft operation.')
    if (flow) {
        if (flow.workspaceId !== key.workspaceId) throw new AccessKeyAuthenticationError()
        if (flow.type !== 'AGENTFLOW' || flow.apiAccessMode !== 'private' || flow.isPublic)
            throw new AccessKeyPolicyError('Draft operations require a private Agentflow.')
        const grants = manager.getRepository(ApiKeyResource)
        const where = { principalId: key.id, resourceType: 'AGENTFLOW', resourceId: flow.id }
        const grant = lockRows(manager)
            ? await grants.findOne({ where, lock: { mode: 'pessimistic_read' } })
            : await grants.findOneBy(where)
        if (!grant) throw new AccessKeyPolicyError('An explicit Agentflow grant is required for this draft operation.')
    }
    await recheckOwner(manager, key, permissions)
}

export async function recheckOwner(manager: EntityManager, key: ApiKey, permissions: readonly string[]) {
    if (!key.ownerUserId) throw new AccessKeyAuthenticationError()
    let teamLocked = true
    if (manager.connection.options.type === 'postgres') teamLocked = await lockOwner(manager, key.workspaceId, key.ownerUserId)
    else {
        const workspace = await manager.getRepository(Workspace).findOneBy({ id: key.workspaceId })
        if (!workspace || !(await manager.getRepository(Organization).findOneBy({ id: workspace.organizationId })))
            throw new AccessKeyAuthenticationError()
    }
    // Use the standard team/owner decision on this same connection, including inside the flow transaction.
    const source: DataSource = Object.create(manager.connection, { query: { value: manager.query.bind(manager) } })
    const access = await resolveTeamAccess(key.ownerUserId, key.workspaceId, source)
    if (!access.owner && (!teamLocked || !permissions.every((permission) => access.permissions?.includes(permission))))
        throw new AccessKeyPolicyError(`The key owner needs ${permissions.join(' and ')} in this workspace.`)
    if (accessRollout() !== 'on' || !principalActive(key)) throw new AccessKeyAuthenticationError()
}

/** A durable receipt belongs to a principal, not a bearer. Rotation is allowed, revocation is not. */
export async function recheckDraftContributor(
    manager: EntityManager,
    flow: ChatFlow,
    principalId: string,
    operation: ContributorOperation,
    publisherId: string,
    approved?: Pick<CreatorBinding, 'datasetId' | 'evaluatorId'>
): Promise<void> {
    if (!principalId || !publisherId || publisherId === principalId || !flow?.workspaceId || !flow.id)
        throw new AccessKeyPolicyError('Publication requires an independent release key and current draft contributors.')
    try {
        const { key, credential } = await activeContributor(manager, flow.workspaceId, principalId)
        await currentAuthority(manager, key, operation, flow)
        if (!credentialActive(credential)) throw new AccessKeyPolicyError('Draft contributor access is no longer active.')
        if (operation === 'flow:create') {
            const binding = creatorBinding(flow.workspaceId, principalId)
            if (binding.datasetId !== approved?.datasetId || binding.evaluatorId !== approved?.evaluatorId)
                throw new AccessKeyPolicyError('Creator verification settings have changed.')
        }
    } catch (error) {
        deny(error)
    }
}

export async function activeContributor(manager: EntityManager, workspaceId: string, principalId: string) {
    const lock = lockRows(manager) ? { mode: 'pessimistic_read' as const } : undefined
    const active = { principalId, revokedAt: IsNull() }
    const credential = await manager.getRepository(ApiKeyCredential).findOne({
        select: { principalId: true, expiresAt: true, revokedAt: true },
        where: [
            { ...active, expiresAt: IsNull() },
            { ...active, expiresAt: MoreThanOrEqual(new Date()) }
        ],
        lock
    })
    const key = await manager.getRepository(ApiKey).findOne({ where: { id: principalId, workspaceId }, lock })
    if (!credential || !key || !principalActive(key)) throw new AccessKeyPolicyError('Draft contributor access is no longer active.')
    return { key, credential }
}

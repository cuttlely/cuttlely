import type { Request } from 'express'
import type { DataSource, EntityManager } from 'typeorm'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import { Workspace, Organization } from '../../database/entities/identity'
import { resolveTeamAccess } from '../../identity/rbac'
import { bearerApiKey } from '../../utils/apiKey'
import { accessContext } from './authorization'
import { credentialActive, findCredential, principalActive } from './credentials'
import { AccessKeyAuthenticationError, AccessKeyPolicyError, AccessKeyUnavailableError } from './errors'
import { callerPolicyAllows, OPERATIONS, readPolicy } from './policy'
import { accessRollout } from './rollout'

export function recheckDraftWrite(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
    return recheckDraftOperation(req, manager, flow, 'draft:write')
}

export function recheckDraftCheck(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
    return recheckDraftOperation(req, manager, flow, 'draft:check')
}

/** Recheck every save and check dispatch using the current manager, without charging a second request. */
async function recheckDraftOperation(
    req: Request,
    manager: EntityManager,
    flow: ChatFlow,
    operation: 'draft:write' | 'draft:check'
): Promise<string> {
    const permissions = OPERATIONS[operation]
    const context = accessContext(req)
    const admission = context?.routeAdmission
    if (
        !context ||
        !context.admitted.has('charged') ||
        req.user?.id ||
        req.user?.apiKeyId !== context.key.id ||
        req.user.activeWorkspaceId !== flow.workspaceId ||
        context.key.workspaceId !== flow.workspaceId ||
        admission?.workspaceId !== flow.workspaceId ||
        admission.operation !== operation ||
        admission.resource?.resourceType !== 'AGENTFLOW' ||
        admission.resource.resourceId !== flow.id
    )
        throw new AccessKeyAuthenticationError()
    if (flow.type !== 'AGENTFLOW' || flow.apiAccessMode !== 'private' || flow.isPublic)
        throw new AccessKeyPolicyError('Draft operations require a private Agentflow.')
    try {
        const lock =
            !!manager.queryRunner?.isTransactionActive && ['postgres', 'mysql', 'mariadb'].includes(manager.connection.options.type)
        const current = await findCredential(manager, bearerApiKey(req.headers.authorization), lock)
        if (!current) throw new AccessKeyAuthenticationError()
        const { key, credential } = current
        if (
            key.id !== context.key.id ||
            key.workspaceId !== flow.workspaceId ||
            !key.ownerUserId ||
            key.ownerUserId !== context.key.ownerUserId ||
            key.ownerUserId !== req.user.apiKeyOwnerUserId
        )
            throw new AccessKeyAuthenticationError()
        const policy = readPolicy(key.accessPolicy)
        if (
            policy.legacy ||
            policy.allResources ||
            !policy.scopes.includes(operation) ||
            !Array.isArray(key.permissions) ||
            !permissions.every((permission) => key.permissions.includes(permission)) ||
            !callerPolicyAllows(policy, req.headers.origin, req.ip || '')
        )
            throw new AccessKeyPolicyError('The current key policy does not allow this draft operation.')
        const grants = manager.getRepository(ApiKeyResource)
        const where = { principalId: key.id, resourceType: 'AGENTFLOW', resourceId: flow.id }
        const grant = lock ? await grants.findOne({ where, lock: { mode: 'pessimistic_read' } }) : await grants.findOneBy(where)
        if (!grant) throw new AccessKeyPolicyError('An explicit Agentflow grant is required for this draft operation.')
        const workspace = await manager.getRepository(Workspace).findOneBy({ id: flow.workspaceId })
        if (!workspace || !(await manager.getRepository(Organization).findOneBy({ id: workspace.organizationId })))
            throw new AccessKeyAuthenticationError()
        // Use the standard team/owner decision on this same connection, including inside the flow transaction.
        const source: DataSource = Object.create(manager.connection, { query: { value: manager.query.bind(manager) } })
        const access = await resolveTeamAccess(key.ownerUserId, flow.workspaceId, source)
        if (!access.owner && !permissions.every((permission) => access.permissions?.includes(permission)))
            throw new AccessKeyPolicyError(`The key owner needs ${permissions.join(' and ')} in this workspace.`)
        if (accessRollout() !== 'on' || !principalActive(key) || !credentialActive(credential)) throw new AccessKeyAuthenticationError()
        return key.id
    } catch (error) {
        if (error instanceof AccessKeyAuthenticationError || error instanceof AccessKeyPolicyError) throw error
        throw new AccessKeyUnavailableError()
    }
}

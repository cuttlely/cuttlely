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
import { callerPolicyAllows, readPolicy } from './policy'
import { accessRollout } from './rollout'

/** Recheck the admitted operation against the locked flow, without charging a second request. */
export async function recheckDraftWrite(req: Request, manager: EntityManager, flow: ChatFlow): Promise<string> {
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
        admission.operation !== 'draft:write' ||
        admission.resource?.resourceType !== 'AGENTFLOW' ||
        admission.resource.resourceId !== flow.id
    )
        throw new AccessKeyAuthenticationError()
    if (flow.type !== 'AGENTFLOW' || flow.apiAccessMode !== 'private' || flow.isPublic)
        throw new AccessKeyPolicyError('Draft authoring requires a private Agentflow.')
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
            !policy.scopes.includes('draft:write') ||
            !Array.isArray(key.permissions) ||
            !key.permissions.includes('agentflows:update') ||
            !callerPolicyAllows(policy, req.headers.origin, req.ip || '')
        )
            throw new AccessKeyPolicyError('The current key policy does not allow draft authoring.')
        const grants = manager.getRepository(ApiKeyResource)
        const where = { principalId: key.id, resourceType: 'AGENTFLOW', resourceId: flow.id }
        const grant = lock ? await grants.findOne({ where, lock: { mode: 'pessimistic_read' } }) : await grants.findOneBy(where)
        if (!grant) throw new AccessKeyPolicyError('An explicit Agentflow grant is required for draft authoring.')
        const workspace = await manager.getRepository(Workspace).findOneBy({ id: flow.workspaceId })
        if (!workspace || !(await manager.getRepository(Organization).findOneBy({ id: workspace.organizationId })))
            throw new AccessKeyAuthenticationError()
        // Use the standard team/owner decision on this same connection, including inside the flow transaction.
        const source: DataSource = Object.create(manager.connection, { query: { value: manager.query.bind(manager) } })
        const access = await resolveTeamAccess(key.ownerUserId, flow.workspaceId, source)
        if (!access.owner && !access.permissions?.includes('agentflows:update'))
            throw new AccessKeyPolicyError('The key owner needs agentflows:update in this workspace.')
        if (accessRollout() !== 'on' || !principalActive(key) || !credentialActive(credential)) throw new AccessKeyAuthenticationError()
        return key.id
    } catch (error) {
        if (error instanceof AccessKeyAuthenticationError || error instanceof AccessKeyPolicyError) throw error
        throw new AccessKeyUnavailableError()
    }
}

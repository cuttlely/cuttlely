import type { Request } from 'express'
import type { DataSource, EntityManager } from 'typeorm'
import type { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { dashFlowsEnabled } from '../dashflows/enabled'
import { accessContext } from './authorization'
import { credentialActive } from './credentials'
import { activeContributor, currentCredential, deny, lockRows, recheckOwner } from './draftWrite'
import { AccessKeyAuthenticationError, AccessKeyPolicyError } from './errors'
import {
    authoringConflict,
    callerPolicyAllows,
    operationAppliesTo,
    operationPermissions,
    ProjectOperation,
    readPolicy,
    ResourceGrant
} from './policy'
import { ChatFlow, resolveHarnessFlow } from './resources'

// Workspace is the server-side store partition, never a value from the submitted design.
export type ProjectTarget =
    | ChatFlow
    | {
          id: string
          workspaceId: string
          definition: { visibility?: string; harness: string }
          publicToken: string | null
      }

const id = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const targetPath = new RegExp('^/projects/(chatflow|harness|dashflow)/(' + id + ')/(.+)$')
const statusPath = new RegExp('^checks/' + id + '$')

export function projectRoute(method: string, path: string): { operation: ProjectOperation; resource: ResourceGrant } {
    const match = targetPath.exec(path)
    if (match) {
        const [, kind, resourceId, action] = match
        const resource: ResourceGrant = {
            resourceType: kind === 'dashflow' ? 'DASHFLOW' : kind === 'harness' ? 'HARNESS' : 'CHATFLOW',
            resourceId
        }
        if ((method === 'GET' && ['discovery', 'state'].includes(action)) || (method === 'POST' && action === 'plan'))
            return { operation: 'project:read', resource }
        if (method === 'PUT' && action === 'draft') return { operation: 'project:write', resource }
        if ((method === 'POST' && action === 'checks') || (method === 'GET' && statusPath.test(action)))
            return { operation: 'project:check', resource }
        if (method === 'POST' && action === 'publish') return { operation: 'project:publish', resource }
        if (method === 'GET' && kind === 'harness' && action.startsWith('trace/') && /^run_[a-z0-9-]{8,80}$/i.test(action.slice(6)))
            return { operation: 'project:trace', resource }
    }
    throw new AccessKeyPolicyError('Use a supported project endpoint with a specific target ID.')
}

function resourceFor(target: ProjectTarget): ResourceGrant {
    if ('definition' in target) {
        if (
            !dashFlowsEnabled() ||
            target.publicToken !== null ||
            !target.definition?.harness ||
            target.definition.harness.startsWith('upload:') ||
            (target.definition.visibility !== undefined && target.definition.visibility !== 'team')
        )
            throw new AccessKeyPolicyError('Project access requires a team dashboard without a public link.')
        return { resourceType: 'DASHFLOW', resourceId: target.id }
    }
    if (
        (target.type !== 'HARNESS' && target.type !== 'CHATFLOW') ||
        target.apiAccessMode !== 'private' ||
        target.isPublic ||
        target.cliUnpublished
    )
        throw new AccessKeyPolicyError('Project access requires an existing private Chatflow or Harness.')
    return { resourceType: target.type, resourceId: target.id }
}

async function namesFor(flow: ChatFlow) {
    try {
        const canvas = JSON.parse(flow.flowData)
        if (!canvas || typeof canvas !== 'object' || Array.isArray(canvas)) throw new Error()
        const { referencedHarnessNames } = await import('../harnesses/apiAccess')
        return referencedHarnessNames(flow.flowData)
    } catch {
        throw new AccessKeyPolicyError('The saved project references could not be checked.')
    }
}

async function grant(data: DataSource | EntityManager, principalId: string, resource: ResourceGrant, locked: boolean) {
    const where = { principalId, ...resource }
    const grants = data.getRepository(ApiKeyResource)
    const row = locked ? await grants.findOne({ where, lock: { mode: 'pessimistic_read' } }) : await grants.findOneBy(where)
    if (!row)
        throw new AccessKeyPolicyError(
            resource.resourceType === 'HARNESS_REF'
                ? 'Add an explicit Harness reference grant for each backing Harness.'
                : 'The project grant is no longer available.'
        )
}

// A dependency grant pins the actual runtime canvas ID. It cannot be used as a
// first-class Harness target or to run arbitrary questions through that Harness.
async function dependencies(target: ProjectTarget, principalId: string, data: DataSource, manager?: EntityManager) {
    const ids = new Map<string, string>()
    const locked = !!manager && lockRows(manager)
    const names = new Set('definition' in target ? [target.definition.harness] : await namesFor(target))
    if (!('definition' in target) && target.type === 'HARNESS') ids.set(target.name, target.id)
    for (const name of names) {
        if (ids.has(name)) continue
        if (names.size > 500) throw new AccessKeyPolicyError('Too many Harness dependencies.')
        const resolved = await resolveHarnessFlow(name, target.workspaceId, data)
        if (!resolved || resolved.workspaceId !== target.workspaceId || resolved.name !== name)
            throw new AccessKeyPolicyError('A referenced Harness is unavailable.')
        const flow = locked
            ? await manager.getRepository(ChatFlow).findOne({
                  where: { id: resolved.id, type: 'HARNESS', workspaceId: target.workspaceId, name },
                  lock: { mode: 'pessimistic_read' }
              })
            : resolved
        if (!flow || resourceFor(flow).resourceType !== 'HARNESS') throw new AccessKeyPolicyError('A referenced Harness is unavailable.')
        await grant(manager || data, principalId, { resourceType: 'HARNESS_REF', resourceId: flow.id }, locked)
        ids.set(name, flow.id)
        for (const next of await namesFor(flow)) names.add(next)
    }
    return Object.fromEntries(ids)
}

export async function projectAdmission(data: DataSource, key: ApiKey, resource: ResourceGrant) {
    const workspaceId = key.workspaceId
    const id = resource.resourceId
    let target: ProjectTarget | null
    if (resource.resourceType === 'DASHFLOW') {
        if (!dashFlowsEnabled()) throw new AccessKeyPolicyError('Dashflows is disabled.')
        const { runtime } = await import('../dashflows')
        const mod = await runtime()
        try {
            target = { ...(await mod.dashStore().get(id, workspaceId)), workspaceId }
        } catch (error) {
            if (error instanceof mod.DashFlowError && (error as any).status === 404)
                throw new AccessKeyPolicyError('The dashboard is unavailable.')
            throw error
        }
    } else target = await data.getRepository(ChatFlow).findOneBy({ id, workspaceId })
    if (!target || target.workspaceId !== workspaceId || target.id !== id || resourceFor(target).resourceType !== resource.resourceType)
        throw new AccessKeyPolicyError('Check the project kind and target ID.')
    return dependencies(target, key.id, data)
}

async function authority(manager: EntityManager, key: ApiKey, operation: ProjectOperation, target: ProjectTarget, req?: Request) {
    const resource = resourceFor(target)
    const policy = readPolicy(key.accessPolicy)
    const permissions = operationPermissions(operation, resource)
    if (
        !manager.queryRunner?.isTransactionActive ||
        !key.ownerUserId ||
        key.workspaceId !== target.workspaceId ||
        policy.legacy ||
        policy.allResources ||
        authoringConflict(policy) ||
        !policy.scopes.includes(operation) ||
        !operationAppliesTo(operation, resource) ||
        !permissions.every((p) => key.permissions.includes(p)) ||
        (req && !callerPolicyAllows(policy, req.headers.origin, req.ip || ''))
    )
        throw new AccessKeyPolicyError('The current key policy does not allow this project operation.')
    await grant(manager, key.id, resource, lockRows(manager))
    const data: DataSource = Object.create(manager.connection, {
        manager: { value: manager },
        query: { value: manager.query.bind(manager) },
        getRepository: { value: manager.getRepository.bind(manager) }
    })
    const ids = await dependencies(target, key.id, data, manager)
    if (req) {
        const expected = accessContext(req)?.routeAdmission?.harnessIds || {}
        if (Object.keys(expected).length !== Object.keys(ids).length || Object.entries(ids).some(([name, id]) => expected[name] !== id))
            throw new AccessKeyPolicyError('The referenced Harness changed. Plan the project again.')
    }
    await recheckOwner(manager, key, permissions)
}

/** Call after charging admission and locking the target, within the same transaction as the read or change. */
export async function recheckProject(
    req: Request,
    manager: EntityManager,
    operation: ProjectOperation,
    target: ProjectTarget
): Promise<string> {
    const context = accessContext(req)
    const admission = context?.routeAdmission
    if (
        !context?.admitted.has('charged') ||
        req.user?.id ||
        req.user?.apiKeyId !== context.key.id ||
        req.user.activeWorkspaceId !== context.key.workspaceId ||
        admission?.workspaceId !== context.key.workspaceId ||
        admission.operation !== operation ||
        admission.resource?.resourceId !== target.id ||
        admission.resource.resourceType !== resourceFor(target).resourceType
    )
        throw new AccessKeyAuthenticationError()
    try {
        const current = await currentCredential(req, manager, context.key)
        await authority(manager, current.key, operation, target, req)
        if (!credentialActive(current.credential)) throw new AccessKeyAuthenticationError()
        return current.key.id
    } catch (error) {
        deny(error)
    }
}

/** Approval remains usable after rotation only while all original contributor grants and owner rights are current. */
export async function recheckProjectContributor(
    manager: EntityManager,
    target: ProjectTarget,
    principalId: string,
    operation: 'project:write' | 'project:check',
    publisherId: string
): Promise<void> {
    if (!principalId || !publisherId || principalId === publisherId || !target.workspaceId || !target.id)
        throw new AccessKeyPolicyError('Project publication requires an independent release key and active contributors.')
    try {
        const { key, credential } = await activeContributor(manager, target.workspaceId, principalId)
        await authority(manager, key, operation, target)
        if (!credentialActive(credential)) throw new AccessKeyPolicyError('Project contributor access is no longer active.')
    } catch (error) {
        deny(error)
    }
}

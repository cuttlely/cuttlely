import type { Request } from 'express'
import type { DataSource, EntityManager } from 'typeorm'
import type { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyResource } from '../../database/entities/ApiKeyResource'
import { dashFlowsEnabled } from '../dashflows/enabled'
import { accessContext } from './authorization'
import { credentialActive } from './credentials'
import { activeContributor, currentCredential, deny, lockRows, recheckOwner } from './draftWrite'
import { AccessKeyAuthenticationError, AccessKeyPolicyError, AppError } from './errors'
import {
    authoringConflict,
    callerPolicyAllows,
    creatorTarget,
    isProjectCreation,
    ProjectCreation,
    operationAppliesTo,
    operationPermissions,
    parseGrants,
    ProjectOperation,
    readPolicy,
    ResourceGrant
} from './policy'
import { ChatFlow, CliFlowRequest, markedProjectShell, resolveHarnessFlow } from './resources'

function denyProject(error: unknown): never {
    // Missing operator approval is an actionable policy refusal, not a transient store error.
    if (error instanceof AppError && error.statusCode === 403 && error.code === 'project_creation_policy') throw error
    deny(error)
}

// Workspace is the server-side store partition, never a value from the submitted design.
export type ProjectTarget =
    | ChatFlow
    | {
          id: string
          workspaceId: string
          definition: { visibility?: string; harness: string; title?: string }
          publicToken: string | null
      }

const id = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const targetPath = new RegExp('^/projects/(chatflow|harness|dashflow)/(' + id + ')/(.+)$')
const statusPath = new RegExp('^checks/' + id + '$')

function creationScope(kind: string): ProjectCreation {
    if (kind !== 'chatflow' && kind !== 'harness' && kind !== 'dashflow') throw new AccessKeyPolicyError('Choose a supported project kind.')
    return `project:create:${kind}`
}
export function projectRoute(method: string, path: string): { operation: ProjectOperation; resource?: ResourceGrant } {
    const creation = /^\/projects\/(chatflow|harness|dashflow)\/(create|catalog)$/.exec(path)
    if (creation && method === (creation[2] === 'create' ? 'POST' : 'GET')) return { operation: creationScope(creation[1]) }
    const match = targetPath.exec(path)
    if (match) {
        const [, kind, resourceId, action] = match
        const resource: ResourceGrant = {
            resourceType: kind === 'dashflow' ? 'DASHFLOW' : kind === 'harness' ? 'HARNESS' : 'CHATFLOW',
            resourceId
        }
        if ((method === 'GET' && ['discovery', 'state'].includes(action)) || (method === 'POST' && action === 'plan'))
            return { operation: 'project:read', resource }
        if (kind === 'harness') {
            if ((method === 'GET' && action === 'contract') || (method === 'POST' && action === 'contract/diff'))
                return { operation: 'project:contract:read', resource }
            if (method === 'PUT' && action === 'contract/draft') return { operation: 'project:contract:write', resource }
        }
        if (method === 'PUT' && action === 'draft') return { operation: 'project:write', resource }
        if ((method === 'POST' && action === 'checks') || (method === 'GET' && statusPath.test(action)))
            return { operation: 'project:check', resource }
        if (method === 'POST' && action === 'publish') return { operation: 'project:publish', resource }
        if (kind === 'dashflow' && method === 'GET' && action === 'lifecycle') return { operation: 'project:read', resource }
        if (kind === 'dashflow' && method === 'POST' && action === 'archive') return { operation: 'project:publish', resource }
        if (method === 'GET' && kind === 'harness' && action.startsWith('trace/') && /^run_[a-z0-9-]{8,80}$/i.test(action.slice(6)))
            return { operation: 'project:trace', resource }
    }
    const remove = new RegExp('^/projects/dashflow/(' + id + ')$').exec(path)
    if (method === 'DELETE' && remove) return { operation: 'project:delete', resource: { resourceType: 'DASHFLOW', resourceId: remove[1] } }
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
    if ((target.type !== 'HARNESS' && target.type !== 'CHATFLOW') || target.apiAccessMode !== 'private' || target.isPublic)
        throw new AccessKeyPolicyError('Project access requires an existing private Chatflow or Harness.')
    return { resourceType: target.type, resourceId: target.id }
}

// Until first publication the empty Live canvas cannot authorize any reference.
// Recheck the immutable marker and the operator's policy at admission and again under lock.
async function dependencySource(data: DataSource | EntityManager, target: ProjectTarget, locked = false): Promise<ProjectTarget> {
    if ('definition' in target || !target.cliUnpublished) return target
    const marker = await markedProjectShell(data, target, locked)
    if (!marker || (target.type !== 'CHATFLOW' && target.type !== 'HARNESS'))
        throw new AccessKeyPolicyError('This unpublished project is not available.')
    const { projectCreationPolicy } = await import('../flow-drafts/projectPolicy')
    const policy = await projectCreationPolicy(target.workspaceId, marker.principalId, target.type)
    if (marker.policyHash !== policy.policyHash) throw new AccessKeyPolicyError('The approved creation policy changed.')
    return { ...target, flowData: JSON.stringify({ nodes: policy.nodes, edges: [] }) }
}

async function namesFor(flow: Pick<ChatFlow, 'flowData'>) {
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
async function resolveDependencies(
    target: ProjectTarget,
    reference: (grant: ResourceGrant) => Promise<void>,
    data: DataSource,
    manager?: EntityManager
) {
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
        if (!flow || flow.cliUnpublished || resourceFor(flow).resourceType !== 'HARNESS')
            throw new AccessKeyPolicyError('A referenced Harness is unavailable.')
        await reference({ resourceType: 'HARNESS_REF', resourceId: flow.id })
        ids.set(name, flow.id)
        for (const next of await namesFor(flow)) names.add(next)
    }
    return Object.fromEntries(ids)
}

async function dependencies(target: ProjectTarget, principalId: string, data: DataSource, manager?: EntityManager) {
    return resolveDependencies(target, (ref) => grant(manager || data, principalId, ref, !!manager && lockRows(manager)), data, manager)
}

async function currentTarget(data: DataSource, workspaceId: string, resource: ResourceGrant) {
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
    return target
}

export async function projectAdmission(data: DataSource, key: ApiKey, resource: ResourceGrant) {
    const target = await currentTarget(data, key.workspaceId, resource)
    return dependencies(await dependencySource(data, target), key.id, data)
}

// Session approval uses exactly the private-target and transitive reference rules of project admission.
// It never accepts an independently selected dependency or a creator's unpublished shell.
export async function cliProject(data: DataSource, workspaceId: string, resource: ResourceGrant, references: Set<string>) {
    const target = await currentTarget(data, workspaceId, resource)
    await checkCliTarget(data, target, references)
    return ('definition' in target ? target.definition.title : target.name) || target.id
}

// The picker can check a page of workspace-scoped candidates without reloading every canvas.
// Approval and session use always reload the target and its dependencies independently.
export async function checkCliTarget(data: DataSource, target: ProjectTarget, references: Set<string>) {
    resourceFor(target)
    if (!('definition' in target) && target.cliUnpublished) throw new AccessKeyPolicyError('Choose an existing private project.')
    await resolveDependencies(
        target,
        async (ref) => {
            references.add(ref.resourceId)
        },
        data
    )
}

function transactionSource(manager: EntityManager): DataSource {
    return Object.create(manager.connection, {
        manager: { value: manager },
        query: { value: manager.query.bind(manager) },
        getRepository: { value: manager.getRepository.bind(manager) }
    })
}

async function authority(manager: EntityManager, key: ApiKey, operation: ProjectOperation, target: ProjectTarget, req?: Request) {
    const resource = resourceFor(target)
    const policy = readPolicy(key.accessPolicy)
    const creator = creatorTarget(policy)
    const permissions = operationPermissions(operation, resource)
    if (
        !manager.queryRunner?.isTransactionActive ||
        !key.ownerUserId ||
        key.workspaceId !== target.workspaceId ||
        policy.legacy ||
        policy.allResources ||
        authoringConflict(policy) ||
        !policy.scopes.includes(operation) ||
        isProjectCreation(operation) ||
        (creator && creator.resourceType !== resource.resourceType) ||
        !operationAppliesTo(operation, resource) ||
        !permissions.every((p) => key.permissions.includes(p)) ||
        (req && !callerPolicyAllows(policy, req.headers.origin, req.ip || ''))
    )
        throw new AccessKeyPolicyError('The current key policy does not allow this project operation.')
    await grant(manager, key.id, resource, lockRows(manager))
    const data = transactionSource(manager)
    const ids = await dependencies(await dependencySource(manager, target, lockRows(manager)), key.id, data, manager)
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
    target: ProjectTarget,
    contractDraft?: string | null,
    narrow = false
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
        if (narrow) {
            if (operation !== 'project:contract:write' && operation !== 'project:contract:read') throw new AccessKeyAuthenticationError()
            await authority(manager, current.key, 'project:contract:narrow', target, req)
        }
        if (operation === 'project:contract:read' || operation === 'project:contract:write') {
            // Admission covers Live. The locked Studio draft can reference additional
            // private Harnesses, each requiring its own grant in the same workspace.
            if ('definition' in target || contractDraft === undefined) throw new AccessKeyPolicyError('Check the contract canvas.')
            if (contractDraft !== null) {
                await dependencies({ ...target, flowData: contractDraft }, current.key.id, transactionSource(manager), manager)
            }
        }
        if (!credentialActive(current.credential)) throw new AccessKeyAuthenticationError()
        return current.key.id
    } catch (error) {
        denyProject(error)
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
        denyProject(error)
    }
}

// Creation is a collection operation. It cannot target an existing resource, promote a
// reference into a target, or inherit wildcard/legacy access through the read operation.
async function creationAuthority(req: Request, manager: EntityManager, kind: string) {
    const operation = creationScope(kind)
    const context = accessContext(req)
    const admission = context?.routeAdmission
    if (
        !manager.queryRunner?.isTransactionActive ||
        !context?.admitted.has('charged') ||
        req.user?.id ||
        req.user?.apiKeyId !== context.key.id ||
        req.user.activeWorkspaceId !== context.key.workspaceId ||
        admission?.workspaceId !== context.key.workspaceId ||
        admission.operation !== operation ||
        admission.resource
    )
        throw new AccessKeyAuthenticationError()
    const { key, credential } = await currentCredential(req, manager, context.key)
    const policy = readPolicy(key.accessPolicy)
    const permissions = operationPermissions(operation)
    const grants = await manager.getRepository(ApiKeyResource).find({
        where: { principalId: key.id },
        order: { resourceType: 'ASC', resourceId: 'ASC' },
        take: 501,
        lock: lockRows(manager) ? { mode: 'pessimistic_read' } : undefined
    })
    if (
        !key.ownerUserId ||
        grants.length > 500 ||
        authoringConflict(policy, parseGrants(grants)) ||
        !policy.scopes.includes(operation) ||
        !permissions.every((p) => key.permissions.includes(p)) ||
        !callerPolicyAllows(policy, req.headers.origin, req.ip || '') ||
        (kind === 'dashflow' && !dashFlowsEnabled())
    )
        throw new AccessKeyPolicyError('Use a dedicated creator key for this project type with current workspace permissions.')
    await recheckOwner(manager, key, permissions)
    if (!credentialActive(credential)) throw new AccessKeyAuthenticationError()
    return { key, grants, admission }
}

export async function recheckProjectCreation(req: Request, manager: EntityManager, kind: string): Promise<string> {
    try {
        return (await creationAuthority(req, manager, kind)).key.id
    } catch (error) {
        denyProject(error)
    }
}

/** Catalog entries are explicit references only. Check the actual runtime canvas and its nested references. */
export async function projectCreationReferences(
    req: Request,
    manager: EntityManager,
    kind: string
): Promise<{ id: string; name: string }[]> {
    try {
        const { key, grants, admission } = await creationAuthority(req, manager, kind)
        const data = transactionSource(manager)
        const result = new Map<string, string>()
        const required = new Set<string>()
        if (kind === 'chatflow' || kind === 'harness') {
            const { projectCreationPolicy } = await import('../flow-drafts/projectPolicy')
            const policy = await projectCreationPolicy(key.workspaceId, key.id, kind === 'chatflow' ? 'CHATFLOW' : 'HARNESS')
            for (const name of await namesFor({ flowData: JSON.stringify({ nodes: policy.nodes, edges: [] }) })) required.add(name)
        }
        for (const ref of grants.filter((g) => g.resourceType === 'HARNESS_REF')) {
            const flow = await manager.getRepository(ChatFlow).findOne({
                where: { id: ref.resourceId, workspaceId: key.workspaceId, type: 'HARNESS' },
                lock: lockRows(manager) ? { mode: 'pessimistic_read' } : undefined
            })
            if (
                !flow ||
                flow.cliUnpublished ||
                resourceFor(flow).resourceType !== 'HARNESS' ||
                (await resolveHarnessFlow(flow.name, key.workspaceId, data))?.id !== flow.id
            )
                throw new AccessKeyPolicyError('A backing Harness is unavailable. Review the private Harness references.')
            result.set(flow.name, flow.id)
            for (const name of await namesFor(flow)) required.add(name)
        }
        for (const name of required)
            if (!result.has(name)) throw new AccessKeyPolicyError('Add an explicit reference grant for each approved backing Harness.')
        admission.harnessIds = Object.fromEntries(result)
        return Array.from(result, ([name, id]) => ({ name, id }))
    } catch (error) {
        denyProject(error)
    }
}

/** Called only after the private shell and its immutable receipt were inserted, before commit. */
export async function grantCreatedProject(req: Request, manager: EntityManager, kind: string, projectId: string): Promise<void> {
    try {
        const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.toLowerCase() : ''
        if (req.method !== 'POST' || !new RegExp('^' + id + '$').test(projectId) || !new RegExp('^' + id + '$').test(requestId))
            throw new AccessKeyPolicyError('An exact new project ID is required.')
        const { key, grants } = await creationAuthority(req, manager, kind)
        if (grants.length >= 500) throw new AccessKeyPolicyError('This creator key has reached its project grant limit.')
        const resourceType = kind.toUpperCase()
        const lock = lockRows(manager) ? { mode: 'pessimistic_read' as const } : undefined
        let liveIncarnation = projectId
        if (resourceType === 'CHATFLOW' || resourceType === 'HARNESS') {
            const flow = await manager.getRepository(ChatFlow).findOne({
                select: { liveIncarnation: true },
                where: {
                    id: projectId,
                    workspaceId: key.workspaceId,
                    type: resourceType,
                    cliUnpublished: true,
                    apiAccessMode: 'private',
                    isPublic: false,
                    deployed: false
                },
                lock
            })
            if (!flow?.liveIncarnation) throw new AccessKeyPolicyError('A new private unpublished project is required.')
            liveIncarnation = flow.liveIncarnation
        }
        const receipt = await manager.getRepository(CliFlowRequest).findOne({
            where: {
                workspaceId: key.workspaceId,
                principalId: key.id,
                requestId,
                operation: resourceType,
                flowId: projectId,
                liveIncarnation
            },
            lock
        })
        if (!receipt) throw new AccessKeyPolicyError('A matching creation receipt is required.')
        await manager.getRepository(ApiKeyResource).insert({ principalId: key.id, resourceType, resourceId: projectId })
    } catch (error) {
        denyProject(error)
    }
}

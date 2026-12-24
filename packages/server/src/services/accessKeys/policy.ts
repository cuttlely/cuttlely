import { BlockList, isIP } from 'net'
import { AppError } from '../../errors/appError'

/** A closed operation registry. No route/path strings are accepted as capabilities. */
export const OPERATIONS = {
    predict: ['chatflows:view', 'agentflows:view'],
    stream: ['chatflows:view', 'agentflows:view'],
    upload: ['chatflows:view', 'agentflows:view'],
    'feedback:read': ['chatflows:view', 'agentflows:view'],
    'feedback:write': ['chatflows:view', 'agentflows:view'],
    'harness:run': ['chatflows:view', 'agentflows:view'],
    'harness:read': ['chatflows:view', 'agentflows:view'],
    'dashflow:read': ['chatflows:view'],
    'dashflow:report': ['chatflows:update'],
    'project:create:chatflow': ['chatflows:create', 'chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view'],
    'project:create:harness': ['chatflows:create', 'chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view'],
    'project:create:dashflow': ['chatflows:view', 'dashflows:design'],
    'project:read': ['chatflows:view'],
    'project:write': ['chatflows:view', 'chatflows:update'],
    'project:check': ['chatflows:view', 'chatflows:update', 'datasets:view', 'evaluators:view'],
    'project:publish': ['chatflows:view', 'chatflows:update'],
    'project:delete': ['chatflows:view', 'dashflows:design', 'dashflows:publish'],
    'project:contract:read': ['chatflows:view', 'chatflows:update'],
    'project:contract:narrow': ['chatflows:view', 'chatflows:update', 'chatflows:config', 'credentials:view'],
    'project:contract:write': ['chatflows:view', 'chatflows:update', 'chatflows:config'],
    'project:trace': ['chatflows:view', 'chatflows:update'],
    'flow:create': ['agentflows:create', 'agentflows:update', 'agentflows:view', 'datasets:view', 'evaluators:view'],
    'draft:publish': ['agentflows:update'],
    'draft:write': ['agentflows:update'],
    'draft:check': ['agentflows:update', 'agentflows:view', 'datasets:view', 'evaluators:view'],
    'api:read': ['chatflows:view', 'agentflows:view'],
    'api:write': ['chatflows:update', 'agentflows:update']
} as const
export type Operation = keyof typeof OPERATIONS
export const RESOURCE_TYPES = ['CHATFLOW', 'AGENTFLOW', 'HARNESS', 'DASHFLOW'] as const
// HARNESS_REF is a dependency, never an operation target or part of a wildcard.
export type ResourceType = (typeof RESOURCE_TYPES)[number] | 'HARNESS_REF'
export type ProjectOperation = Extract<Operation, `project:${string}`>
export const isProjectOperation = (operation: Operation): operation is ProjectOperation => operation.startsWith('project:')

export type ProjectCreation = Extract<ProjectOperation, `project:create:${string}`>
export const isProjectCreation = (operation: Operation): operation is ProjectCreation => operation.startsWith('project:create:')
export function creatorTarget(policy: AccessPolicy): ResourceGrant | undefined {
    const scope = policy.scopes.find(isProjectCreation)
    if (!scope) return
    return {
        resourceType: scope === 'project:create:chatflow' ? 'CHATFLOW' : scope === 'project:create:harness' ? 'HARNESS' : 'DASHFLOW',
        resourceId: ''
    }
}

export interface ResourceGrant {
    resourceType: ResourceType
    resourceId: string
}
export interface AccessPolicy {
    version: 1
    /** Only the migration can set this. Editing a policy removes compatibility. */
    legacy?: boolean
    environment: 'live' | 'test'
    service: string
    allResources: boolean
    scopes: Operation[]
    rpm: number
    daily: number
    monthly: number
    origins: string[]
    allowNoOrigin: boolean
    ips: string[]
}
export function normalizeOrigin(value: string): string {
    try {
        const url = new URL(value)
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.hostname.includes('*') ||
            url.username ||
            url.password ||
            url.pathname !== '/' ||
            url.search ||
            url.hash
        )
            throw new Error()
        return url.origin
    } catch {
        throw new AppError(400, 'Origins must be exact HTTP(S) origins, without paths or wildcards.')
    }
}
function strings(value: unknown, field: string, max = 200): string[] {
    if (!Array.isArray(value) || value.length > max || !value.every((s) => typeof s === 'string' && s.length <= 256))
        throw new AppError(400, `${field} must be a bounded list of strings.`)
    return [...new Set(value)]
}
export function ipBlock(value: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } {
    const [address, prefix, extra] = value.split('/')
    const version = isIP(address)
    const bits = version === 4 ? 32 : 128
    if (!version || extra !== undefined || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > bits)))
        throw new AppError(400, 'IP rules must be exact IP addresses or CIDRs.')
    return { address, prefix: prefix === undefined ? bits : Number(prefix), family: version === 4 ? 'ipv4' : 'ipv6' }
}
export function parsePolicy(raw: unknown): AccessPolicy {
    if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) throw new AppError(400, 'Invalid access policy.')
    const p = (raw || {}) as Record<string, unknown>
    const scopes = strings(p.scopes ?? [], 'scopes')
    if (scopes.some((s) => !Object.prototype.hasOwnProperty.call(OPERATIONS, s))) throw new AppError(400, 'Unknown operation scope.')
    const limit = (name: string, fallback: number) => {
        const value = p[name] ?? fallback
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1000000000)
            throw new AppError(400, `Invalid ${name} limit.`)
        return value
    }
    for (const field of ['allResources', 'allowNoOrigin'])
        if (p[field] !== undefined && typeof p[field] !== 'boolean') throw new AppError(400, `Invalid ${field}.`)
    if (p.environment !== undefined && p.environment !== 'live' && p.environment !== 'test') throw new AppError(400, 'Invalid environment.')
    if (p.service !== undefined && (typeof p.service !== 'string' || p.service.length > 100))
        throw new AppError(400, 'Invalid service name.')
    const origins = strings(p.origins ?? [], 'origins').map(normalizeOrigin)
    const ips = strings(p.ips ?? [], 'ips')
    ips.forEach(ipBlock)
    return {
        version: 1,
        environment: p.environment === 'test' ? 'test' : 'live',
        service: String(p.service || ''),
        allResources: p.allResources === true,
        scopes: scopes as Operation[],
        rpm: limit('rpm', 60),
        daily: limit('daily', 0),
        monthly: limit('monthly', 0),
        origins,
        allowNoOrigin: p.allowNoOrigin === true || (p.allowNoOrigin === undefined && origins.length === 0),
        ips
    }
}
export function parseGrants(raw: unknown): ResourceGrant[] {
    if (raw === undefined) return []
    if (!Array.isArray(raw) || raw.length > 500) throw new AppError(400, 'Resources must be a list of at most 500 grants.')
    return raw.map((r) => {
        if (
            !r ||
            (!RESOURCE_TYPES.includes(r.resourceType) && r.resourceType !== 'HARNESS_REF') ||
            typeof r.resourceId !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,64}$/.test(r.resourceId)
        )
            throw new AppError(400, 'Invalid resource grant.')
        return { resourceType: r.resourceType, resourceId: r.resourceId }
    })
}
export function callerPolicyAllows(policy: AccessPolicy, origin: unknown, ip: string): boolean {
    if (origin === undefined) {
        if (!policy.allowNoOrigin) return false
    } else {
        if (typeof origin !== 'string') return false
        try {
            if (policy.origins.length && !policy.origins.includes(normalizeOrigin(origin))) return false
        } catch {
            return false
        }
    }
    if (!policy.ips.length) return true
    try {
        const blocks = new BlockList()
        for (const rule of policy.ips) {
            const r = ipBlock(rule)
            blocks.addSubnet(r.address, r.prefix, r.family)
        }
        const address = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip
        const version = isIP(address)
        return !!version && blocks.check(address, version === 4 ? 'ipv4' : 'ipv6')
    } catch {
        return false
    }
}
export function expiry(raw: unknown, defaultDays = 90): Date | null {
    if (raw === null) return null
    if (raw === undefined) return new Date(Date.now() + defaultDays * 86400000)
    if (typeof raw !== 'string' || !raw.endsWith('Z')) throw new AppError(400, 'Expiry must be an absolute UTC timestamp or null.')
    const date = new Date(raw)
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new AppError(400, 'Expiry must be in the future.')
    return date
}

/** Runtime scopes preserve the owning flow type's RBAC boundary. */
export function operationPermissions(operation: Operation, resource?: ResourceGrant): readonly string[] {
    if (isProjectCreation(operation) || operation.startsWith('project:contract:')) return OPERATIONS[operation]
    if (isProjectOperation(operation)) {
        if (resource?.resourceType === 'DASHFLOW')
            return operation === 'project:publish' || operation === 'project:delete'
                ? ['chatflows:view', 'dashflows:design', 'dashflows:publish']
                : ['chatflows:view', 'dashflows:design']
    }
    if (resource && ['predict', 'stream', 'upload', 'feedback:read', 'feedback:write', 'api:read', 'api:write'].includes(operation)) {
        const prefix = resource.resourceType === 'AGENTFLOW' ? 'agentflows' : 'chatflows'
        return [`${prefix}:${operation === 'api:write' ? 'update' : 'view'}`]
    }
    return OPERATIONS[operation]
}

/** Each group is required. Ordinary scopes accept any permission within their single group. */
export function permissionGroups(operation: Operation, resource?: ResourceGrant): readonly (readonly string[])[] {
    const permissions = operationPermissions(operation, resource)
    return isProjectOperation(operation) || operation === 'draft:check' || operation === 'flow:create'
        ? permissions.map((permission) => [permission])
        : [permissions]
}

export function isDraftOperation(operation: Operation): operation is 'draft:write' | 'draft:check' | 'draft:publish' {
    return operation === 'draft:write' || operation === 'draft:check' || operation === 'draft:publish'
}

const creatorScopes: Operation[] = ['flow:create', 'api:read', 'draft:write', 'draft:check']
/** A grant applies to all key operations. Never attach automatic grants to a release or runtime principal. */
export function authoringConflict(policy: AccessPolicy, resources?: ResourceGrant[]): string | undefined {
    const creatorTargetGrant = creatorTarget(policy)
    if (creatorTargetGrant) {
        const required: Operation[] = ['project:read', 'project:write', 'project:check']
        if (policy.legacy || policy.allResources || policy.scopes.length !== 4 || required.some((scope) => !policy.scopes.includes(scope)))
            return 'Use one project creation scope with exactly project:read, project:write and project:check, with all resources off.'
        if (resources?.some((r) => r.resourceType !== creatorTargetGrant.resourceType && r.resourceType !== 'HARNESS_REF'))
            return 'Select only projects of the creation type and their private Harness references.'
        if (creatorTargetGrant.resourceType === 'DASHFLOW' && resources && !resources.some((r) => r.resourceType === 'HARNESS_REF'))
            return 'Select a published private Harness reference to back new dashboards.'
        return
    }
    if (policy.scopes.some(isProjectOperation)) {
        if (
            policy.legacy ||
            policy.allResources ||
            (resources &&
                (!resources.some((r) => ['CHATFLOW', 'HARNESS', 'DASHFLOW'].includes(r.resourceType)) ||
                    resources.some((r) => r.resourceType === 'AGENTFLOW')))
        )
            return 'Select exact Chatflow, Harness or Dashflow project targets and turn off all resources.'
        if (policy.scopes.some((scope) => scope.startsWith('project:contract:'))) {
            if (
                !policy.scopes.includes('project:contract:read') ||
                (policy.scopes.includes('project:contract:narrow') && !policy.scopes.includes('project:contract:write')) ||
                policy.scopes.some((scope) => !scope.startsWith('project:contract:')) ||
                resources?.some((r) => r.resourceType !== 'HARNESS' && r.resourceType !== 'HARNESS_REF')
            )
                return 'Use a dedicated contract reader with optional contract write and exact private Harness grants.'
        }
        const trace = policy.scopes.includes('project:trace')
        if (trace && resources && !resources.some((r) => r.resourceType === 'HARNESS'))
            return 'Trace access requires a specific Harness grant.'
        if (policy.scopes.includes('project:publish') && policy.scopes.some((s) => s !== 'project:publish' && s !== 'project:read'))
            return 'Use a separate release key with project:publish and optionally project:read.'
        if (policy.scopes.includes('project:delete') && policy.scopes.some((s) => s !== 'project:delete' && s !== 'project:read'))
            return 'Use a separate delete key with project:delete and optionally project:read.'
        if (
            policy.scopes.some((s) => !isProjectOperation(s)) &&
            (!trace || policy.scopes.some((s) => !['project:trace', 'harness:read', 'harness:run'].includes(s)))
        )
            return 'Use a dedicated project key. Only project:trace can accompany Harness run and read scopes.'
        return
    }
    if (resources?.some((r) => r.resourceType === 'HARNESS_REF')) return 'Harness references belong only to scoped project keys.'
    const creator = policy.scopes.includes('flow:create')
    const publisher = policy.scopes.includes('draft:publish')
    if (!creator && !publisher) return
    if (policy.legacy || policy.allResources || resources?.some((grant) => grant.resourceType !== 'AGENTFLOW'))
        return 'Creation and release require scoped keys with Agentflow grants only and all resources turned off.'
    if (creator && (policy.scopes.length !== creatorScopes.length || creatorScopes.some((scope) => !policy.scopes.includes(scope))))
        return 'A creator key requires exactly flow:create, api:read, draft:write and draft:check.'
    if (publisher && policy.scopes.some((scope) => scope !== 'draft:publish' && scope !== 'api:read'))
        return 'Use a separate release key with draft:publish and optionally api:read.'
}

/** The same prerequisites apply at save time and at runtime. Scopes never grant edit rights implicitly. */
export function requiresExactDraftGrant(policy: AccessPolicy, resources: ResourceGrant[]): boolean {
    return (
        !policy.scopes.includes('flow:create') &&
        policy.scopes.some(isDraftOperation) &&
        (policy.allResources || !resources.some((grant) => grant.resourceType === 'AGENTFLOW'))
    )
}

export function missingPolicyPermissions(policy: AccessPolicy, permissions: string[], resources: ResourceGrant[]): string[] {
    const missing = new Set<string>()
    const conflict = authoringConflict(policy, resources)
    if (conflict) missing.add(conflict)
    if (requiresExactDraftGrant(policy, resources))
        missing.add('Draft operations need an explicit Agentflow grant and cannot use all resources')
    const grants = policy.allResources ? RESOURCE_TYPES.map((resourceType) => ({ resourceType, resourceId: '*' })) : [...resources]
    const creator = creatorTarget(policy)
    if (creator) grants.push(creator)
    for (const operation of policy.scopes) {
        const applicable = grants.filter((grant) => operationAppliesTo(operation, grant))
        for (const grant of applicable.length ? applicable : [undefined]) {
            for (const required of permissionGroups(operation, grant))
                if (!required.some((p) => permissions.includes(p))) missing.add(`${operation} needs ${required.join(' or ')}`)
        }
    }
    return [...missing]
}

export function operationAppliesTo(operation: Operation, grant: ResourceGrant): boolean {
    if (grant.resourceType === 'HARNESS_REF') return false
    if (isProjectCreation(operation)) return grant.resourceType.toLowerCase() === operation.slice('project:create:'.length)
    if (isProjectOperation(operation))
        return operation === 'project:trace' || operation.startsWith('project:contract:')
            ? grant.resourceType === 'HARNESS'
            : operation === 'project:delete'
            ? grant.resourceType === 'DASHFLOW'
            : grant.resourceType !== 'AGENTFLOW'
    if (isDraftOperation(operation) || operation === 'flow:create') return grant.resourceType === 'AGENTFLOW'
    return operation.startsWith('harness:')
        ? grant.resourceType === 'HARNESS'
        : operation.startsWith('dashflow:')
        ? grant.resourceType === 'DASHFLOW'
        : grant.resourceType !== 'DASHFLOW'
}

/** Stored policy is server-owned. Malformed or incomplete rows fail closed instead of receiving new-key defaults. */
export function readPolicy(raw: unknown): AccessPolicy {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(403, 'Access policy unavailable.')
    const value = raw as Record<string, unknown>
    if (
        value.version !== 1 ||
        ['scopes', 'origins', 'ips'].some((name) => !Array.isArray(value[name])) ||
        ['allResources', 'allowNoOrigin'].some((name) => typeof value[name] !== 'boolean') ||
        ['rpm', 'daily', 'monthly'].some((name) => typeof value[name] !== 'number')
    )
        throw new AppError(403, 'Access policy unavailable.')
    try {
        const policy = parsePolicy(value)
        if (value.legacy === true) {
            policy.legacy = true
            policy.allResources = false
        }
        // New authoring capabilities require explicit grants. Inherited scope lists never enable them.
        if (policy.legacy || policy.allResources)
            policy.scopes = policy.scopes.filter(
                (scope) => scope !== 'flow:create' && !isDraftOperation(scope) && !isProjectOperation(scope)
            )
        return policy
    } catch {
        throw new AppError(403, 'Access policy unavailable.')
    }
}

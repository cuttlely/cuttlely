import { createHmac } from 'crypto'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import { recheckProject, recheckProjectContributor } from './projects'
import { parsePolicy } from './policy'
import { recheckDraftCheck, recheckDraftWrite, recheckDraftCreate, recheckDraftPublish, recheckDraftContributor } from './draftWrite'

let mockMode = 'on'
jest.mock('./authorization', () => ({ accessContext: (req: any) => req.context }))
jest.mock('../harnesses/apiAccess', () => ({ referencedHarnessNames: () => [] }))
jest.mock('./resources', () => ({
    ...jest.requireActual('./resources'),
    resolveHarnessFlow: async (name: string, workspaceId: string) => ({ id: 'harness', name, workspaceId, type: 'HARNESS' })
}))
jest.mock('./rollout', () => ({ accessRollout: () => mockMode }))
jest.mock('../../utils', () => ({ getEncryptionKey: async () => 'fixture' }))

function fixture(type = 'postgres') {
    mockMode = 'on'
    const token = ['ctu', 'test', '1'.repeat(16), 'a'.repeat(43)].join('_')
    const flow = { id: 'flow', workspaceId: 'team', type: 'AGENTFLOW', apiAccessMode: 'private' } as ChatFlow
    const identity = { id: 'principal', ownerUserId: 'author', workspaceId: 'team' }
    const resource = { resourceType: 'AGENTFLOW', resourceId: flow.id }
    const context = {
        key: { ...identity },
        admitted: new Set(['charged']),
        routeAdmission: { operation: 'draft:write', workspaceId: 'team', resource: { ...resource } }
    }
    const req = {
        headers: { authorization: 'Bearer ' + token },
        user: { activeWorkspaceId: 'team', apiKeyId: 'principal', apiKeyOwnerUserId: 'author' },
        context
    } as unknown as Request
    const key = { ...identity, permissions: ['agentflows:update'], accessPolicy: parsePolicy({ scopes: ['draft:write'] }) }
    const credential = {
        principalId: key.id,
        digest: createHmac('sha256', 'fixture').update('cuttlely-inbound-key-v1\0').update(token).digest('hex')
    }
    const membership = {
        userStatus: 'active',
        orgStatus: 'active',
        orgRoleName: 'member',
        teamId: 'team',
        teamStatus: 'active',
        permissions: '["agentflows:update"]'
    }
    const rows: Record<string, object> = {
        User: { id: 'author', status: 'active' },
        OrganizationUser: { organizationId: 'org', userId: 'author', roleId: 'member' },
        WorkspaceUser: { workspaceId: 'team', userId: 'author', roleId: 'editor' },
        Role: { id: 'member' },
        TeamRole: { id: 'editor' },
        Workspace: { id: 'team', organizationId: 'org' },
        Organization: { id: 'org' },
        ApiKeyResource: { principalId: key.id, ...resource },
        ApiKeyCredential: credential,
        ApiKey: key
    }
    const locks: string[] = []
    const query = jest.fn(async () => [membership])
    const manager = {
        connection: { options: { type } },
        queryRunner: { isTransactionActive: type !== 'sqlite' },
        query,
        getRepository(entity: { name: string }) {
            const findOneBy = async (where: object) => {
                const row =
                    entity.name === 'ApiKeyResource' && Reflect.get(where, 'resourceType') === 'HARNESS_REF'
                        ? rows.Reference
                        : entity.name === 'Role' && Reflect.get(where, 'id') === 'editor'
                        ? rows.TeamRole
                        : rows[entity.name]
                return row && Object.entries(where).every(([k, value]) => Reflect.get(row, k) === value) ? row : null
            }
            return {
                findOneBy,
                findOne({ where, lock }: { where: object; lock: { mode: string } }) {
                    expect(lock.mode).toBe('pessimistic_read')
                    locks.push(entity.name)
                    return findOneBy(Array.isArray(where) ? { principalId: where[0].principalId } : where)
                }
            }
        }
    } as unknown as EntityManager
    return {
        manager,
        create: () => recheckDraftCreate(req, manager),
        publish: () => recheckDraftPublish(req, manager, flow),
        check: () => recheckDraftCheck(req, manager, flow),
        run: () => recheckDraftWrite(req, manager, flow),
        req,
        context,
        key,
        credential,
        membership,
        flow,
        query,
        rows,
        locks
    }
}

it.each(['postgres', 'mysql', 'mariadb', 'sqlite'])('rechecks the granted principal with the same %s manager', async (type) => {
    const { run, query, locks } = fixture(type)
    await expect(run()).resolves.toBe('principal')
    expect(query).toHaveBeenCalledWith(expect.stringContaining('workspace_user'), ['team', 'author'])
    const expected = type === 'sqlite' ? [] : ['ApiKeyCredential', 'ApiKey', 'ApiKeyResource']
    if (type === 'postgres') expected.push('User', 'Workspace', 'Organization', 'OrganizationUser', 'WorkspaceUser', 'Role', 'Role')
    expect(locks).toEqual(expected)
})

const changed: [string, (state: ReturnType<typeof fixture>) => void][] = [
    ['session caller', ({ req }) => Object.assign(req.user!, { id: 'session' })],
    ['missing quota admission', ({ context }) => context.admitted.clear()],
    ['wrong route', ({ context }) => (context.routeAdmission.operation = 'api:write')],
    ['wrong target', ({ flow }) => (flow.id = 'other')],
    ['changed workspace', ({ flow }) => (flow.workspaceId = 'other')],
    ['changed type', ({ flow }) => (flow.type = 'MULTIAGENT')],
    ['public access', ({ flow }) => (flow.apiAccessMode = 'public')],
    ['public link', ({ flow }) => (flow.isPublic = true)],
    ['credential change', ({ req }) => (req.headers.authorization = 'Bearer replacement')],
    ['revoked credential', ({ credential }) => Object.assign(credential, { revokedAt: new Date() })],
    ['disabled key', ({ key }) => Object.assign(key, { disabledAt: new Date() })],
    ['changed principal workspace', ({ key }) => (key.workspaceId = 'other')],
    ['changed owner', ({ key }) => (key.ownerUserId = 'other')],
    ['legacy policy', ({ key }) => (key.accessPolicy.legacy = true)],
    ['broad grant', ({ key }) => (key.accessPolicy.allResources = true)],
    ['scope removal', ({ key }) => (key.accessPolicy.scopes = ['api:write'])],
    ['key permission removal', ({ key }) => (key.permissions = ['chatflows:update'])],
    ['caller restrictions', ({ key }) => (key.accessPolicy.allowNoOrigin = false)],
    ['grant moved', ({ rows }) => Object.assign(rows.ApiKeyResource, { resourceId: 'other' })],
    ['deleted workspace', ({ rows }) => delete rows.Workspace],
    ['deleted organization', ({ rows }) => delete rows.Organization],
    ['disabled owner', ({ membership }) => (membership.userStatus = 'disabled')],
    ['lost membership', ({ membership }) => (membership.teamStatus = 'disable')],
    ['owner role change', ({ membership }) => (membership.permissions = '["agentflows:view"]')],
    ['enforcement switched off', () => (mockMode = 'off')],
    [
        'expired during recheck',
        ({ credential, query, membership }) =>
            query.mockImplementationOnce(async () => {
                Object.assign(credential, { expiresAt: new Date(0) })
                return [membership]
            })
    ]
]
it.each(changed)('refuses a queued write after %s', async (_label, change) => {
    const state = fixture()
    change(state)
    expect([401, 403]).toContain(await state.run().catch((error) => error.statusCode))
})
it('sanitizes identity store outages', async () => {
    const { run, query } = fixture()
    query.mockRejectedValueOnce(new Error('sensitive database details'))
    await expect(run()).rejects.toMatchObject({ statusCode: 503, message: 'Access key verification is unavailable.' })
})

const checkPermissions = ['agentflows:update', 'agentflows:view', 'datasets:view', 'evaluators:view']
function checkFixture() {
    const state = fixture()
    state.context.routeAdmission.operation = 'draft:check'
    state.key.accessPolicy.scopes = ['draft:check']
    state.key.permissions = checkPermissions
    state.membership.permissions = JSON.stringify(checkPermissions)
    return state
}

it.each(checkPermissions)('rechecks %s on the key and owner for every check dispatch', async (permission) => {
    const { check, key, membership, query } = checkFixture()
    await expect(check()).resolves.toBe('principal')
    const reduced = checkPermissions.filter((value) => value !== permission)
    membership.permissions = JSON.stringify(reduced)
    await expect(check()).rejects.toMatchObject({ statusCode: 403 })
    expect(query).toHaveBeenCalledTimes(2)
    membership.permissions = JSON.stringify(checkPermissions)
    key.permissions = reduced
    await expect(check()).rejects.toMatchObject({ statusCode: 403 })
})

it('does not substitute a previous check admission for a write or dispatch with a removed grant', async () => {
    const { run, check, rows, key } = checkFixture()
    key.accessPolicy.scopes.push('draft:write')
    await expect(check()).resolves.toBe('principal')
    await expect(run()).rejects.toMatchObject({ statusCode: 401 })
    delete rows.ApiKeyResource
    await expect(check()).rejects.toMatchObject({ statusCode: 403 })
})

it.each(changed)('refuses a queued check after %s', async (_label, change) => {
    const state = checkFixture()
    change(state)
    expect([401, 403]).toContain(await state.check().catch((error) => error.statusCode))
})

describe('private creation and verified release', () => {
    const binding = { workspaceId: 'team', principalId: 'principal', datasetId: 'dataset', evaluatorId: 'evaluator' }
    const prior = process.env.CUTTLELY_CLI_CREATORS
    beforeEach(() => {
        process.env.CUTTLELY_CLI_CREATORS = JSON.stringify([binding])
    })
    afterEach(() => {
        if (prior === undefined) delete process.env.CUTTLELY_CLI_CREATORS
        else process.env.CUTTLELY_CLI_CREATORS = prior
    })
    function creator() {
        const state = fixture()
        state.context.routeAdmission.operation = 'flow:create'
        Reflect.deleteProperty(state.context.routeAdmission, 'resource')
        state.key.permissions = [...checkPermissions, 'agentflows:create']
        state.membership.permissions = JSON.stringify(state.key.permissions)
        state.key.accessPolicy.scopes = ['api:read', 'draft:check', 'draft:write', 'flow:create']
        return state
    }
    it('uses only an operator-specified gate for an empty starting grant set', async () => {
        const { create, rows, locks } = creator()
        delete rows.ApiKeyResource
        await expect(create()).resolves.toEqual(binding)
        expect(locks).not.toContain('ApiKeyResource')
    })
    it.each([
        '',
        'invalid',
        '{}',
        JSON.stringify([{ ...binding, workspaceId: 'other' }]),
        JSON.stringify([{ ...binding, principalId: 'other' }]),
        JSON.stringify([{ ...binding, principalId: '*' }]),
        JSON.stringify([{ ...binding, extra: true }]),
        JSON.stringify([{ ...binding, datasetId: '' }]),
        JSON.stringify([binding, binding])
    ])('denies a queued create after invalid or revoked binding %#', async (value) => {
        const { create } = creator()
        process.env.CUTTLELY_CLI_CREATORS = value
        await expect(create()).rejects.toMatchObject({ statusCode: 403 })
    })
    it.each([...checkPermissions, 'agentflows:create'])('requires current %s on both creator key and owner', async (permission) => {
        const { create, membership, key } = creator()
        const reduced = key.permissions.filter((p) => p !== permission)
        membership.permissions = JSON.stringify(reduced)
        await expect(create()).rejects.toMatchObject({ statusCode: 403 })
        membership.permissions = JSON.stringify(key.permissions)
        key.permissions = reduced
        await expect(create()).rejects.toMatchObject({ statusCode: 403 })
    })
    it('checks exact separate release authority and refuses any additional draft or runtime scope', async () => {
        const { context, key, publish, rows } = fixture()
        context.routeAdmission.operation = 'draft:publish'
        await expect(publish()).rejects.toMatchObject({ statusCode: 403 })
        key.accessPolicy.scopes = ['draft:publish']
        await expect(publish()).resolves.toBe('principal')
        key.accessPolicy.scopes = ['draft:publish', 'api:read']
        await expect(publish()).resolves.toBe('principal')
        for (const scope of ['flow:create', 'draft:write', 'draft:check', 'predict', 'api:write'] as const) {
            key.accessPolicy.scopes = ['draft:publish', scope]
            await expect(publish()).rejects.toMatchObject({ statusCode: 403 })
        }
        key.accessPolicy.scopes = ['draft:publish']
        delete rows.ApiKeyResource
        await expect(publish()).rejects.toMatchObject({ statusCode: 403 })
    })
    it('release requires the original creator binding, current grant and independent principal', async () => {
        const { manager, flow, rows } = creator()
        const check = (publisherId = 'release') => recheckDraftContributor(manager, flow, 'principal', 'flow:create', publisherId, binding)
        await expect(check()).resolves.toBeUndefined()
        await expect(check('principal')).rejects.toMatchObject({ statusCode: 403 })
        await expect(recheckDraftContributor(manager, flow, 'principal', 'flow:create', 'release')).rejects.toMatchObject({
            statusCode: 403
        })
        process.env.CUTTLELY_CLI_CREATORS = JSON.stringify([{ ...binding, evaluatorId: 'other' }])
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        process.env.CUTTLELY_CLI_CREATORS = JSON.stringify([binding])
        delete rows.ApiKeyResource
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
    })
    it('a pass cannot outlive its tester, active credential, permission, membership or grant', async () => {
        const { manager, flow, key, membership, rows, credential } = checkFixture()
        const check = () => recheckDraftContributor(manager, flow, 'principal', 'draft:check', 'release')
        await expect(check()).resolves.toBeUndefined()
        key.accessPolicy.scopes = ['draft:write']
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        key.accessPolicy.scopes = ['draft:check']
        membership.teamStatus = 'disable'
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        membership.teamStatus = 'active'
        Object.assign(credential, { revokedAt: new Date() })
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        Object.assign(credential, { revokedAt: null })
        Object.assign(key, { disabledAt: new Date() })
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        Reflect.deleteProperty(key, 'disabledAt')
        delete rows.ApiKeyResource
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
    })
})

it.each(['User', 'OrganizationUser', 'WorkspaceUser', 'Role', 'TeamRole'])(
    'refuses an unlocked or missing PostgreSQL %s even when the later role read grants access',
    async (row) => {
        const { rows, run } = fixture()
        delete rows[row]
        expect([401, 403]).toContain(await run().catch((error) => error.statusCode))
    }
)
it('refuses a disabled PostgreSQL owner before relying on role data', async () => {
    const { rows, run, query } = fixture()
    Object.assign(rows.User, { status: 'disable' })
    await expect(run()).rejects.toMatchObject({ statusCode: 401 })
    expect(query).not.toHaveBeenCalled()
})
it('retains organization owner authority without a team record and locks the owner role', async () => {
    const { membership, rows, run, locks } = fixture()
    membership.orgRoleName = 'owner'
    membership.teamId = ''
    membership.permissions = '[]'
    delete rows.WorkspaceUser
    await expect(run()).resolves.toBe('principal')
    expect(locks.filter((name) => name === 'Role')).toHaveLength(1)
})
it('refuses PostgreSQL authoring outside an active transaction', async () => {
    const { manager, run } = fixture()
    Object.assign(manager.queryRunner!, { isTransactionActive: false })
    await expect(run()).rejects.toMatchObject({ statusCode: 503 })
})

describe('project transaction rechecks', () => {
    const author = () => {
        const state = fixture()
        const { req, manager, key, context, flow, rows, membership } = state
        flow.type = 'CHATFLOW'
        flow.flowData = '{}'
        Object.assign(context.routeAdmission, { operation: 'project:write', harnessIds: {} })
        context.routeAdmission.resource.resourceType = flow.type
        Object.assign(rows.ApiKeyResource, { resourceType: flow.type })
        key.accessPolicy = parsePolicy({ scopes: ['project:write'] })
        key.permissions = ['chatflows:view', 'chatflows:update']
        membership.permissions = JSON.stringify(key.permissions)
        return { ...state, run: () => recheckProject(req, manager, 'project:write', flow) }
    }

    it('locks the contributor grant and current role rows with the target transaction', async () => {
        const { run, locks } = author()
        expect(await run()).toBe('principal')
        expect(locks).toEqual([
            'ApiKeyCredential',
            'ApiKey',
            'ApiKeyResource',
            'User',
            'Workspace',
            'Organization',
            'OrganizationUser',
            'WorkspaceUser',
            'Role',
            'Role'
        ])
    })

    it.each(changed)('denies the queued project operation after %s', async (_name, patch) => {
        const current = author()
        patch(current)
        await expect(current.run()).rejects.toMatchObject({ statusCode: expect.any(Number) })
    })

    it('revalidates an independent author at publication and refuses revoked access', async () => {
        const { manager, flow, key, rows } = author()
        const check = (publisher = 'publisher') => recheckProjectContributor(manager, flow, key.id, 'project:write', publisher)
        await expect(check()).resolves.toBeUndefined()
        await expect(check(key.id)).rejects.toMatchObject({ statusCode: 403 })
        delete rows.ApiKeyResource
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
    })

    it('checks the backing Harness and reference under lock and refuses a remap or changed privacy', async () => {
        const { manager, req, key, rows, context, locks, membership } = author()
        const target = { id: 'flow', workspaceId: 'team', definition: { harness: 'sales' }, publicToken: null }
        const check = () => recheckProject(req, manager, 'project:write', target)
        key.permissions = ['chatflows:view', 'dashflows:design']
        membership.permissions = JSON.stringify(key.permissions)
        context.routeAdmission.resource.resourceType = 'DASHFLOW'
        const ids = { sales: 'harness' }
        Object.assign(context.routeAdmission, { harnessIds: ids })
        Object.assign(rows.ApiKeyResource, { resourceType: 'DASHFLOW' })
        rows.ChatFlow = { id: 'harness', name: 'sales', workspaceId: 'team', type: 'HARNESS', apiAccessMode: 'private', flowData: '{}' }
        rows.Reference = { principalId: key.id, resourceType: 'HARNESS_REF', resourceId: 'harness' }
        await expect(check()).resolves.toBe(key.id)
        expect(locks).toContain('ChatFlow')
        expect(locks.filter((name) => name === 'ApiKeyResource')).toHaveLength(2)
        ids.sales = 'replaced'
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        ids.sales = 'harness'
        Object.assign(rows.ChatFlow, { isPublic: true })
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
        Object.assign(rows.ChatFlow, { isPublic: false })
        delete rows.Reference
        await expect(check()).rejects.toMatchObject({ statusCode: 403 })
    })
})

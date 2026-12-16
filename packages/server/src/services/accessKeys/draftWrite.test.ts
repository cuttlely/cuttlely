import { createHmac } from 'crypto'
import type { Request } from 'express'
import type { EntityManager } from 'typeorm'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import { parsePolicy } from './policy'
import { recheckDraftWrite } from './draftWrite'

let mockMode = 'on'
jest.mock('./authorization', () => ({ accessContext: (req: any) => req.context }))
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
                const row = rows[entity.name]
                return row && Object.entries(where).every(([k, value]) => Reflect.get(row, k) === value) ? row : null
            }
            return {
                findOneBy,
                findOne({ where, lock }: { where: object; lock: { mode: string } }) {
                    expect(lock.mode).toBe('pessimistic_read')
                    locks.push(entity.name)
                    return findOneBy(where)
                }
            }
        }
    } as unknown as EntityManager
    return { run: () => recheckDraftWrite(req, manager, flow), req, context, key, credential, membership, flow, query, rows, locks }
}

it.each(['postgres', 'mysql', 'mariadb', 'sqlite'])('rechecks the granted principal with the same %s manager', async (type) => {
    const { run, query, locks } = fixture(type)
    await expect(run()).resolves.toBe('principal')
    expect(query).toHaveBeenCalledWith(expect.stringContaining('workspace_user'), ['team', 'author'])
    expect(locks).toEqual(type === 'sqlite' ? [] : ['ApiKeyCredential', 'ApiKey', 'ApiKeyResource'])
})

const changed: [string, (fixture: ReturnType<typeof fixture>) => void][] = [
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

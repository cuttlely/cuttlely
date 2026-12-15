import fs from 'node:fs'
import path from 'node:path'
import { setTeamPermissionLookup } from '../../identity/rbac'
import {
    DASHBOARD_ACTIONS,
    authorizeDashboard,
    authorizeWorkspace,
    enforceDashboardRecord,
    mayPublicShare,
    personalAccess,
    type DashboardAction,
    type DashboardActor,
    type DashboardSubject
} from './policy'

const policyStore: { accessRecord?: jest.Mock } = {}
jest.mock('./index', () => ({
    runtime: jest.fn(async () => ({
        dashStore: () => policyStore,
        DashFlowError: class DashFlowError extends Error {
            status = 404
        }
    }))
}))

/**
 * Session matrix. A later key-and-end-user transport can be added beside 'session'
 * without changing the personal and team expectations below.
 */
const transports = ['session'] as const
type Transport = (typeof transports)[number]
type Visibility = 'personal' | 'team'
type ActorKind = 'owner' | 'member' | 'admin' | 'cross-workspace'

const expected: Record<Transport, Record<Visibility, Record<ActorKind, Record<DashboardAction, boolean>>>> = {
    session: {
        personal: {
            owner: { view: true, edit: true, refresh: true, publish: false, 'manage-access': true, readPublication: true, report: true },
            member: {
                view: false,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': false,
                readPublication: false,
                report: false
            },
            admin: {
                view: false,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': true,
                readPublication: false,
                report: false
            },
            'cross-workspace': {
                view: false,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': false,
                readPublication: false,
                report: false
            }
        },
        team: {
            owner: {
                view: true,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': false,
                readPublication: true,
                report: false
            },
            member: {
                view: true,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': false,
                readPublication: true,
                report: false
            },
            admin: { view: true, edit: true, refresh: true, publish: true, 'manage-access': true, readPublication: true, report: true },
            'cross-workspace': {
                view: false,
                edit: false,
                refresh: false,
                publish: false,
                'manage-access': false,
                readPublication: false,
                report: false
            }
        }
    }
}

function actorFor(kind: ActorKind): DashboardActor {
    if (kind === 'admin') return { id: 'admin', workspaceId: 'team-a' }
    if (kind === 'member') return { id: 'member', workspaceId: 'team-a' }
    if (kind === 'cross-workspace') return { id: 'owner', workspaceId: 'team-b' }
    return { id: 'owner', workspaceId: 'team-a' }
}

function dashboardFor(visibility: Visibility): DashboardSubject {
    return { id: 'board', workspace: 'team-a', owner: 'owner', visibility }
}

beforeEach(() => {
    setTeamPermissionLookup({
        accessFor: async (userId, workspaceId) => {
            if (workspaceId !== 'team-a') return { owner: false, permissions: null }
            if (userId === 'admin') return { owner: true, permissions: [] }
            if (userId === 'owner') return { owner: false, permissions: ['dashflows:personal', 'dashflows:view'] }
            if (userId === 'member') return { owner: false, permissions: ['dashflows:view'] }
            if (userId === 'manage') return { owner: false, permissions: ['dashflows:manage'] }
            return { owner: false, permissions: [] }
        }
    })
})
afterEach(() => setTeamPermissionLookup(null))

describe('dashboard permission matrix', () => {
    describe.each(transports)('%s', (transport) => {
        describe.each(['personal', 'team'] as const)('%s', (visibility) => {
            describe.each(['owner', 'member', 'admin', 'cross-workspace'] as const)('%s', (kind) => {
                it.each(DASHBOARD_ACTIONS)('%s', async (action) => {
                    const decision = await authorizeDashboard(actorFor(kind), dashboardFor(visibility), action)
                    expect(decision.allowed).toBe(expected[transport][visibility][kind][action])
                    if (!decision.allowed && kind === 'cross-workspace') expect(decision.status).toBe(404)
                    else if (!decision.allowed && visibility === 'personal' && action === 'publish' && kind === 'owner')
                        expect(decision.status).toBe(403)
                    else if (!decision.allowed && visibility === 'personal') expect(decision.status).toBe(404)
                })
            })
        })
    })
})

it('refuses a publication read for a personal owner who does not hold a view grant', async () => {
    const board = dashboardFor('personal')
    for (const grant of ['dashflows:personal', 'dashflows:design', 'chatflows:update']) {
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: [grant] }) })
        await expect(authorizeDashboard({ id: 'owner', workspaceId: 'team-a' }, board, 'readPublication')).resolves.toMatchObject({
            allowed: false,
            status: 404
        })
        await expect(authorizeDashboard({ id: 'owner', workspaceId: 'team-a' }, board, 'edit')).resolves.toMatchObject({
            allowed: true
        })
    }
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:view'] }) })
    await expect(authorizeDashboard({ id: 'owner', workspaceId: 'team-a' }, board, 'readPublication')).resolves.toMatchObject({
        allowed: true
    })
})

it('lets a personal owner publish with the publish grant and share only with the share grant', async () => {
    const board = dashboardFor('personal')
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:publish', 'dashflows:view'] }) })
    const release = { id: 'owner', workspaceId: 'team-a' }
    await expect(authorizeDashboard(release, board, 'publish')).resolves.toMatchObject({ allowed: true })
    await expect(mayPublicShare(release, board)).resolves.toBe(false)
    await expect(authorizeDashboard(release, { ...board, publicShare: true }, 'publish')).resolves.toMatchObject({
        allowed: false,
        status: 403
    })
    setTeamPermissionLookup({
        accessFor: async () => ({ owner: false, permissions: ['dashflows:publish', 'dashflows:share-public', 'dashflows:view'] })
    })
    await expect(mayPublicShare(release, board)).resolves.toBe(true)
    await expect(authorizeDashboard(release, { ...board, publicShare: true }, 'publish')).resolves.toMatchObject({ allowed: true })
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: ['dashflows:view'] }) })
    await expect(authorizeDashboard(release, board, 'publish')).resolves.toMatchObject({ allowed: false, status: 403 })
})

it('returns 404 for every action when the caller is an access key with no end user', async () => {
    const actor: DashboardActor = {
        id: null,
        workspaceId: 'team-a',
        permissions: ['chatflows:view', 'chatflows:update', 'dashflows:view', 'dashflows:design', 'dashflows:manage']
    }
    for (const action of DASHBOARD_ACTIONS) {
        const decision = await authorizeDashboard(actor, dashboardFor('personal'), action)
        expect(decision).toMatchObject({ allowed: false, status: 404 })
    }
    const reader: DashboardActor = { id: null, workspaceId: 'team-a', permissions: ['chatflows:view'] }
    await expect(authorizeDashboard(reader, dashboardFor('team'), 'view')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(reader, dashboardFor('team'), 'readPublication')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(reader, { ...dashboardFor('team'), audience: true }, 'readPublication')).resolves.toMatchObject({
        allowed: false,
        status: 403
    })
    await expect(authorizeDashboard(reader, dashboardFor('personal'), 'readPublication')).resolves.toMatchObject({
        allowed: false,
        status: 404
    })
    await expect(authorizeDashboard(reader, dashboardFor('team'), 'edit')).resolves.toMatchObject({ allowed: false, status: 403 })
    await expect(authorizeDashboard(reader, dashboardFor('personal'), 'view')).resolves.toMatchObject({ allowed: false, status: 404 })
})

it('keeps team grants on the existing view, edit, publish and share sets', async () => {
    const grants: Record<string, string[]> = {
        view: ['dashflows:view'],
        edit: ['dashflows:design'],
        update: ['chatflows:update'],
        release: ['dashflows:publish'],
        share: ['dashflows:share-public'],
        manage: ['dashflows:manage']
    }
    setTeamPermissionLookup({
        accessFor: async (userId) => ({ owner: false, permissions: grants[userId] || [] })
    })
    const team: DashboardSubject = { workspace: 'team-a', owner: 'someone', visibility: 'team' }
    const as = (id: string) => ({ id, workspaceId: 'team-a' })
    await expect(authorizeDashboard(as('view'), team, 'view')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('view'), team, 'edit')).resolves.toMatchObject({ allowed: false })
    await expect(authorizeDashboard(as('edit'), team, 'edit')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('edit'), team, 'refresh')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('edit'), team, 'publish')).resolves.toMatchObject({ allowed: false })
    await expect(authorizeDashboard(as('update'), team, 'edit')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('update'), team, 'publish')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('update'), { ...team, publicShare: true }, 'publish')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('release'), team, 'publish')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('release'), { ...team, publicShare: true }, 'publish')).resolves.toMatchObject({ allowed: false })
    await expect(authorizeDashboard(as('share'), { ...team, publicShare: true }, 'publish')).resolves.toMatchObject({ allowed: false })
    await expect(authorizeDashboard(as('manage'), team, 'manage-access')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('manage'), team, 'view')).resolves.toMatchObject({ allowed: false })
    await expect(authorizeDashboard(as('manage'), dashboardFor('personal'), 'manage-access')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(as('manage'), dashboardFor('personal'), 'view')).resolves.toMatchObject({ allowed: false, status: 404 })
})

it('lets a personal owner archive and transfer with one design or update grant, and denies an owner with none', async () => {
    const board = dashboardFor('personal')
    const as = (id: string, permissions: string[]) => {
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions }) })
        return { id, workspaceId: 'team-a' }
    }
    for (const permissions of [['dashflows:design'], ['chatflows:update']]) {
        const owner = as('owner', permissions)
        expect(personalAccess({ permissions })).toBe(true)
        await expect(authorizeDashboard(owner, board, 'manage-access')).resolves.toMatchObject({ allowed: true })
        await expect(authorizeDashboard(owner, board, 'view')).resolves.toMatchObject({ allowed: true })
        await expect(authorizeDashboard(owner, board, 'edit')).resolves.toMatchObject({ allowed: true })
        await expect(authorizeDashboard(owner, board, 'refresh')).resolves.toMatchObject({ allowed: true })
        await expect(authorizeDashboard(owner, board, 'publish')).resolves.toMatchObject(
            permissions.includes('chatflows:update') ? { allowed: true } : { allowed: false, status: 403 }
        )
    }
    const locked = as('owner', ['dashflows:publish'])
    expect(personalAccess({ permissions: ['dashflows:publish'] })).toBe(false)
    for (const action of DASHBOARD_ACTIONS) {
        const decision = await authorizeDashboard(locked, board, action)
        expect(decision.allowed).toBe(action === 'publish')
    }
    await expect(authorizeDashboard(locked, { ...board, publicShare: true }, 'publish')).resolves.toMatchObject({
        allowed: false,
        status: 403
    })
})

it('lets a view grant open personal-dashboard editing without a team edit grant', async () => {
    for (const grant of ['dashflows:view', 'chatflows:view']) {
        setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: [grant] }) })
        const actor = { id: 'owner', workspaceId: 'team-a' }
        await expect(authorizeWorkspace(actor, 'edit')).resolves.toMatchObject({ allowed: true })
        await expect(authorizeDashboard(actor, dashboardFor('team'), 'edit')).resolves.toMatchObject({ allowed: false, status: 403 })
        await expect(authorizeDashboard(actor, { ...dashboardFor('personal'), owner: 'owner' }, 'edit')).resolves.toMatchObject({
            allowed: true
        })
    }
})

it('gives a workspace owner full personal use of their own dashboard and only manage-access to another', async () => {
    setTeamPermissionLookup({ accessFor: async () => ({ owner: true, permissions: [] }) })
    expect(personalAccess({ owner: true, permissions: [] })).toBe(true)
    const self = { id: 'admin', workspaceId: 'team-a' }
    const own = { ...dashboardFor('personal'), owner: 'admin' }
    await expect(authorizeDashboard(self, own, 'view')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(self, own, 'edit')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(self, own, 'refresh')).resolves.toMatchObject({ allowed: true })
    await expect(authorizeDashboard(self, own, 'publish')).resolves.toMatchObject({ allowed: true })
    const other = dashboardFor('personal')
    await expect(authorizeDashboard(self, other, 'view')).resolves.toMatchObject({ allowed: false, status: 404 })
    await expect(authorizeDashboard(self, other, 'edit')).resolves.toMatchObject({ allowed: false, status: 404 })
    await expect(authorizeDashboard(self, other, 'refresh')).resolves.toMatchObject({ allowed: false, status: 404 })
    await expect(authorizeDashboard(self, other, 'manage-access')).resolves.toMatchObject({ allowed: true })
})

it('denies a disabled or removed owner', async () => {
    setTeamPermissionLookup({ accessFor: async () => ({ owner: false, permissions: null }) })
    const owner = { id: 'owner', workspaceId: 'team-a' }
    await expect(authorizeDashboard(owner, dashboardFor('personal'), 'refresh')).resolves.toMatchObject({ allowed: false, status: 404 })
    await expect(authorizeDashboard(owner, dashboardFor('team'), 'refresh')).resolves.toMatchObject({ allowed: false, status: 403 })
})

const roots = [
    'routes/dashflows/index.ts',
    'routes/dashflows/public.ts',
    'services/dashflows/index.ts',
    'services/dashflows/policy.ts',
    'services/dashflows/delivery.ts',
    'services/accessKeys/dashflowReports.ts',
    'services/accessKeys/routes.ts',
    'services/accessKeys/management.ts'
]
const banned = [/requireAnyPermission\s*\(/, /requirePermission\s*\(/, /\.assertVisible\s*\(/]
const outsidePolicy = [/resolveTeamAccess\s*\(/]

it('routes Dashflows authorization through the policy instead of an inline check', () => {
    const sourceRoot = path.resolve(__dirname, '../..')
    for (const relative of roots) {
        const source = fs.readFileSync(path.join(sourceRoot, relative), 'utf8')
        for (const pattern of banned) expect(source).not.toMatch(pattern)
        if (relative !== 'services/dashflows/policy.ts') {
            for (const pattern of outsidePolicy) expect(source).not.toMatch(pattern)
        }
        if (relative === 'services/accessKeys/routes.ts' || relative === 'services/accessKeys/management.ts') {
            expect(source).toMatch(/authorizeDashboard/)
            expect(source).not.toMatch(/hasAnyPermission\(\s*req\s*,\s*'chatflows:view'\s*\)/)
        }
    }
    const guard = fs.readFileSync(path.join(sourceRoot, 'services/accessKeys/routes.ts'), 'utf8')
    const branch = guard.slice(guard.indexOf("root === 'dashflows' && parts[1]"))
    expect(branch.indexOf('authorizeDashboard')).toBeGreaterThan(-1)
    expect(branch.indexOf('authorizeDashboard')).toBeLessThan(branch.indexOf('store.get'))
    expect(branch.indexOf('authorizeDashboard')).toBeLessThan(branch.indexOf('resolveHarnessFlow'))
    const policy = fs.readFileSync(path.join(__dirname, 'policy.ts'), 'utf8')
    expect(policy).toMatch(/export async function authorizeDashboard/)
    expect(policy).not.toMatch(/assertVisible/)
    expect(branch).toMatch(/typeof store\.accessRecord !== 'function'/)
    expect(branch).not.toMatch(/typeof store\.accessRecord === 'function'/)
    expect(branch.indexOf('Dashboard not found.')).toBeLessThan(branch.indexOf('authorizeDashboard'))
    const recordGate = policy.slice(policy.indexOf('export async function enforceDashboardRecord'))
    expect(recordGate.indexOf('accessRecord')).toBeGreaterThan(-1)
    expect(recordGate.indexOf('authorizeDashboard')).toBeGreaterThan(recordGate.indexOf('accessRecord'))
})

it('fails closed when dashboard metadata is missing and never uses the visibility shortcut', async () => {
    delete policyStore.accessRecord
    const key: DashboardActor = { id: null, workspaceId: 'team-a', permissions: ['dashflows:view', 'dashflows:manage'] }
    await expect(enforceDashboardRecord(key, 'team-a', 'board', 'published')).rejects.toMatchObject({
        statusCode: 404,
        message: 'Dashboard not found.'
    })
    policyStore.accessRecord = jest.fn(async () => undefined)
    await expect(enforceDashboardRecord(key, 'team-a', 'board', 'published')).rejects.toMatchObject({ statusCode: 404 })
    policyStore.accessRecord = jest.fn(async () => ({ id: 'board', workspace: 'team-a', owner: 'owner', visibility: 'personal' }))
    await expect(enforceDashboardRecord(key, 'team-a', 'board', 'published')).rejects.toMatchObject({
        statusCode: 404,
        message: 'Dashboard not found.'
    })
    policyStore.accessRecord = jest.fn(async () => ({ id: 'board', workspace: 'team-a', owner: 'someone', visibility: 'team' }))
    await expect(enforceDashboardRecord(key, 'team-a', 'board', 'published')).resolves.toBeUndefined()
})

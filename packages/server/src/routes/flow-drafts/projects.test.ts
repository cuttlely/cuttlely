import express from 'express'
import request from 'supertest'
import { projectsRouter } from './projects'
import { AppError } from '../../services/accessKeys/errors'

const mockCharge = jest.fn()
const mockAdapter = jest.fn()
jest.mock('../../services/accessKeys/authorization', () => ({
    accessContext: (req: any) => req.context,
    completeAccessKeyAdmission: (req: any) => mockCharge(req)
}))
jest.mock('../../services/flow-drafts/projectDiscovery', () => ({ projectDiscovery: () => mockAdapter('discover') }))
jest.mock('../../services/flow-drafts/projectFlow', () => ({
    flowProject: (req: any, action: string) => mockAdapter('flow', action, req.params)
}))
jest.mock('../../services/flow-drafts/projectChecks', () => ({
    flowProjectCheck: (req: any, action: string) => mockAdapter('anchor', action, req.params)
}))
jest.mock('../../services/dashflows/cliProject', () => ({
    dashboardProject: (req: any, action: string) => mockAdapter('dashboard', action, req.params),
    dashboardLifecycle: (req: any, action: string) => mockAdapter('lifecycle', action, req.params)
}))
jest.mock('../../services/harnesses/projectTrace', () => ({ projectTrace: (req: any) => mockAdapter('trace', req.params.runId) }))
const id = 'aa110000-1111-4444-abcd-123456789012'
const checkId = 'cc110000-1111-4444-abcd-123456789012'
const runId = 'run_123456789'
function api(operation: string, resourceType = 'HARNESS', override: any = {}) {
    const app = express()
    app.use(express.json(), (req, _res, next) => {
        const key = { workspaceId: 'test', id: 'key' }
        req.user = { activeWorkspaceId: 'test', apiKeyId: 'key', ...override.user }
        const routeAdmission = { operation, resource: { resourceType, resourceId: id }, workspaceId: 'test', ...override.grant }
        Object.assign(req, { context: override.session ? undefined : { key, routeAdmission } })
        next()
    })
    app.use('/api/v1/projects', projectsRouter)
    return request(app)
}
const path = (action: string, kind = 'harness') => '/api/v1/projects/' + kind + '/' + id + '/' + action
beforeEach(() => {
    mockCharge.mockReset().mockResolvedValue(undefined)
    mockAdapter.mockReset().mockImplementation((...args) => ({ args }))
})
it.each([
    ['get', 'state', 'read', 'flow', 'state'],
    ['post', 'plan', 'read', 'flow', 'plan'],
    ['put', 'draft', 'write', 'flow', 'draft'],
    ['post', 'checks', 'check', 'anchor', 'checks'],
    ['get', 'checks/' + checkId, 'check', 'anchor', 'check'],
    ['post', 'publish', 'publish', 'flow', 'publish']
] as const)('dispatches %s %s once after admission', async (method, endpoint, scope, flow, action) => {
    for (const kind of ['chatflow', 'harness', 'dashflow']) {
        const response = await api('project:' + scope, kind.toUpperCase())
            [method](path(endpoint, kind))
            .expect(200)
        expect(response.headers['cache-control']).toBe('no-store')
        expect(response.body.args).toEqual([
            kind === 'dashflow' ? 'dashboard' : flow,
            action,
            { id, kind, ...(endpoint.includes('/') ? { checkId } : {}) }
        ])
    }
    expect(mockCharge).toHaveBeenCalledTimes(3)
    expect(mockAdapter).toHaveBeenCalledTimes(3)
})
it('dispatches dashboard lifecycle, archive and delete on the matching scopes', async () => {
    await api('project:read', 'DASHFLOW').get(path('lifecycle', 'dashflow')).expect(200)
    await api('project:publish', 'DASHFLOW').post(path('archive', 'dashflow')).send({ revision: 2, archived: true }).expect(200)
    await api('project:delete', 'DASHFLOW')
        .delete('/api/v1/projects/dashflow/' + id)
        .send({ revision: 3 })
        .expect(200)
    await api('project:publish', 'DASHFLOW')
        .delete('/api/v1/projects/dashflow/' + id)
        .send({ revision: 3 })
        .expect(403)
    await api('project:read', 'HARNESS').get(path('lifecycle')).expect(403)
    expect(mockAdapter.mock.calls).toEqual([
        ['lifecycle', 'lifecycle', { id, kind: 'dashflow' }],
        ['lifecycle', 'archive', { id, kind: 'dashflow' }],
        ['lifecycle', 'delete', { id, kind: 'dashflow' }]
    ])
})
it('binds discovery and traces separately', async () => {
    await api('project:read')
        .get(path('discovery'))
        .expect(200, { args: ['discover'] })
    await api('project:trace')
        .get(path('trace/' + runId))
        .expect(200, { args: ['trace', runId] })
    await api('project:trace', 'CHATFLOW')
        .get(path('trace/' + runId, 'chatflow'))
        .expect(403)
    expect(mockCharge).toHaveBeenCalledTimes(2)
})
it('rejects ambient, mismatched and extra authority', async () => {
    for (const override of [
        { session: true },
        { user: { id: 'signed-in' } },
        { user: { apiKeyId: 'other' } },
        { user: { activeWorkspaceId: 'other' } },
        { grant: { workspaceId: 'elsewhere' } },
        { grant: { resource: { resourceType: 'HARNESS', resourceId: checkId } } }
    ]) {
        await api('project:read', 'HARNESS', override).get(path('state')).expect(403)
    }
    await api('project:read', 'CHATFLOW').get(path('state')).expect(403)
    await api('project:write').post(path('publish')).expect(403)
    await api('project:read')
        .get(path('state') + '?workspace=other')
        .expect(400)
    await api('project:read').get(path('state')).send({ id: checkId }).expect(400)
    expect(mockCharge).not.toHaveBeenCalled()
    expect(mockAdapter).not.toHaveBeenCalled()
})
it('preserves quota responses and strips provider details', async () => {
    mockCharge.mockRejectedValueOnce(Object.assign(new AppError(429, 'provider secret'), { retryAfterSeconds: 30 }))
    const limited = await api('project:read').get(path('state')).expect(429)
    expect(limited.headers['retry-after']).toBe('30')
    expect(limited.text).not.toContain('provider secret')
    expect(mockAdapter).not.toHaveBeenCalled()
    mockAdapter.mockRejectedValueOnce(new Error('provider secret'))
    const failed = await api('project:read').get(path('state')).expect(500)
    expect(failed.text).not.toContain('provider secret')
})

jest.mock('../../services/flow-drafts/projectCreate', () => ({
    projectCreate: (req: any, action: string) => mockAdapter('creator', action, req.params)
}))
it.each(['chatflow', 'harness', 'dashflow'])('binds pre-target routes to the dedicated %s grant only', async (kind) => {
    const operation = 'project:create:' + kind
    const bare = { grant: { resource: undefined } }
    const base = '/api/v1/projects/' + kind
    await api(operation)
        .post(base + '/create')
        .expect(403)
    await api('project:write', '', bare)
        .post(base + '/create')
        .expect(403)
    await api('project:create:' + (kind === 'chatflow' ? 'harness' : 'chatflow'), '', bare)
        .get(base + '/catalog')
        .expect(403)
    await api(operation, '', bare)
        .get(base + '/catalog?team=other')
        .expect(400)
    expect(mockCharge).not.toHaveBeenCalled()
    await api(operation, '', bare)
        .get(base + '/catalog')
        .expect(200)
    await api(operation, '', bare)
        .post(base + '/create')
        .send({})
        .expect(200)
    expect(mockCharge).toHaveBeenCalledTimes(2)
    expect(mockAdapter.mock.calls).toEqual([
        ['creator', 'catalog', { kind }],
        ['creator', 'create', { kind }]
    ])
})

jest.mock('../../services/flow-drafts/projectContract', () => ({
    projectContract: (_req: any, action: string) => mockAdapter('contract', action)
}))
it.each([
    ['get', 'contract', 'read', 'contract-export'],
    ['post', 'contract/diff', 'read', 'contract-diff'],
    ['put', 'contract/draft', 'write', 'contract-apply']
] as const)('requires a dedicated Harness scope for %s %s', async (method, endpoint, scope, action) => {
    const op = 'project:contract:' + scope
    await api(op)
        [method](path(endpoint))
        .expect(200, { args: ['contract', action] })
    await api('project:' + scope)
        [method](path(endpoint))
        .expect(403)
    await api(op, 'CHATFLOW')[method](path(endpoint, 'chatflow')).expect(403)
    await api(op, 'DASHFLOW')[method](path(endpoint, 'dashflow')).expect(403)
    expect(mockCharge).toHaveBeenCalledTimes(1)
})

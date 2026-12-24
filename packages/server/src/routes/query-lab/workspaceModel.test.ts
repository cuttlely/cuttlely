import express from 'express'
import request from 'supertest'
import { setTeamPermissionLookup } from '../../identity/rbac'
import router from './workspaceModel'

const prefs = new Map<string, unknown>()
const check = jest.fn()
const testModel = jest.fn(async () => ({ ok: true }))
jest.mock('../../services/query-lab/config', () => ({
    checkedQueryLabModel: (...args: any[]) => check(...args),
    testLabModel: () => testModel()
}))
jest.mock('../../services/harnesses', () => ({
    loadHarness: async () => ({
        dashStore: () => ({
            designerSettings: (id: string) => prefs.get(id) || {},
            saveDesignerSettings: (id: string, body: unknown) => prefs.set(id, body)
        })
    })
}))
jest.mock('../../services/query-lab/rateLimit', () => ({
    queryLabRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
    queryLabModelRateLimit: (_req: unknown, _res: unknown, next: () => void) => next()
}))
const model = { provider: 'chatOpenAI', model: 'example', credentialId: 'test-ref', temperature: 0 }
function app(id = 'owner', workspaceId = 'A', key = false) {
    const server = express()
    server.use(express.json())
    server.use((req, _res, next) => {
        req.user = { id, activeWorkspaceId: workspaceId, activeOrganizationId: 'org', ...(key ? { apiKeyId: 'key' } : {}) } as Express.User
        next()
    })
    server.use('/', router)
    server.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) =>
        res.status(error.statusCode || 500).json({ message: error.message })
    )
    return request(server)
}
beforeEach(() => {
    prefs.clear()
    jest.clearAllMocks()
    setTeamPermissionLookup({ accessFor: async (id) => ({ owner: id === 'owner', permissions: ['chatflows:config'] }) })
})
afterEach(() => setTeamPermissionLookup(null))
it('allows only the interactive owner to manage or test the model and exposes just availability to harness builders', async () => {
    const body = { workspaceId: 'A', model }
    for (const client of [app('editor'), app('owner', 'A', true)]) {
        await client.get('/').expect(403)
        await client.put('/').send(body).expect(403)
        await client.post('/test').send(body).expect(403)
    }
    await app()
        .put('/')
        .send({ ...body, workspaceId: 'B' })
        .expect(409)
    await app()
        .put('/')
        .send({ ...body, model: { ...model, password: 'rejected' } })
        .expect(400)
    expect(prefs.size).toBe(0)
    await app().post('/test').send(body).expect(200)
    expect(testModel).toHaveBeenCalledTimes(1)
    expect(prefs.size).toBe(0)
    await app().put('/').send(body).expect(204)
    expect(check).toHaveBeenCalledWith(model, 'A')
    await app().get('/').expect(200, body)
    await app('editor').get('/availability').expect(200, { configured: true })
    await app('owner', 'B').get('/').expect(200, { workspaceId: 'B', model: null })
    await app().put('/').send({ workspaceId: 'A', model: null }).expect(204)
    await app('editor').get('/availability').expect(200, { configured: false })
})

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes } from 'crypto'
import express, { Request } from 'express'
import request from 'supertest'
import { findCredential, CLI_SESSION_SERVICE } from './credentials'
import { cliBrowserOnly } from './cliBoundary'
import { cliApprove, cliLogout, cliOptions, cliSession } from './cliSession'
import { createAccessKey, target } from './management'

const workspaceId = 'workspace'
const userId = 'viewer'
const chat = { kind: 'CHATFLOW', id: 'bbbbbbbb-aaaa-4000-8000-111111111111' }
const harness = { kind: 'HARNESS', id: 'cccccccc-aaaa-4000-8000-111111111111' }
const board = { kind: 'DASHFLOW', id: 'dddddddd-aaaa-4000-8000-111111111111' }
let mockPermissions: string[] | null
let mockMode: string
let mockRows: Record<string, any[]>
const mockStore: any = {
    getRepository(entity: { name: string }) {
        const rows = (mockRows[entity.name] ||= [])
        const matches = (where: any) => (row: any) => Object.entries(where).every(([key, value]) => value === row[key])
        return {
            findBy: async (where: any) => rows.filter(matches(where)),
            find: async ({ where, skip = 0, take = rows.length }: any) => rows.filter(matches(where)).slice(skip, skip + take),
            findOneBy: async (where: any) => rows.find(matches(where)),
            create: (object: any) => object,
            save: async (object: any) => {
                if (object.digest && rows.some(matches({ digest: object.digest }))) throw Object.assign(new Error(), { code: '23505' })
                rows.push(...[object].flat())
                return object
            },
            update: async (where: any, patch: any) => {
                const filtered = rows.filter(matches(where))
                for (const row of filtered) Object.assign(row, patch)
                return { affected: filtered.length }
            }
        }
    },
    transaction: async (fn: any) => {
        const before = structuredClone(mockRows)
        try {
            return await fn(mockStore)
        } catch (error) {
            mockRows = before
            throw error
        }
    },
    connection: { options: { type: 'sqlite' } },
    query: jest.fn()
}
jest.mock('../../utils', () => ({ getEncryptionKey: async () => 'synthetic' }))
jest.mock('../../identity/rbac', () => ({
    resolveTeamAccess: async () => ({ owner: false, permissions: mockPermissions })
}))
jest.mock('../../identity/auditLog', () => ({ safeRecordAudit: jest.fn() }))
jest.mock('../../identity/directory', () => ({ sqlFromDataSource: jest.fn() }))
jest.mock('./rollout', () => ({
    accessRollout: () => mockMode,
    requireAccessRollout: () => {
        if (mockMode !== 'on') throw new (require('./errors').AppError)(503, 'Off')
    }
}))
jest.mock('./data', () => ({ accessData: async () => mockStore }))
jest.mock('../apikey', () => ({
    __esModule: true,
    default: { getApiKey: async (secret: string) => (await require('./credentials').findCredential(mockStore, secret))?.key }
}))
jest.mock('../harnesses/apiAccess', () => ({ referencedHarnessNames: (raw: string) => JSON.parse(raw).dependencies || [] }))
jest.mock('../harnesses', () => ({ __esModule: true, default: { getHarness: async () => ({ chatflowId: harness.id }) } }))
jest.mock('../dashflows/enabled', () => ({ dashFlowsEnabled: () => true }))
jest.mock('../dashflows', () => ({
    runtime: async () => ({
        dashStore: () => ({ list: () => mockRows.boards, get: () => mockRows.boards[0] }),
        externalDashflowPayload: (body: unknown) => body
    })
}))

const app = express()
app.use(express.json())
const sessionUrls = ['/session', '/api/v1/verify/apikey/cli-session']
app.get(sessionUrls, cliSession)
app.delete(sessionUrls, cliLogout)
app.use((req, _res, next) => {
    if (!req.headers.anonymous)
        req.user = {
            activeWorkspaceId: workspaceId,
            id: userId,
            email: 'user@example.invalid',
            permissions: [],
            apiKeyId: req.headers.key ? 'key' : undefined
        }
    next()
})
app.get('/options', cliOptions)
app.post('/approve', cliApprove)
app.post(
    '/api/v1/apikey/cli-approve',
    (req, _res, next) => {
        Object.assign(req, { cuttlelyIdentity: true })
        next()
    },
    cliBrowserOnly,
    cliApprove
)
app.post('/keys', createAccessKey)
app.get('/keys/:id', (req, res, next) => {
    void target(req).then(() => res.sendStatus(200), next)
})
app.use((error: any, _req: Request, res: express.Response, _next: express.NextFunction) =>
    res.status(error.statusCode || 500).json({ message: error.message })
)

let token: string
let approval: any
beforeEach(() => {
    mockMode = 'on'
    mockRows = {
        Workspace: [{ id: workspaceId, name: 'Example', organizationId: 'org' }],
        Organization: [{ id: 'org' }],
        User: [{ id: userId, status: 'active' }],
        ChatFlow: [
            { id: chat.id, name: 'Chat', workspaceId, type: chat.kind, flowData: '{}', apiAccessMode: 'private', cliUnpublished: false },
            {
                id: harness.id,
                name: 'Team',
                workspaceId,
                type: harness.kind,
                flowData: '{}',
                apiAccessMode: 'private',
                cliUnpublished: false
            },
            { id: 'aaaaaaaa-aaaa-4000-8000-111111111111', workspaceId: 'other', type: harness.kind, apiAccessMode: 'private' },
            { id: 'eeeeeeee-aaaa-4000-8000-111111111111', workspaceId, type: chat.kind, apiAccessMode: 'private', isPublic: true }
        ],
        boards: [{ id: board.id, definition: { title: 'Board', harness: 'Team' }, publicToken: null }]
    }
    mockPermissions = ['chatflows:view']
    token = 'ctu_cli_' + randomBytes(32).toString('base64url')
    approval = { userId, workspaceId, projects: [chat], edit: false, challenge: createHash('sha256').update(token).digest('hex') }
})
const session = () =>
    request(app)
        .get('/session')
        .set('Authorization', 'Bearer ' + token)
it('binds a temporary credential to one user and private project without disclosing bearer material', async () => {
    expect((await session()).status).toBe(401)
    const options = await request(app).get('/options').expect(200)
    expect(options.body.projects).toEqual([
        { ...chat, name: 'Chat', canEdit: false },
        { ...harness, name: 'Team', canEdit: false }
    ])
    const issued = await request(app).post('/approve').send(approval).expect(200)
    expect(issued.body).toMatchObject({
        workspaceId,
        workspaceName: 'Example',
        projects: [{ ...chat, name: 'Chat' }],
        scopes: ['project:read']
    })
    expect(Date.parse(issued.body.expiresAt) - Date.now()).toBeCloseTo(8 * 3600000, -4)
    expect(JSON.stringify([issued.body, mockRows])).not.toContain(token)
    expect(JSON.stringify([issued.body, mockRows])).not.toContain(approval.challenge)
    expect(mockRows.ApiKeyResource).toEqual([{ principalId: expect.any(String), resourceType: chat.kind, resourceId: chat.id }])
    expect(mockRows.ApiKey[0]).toMatchObject({
        ownerUserId: userId,
        workspaceId,
        permissions: ['chatflows:view'],
        accessPolicy: { allResources: false, service: CLI_SESSION_SERVICE }
    })
    expect((await session()).body).toEqual(issued.body)
    expect(await findCredential(mockStore, 'ctu_cli_' + approval.challenge)).toBeUndefined()
    await request(app)
        .get('/keys/' + mockRows.ApiKey[0].id)
        .expect(403)
    await request(app).post('/approve').send(approval).expect(409)
    await request(app)
        .delete('/session')
        .set('Authorization', 'Bearer ' + token)
        .expect(200, { revoked: true })
    expect(await findCredential(mockStore, token)).toBeUndefined()
    expect((await session()).status).toBe(401)
    await request(app).post('/approve').send(approval).expect(409)
})
it('rejects stale approvals, API-key actors, invalid inputs, other teams, excessive access and disabled enforcement', async () => {
    for (const patch of [
        { workspaceId: 'other' },
        { userId: 'other' },
        { projects: [] },
        { edit: true },
        { challenge: 'bad' },
        { scopes: ['project:publish'] },
        { projects: [{ kind: 'HARNESS_REF', id: harness.id }] },
        { projects: [{ kind: harness.kind, id: mockRows.ChatFlow[2].id }] },
        { projects: [{ kind: chat.kind, id: mockRows.ChatFlow[3].id }] },
        { projects: [board] }
    ]) {
        const r = await request(app)
            .post('/approve')
            .send({ ...approval, ...patch })
        expect([400, 403, 409]).toContain(r.status)
    }
    for (const header of ['anonymous', 'key'])
        expect([401, 403]).toContain((await request(app).post('/approve').set(header, 'true').send(approval)).status)
    await request(app)
        .post('/keys')
        .send({ accessPolicy: { service: CLI_SESSION_SERVICE } })
        .expect(400)
    mockMode = 'off'
    expect((await request(app).get('/options').expect(503)).body.code).toBe('CLI_ENFORCEMENT_REQUIRED')
    await request(app).post('/approve').send(approval).expect(503)
    expect(mockRows.ApiKey || []).toHaveLength(0)
})
it('pins required Harness references without granting direct Harness access', async () => {
    mockPermissions = ['chatflows:view', 'dashflows:design']
    await request(app)
        .post('/approve')
        .send({ ...approval, projects: [board], edit: true })
        .expect(200)
    expect(mockRows.ApiKeyResource.map((r) => [r.resourceType, r.resourceId]).sort()).toEqual([
        ['DASHFLOW', board.id],
        ['HARNESS_REF', harness.id]
    ])
    expect((await session()).body.scopes).toEqual(['project:read', 'project:write'])
    mockRows.ChatFlow[1].isPublic = true
    expect([401, 403]).toContain((await session()).status)
})
it('fails closed on membership loss, expiry, deactivation, and changed access to the requested project', async () => {
    await request(app).post('/approve').send(approval).expect(200)
    mockPermissions = null
    expect((await session()).status).toBe(401)
    mockPermissions = []
    expect([401, 403]).toContain((await session()).status)
    mockPermissions = ['chatflows:view']
    mockRows.User[0].status = 'inactive'
    expect((await session()).status).toBe(401)
    mockRows.User[0].status = 'active'
    mockRows.ChatFlow[0].workspaceId = 'other'
    expect([401, 403]).toContain((await session()).status)
    mockRows.ApiKeyCredential[0].expiresAt = new Date(0)
    expect(await findCredential(mockStore, token)).toBeUndefined()
})

// Run the shipped entry point in separate processes. Only the database, identity and
// interactive sign-in are fixtures. The bearer never reaches the simulated browser.
it('pairs a terminal on loopback, remembers the team for whoami and revokes on logout', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cuttlely-signin-'))
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Loopback server is unavailable.')
    const origin = 'http://127.0.0.1:' + address.port
    const cli = (...args: string[]) =>
        spawn(process.execPath, [join(__dirname, '../../../../cli/bin/cuttlely.js'), ...args], {
            cwd: home,
            env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot },
            timeout: 12000
        })
    const login = cli('login', '--no-browser', '--server', origin)
    const exited = once(login, 'close')
    try {
        let prompt = ''
        for await (const chunk of login.stderr) {
            prompt += chunk
            if (prompt.includes('Keep this code private.')) break
        }
        const suffix = prompt.match(/cli-login\?challenge=([a-f0-9]{56})/)?.[1]
        const code = prompt.match(/[A-F0-9]{4}-[A-F0-9]{4}/)?.[0]
        if (!suffix || !code) throw new Error('CLI did not show a pairing prompt.')
        await request(server)
            .post('/api/v1/apikey/cli-approve')
            .set('Origin', origin)
            .set('x-request-from', 'internal')
            .set('Sec-Fetch-Site', 'same-origin')
            .send({ ...approval, challenge: code.replace('-', '').toLowerCase() + suffix })
            .expect(200)
        expect((await exited)[0]).toBe(0)
        const whoami = cli('whoami', '--output', 'json')
        let output = ''
        whoami.stdout.on('data', (chunk) => {
            output += chunk
        })
        expect((await once(whoami, 'close'))[0]).toBe(0)
        expect(JSON.parse(output).data).toMatchObject({ workspaceId, projects: [{ ...chat, name: 'Chat' }], scopes: ['project:read'] })
        expect(output.includes('ctu_cli_')).toBe(false)
        expect((await once(cli('logout'), 'close'))[0]).toBe(0)
        expect(mockRows.ApiKeyCredential[0].revokedAt).toBeInstanceOf(Date)
        expect(existsSync(join(home, '.cuttlely-cli', 'session.json'))).toBe(false)
    } finally {
        login.kill()
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        rmSync(home, { recursive: true, force: true })
    }
}, 20000)

it('offers only projects that can be approved together when a linked Harness is public', async () => {
    mockPermissions = ['chatflows:view', 'dashflows:design']
    mockRows.ChatFlow[1].isPublic = true
    const { body } = await request(app).get('/options').expect(200)
    expect(body.projects).toEqual([{ ...chat, name: 'Chat', canEdit: false }])
    expect(body.unavailable).toEqual([{ kind: 'DASHFLOW', name: 'Board' }])
    expect(JSON.stringify(body)).not.toContain(harness.id)
    const projects = body.projects.map(({ kind, id }: any) => ({ kind, id }))
    await request(app)
        .post('/approve')
        .send({ ...approval, projects })
        .expect(200)
    expect((await session()).body.projects).toEqual([{ ...chat, name: 'Chat' }])
})
it('checks nested references and dashboard visibility before selection without exposing dependency details', async () => {
    mockPermissions = ['chatflows:view', 'dashflows:design']
    mockRows.ChatFlow[0].flowData = JSON.stringify({ dependencies: ['Team'] })
    mockRows.ChatFlow[1].flowData = JSON.stringify({ dependencies: ['hidden-name'] })
    const { body } = await request(app).get('/options').expect(200)
    expect(body.projects).toEqual([])
    expect(body.unavailable).toHaveLength(3)
    expect(JSON.stringify(body)).not.toContain('hidden-name')
    mockRows.ChatFlow[1].flowData = '{}'
    mockRows.boards[0].definition.visibility = 'private'
    expect((await request(app).get('/options')).body.projects.map((p: any) => p.id)).toEqual([chat.id, harness.id])
})
it('rechecks every selection after listing and never approves a partial grant when a link changes', async () => {
    mockPermissions = ['chatflows:view', 'dashflows:design']
    const projects = (await request(app).get('/options')).body.projects.map(({ kind, id }: any) => ({ kind, id }))
    expect(projects).toEqual([chat, harness, board])
    mockRows.boards[0].definition.harness = 'Unavailable'
    await request(app)
        .post('/approve')
        .send({ ...approval, projects })
        .expect(403)
    expect(mockRows.ApiKey || []).toHaveLength(0)
    await request(app).post('/approve').send(approval).expect(200)
})

it('lists eligible projects across page boundaries without exposing canvas data', async () => {
    for (let n = 0; n < 30; n++) {
        mockRows.ChatFlow.push({
            ...mockRows.ChatFlow[0],
            id: n.toString().padStart(8, '0') + chat.id.slice(8),
            flowData: '{"internal":"private-content"}'
        })
    }
    const { body } = await request(app).get('/options').expect(200)
    expect(new Set(body.projects.map((p: any) => p.id)).size).toBe(32)
    expect(JSON.stringify(body)).not.toContain('private-content')
})

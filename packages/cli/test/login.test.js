import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../lib/cli.js'

const server = 'https://studio.example.test'
const endpoint = server + '/api/v1/verify/apikey/cli-session'
const id = '11111111-2222-3333-4444-555555555555'
const project = { kind: 'HARNESS', id, name: 'City guide' }

async function fixture(t) {
    const home = await mkdtemp(join(tmpdir(), 'login-test-'))
    t.after(() => rm(home, { recursive: true, force: true }))
    const info = {
        workspaceId: 'workspace-1',
        workspaceName: 'Marketing',
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        projects: [project],
        scopes: ['project:read']
    }
    const seen = []
    const opened = []
    async function call(args, env = {}, fetch = () => Response.json(info)) {
        const out = [],
            err = []
        const code = await main(args, {
            home,
            env,
            open: (url) => opened.push(url),
            out: (s) => out.push(s),
            err: (s) => err.push(s),
            fetch: (url, options) => {
                seen.push({ url, ...options })
                return fetch(url, options)
            }
        })
        const raw = [...out, ...err].join('\n')
        assert.doesNotMatch(raw, /ctu_cli_[\w-]{43}/)
        return { code, raw, out, err }
    }
    return { home, info, call, seen, opened, file: join(home, '.cuttlely-cli', 'session.json') }
}

test('browser pairing, session reuse, name resolution and revocation on the same server', async (t) => {
    const { call, seen, opened, file } = await fixture(t)
    const login = await call(['login', '--server', server + '/', '--output', 'json'])
    assert.equal(login.code, 0, login.raw)
    assert.equal(JSON.parse(login.out[0]).data.workspaceName, 'Marketing')
    assert.equal(seen[0].url, endpoint)
    const bearer = seen[0].headers.Authorization
    assert.match(bearer, /^Bearer ctu_cli_[\w-]{43}$/)
    const hash = createHash('sha256').update(bearer.slice(7)).digest('hex')
    assert.deepEqual(opened, [server + '/cli-login?challenge=' + hash.slice(8)])
    assert.ok(login.err.join(' ').includes((hash.slice(0, 4) + '-' + hash.slice(4, 8)).toUpperCase()))
    if (process.platform !== 'win32') assert.equal((await lstat(file)).mode & 0o777, 0o600)
    assert.ok(!(await readFile(file, 'utf8')).includes('City guide'))
    const who = await call(['whoami'])
    assert.match(who.raw, /City guide/)
    const state = await call(['project', 'state', 'City guide', '--kind', 'HARNESS'], {}, (url) =>
        url === endpoint
            ? Response.json({
                  workspaceId: 'workspace-1',
                  workspaceName: 'Marketing',
                  expiresAt: new Date(Date.now() + 10000).toISOString(),
                  projects: [project],
                  scopes: ['project:read']
              })
            : Response.json({ kind: 'HARNESS', id, liveRevision: 'a'.repeat(64), draftHash: null })
    )
    assert.equal(state.code, 0, state.raw)
    assert.equal(seen.at(-1).url, server + '/api/v1/projects/harness/' + id + '/state')
    const logout = await call(['logout'], {}, () => Response.json({ revoked: true }))
    assert.equal(logout.code, 0, logout.raw)
    assert.equal(seen.at(-1).method, 'DELETE')
    assert.equal(seen.at(-1).url, endpoint)
    assert.ok(seen.every((req) => req.headers.Authorization === bearer && req.redirect === 'manual'))
    await assert.rejects(lstat(file), { code: 'ENOENT' })
    assert.notEqual((await call(['whoami'])).code, 0)
})

const loginFlags = ['login', '--no-browser', '--server', server]
const stateFlags = ['project', 'state', id, '--kind', 'HARNESS']

test('a session never follows server overrides, redirects, key-based flows or a second login', async (t) => {
    const { call, seen, opened } = await fixture(t)
    const keyEnv = { CUTTLELY_API_KEY: 'explicit-key' }
    assert.notEqual((await call(loginFlags, keyEnv)).code, 0)
    assert.equal(seen.length, 0)
    assert.equal((await call(loginFlags)).code, 0)
    assert.equal(opened.length, 0)
    const other = 'https://some-other-instance.example.test'
    for (const args of [['whoami'], ['logout'], stateFlags, ['doctor']]) {
        assert.notEqual((await call([...args, '--server', other])).code, 0)
        assert.notEqual((await call(args, { CUTTLELY_URL: other })).code, 0)
    }
    assert.notEqual((await call(loginFlags)).code, 0)
    assert.notEqual((await call(stateFlags, keyEnv)).code, 0)
    assert.notEqual((await call(['project', 'pull', id, '--server', server, '--out', 'unused'])).code, 0)
    assert.notEqual((await call(['run', id, '--input', 'example'])).code, 0)
    assert.equal(seen.length, 1)
    const response = await call(['whoami'], {}, () => Response.redirect(other))
    assert.equal(response.code, 2)
    assert.equal(seen.at(-1).redirect, 'manual')
    assert.equal(seen.length, 2)
    await call([...stateFlags, '--server', other], keyEnv, () =>
        Response.json({ kind: 'HARNESS', id, liveRevision: 'b'.repeat(64), draftHash: null })
    )
    assert.equal(seen.at(-1).headers.Authorization, 'Bearer explicit-key')
    assert.ok(seen.at(-1).url.startsWith(other + '/api/'))
})

test('doctor confirms the session and checks the public version without sending credentials there', async (t) => {
    const { call, seen, info } = await fixture(t)
    assert.equal((await call(loginFlags)).code, 0)
    const result = await call(['doctor'], {}, (url) => {
        if (url.endsWith('/ping')) return new Response('pong')
        if (url.endsWith('/version')) return Response.json({ version: '2.4.0' })
        if (url === endpoint) return Response.json(info)
        return new Response('', { status: 403 })
    })
    assert.equal(result.code, 0, result.raw)
    assert.match(result.raw, /2\.4\.0/)
    assert.deepEqual(
        seen.map((req) => Boolean(req.headers.Authorization)),
        [true, false, false, true]
    )
    assert.equal(seen.at(-1).url, endpoint)
})

test('requires a unique project name within the requested kind and rejects malformed authority', async (t) => {
    const { call, seen, info } = await fixture(t)
    assert.equal((await call(loginFlags)).code, 0)
    const args = ['project', 'state', project.name, '--kind', 'HARNESS']
    for (const projects of [[], [project, project], [{ ...project, kind: 'CHATFLOW' }], [{ ...project, id: '../wrong-target' }]]) {
        assert.notEqual((await call(args, {}, () => Response.json({ ...info, projects }))).code, 0)
    }
    assert.ok(seen.every((r) => r.url === endpoint))
    assert.notEqual((await call(['whoami'], {}, () => Response.json({ ...info, scopes: ['project:read', 'project:publish'] }))).code, 0)
})

test('invalid servers and unapproved attempts never leave a credential', async (t) => {
    const { call, seen, file, opened } = await fixture(t)
    for (const url of ['http://example.test', 'https://example.test/a', 'https://wrong@example.test']) {
        assert.notEqual((await call(['login', '--server', url])).code, 0)
    }
    assert.equal(opened.length, 0)
    assert.equal(seen.length, 0)
    for (const status of [400, 404])
        assert.match((await call(loginFlags, {}, () => new Response('', { status }))).raw, /does not offer CLI/)
    const attempt = await call([...loginFlags, '--timeout', '1'], {}, () => new Response('', { status: 401 }))
    assert.match(attempt.raw, /Sign-in timed out/)
    await assert.rejects(lstat(file), { code: 'ENOENT' })
    assert.notEqual(seen[0].headers.Authorization, seen[1].headers.Authorization)
})

test('only remove the matching credential after confirmed server revocation or expiry', async (t) => {
    const { call, seen, file } = await fixture(t)
    assert.equal((await call(loginFlags)).code, 0)
    const initial = await readFile(file)
    assert.notEqual((await call(['logout'], {}, () => new Response('', { status: 503 }))).code, 0)
    assert.equal(seen.length, 2)
    assert.deepEqual(await readFile(file), initial)
    assert.equal((await call(['logout'], {}, () => new Response('', { status: 401 }))).code, 0)
    await assert.rejects(lstat(file), { code: 'ENOENT' })
})

test(
    'group-readable and symlinked session paths are rejected before sending a request',
    { skip: process.platform === 'win32' },
    async (t) => {
        const { call, seen, file, home } = await fixture(t)
        assert.equal((await call(loginFlags)).code, 0)
        await chmod(file, 0o640)
        assert.notEqual((await call(['whoami'])).code, 0)
        await rm(file)
        await symlink(join(home, 'nonexistent'), file)
        assert.notEqual((await call(loginFlags)).code, 0)
        await rm(join(home, '.cuttlely-cli'), { recursive: true })
        await symlink(home, join(home, '.cuttlely-cli'))
        assert.notEqual((await call(loginFlags)).code, 0)
        assert.equal(seen.length, 1)
    }
)

test('a checkout, including a linked Git worktree, cannot receive a session file', async (t) => {
    const { home, call, seen, file } = await fixture(t)
    await writeFile(join(home, '.git'), 'gitdir: ../example')
    assert.notEqual((await call(loginFlags)).code, 0)
    assert.equal(seen.length, 0)
    await assert.rejects(lstat(file), { code: 'ENOENT' })
})

test(
    'revoke on unsafe storage after approval and never save into a substituted directory',
    { skip: process.platform === 'win32' },
    async (t) => {
        const { home, call, info, seen } = await fixture(t)
        const other = await mkdtemp(join(home, 'replacement-'))
        const result = await call(loginFlags, {}, async (_, options) => {
            if (options.method === 'DELETE') return Response.json({ revoked: true })
            const old = join(home, '.cuttlely-cli')
            await rm(old, { recursive: true })
            await symlink(other, old)
            return Response.json(info)
        })
        assert.notEqual(result.code, 0)
        assert.deepEqual(
            seen.map((req) => req.method),
            ['GET', 'DELETE']
        )
        await assert.rejects(lstat(join(other, 'session.json')), { code: 'ENOENT' })
    }
)

test('expiry is checked before transmission and a fresh login can replace an expired session', async (t) => {
    const { call, seen, info } = await fixture(t)
    assert.equal((await call(loginFlags)).code, 0)
    const later = Date.parse(info.expiresAt) + 1
    t.mock.method(Date, 'now', () => later)
    assert.match((await call(stateFlags)).raw, /expired/)
    assert.equal(seen.length, 1)
    info.expiresAt = new Date(later + 3600000).toISOString()
    assert.equal((await call(loginFlags)).code, 0)
    assert.equal(seen.length, 2)
    assert.notEqual(seen[0].headers.Authorization, seen[1].headers.Authorization)
})

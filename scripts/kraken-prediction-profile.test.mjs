import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { nativePackageRoot } from './kraken-package-fixture.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..')
const page = 'http://catalog.example.invalid/shipping'
const question = 'List the headings on ' + page + '.'
const ip = '11.111.32.2'
async function until(predicate) {
    const deadline = performance.now() + 5000
    while (!predicate() && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.ok(predicate(), 'expected active reservation')
}

for (const managedFiles of [true, false]) {
    test(
        'signed owner predictions ' + (managedFiles ? 'wait for the physical profile' : 'overlap without a physical profile'),
        {
            skip: process.env.CUTTLELY_TEST_STATIC_PAGE_REQUIRED !== '1' && 'requires isolated static-page fixture',
            timeout: 120000
        },
        async (t) => {
            assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
            assert.deepEqual(
                (await lookup('catalog.example.invalid', { all: true })).map((x) => x.address),
                [ip]
            )
            assert(
                !fs
                    .readFileSync('/proc/net/route', 'utf8')
                    .split('\n')
                    .some((row) => /^\S+\s+00000000\s/.test(row))
            )
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-profile-turns-'))
            const port = await freePort(),
                base = 'http://127.0.0.1:' + port + '/api/v1/'
            const model = randomUUID(),
                name = 'field-team',
                account = { email: 'qa@example.invalid', password: randomUUID() + 'Aa1!' }
            const env = dataEnv(dir, port, {
                CUTTLELY_NATIVE_PRIME_TEAMS: name,
                CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
                CUTTLELY_LOCAL_USERS: 'true',
                CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
                CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
                INBOUND_ACCESS_V2: 'on',
                CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
                CUTTLELY_ANALYST: 'off',
                QA_STATIC_MODEL_PIDS: path.join(dir, 'pids'),
                QA_STATIC_MODEL: model
            })
            let gate,
                active = 0,
                peak = 0,
                visits = 0,
                app,
                ledger
            const fixture = http.createServer(async (req, res) => {
                if (
                    req.method !== 'GET' ||
                    req.headers.host !== 'catalog.example.invalid' ||
                    req.url !== '/shipping' ||
                    req.headers.authorization ||
                    req.headers.cookie
                )
                    return res.writeHead(403).end()
                visits++
                active++
                peak = Math.max(peak, active)
                try {
                    if (gate) {
                        if (active === 4) gate.resolve()
                        await gate.promise
                    }
                    const heading = 'Shipping desk ghp_' + 'Q'.repeat(36)
                    res.writeHead(200, { 'Content-Type': 'text/html' }).end(
                        `<title>${heading}</title><main><h1>${heading}</h1><p>Shipping reference 1234abcd.</p></main>`
                    )
                } finally {
                    active--
                }
            })
            t.after(async () => {
                gate?.resolve()
                try {
                    await app?.stop()
                } finally {
                    ledger?.close()
                    fixture.closeAllConnections()
                    await new Promise((resolve) => fixture.close(resolve))
                    fs.rmSync(dir, { recursive: true, force: true })
                }
            })
            fixture.listen(80, ip)
            await once(fixture, 'listening')
            const target = nativePackageRoot() || root
            const dualEngine = managedFiles && !fs.existsSync(path.join(target, 'packages/harness/native-distribution.json'))
            env.CUTTLELY_TEST_LEGACY_RUNTIME = dualEngine ? '1' : ''
            const selectionReceipt = path.join(dir, 'qa-engine-selection')
            const boot = async () => {
                app = await startServer(target, env, {
                    preload: [
                        path.join(import.meta.dirname, 'fixtures/kraken-static-page-provider.cjs'),
                        ...(dualEngine ? [path.join(import.meta.dirname, 'fixtures/kraken-prediction-engine-switch.cjs')] : [])
                    ]
                })
                await waitForPing(base.slice(0, -8), app)
            }
            await boot()
            const login = await request(base + 'auth/local/login', { method: 'POST', body: account })
            assert.equal(login.status, 200)
            const operator = async (route, method, body) => {
                const got = await request(base + route, { method, body, cookie: login.cookie })
                assert.equal(got.status, 200, route)
                return got.json
            }
            const credential = await operator('credentials', 'POST', {
                name: 'QA',
                credentialName: 'xaiApi',
                plainDataObj: { xaiApiKey: model }
            })
            const graph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/field-team.canvas.json'))).flowData)
            graph.nodes.find((n) => n.data.name === 'chatXAI').data.credential = credential.id
            if (!managedFiles) {
                const files = graph.nodes.find((n) => n.data.inputs?.specialistName === 'files')
                assert.ok(files)
                graph.nodes = graph.nodes.filter((n) => n !== files)
                graph.edges = graph.edges.filter((e) => e.target !== files.id && e.source !== files.id)
            }
            const flow = await operator('chatflows', 'POST', {
                type: 'HARNESS',
                name,
                apiAccessMode: 'private',
                flowData: JSON.stringify(graph)
            })
            const roster = await operator('harnesses/' + name, 'GET')
            assert.deepEqual(
                roster.specialists.map((role) => role.name).sort(),
                managedFiles ? ['api', 'browser', 'files', 'python'] : ['api', 'browser', 'python']
            )
            const keys = await operator('apikey', 'POST', {
                keyName: 'page-reader',
                permissions: ['chatflows:view'],
                accessPolicy: { scopes: ['predict', 'harness:run'] },
                resources: [{ resourceType: 'HARNESS', resourceId: flow.id }]
            })
            const key = keys.find((k) => k.keyName === 'page-reader')
            env.CUTTLELY_NATIVE_STATIC_PAGES = JSON.stringify([
                { workspaceId: roster.workspaceId, flowId: flow.id, generation: roster.createdAt, role: 'browser', url: page }
            ])
            await app.stop()
            await boot()
            const call = async (session = {}, signal = AbortSignal.timeout(30000)) => {
                const response = await fetch(base + 'prediction/' + flow.id, {
                    method: 'POST',
                    headers: { authorization: 'Bearer ' + key.apiKey, 'content-type': 'application/json' },
                    body: JSON.stringify({ question, mode: 'router', ...session }),
                    signal
                })
                return { status: response.status, body: await response.json() }
            }
            const owned = async () => {
                const got = await call()
                assert.equal(got.status, 200)
                assert.equal(got.body.text, 'Shipping desk')
                assert(got.body.chatId && got.body.sessionToken)
                return { chatId: got.body.chatId, sessionToken: got.body.sessionToken }
            }
            const first = await owned(),
                second = await owned()
            const usage = new DatabaseSync(path.join(dir, 'data', 'database.sqlite'), { readOnly: true })
            t.after(() => usage.close())
            const quota = () =>
                usage
                    .prepare("SELECT accepted FROM apikey_usage WHERE principalId=? AND period=? AND operation='predict'")
                    .get(key.id, new Date().toISOString().slice(0, 7))?.accepted || 0
            for (const { sessions, mixedGrants } of [
                { sessions: [{}, {}, {}, {}] },
                { sessions: [first, first] },
                ...(managedFiles ? [{ sessions: [{}, {}, {}, {}], mixedGrants: true }] : [])
            ]) {
                if (mixedGrants) {
                    // The selected reader keeps the same grant. A separate role requires the physical profile.
                    const python = graph.nodes.find((n) => n.data.inputs?.specialistName === 'python')
                    python.data.inputs.enableShell = true
                    await operator('chatflows/' + flow.id, 'PUT', { id: flow.id, type: 'HARNESS', name, flowData: JSON.stringify(graph) })
                    const saved = await operator('harnesses/' + name, 'GET')
                    assert.equal(saved.specialists.find((role) => role.name === 'python').shell, true)
                }
                const before = quota()
                visits = peak = 0
                gate = Promise.withResolvers()
                const timer = setTimeout(gate.resolve, 1200)
                let results
                try {
                    results = await Promise.all(sessions.map((session) => call(session)))
                } finally {
                    clearTimeout(timer)
                    gate.resolve()
                    gate = undefined
                }
                assert.equal(quota() - before, sessions.length, 'waiting reauthorization does not charge another operation')
                const distinct = sessions.length === 4,
                    successes = distinct ? 4 : 1
                assert.deepEqual(results.map((r) => r.status).sort(), distinct ? [200, 200, 200, 200] : [200, 409])
                assert.equal(peak, distinct && !managedFiles ? 4 : 1)
                assert.equal(visits, successes)
                const good = results.filter((r) => r.body.text === 'Shipping desk')
                assert.equal(new Set(good.map((r) => r.body.chatId)).size, successes)
            }
            if (!managedFiles) return
            ledger = new DatabaseSync(path.join(dir, 'harness-queue.sqlite'), { readOnly: true })
            const waiting = () => Boolean(ledger.prepare('SELECT 1 FROM turns WHERE session_key=?').get(name + ':' + second.chatId))
            // A second process can own the original exclusive mutex even when it has no chat
            // receipt. A signed HTTP wait must time out and leave both the other owner and disk intact.
            const locks = await import('../packages/harness/lock.mjs')
            const profile = await import('../packages/harness/profile.mjs')
            const originalRoot = process.env.CUTTLELY_DATA_DIR
            process.env.CUTTLELY_DATA_DIR = dir
            let exclusive
            try {
                exclusive = await locks.acquireTryProfileTurn(profile.tryProfileName(profile.tryIdForFlow(flow.id, 'api:' + key.id)))
                const before = visits
                const result = await call(second)
                assert.equal(result.status, 409)
                assert.equal(visits, before)
                assert.equal(waiting(), false)
                assert(exclusive.owner)
            } finally {
                if (exclusive) locks.releaseTryProfileTurn(exclusive)
                locks.closeQueueDb()
                if (originalRoot === undefined) delete process.env.CUTTLELY_DATA_DIR
                else process.env.CUTTLELY_DATA_DIR = originalRoot
            }
            for (const boundary of ['disconnect', 'publication', ...(dualEngine ? ['engine'] : []), 'credential']) {
                visits = 0
                gate = Promise.withResolvers()
                const leader = call(first)
                const ctrl = new AbortController()
                let follower
                try {
                    await until(() => visits === 1)
                    follower = call(second, ctrl.signal).catch((error) => {
                        if (error.name === 'AbortError') return { aborted: true }
                        throw error
                    })
                    await until(waiting)
                    if (boundary === 'disconnect') {
                        ctrl.abort()
                        await until(() => !waiting())
                    }
                    if (boundary === 'publication') {
                        graph.nodes.find((n) => n.data.inputs?.specialistName === 'browser').data.inputs.instructions +=
                            ' Report the headings.'
                        await operator('chatflows/' + flow.id, 'PUT', {
                            id: flow.id,
                            name,
                            type: 'HARNESS',
                            flowData: JSON.stringify(graph)
                        })
                    }
                    if (boundary === 'engine') {
                        app.child.kill('SIGUSR2')
                        await until(() => fs.existsSync(selectionReceipt) && fs.readFileSync(selectionReceipt, 'utf8') === 'bundled')
                    }
                    if (boundary === 'credential') await operator('apikey/' + key.id, 'DELETE')
                } finally {
                    gate.resolve()
                    gate = undefined
                }
                const [firstResult, next] = await Promise.all([leader, follower])
                if (boundary === 'disconnect') {
                    assert.equal(firstResult.status, 200)
                    assert.equal(next.aborted, true)
                }
                if (boundary === 'publication') {
                    assert([409, 422].includes(firstResult.status))
                    assert.equal(next.status, 409)
                }
                if (boundary === 'engine') {
                    assert.equal(firstResult.status, 200)
                    assert.equal(next.status, 200)
                    assert.equal(next.body.text, 'Shipping desk')
                    assert.equal(next.body.trace.engine, 'native')
                    assert.equal((await call()).status, 503, 'the next admission uses the newly selected unavailable runtime')
                    app.child.kill('SIGUSR2')
                    await until(() => fs.readFileSync(selectionReceipt, 'utf8') === 'native')
                }
                if (boundary === 'credential') {
                    assert.equal(firstResult.status, 200)
                    assert.equal(next.status, 403)
                }
                assert.equal(visits, boundary === 'engine' ? 2 : 1)
                assert.equal(waiting(), false)
            }
        }
    )
}

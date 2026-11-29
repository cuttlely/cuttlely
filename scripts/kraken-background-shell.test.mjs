import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..')
const fixture = path.join(import.meta.dirname, 'fixtures/kraken-background-shell-provider.cjs')
for (const queue of ['off', 'external'])
    test(
        `signed prediction and named routes resume isolated background shell jobs with the ${
            queue === 'off' ? 'inline' : queue
        } queue mode`,
        { timeout: 150000, skip: process.env.CUTTLELY_TEST_NATIVE_OFFLINE_REQUIRED !== '1' },
        async (t) => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-background-shell-routes-'))
            const port = await freePort()
            const base = 'http://127.0.0.1:' + port
            const account = { email: 'background@example.invalid', password: randomUUID() + 'Qa1!' }
            const name = 'qa-background-shell'
            const env = dataEnv(dir, port, {
                CUTTLELY_NATIVE_PRIME_TEAMS: name,
                CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
                CUTTLELY_LOCAL_USERS: 'true',
                CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
                CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
                CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
                INBOUND_ACCESS_V2: 'on',
                CUTTLELY_HARNESS_QUEUE: queue,
                CUTTLELY_ANALYST: 'off',
                QA_BACKGROUND_MODEL: randomUUID(),
                QA_BACKGROUND_VALUE: randomUUID()
            })
            delete env.CUTTLELY_NATIVE_OFFLINE_TERMINALS
            delete env.CUTTLELY_NATIVE_OFFLINE_PYTHON
            let app, worker
            t.after(async () => {
                try {
                    if (worker?.exitCode === null) {
                        const stopped = once(worker, 'exit')
                        worker.kill('SIGTERM')
                        await stopped
                    }
                    await app?.stop()
                } finally {
                    fs.rmSync(dir, { recursive: true, force: true })
                }
            })
            const boot = async () => {
                app = await startServer(root, env, { preload: [fixture] })
                await waitForPing(base, app)
            }
            await boot()
            const login = await request(base + '/api/v1/auth/local/login', { method: 'POST', body: account })
            assert.equal(login.status, 200)
            async function operator(route, body) {
                const response = await request(base + '/api/v1/' + route, { method: body ? 'POST' : 'GET', body, cookie: login.cookie })
                assert.equal(response.status, 200, route)
                return response.json
            }
            const credential = await operator('credentials', {
                name: 'Synthetic model',
                credentialName: 'xaiApi',
                plainDataObj: { xaiApiKey: env.QA_BACKGROUND_MODEL }
            })
            const graph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/upload.canvas.json'))).flowData)
            graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
            const flow = await operator('chatflows', {
                type: 'HARNESS',
                name,
                apiAccessMode: 'private',
                flowData: JSON.stringify(graph)
            })
            const roster = await operator('harnesses/' + name)
            assert.equal(roster.chatflowId, flow.id)
            async function issueKey(keyName) {
                const keys = await operator('apikey', {
                    keyName,
                    permissions: ['chatflows:view'],
                    accessPolicy: { scopes: ['predict', 'harness:run', 'harness:read'] },
                    resources: [{ resourceType: 'HARNESS', resourceId: flow.id }]
                })
                return keys.find((key) => key.keyName === keyName).apiKey
            }
            const key = await issueKey('Background shell caller')
            const second = await issueKey('Independent background shell caller')
            env.CUTTLELY_NATIVE_OFFLINE_TERMINALS = JSON.stringify([
                { workspaceId: roster.workspaceId, flowId: flow.id, generation: roster.createdAt, role: 'shell' }
            ])
            await app.stop()
            await boot()
            if (env.CUTTLELY_HARNESS_QUEUE === 'external')
                worker = spawn(process.execPath, ['-r', fixture, path.join(root, 'packages/harness/worker.mjs')], {
                    cwd: root,
                    env,
                    stdio: 'ignore'
                })
            const prediction = 'prediction/' + flow.id
            const named = 'harnesses/' + name + '/runs'
            async function call(route, workload, mode, signed = key, turn = {}) {
                const response = await fetch(base + '/api/v1/' + route, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', ...(signed && { authorization: 'Bearer ' + signed }) },
                    body: JSON.stringify({ question: 'Offline ' + workload + ' fixture', mode, chatId: randomUUID(), ...turn }),
                    signal: AbortSignal.timeout(40000)
                })
                return { status: response.status, body: await response.json() }
            }
            assert.equal((await call(prediction, 'Bash launch', 'agent', false)).status, 401)
            for (const route of [prediction, named]) {
                for (const mode of ['router', 'agent']) {
                    const chatId = randomUUID()
                    const started = await call(route, 'Bash launch', mode, key, { chatId })
                    assert.equal(started.status, 200, started.body.message)
                    const marker = started.body.text ?? started.body.answer
                    assert.match(marker, /^Background id: proc_[0-9a-f]{32}$/)
                    const id = marker.split(' ').at(-1)
                    if (route === prediction) {
                        assert.ok(started.body.chatId, 'Prediction supplied canonical chat ID')
                        assert.ok(started.body.sessionToken, 'Prediction supplied session token')
                    }
                    const resumed = await call(route, 'Bash resume ' + id, mode, key, {
                        chatId: started.body.chatId || chatId,
                        ...(started.body.sessionToken && { sessionToken: started.body.sessionToken })
                    })
                    assert.equal(resumed.status, 200, resumed.body.message)
                    assert.equal(resumed.body.text ?? resumed.body.answer, 'Background Bash result: ' + env.QA_BACKGROUND_VALUE)
                    if (route === named && mode === 'router') {
                        const foreign = await call(route, 'Bash resume ' + id, mode, second, { chatId })
                        assert.equal(foreign.status, 403)
                    }
                }
            }
        }
    )

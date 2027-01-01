import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createTestSource, skipReason } from '../packages/etl/check/pg-source.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

import { nativePackageRoot } from './kraken-package-fixture.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
test(
    'the saved Ops team runs its actual granted MCP tool through the authenticated API and an external native worker',
    { skip: skipReason },
    async (t) => {
        const nativeInstall = nativePackageRoot()
        const install = nativeInstall || root
        const db = await createTestSource()
        const { host, port: pgPort, user, password, database } = db.connection
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-ops-'))
        const name = 'kraken-ops'
        const key = randomUUID()
        const account = { email: 'qa@example.invalid', password: randomUUID() + 'Aa1!' }
        const port = await freePort()
        const url = 'http://127.0.0.1:' + port
        const receiptLatch = path.join(dir, 'hold-tool-ack')
        const provider = path.join(root, 'scripts/fixtures/kraken-ops-provider.cjs')
        const config = {
            DATABASE_TYPE: 'postgres',
            DATABASE_HOST: host,
            DATABASE_PORT: String(pgPort),
            DATABASE_USER: user,
            DATABASE_PASSWORD: password,
            DATABASE_NAME: database,
            CUTTLELY_APP_DATABASE_STORES: '1',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_NATIVE_PRIME_TEAMS: [name, name + '-unsupported'].join(','),
            CUTTLELY_NATIVE_ROLE_POLICY: 'strict',
            CUTTLELY_HARNESS_QUEUE: 'external',
            CUTTLELY_ANALYST: 'off',
            INBOUND_ACCESS_V2: 'on',
            CUSTOM_MCP_PROTOCOL: 'stdio',
            CUSTOM_MCP_SECURITY_CHECK: 'true',
            CUSTOM_MCP_ALLOWED_COMMANDS: 'node',
            CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS: 'samples/ops-mcp-server.mjs',
            KRAKEN_OPS_MODEL_KEY: key,
            KRAKEN_OPS_LATCH: receiptLatch,
            HERMES_API_URL: 'http://127.0.0.1:' + (await freePort())
        }
        let api, worker
        t.after(async () => {
            try {
                if (worker && worker.exitCode === null && worker.signalCode === null) {
                    const exited = once(worker, 'exit')
                    worker.kill('SIGTERM')
                    const timer = setTimeout(() => worker.kill('SIGKILL'), 5000)
                    try {
                        await exited
                    } finally {
                        clearTimeout(timer)
                    }
                }
            } finally {
                try {
                    await api?.stop()
                } finally {
                    await db.cleanup()
                    fs.rmSync(dir, { recursive: true, force: true })
                }
            }
        })
        if (nativeInstall) {
            config.CUTTLELY_NATIVE_PRIME_TEAMS = ''
            config.CUTTLELY_HARNESS_WORKERS = '0'
            config.HERMES_PYTHON = path.join(install, 'missing-python')
        }
        async function bootApi(folder) {
            api = await startServer(install, dataEnv(path.join(dir, folder), port, config), {
                preload: [provider],
                launcher: Boolean(nativeInstall)
            })
            await waitForPing(url, api)
            const login = await request(url + '/api/v1/auth/local/login', { method: 'POST', body: account })
            assert.equal(login.status, 200)
            return login.cookie
        }
        let cookie = await bootApi('api')
        // This disposable test database has just the API's single storage member before its worker starts.
        const members = async () =>
            (
                await db.query(
                    `SELECT pid FROM pg_locks WHERE locktype='advisory' AND mode='ShareLock' AND granted AND objsubid=1
              AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
              AND classid=((hashtextextended('cuttlely-side-store-instances',516)>>32)&4294967295)::oid
              AND objid=(hashtextextended('cuttlely-side-store-instances',516)&4294967295)::oid`
                )
            ).map((row) => row.pid)
        const initial = await members()
        assert.equal(initial.length, 1)
        let workerExit
        function launchWorker() {
            worker = spawn(process.execPath, ['-r', provider, path.join(install, 'packages/harness/worker.mjs')], {
                cwd: install,
                env: dataEnv(path.join(dir, 'worker'), port, { ...config, CUTTLELY_NATIVE_PRIME_TEAMS: '' }),
                stdio: 'ignore'
            })
            workerExit = once(worker, 'exit')
        }
        launchWorker()
        async function post(route, body) {
            const res = await Promise.race([
                request(url + '/api/v1/' + route, { method: 'POST', cookie, body, timeoutMs: 60000 }),
                workerExit.then(([code, signal]) => {
                    throw new Error('Fixture worker stopped before dispatch completed: ' + (signal || code))
                })
            ])
            assert.ok(res.status >= 200 && res.status < 300, route + ' returned ' + res.status + ' ' + (res.json?.message || ''))
            return res.json
        }
        const credential = await post('credentials', { name: 'Fixture model', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const canvas = JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/ops.canvas.json')))
        const graph = JSON.parse(canvas.flowData)
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        const team = await post('chatflows', { name, type: 'HARNESS', flowData: JSON.stringify(graph), deployed: false, isPublic: false })
        const legacyName = name + '-legacy'
        await post('chatflows', { name: legacyName, type: 'HARNESS', flowData: JSON.stringify(graph), deployed: false, isPublic: false })
        const unsupported = structuredClone(graph)
        unsupported.nodes.find((n) => n.data.name === 'harnessSpecialist').data.inputs.enableShell = true
        await post('chatflows', {
            name: name + '-unsupported',
            type: 'HARNESS',
            flowData: JSON.stringify(unsupported),
            deployed: false,
            isPublic: false
        })
        const callerGraph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/chatflows/ops.chatflow.json'))).flowData)
        callerGraph.nodes.find((n) => n.data.name === 'harness').data.inputs.harnessName = name
        const caller = await post('chatflows', {
            name: 'native-ops-caller',
            type: 'CHATFLOW',
            flowData: JSON.stringify(callerGraph),
            deployed: true,
            isPublic: false
        })
        callerGraph.nodes.find((node) => node.data.name === 'harness').data.inputs.harnessName = name + '-unsupported'
        const blockedCaller = await post('chatflows', {
            name: 'native-ops-blocked-caller',
            type: 'CHATFLOW',
            flowData: JSON.stringify(callerGraph),
            deployed: true,
            isPublic: false
        })
        // Stale supervisor state on BOTH disks must not strand native jobs. The worker has no canary enabled.
        for (const child of ['api', 'worker']) {
            fs.mkdirSync(path.join(dir, child), { recursive: true })
            fs.writeFileSync(path.join(dir, child, 'hermes-supervisor.json'), JSON.stringify({ state: 'down' }))
        }
        async function unavailable(route, body) {
            const res = await request(url + '/api/v1/' + route, { method: 'POST', cookie, body })
            assert.equal(res.status, 503, route + ' ' + res.status)
            assert.ok(JSON.stringify(res.json).includes('RUNTIME_UNAVAILABLE'))
        }
        for (const team of nativeInstall ? [name + '-unsupported'] : [legacyName, name + '-unsupported'])
            await unavailable('harnesses/' + team + '/runs', { mode: 'agent', chatId: randomUUID(), question: 'Check the ops status.' })
        await unavailable('prediction/' + caller.id, {
            question: 'Check the ops status.',
            overrideConfig: { harnessName: nativeInstall ? name + '-unsupported' : legacyName }
        })
        const called = await post('prediction/' + caller.id, {
            question: 'Check the ops status.',
            overrideConfig: { sessionId: randomUUID() }
        })
        assert.ok(called.text.includes('ops-status: allowlisted MCP tool responded'))
        for (const mode of ['agent', 'router']) {
            const run = await post('harnesses/' + name + '/runs', { question: 'Check the ops status.', chatId: randomUUID(), mode })
            if (mode === 'agent') assert.equal(run.trace.engine, 'native')
            assert.deepEqual(
                run.agents.map((s) => [s.name, s.status]),
                [['operator', 'completed']]
            )
            assert.ok(run.text.includes('ops-status: allowlisted MCP tool responded'))
            if (mode === 'agent') assert.ok(run.agents[0].tools.includes('ops_status done'))
            else
                assert.deepEqual(
                    run.agents[0].tools.map(({ name, status }) => ({ name, status })),
                    [{ name: 'mcp__operator__ops_status', status: 'done' }]
                )
            assert.ok(run.report.tokens.prompt > 0)
            t.diagnostic(mode + ' received the MCP response using the saved specialist binding')
        }
        // Kill only the worker's idle coordinator, identified by its shared membership lock.
        // The shell restarts every exit. An independent on-failure supervisor also needs a nonzero status.
        const withWorker = await members()
        assert.equal(withWorker.length, 2)
        assert.ok(withWorker.includes(initial[0]))
        const originalWorkerMember = withWorker.find((pid) => pid !== initial[0])
        const [fault] = await db.query('SELECT pg_terminate_backend($1) AS stopped', [originalWorkerMember])
        assert.equal(fault.stopped, true)
        const exitDeadline = setTimeout(() => worker.kill('SIGKILL'), 15000)
        try {
            assert.deepEqual(await workerExit, [77, null])
        } finally {
            clearTimeout(exitDeadline)
        }
        assert.deepEqual(await members(), initial)
        launchWorker()
        const recovered = await post('harnesses/' + name + '/runs', {
            mode: 'agent',
            chatId: randomUUID(),
            question: 'Check the ops status.'
        })
        assert.equal(recovered.trace.engine, 'native')
        assert.ok(recovered.agents.some((role) => role.name === 'operator' && role.status === 'completed'))
        assert.ok(recovered.text.includes('ops-status: allowlisted MCP tool responded'))
        const replacement = await members()
        assert.equal(replacement.length, 2)
        assert.ok(replacement.includes(initial[0]))
        assert.ok(!replacement.includes(originalWorkerMember))
        const received = receiptLatch + '.received'
        async function waitForTool() {
            const until = performance.now() + 20000
            while (!fs.existsSync(received) && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 50))
            assert.equal(fs.readFileSync(received, 'utf8'), 'one response\n')
        }
        // The worker has received the real MCP response. Replace only the API before it can save the answer.
        fs.writeFileSync(receiptLatch, '')
        const admitted = await post('harnesses/' + name + '/runs/async', {
            mode: 'agent',
            chatId: randomUUID(),
            question: 'Check the ops status.'
        })
        assert.ok(admitted.runId)
        await waitForTool()
        await api.stop()
        config.CUTTLELY_NATIVE_ROLE_POLICY = 'on-demand'
        cookie = await bootApi('replacement-api')
        fs.unlinkSync(receiptLatch)
        const resultDeadline = performance.now() + 30000
        let response
        do {
            response = await request(url + admitted.resultUrl, { cookie })
            assert.equal(response.status, 200)
            if (response.json.finished) break
            await new Promise((resolve) => setTimeout(resolve, 350))
        } while (performance.now() < resultDeadline)
        assert.equal(response.json.status, 'succeeded')
        assert.equal(response.json.runId, admitted.runId)
        assert.ok(response.json.result.text.includes('ops-status: allowlisted MCP tool responded'))
        assert.equal(fs.readFileSync(received, 'utf8'), 'one response\n')
        // The original strict worker must honor the replacement API's pinned policy.
        // The saved calling chatflow reaches the selected specialist, which must refuse before dispatch.
        const denied = await request(url + '/api/v1/prediction/' + blockedCaller.id, {
            method: 'POST',
            cookie,
            body: { question: 'Check the ops status.', overrideConfig: { sessionId: randomUUID() } }
        })
        assert.ok(denied.status >= 400, denied.status + ' ' + (denied.json.message || denied.json.text || ''))
        assert.match(denied.json.message, /selected specialist "operator": shell/)
        const [blocked] = await db.query(
            "SELECT id, status, error_code FROM cuttlely_harness_queue.jobs WHERE payload::jsonb->>'name'=$1 ORDER BY created_at DESC LIMIT 1",
            [name + '-unsupported']
        )
        assert.equal(blocked.status, 'failed')
        assert.equal(blocked.error_code, 'native_unsupported')
        const blockedTools = await db.query(
            "SELECT seq FROM cuttlely_harness_queue.job_events WHERE job_id=$1 AND event::jsonb->>'type' IN ('nativeToolReceipt','tool','specialist','final')",
            [blocked.id]
        )
        assert.equal(blockedTools.length, 0)
        fs.unlinkSync(received)
        // Pause *after* the actual protocol server has returned, but before the
        // worker can acknowledge its call. The next API poll recovers this lease.
        fs.writeFileSync(receiptLatch, '')
        const interruptedChat = randomUUID()
        const pending = request(url + '/api/v1/harnesses/' + name + '/runs', {
            method: 'POST',
            cookie,
            body: { mode: 'agent', chatId: interruptedChat, question: 'Check the ops status.' },
            timeoutMs: 45000
        })
        await waitForTool()
        worker.kill('SIGKILL')
        await workerExit
        const [lost] = await db.query("SELECT id FROM cuttlely_harness_queue.jobs WHERE payload::jsonb->>'chatId' = $1", [interruptedChat])
        assert.ok(lost)
        await db.query('UPDATE cuttlely_harness_queue.jobs SET updated_at = 0 WHERE id = $1', [lost.id])
        const failed = await pending
        assert.equal(failed.status, 422)
        assert.match(failed.json.message, /could not be confirmed/)
        const receipts = await db.query(
            "SELECT event::jsonb AS e FROM cuttlely_harness_queue.job_events WHERE job_id = $1 AND event::jsonb->>'type' = 'nativeToolReceipt' ORDER BY seq",
            [lost.id]
        )
        assert.deepEqual(
            receipts.map(({ e }) => e.phase),
            ['queued', 'dispatched', 'uncertain']
        )
        assert.equal(new Set(receipts.map(({ e }) => e.callId)).size, 1)
        assert.deepEqual(Object.keys(receipts[0].e).sort(), ['callId', 'name', 'phase', 'specialist', 'type'])
        assert.equal(receipts[0].e.name, 'ops_status')
        const [confirmed] = await db.query(
            "SELECT count(*)::int AS count FROM cuttlely_harness_queue.job_events WHERE event::jsonb->>'type' = 'nativeToolReceipt' AND event::jsonb->>'phase' = 'confirmed'"
        )
        assert.ok(confirmed.count >= 3, 'each previously successful native run confirmed the actual tool call')
        assert.equal(fs.readFileSync(received, 'utf8'), 'one response\n')
        fs.unlinkSync(receiptLatch)
        fs.unlinkSync(received)
        launchWorker()
        const keyFor = async (keyName) => {
            const keys = await post('apikey', {
                keyName,
                permissions: ['chatflows:view'],
                accessPolicy: { scopes: ['harness:read', 'harness:run'] },
                resources: [{ resourceType: 'HARNESS', resourceId: team.id }]
            })
            return keys.find((row) => row.keyName === keyName).apiKey
        }
        const owner = await keyFor('Ops shift'),
            foreign = await keyFor('Other shift')
        const publicRuns = url + '/api/v1/harnesses/' + name + '/runs'
        const signed = async (token, suffix = '', body) => {
            const response = await fetch(publicRuns + suffix, {
                method: body ? 'POST' : 'GET',
                headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
                ...(body && { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(45000)
            })
            if (response.headers.get('content-type')?.includes('text/event-stream')) {
                const events = (await response.text()).split(/\r?\n/).filter((line) => line.startsWith('data:'))
                return { status: response.status, events: events.map((line) => JSON.parse(line.slice(5))) }
            }
            return { status: response.status, body: await response.json() }
        }
        const chatId = randomUUID()
        const question = { mode: 'agent', chatId, question: 'Check the ops status.' }
        const audit = receiptLatch + '.count'
        fs.writeFileSync(audit, '')
        const confirmedLatch = receiptLatch + '.confirmed'
        fs.writeFileSync(confirmedLatch, '')
        const waiting = signed(owner, '', { ...question, streaming: true })
        const until = performance.now() + 20000
        while (!fs.existsSync(received) && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 50))
        assert.equal(fs.readFileSync(received, 'utf8'), 'one response\n')
        const list = await signed(owner)
        assert.equal(list.status, 200)
        const entry = list.body.find((run) => run.chatId === chatId)
        assert.equal(entry?.status, 'running')
        const [job] = await db.query("SELECT id FROM cuttlely_harness_queue.jobs WHERE payload::jsonb->>'chatId' = $1", [chatId])
        const phases = async () =>
            (
                await db.query(
                    "SELECT event::jsonb->>'phase' AS phase FROM cuttlely_harness_queue.job_events WHERE job_id=$1 AND event::jsonb->>'type'='nativeToolReceipt' ORDER BY seq",
                    [job.id]
                )
            ).map((event) => event.phase)
        while (!(await phases()).includes('confirmed') && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 50))
        assert.deepEqual(await phases(), ['queued', 'dispatched', 'confirmed'])
        worker.kill('SIGKILL')
        await workerExit
        fs.unlinkSync(confirmedLatch)
        launchWorker()
        await db.query('UPDATE cuttlely_harness_queue.jobs SET updated_at=0 WHERE id=$1', [job.id])
        // The queue lease and the conversation turn lease have separate deadlines.
        await db.query('UPDATE cuttlely_harness_queue.turns SET expires_at=0 WHERE session_key=$1', [name + ':' + chatId])
        const failedSync = await waiting
        assert.equal(failedSync.status, 200)
        const failure = failedSync.events.at(-1)
        assert.equal(failure.event, 'error')
        assert.doesNotMatch(failure.data.message, /could not be confirmed/)
        assert.match(failure.data.message, /worker stopped/)
        assert.equal(failure.data.run?.id, entry.id)
        assert.ok(!failedSync.events.some((event) => event.event === 'harness.final' || event.event === 'harness.recorded'))
        const ownerPath = '/' + entry.id
        for (const suffix of [ownerPath, ownerPath + '/result']) {
            assert.equal((await signed(foreign, suffix)).status, 404)
            const recovered = await signed(owner, suffix)
            assert.equal(recovered.status, 200)
            assert.equal(recovered.body.status, 'failed', 'The original caller must see the terminal synchronous history row.')
            assert.equal(recovered.body.error.code, 'worker_lost')
            if (suffix.endsWith('/result')) {
                assert.equal(recovered.body.finished, true)
                assert.equal(recovered.body.result, null)
            }
        }
        assert.deepEqual(await phases(), ['queued', 'dispatched', 'confirmed'])
        assert.equal(fs.readFileSync(received, 'utf8'), 'one response\n')
        assert.equal(fs.readFileSync(audit, 'utf8'), 'one response\n')
        const fresh = await signed(owner, '', question)
        assert.equal(fresh.status, 200)
        assert.match(fresh.body.text, /ops-status: allowlisted MCP tool responded/)
        assert.notEqual(fresh.body.run.id, entry.id)
        assert.equal(fs.readFileSync(audit, 'utf8'), 'one response\none response\n')
        const stored = await db.query('SELECT run_id FROM cuttlely_harness_queue.run_results WHERE run_id IN ($1,$2)', [
            entry.id,
            fresh.body.run.id
        ])
        assert.equal(stored.length, 0, 'Synchronous jobs keep their existing result retention.')
        const history = await signed(owner)
        assert.deepEqual(
            history.body
                .filter((run) => run.chatId === chatId)
                .map((run) => run.status)
                .sort(),
            ['failed', 'succeeded']
        )
        assert.equal(
            (await signed(foreign)).body.some((run) => run.chatId === chatId),
            false
        )
    }
)

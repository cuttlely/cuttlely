import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { bundledExecutorSelected } from '../packages/harness/runtime/native-bundled-executor.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
test(
    'signed router, agent, background and prediction routes execute general Python and shell without enrollment',
    {
        skip: process.env.CUTTLELY_TEST_BUNDLED_EXECUTOR_REQUIRED !== '1' && !bundledExecutorSelected(),
        timeout: 180000
    },
    async (t) => {
        assert.equal(bundledExecutorSelected(), true)
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-general-api-'))
        const port = await freePort(),
            base = `http://127.0.0.1:${port}`,
            url = base + '/api/v1/'
        const account = { email: 'execution@example.invalid', password: randomUUID() + 'Pa1!' }
        const key = randomUUID(),
            name = 'qa-general-execution'
        let server, worker
        let workerLog = ''
        t.after(async () => {
            if (worker && worker.exitCode === null && worker.signalCode === null) {
                const exited = once(worker, 'exit')
                worker.kill('SIGTERM')
                const timer = setTimeout(() => worker.kill('SIGKILL'), 4000)
                try {
                    await exited
                } finally {
                    clearTimeout(timer)
                }
            }
            await server?.stop()
            fs.rmSync(directory, { recursive: true, force: true })
        })
        const environment = dataEnv(directory, port, {
            DATABASE_TYPE: 'sqlite',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_LOCAL_ADMIN: 'true',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_AGENT_ENGINE_DEFAULT: 'native',
            CUTTLELY_NATIVE_PRIME_TEAMS: name,
            CUTTLELY_NATIVE_ROLE_POLICY: 'strict',
            INBOUND_ACCESS_V2: 'on',
            KRAKEN_GENERAL_EXECUTION_KEY: key
        })
        environment.CUTTLELY_HARNESS_QUEUE = 'external'
        server = await startServer(root, environment, {
            preload: [path.join(root, 'scripts/fixtures/kraken-general-execution-provider.cjs')]
        })
        await waitForPing(base, server)
        const login = await request(url + 'auth/local/login', { method: 'POST', body: account })
        assert.equal(login.status, 200)
        const cookie = login.cookie
        async function post(route, body) {
            const result = await request(url + route, { method: 'POST', cookie, body, timeoutMs: 60000 }).catch((error) => {
                throw new Error(route + ': ' + error.message + '\n' + workerLog)
            })
            assert.ok(result.status >= 200 && result.status < 300, route + ' ' + result.status + ' ' + result.text.slice(0, 1000))
            return result.json
        }
        const credential = await post('credentials', { name: 'QA execution', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(root + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes = graph.nodes.filter((node) => node.data.name !== 'calculator')
        graph.edges = graph.edges.filter((edge) => edge.source !== 'calculator_0')
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        const role = graph.nodes.find((node) => node.data.name === 'harnessSpecialist').data.inputs
        Object.assign(role, { enableCodeExecution: true, enableShell: true, enableFileAccess: true })
        const saved = await post('chatflows', { name, type: 'HARNESS', isPublic: false, flowData: JSON.stringify(graph) })
        const question = 'GENERAL_EXECUTION Use Python, then a Bash pipeline, then Python to verify the same files and variables.'
        function check(run) {
            assert.equal(run.trace.engine, 'native')
            assert.equal(run.agents[0].status, 'completed', JSON.stringify(run.agents))
            const calls = run.trace.specialists.find((specialist) => specialist.name === 'math')?.tools || []
            assert.ok(
                calls.some((call) => call.name === 'execute_code' && call.status === 'done'),
                JSON.stringify(run.trace)
            )
            assert.ok(
                calls.some((call) => call.name === 'terminal' && call.status === 'done'),
                JSON.stringify(calls)
            )
            const csv = run.artifacts.find((artifact) => artifact.name === 'result.csv')
            assert.ok(csv, JSON.stringify(run.artifacts))
            if (csv.base64) assert.equal(Buffer.from(csv.base64, 'base64').toString(), 'value,2\n')
        }
        worker = spawn(
            process.execPath,
            ['-r', path.join(root, 'scripts/fixtures/kraken-general-execution-provider.cjs'), 'packages/harness/worker.mjs'],
            {
                cwd: root,
                env: environment,
                stdio: ['ignore', 'pipe', 'pipe']
            }
        )
        worker.stdout.on('data', (chunk) => {
            workerLog += chunk
        })
        worker.stderr.on('data', (chunk) => {
            workerLog += chunk
        })
        for (const mode of ['router', 'agent']) check(await post(`harnesses/${name}/runs`, { question, mode, chatId: randomUUID() }))
        const submitted = await post(`harnesses/${name}/runs/async`, { question, mode: 'router', chatId: randomUUID() })
        let finished
        for (let attempt = 0; attempt < 300; attempt++) {
            const status = await request(base + submitted.resultUrl, { cookie })
            assert.equal(status.status, 200, status.text + workerLog)
            if (status.json.finished) {
                finished = status.json
                break
            }
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        assert.ok(finished?.result, workerLog)
        const recorded = await request(base + submitted.statusUrl, { cookie })
        assert.equal(recorded.status, 200)
        check({ ...finished.result, trace: recorded.json.trace })
        const artifact = finished.result.artifacts.find((file) => file.name === 'result.csv')
        const downloaded = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
        assert.equal(downloaded.status, 200)
        assert.equal(await downloaded.text(), 'value,2\n')
        const keys = await post('apikey', {
            keyName: 'execution-client',
            permissions: ['chatflows:view'],
            accessPolicy: { scopes: ['predict', 'harness:run'] },
            resources: [{ resourceType: 'HARNESS', resourceId: saved.id }]
        })
        const token = keys.find((entry) => entry.keyName === 'execution-client').apiKey
        const response = await fetch(url + 'prediction/' + saved.id, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
            body: JSON.stringify({ question, chatId: randomUUID() })
        })
        const predicted = await response.json()
        assert.equal(response.status, 200, JSON.stringify(predicted))
        check(predicted)
        check(await post('internal-prediction/' + saved.id, { question, chatId: randomUUID() }))
    }
)

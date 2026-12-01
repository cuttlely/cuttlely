import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createTestSource, skipReason } from '../packages/etl/check/pg-source.mjs'
import { managedFilesReady } from '../packages/harness/runtime/native-files.mjs'
import { matchesTurnType } from '../packages/harness/images.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'
import { nativePackageRoot } from './kraken-package-fixture.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const ready = managedFilesReady() && fs.existsSync(process.env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets')
test(
    'default strict native authoring delivers six real formats in router, agent, queued and prediction runs',
    {
        skip: skipReason || (!ready && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1')
    },
    async (t) => {
        assert.ok(ready, 'Provision the release file and report assets')
        const db = await createTestSource(),
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-authoring-')),
            port = await freePort()
        const url = `http://127.0.0.1:${port}`,
            base = url + '/api/v1/',
            name = 'qa-authoring'
        const auth = { email: 'author@example.invalid', password: randomUUID() + 'Q51z!' },
            key = randomUUID()
        let server
        t.after(async () => {
            try {
                await server?.stop()
            } finally {
                await db.cleanup()
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        server = await startServer(
            nativePackageRoot() || root,
            dataEnv(dir, port, {
                DATABASE_TYPE: 'postgres',
                DATABASE_HOST: db.connection.host,
                DATABASE_PORT: String(db.connection.port),
                DATABASE_USER: db.connection.user,
                DATABASE_PASSWORD: db.connection.password,
                DATABASE_NAME: db.connection.database,
                CUTTLELY_APP_DATABASE_STORES: '1',
                CUTTLELY_INITIAL_OWNER_EMAIL: auth.email,
                CUTTLELY_INITIAL_OWNER_PASSWORD: auth.password,
                CUTTLELY_LOCAL_USERS: 'true',
                CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
                CUTTLELY_AGENT_ENGINE_DEFAULT: 'native',
                CUTTLELY_NATIVE_PRIME_TEAMS: name,
                CUTTLELY_NATIVE_ROLE_POLICY: 'strict',
                INBOUND_ACCESS_V2: 'on',
                KRAKEN_AUTHORING_KEY: key
            }),
            { preload: [path.join(root, 'scripts/fixtures/kraken-authoring-provider.cjs')] }
        )
        await waitForPing(url, server)
        const login = await request(base + 'auth/local/login', { method: 'POST', body: auth })
        assert.equal(login.status, 200)
        const cookie = login.cookie
        async function post(endpoint, body) {
            const result = await request(base + endpoint, { method: 'POST', cookie, body, timeoutMs: 60000 })
            assert.ok(result.status >= 200 && result.status < 300, endpoint + ' ' + result.status + ' ' + result.text.slice(0, 1200))
            return result.json
        }
        const credential = await post('credentials', { name: 'QA simulation', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(root + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes = graph.nodes.filter((n) => n.data.name !== 'calculator')
        graph.edges = graph.edges.filter((e) => e.source !== 'calculator_0')
        graph.nodes.find((n) => n.data.name === 'chatXAI').data.credential = credential.id
        const role = graph.nodes.find((n) => n.data.name === 'harnessSpecialist').data
        role.inputs.enableFileAccess = true
        role.inputs.enableCodeExecution = true
        const saved = await post('chatflows', { name, type: 'HARNESS', isPublic: false, deployed: false, flowData: JSON.stringify(graph) })
        const keys = await post('apikey', {
            keyName: 'authoring-client',
            permissions: ['chatflows:view'],
            accessPolicy: { scopes: ['predict', 'harness:run'] },
            resources: [{ resourceType: 'HARNESS', resourceId: saved.id }]
        })
        const predictionKey = keys.find((row) => row.keyName === 'authoring-client').apiKey
        for (const mode of ['router', 'agent'])
            for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png']) {
                const run = await post(`harnesses/${name}/runs`, {
                    question: `Create a ${format.toUpperCase()} file containing the source date 2026-10-31 and amount 214934.93.`,
                    mode,
                    chatId: randomUUID()
                })
                assert.equal(run.trace.engine, 'native')
                assert.equal(run.agents[0].status, 'completed', JSON.stringify(run.agents))
                assert.equal(run.artifacts.length, 1, JSON.stringify(run))
                const artifact = run.artifacts[0]
                assert.equal(artifact.type, format)
                assert.ok(matchesTurnType(format, Buffer.from(artifact.base64, 'base64')), mode + ' ' + format)
            }
        for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png']) {
            const submission = await post(`harnesses/${name}/runs/async`, {
                question: `Create a ${format.toUpperCase()} file containing the source date 2026-10-31 and amount 214934.93.`,
                mode: 'router',
                chatId: randomUUID()
            })
            let finished
            for (let i = 0; i < 150; i++) {
                const status = await request(url + submission.resultUrl, { cookie })
                assert.equal(status.status, 200)
                if (status.json.finished) {
                    finished = status.json
                    break
                }
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
            assert.ok(finished?.result?.artifacts?.length, JSON.stringify(finished))
            const artifact = finished.result.artifacts[0]
            assert.equal(artifact.type, format)
            assert.equal(artifact.base64, undefined)
            const download = await fetch(url + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
            assert.equal(download.status, 200)
            const bytes = Buffer.from(await download.arrayBuffer())
            assert.ok(matchesTurnType(format, bytes))
            assert.equal(bytes.length, artifact.bytes)
            const anonymous = await fetch(url + artifact.downloadUrl)
            assert.ok([401, 403, 404].includes(anonymous.status))
        }
        for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png']) {
            const corrected = await post(`harnesses/${name}/runs`, {
                question: `Create a ${format.toUpperCase()} file containing the source date 2026-10-31 and amount 214934.93. SIMULATE_EARLY_EXIT`,
                mode: 'router',
                chatId: randomUUID()
            })
            assert.equal(corrected.agents[0].status, 'completed')
            assert.equal(corrected.artifacts.length, 1)
            assert.equal(corrected.artifacts[0].type, format)
            assert.equal(matchesTurnType(format, Buffer.from(corrected.artifacts[0].base64, 'base64')), true)
        }
        const managed = await post(`harnesses/${name}/runs`, {
            question: 'Create a CSV file using the existing managed writer.',
            mode: 'router',
            chatId: randomUUID()
        })
        assert.equal(managed.agents[0].status, 'completed', JSON.stringify(managed.agents))
        assert.equal(managed.artifacts.length, 1)
        assert.equal(managed.artifacts[0].type, 'csv')
        assert.equal(
            Buffer.from(managed.artifacts[0].base64, 'base64').toString(),
            'Account,Amount,Source date\nExample,214934.93,2026-10-31\n'
        )
        const missing = await request(base + `harnesses/${name}/runs`, {
            method: 'POST',
            cookie,
            body: { question: 'Create a CSV file. SIMULATE_MISSING_OUTPUT', mode: 'router', chatId: randomUUID() }
        })
        assert.equal(missing.status, 422)
        assert.match(missing.json.message, /requested file was not created/i)
        assert.equal(missing.json.artifacts, undefined)
        for (const route of ['prediction/', 'internal-prediction/'])
            for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png']) {
                const body = {
                    question: `Create a ${format.toUpperCase()} file containing the source date 2026-10-31 and amount 214934.93.`,
                    chatId: randomUUID()
                }
                let turn
                if (route === 'prediction/') {
                    const response = await fetch(base + route + saved.id, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + predictionKey },
                        body: JSON.stringify(body),
                        signal: AbortSignal.timeout(60000)
                    })
                    turn = await response.json()
                    assert.equal(response.status, 200, JSON.stringify(turn))
                } else turn = await post(route + saved.id, body)
                assert.equal(turn.agents[0].status, 'completed', JSON.stringify(turn.agents))
                assert.equal(turn.artifacts.length, 1)
                const artifact = turn.artifacts[0]
                assert.equal(artifact.type, format)
                const bytes = Buffer.from(artifact.base64, 'base64')
                assert.ok(matchesTurnType(format, bytes), route + format)
                assert.equal(bytes.length, artifact.bytes)
            }
    }
)

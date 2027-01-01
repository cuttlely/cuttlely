import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..')
const fixture = path.join(import.meta.dirname, 'fixtures/kraken-offline-provider.cjs')
const externalWorker = process.env.CUTTLELY_TEST_NATIVE_OFFLINE_INLINE !== '1'
test(
    'signed prediction and named worker routes complete Bash and CPython tasks in both routing modes',
    { timeout: 150000, skip: process.env.CUTTLELY_TEST_NATIVE_OFFLINE_REQUIRED !== '1' },
    async (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-offline-routes-'))
        const port = await freePort()
        const base = 'http://127.0.0.1:' + port
        const account = { email: 'offline@example.invalid', password: randomUUID() + 'Qa1!' }
        const name = 'qa-offline-specialists'
        const env = dataEnv(dir, port, {
            CUTTLELY_NATIVE_PRIME_TEAMS: name,
            CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            INBOUND_ACCESS_V2: 'on',
            CUTTLELY_HARNESS_QUEUE: externalWorker ? 'external' : 'off',
            CUTTLELY_ANALYST: 'off',
            QA_OFFLINE_MODEL: randomUUID(),
            QA_OFFLINE_VALUE: randomUUID()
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
            plainDataObj: { xaiApiKey: env.QA_OFFLINE_MODEL }
        })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/upload.canvas.json'))).flowData)
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        const assets = structuredClone(graph.nodes.find((node) => node.id === 'python_0'))
        assets.id = assets.data.id = 'assets_0'
        Object.assign(assets.data.inputs, {
            specialistName: 'assets',
            enableFileAccess: true,
            playbooks: [{ name: 'artifact-guide', description: 'Artifact instructions', content: 'Use the two supplied figures.' }]
        })
        graph.nodes.push(assets)
        graph.edges.push({
            ...graph.edges.find((edge) => edge.source === 'python_0'),
            source: assets.id,
            id: 'assets_0-chief_0-specialists'
        })
        const flow = await operator('chatflows', {
            type: 'HARNESS',
            name,
            apiAccessMode: 'private',
            flowData: JSON.stringify(graph)
        })
        const intakeGraph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/chatflows/ops.chatflow.json'))).flowData)
        intakeGraph.nodes[0].data.inputs.harnessName = name
        const intake = await operator('chatflows', {
            type: 'CHATFLOW',
            name: 'Offline uploads',
            apiAccessMode: 'private',
            flowData: JSON.stringify(intakeGraph),
            chatbotConfig: JSON.stringify({ fullFileUpload: { status: true, allowedUploadFileTypes: 'text/csv' } })
        })
        const roster = await operator('harnesses/' + name)
        assert.equal(roster.chatflowId, flow.id)
        async function issueKey(keyName) {
            const keys = await operator('apikey', {
                keyName,
                permissions: ['chatflows:view'],
                accessPolicy: { scopes: ['predict', 'harness:run', 'harness:read', 'upload'] },
                resources: [
                    { resourceType: 'HARNESS', resourceId: flow.id },
                    { resourceType: 'CHATFLOW', resourceId: intake.id }
                ]
            })
            return keys.find((key) => key.keyName === keyName).apiKey
        }
        const key = await issueKey('Offline workload fixture')
        const second = await issueKey('Independent offline caller')
        const grant = (role) => JSON.stringify([{ workspaceId: roster.workspaceId, flowId: flow.id, generation: roster.createdAt, role }])
        env.CUTTLELY_NATIVE_OFFLINE_TERMINALS = grant('shell')
        env.CUTTLELY_NATIVE_OFFLINE_PYTHON = JSON.stringify([...JSON.parse(grant('python')), ...JSON.parse(grant('assets'))])
        await app.stop()
        await boot()
        if (externalWorker)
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
        assert.equal((await call(prediction, 'Bash', 'agent', false)).status, 401)
        for (const route of [prediction, named]) {
            for (const mode of ['router', 'agent']) {
                for (const workload of ['Bash', 'Python']) {
                    const result = await call(route, workload, mode)
                    assert.equal(result.status, 200, `${route} ${mode} ${workload}: ${result.body.message || ''}`)
                    assert.equal(result.body.text ?? result.body.answer, workload + ' result: ' + env.QA_OFFLINE_VALUE)
                }
            }
        }
        const checkedArtifacts = new Map([
            ['summary.csv', ['csv', Buffer.from('region,units\nNorth,12\nSouth,26\n')]],
            ['chart.png', ['png']],
            ['report.zip', ['bin']],
            ['report.html', ['bin', Buffer.from('<h1>Synthetic report</h1>')]]
        ])
        if (process.env.CUTTLELY_TEST_NATIVE_REPORTLAB === '1') checkedArtifacts.set('report.pdf', ['pdf'])
        const intakePrediction = 'prediction/' + intake.id
        for (const route of [prediction, named, intakePrediction]) {
            for (const mode of ['router', 'agent']) {
                const { status, body } = await call(route, 'Python artifact', mode)
                assert.equal(status, 200, `${route} ${mode}: ${body.message || ''}`)
                assert.equal(body.text ?? body.answer, 'Python result: prepared')
                assert.equal(body.artifacts.length, checkedArtifacts.size)
                for (const artifact of body.artifacts) {
                    const name = artifact.name || 'chart.png'
                    assert.ok(checkedArtifacts.has(name), name)
                    const [type, expected] = checkedArtifacts.get(name)
                    assert.equal(artifact.type, type, name)
                    let bytes
                    if (route === intakePrediction) {
                        assert.ok(artifact.data?.startsWith('FILE-STORAGE::'), name)
                        const params = new URLSearchParams({
                            chatflowId: intake.id,
                            chatId: body.chatId,
                            fileName: artifact.data.slice('FILE-STORAGE::'.length)
                        })
                        const download = (caller) =>
                            fetch(base + '/api/v1/get-upload-file?' + params, {
                                headers: { authorization: 'Bearer ' + caller, 'x-cuttlely-session-token': body.sessionToken }
                            })
                        const response = await download(key)
                        assert.equal(response.status, 200, name)
                        if (type === 'bin') {
                            assert.match(response.headers.get('content-disposition'), /^attachment;/)
                            assert.equal(response.headers.get('content-type'), 'application/octet-stream')
                            assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
                        }
                        bytes = Buffer.from(await response.arrayBuffer())
                        assert.equal((await download(second)).status, 403, name)
                    } else {
                        assert.equal(typeof artifact.base64, 'string', name)
                        bytes = Buffer.from(artifact.base64, 'base64')
                    }
                    if (expected) assert.deepEqual(bytes, expected, name)
                    if (type === 'png') {
                        assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
                        assert.equal(bytes.toString('ascii', 37, 41), 'IDAT')
                        assert.deepEqual(inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33))), Buffer.from([0, 12, 26]))
                    }
                    if (type === 'pdf') {
                        assert.match(bytes.toString('latin1'), /^%PDF-/)
                        assert.match(bytes.toString('latin1'), /North,12[\s\S]+South,26/)
                    }
                    if (name.endsWith('.zip')) {
                        assert.equal(bytes.toString('hex', 0, 4), '504b0304')
                        assert.ok(bytes.includes(Buffer.from('summary.csv')))
                    }
                }
            }
        }
        const submitted = await call(named + '/async', 'Python artifact', 'agent')
        assert.equal(submitted.status, 202, submitted.body.message)
        async function ownedGet(route, caller = key) {
            return fetch(base + route, { headers: { authorization: 'Bearer ' + caller }, signal: AbortSignal.timeout(5000) })
        }
        const deadline = performance.now() + 30000
        let saved
        while (performance.now() < deadline) {
            const response = await ownedGet(submitted.body.resultUrl)
            assert.equal(response.status, 200)
            saved = await response.json()
            if (saved.finished) break
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
        assert.equal(saved?.status, 'succeeded', saved?.error)
        const html = saved.result.artifacts.find((artifact) => artifact.name === 'report.html')
        assert.ok(html.downloadUrl)
        assert.equal(html.base64, undefined)
        const download = await ownedGet(html.downloadUrl)
        assert.equal(download.status, 200)
        assert.equal(download.headers.get('content-type'), 'application/octet-stream')
        assert.match(download.headers.get('content-disposition'), /^attachment; filename="report\.html"$/)
        assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
        assert.equal(await download.text(), '<h1>Synthetic report</h1>')
        assert.equal((await ownedGet(html.downloadUrl, second)).status, 404)

        async function assertPython(route, step, expected, turn = {}, caller = key) {
            const result = await call(route, 'Python continuity ' + step, 'agent', caller, turn)
            assert.equal(result.status, 200, route + ' ' + step + ': ' + (result.body.message || ''))
            assert.equal(result.body.text ?? result.body.answer, 'Python continuity: ' + expected, route + ' ' + step)
            return result.body
        }
        const namedChat = { chatId: randomUUID() }
        await assertPython(named, 'prepare', 'prepared', namedChat)
        await assertPython(named, 'continue', 'retained', namedChat)
        assert.equal((await call(named, 'Python continuity independent', 'agent', second, namedChat)).status, 403)
        await assertPython(named, 'independent', 'isolated', { chatId: randomUUID() }, second)

        const { chatId: predictedId, sessionToken } = await assertPython(prediction, 'prepare', 'prepared')
        assert.ok(predictedId && sessionToken, 'prediction returns its signed chat identity')
        const predictedChat = { chatId: predictedId, sessionToken }
        await assertPython(prediction, 'continue', 'retained', predictedChat)
        // With the inline worker, the same signed owner can also continue the
        // published prediction's canonical chat through the named API.
        if (!externalWorker) await assertPython(named, 'handoff', 'handoff', predictedChat)
        const rebound = await assertPython(prediction, 'independent', 'isolated', predictedChat, second)
        assert.notEqual(rebound.chatId, predictedId)
        const chatId = randomUUID()
        for (const [caller, units] of [
            [key, 12],
            [second, 26]
        ]) {
            const source = Buffer.from(`item,units\npear,${units - 2}\napple,2\n`)
            const data = 'data:text/csv;base64,' + source.toString('base64')
            for (const workload of ['Bash', 'Python']) {
                const result = await call('prediction/' + intake.id, workload + ' upload', 'agent', caller, {
                    chatId,
                    uploads: [{ type: 'file:full', name: 'sales.csv', mime: 'text/csv', data }]
                })
                assert.equal(result.status, 200, result.body.message)
                assert.equal(result.body.text ?? result.body.answer, workload + ' result: ' + units)
            }
        }
    }
)

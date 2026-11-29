import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..')
const preload = path.join(import.meta.dirname, 'fixtures/kraken-interactive-browser-provider.cjs')
const live = process.env.CUTTLELY_TEST_INTERACTIVE_BROWSER_MODE === 'live'
const entry = live ? 'https://catalog.example.com/' : 'https://catalog.example.invalid/'
const receipt = live ? 'Live catalog receipt verified.' : 'Offline receipt for Kraken test reference.'
const liveSource = {
    [entry]:
        '<title>Catalog preview</title><button id="calculate">Calculate</button><p id="total"></p>' +
        '<script>document.querySelector("#calculate").onclick=()=>{document.querySelector("#total").textContent="JavaScript confirmed 42"}</script>' +
        '<a href="/receipt">Read receipt</a>',
    [entry + 'receipt']: '<title>Catalog receipt</title><p>' + receipt + '</p>'
}
const pages = [
    {
        url: entry,
        html: `<!doctype html><title>Order preview</title><button id="calculate">Calculate</button><p id="total"></p>
<form action="/receipt"><label>Reference <input name="reference" required></label><button>Preview receipt</button></form>
<script>document.querySelector('#calculate').onclick=()=>{document.querySelector('#total').textContent='JavaScript confirmed '+6*7}</script>`
    },
    {
        url: entry + 'receipt',
        query: ['reference'],
        html: `<!doctype html><title>Confirm</title><p id="receipt"></p>
<script>document.querySelector('#receipt').textContent='Offline receipt for '+new URLSearchParams(location.search).get('reference')+'.'</script>`
    }
]

test(
    `signed saved roles use the ${live ? 'reviewed HTTPS' : 'offline'} browser on named and prediction routes in both modes`,
    { skip: process.env.CUTTLELY_TEST_INTERACTIVE_BROWSER_SIGNED_REQUIRED !== '1', timeout: 60000 },
    async (t) => {
        assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-interactive-browser-'))
        const port = await freePort()
        const base = 'http://127.0.0.1:' + port
        const account = { email: 'browser-operator@example.invalid', password: randomUUID() + 'Test1!' }
        const model = randomUUID()
        const name = 'interactive-browser-team'
        const pids = path.join(dir, 'provider-pids')
        const env = dataEnv(dir, port, {
            CUTTLELY_NATIVE_PRIME_TEAMS: name,
            CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            INBOUND_ACCESS_V2: 'on',
            CUTTLELY_HARNESS_QUEUE: 'external',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_ANALYST: 'off',
            QA_INTERACTIVE_MODEL: model,
            QA_INTERACTIVE_PIDS: pids,
            QA_INTERACTIVE_ENTRY: entry,
            QA_INTERACTIVE_LIVE_SOURCE: live ? JSON.stringify(liveSource) : ''
        })
        delete env.CUTTLELY_NATIVE_BROWSER_SESSIONS
        let app, worker
        t.after(async () => {
            try {
                if (worker && worker.exitCode === null && !worker.signalCode) {
                    const exited = once(worker, 'exit')
                    worker.kill('SIGTERM')
                    const grace = setTimeout(() => worker.kill('SIGKILL'), 4000)
                    try {
                        await exited
                    } finally {
                        clearTimeout(grace)
                    }
                }
                await app?.stop()
            } finally {
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        const boot = async () => {
            app = await startServer(root, env, { preload: [preload] })
            await waitForPing(base, app)
        }
        await boot()
        const login = await request(base + '/api/v1/auth/local/login', { method: 'POST', body: account })
        assert.equal(login.status, 200)
        const operator = async (route, body) => {
            const r = await request(base + '/api/v1/' + route, { method: body ? 'POST' : 'GET', body, cookie: login.cookie })
            assert.equal(r.status, 200, route)
            return r.json
        }
        const credential = await operator('credentials', {
            name: 'Synthetic browser model',
            credentialName: 'xaiApi',
            plainDataObj: { xaiApiKey: model }
        })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/field-team.canvas.json'))).flowData)
        graph.nodes = graph.nodes.filter(
            (node) => ['harnessChief', 'chatXAI'].includes(node.data.name) || node.data.inputs?.specialistName === 'browser'
        )
        const kept = new Set(graph.nodes.map((node) => node.id))
        graph.edges = graph.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target))
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        const flow = await operator('chatflows', { type: 'HARNESS', name, apiAccessMode: 'private', flowData: JSON.stringify(graph) })
        const roster = await operator('harnesses/' + name)
        assert.ok(roster.workspaceId && roster.createdAt && roster.chatflowId === flow.id)
        async function issueReader(keyName) {
            const issued = await operator('apikey', {
                keyName,
                permissions: ['chatflows:view'],
                accessPolicy: { scopes: ['predict', 'harness:run', 'harness:read'] },
                resources: [{ resourceType: 'HARNESS', resourceId: flow.id }]
            })
            return issued.find((item) => item.keyName === keyName)
        }
        const primary = await issueReader('interactive-owner')
        const secondary = await issueReader('interactive-foreign')
        assert.ok(primary.id && primary.apiKey && secondary.id && secondary.apiKey)
        env.CUTTLELY_NATIVE_BROWSER_SESSIONS = JSON.stringify([
            {
                workspaceId: roster.workspaceId,
                flowId: flow.id,
                generation: roster.createdAt,
                role: 'browser',
                actor: 'api:' + primary.id,
                entry,
                ...(live ? { mode: 'live', pages: Object.keys(liveSource).map((url) => ({ url })) } : { pages })
            }
        ])
        await app.stop()
        await boot()
        worker = spawn(process.execPath, ['-r', preload, path.join(root, 'packages/harness/worker.mjs')], {
            cwd: root,
            env,
            stdio: 'ignore'
        })
        async function call(route, mode, key) {
            const res = await fetch(base + '/api/v1/' + route, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
                body: JSON.stringify({ question: '/browser_session ' + entry + '\nPreview a sample receipt.', mode, chatId: randomUUID() }),
                signal: AbortSignal.timeout(15000)
            })
            return { status: res.status, body: await res.json() }
        }
        const named = 'harnesses/' + name + '/runs'
        for (const route of ['prediction/' + flow.id, named]) {
            for (const mode of ['agent', 'router']) {
                const result = await call(route, mode, primary.apiKey)
                assert.equal(result.status, 200, route + ' ' + mode + ' ' + result.body.message)
                assert.equal(result.body.text, receipt)
            }
            assert.equal((await call(route, 'agent', secondary.apiKey)).status, 422)
        }
        const actual = fs.readFileSync(pids, 'utf8').trim().split('\n')
        assert.equal(actual.length, 4)
        assert.equal(actual.filter((pid) => pid === String(worker.pid)).length, 2)
    }
)

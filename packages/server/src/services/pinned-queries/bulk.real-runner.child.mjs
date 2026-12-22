// Runs bulk pinned-query testing against the real PostgreSQL runner (packages/harness/runtime/analyst-store.mjs) and a
// stand-in PostgreSQL listener that completes the startup handshake but never answers queries, so only
// cancellation ends a call.
// Checks that a bulk cancel and the per-query deadline reach the runner through options.signal.
// Jest cannot import the ESM runner without --experimental-vm-modules, so bulk.test.ts runs this in a child Node process.
// Prints one JSON line with the outcome.
import Module, { createRequire } from 'node:module'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const requireFromHere = createRequire(import.meta.url)
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({ module: 'commonjs', moduleResolution: 'node', esModuleInterop: true })
requireFromHere('ts-node/register/transpile-only')

const express = requireFromHere('express')
const request = requireFromHere('supertest')
const pinned = requireFromHere('./index.ts')
const bulk = requireFromHere('./bulk.ts')
const router = requireFromHere('../../routes/pinned-queries/index.ts')
const errors = requireFromHere('../../middlewares/errors/index.ts')
const rbac = requireFromHere('../../identity/rbac.ts')
const harnessAccess = requireFromHere('../../services/harnesses/apiAccess.ts')
const store = await import(pathToFileURL(path.join(here, '../../../../harness/runtime/analyst-store.mjs')).href)

const FLOW = '11111111-2222-3333-4444-555555555555'
process.env.CUTTLELY_PINNED_QUERIES = '1'

const sockets = new Set()
let accepted = 0
const listener = net.createServer((socket) => {
    accepted += 1
    sockets.add(socket)
    socket.on('error', () => undefined)
    socket.on('close', () => sockets.delete(socket))
    // Complete the startup handshake, then never answer queries, so only cancellation ends a call.
    let buf = Buffer.alloc(0)
    let started = false
    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk])
        if (started || buf.length < 8) return
        if (buf.readInt32BE(4) === 80877103) {
            socket.write('N')
            buf = buf.subarray(8)
            if (buf.length < 8) return
        }
        const len = buf.readInt32BE(0)
        if (buf.length < len) return
        started = true
        const auth = Buffer.alloc(9)
        auth[0] = 0x52
        auth.writeInt32BE(8, 1)
        auth.writeInt32BE(0, 5)
        const key = Buffer.alloc(13)
        key[0] = 0x4b
        key.writeInt32BE(12, 1)
        key.writeInt32BE(4242, 5)
        key.writeInt32BE(99, 9)
        const ready = Buffer.from([0x5a, 0, 0, 0, 5, 0x49])
        socket.write(Buffer.concat([auth, key, ready]))
    })
})
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
const port = listener.address().port
const hangingUrl = ['postgres://', 'demo', ':', 'placeholder@127.0.0.1:', String(port), '/demo_db'].join('')

const pin = {
    id: 'rr-1',
    name: 'pq_hang',
    purpose: 'Hangs',
    description: '',
    sql: 'SELECT region, count(*) AS deals FROM orders GROUP BY region LIMIT 100',
    params: [],
    version: 1
}
const node = {
    id: 'pg-1',
    data: {
        id: 'pg-1',
        name: 'postgreSQLMCP',
        credential: 'cred-1',
        inputs: {
            analystRelations: 'orders, accounts',
            analystAllowedFunctions: 'count, sum',
            analystRowCap: 100,
            analystTimeoutSeconds: 15,
            pinnedQueries: JSON.stringify([pin])
        }
    }
}

rbac.setTeamPermissionLookup({
    async accessFor() {
        return { owner: false, permissions: ['chatflows:update', 'agentflows:update'] }
    }
})
harnessAccess.setHarnessFlowLookup(async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }))
pinned.setPinnedQueryDeps({
    pinnedQueriesEnabled: () => true,
    hasAnyPermission: async () => true,
    getChatflowByIdForWorkspace: async () => ({ id: FLOW, type: 'HARNESS', workspaceId: 'ws-a' }),
    flowDataForTestChat: async () => JSON.stringify({ nodes: [node], edges: [] }),
    loadCredentialUrl: async () => hangingUrl,
    resolveAnalystConnection: () => ({ kind: 'url', postgresUrl: hangingUrl }),
    analystCallLimits: () => ({ rowCap: 100, timeoutMs: 15000 }),
    getPinnedQueryKey: async () => Buffer.from('0123456789abcdef0123456789abcdef'),
    queryAnalystUrl: store.queryAnalystUrl,
    recordTest: async () => {}
})

const app = express()
app.use(express.json())
app.use((req, _res, next) => {
    req.user = { id: 'user-1', activeWorkspaceId: 'ws-a', activeOrganizationId: 'org-a', permissions: [] }
    req.cuttlelyIdentity = true
    next()
})
app.use('/api/v1/pinned-queries', router.default || router)
app.use(errors.default || errors)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const payload = { mode: 'all', nodes: [{ nodeId: 'pg-1', credential: 'cred-1', inputs: node.data.inputs }] }
const base = `/api/v1/pinned-queries/${FLOW}/test-all`
async function waitDone(jobId) {
    let snap = (await request(app).get(`${base}/${jobId}`)).body
    for (let i = 0; i < 600 && snap.status === 'running'; i++) {
        await sleep(20)
        snap = (await request(app).get(`${base}/${jobId}`)).body
    }
    return snap
}

let out
try {
    const start = await request(app).post(base).send(payload)
    if (start.status !== 200) throw new Error(`start failed ${start.status} ${JSON.stringify(start.body)}`)
    for (let i = 0; i < 150 && accepted === 0; i++) await sleep(20)
    const cancelledAt = Date.now()
    await request(app).post(`${base}/${start.body.jobId}/cancel`)
    const snap = await waitDone(start.body.jobId)
    const cancelMs = Date.now() - cancelledAt

    bulk._clearBulkJobsForTest()
    bulk._setBulkTestOverrides({ timeoutCapMs: 300 })
    const startedAt = Date.now()
    const start2 = await request(app).post(base).send(payload)
    if (start2.status !== 200) throw new Error(`start2 failed ${start2.status} ${JSON.stringify(start2.body)}`)
    const snap2 = start2.body.status === 'running' ? await waitDone(start2.body.jobId) : start2.body
    const timeoutMs = Date.now() - startedAt
    out = {
        accepted,
        cancelStatus: snap.status,
        cancelCount: snap.counts?.cancelled,
        cancelMs,
        timeoutStatus: snap2.status,
        timeoutFailed: snap2.counts?.failed,
        timeoutError: snap2.results?.[0]?.error || '',
        timeoutMs,
        snap,
        snap2
    }
} finally {
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => listener.close(resolve))
}
process.stdout.write(JSON.stringify(out) + '\n')
process.exit(0)

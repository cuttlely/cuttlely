// Proves a mid-run credential rotation or deletion discards the new snapshot on each Dashflows store.
// Arguments: "sqlite" or "postgres". Prints one JSON line.
import Module, { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const requireFromHere = createRequire(import.meta.url)
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({ module: 'commonjs', moduleResolution: 'node', esModuleInterop: true })
requireFromHere('ts-node/register/transpile-only')

const mode = process.argv[2]
if (mode !== 'sqlite' && mode !== 'postgres') throw new Error(`Unknown store mode: ${mode}`)

const { openSqliteDashStore } = await import(pathToFileURL(path.join(here, '../../../../harness/dashflows.mjs')).href)
const { openPostgresDashStore } = await import(pathToFileURL(path.join(here, '../../../../harness/dashflows-postgres.mjs')).href)
const { freshDatabase, pgSkip, poolSource } = await import(pathToFileURL(path.join(here, '../../../../harness/test/dashflows-pg.mjs')).href)

if (mode === 'postgres' && pgSkip) {
    process.stdout.write(`${JSON.stringify({ mode, skipped: true, reason: pgSkip })}\n`)
    process.exit(0)
}

const refreshedAt = '2026-01-01T00:00:00.000Z'
const definition = {
    title: 'Synthetic source dashboard',
    harness: 'synthetic-contract',
    intervalSeconds: 0,
    cards: [
        {
            id: 'card-1',
            title: 'Regional amount',
            kind: 'bar',
            source: 'analyst:0:sample-pin',
            hash: 'ab'.repeat(32),
            params: { month: '2026-10-01' },
            scope: 'October 2026',
            valueField: 'amount',
            labelField: 'region',
            x: 0,
            y: 0
        }
    ]
}
const pin = {
    id: 'sample-pin',
    name: 'pq_monthly',
    version: 1,
    hash: 'pin-hash',
    statementHash: 'statement-hash',
    sql: 'SELECT region FROM demo',
    testedStamp: 'stamp'
}
const record = {
    name: 'synthetic-contract',
    workspaceId: 'team-a',
    chatflowId: 'canvas-1',
    specialists: [
        {
            name: 'analyst',
            modules: [
                {
                    nodeName: 'postgreSQLMCP',
                    nodeId: 'node-1',
                    credential: 'cred-a',
                    inputs: { pinnedQueries: [pin] }
                }
            ]
        }
    ]
}

const credentials = new Map([['cred-a', { updatedDate: refreshedAt }]])
let phase = 'claim'
function stamp(ids) {
    return ids
        .map((id) => {
            const row = credentials.get(id)
            if (!row || phase === 'missing') return `${id}@missing`
            if (phase === 'rotated') return `${id}@2026-02-02T00:00:00.000Z`
            return `${id}@${row.updatedDate}`
        })
        .sort()
        .join(',')
}

const stub = (request, exports) => {
    const file = requireFromHere.resolve(path.join(here, request))
    const module = new Module(file)
    module.filename = file
    module.loaded = true
    module.exports = exports
    requireFromHere.cache[file] = module
}
const pinned = requireFromHere('../pinned-queries')
stub('../pinned-queries', {
    ...pinned,
    datasetCredentialReadable: async (id) => credentials.has(id) && phase !== 'missing'
})
stub('../harnesses', {
    __esModule: true,
    default: { getHarness: async () => record },
    loadHarness: async (name) =>
        name === 'credential-store.mjs'
            ? {
                  credentialStampAsync: async (ids) => stamp(ids),
                  credentialReadableAsync: async (id) => credentials.has(id) && phase !== 'missing'
              }
            : name === './dashflows.mjs'
            ? dashflowsModule
            : { executeSpecialistTool: async () => 'typed-source-result' }
})
stub('../../identity/rbac', { resolveTeamAccess: async () => ({ owner: false, permissions: ['chatflows:update'] }) })
stub('../../utils/logger', { __esModule: true, default: { warn() {}, info() {}, error() {} } })
stub('../../settings/runs', {
    isDraining: () => false,
    isShuttingDown: () => false,
    trackBackgroundRun: (run) => run,
    onDrainStart: () => () => undefined
})

let store
let database
let pool
if (mode === 'sqlite') {
    store = openSqliteDashStore(path.join(os.tmpdir(), `dashflows-credential-${process.pid}.sqlite`))
} else {
    database = await freshDatabase('zz_dash_credential')
    pool = poolSource(database.config)
    store = await openPostgresDashStore(pool.source)
}
const dashflowsModule = {
    dashStore: () => store,
    materializeCached: async () => {
        phase = scenario
        return { id: 'new' }
    },
    DashFlowError: class DashFlowError extends Error {
        constructor(message, status) {
            super(message)
            this.status = status
        }
    }
}
let scenario = 'claim'
const { refreshDashboard } = requireFromHere('./index.ts')

async function run(next) {
    phase = 'claim'
    scenario = next
    credentials.set('cred-a', { updatedDate: refreshedAt })
    const saved = await store.save(null, 'team-a', 'owner', definition)
    const claim = await store.claim(saved.id, 'team-a')
    await store.settle(saved.id, 'team-a', claim, { id: 'kept', refreshedAt, cards: [] }, null)
    await refreshDashboard(saved.id, 'team-a')
    const row = await store.get(saved.id, 'team-a')
    return { snapshotId: row.snapshot?.id ?? null, refreshedAt: row.snapshot?.refreshedAt ?? null }
}

const outcome = { mode, skipped: false }
try {
    outcome.rotate = await run('rotated')
    outcome.delete = await run('missing')
} finally {
    await store?.close?.()
    await pool?.end()
    await database?.drop()
}
process.stdout.write(`${JSON.stringify(outcome)}\n`)

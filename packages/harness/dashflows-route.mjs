// Save round trip through the real Dashflows route, on both stores.
// Jest cannot import the harness ESM package, so this runs under node:test and loads the route with the TypeScript loader.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { compilePinned } from './runtime/pinned-query.mjs'
import { computeStamp, stampPayload, verifyStamp } from './runtime/pinned-stamp.mjs'
import { freshDatabase, pgSkip, poolSource } from './test/dashflows-pg.mjs'

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server')
const requireFromServer = createRequire(path.join(serverRoot, 'package.json'))
const queryName = (slug) => ['pq', slug].join('_')
const pin = {
    id: 'sample-pin',
    name: queryName('monthly'),
    version: 1,
    sql: 'SELECT region, amount FROM demo_totals WHERE month = :month LIMIT 100',
    params: [{ name: 'month', type: 'date', required: true }],
    testedStamp: 'synthetic-test-stamp',
    testedColumns: [
        { name: 'region', type: 'text' },
        { name: 'amount', type: 'numeric' }
    ]
}
const harnessRecord = {
    name: 'synthetic-contract',
    workspaceId: 'team-a',
    specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [pin] } }] }]
}
const hash = compilePinned(pin).statementHash
let bridgePayload = JSON.stringify({
    rows: [{ region: 'North', amount: '1', total: '10' }],
    truncated: false,
    pinned: { id: pin.id, name: pin.name, version: pin.version, hash }
})
let reads = 0
let driverFields = []
let dashflows
const testSigningKey = Buffer.alloc(32, 23)
const nodeGuard = createRequire(import.meta.url)('./runtime/node-guard.cjs')
function fixturePayload(entry, inputs, cred = '') {
    const settings = nodeGuard.nodeGuardSettings(inputs)
    return stampPayload({
        workspaceId: 'team-a',
        cred,
        statementHash: compilePinned(entry).statementHash,
        params: entry.params,
        relations: settings.relations,
        allowedFunctions: settings.stampFunctions,
        testedColumns: entry.testedColumns
    })
}
function signFixture() {
    pin.testedStamp = computeStamp(testSigningKey, fixturePayload(pin, harnessRecord.specialists[0].modules[0].inputs))
}
signFixture()
let restoreVerifier
let serverModules
const previousDashFlows = process.env.CUTTLELY_DASH_FLOWS
const sqliteDirs = []
let pg
let pgDatabase

function card(patch = {}) {
    return {
        id: 'card-1',
        title: 'Regional amount',
        kind: 'bar',
        source: 'analyst:0:sample-pin',
        hash,
        params: { month: '2026-10-01' },
        scope: 'October 2026 / all regions',
        valueField: 'amount',
        labelField: 'region',
        x: 0,
        y: 0,
        ...patch
    }
}
function definition(cards = [card()], title = 'Synthetic source dashboard') {
    return { title, harness: harnessRecord.name, intervalSeconds: 0, cards }
}

function loadRoute() {
    if (serverModules) return serverModules
    process.env.TS_NODE_PROJECT = path.join(serverRoot, 'tsconfig.json')
    process.env.TS_NODE_TRANSPILE_ONLY = 'true'
    process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({
        module: 'commonjs',
        moduleResolution: 'node',
        esModuleInterop: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        skipLibCheck: true
    })
    requireFromServer('ts-node/register/transpile-only')
    // This fixture uses a temporary dashboard store and has no application identity database.
    requireFromServer('./src/identity/production.ts').applicationSql = () => ({ type: 'sqlite', query: async () => [] })
    const harnesses = requireFromServer('./src/services/harnesses/index.ts')
    const pinned = requireFromServer('./src/services/pinned-queries/index.ts')
    const previousVerifier = pinned.pinnedSourceVerifier
    pinned.pinnedSourceVerifier = async () => (entry, inputs, cred) =>
        verifyStamp(testSigningKey, fixturePayload(entry, inputs, cred), entry.testedStamp)
    restoreVerifier = () => {
        pinned.pinnedSourceVerifier = previousVerifier
    }
    harnesses.default.getHarness = async () => harnessRecord
    harnesses.contextFor = async () => ({})
    harnesses.setHarnessModuleLoader(async (file) => {
        if (file === './dashflows.mjs') return dashflows
        if (file === 'pinned-names.mjs') return import('./pinned-names.mjs')
        if (file === './dashflow-card-contract.mjs') return import('./dashflow-card-contract.mjs')
        if (file === 'bridge.mjs')
            return {
                executeSpecialistTool: async (_h, _s, _name, _args, options) => {
                    reads++
                    options.flowOptions?.captureDashflowColumns?.(driverFields)
                    return bridgePayload
                }
            }
        throw new Error(`Unexpected harness module ${file}`)
    })
    const express = requireFromServer('express')
    const router = requireFromServer('./src/routes/dashflows/index.ts').default
    const errors = requireFromServer('./src/middlewares/errors/index.ts').default
    const { setTeamPermissionLookup } = requireFromServer('./src/identity/rbac.ts')
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
        req.user = { id: 'editor', activeWorkspaceId: 'team-a', activeOrganizationId: 'org' }
        next()
    })
    app.use('/dashflows', router)
    app.use(errors)
    serverModules = { app, setTeamPermissionLookup }
    return serverModules
}

function listen(app) {
    const server = http.createServer(app)
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const address = server.address()
            resolve({ server, base: `http://127.0.0.1:${address.port}` })
        })
    })
}
async function call(base, method, pathname, body) {
    const response = await fetch(base + pathname, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    let parsed = text
    if (text) {
        try {
            parsed = JSON.parse(text)
        } catch {
            parsed = text
        }
    }
    return { status: response.status, body: parsed }
}

async function useSqlite() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashflow-route-'))
    sqliteDirs.push(dir)
    const file = path.join(dir, 'dash.sqlite')
    dashflows.setDashStore(await dashflows.openSqliteDashStore(file), file)
}
async function usePostgres() {
    await pg.source.query('DROP SCHEMA IF EXISTS cuttlely_dashflows CASCADE')
    dashflows.setDashStore(await dashflows.openDashStore(undefined, { source: pg.source }))
}

describe('dashflows route', () => {
    before(async () => {
        process.env.CUTTLELY_DASH_FLOWS = 'true'
        dashflows = await import(pathToFileURL(path.join(serverRoot, '../harness/dashflows.mjs')).href)
        loadRoute()
        loadRoute().setTeamPermissionLookup({
            accessFor: async (id) => ({
                owner: false,
                permissions: id === 'editor' ? ['chatflows:view', 'chatflows:update'] : ['chatflows:view']
            })
        })
        if (!pgSkip) {
            pgDatabase = await freshDatabase('zz_dashflows_route')
            pg = poolSource(pgDatabase.config)
        }
    })
    after(async () => {
        // This fixture uses a temporary dashboard store and has no application identity database.
        requireFromServer('./src/identity/production.ts').applicationSql = () => ({ type: 'sqlite', query: async () => [] })
        const harnesses = requireFromServer('./src/services/harnesses/index.ts')
        restoreVerifier?.()
        harnesses.setHarnessModuleLoader(null)
        dashflows?.setDashStore(undefined)
        await pg?.end()
        await pgDatabase?.drop()
        for (const dir of sqliteDirs) fs.rmSync(dir, { recursive: true, force: true })
        loadRoute().setTeamPermissionLookup(null)
        if (previousDashFlows === undefined) delete process.env.CUTTLELY_DASH_FLOWS
        else process.env.CUTTLELY_DASH_FLOWS = previousDashFlows
    })

    async function waitForSnapshot(base, id) {
        const started = Date.now()
        let body = {}
        while (Date.now() - started < 8000) {
            body = (await call(base, 'GET', `/dashflows/${id}`)).body
            if (body.snapshot || body.error) return body
            await new Promise((resolve) => setTimeout(resolve, 40))
        }
        return body
    }

    function routeSuite(kind) {
        const skip = kind === 'postgres' ? pgSkip : false
        test(
            `[${kind}] discovers missing columns once for twelve cards and verifies refresh without mutating the stamp`,
            { skip },
            async () => {
                if (kind === 'postgres') await usePostgres()
                else await useSqlite()
                const { server, base } = await listen(loadRoute().app)
                const original = pin.testedColumns
                const payload = bridgePayload
                try {
                    driverFields = [...original, { name: 'total', type: 'numeric' }]
                    pin.testedColumns = []
                    signFixture()
                    reads = 0
                    const cards = Array.from({ length: 12 }, (_, i) => card({ id: 'card-' + i }))
                    const preview = await call(base, 'POST', '/dashflows/proposal', {
                        mode: 'template',
                        harness: harnessRecord.name,
                        question: 'GTM command center',
                        title: 'Template',
                        cards
                    })
                    assert.equal(preview.status, 200, JSON.stringify(preview.body))
                    assert.equal(preview.body.previews.length, 12)
                    assert.equal(preview.body.schemas.length, 1)
                    assert.equal(reads, 1)
                    reads = 0
                    const created = await call(base, 'POST', '/dashflows', { definition: preview.body.definition })
                    assert.equal(created.status, 200, JSON.stringify(created.body))
                    assert.equal(reads, 1)
                    assert.deepEqual(pin.testedColumns, [])
                    const id = created.body.id
                    assert.equal((await call(base, 'POST', '/dashflows/' + id + '/refresh', {})).status, 202)
                    assert.equal((await waitForSnapshot(base, id)).snapshot.cards.length, 12)
                    assert.equal(reads, 2)
                    const layout = {
                        ...created.body.definition,
                        theme: 'office',
                        cards: created.body.definition.cards.map((c) => ({ ...c, x: c.x + 10, size: 'wide' }))
                    }
                    const saved = await call(base, 'PUT', '/dashflows/' + id, { definition: layout, revision: 1 })
                    assert.equal(saved.status, 200)
                    assert.equal(reads, 2, 'layout saves should not run queries')
                    assert.equal(saved.body.snapshot.cards.length, 12)
                    const changed = { ...layout, cards: layout.cards.map((c) => ({ ...c, params: { month: '2026-09-01' } })) }
                    const conflict = await call(base, 'PUT', '/dashflows/' + id, { definition: changed, revision: 1 })
                    assert.equal(conflict.status, 409)
                    assert.equal(reads, 2, 'reject stale writes before missing-column discovery')
                    const claim = await dashflows.dashStore().claim(id, 'team-a')
                    assert.equal((await call(base, 'PUT', '/dashflows/' + id, { definition: changed, revision: 2 })).status, 409)
                    assert.equal(reads, 2)
                    await dashflows.dashStore().settle(id, 'team-a', claim, saved.body.snapshot, null)
                    const resaved = await call(base, 'PUT', '/dashflows/' + id, { definition: changed, revision: 2 })
                    assert.equal(resaved.status, 200)
                    assert.equal(resaved.body.snapshot, null)
                    assert.equal(reads, 3, 'revalidate changed scope')
                    const stale = await call(base, 'POST', '/dashflows', { definition: definition([card({ hash: 'a'.repeat(64) })]) })
                    assert.equal(stale.status, 409)
                    assert.equal(reads, 3)
                    driverFields = []
                    const missing = await call(base, 'POST', '/dashflows', { definition: definition(cards) })
                    assert.equal(missing.status, 422)
                    assert.ok(missing.body.message.length < 300)
                    driverFields = original
                    bridgePayload = JSON.stringify({ ...JSON.parse(payload), pinned: { ...JSON.parse(payload).pinned, version: 3 } })
                    assert.equal((await call(base, 'POST', '/dashflows', { definition: definition() })).status, 409)
                } finally {
                    pin.testedColumns = original
                    signFixture()
                    bridgePayload = payload
                    server.close()
                }
            }
        )

        test(`[${kind}] route saves a valid dashboard and reads the updated draft back`, { skip }, async () => {
            if (kind === 'postgres') await usePostgres()
            else await useSqlite()
            const { server, base } = await listen(loadRoute().app)
            try {
                const created = await call(base, 'POST', '/dashflows', { definition: definition() })
                assert.equal(created.status, 200, JSON.stringify(created.body))
                assert.equal(created.body.definition.cards[0].valueField, 'amount')
                const loaded = await call(base, 'GET', `/dashflows/${created.body.id}`)
                assert.equal(loaded.status, 200)
                assert.equal(loaded.body.definition.title, 'Synthetic source dashboard')
                const updated = await call(base, 'PUT', `/dashflows/${created.body.id}`, {
                    definition: definition([card()], 'Updated synthetic board'),
                    revision: created.body.revision
                })
                assert.equal(updated.status, 200, JSON.stringify(updated.body))
                assert.equal(updated.body.definition.title, 'Updated synthetic board')
                const reread = await call(base, 'GET', `/dashflows/${created.body.id}`)
                assert.equal(reread.body.definition.title, 'Updated synthetic board')
                assert.equal(reread.body.revision, created.body.revision + 1)
            } finally {
                server.close()
            }
        })

        test(`[${kind}] route lists every binding problem and keeps a missing or stale source at 409`, { skip }, async () => {
            if (kind === 'postgres') await usePostgres()
            else await useSqlite()
            const { server, base } = await listen(loadRoute().app)
            try {
                const beforeList = await call(base, 'GET', '/dashflows')
                const invalid = await call(base, 'POST', '/dashflows', {
                    definition: definition([
                        card({
                            params: { extra: 'x' },
                            valueField: 'region',
                            labelField: 'missing_label',
                            columns: ['ghost']
                        }),
                        card({ id: 'card-2', title: 'Second card', params: { month: 'yesterday' } })
                    ])
                })
                assert.equal(invalid.status, 422, JSON.stringify(invalid.body))
                assert.equal(invalid.body.success, false)
                assert.deepEqual(
                    invalid.body.problems.map((problem) => `${problem.cardId}:${problem.code}`),
                    [
                        'card-1:unknown_param',
                        'card-1:missing_param',
                        'card-1:value_field_type',
                        'card-1:label_field_missing',
                        'card-1:column_missing',
                        'card-2:param_type'
                    ]
                )
                for (const problem of invalid.body.problems) {
                    assert.equal(typeof problem.cardId, 'string')
                    assert.equal(typeof problem.field, 'string')
                    assert.equal(typeof problem.code, 'string')
                    assert.equal(typeof problem.message, 'string')
                    assert.match(problem.message, /Regional amount|Second card/)
                }
                assert.match(invalid.body.message, /Regional amount/)
                const afterList = await call(base, 'GET', '/dashflows')
                assert.equal(afterList.body.length, beforeList.body.length)

                const missing = await call(base, 'POST', '/dashflows', {
                    definition: definition([card({ source: 'analyst:0:missing-pin', params: { month: 'yesterday' } })])
                })
                assert.equal(missing.status, 409)
                assert.match(missing.body.message, /no longer available/)
                assert.equal(missing.body.problems, undefined)

                const stale = await call(base, 'POST', '/dashflows', {
                    definition: definition([card({ hash: 'ab'.repeat(32), params: { month: 'yesterday' } })])
                })
                assert.equal(stale.status, 409)
                assert.match(stale.body.message, /tested source changed/)
                assert.equal(stale.body.problems, undefined)
                assert.equal((await call(base, 'GET', '/dashflows')).body.length, beforeList.body.length)
            } finally {
                server.close()
            }
        })

        test(`[${kind}] route still views, refreshes and serves a saved dashboard that fails the new check`, { skip }, async () => {
            if (kind === 'postgres') await usePostgres()
            else await useSqlite()
            const store = dashflows.dashStore()
            const savedDefinition = definition([card({ kind: 'metric', valueField: 'total', labelField: '' })])
            const saved = await store.save(null, 'team-a', 'editor', savedDefinition)
            const { server, base } = await listen(loadRoute().app)
            try {
                const viewed = await call(base, 'GET', `/dashflows/${saved.id}`)
                assert.equal(viewed.status, 200)
                assert.equal(viewed.body.definition.cards[0].valueField, 'total')
                const started = await call(base, 'POST', `/dashflows/${saved.id}/refresh`, {})
                assert.equal(started.status, 202, JSON.stringify(started.body))
                const refreshed = await waitForSnapshot(base, saved.id)
                assert.equal(refreshed.error ?? null, null, JSON.stringify(refreshed))
                assert.equal(refreshed.snapshot.cards[0].rows[0].total, '10')
                const published = await call(base, 'POST', `/dashflows/${saved.id}/publish`, { revision: saved.revision })
                assert.equal(published.status, 200, JSON.stringify(published.body))
                const shared = await call(base, 'GET', `/dashflows/${saved.id}/published`)
                assert.equal(shared.status, 200, JSON.stringify(shared.body))
                assert.equal(shared.body.definition.cards[0].valueField, 'total')
                assert.equal(shared.body.snapshot.cards[0].rows[0].total, '10')
                const rejected = await call(base, 'PUT', `/dashflows/${saved.id}`, {
                    definition: savedDefinition,
                    revision: saved.revision
                })
                assert.equal(rejected.status, 422, JSON.stringify(rejected.body))
                assert.deepEqual(
                    rejected.body.problems.map((problem) => problem.code),
                    ['value_field_missing']
                )
                const stillThere = await call(base, 'GET', `/dashflows/${saved.id}`)
                assert.equal(stillThere.body.definition.cards[0].valueField, 'total')
            } finally {
                server.close()
            }
        })
    }

    routeSuite('sqlite')
    routeSuite('postgres')
})

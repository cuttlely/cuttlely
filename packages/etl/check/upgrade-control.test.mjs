import { createPredictionAttachment, selectPredictionFiles, withPredictionAttachments } from '../../harness/prediction-files.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { hermesHome } from '../../harness/paths.mjs'
import { Readable } from 'node:stream'
import { saveUpload } from '../api.mjs'
import { sourceUnits } from '../sources.mjs'
import { selectEtlUploads } from '../stored-uploads.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { createTestSource, skipReason } from './pg-source.mjs'
import { startStorageUpgrade } from '../storage-upgrade.mjs'
import { appendTurn, readMessages, closeSessions } from '../../harness/session.mjs'
import { beginAgentTurn, agentTurn } from '../../harness/agent-run-context.mjs'
import { closeQueueDb, database, acquireTurn, admitTurn, releaseTurn } from '../../harness/lock.mjs'
import { configureHarnessPostgres } from '../../harness/side-store-postgres.mjs'
import { db, closeDb } from '../db.mjs'
import { saveHarness, getHarness, setHarnessCategory } from '../../harness/store.mjs'
import { gate, useBackend } from '../store.mjs'
import { assertStorageReady, jobsStopped, pauseStorage, trackStorageJob } from '../../harness/side-store-maintenance.mjs'

const flushHeartbeat = () => new Promise((resolve) => setImmediate(resolve))

async function heartbeatFixture(t, options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-heartbeat-'))
    const previous = { data: process.env.CUTTLELY_DATA_DIR, etl: process.env.CUTTLELY_ETL_DIR }
    process.env.CUTTLELY_DATA_DIR = root
    process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
    const queries = [],
        releases = [],
        errors = []
    let listener, queryHook
    const member = {
        async execute(sql, params) {
            queries.push({ sql, params })
            if (queryHook) await queryHook(sql, params)
            return { rows: [{ ok: true, control: null, installed: null, pilot: null }], fields: [], affected: 1 }
        },
        onLost(callback) {
            listener = callback
        },
        release(error) {
            releases.push(error)
        }
    }
    const source = { dialect: 'postgres', session: async () => member }
    const controller = await startStorageUpgrade({
        source,
        config: {},
        enabled: true,
        heartbeatIntervalMs: 50,
        heartbeatTimeoutMs: 20,
        log: { info() {}, warn() {}, error: (message) => errors.push(message) },
        ...options
    })
    let closed = false
    async function close() {
        if (!closed) {
            closed = true
            await controller.close()
        }
    }
    t.after(async () => {
        await close()
        closeDb()
        closeQueueDb()
        closeSessions()
        configureHarnessPostgres(null)
        useBackend(null)
        pauseStorage(false)
        gate.open()
        if (previous.data === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = previous.data
        if (previous.etl === undefined) delete process.env.CUTTLELY_ETL_DIR
        else process.env.CUTTLELY_ETL_DIR = previous.etl
        fs.rmSync(root, { recursive: true, force: true })
    })
    return {
        controller,
        queries,
        releases,
        errors,
        member,
        close,
        lose: () => listener(),
        hook: (hook) => (queryHook = hook),
        heartbeats: () => queries.filter(({ sql }) => sql === 'SELECT 1')
    }
}

test('loss aborts active Native jobs immediately and refuses new ones', async (t) => {
    const fixture = await heartbeatFixture(t)
    await trackStorageJob(async (signal) => {
        fixture.lose()
        assert.equal(signal.aborted, true)
        await assert.rejects(
            trackStorageJob(() => assert.fail('dispatched')),
            { code: 'aborted' }
        )
    })
})

test('the coordinator sends SQL on its reserved member every five minutes and stops when closed', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t, { heartbeatIntervalMs: undefined })
    t.mock.timers.tick(5 * 60 * 1000 - 1)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 0)
    t.mock.timers.tick(1)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 1)
    t.mock.timers.tick(5 * 60 * 1000)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 2)
    assert.equal(fixture.controller.failure(), null)
    await fixture.close()
    const count = fixture.queries.length
    t.mock.timers.tick(10 * 60 * 1000)
    await flushHeartbeat()
    assert.equal(fixture.queries.length, count)
    assert.equal(fixture.releases.length, 1)
})

for (const action of ['acquire', 'release']) {
    test(`a silent coordinator during lease ${action} fences once without waiting for an idle heartbeat`, async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const failures = []
        const fixture = await heartbeatFixture(t, { onFailure: (failure) => failures.push(failure.code) })
        const release = action === 'release' && (await fixture.controller.tryLease('schedule-tick'))
        fixture.hook((sql) => sql.includes('hashtextextended($1,517)') && new Promise(() => {}))
        const pending = release ? release() : fixture.controller.tryLease('schedule-tick')
        const rejected = assert.rejects(pending, { code: 'ETIMEDOUT' })
        await flushHeartbeat()
        t.mock.timers.tick(20)
        await flushHeartbeat()
        assert.deepEqual(failures, ['coordinator_connection_lost'])
        await rejected
        assert.equal(fixture.releases[0].code, 'ETIMEDOUT')
        assert.equal(await fixture.controller.tryLease('other'), null)
        t.mock.timers.tick(200)
        await flushHeartbeat()
        assert.equal(fixture.heartbeats().length, 0)
        assert.equal(failures.length, 1)
    })
}

test('a coordinator heartbeat never overlaps or queues behind a reserved storage query', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t)
    let unblock
    fixture.hook((sql) => sql.startsWith('SELECT pg_try_advisory_lock(') && new Promise((resolve) => (unblock = resolve)))
    const operation = fixture.controller.transition('resume-jobs')
    await flushHeartbeat()
    t.mock.timers.tick(100)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 0)
    fixture.hook(null)
    unblock()
    await operation
    t.mock.timers.tick(50)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 1)
})

test('long storage activity on other connections still keeps its idle reserved member alive', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t)
    let stopDrain
    const operation = fixture.controller.transition('upgrade', { drain: () => new Promise((_, reject) => (stopDrain = reject)) })
    await flushHeartbeat()
    assert.equal(fixture.controller.progress().activity.action, 'upgrade')
    for (let i = 0; i < 3; i++) {
        t.mock.timers.tick(50)
        await flushHeartbeat()
    }
    assert.equal(fixture.heartbeats().length, 3)
    stopDrain(new Error('synthetic end of held storage work'))
    await assert.rejects(operation, /synthetic end/)
})

test('one stalled heartbeat expires, discards its member and refuses waiting storage work without a pg query queue', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t)
    fixture.hook((sql) => sql === 'SELECT 1' && new Promise(() => {}))
    t.mock.timers.tick(50)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 1)
    const before = fixture.queries.length
    const operation = fixture.controller.transition('resume-jobs')
    const rejected = assert.rejects(operation, /lost its PostgreSQL connection/)
    await flushHeartbeat()
    assert.equal(fixture.queries.length, before)
    t.mock.timers.tick(20)
    await flushHeartbeat()
    await rejected
    assert.equal(fixture.releases.length, 1)
    assert.equal(fixture.releases[0].code, 'ETIMEDOUT')
    assert.equal(fixture.controller.failure().code, 'coordinator_connection_lost')
    assert.throws(gate.assertOpen, { code: 'coordinator_connection_lost', status: 503 })
    await assert.rejects(fixture.controller.transition('resume-jobs'), /lost its PostgreSQL connection/)
    t.mock.timers.tick(1000)
    await flushHeartbeat()
    assert.equal(fixture.queries.length, before)
})

test('connection loss cancels an in-flight heartbeat and logs only permitted connection diagnostics once', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t)
    fixture.member.diagnostics = () => ({
        driverCode: 'ECONNRESET',
        connectionAgeMs: 3605000,
        lastSuccessfulQueryAgeMs: 300000,
        backendPid: 42,
        message: 'CONNECTION_DETAIL_SENTINEL',
        connectionString: 'CONNECTION_STRING_SENTINEL',
        parameters: ['PRIVATE_PARAMETER_SENTINEL']
    })
    fixture.hook((sql) => sql === 'SELECT 1' && new Promise(() => {}))
    t.mock.timers.tick(50)
    await flushHeartbeat()
    fixture.lose()
    fixture.lose()
    await flushHeartbeat()
    assert.equal(fixture.errors.length, 1)
    assert.match(fixture.errors[0], /"driverCode":"ECONNRESET"/)
    assert.match(fixture.errors[0], /"backendPid":42/)
    assert.doesNotMatch(fixture.errors[0], /CONNECTION_DETAIL_SENTINEL|CONNECTION_STRING_SENTINEL|PRIVATE_PARAMETER_SENTINEL|parameters/)
    assert.equal(fixture.releases.length, 1)
    t.mock.timers.tick(1000)
    await flushHeartbeat()
    assert.equal(fixture.heartbeats().length, 1)
    await fixture.close()
    assert.equal(fixture.errors.length, 1)
})

test('closing during a heartbeat retires its member and clears timers without a false connection-loss failure', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fixture = await heartbeatFixture(t)
    fixture.hook((sql) => sql === 'SELECT 1' && new Promise(() => {}))
    t.mock.timers.tick(50)
    await flushHeartbeat()
    const count = fixture.queries.length
    await fixture.close()
    assert.equal(fixture.controller.failure(), null)
    assert.equal(fixture.errors.length, 0)
    assert.equal(fixture.releases[0].message, 'The storage coordinator is closing.')
    t.mock.timers.tick(1000)
    await flushHeartbeat()
    assert.equal(fixture.queries.length, count)
})

test('startup refuses a coordinator routed to another backend between statements', { skip: skipReason }, async () => {
    const source = await createTestSource()
    const first = await source.session()
    const second = await source.session()
    let initial = true
    const warnings = []
    source.session = async () => ({
        diagnostics: () => ({ backendPid: 2147483647 }),
        async execute(sql, params) {
            const session = initial ? first : second
            initial = false
            return session.execute(sql, params)
        },
        release() {}
    })
    try {
        await assert.rejects(
            startStorageUpgrade({ source, enabled: true, log: { warn: (message) => warnings.push(message) } }),
            /session pooling/
        )
        assert.match(warnings[0], /Transaction pooling is unsupported/)
        assert.throws(gate.assertOpen)
    } finally {
        first.release(true)
        second.release(true)
        pauseStorage(false)
        gate.open()
        await source.cleanup()
    }
})

test('a failed coordinator startup never leaves a heartbeat timer or retries its reserved query', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let queries = 0,
        releases = 0
    const failure = new Error('synthetic startup failure')
    const source = {
        session: async () => ({
            execute: async () => {
                queries++
                throw failure
            },
            release: () => {
                releases++
            }
        })
    }
    t.after(() => {
        pauseStorage(false)
        gate.open()
    })
    await assert.rejects(startStorageUpgrade({ source, heartbeatIntervalMs: 50, log: { error() {} } }), failure)
    t.mock.timers.tick(1000)
    await flushHeartbeat()
    assert.equal(queries, 1)
    assert.equal(releases, 1)
})

test(
    'reserved-session SQL prevents expiry through an isolated idle TCP proxy while pooled health queries do not',
    { skip: skipReason },
    async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-idle-proxy-'))
        const previous = { data: process.env.CUTTLELY_DATA_DIR, etl: process.env.CUTTLELY_ETL_DIR }
        const source = await createTestSource()
        assert.equal(source.connection.host, '127.0.0.1', 'the idle simulation must use an isolated local PostgreSQL fixture')
        const { Pool } = createRequire(new URL('../../server/package.json', import.meta.url))('pg')
        const sockets = new Set()
        let expirations = 0
        let pauseResponses
        const proxy = net.createServer((client) => {
            const upstream = net.connect({ host: '127.0.0.1', port: source.connection.port })
            pauseResponses = () => upstream.pause()
            client.on('close', () => upstream.destroy())
            upstream.on('close', () => client.destroy())
            for (const socket of [client, upstream]) {
                sockets.add(socket)
                socket.on('close', () => sockets.delete(socket))
                socket.on('error', () => {
                    client.destroy()
                    upstream.destroy()
                })
            }
            client.setTimeout(1200, () => {
                expirations++
                client.destroy()
                upstream.destroy()
            })
            client.pipe(upstream).pipe(client)
        })
        await new Promise((resolve, reject) => {
            proxy.once('error', reject)
            proxy.listen(0, '127.0.0.1', resolve)
        })
        const pool = new Pool({ ...source.connection, host: '127.0.0.1', port: proxy.address().port, max: 1 })
        let controller,
            reserved,
            released = false,
            heartbeats = 0
        const queries = []
        source.session = async () => {
            reserved = await pool.connect()
            const session = {
                execute: async (sql, params) => {
                    queries.push(sql)
                    const result = await reserved.query(sql, params)
                    if (sql === 'SELECT 1') heartbeats++
                    return { rows: result.rows, fields: result.fields, affected: result.rowCount ?? 0 }
                },
                onLost: (listener) => reserved.on('error', listener),
                release: (error) => {
                    if (!released) {
                        released = true
                        reserved.release(error || true)
                    }
                }
            }
            return session
        }
        async function waitFor(predicate, timeout = 6000) {
            const limit = performance.now() + timeout
            while (!predicate()) {
                assert.ok(performance.now() < limit, 'the isolated idle proxy condition must finish within its test deadline')
                // These use a separate pool and cannot refresh the reserved TCP stream.
                assert.equal((await source.query('SELECT 1 AS healthy'))[0].healthy, 1)
                await new Promise((resolve) => setTimeout(resolve, 25))
            }
        }
        try {
            process.env.CUTTLELY_DATA_DIR = root
            process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
            controller = await startStorageUpgrade({
                source,
                config: source.connection,
                enabled: true,
                heartbeatIntervalMs: 100,
                heartbeatTimeoutMs: 700,
                log: { info() {}, warn() {}, error() {} }
            })
            const backend = reserved.processID
            const started = performance.now()
            await waitFor(() => performance.now() - started >= 2800 && heartbeats >= 10)
            assert.equal(expirations, 0)
            assert.equal(controller.failure(), null)
            assert.equal((await reserved.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, backend)
            await controller.close()
            controller = null
            released = false

            // Control: ordinary pooled health traffic cannot protect an idle coordinator.
            controller = await startStorageUpgrade({
                source,
                config: source.connection,
                enabled: true,
                heartbeatIntervalMs: 60000,
                heartbeatTimeoutMs: 700,
                log: { info() {}, warn() {}, error() {} }
            })
            await waitFor(() => controller.failure()?.code === 'coordinator_connection_lost')
            assert.equal(expirations, 1)
            assert.equal((await source.query('SELECT 1 AS healthy'))[0].healthy, 1)
            assert.throws(gate.assertOpen, { code: 'coordinator_connection_lost', status: 503 })
            const count = queries.length
            await assert.rejects(controller.transition('resume-jobs'), /lost its PostgreSQL connection/)
            assert.equal(queries.length, count)
            await controller.close()
            controller = null
            released = false

            // Drop replies on an established session. Both the idle heartbeat and a
            // pending scheduling lease must discard the actual client on timeout.
            for (const lease of [false, true]) {
                controller = await startStorageUpgrade({
                    source,
                    config: source.connection,
                    enabled: true,
                    heartbeatIntervalMs: 100,
                    heartbeatTimeoutMs: 200,
                    log: { info() {}, warn() {}, error() {} }
                })
                const ended = new Promise((resolve) => reserved.once('end', resolve))
                const beforeStall = queries.length
                pauseResponses()
                const pending = lease && assert.rejects(controller.tryLease('schedule-tick'), { code: 'ETIMEDOUT' })
                await waitFor(() => controller.failure()?.code === 'coordinator_connection_lost')
                await pending
                await ended
                assert.equal(released, true)
                assert.equal(reserved.queryQueue.length, 0)
                assert.equal(queries.length, beforeStall + 1)
                await assert.rejects(controller.transition('resume-jobs'), /lost its PostgreSQL connection/)
                assert.equal(queries.length, beforeStall + 1)
                await controller.close()
                controller = null
                released = false
            }
        } finally {
            await controller?.close()
            for (const socket of sockets) socket.destroy()
            await new Promise((resolve) => proxy.close(resolve))
            await pool.end()
            await source.cleanup()
            closeDb()
            closeQueueDb()
            closeSessions()
            configureHarnessPostgres(null)
            useBackend(null)
            pauseStorage(false)
            gate.open()
            if (previous.data === undefined) delete process.env.CUTTLELY_DATA_DIR
            else process.env.CUTTLELY_DATA_DIR = previous.data
            if (previous.etl === undefined) delete process.env.CUTTLELY_ETL_DIR
            else process.env.CUTTLELY_ETL_DIR = previous.etl
            fs.rmSync(root, { recursive: true, force: true })
        }
    }
)

test('storage inventory preserves compiler-managed playbook bodies and requires declarations for their local companions', async (t) => {
    const { runtimeDependencies } = await import('../host-files.mjs')
    const { recoverableRuntimePath } = await import('../migrate-runtime-files.mjs')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-inventory-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const prefix = 'profiles/team--reader/'
    const book = 'skills/harness-playbooks/handbook'
    fs.mkdirSync(path.join(dir, book, 'references'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'harness-compiler'), '1')
    fs.writeFileSync(path.join(dir, book, 'SKILL.md'), 'Read references/rules.md.')
    fs.writeFileSync(path.join(dir, book, 'references/rules.md'), 'Handbook rule.')
    const entries = runtimeDependencies(dir, prefix)
    assert.deepEqual(
        entries.map(({ label, regular }) => [label, regular, recoverableRuntimePath(label)]),
        [
            [prefix + book + '/SKILL.md', true, true],
            [prefix + book + '/references/rules.md', true, false]
        ]
    )
})

test('coordinator loss closes storage access without marking idle phases as upgrades', { skip: skipReason }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-loss-'))
    const priorData = process.env.CUTTLELY_DATA_DIR
    const priorEtl = process.env.CUTTLELY_ETL_DIR
    const source = await createTestSource()
    const openSession = source.session
    const errors = []
    const log = { info() {}, warn() {}, error: (message) => errors.push(message) }
    const code = 'coordinator_connection_lost'
    let disconnect
    source.session = async () => {
        const session = await openSession()
        let lost = false
        return {
            onLost(listener) {
                disconnect = () => {
                    lost = true
                    listener()
                }
            },
            execute(sql, params) {
                assert.equal(lost, false, 'a lost session must not be reused')
                return session.execute(sql, params)
            },
            release: (error) => session.release(error || lost)
        }
    }
    async function checkPhase({ enabled, phase, newPostgresApplication = false, stopJobsBeforeLoss = false }) {
        const controller = await startStorageUpgrade({ source, config: source.connection, enabled, log, newPostgresApplication })
        try {
            if (stopJobsBeforeLoss) {
                await controller.transition('stop-jobs', { confirm: 'STOP' })
                assert.equal(controller.jobsPaused(), true)
            }
            const active = ['copying', 'retiring', 'restoring'].includes(phase)
            assert.equal((await controller.status()).phase, phase)
            assert.equal(controller.paused(), active)
            assert.equal(controller.failure(), null)
            if (active) assert.throws(assertStorageReady, { code: 'store_moving' })
            else assert.doesNotThrow(assertStorageReady)

            const previousErrors = errors.length
            disconnect()
            disconnect()
            assert.equal(errors.length, previousErrors + 1)
            assert.match(errors.at(-1), /coordinator_connection_lost/)
            assert.equal(controller.paused(), active)
            assert.equal(controller.failure().code, code)
            assert.deepEqual((await controller.status()).failure, controller.failure())
            assert.throws(assertStorageReady, { code, status: 503 })
            assert.throws(gate.assertOpen, { code, status: 503 })
            await assert.rejects(controller.transition('upgrade'), /lost its PostgreSQL connection/)
        } finally {
            await controller.close()
        }
        assert.equal(jobsStopped(), true)
    }
    try {
        process.env.CUTTLELY_DATA_DIR = root
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
        await checkPhase({ enabled: false, phase: 'sqlite' })
        await checkPhase({ enabled: true, phase: 'sqlite', stopJobsBeforeLoss: true })
        assert.equal((await source.query("SELECT to_regclass('cuttlely_storage.upgrade') AS control"))[0].control, null)
        await checkPhase({ enabled: true, phase: 'postgres', newPostgresApplication: true })
        for (const phase of ['copying', 'retiring', 'restoring']) {
            await source.query("UPDATE cuttlely_storage.upgrade SET state=jsonb_set(state,'{phase}',to_jsonb($1::text)) WHERE id=1", [
                phase
            ])
            await checkPhase({ enabled: true, phase })
        }
    } finally {
        closeDb()
        closeQueueDb()
        closeSessions()
        configureHarnessPostgres(null)
        useBackend(null)
        selectEtlUploads(null)
        selectPredictionFiles(null)
        pauseStorage(false)
        gate.open()
        await source.cleanup()
        if (priorData === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = priorData
        if (priorEtl === undefined) delete process.env.CUTTLELY_ETL_DIR
        else process.env.CUTTLELY_ETL_DIR = priorEtl
        fs.rmSync(root, { recursive: true, force: true })
    }
})

test(
    'operator upgrade resumes a failed store, blocks concurrent instances and restores the exact SQLite snapshot',
    { skip: skipReason },
    async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'side-upgrade-'))
        process.env.CUTTLELY_DATA_DIR = root
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
        const source = await createTestSource()
        const session = source.session
        let interrupt = true
        source.session = async () => {
            const client = await session()
            return {
                ...client,
                execute: async (sql, params) => {
                    if (interrupt && sql.startsWith('INSERT INTO cuttlely_session_')) {
                        const activity = controller.progress().activity
                        assert.equal(activity.action, 'upgrade')
                        assert.match(activity.message, /Copying SQLite store [12] of 2/)
                        throw new Error('synthetic interruption')
                    }
                    return client.execute(sql, params)
                }
            }
        }
        const blobs = path.join(root, 'blobs'),
            uploads = path.join(root, 'incoming')
        const options = {
            source,
            config: source.connection,
            enabled: true,
            log: { info() {}, warn() {}, error() {} },
            fileRoots: { blobs, uploads },
            selectFiles: (backend) => (files = backend)
        }
        let files

        let controller
        try {
            db()
                .prepare("INSERT INTO pipelines(id,name,name_key,workspace_id,created_at,updated_at) VALUES('01','n','n','w','0','0')")
                .run()
            const scope = { pipelineId: '01', workspaceId: 'w' }
            const upload = await saveUpload(Readable.from(['source document']), 'fixture.txt', scope)
            const readSource = async (reference, context = scope) => {
                const docs = []
                for await (const unit of sourceUnits({ nodeName: 'etlFileSource', inputs: { paths: reference } }, context)) {
                    for await (const doc of unit.docs({})) docs.push([unit.key, unit.fingerprint, doc.docKey, doc.pageContent])
                }
                return docs
            }
            const lostUpload = await saveUpload(Readable.from(['temporary']), 're-upload.txt', scope)
            const expectedDocs = await readSource(upload.path)
            assert.equal(expectedDocs[0][3], 'source document')
            await source.query('CREATE TABLE public.organization(id text PRIMARY KEY)')
            await source.query("INSERT INTO public.organization VALUES ('org-one')")
            fs.mkdirSync(path.join(blobs, 'org-one', 'flow'), { recursive: true })
            const payload = Buffer.alloc(1024 * 1024 + 31, 0x8f)
            fs.writeFileSync(path.join(blobs, 'org-one', 'flow', 'asset.bin'), payload)
            const record = saveHarness({
                name: 'team',
                workspaceId: 'workspace-a',
                chatflowId: 'canvas-a',
                chief: { model: { nodeName: 'fixture' } },
                specialists: [{ name: 'writer' }]
            })
            appendTurn('team', 'test', 'first', 'reply')
            const cacheDir = path.join(hermesHome(), 'profiles', 'team', 'cache')
            fs.mkdirSync(cacheDir, { recursive: true })
            for (const name of ['schema_columns.json', 'memory-cache.sqlite']) fs.writeFileSync(path.join(cacheDir, name), 'fixture')
            const homeDir = hermesHome()
            const customSkill = path.join(homeDir, 'skills', 'my-skill', 'SKILL.md')
            fs.mkdirSync(path.dirname(customSkill), { recursive: true })
            fs.writeFileSync(customSkill, 'fixture skill')
            const { verifiedHostFiles } = await import('../host-files.mjs')
            const { discover } = await import('../upgrade-inventory.mjs')
            assert.ok(discover({ inspectCaches: true }).unresolved.includes('skills/my-skill/SKILL.md'))
            const manifest = path.join(root, 'manifest.json')
            fs.writeFileSync(
                manifest,
                JSON.stringify([
                    { path: 'runtime/skills/my-skill/SKILL.md', sha256: createHash('sha256').update('fixture skill').digest('hex') }
                ])
            )
            const priorManifest = process.env.CUTTLELY_HOST_FILE_MANIFEST
            process.env.CUTTLELY_HOST_FILE_MANIFEST = manifest
            try {
                assert.ok(
                    !discover({ inspectCaches: true, hostFiles: verifiedHostFiles() }).unresolved.includes('skills/my-skill/SKILL.md')
                )
                fs.writeFileSync(customSkill, 'changed')
                assert.throws(() => verifiedHostFiles(), /Restore the deployment-supplied file/)
            } finally {
                if (priorManifest === undefined) delete process.env.CUTTLELY_HOST_FILE_MANIFEST
                else process.env.CUTTLELY_HOST_FILE_MANIFEST = priorManifest
                fs.unlinkSync(customSkill)
            }
            const profile = 'zz-test-a--research'
            const promptPath = () => path.join(hermesHome(), 'profiles', profile, 'SOUL.md')
            fs.mkdirSync(path.dirname(promptPath()), { recursive: true })
            const prompt = 'Custom instructions for this profile.\n'
            fs.writeFileSync(promptPath(), prompt)
            fs.renameSync(promptPath(), promptPath() + '.source')
            fs.symlinkSync(promptPath() + '.source', promptPath())
            assert.ok(discover({ inspectCaches: true }).unresolved.includes('profiles/' + profile + '/SOUL.md'))
            fs.unlinkSync(promptPath())
            fs.renameSync(promptPath() + '.source', promptPath())
            controller = await startStorageUpgrade(options)
            const before = await controller.status()
            assert.ok(before.temporary.some((entry) => entry.includes('profiles/team/cache/schema_columns.json')))
            assert.ok(before.temporary.every((entry) => !entry.includes('memory-cache.sqlite')))
            assert.deepEqual(before.prompts, [{ name: 'profiles/' + profile + '/SOUL.md', bytes: Buffer.byteLength(prompt) }])
            assert.deepEqual(before.unresolved, ['profiles/team/cache/memory-cache.sqlite'])
            await assert.rejects(controller.transition('upgrade', { availableBytes: before.requiredBytes }), /local storage dependencies/)
            fs.renameSync(path.join(cacheDir, 'memory-cache.sqlite'), path.join(root, 'retained-fixture.sqlite'))
            assert.equal(before.phase, 'sqlite')
            assert.equal(before.stores.length, 2)
            await assert.rejects(controller.transition('upgrade', { availableBytes: 0 }), /disk space/)
            const other = await session()
            const lock = "hashtextextended('cuttlely-side-store-instances',516)"
            await other.execute('SELECT pg_advisory_lock_shared(' + lock + ')', [])
            try {
                await assert.rejects(
                    controller.transition('upgrade', { availableBytes: before.requiredBytes }),
                    /other application instances/
                )
            } finally {
                await other.execute('SELECT pg_advisory_unlock_shared(' + lock + ')', [])
                await other.release()
            }
            await assert.rejects(controller.transition('upgrade', { availableBytes: before.requiredBytes }), /synthetic interruption/)
            assert.equal(controller.paused(), true)
            assert.equal(controller.progress().activity, null)
            assert.equal((await controller.status()).phase, 'copying')
            assert.throws(() => readMessages('team', 'test'), { code: 'store_moving' })
            await controller.close()
            interrupt = false
            controller = await startStorageUpgrade(options)
            fs.writeFileSync(promptPath(), 'edited during the interruption')
            await assert.rejects(controller.transition('upgrade'), /original profile prompts/)
            fs.writeFileSync(promptPath(), prompt)
            fs.unlinkSync(lostUpload.path)
            const migrated = await controller.transition('upgrade')
            assert.equal(migrated.phase, 'postgres')
            assert.deepEqual(migrated.report.profilePrompts, { count: 1 })
            assert.equal(fs.readFileSync(promptPath(), 'utf8'), prompt)
            assert.ok(migrated.stores.every((s) => s.retired))
            const file = path.join(hermesHome(), 'profiles', 'team', 'sessions.sqlite')
            assert.equal(fs.statSync(file + '.migrated').mode & 0o222, 0)
            const kept = fs
                .readdirSync(path.join(root, 'side-store-backups'), { recursive: true })
                .find((name) => name.endsWith('store.sqlite.migrated'))
            assert.ok(kept)
            assert.deepEqual(fs.readFileSync(path.join(root, 'side-store-backups', kept)), fs.readFileSync(file + '.migrated'))
            appendTurn('team', 'test', 'later', 'after cutover')
            await controller.close()
            controller = await startStorageUpgrade(options)
            assert.equal(readMessages('team', 'test').length, 4)
            const replacement = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-data-'))
            try {
                await controller.close()
                process.env.CUTTLELY_DATA_DIR = replacement
                process.env.CUTTLELY_ETL_DIR = path.join(replacement, 'etl')
                fs.mkdirSync(path.dirname(promptPath()), { recursive: true })
                fs.writeFileSync(promptPath(), 'local customization')
                await assert.rejects(startStorageUpgrade(options), /differs from the upgrade backup/)
                assert.equal(fs.readFileSync(promptPath(), 'utf8'), 'local customization')
                fs.unlinkSync(promptPath())
                controller = await startStorageUpgrade({
                    ...options,
                    fileRoots: { blobs: path.join(replacement, 'blobs'), uploads: path.join(replacement, 'incoming') }
                })
                assert.equal(fs.readFileSync(promptPath(), 'utf8'), prompt)
                fs.unlinkSync(promptPath())
                await controller.close()
                controller = await startStorageUpgrade(options)
                assert.equal(fs.existsSync(promptPath()), false)
                await assert.rejects(readSource(lostUpload.path), /Upload "re-upload.txt" again in this pipeline/)
                const attachmentScope = { workspace: 'workspace-a', flow: 'flow', chat: 'chat' }
                const priorKey = process.env.CUTTLELY_SECRETKEY_OVERWRITE
                process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
                try {
                    const handle = createPredictionAttachment(attachmentScope, ['org-one', 'flow', 'asset.bin'])
                    let scratch
                    await withPredictionAttachments(handle, [handle], attachmentScope, (file) => {
                        assert.deepEqual(fs.readFileSync(file), payload)
                        scratch = file
                    })
                    assert.equal(fs.existsSync(scratch), false)
                    await withPredictionAttachments(handle, [handle], { ...attachmentScope, chat: 'different' }, (text) => {
                        assert.equal(text, '[upload path refused]')
                    })
                } finally {
                    if (priorKey === undefined) delete process.env.CUTTLELY_SECRETKEY_OVERWRITE
                    else process.env.CUTTLELY_SECRETKEY_OVERWRITE = priorKey
                }
                assert.deepEqual(await readSource(upload.path), expectedDocs)
                const nextUpload = await saveUpload(Readable.from(['on replacement']), 'next.txt', scope)
                assert.equal((await readSource(nextUpload.path))[0][3], 'on replacement')
                await assert.rejects(readSource(nextUpload.path, { ...scope, workspaceId: 'other' }), /outside this pipeline/)
                assert.deepEqual(await files.read(['blobs', 'org-one', 'flow', 'asset.bin']), payload)
                await files.put(['blobs', 'org-one', 'flow', 'after.bin'], Buffer.from('new'))
                assert.deepEqual(getHarness('team'), record)
                assert.equal(readMessages('team', 'test').at(-1).content, 'after cutover')
                setHarnessCategory('team', 'published from replacement')
                await controller.close()
            } finally {
                process.env.CUTTLELY_DATA_DIR = root
                process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
                fs.rmSync(replacement, { recursive: true, force: true })
            }
            controller = await startStorageUpgrade(options)
            assert.equal((await files.read(['blobs', 'org-one', 'flow', 'after.bin'])).toString(), 'new')
            assert.equal(getHarness('team').category, 'published from replacement')
            await assert.rejects(controller.transition('rollback', {}), /Confirm/)
            assert.equal((await controller.transition('rollback', { confirm: 'ROLLBACK' })).phase, 'sqlite')
            assert.equal(readMessages('team', 'test').length, 2)
            assert.ok(fs.existsSync(file))
            assert.equal(db().prepare('SELECT id FROM pipelines').get().id, '01')
            appendTurn('team', 'test', 'another', 'SQLite edit')
            const again = await controller.transition('upgrade', { availableBytes: 1e9 })
            assert.equal(again.phase, 'postgres')
            assert.equal(readMessages('team', 'test').at(-1).content, 'SQLite edit')
            const archives = await source.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'cuttlely_retired_%'")
            assert.ok(archives.length >= 2)
        } finally {
            await controller?.close()
            closeDb()
            closeQueueDb()
            closeSessions()
            configureHarnessPostgres(null)
            useBackend(null)
            pauseStorage(false)
            gate.open()
            await source.cleanup()
            fs.rmSync(root, { recursive: true, force: true })
        }
    }
)

test(
    'a new PostgreSQL application stores its first team and conversation before the original data directory disappears',
    { skip: skipReason },
    async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unmounted-application-'))
        const source = await createTestSource()
        const priorData = process.env.CUTTLELY_DATA_DIR,
            priorEtl = process.env.CUTTLELY_ETL_DIR
        const options = { source, config: source.connection, enabled: true, log: { info() {}, warn() {} } }
        const priorKey = process.env.CUTTLELY_SECRETKEY_OVERWRITE
        process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
        let controller
        try {
            process.env.CUTTLELY_DATA_DIR = path.join(root, 'original')
            process.env.CUTTLELY_ETL_DIR = path.join(root, 'original', 'etl')
            const home = hermesHome()
            fs.mkdirSync(home, { recursive: true })
            const runtime = new DatabaseSync(path.join(home, 'state.db'))
            try {
                runtime.exec("CREATE TABLE sessions(id TEXT); INSERT INTO sessions VALUES ('runtime-only')")
            } finally {
                runtime.close()
            }
            controller = await startStorageUpgrade({ ...options, newPostgresApplication: true })
            assert.deepEqual((await controller.status()).local, [{ name: 'state.db', counts: { sessions: 1 } }])
            assert.equal((await controller.status()).phase, 'postgres')
            const saved = saveHarness({
                name: 'brandNew',
                workspaceId: 'w',
                chatflowId: 'canvas',
                chief: { model: { nodeName: 'fixture' } },
                specialists: [{ name: 'writer' }]
            })
            appendTurn(saved.name, 'chat', 'first question', 'first answer')
            await controller.close()
            controller = undefined
            fs.rmSync(process.env.CUTTLELY_DATA_DIR, { recursive: true, force: true })
            process.env.CUTTLELY_DATA_DIR = path.join(root, 'replacement')
            process.env.CUTTLELY_ETL_DIR = path.join(root, 'replacement', 'etl')
            controller = await startStorageUpgrade(options)
            const restored = new DatabaseSync(path.join(hermesHome(), 'state.db'), { readOnly: true })
            try {
                assert.equal(restored.prepare('SELECT id FROM sessions').get().id, 'runtime-only')
            } finally {
                restored.close()
            }
            assert.deepEqual(getHarness(saved.name), saved)
            assert.equal(readMessages(saved.name, 'chat').at(-1).content, 'first answer')
        } finally {
            if (priorKey === undefined) delete process.env.CUTTLELY_SECRETKEY_OVERWRITE
            else process.env.CUTTLELY_SECRETKEY_OVERWRITE = priorKey
            await controller?.close()
            closeDb()
            closeQueueDb()
            closeSessions()
            configureHarnessPostgres(null)
            useBackend(null)
            pauseStorage(false)
            gate.open()
            await source.cleanup()
            if (priorData === undefined) delete process.env.CUTTLELY_DATA_DIR
            else process.env.CUTTLELY_DATA_DIR = priorData
            if (priorEtl === undefined) delete process.env.CUTTLELY_ETL_DIR
            else process.env.CUTTLELY_ETL_DIR = priorEtl
            fs.rmSync(root, { recursive: true, force: true })
        }
    }
)

test('hybrid cutover checks every legacy object and requires the same bucket on replacement', { skip: skipReason }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hybrid-cutover-'))
    const originalEnv = { ...process.env }
    const source = await createTestSource()
    const blobs = path.join(root, 'blobs')
    const key = 'fixture-org/flow/fixture.txt'
    const bucket = new Map()
    const options = {
        source,
        config: source.connection,
        enabled: true,
        blobTarget: 's3/fixture-bucket',
        log: { info() {}, warn() {}, error() {} },
        fileRoots: { blobs, uploads: path.join(root, 'incoming') },
        predictionFiles: {
            async *stream(segments) {
                const object = segments.slice(1).join('/')
                if (!bucket.has(object)) throw new Error('missing')
                yield Buffer.from(bucket.get(object))
            }
        }
    }
    let controller
    try {
        process.env.CUTTLELY_DATA_DIR = path.join(root, 'app')
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
        await source.query('CREATE TABLE public.organization (id text PRIMARY KEY)')
        await source.query("INSERT INTO public.organization VALUES ('fixture-org')")
        fs.mkdirSync(path.dirname(path.join(blobs, key)), { recursive: true })
        fs.writeFileSync(path.join(blobs, key), 'original')
        controller = await startStorageUpgrade(options)
        await assert.rejects(
            controller.transition('upgrade', { availableBytes: 1e9 }),
            /selected bucket at key fixture-org\/flow\/fixture.txt/
        )
        bucket.set(key, 'wrong')
        await assert.rejects(controller.transition('upgrade'), /bucket object differs/)
        bucket.set(key, 'original')
        assert.equal((await controller.transition('upgrade')).phase, 'postgres')
        await controller.close()
        controller = null
        process.env.CUTTLELY_DATA_DIR = path.join(root, 'replacement')
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'replacement-etl')
        const replacement = { ...options, fileRoots: { blobs: path.join(root, 'empty'), uploads: path.join(root, 'empty-uploads') } }
        await assert.rejects(
            startStorageUpgrade({ ...replacement, blobTarget: 's3/other-bucket' }),
            /Restore the verified file storage provider/
        )
        controller = await startStorageUpgrade(replacement)
        assert.equal((await controller.status()).phase, 'postgres')
    } finally {
        await controller?.close()
        process.env = originalEnv
        await source.cleanup()
        fs.rmSync(root, { recursive: true, force: true })
    }
})

test('storage inventory distinguishes shipped skills from local dependencies', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-inventory-'))
    const previous = process.env.CUTTLELY_DATA_DIR
    const previousHome = process.env.CUTTLELY_HERMES_HOME
    process.env.CUTTLELY_DATA_DIR = root
    process.env.CUTTLELY_HERMES_HOME = path.join(root, 'runtime')
    try {
        const { discover } = await import('../upgrade-inventory.mjs')
        const home = hermesHome()
        const write = (name, value) => {
            const target = path.join(home, name)
            fs.mkdirSync(path.dirname(target), { recursive: true })
            fs.writeFileSync(target, value)
        }
        const stock = 'skills/example/SKILL.md'
        const copy = 'profiles/team/' + stock
        const body = 'bundled content'
        const skillCatalog = { [stock]: [body.length, createHash('sha256').update(body).digest('hex')] }
        const inspect = () => discover({ inspectCaches: true, skillCatalog })
        for (const name of [stock, copy, 'skills/.bundled_manifest', 'skills/.curator_state']) write(name, body)
        let report = inspect()
        assert.deepEqual(report.unresolved, [])
        assert.equal(report.temporary.length, 4)
        write(stock, 'edited content!')
        write('skills/example/local.md', body)
        assert.deepEqual(inspect().unresolved, [stock, 'skills/example/local.md'])
        fs.unlinkSync(path.join(home, stock))
        fs.symlinkSync(path.join(home, copy), path.join(home, stock))
        assert.ok(inspect().unresolved.includes(stock))
        write('profiles/team/.no-bundled-skills', '')
        assert.ok(inspect().unresolved.includes(copy))
        fs.unlinkSync(path.join(home, 'profiles/team/.no-bundled-skills'))
        assert.ok(discover({ inspectCaches: true, skillCatalog: {} }).unresolved.includes(copy))
    } finally {
        if (previous === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = previous
        if (previousHome === undefined) delete process.env.CUTTLELY_HERMES_HOME
        else process.env.CUTTLELY_HERMES_HOME = previousHome
        fs.rmSync(root, { recursive: true, force: true })
    }
})

test('operator stops live work before retiring orphaned jobs and locks, and can resume or migrate', { skip: skipReason }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-for-upgrade-'))
    process.env.CUTTLELY_DATA_DIR = root
    process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
    const source = await createTestSource()
    const options = { source, config: source.connection, enabled: true, log: { info() {}, warn() {} } }
    const controller = await startStorageUpgrade(options)
    const { database } = await import('../../harness/lock.mjs')
    const { AGENT_SCHEMA } = await import('../../harness/side-store-schema.mjs')
    const { trackStorageJob } = await import('../../harness/side-store-maintenance.mjs')
    const { claimJob } = await import('../../harness/queue.mjs')
    let finish
    let cancelled = false
    const live = trackStorageJob(
        (signal) =>
            new Promise((resolve) => {
                finish = resolve
                signal.addEventListener('abort', () => {
                    cancelled = true
                })
            })
    )
    const stop = () => controller.transition('stop-jobs', { confirm: 'STOP' })
    try {
        const queue = database()
        const payload = JSON.stringify({ chatId: 'chat', images: ['test image'], managedUploadReceipts: ['test upload'] })
        for (const status of ['queued', 'running', 'succeeded']) {
            queue
                .prepare('INSERT INTO jobs (id,session_key,status,payload,created_at,updated_at) VALUES (?,?,?, ?,1,1)')
                .run(status, status, status, payload)
        }
        const phases = ['queued', 'dispatched', 'dispatched', 'confirmed']
        phases.forEach((phase, index) => {
            const callId = ['waiting', 'unconfirmed', 'done', 'done'][index]
            const event = { type: 'nativeToolReceipt', callId, specialist: 'worker', name: 'ops_status', phase }
            queue.prepare('INSERT INTO job_events (job_id, seq, event) VALUES (?, ?, ?)').run('running', index + 1, JSON.stringify(event))
        })
        queue.exec(AGENT_SCHEMA)
        queue.exec(
            "INSERT INTO turns VALUES ('chat','orphan',0); INSERT INTO try_profile_turns VALUES ('draft','orphan',99999999,''); INSERT INTO agent_turns VALUES ('session','profile','chat','turn','[]')"
        )
        db().exec(
            "INSERT INTO runs(id,pipeline_id,version,mode,status,created_at,updated_at) VALUES ('orphan','pipeline',1,'full','running','0','0')"
        )
        const { SQLITE_DASH_SCHEMA, defaultDashFile } = await import('../../harness/dashflows.mjs')
        const dash = new DatabaseSync(defaultDashFile())
        try {
            dash.exec(SQLITE_DASH_SCHEMA)
            dash.prepare(
                'INSERT INTO dash_flow(id,workspace,owner,revision,definition,snapshot,lease,lease_until) VALUES(?,?,?,1,?,?,?,?)'
            ).run('d', 'team', 'owner', '{}', '{"verified":true}', 'old-lease', Date.now() + 60000)
        } finally {
            dash.close()
        }
        await assert.rejects(controller.transition('stop-jobs'), /Confirm/)
        const other = await source.session()
        try {
            await other.execute("SELECT pg_advisory_lock_shared(hashtextextended('cuttlely-side-store-instances',516))")
            await assert.rejects(stop(), /other application instances/)
            assert.equal(cancelled, false)
        } finally {
            await other.execute("SELECT pg_advisory_unlock_shared(hashtextextended('cuttlely-side-store-instances',516))")
            await other.release()
        }
        const stopping = stop()
        assert.equal(controller.progress().activity.action, 'stop-jobs')
        const waiting = await stopping
        assert.deepEqual(waiting.waitingFor, ['agent runs'])
        assert.equal(controller.progress().activity, null)
        assert.equal(waiting.stopComplete, false)
        assert.equal(cancelled, true)
        assert.equal(claimJob(), null)
        assert.equal(queue.prepare("SELECT cancel_requested FROM jobs WHERE id='running'").get().cancel_requested, 1)
        assert.equal(queue.prepare("SELECT payload FROM jobs WHERE id='running'").get().payload, payload)
        assert.deepEqual(JSON.parse(queue.prepare("SELECT payload FROM jobs WHERE id='queued'").get().payload), { chatId: 'chat' })
        assert.equal(queue.prepare('SELECT count(*) AS n FROM turns').get().n, 1)
        assert.equal(db().prepare("SELECT status FROM runs WHERE id='orphan'").get().status, 'cancelled')
        const [peer] = await source.query(
            "SELECT pg_try_advisory_lock_shared(hashtextextended('cuttlely-side-store-instances',516)) AS joined"
        )
        assert.equal(peer.joined, false)
        await assert.rejects(controller.transition('upgrade'), /Finish stopping/)
        finish()
        await live
        const ready = await controller.transition('check-stop')
        assert.equal(ready.stopComplete, true)
        assert.deepEqual(ready.waitingFor, [])
        assert.ok(ready.stores.every((store) => !store.busy))
        const stopped = queue.prepare("SELECT payload,error_message FROM jobs WHERE id='running'").get()
        assert.deepEqual(JSON.parse(stopped.payload), { chatId: 'chat' })
        assert.match(stopped.error_message, /outcome of 1 dispatched tool call could not be confirmed/)
        const receipts = queue.prepare("SELECT event FROM job_events WHERE job_id='running' ORDER BY seq").all()
        assert.deepEqual(
            receipts.map((row) => JSON.parse(row.event).phase),
            [...phases, 'uncertain']
        )
        assert.equal(JSON.parse(receipts.at(-1).event).callId, 'unconfirmed')
        assert.deepEqual(
            queue
                .prepare('SELECT status FROM jobs ORDER BY id')
                .all()
                .map((row) => row.status),
            ['cancelled', 'cancelled', 'succeeded']
        )
        assert.equal((await controller.transition('resume-jobs')).jobsPaused, false)
        assert.equal((await controller.transition('check-stop')).jobsPaused, false)
        const next = await stop()
        const upgraded = await controller.transition('upgrade', { availableBytes: next.requiredBytes + 10485760 })
        assert.equal(upgraded.phase, 'postgres')
        assert.equal(upgraded.jobsPaused, false)
    } finally {
        finish()
        await live
        await controller.close()
        closeDb()
        closeQueueDb()
        closeSessions()
        configureHarnessPostgres(null)
        useBackend(null)
        pauseStorage(false)
        gate.open()
        await source.cleanup()
        fs.rmSync(root, { recursive: true, force: true })
    }
})

test('a replacement with local side stores fails only abandoned inline requests', { skip: skipReason }, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'local-queue-'))
    const prior = {
        CUTTLELY_DATA_DIR: process.env.CUTTLELY_DATA_DIR,
        CUTTLELY_HARNESS_QUEUE: process.env.CUTTLELY_HARNESS_QUEUE,
        CUTTLELY_HARNESS_LOCK_MS: process.env.CUTTLELY_HARNESS_LOCK_MS
    }
    process.env.CUTTLELY_HARNESS_LOCK_MS = '0'
    const source = await createTestSource()
    let owner, replacement
    t.after(async () => {
        await replacement?.close()
        await owner?.close()
        closeQueueDb()
        configureHarnessPostgres(null)
        pauseStorage(false)
        gate.open()
        await source.cleanup()
        for (const [key, value] of Object.entries(prior)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
        fs.rmSync(root, { recursive: true, force: true })
    })
    process.env.CUTTLELY_DATA_DIR = root
    const { enqueueHarnessJob, claimJob, runQueuedHarness, queueHooks, finishJob, readJob } = await import('../../harness/queue.mjs')
    const { beginHarnessRun, getRun } = await import('../../harness/history.mjs')
    const options = { source, config: source.connection, enabled: true }
    owner = await startStorageUpgrade(options)
    const args = { name: 'fixture', chatId: 'waiting', mode: 'router', input: 'test' }
    process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
    const runId = 'run_' + randomUUID()
    beginHarnessRun({ ...args, id: runId })
    const waiting = enqueueHarnessJob({ ...args, runId })
    const retry = { ...args, chatId: 'delayed', flowOptions: { harnessCaller: { via: 'session' } } }
    const delayed = enqueueHarnessJob(retry)
    acquireTurn(args.name, args.chatId)
    acquireTurn(retry.name, retry.chatId)
    const standalone = { ...retry, chatId: 'standalone' }
    acquireTurn(standalone.name, standalone.chatId)
    acquireTurn(args.name, 'direct')
    process.env.CUTTLELY_HARNESS_QUEUE = 'external'
    const external = enqueueHarnessJob({ ...args, chatId: 'external' })
    process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
    replacement = await startStorageUpgrade(options)
    const status = () => database().prepare('SELECT status FROM jobs WHERE id=?').get(waiting.id).status
    assert.equal(status(), 'queued')
    assert.equal(claimJob().id, external.id)
    assert.equal(claimJob(), null)
    await assert.rejects(runQueuedHarness(retry), { code: 'busy' })
    await assert.rejects(runQueuedHarness(standalone), { code: 'busy' })
    await assert.rejects(admitTurn(args.name, 'direct'), { code: 'busy' })
    await owner.close()
    owner = undefined
    releaseTurn(await admitTurn(args.name, 'direct'))
    // A late disconnect must also be handled on the next request, without another restart.
    queueHooks.afterEnqueue = ({ id }) => finishJob(id, { status: 'succeeded', result: { fresh: true } })
    try {
        assert.deepEqual(await runQueuedHarness(retry), { fresh: true })
        assert.deepEqual(await runQueuedHarness(standalone), { fresh: true })
    } finally {
        queueHooks.afterEnqueue = null
    }
    assert.equal(readJob(delayed.id).errorCode, 'worker_lost')
    assert.equal(status(), 'queued')
    await replacement.close()
    replacement = await startStorageUpgrade(options)
    assert.equal(status(), 'failed')
    assert.equal(getRun(args.name, runId).error.code, 'worker_lost')
    const fresh = enqueueHarnessJob(args)
    assert.equal(claimJob().id, fresh.id)
})

test('loss during upgrade and rollback leaves only a fresh member able to resume the durable phase', { skip: skipReason }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'transition-loss-'))
    const prior = { CUTTLELY_DATA_DIR: process.env.CUTTLELY_DATA_DIR, CUTTLELY_ETL_DIR: process.env.CUTTLELY_ETL_DIR }
    prior.CUTTLELY_SECRETKEY_OVERWRITE = process.env.CUTTLELY_SECRETKEY_OVERWRITE
    prior.CUTTLELY_HARNESS_QUEUE = process.env.CUTTLELY_HARNESS_QUEUE
    const source = await createTestSource()
    const failures = []
    let controller, interrupt, files
    const options = {
        source,
        config: source.connection,
        enabled: true,
        log: { info() {}, error() {}, warn() {} },
        selectFiles: (store) => (files = store),
        onFailure: ({ code }) => failures.push(code)
    }
    const session = source.session
    let afterQuery
    const transaction = source.transaction
    source.transaction = (work) =>
        transaction((tx) =>
            work({
                async query(sql, params) {
                    const result = await tx.query(sql, params)
                    await afterQuery(sql)
                    return result
                }
            })
        )
    const uploads = path.join(root, 'uploads')
    options.fileRoots = { uploads, blobs: path.join(root, 'blobs') }
    fs.mkdirSync(uploads)
    for (const name of ['a', 'b']) fs.writeFileSync(path.join(uploads, name.repeat(32)), name)
    async function start(delayNotice = false) {
        controller = undefined
        source.session = async () => {
            source.session = session
            const member = await source.client.connect()
            let observed
            const lost = new Promise((resolve) => {
                observed = resolve
            })
            // Observe actual statements on every client so a separate writer cannot escape the test.
            afterQuery = async (sql) => {
                if (!interrupt || !sql.startsWith(interrupt)) return
                interrupt = null
                if (sql !== 'stream') assert.ok(controller.progress().activity)
                const [{ killed }] = await source.query('SELECT pg_terminate_backend($1) AS killed', [member.processID])
                assert.equal(killed, true)
                await lost
            }
            return {
                onLost(callback) {
                    member.on('error', () => {
                        if (!delayNotice) callback()
                        observed()
                    })
                },
                async execute(sql, params) {
                    const result = await member.query(sql, params)
                    await afterQuery(sql)
                    return result
                },
                release: () => member.release(true)
            }
        }
        controller = await startStorageUpgrade(options)
    }
    try {
        process.env.CUTTLELY_DATA_DIR = root
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
        process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
        fs.mkdirSync(hermesHome(), { recursive: true })
        const runtime = new DatabaseSync(path.join(hermesHome(), 'state.db'))
        runtime.exec("CREATE TABLE sessions(id TEXT); INSERT INTO sessions VALUES ('fixture')")
        runtime.close()
        db().prepare("INSERT INTO pipelines(id,name,name_key,workspace_id,created_at,updated_at) VALUES('01','n','n','w','0','0')").run()
        await start()
        for (const [action, phase, statement] of [
            ['upgrade', 'sqlite', 'CREATE TABLE IF NOT EXISTS cuttlely_storage.upgrade'],
            ['upgrade', 'copying', 'CREATE SCHEMA IF NOT EXISTS cuttlely_runtime'],
            ['upgrade', 'copying', 'runtime helper'],
            ['upgrade', 'copying', 'INSERT INTO cuttlely_files.chunks'],
            ['rollback', 'restoring', 'ALTER SCHEMA ']
        ]) {
            const args = action === 'rollback' ? { confirm: 'ROLLBACK' } : { availableBytes: 1e9 }
            interrupt = statement
            if (statement === 'runtime helper') {
                // Hold the helper inside its own transaction until the coordinator is gone.
                const blocker = await session()
                try {
                    await blocker.execute("SELECT pg_advisory_lock(hashtextextended('state.db',519))")
                    const interrupted = assert.rejects(controller.transition(action, args), /lost its PostgreSQL connection/)
                    const deadline = Date.now() + 10000
                    while (
                        !(
                            await source.query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
                        AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)
                        ).length
                    ) {
                        assert.ok(Date.now() < deadline, 'runtime helper did not request the scope lock')
                        await new Promise((resolve) => setTimeout(resolve, 25))
                    }
                    await afterQuery(statement)
                    await interrupted
                } finally {
                    await blocker.release(true)
                }
            } else await assert.rejects(controller.transition(action, args), /lost its PostgreSQL connection/)
            assert.deepEqual(failures.splice(0), ['coordinator_connection_lost'])
            assert.equal(controller.progress().activity, null)
            assert.throws(gate.assertOpen, { code: 'coordinator_connection_lost' })
            assert.throws(assertStorageReady, { code: 'coordinator_connection_lost' })
            await assert.rejects(controller.transition(action, args), /lost its PostgreSQL connection/)
            await controller.close()
            await start()
            assert.equal(controller.paused(), phase !== 'sqlite')
            assert.equal((await controller.status()).phase, phase)
            if (phase === 'sqlite') {
                assert.equal((await source.query("SELECT to_regclass('public.cuttlely_storage_installation') AS marker"))[0].marker, null)
                continue
            }
            if (statement.startsWith('CREATE')) {
                assert.equal((await source.query("SELECT to_regnamespace('cuttlely_runtime') AS schema"))[0].schema, null)
                continue
            }
            if (statement === 'runtime helper') {
                assert.deepEqual(await source.query('SELECT * FROM cuttlely_runtime.session_heads'), [])
                continue
            }
            if (action === 'upgrade') assert.deepEqual(await source.query('SELECT * FROM cuttlely_files.files'), [])
            else assert.ok((await source.query("SELECT to_regnamespace('cuttlely_runtime') AS schema"))[0].schema)
            assert.equal((await controller.transition(action, args)).phase, action === 'upgrade' ? 'postgres' : 'sqlite')
            if (action === 'upgrade') {
                const retained = files
                interrupt = 'stream'
                async function* upload() {
                    yield Buffer.from('first')
                    await afterQuery('stream')
                    yield Buffer.from('late')
                }
                await assert.rejects(retained.put(['interrupted'], upload()), { code: 'coordinator_connection_lost' })
                await assert.rejects(retained.remove(['interrupted']), { code: 'coordinator_connection_lost' })
                assert.deepEqual(failures.splice(0), ['coordinator_connection_lost'])
                await controller.close()
                await start(true)
                await assert.rejects(retained.put(['stale'], Buffer.from('late')), { code: 'coordinator_connection_lost' })
                // The membership query must catch the missing backend even without a socket notification.
                interrupt = 'stream'
                await assert.rejects(files.put(['unobserved'], upload()), { code: 'coordinator_connection_lost' })
                assert.deepEqual(failures.splice(0), ['coordinator_connection_lost'])
                await controller.close()
                await start()
                assert.equal((await source.query('SELECT * FROM cuttlely_files.files')).length, 2)
                // Keep the ordinary queue connection open and delay the disconnect notification.
                await controller.close()
                await start(true)
                const queue = database()
                const { enqueueHarnessJob, claimJob } = await import('../../harness/queue.mjs')
                const { beginHarnessRun } = await import('../../harness/history.mjs')
                const { recordToolPhase } = await import('../../harness/queue-events.mjs')
                const args = { name: 'fixture', chatId: 'interrupted', mode: 'router', input: 'test' }
                process.env.CUTTLELY_HARNESS_QUEUE = 'external'
                const admitted = enqueueHarnessJob(args)
                const job = claimJob()
                assert.equal(job.id, admitted.id)
                beginHarnessRun({ ...args, id: job.payload.syncHistoryId })
                recordToolPhase(job.id, { callId: 'check', name: 'tool', phase: 'dispatched' })
                // The second retrieval slot claims a previewed head through a separate SQL path.
                const { inspectHead, claimInspectedHead } = await import('../../harness/worker-overlap.mjs')
                const selected = { entry: 'fixture.json', content: '{}' }
                queue.prepare('INSERT INTO harness_records VALUES (?,?)').run(selected.entry, selected.content)
                const second = enqueueHarnessJob({ ...args, chatId: 'second' })
                const paired = claimInspectedHead(
                    queue,
                    inspectHead(queue, () => selected)
                ).job
                assert.equal(paired.id, second.id)
                beginHarnessRun({ ...args, chatId: 'second', id: paired.payload.syncHistoryId })
                const external = enqueueHarnessJob({ ...args, chatId: 'external' })
                process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
                const runId = 'run_' + randomUUID()
                beginHarnessRun({ ...args, chatId: 'waiting', id: runId })
                const waiting = enqueueHarnessJob({ ...args, chatId: 'waiting', runId })
                acquireTurn('fixture', 'interrupted')
                beginAgentTurn('fixture', 'old', 'interrupted', 'one')
                queue.exec('BEGIN IMMEDIATE')
                queue.prepare('UPDATE agent_turns SET turn_id = ? WHERE session_id = ?').run('late', 'old')
                interrupt = 'stream'
                await afterQuery('stream')
                assert.throws(() => queue.exec('COMMIT'), { code: 'coordinator_connection_lost' })
                assert.deepEqual(failures.splice(0), ['coordinator_connection_lost'])
                assert.deepEqual(await source.query('SELECT turn_id FROM cuttlely_harness_queue.agent_turns'), [{ turn_id: 'one' }])
                await controller.close()
                const peer = await session()
                try {
                    await peer.execute("SELECT pg_advisory_lock_shared(hashtextextended('cuttlely-side-store-instances',516))")
                    await peer.execute(`INSERT INTO cuttlely_harness_queue.agent_turns
                        VALUES ('live', 'fixture', 'active', 'two', '[]', pg_backend_pid())`)
                    await peer.execute(`INSERT INTO cuttlely_harness_queue.jobs
                        (id,session_key,status,payload,created_at,updated_at,coordinator_pid)
                        VALUES ('live','fixture:active','running','{}',1,1,pg_backend_pid()),
                               ('waiting','fixture:peer','queued','{}',1,1,pg_backend_pid())`)
                    await start()
                    const jobs = await source.query('SELECT id,status,error_code FROM cuttlely_harness_queue.jobs ORDER BY id')
                    const byId = (a, b) => (a.id < b.id ? -1 : 1)
                    const failed = (id) => ({ id, status: 'failed', error_code: 'worker_lost' })
                    assert.deepEqual(
                        jobs,
                        [
                            { id: 'live', status: 'running', error_code: null },
                            { id: 'waiting', status: 'queued', error_code: null },
                            { id: external.id, status: 'queued', error_code: null },
                            ...[job.id, paired.id, waiting.id].map(failed)
                        ].sort(byId)
                    )
                    assert.deepEqual(
                        await source.query('SELECT id,status,error_code FROM cuttlely_harness_queue.run_history ORDER BY id'),
                        [job.payload.syncHistoryId, paired.payload.syncHistoryId, runId].map(failed).sort(byId)
                    )
                    const receipts = await source.query('SELECT event FROM cuttlely_harness_queue.job_events ORDER BY seq')
                    assert.deepEqual(
                        receipts.map(({ event }) => JSON.parse(event).phase),
                        ['dispatched', 'uncertain']
                    )
                    // Neither claim path may take the live web member's older inline request.
                    const fresh = database()
                    assert.equal(inspectHead(fresh, () => selected).id, external.id)
                    assert.equal(claimJob().id, external.id)
                    assert.equal(claimJob(), null)
                    assert.equal(
                        inspectHead(fresh, () => selected),
                        undefined
                    )
                    const next = enqueueHarnessJob({ ...args, chatId: 'waiting' })
                    assert.equal(claimJob().id, next.id)
                    const retry = { ...args, chatId: 'peer' }
                    assert.throws(() => enqueueHarnessJob(retry), { code: 'busy' })
                    await peer.execute("SELECT pg_advisory_unlock_shared(hashtextextended('cuttlely-side-store-instances',516))")
                    const replacement = enqueueHarnessJob(retry)
                    assert.equal(claimJob().id, replacement.id)
                    assert.deepEqual(
                        await source.query("SELECT id,status,error_code FROM cuttlely_harness_queue.jobs WHERE id='waiting'"),
                        [failed('waiting')]
                    )
                    await peer.execute("UPDATE cuttlely_harness_queue.jobs SET status='succeeded' WHERE status IN ('running','queued')")
                    assert.equal(agentTurn('fixture', 'old'), null)
                    assert.equal(agentTurn('fixture', 'live').turnId, 'two')
                    assert.deepEqual(await source.query('SELECT * FROM cuttlely_harness_queue.turns'), [])
                } finally {
                    await peer.release(true)
                }
                // The next iteration exercises rollback without an operator clearing any leases.
            }
            assert.equal(controller.failure(), null)
        }
        assert.equal(db().prepare('SELECT id FROM pipelines').get().id, '01')
    } finally {
        await controller?.close()
        closeDb()
        closeQueueDb()
        closeSessions()
        configureHarnessPostgres(null)
        useBackend(null)
        selectEtlUploads(null)
        selectPredictionFiles(null)
        pauseStorage(false)
        gate.open()
        await source.cleanup()
        for (const [key, value] of Object.entries(prior)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
        fs.rmSync(root, { recursive: true, force: true })
    }
})

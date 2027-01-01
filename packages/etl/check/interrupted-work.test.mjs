import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createTestSource, skipReason } from './pg-source.mjs'
import { startStorageUpgrade } from '../storage-upgrade.mjs'
import { settleInterruptedWork } from '../interrupted-work.mjs'
import { acquireTurn, closeQueueDb, database, immediate, isCurrentTurn, releaseTurn } from '../../harness/lock.mjs'
import { claimJob, enqueueHarnessJob, finishJob, readJob, settleInterruptedQueue, waitForJob } from '../../harness/queue.mjs'
import { recordToolPhase } from '../../harness/queue-events.mjs'
import { getRun, listRuns, queueHarnessRun } from '../../harness/history.mjs'
import { configureHarnessPostgres } from '../../harness/side-store-postgres.mjs'
import { inspectHead, claimInspectedHead } from '../../harness/worker-overlap.mjs'

const server = createRequire(new URL('../../server/package.json', import.meta.url))
server('ts-node').register({ transpileOnly: true, project: server.resolve('./tsconfig.json') })

test('only PostgreSQL storage participates in recovery', async () => {
    for (const dialect of ['sqlite', 'mysql', 'mariadb']) {
        assert.equal(await settleInterruptedWork({ dialect, query: assert.fail }, { paused: assert.fail }), undefined)
    }
})

test('interrupted work on postgres', { skip: skipReason }, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interrupted-'))
    const previous = { ...process.env }
    process.env.CUTTLELY_HERMES_HOME = path.join(root, 'runtime')
    process.env.DATABASE_TYPE = 'postgres'
    process.env.MODE = 'main'
    process.env.CUTTLELY_DATA_DIR = root
    process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
    process.env.CUTTLELY_HARNESS_LOCK_MS = '0'
    const source = await createTestSource()
    const members = new Set()
    const session = new (server('pg').Client)(source.connection)
    t.after(async () => {
        closeQueueDb()
        configureHarnessPostgres(null)
        for (const member of members) await member.close()
        await session.end()
        await source.cleanup()
        process.env = previous
        fs.rmSync(root, { recursive: true, force: true })
    })
    await source.query(
        'CREATE TABLE execution (id text PRIMARY KEY, state text, "executionData" text, "stoppedDate" timestamp, "updatedDate" timestamp)'
    )
    await source.query('CREATE TABLE schedule_trigger_log (id text PRIMARY KEY, status text, error text)')
    const { AddWorkOwner1802200000000 } = server('./src/database/migrations/AddWorkOwner.ts')
    await new AddWorkOwner1802200000000().up({
        hasColumn: async () => false,
        query: source.query,
        connection: { driver: { escape: (name) => '"' + name + '"' } }
    })
    async function start() {
        closeQueueDb()
        const initial = !members.size
        if (initial) await session.connect()
        let reserved = false
        const member = await startStorageUpgrade({
            source: initial
                ? {
                      ...source,
                      async session() {
                          if (reserved) return source.session()
                          reserved = true
                          return {
                              execute: (sql, params) => session.query(sql, params),
                              onLost: (listener) => session.once('end', listener),
                              release: () => session.end()
                          }
                      }
                  }
                : source,
            config: source.connection,
            enabled: true,
            newPostgresApplication: initial,
            log: { info() {} }
        })
        members.add(member)
        return member
    }

    process.env.CUTTLELY_HARNESS_QUEUE = 'external'
    const name = 'stopped'
    function admit(chatId, member) {
        const run = queueHarnessRun({ name, chatId })
        const { id } = enqueueHarnessJob({ name, chatId, input: 'test', runId: run.id, managedUploadReceipts: ['private'] })
        const job = claimJob()
        assert.equal(job.id, id)
        assert.equal(job.payload.workOwner, member.workOwner)
        recordToolPhase(id, { callId: chatId, phase: 'dispatched' })
        return { id, run, held: acquireTurn(name, chatId, job) }
    }
    const first = await start()
    const firstOwner = await settleInterruptedWork(source, first)
    await t.test('opening an older queue leaves existing requests ownerless', async () => {
        closeQueueDb()
        await source.query('ALTER TABLE cuttlely_harness_queue.jobs DROP COLUMN IF EXISTS inline_owner')
        await source.query(`INSERT INTO cuttlely_harness_queue.jobs(id,session_key,status,payload,created_at,updated_at)
                            VALUES ('legacy','stopped:old','queued','{}',0,0)`)
        const old = database().prepare("SELECT status,inline_owner FROM jobs WHERE id='legacy'").get()
        assert.deepEqual(old, { status: 'queued', inline_owner: null })
        assert.equal(claimJob().id, 'legacy')
        finishJob('legacy', { status: 'succeeded' })
    })
    const dead = admit('dead', first)
    const unrelated = acquireTurn(name, 'unrelated')
    const replaced = admit('replaced', first)
    process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
    const scope = { apiKeyId: 'inline-key' }
    const abandoned = enqueueHarnessJob({
        name,
        chatId: 'abandoned',
        source: 'api',
        mode: 'agent',
        ...scope,
        input: 'before\u0000after',
        managedUploadReceipts: ['private']
    })
    const admission = database().prepare('SELECT created_at, payload FROM jobs WHERE id=?').get(abandoned.id)
    const { syncHistoryId } = JSON.parse(admission.payload)
    assert.equal(getRun(name, syncHistoryId), null)
    process.env.CUTTLELY_HARNESS_QUEUE = 'external'
    const second = await start()
    const secondOwner = await settleInterruptedWork(source, second)
    assert.equal(readJob(abandoned.id).status, 'queued')
    const live = admit('live', second)
    process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
    const waiting = enqueueHarnessJob({ name, chatId: 'live-inline', input: 'test' })
    process.env.CUTTLELY_HARNESS_QUEUE = 'external'
    const db = database()
    releaseTurn(replaced.held)
    const otherTurn = acquireTurn(name, 'replaced')
    db.prepare("INSERT INTO jobs(id,session_key,status,payload,created_at,updated_at) VALUES ('unknown','old','running','{}',0,0)").run()
    const queued = enqueueHarnessJob({ name, chatId: 'waiting', input: 'test' })
    const payload = (id) => JSON.parse(database().prepare('SELECT payload FROM jobs WHERE id=?').get(id).payload)
    const original = payload(queued.id)
    // The previous release admitted external jobs without a delivery marker or a caller owner.
    const previousJob = { name, chatId: 'backlog', input: 'test', engine: 'native', workspaceId: 'fixture', source: 'api' }
    db.prepare("INSERT INTO jobs(id,session_key,status,payload,created_at,updated_at) VALUES ('backlog',?,'queued',?,1,1)").run(
        name + ':backlog',
        JSON.stringify(previousJob)
    )
    const uncertain = enqueueHarnessJob({ name, chatId: 'uncertain', input: 'test' })
    db.prepare("UPDATE jobs SET inline_owner='unknown' WHERE id=?").run(uncertain.id)
    for (const [label, owner] of [
        ['dead', firstOwner],
        ['live', secondOwner],
        ['unknown', null],
        ['unverified', 'direct.123'],
        ['legacy', first.workOwner]
    ]) {
        await source.query(`INSERT INTO execution(id,state,"executionData","workOwner") VALUES ($1, 'INPROGRESS', '[]', $2)`, [
            label,
            owner
        ])
        await source.query(`INSERT INTO schedule_trigger_log(id,status,"workOwner") VALUES ($1, 'RUNNING', $2)`, [label, owner])
    }
    await source.query(`INSERT INTO execution(id,state,"workOwner") VALUES ('paused','STOPPED',$1)`, [firstOwner])
    await source.query(`INSERT INTO schedule_trigger_log(id,status,"workOwner") VALUES ('done','SUCCEEDED',$1)`, [firstOwner])
    // Wait for PostgreSQL to release the reserved session's lock before starting a replacement.
    await session.end()
    await source.query('SELECT pg_advisory_xact_lock(hashtextextended($1,517))', ['work:' + first.workOwner])
    assert.equal(first.failure()?.code, 'coordinator_connection_lost')
    const replacement = await start()
    const row = async (table, id) => (await source.query('SELECT * FROM ' + table + ' WHERE id=$1', [id]))[0]
    await t.test('without an active coordinator recovery leaves every row alone', async () => {
        for (const member of [undefined, { paused: () => true, ownerGone: assert.fail }]) {
            assert.equal(await settleInterruptedWork(source, member), undefined)
            assert.equal(readJob(dead.id).status, 'running')
            assert.equal((await row('execution', 'dead')).state, 'INPROGRESS')
            assert.equal((await row('schedule_trigger_log', 'dead')).status, 'RUNNING')
        }
    })
    await t.test('queue mode skips recovery', async () => {
        process.env.MODE = 'queue'
        try {
            assert.equal(await settleInterruptedWork(source, replacement), undefined)
            assert.equal(readJob(dead.id).status, 'running')
            assert.equal(readJob(abandoned.id).status, 'queued')
            assert.equal(isCurrentTurn(dead.held), true)
            assert.equal((await row('execution', 'dead')).state, 'INPROGRESS')
            assert.equal((await row('schedule_trigger_log', 'dead')).status, 'RUNNING')
        } finally {
            process.env.MODE = 'main'
        }
    })
    await t.test('worker startup fails a lost claim and releases its non-expiring turn', async () => {
        await settleInterruptedWork(source, replacement, true)
        assert.equal(readJob(dead.id).status, 'failed')
        assert.equal(readJob(dead.id).errorCode, 'worker_lost')
        assert.equal(isCurrentTurn(dead.held), false)
        assert.equal((await row('execution', 'dead')).state, 'INPROGRESS')
        assert.equal((await row('schedule_trigger_log', 'dead')).status, 'RUNNING')
    })
    await t.test('a lost inline waiter fails before dispatch and stays failed on repeated recovery', async () => {
        const failed = readJob(abandoned.id)
        assert.equal(failed.status, 'failed')
        assert.equal(failed.errorCode, 'worker_lost')
        assert.match(failed.errorMessage, /before the queued request started/)
        const run = getRun(name, syncHistoryId, scope)
        assert.ok(run)
        assert.equal(run.status, 'failed')
        assert.deepEqual(run.error, { code: 'worker_lost', message: failed.errorMessage })
        assert.equal(run.chatId, 'abandoned')
        assert.equal(run.source, 'api')
        assert.equal(run.mode, 'agent')
        assert.equal(Date.parse(run.startedAt), admission.created_at)
        assert.equal(Date.parse(run.finishedAt), failed.updatedAt)
        assert.equal(run.latencyMs, Math.max(0, failed.updatedAt - admission.created_at))
        assert.equal(run.inputPreview, '')
        assert.deepEqual(listRuns(name, scope), [run])
        assert.equal(getRun(name, syncHistoryId, { apiKeyId: 'other-key' }), null)
        assert.deepEqual(listRuns(name, { apiKeyId: 'other-key' }), [])
        await assert.rejects(waitForJob(abandoned.id, { timeoutMs: 500 }), { ...run.error, runId: syncHistoryId })
        assert.equal(payload(abandoned.id).input, 'before\u0000after')
        assert.equal(payload(abandoned.id).managedUploadReceipts, undefined)
        await settleInterruptedWork(source, replacement, true)
        assert.deepEqual(readJob(abandoned.id), failed)
        assert.deepEqual(getRun(name, syncHistoryId), run)
        assert.deepEqual(listRuns(name, scope), [run])
    })
    assert.equal(await settleInterruptedWork(source, replacement), 'direct.' + replacement.workOwner)
    await settleInterruptedWork(source, replacement)
    await t.test('settlement records an uncertain action once and cleans the payload and history', () => {
        assert.match(readJob(dead.id).errorMessage, /could not be confirmed/)
        assert.equal(database().prepare('SELECT count(*) AS n FROM job_events WHERE job_id=?').get(dead.id).n, 2)
        assert.equal(getRun(name, dead.run.id).status, 'failed')
        assert.equal(readJob(dead.id).result.runId, dead.run.id)
        assert.equal(payload(dead.id).managedUploadReceipts, undefined)
        assert.equal(payload(dead.id).images, undefined)
    })
    await t.test('live and ownerless jobs and unrelated turns are untouched', () => {
        assert.equal(readJob(live.id).status, 'running')
        assert.equal(readJob('unknown').status, 'running')
        assert.equal(isCurrentTurn(live.held), true)
        assert.equal(isCurrentTurn(unrelated), true)
        assert.equal(readJob(replaced.id).status, 'failed')
        assert.equal(isCurrentTurn(otherTurn), true)
    })
    await t.test('startup preserves live inline requests and ownerless external jobs', () => {
        assert.equal(readJob(waiting.id).status, 'queued')
        assert.equal(getRun(name, payload(waiting.id).syncHistoryId), null)
        assert.equal(readJob(uncertain.id).status, 'queued')
        assert.equal(readJob(queued.id).status, 'queued')
        assert.deepEqual(payload(queued.id), original)
        assert.equal(original.workOwner, undefined)
        assert.equal(original.external, undefined)
        assert.equal(readJob('backlog').status, 'queued')
        assert.deepEqual(payload('backlog'), previousJob)
    })
    await t.test('a previous-release external job is claimed first and stamped by its worker', () => {
        const job = claimJob()
        assert.equal(job.id, 'backlog')
        assert.deepEqual(job.payload, { ...previousJob, workOwner: replacement.workOwner })
    })
    await t.test('the overlapping worker claims the unmarked head with its own lease', () => {
        const db = database()
        db.prepare("INSERT INTO harness_records(entry,content) VALUES ('sample','{}')").run()
        const next = inspectHead(db, () => ({ entry: 'sample', content: '{}' }))
        assert.equal(next.id, queued.id)
        const { job } = claimInspectedHead(db, next)
        assert.equal(job.payload.workOwner, replacement.workOwner)
        assert.equal(claimJob(), null)
        assert.equal(inspectHead(db, assert.fail), undefined)
        assert.equal(readJob(waiting.id).status, 'queued')
    })
    await t.test('only active direct executions with a lost lease terminate', async () => {
        const stopped = await row('execution', 'dead')
        assert.equal(stopped.state, 'TERMINATED')
        assert.equal(stopped.workOwner, null)
        assert.ok(stopped.stoppedDate)
        assert.equal(stopped.executionData, '[]')
        assert.equal((await row('execution', 'paused')).state, 'STOPPED')
        for (const id of ['live', 'unknown', 'unverified', 'legacy']) assert.equal((await row('execution', id)).state, 'INPROGRESS')
    })
    await t.test('only running direct schedule occurrences with a lost lease fail', async () => {
        const failed = await row('schedule_trigger_log', 'dead')
        assert.equal(failed.status, 'FAILED')
        assert.equal(failed.workOwner, null)
        assert.match(failed.error, /stopped/)
        assert.equal((await row('schedule_trigger_log', 'done')).status, 'SUCCEEDED')
        for (const id of ['live', 'unknown', 'unverified', 'legacy'])
            assert.equal((await row('schedule_trigger_log', id)).status, 'RUNNING')
    })
    await t.test('the replacement cannot settle its own active claims', async () => {
        await settleInterruptedWork(source, replacement)
        assert.equal(readJob('backlog').status, 'running')
        assert.equal(readJob(queued.id).status, 'running')
    })
    const input = 'before\u0000after'
    const interrupted = []
    for (const worker of ['serial', 'overlapping']) {
        await t.test(`the ${worker} claim preserves embedded NULs and lets the queue advance`, () => {
            const db = database()
            const { id } = enqueueHarnessJob({ name, chatId: worker, input, managedUploadReceipts: ['private'] })
            const original = payload(id)
            const inspect = () => inspectHead(db, () => ({ entry: 'sample', content: '{}' }))
            const job = worker === 'serial' ? claimJob() : claimInspectedHead(db, inspect()).job
            assert.equal(job.id, id)
            assert.deepEqual(job.payload, { ...original, workOwner: replacement.workOwner })
            assert.deepEqual(payload(id), job.payload)
            interrupted.push(id)
            const next = enqueueHarnessJob({ name, chatId: worker + '-next', input: 'next' })
            assert.equal(claimJob().id, next.id)
        })
    }
    process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
    const background = queueHarnessRun({ name, chatId: 'background' })
    const durable = enqueueHarnessJob({ name, chatId: 'background', input: 'test', runId: background.id })
    process.env.CUTTLELY_HARNESS_QUEUE = 'external'
    await t.test('startup settles claims with embedded NULs without replay', async () => {
        await replacement.close()
        members.delete(replacement)
        await settleInterruptedWork(source, await start())
        assert.equal(interrupted.length, 2)
        for (const id of interrupted) {
            assert.equal(readJob(id).errorCode, 'worker_lost')
            assert.equal(payload(id).input, input)
            assert.equal(payload(id).managedUploadReceipts, undefined)
        }
    })
    await t.test('a background run admitted in inline mode remains available to another worker', () => {
        assert.equal(readJob(durable.id).status, 'queued')
        assert.equal(getRun(name, background.id).status, 'queued')
        assert.equal(claimJob(true).id, durable.id)
        finishJob(durable.id, { status: 'succeeded' })
        assert.equal(claimJob(), null)
    })
    await t.test('a claim during the lease probe wins', async () => {
        process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
        // A fresh request can use the abandoned chat without dispatching the old request.
        const local = enqueueHarnessJob({ name, chatId: 'abandoned', input: 'new request' })
        const owner = database().prepare('SELECT inline_owner FROM jobs WHERE id=?').get(local.id).inline_owner
        assert.ok(owner)
        await settleInterruptedQueue(async (candidate) => {
            if (candidate !== owner) return false
            assert.equal(immediate(() => claimJob()).id, local.id)
            return true
        })
        assert.equal(readJob(local.id).status, 'running')
        assert.equal(getRun(name, payload(local.id).syncHistoryId), null)
        assert.equal(readJob(abandoned.id).status, 'failed')
        assert.equal(payload(local.id).workOwner, owner)
        assert.equal(database().prepare('SELECT inline_owner FROM jobs WHERE id=?').get(local.id).inline_owner, null)
    })
    await t.test('a coordinator started in queue mode does not stamp claims', async () => {
        process.env.MODE = 'queue'
        const broker = await start()
        assert.equal(broker.workOwner, undefined)
        const pending = enqueueHarnessJob({ name, chatId: 'broker', input: 'test' })
        assert.equal(database().prepare('SELECT inline_owner FROM jobs WHERE id=?').get(pending.id).inline_owner, null)
        const job = claimJob()
        assert.equal(job.id, pending.id)
        assert.equal(job.payload.workOwner, undefined)
    })
})

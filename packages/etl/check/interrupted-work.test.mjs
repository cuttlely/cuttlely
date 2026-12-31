import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createTestSource, skipReason } from './pg-source.mjs'
import { startStorageUpgrade } from '../storage-upgrade.mjs'
import { settleInterruptedWork } from '../interrupted-work.mjs'
import { acquireTurn, closeQueueDb, database, isCurrentTurn } from '../../harness/lock.mjs'
import { claimJob, enqueueHarnessJob, queueHooks, readJob, runQueuedHarness } from '../../harness/queue.mjs'
import { recordToolPhase } from '../../harness/queue-events.mjs'
import { getRun, queueHarnessRun } from '../../harness/history.mjs'
import { configureHarnessPostgres } from '../../harness/side-store-postgres.mjs'
import { saveHarness } from '../../harness/store.mjs'
import { rosterFromFlow } from '../../harness/sync-from-flow.mjs'
import { localOwnerGone, localWorkOwner } from '../../harness/try-live.mjs'
import { startWorkerStorage } from '../../harness/worker-storage.mjs'
import { inspectHead, claimInspectedHead } from '../../harness/worker-overlap.mjs'

const server = createRequire(new URL('../../server/package.json', import.meta.url))
server('ts-node').register({ transpileOnly: true, project: server.resolve('./tsconfig.json') })

test('unsupported application drivers do not register or recover work', async () => {
    for (const dialect of ['mysql', 'mariadb']) assert.equal(await settleInterruptedWork({ dialect, query: assert.fail }), undefined)
})

for (const dialect of ['sqlite', 'postgres']) {
    const pg = dialect === 'postgres'
    test(`interrupted work on ${dialect}`, { skip: pg && skipReason }, async (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interrupted-'))
        const previous = { ...process.env }
        process.env.CUTTLELY_HERMES_HOME = path.join(root, 'runtime')
        process.env.DATABASE_TYPE = dialect
        process.env.MODE = 'main'
        process.env.CUTTLELY_DATA_DIR = root
        process.env.CUTTLELY_ETL_DIR = path.join(root, 'etl')
        process.env.CUTTLELY_HARNESS_LOCK_MS = '0'
        const sqlite = pg ? null : new DatabaseSync(':memory:')
        const source = pg ? await createTestSource() : { dialect, query: async (sql, params = []) => sqlite.prepare(sql).all(...params) }
        const members = new Set()
        const session = pg && new (server('pg').Client)(source.connection)
        t.after(async () => {
            closeQueueDb()
            configureHarnessPostgres(null)
            for (const member of members) await member.close()
            if (session) await session.end()
            await source.cleanup?.()
            sqlite?.close()
            process.env = previous
            fs.rmSync(root, { recursive: true, force: true })
        })
        const query = (sql, ...params) => {
            let i = 0
            return source.query(pg ? sql.replaceAll('?', () => '$' + ++i) : sql, params)
        }
        await query(
            'CREATE TABLE execution (id text PRIMARY KEY, state text, "executionData" text, "stoppedDate" timestamp, "updatedDate" timestamp)'
        )
        await query('CREATE TABLE schedule_trigger_log (id text PRIMARY KEY, status text, error text)')
        const { AddWorkOwner1802200000000 } = server('./src/database/migrations/AddWorkOwner.ts')
        await new AddWorkOwner1802200000000().up({
            hasColumn: async () => false,
            query: source.query,
            connection: { driver: { escape: (name) => '"' + name + '"' } }
        })
        async function start() {
            closeQueueDb()
            if (!pg) return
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
        const name = 'stopped'
        function admit(label) {
            process.env.CUTTLELY_HARNESS_QUEUE = 'external'
            const running = enqueueHarnessJob({ name, chatId: label, input: 'test' })
            const claimed = claimJob()
            assert.equal(claimed.id, running.id)
            recordToolPhase(running.id, { callId: label, phase: 'dispatched' })
            const held = acquireTurn(name, label)
            process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
            const chatId = label + '-waiting'
            const run = queueHarnessRun({ name, chatId })
            const waiting = enqueueHarnessJob({ name, chatId, input: 'test', runId: run.id })
            return { running, waiting, run, held, owner: claimed.payload.workOwner }
        }
        const first = await start()
        // The child exits with a real claim, a waiting request and a non-expiring turn.
        const dead = pg
            ? admit('dead')
            : JSON.parse(
                  execFileSync(
                      process.execPath,
                      [
                          '--input-type=module',
                          '-e',
                          `
            import assert from 'node:assert/strict'
            import { acquireTurn } from './lock.mjs'
            import { enqueueHarnessJob, claimJob } from './queue.mjs'
            import { recordToolPhase } from './queue-events.mjs'
            import { queueHarnessRun } from './history.mjs'
            const name = 'stopped'
            console.log(JSON.stringify((${admit})('dead')))
        `
                      ],
                      { cwd: new URL('../../harness/', import.meta.url), encoding: 'utf8' }
                  )
              )
        await start()
        const live = admit('live')
        for (const [label, owner] of [
            ['dead', 'direct.' + dead.owner],
            ['live', 'direct.' + live.owner],
            ['unknown', null],
            ['unverified', 'direct.123'],
            ['legacy', dead.owner]
        ]) {
            await query(`INSERT INTO execution(id,state,"executionData","workOwner") VALUES (?, 'INPROGRESS', '[]', ?)`, label, owner)
            await query(`INSERT INTO schedule_trigger_log(id,status,"workOwner") VALUES (?, 'RUNNING', ?)`, label, owner)
        }
        database()
            .prepare("INSERT INTO jobs(id,session_key,status,payload,created_at,updated_at) VALUES ('unknown','old','running','{}',0,0)")
            .run()
        database().prepare("INSERT INTO turns VALUES ('unknown','11:legacy',100)").run()
        await query("INSERT INTO execution(id,state) VALUES ('paused','STOPPED')")
        process.env.CUTTLELY_HARNESS_QUEUE = 'external'
        const backlog = enqueueHarnessJob({ name, chatId: 'backlog', input: 'test' })
        if (pg) {
            // Drop only the first member's connection. Wait for its lease release without polling.
            await session.end()
            await source.query('SELECT pg_advisory_xact_lock(hashtextextended($1,517))', ['work:' + first.workOwner])
            assert.equal(first.failure()?.code, 'coordinator_connection_lost')
        }
        const replacement = await start()
        const row = async (table, id) => (await query('SELECT * FROM ' + table + ' WHERE id=?', id))[0]
        await t.test('queue mode leaves application work alone', async () => {
            process.env.MODE = 'queue'
            try {
                assert.equal(await settleInterruptedWork(source, replacement), undefined)
                assert.equal((await row('execution', 'dead')).state, 'INPROGRESS')
                assert.equal((await row('schedule_trigger_log', 'dead')).status, 'RUNNING')
            } finally {
                process.env.MODE = 'main'
            }
        })
        if (!pg && !localWorkOwner) {
            assert.equal(await settleInterruptedWork(source), undefined)
            assert.equal(readJob(dead.running.id).status, 'running')
            assert.equal(isCurrentTurn(dead.held), true)
            assert.equal((await row('execution', 'dead')).state, 'INPROGRESS')
            return
        }
        if (!pg) {
            await t.test('local proof rejects foreign boots and incomplete identities and detects PID reuse', () => {
                assert.equal(localOwnerGone(dead.owner), true)
                assert.equal(localOwnerGone(dead.owner.replace(/^[^.]+/, randomUUID())), false)
                assert.equal(localOwnerGone(dead.owner.slice(0, dead.owner.lastIndexOf('.'))), false)
                assert.equal(localOwnerGone(live.owner), false)
                assert.equal(localOwnerGone(live.owner + '0'), true)
            })
            await t.test('SQLite harness storage with PostgreSQL application tables', async () => {
                await settleInterruptedWork({ dialect: 'postgres' }, { paused: () => false, ownerGone: assert.fail }, true)
                assert.equal(readJob(dead.waiting.id).status, 'failed')
                assert.equal(readJob(live.waiting.id).status, 'queued')
            })
            await t.test('replacement SQLite worker uses the same owner proof', async () => {
                const worker = JSON.parse(
                    execFileSync(
                        process.execPath,
                        [
                            '--input-type=module',
                            '-e',
                            `
                    import {acquireTurn} from './lock.mjs'
                    console.log(JSON.stringify(acquireTurn('worker','stopped')))
                `
                        ],
                        { cwd: new URL('../../harness/', import.meta.url), encoding: 'utf8' }
                    )
                )
                await startWorkerStorage()
                assert.equal(isCurrentTurn(worker), false)
                assert.equal(isCurrentTurn(live.held), true)
            })
        }
        const owner = await settleInterruptedWork(source, replacement)
        assert.equal(owner, 'direct.' + (pg ? replacement.workOwner : live.owner))
        await settleInterruptedWork(source, replacement)
        await t.test('running job and pending tool receipt', () => {
            assert.equal(readJob(dead.running.id).errorCode, 'worker_lost')
            assert.match(readJob(dead.running.id).errorMessage, /could not be confirmed/)
            assert.equal(database().prepare('SELECT count(*) AS n FROM job_events WHERE job_id=?').get(dead.running.id).n, 2)
            assert.equal(readJob(live.running.id).status, 'running')
            assert.equal(readJob('unknown').status, 'running')
        })
        await t.test('inline requests and external backlog', () => {
            assert.equal(readJob(dead.waiting.id).status, 'failed')
            assert.equal(getRun(name, dead.run.id).status, 'failed')
            if (pg) {
                const db = database()
                db.prepare("INSERT INTO harness_records(entry,content) VALUES ('sample','{}')").run()
                const next = inspectHead(db, () => ({ entry: 'sample', content: '{}' }))
                assert.equal(next.id, backlog.id)
                const { job } = claimInspectedHead(db, next)
                assert.equal(job.payload.workOwner, replacement.workOwner)
            } else assert.equal(claimJob().id, backlog.id)
            assert.equal(claimJob(), null)
            assert.equal(readJob(live.waiting.id).status, 'queued')
        })
        await t.test('non-expiring turns', () => {
            assert.equal(isCurrentTurn(dead.held), false)
            assert.equal(isCurrentTurn(live.held), true)
            assert.ok(database().prepare("SELECT 1 FROM turns WHERE session_key='unknown'").get())
        })
        await t.test('Agentflow executions', async () => {
            const stopped = await row('execution', 'dead')
            assert.equal(stopped.state, 'TERMINATED')
            assert.equal(stopped.workOwner, null)
            assert.ok(stopped.stoppedDate)
            assert.equal(stopped.executionData, '[]')
            assert.equal((await row('execution', 'paused')).state, 'STOPPED')
            for (const id of ['live', 'unknown', 'unverified', 'legacy']) assert.equal((await row('execution', id)).state, 'INPROGRESS')
        })
        await t.test('scheduled occurrences', async () => {
            const failed = await row('schedule_trigger_log', 'dead')
            assert.equal(failed.status, 'FAILED')
            assert.equal(failed.workOwner, null)
            assert.match(failed.error, /stopped/)
            for (const id of ['live', 'unknown', 'unverified', 'legacy'])
                assert.equal((await row('schedule_trigger_log', id)).status, 'RUNNING')
        })
        if (pg)
            await t.test('only a waiting caller runs inline on PostgreSQL', async () => {
                process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
                process.env.CUTTLELY_HARNESS_WORKER_CONCURRENCY = '1'
                process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = 'native'
                const name = 'inline-test'
                const workspaceId = 'fixture'
                const { flowData } = JSON.parse(
                    fs.readFileSync(new URL('../../../samples/harnesses/calculator.canvas.json', import.meta.url))
                )
                saveHarness(rosterFromFlow({ name, chatflowId: randomUUID(), workspaceId, flowData }))
                const entered = Promise.withResolvers()
                const release = Promise.withResolvers()
                let calls = 0
                class Model {
                    async init() {
                        const invoke = async () => {
                            calls++
                            entered.resolve()
                            await release.promise
                            return { content: 'Finished.' }
                        }
                        return { invoke, bindTools: () => ({ invoke }) }
                    }
                }
                const args = {
                    name,
                    mode: 'agent',
                    input: 'Hello',
                    flowOptions: { workspaceId, harnessCaller: { via: 'session' } },
                    loadNode: async () => Model
                }
                const active = runQueuedHarness({ ...args, chatId: 'active' })
                try {
                    await Promise.race([entered.promise, active.then(() => assert.fail('missing model call'))])
                    let abandoned
                    queueHooks.afterEnqueue = (job) => {
                        abandoned = job.id
                    }
                    await assert.rejects(runQueuedHarness({ ...args, chatId: 'abandoned', timeoutMs: 1 }), { code: 'worker_timeout' })
                    assert.equal(readJob(abandoned).errorCode, 'worker_lost')
                } finally {
                    queueHooks.afterEnqueue = null
                    release.resolve()
                    assert.equal((await active).text, 'Finished.')
                }
                assert.equal(calls, 1)
                assert.equal(readJob(live.waiting.id).status, 'queued')
            })
    })
}

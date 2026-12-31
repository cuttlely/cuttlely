import assert from 'node:assert/strict'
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
import { claimJob, enqueueHarnessJob, readJob } from '../../harness/queue.mjs'
import { recordToolPhase } from '../../harness/queue-events.mjs'
import { getRun, queueHarnessRun } from '../../harness/history.mjs'
import { configureHarnessPostgres } from '../../harness/side-store-postgres.mjs'
import { inspectHead, claimInspectedHead } from '../../harness/worker-overlap.mjs'

const server = createRequire(new URL('../../server/package.json', import.meta.url))
server('ts-node').register({ transpileOnly: true, project: server.resolve('./tsconfig.json') })

for (const dialect of ['sqlite', 'postgres']) {
    const pg = dialect === 'postgres'
    test(`interrupted work on ${dialect}`, { skip: pg && skipReason }, async (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'interrupted-'))
        const previous = { ...process.env }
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
        await query('CREATE TABLE document_store (id text PRIMARY KEY, status text, loaders text, "updatedDate" timestamp)')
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
        async function seed(label, member) {
            const owner = member?.workOwner ?? randomUUID()
            process.env.CUTTLELY_HARNESS_QUEUE = 'external'
            const running = enqueueHarnessJob({ name, chatId: label, input: 'test' })
            assert.equal(claimJob().id, running.id)
            recordToolPhase(running.id, { callId: label, phase: 'dispatched' })
            const held = acquireTurn(name, label)
            process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
            const chatId = label + '-waiting'
            const run = queueHarnessRun({ name, chatId })
            const waiting = enqueueHarnessJob({ name, chatId, input: 'test', runId: run.id })
            await query(`INSERT INTO execution(id,state,"executionData","workOwner") VALUES (?, 'INPROGRESS', '[]', ?)`, label, owner)
            await query(`INSERT INTO schedule_trigger_log(id,status,"workOwner") VALUES (?, 'RUNNING', ?)`, label, owner)
            const loaders = [
                { id: 'refresh', status: 'SYNCING', workOwner: owner },
                { id: 'other', status: 'SYNC', totalChunks: 4 }
            ]
            await query(`INSERT INTO document_store(id,status,loaders) VALUES (?, 'SYNC', ?)`, label, JSON.stringify(loaders))
            return { running, waiting, run, held, loaders }
        }
        const first = await start()
        const dead = await seed('dead', first)
        const live = pg && (await seed('live', await start()))
        if (pg) {
            await query("INSERT INTO schedule_trigger_log(id,status) VALUES ('unknown','RUNNING')")
            await query(
                "INSERT INTO document_store(id,status,loaders) VALUES ('unknown','SYNC',?)",
                JSON.stringify([{ status: 'SYNCING' }])
            )
            database()
                .prepare(
                    "INSERT INTO jobs(id,session_key,status,payload,created_at,updated_at) VALUES ('unknown','old','running','{}',0,0)"
                )
                .run()
            await query("INSERT INTO execution(id,state) VALUES ('unknown','INPROGRESS')")
            database().prepare("INSERT INTO turns VALUES ('unknown','11:legacy',100)").run()
        }
        await query("INSERT INTO execution(id,state) VALUES ('paused','STOPPED')")
        process.env.CUTTLELY_HARNESS_QUEUE = 'external'
        const backlog = enqueueHarnessJob({ name, chatId: 'backlog', input: 'test' })
        if (pg) {
            // Drop only the first member's connection. Wait for its lease release without polling.
            await session.end()
            await source.query('SELECT pg_advisory_xact_lock(hashtextextended($1,517))', ['work:' + first.workOwner])
            assert.equal(first.failure()?.code, 'coordinator_connection_lost')
        }
        if (!pg) {
            // Model a supervised local worker that already claimed work during web startup.
            database()
                .prepare("INSERT INTO jobs(id,session_key,status,payload,created_at,updated_at) VALUES ('peer','local','running',?,0,0)")
                .run(JSON.stringify({ external: true, workOwner: String(process.ppid) }))
            database()
                .prepare("INSERT INTO turns VALUES ('local',?,?)")
                .run(process.ppid + ':peer', Number.MAX_SAFE_INTEGER)
        }
        const replacement = await start()
        await settleInterruptedWork(source, replacement)
        await settleInterruptedWork(source, replacement)
        const row = async (table, id) => (await query('SELECT * FROM ' + table + ' WHERE id=?', id))[0]
        await t.test('running job and pending tool receipt', () => {
            assert.equal(readJob(dead.running.id).errorCode, 'worker_lost')
            assert.match(readJob(dead.running.id).errorMessage, /could not be confirmed/)
            assert.equal(database().prepare('SELECT count(*) AS n FROM job_events WHERE job_id=?').get(dead.running.id).n, 2)
            if (live) {
                assert.equal(readJob(live.running.id).status, 'running')
                assert.equal(readJob('unknown').status, 'running')
            } else assert.equal(readJob('peer').status, 'running')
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
            if (live) assert.equal(readJob(live.waiting.id).status, 'queued')
        })
        await t.test('non-expiring turns', () => {
            assert.equal(isCurrentTurn(dead.held), false)
            if (live) {
                assert.equal(isCurrentTurn(live.held), true)
                assert.ok(database().prepare("SELECT 1 FROM turns WHERE session_key='unknown'").get())
            } else assert.ok(database().prepare("SELECT 1 FROM turns WHERE session_key='local'").get())
        })
        await t.test('Agentflow executions', async () => {
            const stopped = await row('execution', 'dead')
            assert.equal(stopped.state, 'TERMINATED')
            assert.ok(stopped.stoppedDate)
            assert.equal(stopped.executionData, '[]')
            assert.equal((await row('execution', 'paused')).state, 'STOPPED')
            if (live) for (const id of ['live', 'unknown']) assert.equal((await row('execution', id)).state, 'INPROGRESS')
        })
        await t.test('scheduled occurrences', async () => {
            const failed = await row('schedule_trigger_log', 'dead')
            assert.equal(failed.status, 'FAILED')
            assert.match(failed.error, /stopped/)
            if (live) for (const id of ['live', 'unknown']) assert.equal((await row('schedule_trigger_log', id)).status, 'RUNNING')
        })
        await t.test('document refresh with a completed sibling', async () => {
            const store = await row('document_store', 'dead')
            assert.equal(store.status, 'STALE')
            const loaders = JSON.parse(store.loaders)
            assert.equal(loaders[0].status, 'STALE')
            assert.deepEqual(loaders[1], dead.loaders[1])
            if (live) {
                assert.deepEqual(JSON.parse((await row('document_store', 'live')).loaders), live.loaders)
                assert.equal(JSON.parse((await row('document_store', 'unknown')).loaders)[0].status, 'SYNCING')
            }
        })
    })
}

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createTestDatabase, skipReason } from '../packages/etl/check/pg-source.mjs'

const serverRequire = createRequire(new URL('../packages/server/package.json', import.meta.url))
const { Client } = serverRequire('pg')
const root = path.resolve(import.meta.dirname, '..')
const host = '127.0.0.1'
async function listen(server, port) {
    server.listen(Number(port || 0), host)
    await once(server, 'listening')
    return server.address().port
}

async function until(check, description, ms = 60000) {
    const deadline = Date.now() + ms
    do {
        if (await check()) return
        await sleep(100)
    } while (Date.now() < deadline)
    assert.fail('Timed out waiting for ' + description)
}

const skip = skipReason || (process.platform !== 'linux' && 'checks Linux process ownership')
test('Native launcher and direct starts recover only through a fresh PostgreSQL membership', { skip }, exercise(false))
test(
    'BullMQ worker cancels active work and recovers without a second dispatch',
    {
        skip: skip || (!process.env.CUTTLELY_TEST_REDIS_PORT && 'set CUTTLELY_TEST_REDIS_PORT for a disposable Redis')
    },
    exercise(true)
)

async function createWorkspace(insert) {
    const owner = await insert(
        `INSERT INTO "user" (id,name,email,"createdBy","updatedBy") VALUES ($1,'Test','worker@example.invalid',$1,$1)`,
        [randomUUID()]
    )
    const org = await insert(`INSERT INTO organization (name,"createdBy","updatedBy") VALUES ('Test',$1,$1)`, [owner])
    return insert(`INSERT INTO workspace (name,"organizationId","createdBy","updatedBy") VALUES ('Test',$1,$2,$2)`, [org, owner])
}

test('Stop all jobs settles cancelled PostgreSQL executions and occurrences before resume', { skip: skipReason }, async (t) => {
    const db = await createTestDatabase()
    const { DataSource } = serverRequire('typeorm')
    const { postgresMigrations } = serverRequire('./dist/database/migrations/postgres')
    const {
        registerAppStoreSource,
        changeSideStores,
        closeSideStores,
        reconcileInterruptedWork,
        leaseScheduleOccurrence,
        writeStorageJob,
        recordExecutionOwner
    } = serverRequire('./dist/utils/appStoreSource')
    const { v5 } = serverRequire('uuid')
    const data = new DataSource({ type: 'postgres', ...db.connection, username: db.connection.user, migrations: postgresMigrations })
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-stop-'))
    const previous = process.env.CUTTLELY_DATA_DIR
    process.env.CUTTLELY_DATA_DIR = dir
    t.after(async () => {
        if (previous === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = previous
        await closeSideStores()
        if (data.isInitialized) await data.destroy()
        await db.cleanup()
        fs.rmSync(dir, { recursive: true, force: true })
    })
    await data.initialize()
    await data.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"')
    await data.runMigrations()
    await registerAppStoreSource(data, console)
    const workspace = await createWorkspace(async (sql, values) => (await data.query(sql + ' RETURNING id', values))[0].id)
    const occurrence = v5(randomUUID(), v5.URL)
    const release = await leaseScheduleOccurrence(occurrence)
    const id = randomUUID()
    const legacy = randomUUID()
    await writeStorageJob(data, async (tx) => {
        await tx.query(
            `INSERT INTO execution (id,"executionData",state,"agentflowId","sessionId","workspaceId")
            VALUES ($1,'[]','INPROGRESS',$2,$3,$4),($5,'[]','INPROGRESS',$2,$3,$4)`,
            [id, randomUUID(), randomUUID(), workspace, legacy]
        )
        await recordExecutionOwner(tx, id)
        await tx.query(
            `INSERT INTO schedule_trigger_log (id,"scheduleRecordId","triggerType","targetId","executionId",status,"scheduledAt","workspaceId")
            VALUES ($1,$2,'AGENTFLOW',$3,$4,'RUNNING',now(),$5)`,
            [occurrence, randomUUID(), randomUUID(), id, workspace]
        )
    })
    const previousOwner = new Client(db.connection)
    await previousOwner.connect()
    const pending = randomUUID()
    const receipt = v5(randomUUID(), v5.URL)
    const states = () =>
        data.query(
            `SELECT state, status FROM execution, schedule_trigger_log
        WHERE execution.id=$1 AND schedule_trigger_log.id=$2`,
            [pending, receipt]
        )
    try {
        const { membershipLock } = await import('../packages/harness/side-store-identity.mjs')
        await previousOwner.query(`SELECT pg_advisory_lock_shared(${membershipLock}), pg_advisory_lock(hashtextextended($1,517))`, [
            'schedule:' + receipt
        ])
        await data.query(
            `INSERT INTO execution (id,"executionData",state,"agentflowId","sessionId","workspaceId","coordinatorPid")
            VALUES ($1,'[]','INPROGRESS',$2,$3,$4,$5)`,
            [pending, randomUUID(), randomUUID(), workspace, previousOwner.processID]
        )
        await data.query(
            `INSERT INTO schedule_trigger_log (id,"scheduleRecordId","triggerType","targetId","executionId",status,"scheduledAt","workspaceId")
            VALUES ($1,$2,'AGENTFLOW',$3,$4,'RUNNING',now(),$5)`,
            [receipt, randomUUID(), randomUUID(), pending, workspace]
        )
        await reconcileInterruptedWork(data, 50)
        assert.deepEqual(await states(), [{ state: 'INPROGRESS', status: 'RUNNING' }])
    } finally {
        await previousOwner.end()
    }
    await until(async () => (await states())[0].state === 'TERMINATED', 'late owner departure', 3000)
    assert.deepEqual(await states(), [{ state: 'TERMINATED', status: 'FAILED' }])
    assert.deepEqual(await data.query('SELECT status FROM schedule_trigger_log WHERE id=$1', [occurrence]), [{ status: 'RUNNING' }])
    assert.deepEqual(await data.query('SELECT state FROM execution WHERE id=$1', [id]), [{ state: 'INPROGRESS' }])
    assert.equal((await changeSideStores('stop-jobs', { confirm: 'STOP' })).stopComplete, false)
    await assert.rejects(
        writeStorageJob(data, () => assert.fail('ordinary write')),
        /Storage jobs stopped/
    )
    await release()
    assert.equal((await changeSideStores('check-stop')).stopComplete, true)
    assert.deepEqual(await data.query('SELECT status FROM schedule_trigger_log WHERE id=$1', [occurrence]), [{ status: 'FAILED' }])
    assert.deepEqual(await data.query('SELECT state FROM execution WHERE id=$1', [id]), [{ state: 'TERMINATED' }])
    assert.deepEqual(await data.query('SELECT state FROM execution WHERE id=$1', [legacy]), [{ state: 'INPROGRESS' }])
    assert.equal((await changeSideStores('resume-jobs')).jobsPaused, false)
})

function exercise(queueWorker) {
    return async (t) => {
        const db = await createTestDatabase({ maxConnections: 48 })
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-recovery-'))
        const admin = new Client(db.connection)
        const sockets = new Set()
        let offline = false
        const proxy = net.createServer((client) => {
            if (offline === 'silent') {
                // Accept the connection but never answer the PostgreSQL startup packet.
                sockets.add(client)
                client.on('error', () => client.destroy())
                client.on('close', () => sockets.delete(client))
                return client.resume()
            }
            if (offline) return client.destroy()
            const upstream = net.connect(db.connection.port, db.connection.host)
            client.setNoDelay(true)
            upstream.setNoDelay(true)
            for (const socket of [client, upstream]) {
                sockets.add(socket)
                socket.on('error', () => socket.destroy())
                socket.on('close', () => {
                    sockets.delete(socket)
                    upstream.destroy()
                    client.destroy()
                })
            }
            client.pipe(upstream).pipe(client)
        })
        let child, exited, output
        async function stop() {
            if (!child) return
            child.kill('SIGTERM')
            const timer = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 35000)
            try {
                await exited
                assert.ok([0, 143].includes(child.exitCode), 'launcher should stop cleanly')
            } finally {
                clearTimeout(timer)
                child = undefined
            }
        }
        t.after(async () => {
            try {
                await stop()
            } finally {
                for (const socket of sockets) socket.destroy()
                proxy.close()
                await admin.end()
                await db.cleanup()
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        await admin.connect()
        const proxyPort = await listen(proxy, process.env.CUTTLELY_TEST_PROXY_PORT)
        const reservation = net.createServer()
        const port = await listen(reservation, process.env.CUTTLELY_TEST_SERVER_PORT)
        await new Promise((resolve) => reservation.close(resolve))
        const env = {
            PATH: process.env.PATH,
            HOME: dir,
            TMPDIR: dir,
            HOST: host,
            PORT: String(port),
            CUTTLELY_HARNESS_GATEWAY_PORT: process.env.CUTTLELY_HARNESS_GATEWAY_PORT,
            CUTTLELY_RECOVERY_PYTHON: process.env.CUTTLELY_RECOVERY_PYTHON,
            CUTTLELY_DATA_DIR: path.join(dir, 'data'),
            LOG_PATH: path.join(dir, 'logs'),
            DATABASE_PATH: path.join(dir, 'db'),
            DATABASE_TYPE: 'postgres',
            DATABASE_HOST: host,
            DATABASE_PORT: String(proxyPort),
            DATABASE_NAME: db.connection.database,
            DATABASE_USER: db.connection.user,
            DATABASE_PASSWORD: db.connection.password,
            CUTTLELY_APP_DATABASE_STORES: '1',
            CUTTLELY_SECRETKEY_OVERWRITE: randomBytes(32).toString('hex'),
            DISABLE_CUTTLELY_TELEMETRY: 'true',
            CUTTLELY_HARNESS_OFFLINE_MODEL: 'scripted'
        }
        for (const folder of [env.CUTTLELY_DATA_DIR, env.LOG_PATH, env.DATABASE_PATH]) fs.mkdirSync(folder)
        // Exercise the production backoff sequence in CI with shorter sleeps. A requested
        // wall-clock outage uses the unmodified launcher and the full production intervals.
        const duration = Number(process.env.CUTTLELY_TEST_OUTAGE_MS || 0)
        if (!duration) {
            const preload = path.join(dir, 'short-probes.cjs')
            fs.writeFileSync(
                preload,
                `
                if (process.argv[1]?.endsWith('/coordinatorRecovery.js')) {
                    const timers = require('node:timers/promises')
                    const wait = timers.setTimeout
                    timers.setTimeout = ms => wait(Math.min(500, ms))
                }
            `
            )
            env.NODE_OPTIONS = '--require=' + JSON.stringify(preload)
        }
        // A retained TypeORM handle bypasses side-store admission, job signals and controller checks.
        // Give each committed write a quiet interval so termination happens between statements.
        const writer = path.join(dir, 'writer.cjs')
        fs.writeFileSync(
            writer,
            `
            // Tag only the external worker. A service container can translate both TCP endpoints.
            if (process.argv[1]?.endsWith('/harness/worker.mjs') && require('node:worker_threads').isMainThread) {
                const { Client } = require(${JSON.stringify(serverRequire.resolve('pg'))})
                const startup = Client.prototype.getStartupConf
                Client.prototype.getStartupConf = function () {
                    return { ...startup.call(this), application_name: 'recovery-test-worker' }
                }
            }
            if (process.argv[2] === 'start' && require('node:worker_threads').isMainThread) {
                process.once('SIGWINCH', async () => {
                    const db = require(${JSON.stringify(path.join(root, 'packages/server/dist/DataSource.js'))}).getDataSource()
                    const runner = db.createQueryRunner()
                    await runner.startTransaction()
                    await runner.query('INSERT INTO old_process_writes (owner) VALUES ($1)', [-process.pid])
                    for (let step = 0; ; step++) {
                        if (step === 5) await runner.commitTransaction()
                        await db.query('INSERT INTO old_process_writes (owner) VALUES ($1)', [process.pid])
                        await new Promise(resolve => setTimeout(resolve, 250))
                    }
                })
            }
        `
        )
        env.NODE_OPTIONS = ((env.NODE_OPTIONS || '') + ' --require=' + JSON.stringify(writer)).trim()
        const read = async (url) => {
            try {
                const res = await fetch('http://' + host + ':' + port + '/api/v1/' + url, { signal: AbortSignal.timeout(4000) })
                return [res.status, await res.text()]
            } catch {
                return [0, '']
            }
        }
        const health = () => Promise.all(['ping', 'ping/live'].map(read))
        const holders = async () =>
            (
                await admin.query(`SELECT pid FROM pg_locks, (SELECT hashtextextended('cuttlely-side-store-instances',516) AS k) key
        WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND locktype='advisory'
        AND classid=(k>>32)::oid AND objid=(k & 4294967295)::oid AND objsubid=1 AND mode='ShareLock' AND granted AND pid <> pg_backend_pid() ORDER BY pid`)
            ).rows.map((r) => r.pid)
        const terminate = async (pid) =>
            assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS killed', [pid])).rows[0].killed, true)
        const state = async () => (await admin.query('SELECT state FROM cuttlely_storage.upgrade WHERE id=1')).rows[0].state
        const ready = async (count = 1) =>
            until(async () => {
                assert.equal(child.exitCode, null, 'unexpected exit during startup')
                return (await health()).every(([status]) => status === 200) && (await holders()).length === count
            }, 'both health endpoints and membership')
        const children = (pid) =>
            fs
                .readFileSync('/proc/' + pid + '/task/' + pid + '/children', 'utf8')
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .map(Number)
        const serverPid = () =>
            children(children(child.pid)[0]).find((pid) => fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').includes('./run\0start'))
        async function start(direct = false, external = false) {
            output = ''
            child = spawn(direct ? process.execPath : 'bash', direct ? ['./run', 'start'] : ['scripts/start-cuttlely.sh'], {
                cwd: direct ? path.join(root, 'packages/server/bin') : root,
                detached: true,
                env: { ...env, CUTTLELY_HARNESS_QUEUE: external ? 'external' : 'inline' },
                stdio: ['ignore', 'pipe', 'pipe']
            })
            exited = once(child, 'exit')
            for (const stream of [child.stdout, child.stderr])
                stream.on('data', (chunk) => {
                    output += chunk
                })
            await ready(external ? 2 : 1)
        }
        async function loss() {
            const [pid] = await holders()
            await terminate(pid)
            await until(async () => (await health()).every(([status]) => status === 503), 'fenced health', 5000)
            assert.equal((await read('chatflows'))[0], 503)
            return pid
        }
        await start()
        const insert = async (sql, values) => (await admin.query(sql + ' RETURNING id', values)).rows[0].id
        const workspace = await createWorkspace(insert)
        if (queueWorker) {
            await stop()
            const { Queue } = serverRequire('bullmq')
            const prefix = 'recovery-' + randomBytes(8).toString('hex')
            const connection = { host, port: Number(process.env.CUTTLELY_TEST_REDIS_PORT) }
            const queue = new Queue(prefix + '-schedule', { connection })
            t.after(async () => {
                try {
                    await queue.obliterate({ force: true })
                } finally {
                    await queue.close()
                }
            })
            const preload = path.join(dir, 'active-job.cjs')
            // Only the provider is synthetic. Exercise the real execution and persistence paths.
            const provider = path.join(dir, 'provider.cjs')
            fs.writeFileSync(
                provider,
                `
                exports.nodeClass = class {
                    async run(_node, _input, { abortController }) {
                        console.log('fixture dispatched')
                        abortController.signal.addEventListener('abort', () => console.log('fixture cancelled'), { once: true })
                        return new Promise(() => {})
                    }
                }
            `
            )
            fs.writeFileSync(
                preload,
                `
                if (process.argv[2] === 'worker' && require('node:worker_threads').isMainThread) {
                    const { Worker } = require(${JSON.stringify(serverRequire.resolve('bullmq'))})
                    let installed = false
                    const run = Worker.prototype.run
                    Worker.prototype.run = function () {
                        this.opts.stalledInterval = 500
                        this.opts.lockDuration = 2000
                        this.opts.lockRenewTime = 500
                        if (!installed) {
                            installed = true
                            const flow = require(${JSON.stringify(path.join(root, 'packages/server/dist/utils/buildAgentflow.js'))})
                            const execute = flow.executeAgentFlow
                            flow.executeAgentFlow = args => {
                                const componentNodes = { startAgentflow: { filePath: ${JSON.stringify(provider)} } }
                                const chatflow = { ...args.chatflow, flowData: args.chatflow.flowData.replace('scheduleInput','chatInput') }
                                void execute({...args, chatflow, componentNodes, chatId: 'interactive', chatType: 'INTERNAL', scheduleOccurrenceId: undefined})
                                return execute({...args, componentNodes})
                            }
                        }
                        return run.call(this)
                    }
                }
            `
            )
            const startNode = {
                id: 'startAgentflow_0',
                name: 'startAgentflow',
                label: 'Start',
                inputs: { startInputType: 'scheduleInput' },
                inputParams: [],
                inputAnchors: [],
                outputAnchors: [],
                outputs: {}
            }
            const canvas = JSON.stringify({ nodes: [{ id: startNode.id, data: startNode }], edges: [] })
            const flow = await insert(`INSERT INTO chat_flow (name,"flowData",type,"workspaceId") VALUES ('Test',$2,'AGENTFLOW',$1)`, [
                workspace,
                canvas
            ])
            const executions = async () => (await admin.query('SELECT state FROM execution WHERE "agentflowId"=$1', [flow])).rows
            const schedule = (enabled) =>
                insert(
                    `INSERT INTO schedule_record ("triggerType","targetId","cronExpression","scheduleInputMode","workspaceId",enabled)
                VALUES ('AGENTFLOW',$1,'* * * * *','none',$2,$3)`,
                    [flow, workspace, enabled]
                )
            const active = await schedule(true)
            const pending = await schedule(false)
            const history = async (id) =>
                (await admin.query('SELECT status FROM schedule_trigger_log WHERE "scheduleRecordId"=$1', [id])).rows.map(
                    (row) => row.status
                )
            output = ''
            child = spawn('bash', ['scripts/start-queue-worker.sh'], {
                cwd: root,
                detached: true,
                env: {
                    ...env,
                    MODE: 'queue',
                    QUEUE_NAME: prefix,
                    REDIS_HOST: host,
                    REDIS_PORT: String(connection.port),
                    WORKER_PORT: String(port),
                    WORKER_CONCURRENCY: '1',
                    NODE_OPTIONS: '--require=' + JSON.stringify(preload)
                },
                stdio: ['ignore', 'pipe', 'pipe']
            })
            exited = once(child, 'exit')
            for (const stream of [child.stdout, child.stderr])
                stream.on('data', (chunk) => {
                    output += chunk
                })
            const workerPid = () =>
                children(child.pid).find((pid) => fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').includes('/run\0worker'))
            const workerReady = (count) =>
                until(async () => {
                    assert.equal(child.exitCode, null, 'unexpected queue worker exit')
                    return output.match(/Schedule Worker .* created/g)?.length === count && (await holders()).length === 1
                }, 'queue worker membership')
            await workerReady(1)
            const pid = workerPid()
            assert.ok(pid)
            const dispatched = await queue.add('active', { scheduleRecordId: active }, { jobId: 'active-occurrence' })
            await until(() => output.match(/fixture dispatched/g)?.length === 2, 'active scheduled and interactive jobs')
            assert.deepEqual(await history(active), ['RUNNING'])
            assert.deepEqual(await executions(), [{ state: 'INPROGRESS' }, { state: 'INPROGRESS' }])
            // A different live coordinator still owns this occurrence during reconciliation.
            const live = await schedule(true)
            const { v5 } = serverRequire('uuid')
            const liveId = v5(live, v5.URL)
            await admin.query("SELECT pg_advisory_lock(hashtextextended('schedule:' || $1, 517))", [liveId])
            await admin.query(
                `INSERT INTO schedule_trigger_log (id,"scheduleRecordId","triggerType","targetId",status,"scheduledAt","workspaceId")
                VALUES ($1,$2,'AGENTFLOW',$3,'RUNNING',now(),$4)`,
                [liveId, live, flow, workspace]
            )
            const [first] = await holders()
            await admin.query("SELECT pg_advisory_lock_shared(hashtextextended('cuttlely-side-store-instances',516))")
            const other = await insert(
                `INSERT INTO execution ("executionData", state, "agentflowId", "sessionId", "workspaceId", "coordinatorPid")
                VALUES ('[]','INPROGRESS',$1,'peer',$2,pg_backend_pid())`,
                [flow, workspace]
            )
            await terminate(first)
            await until(() => output.includes('fixture cancelled'), 'immediate cancellation', 3000)
            const late = await queue.add('pending', { scheduleRecordId: pending })
            // Force a real settings statement timeout after the probe succeeds.
            await until(() => output.includes('Restarting Cuttlely after coordinator loss'), 'worker recovery backoff')
            await admin.query('BEGIN')
            try {
                await admin.query('LOCK TABLE public.cuttlely_server_settings IN ACCESS EXCLUSIVE MODE')
                await until(() => output.includes('Database unavailable while loading settings'), 'settings timeout retry')
                await until(() => output.includes('in 4s (attempt 2)'), 'second worker backoff')
                assert.deepEqual(await holders(), [])
                assert.deepEqual(await history(pending), [])
                assert.equal(await late.getState(), 'waiting')
            } finally {
                await admin.query('ROLLBACK')
            }
            await workerReady(2)
            assert.equal(workerPid(), pid)
            const [second] = await holders()
            assert.notEqual(second, first)
            await until(async () => (await late.getState()) === 'completed', 'late claim completion')
            await until(async () => (await dispatched.getState()) === 'failed', 'stalled job failure')
            assert.deepEqual(await history(live), ['RUNNING'])
            assert.deepEqual(await history(active), ['FAILED'])
            assert.deepEqual(await history(pending), ['SKIPPED'])
            assert.deepEqual((await admin.query('SELECT state FROM execution WHERE id=$1', [other])).rows, [{ state: 'INPROGRESS' }])
            assert.equal((await executions()).filter((row) => row.state === 'TERMINATED').length, 2)
            assert.deepEqual((await admin.query('SELECT id FROM chat_message WHERE "chatflowid"=$1', [flow])).rows, [])
            // Re-deliver the same occurrence independently of BullMQ's stall limit.
            await dispatched.retry()
            await until(async () => (await dispatched.getState()) === 'completed', 'duplicate delivery suppressed')
            assert.deepEqual(await history(active), ['FAILED'])
            assert.equal(output.match(/fixture dispatched/g)?.length, 2)
            assert.equal(await (await fetch('http://' + host + ':' + port + '/healthz')).text(), 'OK')
            await terminate(second)
            offline = true
            for (const socket of sockets) socket.destroy()
            await until(() => output.includes('Coordinator recovery probe'), 'worker outage wait')
            await stop()
            assert.deepEqual(await holders(), [])
            assert.equal(output.match(/Schedule Worker .* created/g)?.length, 2)
            return
        }
        await admin.query(`INSERT INTO cuttlely_etl.pipelines (id,name,name_key,workspace_id,created_at,updated_at)
            VALUES ('recovery','Sample','sample','w','0','0')`)
        const pipeline = async () => (await admin.query("SELECT * FROM cuttlely_etl.pipelines WHERE id='recovery'")).rows
        const saved = await pipeline()
        assert.equal(saved.length, 1)
        const original = await state()
        assert.equal(original.phase, 'postgres')
        await admin.query('CREATE TABLE old_process_writes (owner integer)')
        const writes = async (pid) => (await admin.query('SELECT owner FROM old_process_writes WHERE owner=$1', [pid])).rowCount
        const launcher = child.pid
        for (let attempt = 1; attempt <= 3; attempt++) {
            const old = serverPid()
            assert.ok(old)
            process.kill(old, 'SIGWINCH')
            await until(async () => (await writes(old)) >= 3, 'running application writer')
            const count = await writes(old)
            const backend = await loss()
            assert.ok(!fs.existsSync('/proc/' + old), 'failed server must exit before backoff')
            assert.equal(await writes(old), count, 'old process kept writing after coordinator loss')
            if (attempt === 1) {
                offline = true
                for (const socket of sockets) socket.destroy()
                const started = Date.now()
                const probes = () => [...output.matchAll(/Coordinator recovery probe (\d+) failed .*Retrying in (\d+)s/g)]
                while (duration ? Date.now() - started < duration : probes().length < 7) {
                    assert.ok(Date.now() - started < (duration || 20000), 'probe deadline exceeded')
                    assert.ok((await health()).every(([status]) => status === 503))
                    await sleep(250)
                }
                assert.equal(await writes(old), count, 'old process kept writing after coordinator loss')
                assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, 1)
                const attempts = probes()
                assert.ok(attempts.length >= (duration ? (duration >= 63000 ? 6 : 1) : 7))
                let minimumWait = duration ? 2000 : 500
                for (const [i, [, number, seconds]] of attempts.entries()) {
                    assert.equal(Number(number), i + 1)
                    assert.equal(Number(seconds), Math.min(30, 2 ** i))
                    if (i + 1 < attempts.length) minimumWait += duration ? Number(seconds) * 1000 : 500
                }
                assert.ok(minimumWait <= Date.now() - started + 1000, 'probes ran faster than the capped backoff')
                offline = false
            }
            await ready()
            assert.equal(child.pid, launcher)
            assert.notEqual(serverPid(), old)
            assert.equal(await writes(old), count)
            assert.equal(await writes(-old), 0, 'a held transaction must roll back')
            assert.notEqual((await holders())[0], backend)
            assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, attempt)
            assert.equal(output.match(/coordinator_connection_lost: The storage coordinator/g)?.length, attempt)
            assert.ok(output.includes('in ' + 2 ** attempt + 's'))
            assert.deepEqual(await state(), original)
            assert.deepEqual(await pipeline(), saved)
        }
        await stop()
        assert.equal(output.match(/coordinator_connection_lost: The storage coordinator/g)?.length, 3)
        assert.deepEqual(await holders(), [])
        await start(true)
        const direct = child.pid
        process.kill(direct, 'SIGWINCH')
        await until(async () => (await writes(direct)) >= 3, 'direct application writer')
        const count = await writes(direct)
        const backend = await loss()
        // The new direct process stays on the starting page while PostgreSQL is offline.
        await until(() => output.includes('Restarting Cuttlely after coordinator loss'), 'direct backoff')
        offline = 'silent'
        for (const socket of sockets) socket.destroy()
        await until(() => {
            assert.equal(child.exitCode, null, 'a silent connection must not stop recovery')
            return output.includes('Coordinator recovery probe')
        }, 'direct recovery probe')
        assert.ok((await health()).every(([status]) => status === 503))
        offline = false
        await ready()
        assert.equal(child.pid, direct)
        assert.equal(await writes(direct), count)
        assert.equal(await writes(-direct), 0)
        assert.notEqual((await holders())[0], backend)
        assert.deepEqual(children(direct), [])
        await stop()
        await start(false, true)
        await until(() => /worker (\d+) node pool/.test(output), 'external worker ready')
        const web = serverPid()
        const [first, second] = await holders()
        const workers = await admin.query(
            "SELECT pid FROM pg_stat_activity WHERE pid=ANY($1) AND application_name='recovery-test-worker'",
            [[first, second]]
        )
        assert.equal(workers.rowCount, 1, 'exactly one membership must belong to the external worker')
        const workerBackend = workers.rows[0].pid
        const webBackend = first === workerBackend ? second : first
        const nested = randomUUID()
        const activeWeb = randomUUID()
        await admin.query(
            `INSERT INTO execution (id,"executionData",state,"agentflowId","sessionId","workspaceId","coordinatorPid")
            VALUES ($1,'[]','INPROGRESS',$2,$3,$4,$5),($6,'[]','INPROGRESS',$2,$3,$4,$7)`,
            [nested, randomUUID(), randomUUID(), workspace, workerBackend, activeWeb, webBackend]
        )
        await terminate(workerBackend)
        await until(() => output.includes('Harness worker exited with status 77'), 'worker exit')
        await ready(2)
        assert.equal(serverPid(), web)
        await until(() => (output.match(/worker (\d+) node pool/g)?.length || 0) >= 2, 'replacement worker ready')
        assert.deepEqual((await admin.query('SELECT state FROM execution WHERE id=$1', [nested])).rows, [{ state: 'TERMINATED' }])
        assert.deepEqual((await admin.query('SELECT state FROM execution WHERE id=$1', [activeWeb])).rows, [{ state: 'INPROGRESS' }])
        const previous = await holders()
        assert.ok(previous.includes(webBackend))
        assert.equal(output.match(/Harness worker exited/g)?.length, 1)
        await terminate(webBackend)
        await until(() => output.match(/Restarting Cuttlely after coordinator/g)?.length === 2, 'stack replacement')
        await ready(2)
        assert.notEqual(serverPid(), web)
        assert.ok(
            (await holders()).every((pid) => !previous.includes(pid)),
            'the old worker must release its lock'
        )
        await stop()
        await start()
        await loss()
        offline = true
        for (const socket of sockets) socket.destroy()
        await until(() => output.includes('Coordinator recovery probe'), 'outage wait')
        await stop()
        assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, 1)
        offline = false
        // Invoke the operator service in this isolated server without exposing a test HTTP route.
        const resume = path.join(dir, 'resume-storage.cjs')
        const stores = path.join(root, 'packages/server/dist/utils/appStoreSource.js')
        fs.writeFileSync(
            resume,
            `
            if (process.argv[2] === 'start' && process.env.CUTTLELY_COORDINATOR_RECOVERY) {
                process.on('SIGUSR2', async () => {
                    try {
                        await require(${JSON.stringify(stores)}).changeSideStores('upgrade')
                        console.log('Storage resume completed')
                    } catch (error) {
                        console.error('Storage resume failed', error.code)
                    }
                })
            }
        `
        )
        env.NODE_OPTIONS = ((env.NODE_OPTIONS || '') + ' --require=' + JSON.stringify(resume)).trim()
        await start()
        // An expired schedule has a deterministic side effect: one skipped trigger and deactivation.
        // The paused replacement must leave it pending until a validated owner can handle it.
        await admin.query(`INSERT INTO schedule_record ("triggerType","targetId","cronExpression","scheduleInputMode","workspaceId","endDate")
            VALUES ('AGENTFLOW','recovery','* * * * * *','none','w','2000-01-01')`)
        const triggers = async () => (await admin.query(`SELECT status FROM schedule_trigger_log WHERE "targetId"='recovery'`)).rows
        await admin.query(`UPDATE cuttlely_storage.upgrade SET state=jsonb_set(state,'{phase}','"retiring"') WHERE id=1`)
        await loss()
        await until(async () => (await read('chatflows'))[1].includes('store_moving'), 'maintenance on recovery')
        assert.deepEqual(JSON.parse((await read('ping/storage-upgrade'))[1]), { paused: true })
        assert.equal((await state()).phase, 'retiring')
        assert.equal((await holders()).length, 1)
        await sleep(2200)
        assert.deepEqual(await triggers(), [])
        const pausedPid = serverPid()
        const pausedMember = await holders()
        const starts = () => output.match(/\[etl\] scheduler started/g)?.length || 0
        const before = starts()
        process.kill(pausedPid, 'SIGUSR2')
        await until(() => output.includes('Storage resume completed') || output.includes('Storage resume failed'), 'operator resume')
        assert.ok(!output.includes('Storage resume failed'), 'operator resume must complete')
        await until(() => starts() === before + 1, 'ETL recovery after the transition')
        assert.equal((await state()).phase, 'postgres')
        assert.deepEqual(JSON.parse((await read('ping/storage-upgrade'))[1]), { paused: false })
        await ready()
        await until(async () => (await triggers()).length > 0, 'pending schedule after validated recovery')
        assert.equal(serverPid(), pausedPid)
        assert.deepEqual(await holders(), pausedMember)
        assert.equal(starts(), before + 1)
        await sleep(1200)
        assert.deepEqual(await triggers(), [{ status: 'SKIPPED' }])
        assert.equal((await admin.query(`SELECT enabled FROM schedule_record WHERE "targetId"='recovery'`)).rows[0].enabled, false)
        // A durable refusal must end recovery instead of restarting indefinitely or opening the API.
        await admin.query(`UPDATE cuttlely_storage.upgrade SET state=jsonb_set(state,'{phase}','"invalid"') WHERE id=1`)
        await terminate((await holders())[0])
        await until(() => child.exitCode !== null, 'durable refusal')
        assert.equal(child.exitCode, 1)
        child = undefined
        assert.deepEqual(await holders(), [])
        assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, 2)
        assert.deepEqual(await triggers(), [{ status: 'SKIPPED' }])

        // The settings helper runs before command startup. Invalid durable settings must also stop the loop.
        await admin.query('UPDATE cuttlely_storage.upgrade SET state=$1 WHERE id=1', [original])
        await start()
        await admin.query("UPDATE public.cuttlely_server_settings SET payload='invalid' WHERE name='backend-version'")
        await loss()
        await until(() => child.exitCode !== null, 'settings validation refusal')
        assert.equal(child.exitCode, 1)
        child = undefined
        assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, 1)
        assert.match(output, /Check the host connection and installation encryption key/)
        assert.deepEqual(await holders(), [])
    }
}

test('coordinator loss during document publication preserves the entire previous revision', { skip: skipReason }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'document-replacement-'))
    const previousEnv = {
        BLOB_STORAGE_PATH: process.env.BLOB_STORAGE_PATH,
        CUTTLELY_DATA_DIR: process.env.CUTTLELY_DATA_DIR,
        STORAGE_TYPE: process.env.STORAGE_TYPE
    }
    Object.assign(process.env, { BLOB_STORAGE_PATH: dir, CUTTLELY_DATA_DIR: dir, STORAGE_TYPE: 'local' })
    t.after(() => {
        for (const [key, value] of Object.entries(previousEnv)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
        fs.rmSync(dir, { recursive: true, force: true })
    })
    const { DataSource } = serverRequire('typeorm')
    const { DocumentStore } = serverRequire('./dist/database/entities/DocumentStore')
    const { DocumentStoreFileChunk } = serverRequire('./dist/database/entities/DocumentStoreFileChunk')
    const { registerAppStoreSource, closeSideStores } = serverRequire('./dist/utils/appStoreSource')
    const { addSingleFileToStorage, getFileFromStorage } = serverRequire('@cuttlely/components')
    const { default: service, processLoader } = serverRequire('./dist/services/documentstore')
    const { liveMembers } = await import('../packages/harness/side-store-identity.mjs')
    const db = await createTestDatabase()
    const admin = new Client(db.connection)
    const data = new DataSource({
        type: 'postgres',
        ...db.connection,
        username: db.connection.user,
        entities: [DocumentStore, DocumentStoreFileChunk],
        synchronize: true
    })
    t.after(async () => {
        try {
            await closeSideStores()
            serverRequire('./dist/settings/runs').setStorageJobsStopped(false)
            await admin.end()
            // Loss already closes the application pool before notifying the restarter.
            if (data.isInitialized && !data.driver.master.ending) await data.destroy()
        } finally {
            await db.cleanup()
        }
    })
    await admin.connect()
    await data.initialize()
    await registerAppStoreSource(data, console)
    const workspaceId = randomUUID()
    const id = randomUUID()
    const orgId = randomUUID()
    const storeId = randomUUID()
    const scope = [orgId, 'docustore', storeId]
    const previous = {
        id,
        loaderId: 'plain',
        loaderName: 'Published',
        loaderConfig: { file: 'FILE-STORAGE::["notes.txt"]', text: 'old' },
        files: [{ name: 'notes.txt', mimePrefix: 'text/plain' }],
        totalChars: 3,
        totalChunks: 1,
        status: 'SYNC'
    }
    await addSingleFileToStorage('text/plain', Buffer.from('old'), 'notes.txt', ...scope)
    await data
        .getRepository(DocumentStore)
        .save({ id: storeId, workspaceId, name: 'Example', status: 'SYNC', loaders: JSON.stringify([previous]) })
    await data.getRepository(DocumentStoreFileChunk).save({ docId: id, storeId, pageContent: 'old', chunkNo: 1 })
    const update = {
        storeId,
        id,
        loaderId: 'plain',
        loaderName: 'New',
        loaderConfig: { file: 'data:text/plain;base64,bmV3,filename:notes.txt', text: 'new' },
        previewChunkCount: -1
    }
    await service.saveProcessingLoader(data, update, workspaceId)
    const componentNodes = { plain: { filePath: path.join(root, 'packages/components/dist/nodes/documentloaders/PlainText/PlainText.js') } }
    const [{ pid }] = (await admin.query(liveMembers)).rows
    // The chunk writes have run, but the loader and transaction have yet to commit.
    await admin.query(`CREATE FUNCTION interrupt_update() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
        PERFORM pg_terminate_backend(${Number(pid)}); PERFORM pg_sleep(0.3); RETURN NEW; END$$;
        CREATE TRIGGER interrupt BEFORE UPDATE ON document_store FOR EACH ROW EXECUTE FUNCTION interrupt_update()`)
    await assert.rejects(processLoader({ appDataSource: data, componentNodes, data: update, docLoaderId: id, workspaceId, orgId }))
    assert.equal((await admin.query(liveMembers)).rows.length, 0)
    assert.deepEqual(JSON.parse((await admin.query('SELECT loaders FROM document_store')).rows[0].loaders), [previous])
    assert.deepEqual((await admin.query('SELECT "pageContent" FROM document_store_file_chunk')).rows, [{ pageContent: 'old' }])
    assert.equal((await getFileFromStorage('notes.txt', ...scope)).toString(), 'old')
})

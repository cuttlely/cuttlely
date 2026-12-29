import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createTestDatabase, skipReason } from '../packages/etl/check/pg-source.mjs'

const { Client } = createRequire(new URL('../packages/server/package.json', import.meta.url))('pg')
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

test(
    'Native launcher and direct starts recover only through a fresh PostgreSQL membership',
    {
        skip: skipReason || (process.platform !== 'linux' && 'checks Linux process ownership')
    },
    async (t) => {
        const db = await createTestDatabase({ maxConnections: 48 })
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-recovery-'))
        const admin = new Client(db.connection)
        const sockets = new Set()
        let offline = false
        const proxy = net.createServer((client) => {
            if (offline) return client.destroy()
            const upstream = net.connect(db.connection.port, db.connection.host)
            client.setNoDelay(true)
            upstream.setNoDelay(true)
            upstream.once('connect', () => {
                client.upstreamPort = upstream.localPort
            })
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
            const recovery = path.join(root, 'packages/server/dist/utils/coordinatorRecovery.js')
            fs.writeFileSync(
                preload,
                `
                if (process.argv[2] === 'start' && process.env.CUTTLELY_SUPERVISED) {
                    const module = require(${JSON.stringify(recovery)})
                    const create = module.coordinatorRecovery
                    module.coordinatorRecovery = options => create({
                        ...options, wait: ms => require('node:timers/promises').setTimeout(Math.min(500, ms))
                    })
                }
            `
            )
            env.NODE_OPTIONS = '--require=' + JSON.stringify(preload)
        }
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
        AND classid=(k>>32)::oid AND objid=(k & 4294967295)::oid AND objsubid=1 AND mode='ShareLock' AND granted ORDER BY pid`)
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
            await until(
                async () => (await health()).every(([status, body]) => status === 503 && body.includes('coordinator_connection_lost')),
                'fenced health',
                5000
            )
            assert.equal((await read('chatflows'))[0], 503)
            return pid
        }
        await start()
        await admin.query(`INSERT INTO cuttlely_etl.pipelines (id,name,name_key,workspace_id,created_at,updated_at)
            VALUES ('recovery','Sample','sample','w','0','0')`)
        const pipeline = async () => (await admin.query("SELECT * FROM cuttlely_etl.pipelines WHERE id='recovery'")).rows
        const saved = await pipeline()
        assert.equal(saved.length, 1)
        const original = await state()
        assert.equal(original.phase, 'postgres')
        const launcher = child.pid
        for (let attempt = 1; attempt <= 3; attempt++) {
            const old = serverPid()
            assert.ok(old)
            const backend = await loss()
            if (attempt === 1) {
                offline = true
                for (const socket of sockets) socket.destroy()
                const started = Date.now()
                const probes = () => [...output.matchAll(/Coordinator recovery probe (\d+) failed after waiting (\d+)s/g)]
                while (duration ? Date.now() - started < duration : probes().length < 7) {
                    assert.ok(Date.now() - started < (duration || 20000), 'probe deadline exceeded')
                    assert.ok((await health()).every(([status]) => status === 503))
                    await sleep(250)
                }
                assert.equal(serverPid(), old)
                assert.doesNotMatch(output, /Restarting Cuttlely after coordinator/)
                const attempts = probes()
                assert.ok(attempts.length >= (duration ? (duration >= 63000 ? 6 : 1) : 7))
                let minimumWait = 0
                for (const [i, [, number, seconds]] of attempts.entries()) {
                    assert.equal(Number(number), i + 1)
                    assert.equal(Number(seconds), Math.min(30, 2 ** i))
                    minimumWait += duration ? Number(seconds) * 1000 : 500
                }
                assert.ok(minimumWait <= Date.now() - started + 1000, 'probes ran faster than the capped backoff')
                offline = false
            }
            await ready()
            assert.equal(child.pid, launcher)
            assert.notEqual(serverPid(), old)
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
        const backend = await loss()
        // Lose connectivity again after SELECT 1, before the new process can read durable settings.
        await until(() => output.includes('Replacing process after coordinator loss'), 'direct backoff')
        offline = true
        for (const socket of sockets) socket.destroy()
        await until(() => output.includes('Database unavailable while loading settings'), 'failed replacement startup')
        offline = false
        await ready()
        assert.equal(child.pid, direct)
        assert.notEqual((await holders())[0], backend)
        assert.deepEqual(children(direct), [])
        await stop()
        await start(false, true)
        await until(() => /worker (\d+) node pool/.test(output), 'external worker ready')
        const web = serverPid()
        const [first, second] = await holders()
        // Identify the worker by its logged PID and the proxy's client socket owner.
        const worker = Number(output.match(/worker (\d+) node pool/)?.[1])
        assert.ok(worker)
        const inodes = new Set(
            fs.readdirSync('/proc/' + worker + '/fd').map((fd) => {
                try {
                    return fs.readlinkSync('/proc/' + worker + '/fd/' + fd)
                } catch {
                    return ''
                }
            })
        )
        const ports = new Set(
            fs
                .readFileSync('/proc/net/tcp', 'utf8')
                .trim()
                .split('\n')
                .map((line) => line.trim().split(/\s+/))
                .filter((fields) => inodes.has('socket:[' + fields[9] + ']'))
                .map((fields) => parseInt(fields[1].split(':')[1], 16))
        )
        const workerPorts = [...sockets].filter((s) => ports.has(s.remotePort)).map((s) => s.upstreamPort)
        const workerBackend = (
            await admin.query('SELECT pid FROM pg_stat_activity WHERE pid=ANY($1) AND client_port=ANY($2)', [[first, second], workerPorts])
        ).rows[0].pid
        await terminate(workerBackend)
        await until(() => output.includes('Harness worker exited with status 1'), 'worker exit')
        await ready(2)
        assert.equal(serverPid(), web)
        const webBackend = first === workerBackend ? second : first
        const previous = await holders()
        assert.ok(previous.includes(webBackend))
        assert.equal(output.match(/Harness worker exited/g)?.length, 1)
        await terminate(webBackend)
        await until(() => output.includes('Restarting Cuttlely after coordinator'), 'stack replacement')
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
        assert.doesNotMatch(output, /Restarting Cuttlely after coordinator/)
        offline = false
        await start()
        // An expired schedule has a deterministic side effect: one skipped trigger and deactivation.
        // The paused replacement must leave it pending until a validated owner can handle it.
        await admin.query(`INSERT INTO schedule_record ("triggerType","targetId","cronExpression","scheduleInputMode","workspaceId","endDate")
            VALUES ('AGENTFLOW','recovery','* * * * * *','none','w','2000-01-01')`)
        const triggers = async () => (await admin.query(`SELECT status FROM schedule_trigger_log WHERE "targetId"='recovery'`)).rows
        await admin.query(`UPDATE cuttlely_storage.upgrade SET state=jsonb_set(state,'{phase}','"copying"') WHERE id=1`)
        await loss()
        await until(async () => (await read('chatflows'))[1].includes('store_moving'), 'maintenance on recovery')
        assert.deepEqual(JSON.parse((await read('ping/storage-upgrade'))[1]), { paused: true })
        assert.equal((await state()).phase, 'copying')
        assert.equal((await holders()).length, 1)
        await sleep(2200)
        assert.deepEqual(await triggers(), [])
        await admin.query('UPDATE cuttlely_storage.upgrade SET state=$1 WHERE id=1', [original])
        await loss()
        await ready()
        await until(async () => (await triggers()).length > 0, 'pending schedule after validated recovery')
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
        assert.equal(output.match(/Restarting Cuttlely after coordinator/g)?.length, 3)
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
)

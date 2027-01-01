import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createTestDatabase, skipReason } from '../packages/etl/check/pg-source.mjs'
import { dataEnv, freePort } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..')
const { Client } = createRequire(path.join(root, 'packages/server/package.json'))('pg')

async function until(check, label, timeout = 90000) {
    const start = performance.now()
    while (performance.now() - start < timeout) {
        const value = await check()
        if (value) return value
        await delay(150)
    }
    assert.fail('Timed out waiting for ' + label)
}

test('only a recovery boot retries a PostgreSQL settings statement timeout', { skip: skipReason }, async (t) => {
    const db = await createTestDatabase()
    const admin = new Client(db.connection)
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-timeout-'))
    t.after(async () => {
        await admin.end()
        await db.cleanup()
        fs.rmSync(home, { recursive: true, force: true })
    })
    await admin.connect()
    const { host, port, user, password, database } = db.connection
    const env = dataEnv(home, 0, {
        HOME: home,
        DATABASE_TYPE: 'postgres',
        DATABASE_HOST: host,
        DATABASE_PORT: String(port),
        DATABASE_USER: user,
        DATABASE_PASSWORD: password,
        DATABASE_NAME: database,
        CUTTLELY_APP_DATABASE_STORES: 'true',
        CUTTLELY_SECRETKEY_OVERWRITE: randomUUID()
    })
    const load = async (recovery) => {
        const cli = spawn(process.execPath, ['packages/server/dist/settings/env-cli.js', 'start'], {
            cwd: root,
            env: { ...env, CUTTLELY_COORDINATOR_RECOVERY: recovery },
            stdio: 'ignore',
            timeout: 15000
        })
        return (await once(cli, 'close'))[0]
    }
    assert.equal(await load('0'), 0)
    // SELECT 1 still succeeds while the settings worker hits its statement timeout.
    await admin.query('BEGIN')
    await admin.query('LOCK TABLE public.cuttlely_server_settings IN ACCESS EXCLUSIVE MODE')
    assert.equal(await load('0'), 3)
    assert.equal(await load('1'), 77)
    await admin.query('ROLLBACK')
    assert.equal(await load('1'), 0)
    env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
    assert.equal(await load('1'), 3)
})

test(
    'the launcher replaces the PostgreSQL owner after loss, outage, stall and interrupted rollback',
    { skip: skipReason, timeout: 360000 },
    async (t) => {
        const db = await createTestDatabase()
        const admin = new Client(db.connection)
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-'))
        const sockets = new Set()
        let down = false
        let member
        let refused = 0
        const proxy = net.createServer((client) => {
            if (down) {
                refused++
                return client.destroy()
            }
            const upstream = net.connect(db.connection.port, db.connection.host)
            for (const socket of [client, upstream]) {
                sockets.add(socket)
                socket.on('error', () => socket.destroy())
                socket.on('close', () => {
                    sockets.delete(socket)
                    client.destroy()
                    upstream.destroy()
                })
            }
            client.on('data', (chunk) => {
                if (chunk.includes('pg_try_advisory_lock_shared')) member = upstream
            })
            client.pipe(upstream).pipe(client)
        })
        let launcher
        t.after(async () => {
            if (launcher && launcher.exitCode === null && !launcher.signalCode) {
                launcher.kill('SIGTERM')
                await once(launcher, 'close')
            }
            for (const socket of sockets) socket.destroy()
            proxy.close()
            await admin.end()
            await db.cleanup()
            fs.rmSync(home, { recursive: true, force: true })
        })
        await admin.connect()
        const base = Number(process.env.CUTTLELY_TEST_COORDINATOR_PORT)
        proxy.listen(base || 0, '127.0.0.1')
        await once(proxy, 'listening')
        const port = base ? base + 1 : await freePort()
        const log = path.join(home, 'boots')
        const preload = path.join(home, 'observe.cjs')
        // Record the actual serving PID, shorten the idle interval and long waits, and exercise the real rollback on demand.
        fs.writeFileSync(
            preload,
            `
        if (process.argv[1]?.endsWith('/coordinator-supervisor.cjs')) {
            const timers = require('node:timers/promises')
            const wait = timers.setTimeout
            timers.setTimeout = (ms, ...args) => wait(Math.min(ms, 4000), ...args)
        }
        if (process.argv[2] === 'start' && process.argv[1].endsWith('/bin/run')) {
            require('fs').appendFileSync(${JSON.stringify(log)}, process.pid + '\\n')
            const schedule = global.setTimeout
            global.setTimeout = (fn, ms, ...args) => schedule(fn, fn.name === 'runHeartbeat' ? 500 : ms, ...args)
            process.once('SIGUSR2', () => {
                const store = require(${JSON.stringify(path.join(root, 'packages/server/dist/utils/appStoreSource.js'))})
                store.changeSideStores('rollback', { confirm: 'ROLLBACK' }).catch(() => {})
            })
        }
    `
        )
        const { user, password, database } = db.connection
        const env = dataEnv(home, port, {
            HOME: home,
            DATABASE_TYPE: 'postgres',
            DATABASE_HOST: '127.0.0.1',
            DATABASE_PORT: String(proxy.address().port),
            DATABASE_USER: user,
            DATABASE_PASSWORD: password,
            DATABASE_NAME: database,
            CUTTLELY_HARNESS_GATEWAY_PORT: String(base ? base + 2 : await freePort()),
            CUTTLELY_APP_DATABASE_STORES: 'true',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_TEST_LEGACY_RUNTIME: '0',
            NODE_OPTIONS: `--require="${preload}"`
        })
        launcher = spawn('bash', ['scripts/start-cuttlely.sh'], { cwd: root, env, stdio: ['ignore', 'ignore', 'ignore'] })
        const boots = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(Number) : [])
        const ping = async (suffix) => {
            try {
                const response = await fetch(`http://127.0.0.1:${port}/api/v1/ping${suffix}`, { signal: AbortSignal.timeout(2000) })
                await response.body.cancel()
                return response.status === 200
            } catch {
                return false
            }
        }
        // A service container can translate both socket endpoints. Match only this database's membership lock.
        const owner = async () => {
            const result = await admin.query(`WITH key AS (SELECT hashtextextended('cuttlely-side-store-instances',516) AS id)
            SELECT pid FROM pg_locks, key WHERE locktype='advisory' AND granted AND objsubid=1
            AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
            AND classid=(id >> 32)::int::oid AND objid=(id & 4294967295)::oid AND mode='ShareLock'`)
            assert.ok(result.rowCount <= 1)
            return result.rows[0]?.pid
        }
        const ready = (previous) =>
            until(async () => {
                assert.equal(launcher.exitCode, null, 'launcher must remain running')
                const pid = boots().at(-1)
                if (!pid || pid === previous?.pid || !(await ping('')) || !(await ping('/live'))) return
                const backend = await owner()
                if (!backend || backend === previous?.backend) return
                if (previous) assert.throws(() => process.kill(previous.pid, 0), { code: 'ESRCH' })
                return { pid, backend }
            }, 'a fresh, healthy lock holder')
        const lose = async ({ backend }) => {
            assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS stopped', [backend])).rows[0].stopped, true)
        }
        let current = await ready()
        await admin.query('CREATE TABLE recovery_fixture(value integer PRIMARY KEY)')
        await admin.query('INSERT INTO recovery_fixture VALUES (1),(2)')
        for (let i = 0; i < 3; i++) {
            await lose(current)
            current = await ready(current)
            assert.deepEqual((await admin.query('SELECT value FROM recovery_fixture ORDER BY value')).rows, [{ value: 1 }, { value: 2 }])
        }
        down = true
        const count = boots().length
        for (const socket of sockets) socket.destroy()
        await until(() => refused >= 2, 'two failed probes')
        assert.equal(boots().length, count)
        down = false
        current = await ready(current)
        member.pause()
        current = await ready(current)
        await admin.query(`CREATE FUNCTION hold_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.state->>'phase'='sqlite' THEN PERFORM pg_sleep(3); RAISE EXCEPTION 'fixture interruption'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER hold BEFORE UPDATE ON cuttlely_storage.upgrade FOR EACH ROW EXECUTE FUNCTION hold_rollback()`)
        process.kill(current.pid, 'SIGUSR2')
        const phase = async () => (await admin.query("SELECT state->>'phase' AS phase FROM cuttlely_storage.upgrade")).rows[0].phase
        await until(async () => (await phase()) === 'restoring', 'durable rollback phase')
        await lose(current)
        await until(async () => boots().at(-1) !== current.pid && (await owner()) && (await ping('/live')), 'replacement during rollback')
        assert.equal(await phase(), 'restoring')
    }
)

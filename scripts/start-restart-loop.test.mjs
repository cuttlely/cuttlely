// Restart in place: the outer copy of scripts/start-cuttlely.sh starts a fresh inner copy when it exits with 75 (restart)
// or 76 (could not start with changed server settings).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const script = fs.readFileSync(path.join(ROOT, 'scripts', 'start-cuttlely.sh'), 'utf8')
const start = script.indexOf('# Restart in place.')
const end = script.indexOf('\nfi\n', start) + 4
const block = script.slice(start, end)

function fakeRoot(inner) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-loop-'))
    fs.mkdirSync(path.join(root, 'scripts'))
    fs.writeFileSync(path.join(root, 'scripts', 'start-cuttlely.sh'), inner)
    return root
}

function outer(root) {
    return `set -euo pipefail\nROOT=${JSON.stringify(root)}\n${block}\necho "outer fell through"\n`
}

test('the loop is at the top of the start script', () => {
    assert.ok(start > 0 && start < script.indexOf('DATA="${CUTTLELY_DATA_DIR'))
    assert.ok(block.includes('-ne 75') && block.includes('-ne 76'))
})

test('exit 75 starts a fresh inner copy; anything else ends the loop', () => {
    const root = fakeRoot(`
n=$(cat "$ROOT_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$ROOT_COUNT"
echo "run $n supervised=$CUTTLELY_SUPERVISED inner=$CUTTLELY_START_INNER leaked=\${LEAKED:-none}"
export LEAKED=yes
if [ "$n" -lt 3 ]; then exit 75; fi
exit 0
`)
    const result = spawnSync('bash', ['-c', outer(root)], {
        env: { PATH: process.env.PATH, ROOT_COUNT: path.join(root, 'count') },
        encoding: 'utf8'
    })
    assert.equal(result.status, 0)
    assert.match(result.stdout, /run 1 supervised=1 inner=1 leaked=none/)
    assert.match(result.stdout, /run 3 supervised=1 inner=1 leaked=none/)
    assert.equal(result.stdout.match(/Restarting Cuttlely to apply server settings\./g)?.length, 2)
    assert.doesNotMatch(result.stdout, /outer fell through/)
})

test('exit 76 (could not start with changed settings) starts again so safe boot can count it', () => {
    const root = fakeRoot(`
n=$(cat "$ROOT_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$ROOT_COUNT"
echo "run $n"
if [ "$n" -lt 3 ]; then exit 76; fi
exit 0
`)
    const result = spawnSync('bash', ['-c', outer(root)], {
        env: { PATH: process.env.PATH, ROOT_COUNT: path.join(root, 'count') },
        encoding: 'utf8'
    })
    assert.equal(result.status, 0)
    assert.match(result.stdout, /run 3/)
    assert.equal(result.stdout.match(/could not start with the saved server settings/g)?.length, 2)
    assert.doesNotMatch(result.stdout, /Restarting Cuttlely to apply/)
})

test('a failing start ends with its own status', () => {
    const root = fakeRoot('exit 3\n')
    const result = spawnSync('bash', ['-c', outer(root)], { env: { PATH: process.env.PATH }, encoding: 'utf8' })
    assert.equal(result.status, 3)
    assert.doesNotMatch(result.stdout, /Restarting/)
})

test('a stop signal reaches the inner copy and is never taken as a restart', async () => {
    const root = fakeRoot(`trap 'exit 75' TERM\necho ready\nwhile true; do sleep 0.1; done\n`)
    const child = spawn('bash', ['-c', outer(root)], { env: { PATH: process.env.PATH } })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    await new Promise((resolve) => {
        const check = setInterval(() => {
            if (out.includes('ready')) {
                clearInterval(check)
                resolve()
            }
        }, 50)
    })
    child.kill('SIGTERM')
    const code = await new Promise((resolve) => child.on('exit', (status) => resolve(status)))
    assert.equal(code, 75)
    assert.doesNotMatch(out, /Restarting/)
})

test('on stop, the inner copy waits for Cuttlely to finish open requests before it stops Hermes', () => {
    const from = script.indexOf('\ncleanup() {')
    const to = script.indexOf('\n}\n', from) + 3
    const cleanup = script.slice(from, to)
    assert.ok(from > 0 && cleanup.includes('wait "$CUTTLELY_PID"'))
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-stop-'))
    const log = path.join(dir, 'order.log')
    const result = spawnSync(
        'bash',
        [
            '-c',
            `set -euo pipefail
DATA=${JSON.stringify(dir)}
HERMES_STOP="$DATA/hermes-supervisor.stop"
WORKER_PIDS=()
HERMES_PID=12345
kill_hermes_pid() { [[ -f "$HERMES_STOP" ]] && echo hermes stopped >> ${JSON.stringify(log)}; }
# A stand-in for the server: on SIGTERM it takes a moment to finish its open requests, then exits.
bash -c 'trap "sleep 1; echo server drained >> ${log}; exit 0" TERM; while true; do sleep 0.1; done' &
CUTTLELY_PID=$!
sleep 0.3
${script.match(/stop_worker_pids\(\) \{[\s\S]*?\n\}/)[0]}
${cleanup}
cleanup
`
        ],
        { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 20000 }
    )
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['server drained', 'hermes stopped'])
})

function recoveryFixture(t, inner) {
    const dir = fakeRoot(inner)
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const server = path.join(dir, 'packages/server')
    fs.mkdirSync(path.join(server, 'bin'), { recursive: true })
    fs.mkdirSync(path.join(server, 'dist/settings'), { recursive: true })
    for (const name of ['coordinator-supervisor.cjs', 'run']) {
        fs.copyFileSync(path.join(ROOT, 'packages/server/bin', name), path.join(server, 'bin', name))
    }
    fs.writeFileSync(path.join(server, 'dist/settings/postgres-probe.js'), "require('fs').appendFileSync(process.env.LOG, 'probe\\n')")
    const preload = path.join(dir, 'clock.cjs')
    fs.writeFileSync(
        preload,
        `
        const fs = require('fs')
        require('node:timers/promises').setTimeout = async ms => fs.appendFileSync(process.env.LOG, ms + '\\n')
        if (process.argv[1].endsWith('/bin/run') && process.env.CUTTLELY_COORDINATOR_SUPERVISED) {
            fs.appendFileSync(process.env.LOG, process.argv[2] + '-' + (process.env.CUTTLELY_COORDINATOR_RECOVERY || 'first') + '\\n')
            process.exit(process.env.CUTTLELY_COORDINATOR_RECOVERY ? 19 : 77)
        }
    `
    )
    const env = { PATH: process.env.PATH, LOG: path.join(dir, 'events'), NODE_OPTIONS: '--require=' + preload, HOME: dir, TMPDIR: dir }
    return { dir, server, env, events: () => fs.readFileSync(env.LOG, 'utf8').trim().split('\n') }
}

test('77 backs off to 60 seconds and allows ten consecutive busy retries', (t) => {
    const { dir, env, events } = recoveryFixture(
        t,
        `
echo "boot-\${CUTTLELY_COORDINATOR_RECOVERY:-first}" >> "$LOG"
if [[ -n "\${CUTTLELY_COORDINATOR_BUSY_FILE:-}" ]]; then touch "$CUTTLELY_COORDINATOR_BUSY_FILE"; fi
exit 77`
    )
    const result = spawnSync('bash', ['-c', outer(dir)], { env, encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /after 10 retries/)
    assert.deepEqual(events(), [
        'boot-first',
        ...[2, 4, 8, 16, 32, 60, 60, 60, 60, 60, 60].flatMap((n) => [String(n * 1000), 'probe', 'boot-1'])
    ])
})

test('TERM interrupts the coordinator wait without a probe or another boot', async (t) => {
    const { dir, env, events } = recoveryFixture(t, 'echo boot >> "$LOG"; exit 77')
    delete env.NODE_OPTIONS
    const child = spawn('bash', ['-c', outer(dir)], { env })
    const finished = new Promise((resolve) => child.once('close', resolve))
    child.stderr.on('data', (chunk) => {
        if (chunk.includes('Checking PostgreSQL')) child.kill('SIGTERM')
    })
    assert.equal(await finished, 0)
    assert.deepEqual(events(), ['boot'])
})

for (const command of ['start', 'worker']) {
    test('direct PostgreSQL ' + command + ' retries 77 and preserves another exit', (t) => {
        const { server, env, events } = recoveryFixture(t, '')
        const result = spawnSync(process.execPath, [path.join(server, 'bin/run'), command], {
            env: { ...env, DATABASE_TYPE: 'postgres' },
            timeout: 10000,
            encoding: 'utf8'
        })
        assert.equal(result.status, 19, result.stderr)
        assert.deepEqual(events(), [command + '-first', '2000', 'probe', command + '-1'])
    })
}

for (const action of ['SIGTERM', 'SIGINT', 'Ctrl-C', 'SIGHUP', 'SIGQUIT', 'SIGKILL']) {
    const signal = action === 'Ctrl-C' ? 'SIGINT' : action
    const outcome = signal === 'SIGKILL' ? 'stops when the supervisor dies' : 'receives ' + action + ' once without restarting'
    test('direct PostgreSQL child ' + outcome, { skip: process.platform === 'win32' }, async (t) => {
        const { server, env, events } = recoveryFixture(t, '')
        delete env.NODE_OPTIONS
        // Run the real entry point with a stand-in that stays alive until stopped.
        fs.writeFileSync(
            path.join(server, 'bin/ensure-sqlite.cjs'),
            `
            exports.ensureSqliteFlag = () => {
                const record = value => require('fs').appendFileSync(process.env.LOG, value + '\\n')
                for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) {
                    process.on(signal, () => {
                        record(signal)
                        setTimeout(() => process.exit(77), 100)
                    })
                }
                setInterval(() => {}, 1000)
                record(process.pid)
                console.log('ready')
                return true
            }
        `
        )
        const supervisor = spawn(process.execPath, [path.join(server, 'bin/run'), 'start'], {
            env: { ...env, DATABASE_TYPE: 'postgres' },
            detached: true
        })
        const timeout = AbortSignal.timeout(5000)
        try {
            await once(supervisor.stdout, 'data', { signal: timeout })
            const closed = once(supervisor, 'close', { signal: timeout })
            // Ctrl-C goes to the foreground group. The other signals target only the supervisor.
            if (action === 'Ctrl-C') process.kill(-supervisor.pid, signal)
            else supervisor.kill(signal)
            // The inherited stdout pipe cannot close while the serving child is still alive.
            assert.deepEqual(await closed, signal === 'SIGKILL' ? [null, signal] : [77, null])
            assert.deepEqual(events().slice(1), signal === 'SIGKILL' ? [] : [signal])
        } finally {
            supervisor.kill('SIGKILL')
            if (!supervisor.stdout.destroyed && fs.existsSync(env.LOG)) {
                const pid = Number(events()[0])
                assert.ok(pid > 1)
                try {
                    process.kill(pid, 'SIGKILL')
                } catch (error) {
                    if (error.code !== 'ESRCH') throw error
                }
            }
        }
    })
}

// Node can report the file as passing even when a filter selects no tests.
const pendingTreeStops = new Set(['SIGTERM drain', 'SIGINT drain', 'SIGTERM force'])
if (process.env.CUTTLELY_TEST_REQUIRE_TREE_STOP === '1' && process.platform !== 'win32') {
    after(() => assert.equal(pendingTreeStops.size, 0, `Missing PostgreSQL tree stop tests: ${[...pendingTreeStops].join(', ')}`))
}

for (const [signal, parentFirst, force] of [
    ['SIGTERM', false, false],
    ['SIGINT', true, false],
    ['SIGTERM', true, true]
]) {
    const outcome = force ? 'a later stop forces exit' : 'the open response finishes'
    test(`direct PostgreSQL tree stop with ${signal}: ${outcome}`, { skip: process.platform === 'win32' }, async (t) => {
        const { dir, server, env, events } = recoveryFixture(t, '')
        delete env.NODE_OPTIONS
        // Keep the real entry point, command signal handlers and HTTP drain. No database is needed.
        fs.writeFileSync(
            path.join(server, 'bin/ensure-sqlite.cjs'),
            `
            const { BaseCommand } = require(process.env.DIST + '/commands/base')
            const { shutdownDrain } = require(process.env.DIST + '/settings/runs')
            const http = require('node:http')
            exports.ensureSqliteFlag = () => {
                const command = new BaseCommand([], { bin: 'cuttlely' })
                command.parse = async () => ({ flags: {} })
                const server = http.createServer((req, res) => {
                    res.writeHead(200, { 'X-Child': process.pid })
                    res.flushHeaders()
                    process.on(process.env.STOP, () => console.log('delivered'))
                    process.stdin.once('data', () => res.end('complete'))
                })
                command.stopProcess = async () => {
                    require('node:fs').appendFileSync(process.env.LOG, 'drain\\n')
                    await shutdownDrain(server, 10000)
                    await command.gracefullyExit()
                }
                command.init().then(() => {
                    server.listen(Number(process.env.PORT), '127.0.0.1', () => console.log(server.address().port))
                }).catch(error => { console.error(error); process.exit(1) })
                return true
            }
        `
        )
        const supervisor = spawn(process.execPath, [path.join(server, 'bin/run'), 'start'], {
            env: {
                ...env,
                DATABASE_TYPE: 'postgres',
                CUTTLELY_DATA_DIR: dir,
                LOG_PATH: dir,
                DIST: path.join(ROOT, 'packages/server/dist'),
                STOP: signal,
                PORT: process.env.CUTTLELY_TEST_STOP_PORT || '0'
            },
            detached: true,
            stdio: ['pipe', 'pipe', 'inherit']
        })
        const timeout = AbortSignal.timeout(15000)
        const closed = once(supervisor, 'close')
        const lines = createInterface({ input: supervisor.stdout, signal: timeout })[Symbol.asyncIterator]()
        try {
            const port = Number((await lines.next()).value)
            assert.ok(port > 0)
            const response = await fetch('http://127.0.0.1:' + port, { signal: timeout })
            const child = Number(response.headers.get('x-child'))
            assert.ok(child > 1)
            // Direct children lead their own group. Deliver to both groups in a known order so
            // the kernel cannot coalesce two pending signals and hide a duplicate forward.
            const groups = parentFirst ? [supervisor.pid, child] : [child, supervisor.pid]
            for (const pid of groups) {
                process.kill(-pid, signal)
                assert.equal((await lines.next()).value, 'delivered')
            }
            if (force) supervisor.kill(signal)
            else supervisor.stdin.end('finish')
            if (force) await assert.rejects(response.text())
            else assert.equal(await response.text(), 'complete')
            assert.deepEqual(await closed, [force ? 1 : 0, null])
            assert.deepEqual(events(), ['drain'])
            pendingTreeStops.delete(`${signal} ${force ? 'force' : 'drain'}`)
        } finally {
            supervisor.kill('SIGKILL')
            await closed
        }
    })
}

test('queue launcher replaces the worker and its health process after a successful probe', (t) => {
    const { dir, server, env, events } = recoveryFixture(t, '')
    const worker = path.join(dir, 'scripts/start-queue-worker.sh')
    fs.copyFileSync(path.join(ROOT, 'scripts/start-queue-worker.sh'), worker)
    fs.writeFileSync(path.join(dir, 'scripts/memory-target.mjs'), 'console.log(process.env.NODE_OPTIONS)')
    fs.mkdirSync(path.join(dir, 'docker/worker/healthcheck'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'docker/worker/healthcheck/healthcheck.js'), 'setInterval(() => {}, 1000)')
    fs.writeFileSync(path.join(server, 'bin/run'), 'process.exit(1)')
    const result = spawnSync('bash', [worker], { env, encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, 19, result.stderr)
    assert.deepEqual(events(), ['worker-first', '2000', 'probe', 'worker-1'])
})

test('a final PostgreSQL refusal stops recovery without another boot', (t) => {
    const { dir, env, server, events } = recoveryFixture(t, 'echo boot >> "$LOG"; exit 77')
    fs.writeFileSync(path.join(server, 'dist/settings/postgres-probe.js'), "process.stdout.write('final'); process.exitCode = 1")
    const result = spawnSync('bash', ['-c', outer(dir)], { env, encoding: 'utf8', timeout: 10000 })
    assert.equal(result.status, 1)
    assert.deepEqual(events(), ['boot', '2000'])
})

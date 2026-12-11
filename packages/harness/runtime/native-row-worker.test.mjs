import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { dataRows } from './native-data-rows.mjs'

test('the row worker requires its private pipe and keeps replies out of stdout and stderr', { skip: process.platform !== 'linux' }, () => {
    const worker = fileURLToPath(new URL('./managed-files/row_worker.py', import.meta.url))
    const data = 'synthetic private reply'
    const input = JSON.stringify({ action: 'clean_stdout', code: data }) + '\n'
    const run = (stdio) => spawnSync('/usr/bin/python3', ['-I', '-S', '-B', worker], { input, encoding: 'utf8', timeout: 5000, stdio })
    const isolated = run(['pipe', 'pipe', 'pipe', 'pipe'])
    assert.equal(isolated.status, 0, isolated.stderr)
    assert.equal(isolated.stdout, '')
    assert.equal(isolated.stderr, '')
    assert.equal(JSON.parse(isolated.output[3]).output, data)
    const noPipe = run(['pipe', 'pipe', 'pipe'])
    assert.equal(noPipe.status, 1)
    assert.equal(noPipe.stdout, '')
    assert.ok(!noPipe.stderr.includes(data))
})

function children() {
    // Only processes parented by this test's Node process and running the fixed row worker.
    // The per-thread "children" file is optional even when procfs is mounted.
    const parent = /^PPid:\s+(\d+)$/m
    const workers = []
    for (const entry of readdirSync('/proc')) {
        if (!/^\d+$/.test(entry)) continue
        try {
            const status = readFileSync('/proc/' + entry + '/status', 'utf8')
            if (Number(parent.exec(status)?.[1]) !== process.pid) continue
            const argv = readFileSync('/proc/' + entry + '/cmdline', 'utf8').split('\0')
            if (argv.some((arg) => arg.endsWith('/managed-files/row_worker.py'))) workers.push(Number(entry))
        } catch (error) {
            // Unrelated processes can exit during enumeration or have private proc entries.
            if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) throw error
        }
    }
    return workers
}
async function until(predicate) {
    for (let i = 0; i < 150; i++) {
        if (predicate()) return
        await delay(25)
    }
    assert.ok(predicate())
}
const call = (n, signal) => dataRows('run', 'v = [' + n + ']\nprint(sum(v))', signal)
test(
    'queued, cancelled and crashed calls respect the four-worker limit, retain deadlines and leave no idle processes',
    { skip: process.platform !== 'linux', timeout: 14000 },
    async () => {
        const ready = await Promise.all(Array.from({ length: 4 }, (_, i) => call(i)))
        assert.deepEqual(
            ready.map((x) => x.output),
            ['0\n', '1\n', '2\n', '3\n']
        )
        const original = children()
        assert.equal(original.length, 4)
        for (const pid of original) process.kill(pid, 'SIGSTOP')
        try {
            const controls = Array.from({ length: 68 }, () => new AbortController())
            const tasks = controls.map((c, i) => call(i, c.signal))
            const settled = Promise.allSettled(tasks)
            await assert.rejects(call(70), { code: 'busy' })
            controls[1].abort()
            controls[40].abort()
            await until(() => children().length === 3 || children().some((p) => !original.includes(p)))
            // Crash a separate active worker. The other jobs must still complete with their own answers.
            const active = children().filter((p) => original.includes(p))
            assert.equal(active.length, 3)
            process.kill(active[0], 'SIGKILL')
            for (const pid of active.slice(1)) process.kill(pid, 'SIGCONT')
            const results = await settled
            assert.equal(results.filter((r) => r.status === 'rejected').length, 3)
            for (const [i, r] of results.entries()) {
                if (i === 1 || i === 40) assert.equal(r.reason?.name, 'AbortError')
                else if (r.status === 'rejected') assert.equal(r.reason.code, 'workspace_unavailable')
                else assert.equal(r.value.output, i + '\n')
            }
            assert.ok(children().length <= 4)
            await call(8)
            for (const pid of children()) process.kill(pid, 'SIGSTOP')
            const before = performance.now()
            await assert.rejects(call(9), { code: 'workspace_unavailable' })
            assert.ok(performance.now() - before >= 2800)
            assert.equal((await call(10)).output, '10\n')
            await until(() => children().length === 0)
        } finally {
            for (const pid of children()) process.kill(pid, 'SIGKILL')
        }
    }
)

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import testTemp from '../../../scripts/test-temp.cjs'
import { openOfflinePython } from './native-offline-python.mjs'

const temporary = testTemp.activateTestTempScope()
const supervisor = fileURLToPath(new URL('./managed-files/offline_python_session.py', import.meta.url))
const supported = process.platform === 'linux' && existsSync('/usr/bin/python3') && existsSync('/proc/self/fd')
const required = process.env.CUTTLELY_TEST_BUNDLED_EXECUTOR_REQUIRED === '1' || (process.platform === 'linux' && Boolean(process.env.CI))
const workerTest = { skip: !supported && !required ? 'requires Linux, /usr/bin/python3 and procfs' : false }
if (required) assert.ok(supported, 'Required supervisor fixtures need Linux, /usr/bin/python3 and procfs')

// Exercise the real supervisor and kernel with fixed fixture source. Production
// confinement is separately required by the physical bundled-executor suite.
function session(t, files = {}) {
    const scope = testTemp.createTestTempScope(temporary.root)
    const child = spawn(
        '/usr/bin/python3',
        ['-I', '-B', '-c', 'import runpy,sys;runpy.run_path(sys.argv[1])["main"](workspace=sys.argv[2])', supervisor, scope.root],
        {
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
        }
    )
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const exited = once(child, 'exit')
    let stderr = '',
        count = 0,
        closed
    child.stderr.on('data', (data) => {
        stderr += data
    })
    const close = () =>
        (closed ??= (async () => {
            child.stdin.end()
            const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
            try {
                await exited
            } finally {
                clearTimeout(timer)
                scope.cleanup()
            }
        })())
    t.after(close)
    return {
        close,
        async execute(source, { language, timeoutMs } = {}) {
            const id = ++count
            child.stdin.write(JSON.stringify({ id, source, ...(language && { language, timeoutMs }), ...(id === 1 && { files }) }) + '\n')
            let timer
            try {
                const next = await Promise.race([
                    lines.next(),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(Error('Fixture cell timed out')), 5000)
                    })
                ])
                assert.equal(next.done, false, stderr)
                const reply = JSON.parse(next.value)
                assert.equal(reply.id, id)
                return reply
            } finally {
                clearTimeout(timer)
            }
        }
    }
}

test('the real supervisor registers a same-byte shell retry with empty stdout through Python', workerTest, async (t) => {
    const kernel = session(t)
    const python = openOfflinePython(
        { assertNativeAuthority() {} },
        { name: 'execution', codeExecution: true, fileAccess: true },
        {
            ready: () => true,
            granted: () => true,
            openSession: () => kernel
        }
    )
    t.after(() => python.close())
    assert.equal(
        JSON.parse(
            await python.execute('execute_code', {
                code: 'from pathlib import Path\nsaved_value=40\nPath("output/input.txt").write_text("2\\n")'
            })
        ).status,
        'success'
    )
    assert.equal(
        (await kernel.execute("printf 'value,2\\n' > output/result.csv; exit 7", { language: 'shell', timeoutMs: 1000 })).exitCode,
        7
    )
    assert.equal(
        python.generatedFiles().some((file) => file.name === 'result.csv'),
        false
    )
    const retried = await kernel.execute('cat output/input.txt | awk \'{print "value," $1}\' > output/result.csv', {
        language: 'shell',
        timeoutMs: 1000
    })
    assert.equal(retried.exitCode, 0)
    assert.equal(retried.stdout, '')
    const final = JSON.parse(
        await python.execute('execute_code', {
            code: 'print(saved_value+int(Path("output/result.csv").read_text().strip().split(",")[1]))'
        })
    )
    assert.equal(final.output, '42\n')
    const csv = python.generatedFiles().find((file) => file.name === 'result.csv')
    assert.ok(csv, 'A successful same-byte rewrite must register the actual CSV')
    assert.equal(Buffer.from(csv.base64, 'base64').toString(), 'value,2\n')
    assert.equal(csv.type, 'csv')
})

test('failed output is not approved by reads, metadata changes or writable open-close', workerTest, async (t) => {
    const kernel = session(t)
    const failed = await kernel.execute(
        'from pathlib import Path\nimport os\nPath("output/failed.csv").write_text("value,7\\n")\nraise ValueError("expected")'
    )
    assert.equal(failed.exitCode, 1)
    for (const source of [
        'pass',
        'print(Path("output/failed.csv").read_text())',
        'os.utime("output/failed.csv", None)',
        'os.chmod("output/failed.csv", 0o600)',
        'with open("output/failed.csv", "r+") as target: pass'
    ]) {
        const result = await kernel.execute(source)
        assert.equal(result.exitCode, 0, result.stderr)
        assert.deepEqual(result.files, {}, source)
    }
    const rewritten = await kernel.execute('Path("output/failed.csv").write_text("value,7\\n")')
    assert.equal(rewritten.exitCode, 0)
    assert.equal(Buffer.from(rewritten.files['output/failed.csv'], 'base64').toString(), 'value,7\n')
})

test('same-byte replacements, inode swaps, symlinks and hardlinks do not gain recovery approval', workerTest, async (t) => {
    const kernel = session(t)
    const failed = await kernel.execute(
        [
            'from pathlib import Path',
            'import os',
            'for name in ["atomic", "swap", "link", "hard"]: Path("output/"+name+".csv").write_text("value,7\\n")',
            'raise ValueError("expected")'
        ].join('\n')
    )
    assert.equal(failed.exitCode, 1)
    for (const source of [
        'Path("replacement.csv").write_text("value,7\\n"); os.replace("replacement.csv", "output/atomic.csv")',
        [
            'os.rename("output/swap.csv", "saved.csv")',
            'Path("output/swap.csv").write_text("substitute")',
            'os.unlink("output/swap.csv"); os.rename("saved.csv", "output/swap.csv")'
        ].join('\n'),
        'os.rename("output/link.csv", "target.csv"); os.symlink("../target.csv", "output/link.csv")',
        'os.link("output/hard.csv", "output/alias.csv")'
    ]) {
        const result = await kernel.execute(source)
        assert.equal(result.exitCode, 0, result.stderr)
        assert.deepEqual(result.files, {}, source)
    }
    assert.deepEqual((await kernel.execute('pass')).files, {}, 'Fresh observers do not retain replacement events')
})

test('approved bytes survive no-ops, while a failed overwrite removes the current artifact', workerTest, async (t) => {
    const kernel = session(t)
    const approved = await kernel.execute('from pathlib import Path\nPath("output/approved.csv").write_text("value,3\\n")')
    assert.equal(approved.exitCode, 0)
    assert.deepEqual((await kernel.execute('pass')).files, approved.files)
    const failed = await kernel.execute('Path("output/approved.csv").write_text("value,9\\n")\nraise ValueError("expected")')
    assert.equal(failed.exitCode, 1)
    assert.deepEqual(failed.files, {})
    assert.deepEqual((await kernel.execute('pass')).files, {})
})

test('the real inode observer fails closed on overflow, malformed events, lost watches and unavailable facilities', workerTest, (t) => {
    const scope = testTemp.createTestTempScope(temporary.root)
    t.after(scope.cleanup)
    const source = `
import ctypes, importlib.util, os, struct, sys
from pathlib import Path
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("supervisor", sys.argv[1])
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
os.chdir(sys.argv[2]); os.mkdir("output")
Path("output/retry.csv").write_text("value,4\\n")
before = {}; worker.output_files(before)
initial_fds = len(os.listdir("/proc/self/fd"))
with worker.OutputWrites(before) as observer:
    assert observer.healthy
    watch = next(wd for wd,name in observer.watches.items() if name)
    Path("output/retry.csv").write_text("value,4\\n")
    after = {}; worker.output_files(after)
    assert observer.rewritten(after) == {"output/retry.csv"}
    invalid = [
        struct.pack("iIII", -1, 0x4000, 0, 0),  # queue overflow
        b"truncated", struct.pack("iIII", watch, 2, 0, 16),
        struct.pack("iIII", watch+1000, 2, 0, 0),
        struct.pack("iIII", watch, 0x8000, 0, 0),  # ignored/lost
        struct.pack("iIII", watch, 4, 0, 0),  # metadata is not a write
        struct.pack("iIII", watch, 8, 0, 0),  # writable close is not a write
        b""
    ]
    for packet in invalid:
        with patch.object(worker.os, "read", return_value=packet) as read:
            assert observer.rewritten(after) == set()
            assert read.call_count == 1
    event = struct.pack("iIII", watch, 2, 0, 0)
    with patch.object(worker.os, "read", return_value=event*256) as read:
        assert observer.rewritten(after) == set()
        assert read.call_count <= 5
    library = ctypes.CDLL(None)
    assert library.inotify_rm_watch(observer.fd, watch) == 0
    assert observer.rewritten(after) == set()
with patch.object(worker.ctypes, "CDLL", side_effect=OSError("unavailable")):
    with worker.OutputWrites(before) as observer:
        assert not observer.healthy
        assert observer.rewritten(before) == set()
with worker.OutputWrites(before) as observer:
    os.rename("output", "old-output"); os.mkdir("output")
    Path("output/retry.csv").write_text("value,4\\n")
    after = {}; worker.output_files(after)
    assert observer.rewritten(after) == set()
assert len(os.listdir("/proc/self/fd")) == initial_fds
print("observer-fail-closed")
`
    assert.equal(
        execFileSync('/usr/bin/python3', ['-I', '-B', '-c', source, supervisor, scope.root], {
            encoding: 'utf8',
            timeout: 5000,
            env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
        }).trim(),
        'observer-fail-closed'
    )
})

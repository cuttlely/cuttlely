// The entrypoint's bundled executor startup: a restart in place keeps the container's writable layer, so the last
// run's socket can still be on disk (#651), and one-off commands own standard output (#650).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const script = fs.readFileSync(path.join(ROOT, 'scripts', 'render-entrypoint.sh'), 'utf8')
const start = script.indexOf('        # Native executor startup.')
const end = script.indexOf('        # End native executor startup.', start)
// The test runs as an ordinary user, so the broker gets this uid instead of the node user's.
const block = script.slice(start, end).replace('"$(id -u node)"', '"$(id -u)"')

const directories = []
const children = []
after(() => {
    for (const child of children) child.kill('SIGKILL')
    for (const directory of directories) fs.rmSync(directory, { recursive: true, force: true })
})

// Stand-ins for executor_broker.py and executor_probe.py with the same arguments, lock and socket names.
const FAKE_BROKER = String.raw`import fcntl, os, socket, sys, time
# Same argument contract as the real broker: assets, state, application uid, serving pid.
if len(sys.argv) != 5:
    sys.exit(125)
state, uid, parent = sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
if parent != os.getppid():
    sys.exit(125)
lock = os.open(state + ".lock", os.O_CREAT | os.O_RDWR, 0o600)
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(125)
# The real broker removes old state and runs its self-test before it binds.
time.sleep(0.3)
server = socket.socket(socket.AF_UNIX)
server.bind(state + ".sock")
server.listen(4)
while True:
    client, _ = server.accept()
    client.sendall(b"ready\n")
    client.close()
`
const FAKE_PROBE = String.raw`import socket, sys
try:
    with socket.socket(socket.AF_UNIX) as client:
        client.connect(sys.argv[1])
        assert client.recv(16) == b"ready\n"
except OSError as error:
    print("Bundled executor startup failure probe_transport errno=%d" % error.errno, file=sys.stderr)
    sys.exit(125)
`

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-entrypoint-'))
    directories.push(root)
    fs.mkdirSync(path.join(root, 'managed'))
    fs.writeFileSync(path.join(root, 'managed', 'executor_broker.py'), FAKE_BROKER)
    fs.writeFileSync(path.join(root, 'managed', 'executor_probe.py'), FAKE_PROBE)
    return { root, state: path.join(root, 'executor-state'), socket: path.join(root, 'executor-state.sock') }
}

// Leaves a socket file nobody listens on, the way a SIGKILLed broker does.
function staleSocket(file) {
    const result = spawnSync('python3', [
        '-c',
        'import os, socket, sys\ns = socket.socket(socket.AF_UNIX)\ns.bind(sys.argv[1])\nos._exit(0)',
        file
    ])
    assert.equal(result.status, 0, String(result.stderr))
    assert.ok(fs.statSync(file).isSocket())
}

function bringUp({ root, state }) {
    const harness = [
        'set -euo pipefail',
        'executor_scripts=' + JSON.stringify(path.join(root, 'managed')),
        'executor_assets=' + JSON.stringify(path.join(root, 'assets')),
        'executor_state=' + JSON.stringify(state),
        'export CUTTLELY_NATIVE_EXECUTOR_SOCKET="$executor_state.sock"',
        block,
        // Stands in for exec setpriv ... hash-password: the command's own output.
        "echo 'scrypt$16384$8$1$c2FsdA$aGFzaA'",
        'kill "$executor_pid" 2>/dev/null || true'
    ].join('\n')
    return spawnSync('bash', ['-c', harness], { encoding: 'utf8', timeout: 20000 })
}

test('the startup block is in the root branch of the entrypoint', () => {
    assert.ok(start > 0 && end > start)
    assert.ok(block.includes('executor_broker.py') && block.includes('executor_probe.py'))
    assert.ok(script.indexOf('# End native executor startup.') < script.indexOf('exec setpriv'))
})

test('a stale socket from an earlier run does not fail the next start (#651)', () => {
    const paths = fixture()
    staleSocket(paths.socket)
    const result = bringUp(paths)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.doesNotMatch(result.stderr, /startup failure|could not start/)
    assert.match(result.stderr, /Bundled Python and shell execution is ready\./)
})

test('a socket that a live broker still holds the lock for is left in place', async () => {
    const paths = fixture()
    const live = spawn('python3', ['-c', FAKE_BROKER, 'assets', paths.state, String(process.getuid()), String(process.pid)], {
        stdio: 'ignore'
    })
    children.push(live)
    for (let i = 0; i < 100 && !fs.existsSync(paths.socket); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    const inode = fs.statSync(paths.socket).ino
    const result = bringUp(paths)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(fs.statSync(paths.socket).ino, inode)
    live.kill('SIGKILL')
})

test('a path that is not a socket is not removed', () => {
    const paths = fixture()
    fs.writeFileSync(paths.socket, 'not a socket')
    const result = bringUp(paths)
    assert.notEqual(result.status, 0)
    assert.equal(fs.readFileSync(paths.socket, 'utf8'), 'not a socket')
    assert.match(result.stderr, /could not start/)
})

test('startup writes nothing to standard output, so hash-password > owner.hash holds only the hash (#650)', () => {
    const result = bringUp(fixture())
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(result.stdout, 'scrypt$16384$8$1$c2FsdA$aGFzaA\n')
    assert.match(result.stdout, /^scrypt\$[^\n]+\n$/)
    for (const line of script.split('\n')) {
        if (/^\s*(echo|printf)\b/.test(line)) assert.match(line, />&2\s*$/, line)
    }
})

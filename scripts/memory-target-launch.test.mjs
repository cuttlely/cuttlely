import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('runtime images and Compose leave heap sizing to startup; builds keep their own heap', () => {
    for (const file of ['Dockerfile', 'docker/worker/Dockerfile']) {
        const stages = read(file)
            .split(/^FROM /m)
            .slice(1)
        assert.match(stages[0], /ENV NODE_OPTIONS=--max-old-space-size=8192/)
        assert.match(stages.at(-1), /^node:24-trixie-slim\n/)
        assert.doesNotMatch(stages.at(-1), /ENV NODE_OPTIONS=--max-old-space-size=/)
    }
    for (const file of ['docker-compose.yml', 'docker/docker-compose.yml']) {
        assert.doesNotMatch(read(file), /NODE_OPTIONS.*--max-old-space-size=/)
    }
    assert.match(read('render.yaml'), /key: NODE_OPTIONS\s+value: --max-old-space-size=4096/)
})

// Execute the real shell blocks and launch commands with a disposable server, without a built application or Docker.
const start = read('scripts/start-cuttlely.sh')
const setup = start.slice(start.indexOf('SETTINGS_ENV_CLI='), start.indexOf('# Terminal caps'))
const serverLaunch = start.split('\n').find((line) => line.includes('"${NODE_CMD[@]}" ./run start &'))
const workerSupervisor = start.match(/supervise_harness_worker\(\) \{[\s\S]*?\n\}/)[0]
const root = path.resolve(new URL('../', import.meta.url).pathname)

function fixture() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-memory-launch-'))
    for (const folder of ['scripts', 'packages/server/bin', 'packages/server/dist/settings', 'docker/worker/healthcheck']) {
        fs.mkdirSync(path.join(dir, folder), { recursive: true })
    }
    fs.copyFileSync(path.join(root, 'scripts/memory-target.mjs'), path.join(dir, 'scripts/memory-target.mjs'))
    const supervisor = 'packages/server/bin/coordinator-supervisor.cjs'
    fs.copyFileSync(path.join(root, supervisor), path.join(dir, supervisor))
    fs.copyFileSync(path.join(root, 'scripts/start-queue-worker.sh'), path.join(dir, 'scripts/start-queue-worker.sh'))
    fs.writeFileSync(
        path.join(dir, 'packages/server/dist/settings/env-cli.js'),
        `
        if (process.env.NODE_OPTIONS !== process.env.EXPECT_HOST) process.exit(10)
        if (process.argv[2] !== process.env.EXPECT_LOADER_MODE) process.exit(12)
        process.stdout.write('CUTTLELY_MEMORY_TARGET_MB=' + process.env.SAVED_TARGET + '\0')
    `
    )
    fs.writeFileSync(
        path.join(dir, 'packages/server/bin/run'),
        `
        const fs = require('node:fs')
        console.log(JSON.stringify({ command: process.argv[2], options: process.env.NODE_OPTIONS }))
        if (process.env.STOP_FILE) fs.writeFileSync(process.env.STOP_FILE, '')
    `
    )
    fs.mkdirSync(path.join(dir, 'packages/harness'))
    // The Native worker is ESM; this fake records the same process environment.
    fs.writeFileSync(
        path.join(dir, 'packages/harness/worker.mjs'),
        `
        import fs from 'node:fs'
        console.log(JSON.stringify({ command: 'harness-worker', options: process.env.NODE_OPTIONS }))
        fs.writeFileSync(process.env.STOP_FILE, '')
    `
    )
    fs.writeFileSync(path.join(dir, 'docker/worker/healthcheck/healthcheck.js'), 'setInterval(() => {}, 1000)')
    return dir
}

function run(body, options = {}) {
    const dir = fixture()
    try {
        if (options.crash) fs.writeFileSync(path.join(dir, 'scripts/memory-target.mjs'), 'throw new Error("synthetic helper failure")')
        if (options.loaderFailure) fs.writeFileSync(path.join(dir, 'packages/server/dist/settings/env-cli.js'), 'process.exit(3)')
        return spawnSync('bash', ['-c', 'set -euo pipefail\n' + body], {
            cwd: dir,
            env: {
                PATH: process.env.PATH,
                ROOT: dir,
                HOME: dir,
                DATABASE_PATH: path.join(dir, 'data'),
                CUTTLELY_DATA_DIR: dir,
                EXPECT_HOST: options.host ?? '--enable-source-maps',
                NODE_OPTIONS: options.host ?? '--enable-source-maps',
                SAVED_TARGET: options.target ?? '512',
                EXPECT_LOADER_MODE: body.includes('start-queue-worker.sh') ? 'worker' : 'start',
                STOP_FILE: path.join(dir, 'stop'),
                NODE_BIN: process.execPath
            },
            encoding: 'utf8',
            timeout: 10000
        })
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
}

function servingBody() {
    assert.ok(serverLaunch, 'the real server launch must be present')
    return `
${setup}
# Helper probes retain host options even after heap selection.
"$NODE_BIN" -e 'if (process.env.NODE_OPTIONS !== process.env.EXPECT_HOST) process.exit(11)'
NODE_CMD=("$NODE_BIN")
cd "$ROOT/packages/server/bin"
${serverLaunch}
wait "$!"
`
}

test('startup loads the saved setting before computing the server heap, without changing helper options', () => {
    const result = run(servingBody())
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), { command: 'start', options: '--enable-source-maps --max-old-space-size=512' })
    assert.equal(result.stderr.match(/^Cuttlely heap:/gm)?.length, 1)
    assert.match(result.stderr, /512 MB \(setting,/)
})

test('startup preserves a host heap byte for byte and logs its precedence', () => {
    const host = '--enable-source-maps --max-old-space-size=768'
    const result = run(servingBody(), { host })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).options, host)
    assert.equal(result.stderr, 'Cuttlely heap: 768 MB (host, NODE_OPTIONS wins)\n')
})

test('a crashed helper does not fail server startup and leaves host options unchanged', () => {
    const result = run(servingBody(), { crash: true })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).options, '--enable-source-maps')
    assert.match(result.stderr, /Warning: Cuttlely heap helper failed.*unchanged/)
})

test('a fresh startup calculates a changed saved target instead of treating the previous heap as host-set', () => {
    const result = run(servingBody() + '\nSAVED_TARGET=768\n' + servingBody())
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(
        result.stdout
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line).options),
        ['--enable-source-maps --max-old-space-size=512', '--enable-source-maps --max-old-space-size=768']
    )
})

test('external harness workers receive the same selected heap without affecting helper options', () => {
    const result = run(`${setup}
NODE_CMD=("$NODE_BIN")
HERMES_STOP="$STOP_FILE"
${workerSupervisor}
supervise_harness_worker
`)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), { command: 'harness-worker', options: '--enable-source-maps --max-old-space-size=512' })
})

for (const host of ['--enable-source-maps', '--max-old-space-size=768']) {
    test(`the queue-worker image loads saved targets and respects host options: ${host}`, () => {
        const result = run('bash "$ROOT/scripts/start-queue-worker.sh"', { host })
        assert.equal(result.status, 0, result.stderr)
        assert.deepEqual(JSON.parse(result.stdout), {
            command: 'worker',
            options: host.includes('max-old') ? host : host + ' --max-old-space-size=512'
        })
        assert.equal(result.stderr.match(/^Cuttlely heap:/gm)?.length, 1)
    })
}

test('queue worker heap helper failure is nonfatal', () => {
    const result = run('bash "$ROOT/scripts/start-queue-worker.sh"', { crash: true })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).options, '--enable-source-maps')
    assert.match(result.stderr, /Warning: Cuttlely heap helper failed/)
})

test('queue workers retain fatal settings-loader failures', () => {
    const result = run('bash "$ROOT/scripts/start-queue-worker.sh"', { loaderFailure: true })
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stdout, '')
})

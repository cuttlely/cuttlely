import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DEFAULT_QUESTION_COUNT, DEFAULT_SERVER, DEFAULT_TIMEOUT_SECONDS, selectVerdict, summaryText } from '../lib/check.js'
import {
    CONTAINER_NAME,
    DATA_DIR,
    DEFAULT_PORT,
    IMAGE,
    INSTALL_DOCS,
    UsageError,
    VERSION,
    VOLUME_NAME,
    commandFailureCode,
    httpHealthFetch,
    waitForHealth,
    containerRunArgs,
    main,
    parseArgs,
    publicUrl
} from '../lib/cli.js'

// The published CLI is self-contained, so its test fixtures use only Node APIs.
const temporaryDirectories = new Set()
function temporaryDirectory(prefix) {
    const directory = mkdtempSync(join(tmpdir(), prefix))
    temporaryDirectories.add(directory)
    return directory
}
function cleanupTemporaryDirectories() {
    for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true })
    temporaryDirectories.clear()
}
after(() => {
    cleanupTemporaryDirectories()
    process.removeListener('exit', cleanupTemporaryDirectories)
})
process.once('exit', cleanupTemporaryDirectories)

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function capture() {
    const out = []
    const err = []
    return {
        out: (line) => out.push(line),
        err: (line) => err.push(line),
        text: () => out.join('\n'),
        errors: () => err.join('\n')
    }
}

function scriptedDocker(steps) {
    const calls = []
    const docker = async (args, opts = {}) => {
        calls.push({ args, opts })
        const next = steps.shift()
        if (!next) throw new Error(`unexpected docker ${args.join(' ')}`)
        return typeof next === 'function' ? next(args, opts) : next
    }
    return { docker, calls }
}

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', error: null })
const missing = () => ({
    code: 127,
    stdout: '',
    stderr: '',
    error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' })
})
const down = () => ({ code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon', error: null })
const absent = () => ({ code: 1, stdout: '', stderr: 'Error: No such object: cuttlely', error: null })

function inspectLine({ status = 'running', image = `${IMAGE}:${VERSION}`, imageId = 'sha256:abc', port = DEFAULT_PORT } = {}) {
    return ok(`${status}|${image}|${imageId}|${port}/tcp `)
}

function readyFetch(urls) {
    return async (url, init) => {
        urls.push({ url, init })
        return { ok: true, text: async () => 'pong' }
    }
}

test('package metadata is publishable and has no runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    assert.equal(pkg.name, 'cuttlely')
    // pnpm release bumps this with the product version, so the test reads it instead of pinning one.
    assert.match(pkg.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)
    assert.equal(pkg.license, 'Apache-2.0')
    assert.equal(pkg.homepage, 'https://cuttlely.com')
    assert.equal(pkg.private, undefined)
    assert.equal(pkg.publishConfig.access, 'public')
    assert.equal(pkg.engines.node, '>=20')
    assert.equal(pkg.bin.cuttlely, 'bin/cuttlely.js')
    assert.equal(pkg.repository.directory, 'packages/cli')
    assert.deepEqual(pkg.files, ['bin', 'lib', 'schemas', 'README.md', 'AGENTS.md', 'LICENSE'])
    assert.equal(pkg.dependencies, undefined)
    assert.equal(VERSION, pkg.version)
})

// The JSON Schema dialect is a literal identifier. Loading projects stays offline.
const schemaDialect = (file, url) =>
    file.replaceAll('\\', '/').startsWith('lib/project/') && url === 'https://json-schema.org/draft/2020-12/schema'

test('the launcher imports only Node and makes no telemetry call', () => {
    const files = [
        'bin/cuttlely.js',
        ...readdirSync(join(ROOT, 'lib'), { recursive: true })
            .filter((name) => name.endsWith('.js'))
            .map((name) => `lib/${name}`)
    ]
    for (const file of files) {
        const text = readFileSync(join(ROOT, file), 'utf8')
        for (const line of text.split('\n')) {
            const imported = line.match(/from ['"]([^'"]+)['"]/)
            if (imported) assert.ok(imported[1].startsWith('node:') || imported[1].startsWith('.'), `${file}: ${line}`)
        }
        assert.doesNotMatch(text, /telemetry|analytics|sentry|posthog|googletagmanager/i)
        const urls = text.match(/https?:\/\/[^\s"'`]+/g) || []
        for (const url of urls) {
            assert.ok(
                url.startsWith(INSTALL_DOCS) ||
                    schemaDialect(file, url) ||
                    url.startsWith('http://127.0.0.1:') ||
                    url.startsWith('http://localhost:'),
                `${file} has ${url}`
            )
        }
    }
})

test('the default image tag is this package version', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    assert.equal(VERSION, pkg.version)
    assert.equal(parseArgs(['start']).tag, pkg.version)
    assert.equal(parseArgs(['upgrade']).tag, pkg.version)
    assert.equal(`${IMAGE}:${parseArgs(['start']).tag}`, `${IMAGE}:${pkg.version}`)
})

test('--help and --version', async () => {
    const help = capture()
    assert.equal(await main(['--help'], help), 0)
    assert.match(help.text(), /cuttlely start/)
    assert.match(help.text(), /existing legacy key/)
    assert.match(help.text(), /cuttlely stop/)
    assert.match(help.text(), /cuttlely status/)
    assert.match(help.text(), /cuttlely logs/)
    assert.match(help.text(), /cuttlely upgrade/)
    assert.match(help.text(), new RegExp(IMAGE))
    assert.match(help.text(), new RegExp(INSTALL_DOCS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

    const version = capture()
    assert.equal(await main(['--version'], version), 0)
    assert.equal(version.text(), JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version)

    const none = capture()
    assert.equal(await main([], none), 0)
    assert.match(none.text(), /Usage:/)
})

test('unknown command and a bad port fail before Docker', async () => {
    const unknown = capture()
    const docker = scriptedDocker([])
    assert.equal(await main(['fly'], { ...unknown, docker: docker.docker }), 1)
    assert.match(unknown.errors(), /Unknown command fly/)
    assert.equal(docker.calls.length, 0)

    const port = capture()
    assert.equal(await main(['start', '--port', '0'], port), 1)
    assert.match(port.errors(), /Port must be a number/)
    assert.equal(parseArgs(['start', '--tag', 'latest']).tag, 'latest')
    assert.throws(() => parseArgs(['start', '--tag', 'ghcr.io/other/cuttlely']), UsageError)
})

test('a missing Docker install points at the install guide', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([missing()])
    assert.equal(await main(['start'], { ...io, docker }), 1)
    assert.match(io.errors(), /Docker is not installed/)
    assert.match(io.errors(), new RegExp(INSTALL_DOCS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].args, ['info', '--format', '{{.ServerVersion}}'])
})

test('Docker installed but not running points at the install guide', async () => {
    const io = capture()
    const { docker } = scriptedDocker([down()])
    assert.equal(await main(['status'], { ...io, docker }), 1)
    assert.match(io.errors(), /Docker is installed, but it is not running/)
    assert.match(io.errors(), /Cannot connect to the Docker daemon/)
    assert.match(io.errors(), /docs\/how-to\/docker\.md/)
})

test('start pulls the version tag, publishes the README port, and opens the browser', async () => {
    const io = capture()
    const opened = []
    const fetched = []
    const { docker, calls } = scriptedDocker([ok('26.0.0\n'), ok(''), ok('sha256:abc\n'), absent(), ok('container-id\n')])
    const code = await main(['start'], {
        ...io,
        docker,
        fetch: readyFetch(fetched),
        open: (url) => opened.push(url),
        sleep: async () => {}
    })
    assert.equal(code, 0)
    assert.deepEqual(
        calls.map((call) => call.args[0]),
        ['info', 'pull', 'image', 'inspect', 'run']
    )
    assert.deepEqual(calls[1].args, ['pull', `${IMAGE}:${VERSION}`])
    assert.equal(calls[1].opts.stdio, 'inherit')
    assert.deepEqual(calls[4].args, containerRunArgs({ image: `${IMAGE}:${VERSION}`, port: DEFAULT_PORT, envFile: null }))
    assert.equal(calls[4].args.at(-1), `${IMAGE}:${VERSION}`)
    assert.ok(calls[4].args.includes(`${VOLUME_NAME}:${DATA_DIR}`))
    assert.ok(calls[4].args.includes(`${DEFAULT_PORT}:${DEFAULT_PORT}`))
    assert.ok(calls[4].args.includes('CUTTLELY_INSTALL=docker'))
    assert.equal(
        calls[4].args.some((arg) => arg.startsWith('NODE_OPTIONS=')),
        false
    )
    assert.equal(fetched.length, 1)
    assert.match(calls[4].args[calls[4].args.indexOf('--health-cmd') + 1], /\/ping\/live"/)
    assert.match(io.text(), /setup link.*npx cuttlely logs/)
    assert.equal(fetched[0].url, `http://127.0.0.1:${DEFAULT_PORT}/api/v1/ping`)
    assert.equal(fetched[0].init.redirect, 'manual')
    assert.ok(fetched[0].init.signal instanceof AbortSignal)
    assert.deepEqual(opened, [publicUrl(DEFAULT_PORT)])
    assert.match(io.text(), /Cuttlely is ready\. Open http:\/\/localhost:43117/)
})

test('start honors --tag, --port, --env-file and --no-open', async () => {
    const dir = temporaryDirectory('cuttlely-cli-')
    const envFile = join(dir, 'cuttlely.env')
    writeFileSync(envFile, 'CUTTLELY_ANALYST=auto\n')
    const io = capture()
    const opened = []
    const { docker, calls } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:def\n'), absent(), ok('')])
    const code = await main(['start', '--tag', '9.9.9', '--port', '8080', '--env-file', envFile, '--no-open'], {
        ...io,
        docker,
        fetch: readyFetch([]),
        open: (url) => opened.push(url),
        sleep: async () => {}
    })
    assert.equal(code, 0)
    assert.equal(opened.length, 0)
    const run = calls.find((call) => call.args[0] === 'run').args
    assert.equal(run.at(-3), '--env-file')
    assert.equal(run.at(-2), envFile)
    assert.equal(run.at(-1), `${IMAGE}:9.9.9`)
    assert.ok(run.includes(envFile))
    assert.ok(run.includes('8080:8080'))
    assert.ok(run.includes('PORT=8080'))
    assert.match(io.text(), /Open http:\/\/localhost:8080/)
})

test('start leaves a matching running container in place', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:abc\n'), inspectLine()])
    const code = await main(['start', '--no-open'], { ...io, docker, fetch: readyFetch([]), sleep: async () => {} })
    assert.equal(code, 0)
    assert.equal(
        calls.some((call) => call.args[0] === 'run'),
        false
    )
    assert.match(io.text(), /already running/)
})

test('start replaces a container when the pulled image id changed', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([
        ok('26\n'),
        ok(''),
        ok('sha256:new\n'),
        inspectLine({ imageId: 'sha256:old' }),
        ok(''),
        ok(''),
        ok('')
    ])
    assert.equal(await main(['start', '--no-open'], { ...io, docker, fetch: readyFetch([]), sleep: async () => {} }), 0)
    assert.deepEqual(
        calls.map((call) => call.args[0]),
        ['info', 'pull', 'image', 'inspect', 'stop', 'rm', 'run']
    )
    assert.deepEqual(calls[4].args, ['stop', '-t', '35', CONTAINER_NAME])
})

test('start after stop starts the same stopped container, so its stored settings and the image entrypoint carry the restart (#651)', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:abc\n'), inspectLine({ status: 'exited' }), ok('')])
    assert.equal(await main(['start', '--no-open'], { ...io, docker, fetch: readyFetch([]), sleep: async () => {} }), 0)
    assert.deepEqual(
        calls.map((call) => call.args[0]),
        ['info', 'pull', 'image', 'inspect', 'start']
    )
    assert.deepEqual(calls[4].args, ['start', CONTAINER_NAME])
    assert.match(io.text(), /Cuttlely is ready/)
})

test('a missing env file fails before Docker pulls', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([ok('26\n')])
    assert.equal(await main(['start', '--env-file', '/no/such/cuttlely.env'], { ...io, docker }), 1)
    assert.match(io.errors(), /Env file not found/)
    assert.equal(calls.length, 1)
})

test('stop, status and logs', async () => {
    const stopped = capture()
    const stopDocker = scriptedDocker([ok('26\n'), inspectLine(), ok('')])
    assert.equal(await main(['stop'], { ...stopped, docker: stopDocker.docker }), 0)
    assert.deepEqual(stopDocker.calls[2].args, ['stop', '-t', '35', CONTAINER_NAME])
    assert.match(stopped.text(), /Stopped Cuttlely/)

    const idle = capture()
    const idleDocker = scriptedDocker([ok('26\n'), absent()])
    assert.equal(await main(['stop'], { ...idle, docker: idleDocker.docker }), 0)
    assert.match(idle.text(), /not running/)

    const state = capture()
    const statusDocker = scriptedDocker([ok('26\n'), inspectLine({ port: 8080 })])
    assert.equal(await main(['status'], { ...state, docker: statusDocker.docker }), 0)
    assert.match(state.text(), /status: running/)
    assert.match(state.text(), /url: http:\/\/localhost:8080/)
    assert.match(state.text(), new RegExp(VOLUME_NAME))

    const logged = capture()
    const logsDocker = scriptedDocker([ok('26\n'), inspectLine(), ok('boot line\n')])
    assert.equal(await main(['logs'], { ...logged, docker: logsDocker.docker }), 0)
    assert.deepEqual(logsDocker.calls[2].args, ['logs', CONTAINER_NAME])
    assert.match(logged.text(), /boot line/)

    const follow = capture()
    const followDocker = scriptedDocker([ok('26\n'), inspectLine(), ok('')])
    assert.equal(await main(['logs', '--follow'], { ...follow, docker: followDocker.docker }), 0)
    assert.deepEqual(followDocker.calls[2].args, ['logs', '-f', CONTAINER_NAME])
    assert.equal(followDocker.calls[2].opts.stdio, 'inherit')
})

test('upgrade pulls and restarts even when the same image is running', async () => {
    const io = capture()
    const { docker, calls } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:abc\n'), inspectLine(), ok(''), ok(''), ok('')])
    assert.equal(await main(['upgrade', '--no-open'], { ...io, docker, fetch: readyFetch([]), sleep: async () => {} }), 0)
    assert.deepEqual(
        calls.map((call) => call.args[0]),
        ['info', 'pull', 'image', 'inspect', 'stop', 'rm', 'run']
    )
    assert.match(io.text(), /Cuttlely is ready/)
})

test('health waits through a starting response, then times out and points at the logs', async () => {
    const io = capture()
    let tries = 0
    const { docker } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:abc\n'), absent(), ok('')])
    let clock = 0
    const code = await main(['start', '--no-open'], {
        ...io,
        docker,
        healthTimeoutMs: 1500,
        now: () => clock,
        sleep: async () => {
            clock += 1000
        },
        fetch: async () => {
            tries += 1
            return { ok: false, text: async () => '{"status":"starting"}' }
        }
    })
    assert.equal(code, 1)
    assert.ok(tries >= 2)
    assert.doesNotMatch(io.errors(), /still starting/)
    assert.match(io.errors(), /Check the logs to see why: npx cuttlely logs\./)
    assert.match(io.errors(), /Then open http:\/\/localhost:\d+ once it answers\./)
})

test('a taken port is reported without opening the browser', async () => {
    const io = capture()
    const opened = []
    const { docker } = scriptedDocker([
        ok('26\n'),
        ok(''),
        ok('sha256:abc\n'),
        absent(),
        { code: 1, stdout: '', stderr: 'Bind for 0.0.0.0:43117 failed: port is already allocated\n', error: null }
    ])
    assert.equal(await main(['start'], { ...io, docker, open: (url) => opened.push(url) }), 1)
    assert.match(io.errors(), /Port 43117 is in use/)
    assert.equal(opened.length, 0)
})

const REPO = join(ROOT, '..', '..')
const KEY = 'test-key'

function checkBody(overrides = {}) {
    return {
        id: 'check-1',
        status: 'done',
        stopReason: null,
        error: null,
        total: 1,
        completed: 1,
        draftChanged: false,
        liveEmpty: false,
        summary: { ran: 1, same: 1, changed: 0, errors: 0, liveTokens: 10, draftTokens: 11, liveMedianMs: 100, draftMedianMs: 90 },
        cases: [
            {
                question: 'What time do you open on Saturday?',
                live: { text: 'We open at 8 AM on Saturdays.', error: null, tokens: 10, ms: 100 },
                draft: { text: 'We open at 8 AM on Saturdays.', error: null, tokens: 11, ms: 90 },
                same: true
            }
        ],
        ...overrides
    }
}

function changedBody() {
    return checkBody({
        summary: { ran: 1, same: 0, changed: 1, errors: 0, liveTokens: 10, draftTokens: 12, liveMedianMs: 100, draftMedianMs: 80 },
        cases: [
            {
                question: 'What time do you open on Saturday?',
                live: { text: 'We open at 8 AM on Saturdays.', error: null, tokens: 10, ms: 100 },
                draft: { text: 'We open at 7 AM on Saturdays.', error: null, tokens: 12, ms: 80 },
                same: false
            }
        ]
    })
}

function httpResult(status, body) {
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    return { status, ok: status >= 200 && status < 300, text: async () => text }
}

function scriptedFetch(steps) {
    const calls = []
    const fetch = async (url, init) => {
        calls.push({ url, init, body: init && init.body })
        const next = steps.shift()
        if (!next) throw new Error(`unexpected ${init && init.method} ${url}`)
        return typeof next === 'function' ? next(url, init) : next
    }
    return { fetch, calls }
}

function checkIo(extra = {}) {
    const io = capture()
    return { ...io, env: { CUTTLELY_API_KEY: KEY }, sleep: async () => {}, ...extra }
}

test('check help documents the command and the exit codes', async () => {
    const help = capture()
    assert.equal(await main(['check', '--help'], help), 0)
    assert.match(help.text(), /cuttlely check --flow <id>/)
    assert.match(help.text(), /CUTTLELY_API_KEY/)
    assert.match(help.text(), /chatflows:view and chatflows:update/)
    assert.match(help.text(), /agentflows:view and agentflows:update/)
    assert.match(help.text(), /--fail-on-changed/)
    assert.match(help.text(), /0 {2}The check finished/)
    assert.match(help.text(), /1 {2}--fail-on-changed was set/)
    assert.match(help.text(), /2 {2}The check timed out/)
    assert.match(help.text(), /A check the server marks stopped or failed also exits 2/)
    assert.match(help.text(), /Cancelling the command stops the server-side check/)
    assert.match(help.text(), /If the draft is saved, published, or discarded while the check runs, the command exits 2/)
    assert.equal(DEFAULT_SERVER, `http://127.0.0.1:${DEFAULT_PORT}`)
    assert.equal(parseArgs(['check', '--flow', 'flow-1']).server, null)
    assert.equal(parseArgs(['check', '--flow', 'flow-1']).timeoutSeconds, null)
    assert.equal(DEFAULT_TIMEOUT_SECONDS, 300)
    assert.equal(DEFAULT_QUESTION_COUNT, 4)
})

test('check exits 0 when the draft answers match, and writes the JSON result', async () => {
    const dir = temporaryDirectory('cuttlely-check-')
    const jsonPath = join(dir, 'check.json')
    const io = checkIo()
    const { fetch, calls } = scriptedFetch([httpResult(202, checkBody({ status: 'running', completed: 0 })), httpResult(200, checkBody())])
    const code = await main(['check', '--flow', 'flow-1', '--json', jsonPath, '--fail-on-changed'], { ...io, fetch })
    assert.equal(code, 0)
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(calls[0].url, `${DEFAULT_SERVER}/api/v1/flow-drafts/flow-1/check`)
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`)
    assert.equal(calls[0].init.redirect, 'manual')
    assert.deepEqual(JSON.parse(calls[0].body), { count: 4 })
    assert.equal(calls[1].init.method, 'GET')
    assert.equal(calls[1].url, `${DEFAULT_SERVER}/api/v1/flow-drafts/flow-1/check/check-1`)
    assert.match(io.text(), /Questions: 1 ran, 1 same, 0 changed, 0 errors/)
    assert.doesNotMatch(`${io.text()}\n${io.errors()}`, /test-key/)
    const saved = JSON.parse(readFileSync(jsonPath, 'utf8'))
    assert.equal(saved.id, 'check-1')
    assert.equal(saved.status, 'done')
    assert.equal(saved.summary.changed, 0)
})

test('check exits 0 without --fail-on-changed when an answer changed, and 1 with it', async () => {
    const report = checkIo()
    const open = scriptedFetch([httpResult(202, changedBody())])
    assert.equal(await main(['check', '--flow', 'flow-1', '--server', 'http://127.0.0.1:3000'], { ...report, fetch: open.fetch }), 0)
    assert.match(report.text(), /1 changed/)
    assert.match(report.text(), /Live: We open at 8 AM on Saturdays\./)
    assert.match(report.text(), /Draft: We open at 7 AM on Saturdays\./)
    assert.equal(report.errors(), '')
    assert.equal(open.calls[0].url, 'http://127.0.0.1:3000/api/v1/flow-drafts/flow-1/check')

    const gate = checkIo()
    const files = new Map()
    const gated = scriptedFetch([httpResult(202, changedBody())])
    const code = await main(['check', '--flow', 'flow-1', '--fail-on-changed', '--json', 'check.json'], {
        ...gate,
        fetch: gated.fetch,
        writeFile: (file, text) => files.set(file, text)
    })
    assert.equal(code, 1)
    assert.match(gate.errors(), /1 answer changed\./)
    assert.equal(JSON.parse(files.get('check.json')).summary.changed, 1)
    assert.deepEqual(selectVerdict(changedBody(), { failOnChanged: true }), { code: 1, label: 'changed' })
    assert.deepEqual(selectVerdict(changedBody(), { failOnChanged: false }), { code: 0, label: 'pass' })
})

test('the check summary prints the side total, not the sum of each answer', () => {
    const text = summaryText({
        id: 'check-1',
        status: 'done',
        summary: {
            ran: 2,
            same: 2,
            changed: 0,
            errors: 0,
            liveTokens: 90,
            draftTokens: 90,
            liveMedianMs: 10,
            draftMedianMs: 10,
            liveEstimatedCostUsd: 0.00000675,
            draftEstimatedCostUsd: 0.00000675,
            livePrice: 'known',
            draftPrice: 'known'
        },
        cases: [
            { question: 'a', same: true, live: { text: 'a', estimatedCostUsd: 0.00000338 }, draft: { text: 'a' } },
            { question: 'b', same: true, live: { text: 'b', estimatedCostUsd: 0.00000338 }, draft: { text: 'b' } }
        ]
    })
    assert.match(text, /Live: estimated \$0\.00000675/)
    assert.match(text, /Draft: estimated \$0\.00000675/)
    assert.doesNotMatch(text, /0\.00000676/)
})

test('check exits 2 on timeout and asks the server to stop', async () => {
    const io = checkIo()
    let clock = 0
    const running = checkBody({ status: 'running', completed: 0, summary: null, cases: [] })
    const { fetch, calls } = scriptedFetch([
        httpResult(202, running),
        httpResult(200, running),
        httpResult(200, running),
        httpResult(200, running),
        httpResult(200, { id: 'check-1', status: 'stopped' })
    ])
    const slept = []
    const code = await main(['check', '--flow', 'flow-1', '--timeout', '2', '--json', 'partial.json'], {
        ...io,
        fetch,
        now: () => clock,
        sleep: async (ms) => {
            slept.push(ms)
            clock += ms
        },
        writeFile: (file, text) => io.out(`wrote ${file} ${text.length}`)
    })
    assert.equal(code, 2)
    assert.match(io.errors(), /Timed out after 2s waiting for check check-1/)
    assert.deepEqual(slept, [1000, 1000])
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'GET', 'GET', 'DELETE']
    )
    assert.match(io.text(), /wrote partial.json/)
})

test('check reads a result that finishes within --timeout 1', async () => {
    const io = checkIo()
    let clock = 0
    const running = checkBody({ status: 'running', completed: 0 })
    const done = checkBody()
    const files = new Map()
    const slept = []
    const { fetch, calls } = scriptedFetch([httpResult(202, running), httpResult(200, running), httpResult(200, done)])
    const code = await main(['check', '--flow', 'flow-1', '--timeout', '1', '--fail-on-changed', '--json', 'done.json'], {
        ...io,
        fetch,
        now: () => clock,
        sleep: async (ms) => {
            slept.push(ms)
            clock += ms
        },
        writeFile: (file, text) => files.set(file, text)
    })
    assert.equal(code, 0)
    assert.deepEqual(slept, [1000])
    assert.equal(clock, 1000)
    assert.doesNotMatch(io.errors(), /Timed out/)
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'GET']
    )
    assert.equal(JSON.parse(files.get('done.json')).status, 'done')
    assert.equal(JSON.parse(files.get('done.json')).summary.changed, 0)
})

test('check exits 2 on 403 from the poll, stops the check, and does not print the key', async () => {
    const io = checkIo()
    const running = checkBody({ status: 'running', completed: 0 })
    const { fetch, calls } = scriptedFetch([
        httpResult(202, running),
        httpResult(403, { statusCode: 403, success: false, message: `Forbidden ${KEY}` }),
        httpResult(200, { id: 'check-1', status: 'stopped' })
    ])
    const code = await main(['check', '--flow', 'flow-1', '--fail-on-changed'], { ...io, fetch })
    assert.equal(code, 2)
    assert.match(io.errors(), /chatflows:view and chatflows:update/)
    assert.match(io.errors(), /agentflows:view and agentflows:update/)
    assert.doesNotMatch(`${io.text()}\n${io.errors()}`, /test-key/)
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'DELETE']
    )
    assert.equal(calls[2].url, `${DEFAULT_SERVER}/api/v1/flow-drafts/flow-1/check/check-1`)
})

test('check stops the run when a poll returns 500, even if the stop fails', async () => {
    const io = checkIo()
    const running = checkBody({ status: 'running', completed: 0 })
    const { fetch, calls } = scriptedFetch([
        httpResult(202, running),
        httpResult(500, { message: 'Database unreachable' }),
        () => Promise.reject(new Error('stop failed'))
    ])
    const code = await main(['check', '--flow', 'flow-1'], { ...io, fetch })
    assert.equal(code, 2)
    assert.match(io.errors(), /Check failed \(500\): Database unreachable/)
    assert.doesNotMatch(io.errors(), /stop failed/)
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'DELETE']
    )
    assert.equal(calls[2].url, `${DEFAULT_SERVER}/api/v1/flow-drafts/flow-1/check/check-1`)
})

test('check stops the run when a poll cannot reach the server', async () => {
    const io = checkIo()
    const running = checkBody({ status: 'running', completed: 0 })
    const { fetch, calls } = scriptedFetch([
        httpResult(202, running),
        () => Promise.reject(new Error('connect ECONNREFUSED')),
        httpResult(200, { id: 'check-1', status: 'stopped' })
    ])
    const code = await main(['check', '--flow', 'flow-1'], { ...io, fetch })
    assert.equal(code, 2)
    assert.match(io.errors(), /Could not reach/)
    assert.match(io.errors(), /ECONNREFUSED/)
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'DELETE']
    )
    assert.equal(calls[2].init.method, 'DELETE')
})

test('check exits 2 on 403 from the start and makes no further calls', async () => {
    const io = checkIo()
    const { fetch, calls } = scriptedFetch([httpResult(403, { statusCode: 403, success: false, message: `Forbidden ${KEY}` })])
    const code = await main(['check', '--flow', 'flow-1'], { ...io, fetch })
    assert.equal(code, 2)
    assert.match(io.errors(), /chatflows:view and chatflows:update/)
    assert.match(io.errors(), /agentflows:view and agentflows:update/)
    assert.doesNotMatch(io.errors(), /test-key/)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].init.method, 'POST')
})

test('check exits 2 when the API key is missing and does not call the server', async () => {
    const io = capture()
    const { fetch, calls } = scriptedFetch([])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...io, env: {}, fetch }), 2)
    assert.match(io.errors(), /CUTTLELY_API_KEY is not set/)
    assert.equal(calls.length, 0)
    const blank = capture()
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...blank, env: { CUTTLELY_API_KEY: '   ' }, fetch }), 2)
    assert.equal(calls.length, 0)
})

test('check exits 2 on a server error, a missing draft, and a failed check', async () => {
    const missing = checkIo()
    const noDraft = scriptedFetch([
        httpResult(409, { statusCode: 409, success: false, message: 'There are no unpublished changes to check.' })
    ])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...missing, fetch: noDraft.fetch }), 2)
    assert.match(missing.errors(), /No draft to check/)
    assert.equal(noDraft.calls.length, 1)

    const broken = checkIo()
    const failure = scriptedFetch([httpResult(500, { message: 'Database unreachable' })])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...broken, fetch: failure.fetch }), 2)
    assert.match(broken.errors(), /Check failed \(500\): Database unreachable/)

    const refused = checkIo()
    const down = scriptedFetch([() => Promise.reject(new Error('connect ECONNREFUSED'))])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...refused, fetch: down.fetch }), 2)
    assert.match(refused.errors(), /ECONNREFUSED/)

    const failed = checkIo()
    const done = scriptedFetch([httpResult(202, checkBody({ status: 'failed', error: 'The check could not run.' }))])
    assert.equal(await main(['check', '--flow', 'flow-1', '--fail-on-changed'], { ...failed, fetch: done.fetch }), 2)
    assert.match(failed.errors(), /The check failed\. The check could not run\./)

    const stale = checkIo()
    const moved = scriptedFetch([httpResult(202, checkBody({ draftChanged: true }))])
    assert.equal(await main(['check', '--flow', 'flow-1', '--fail-on-changed'], { ...stale, fetch: moved.fetch }), 2)
    assert.match(stale.errors(), /draft changed while the check was running/)

    const echoed = checkIo()
    const leak = scriptedFetch([httpResult(401, { error: `Unauthorized ${KEY}` })])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...echoed, fetch: leak.fetch }), 2)
    assert.match(echoed.errors(), /\[redacted\]/)
    assert.doesNotMatch(echoed.errors(), /test-key/)
})

test('check usage errors exit 2 without calling the server', async () => {
    const valueOptions = [
        { flag: '--flow', invalid: '../etc', needsFlow: false },
        { flag: '--server', invalid: 'file:///tmp', needsFlow: true },
        { flag: '--timeout', invalid: '0', needsFlow: true },
        { flag: '--json', invalid: 'bad\u0000name', needsFlow: true }
    ]
    const rows = []
    for (const option of valueOptions) {
        const head = option.needsFlow ? ['check', '--flow', 'flow-1'] : ['check']
        rows.push([...head, option.flag, ''])
        rows.push([...head, `${option.flag}=`])
        rows.push([...head, option.flag])
        rows.push([...head, option.flag, '--fail-on-changed'])
        rows.push([...head, option.flag, option.invalid])
        rows.push([...head, `${option.flag}=${option.invalid}`])
    }
    rows.push(
        ['check', '--flow', 'flow-1', '--json', 'ok.json', '--json='],
        ['check', '--flow', 'flow-1', '--json', 'ok.json', '--json', ''],
        ['check', '--flow', 'flow-1', '--flow='],
        ['check', '--flow', 'flow-1', '--server', 'http://127.0.0.1:9', '--server='],
        ['check', '--flow', 'flow-1', '--timeout', '5', '--timeout='],
        ['check', '--flow', 'flow-1', '--server', 'http://user:secret@127.0.0.1:43117'],
        ['--bogus', 'check', '--flow', 'flow-1'],
        ['check', '--flow', 'flow-1', '--bogus'],
        ['check', '--bogus'],
        ['check', '--flow', 'check', '--bogus'],
        ['--bogus', 'check', '--flow', 'check'],
        ['--fail-on-changed', 'check', '--flow', ''],
        ['--env-file', 'check', 'check', '--flow', ''],
        ['--port', '1', 'check', '--json='],
        ['-p', '0', 'check', '--flow', 'flow-1'],
        ['--tag', 'bad tag', 'check'],
        ['check', '--port', '0'],
        ['check', '--port='],
        ['check', '--tag', 'bad tag'],
        ['check', '--tag='],
        ['check', '--env-file='],
        ['check', '-p', ''],
        ['check', '--flow', 'flow-1', '--port', '8080'],
        ['check', '--fail-on-changed='],
        ['check', '--flow', 'flow-1', '--fail-on-changed=true'],
        ['check', '--flow', 'flow-1', 'extra']
    )
    for (const args of rows) {
        const io = capture()
        const calls = []
        const code = await main(args, {
            ...io,
            fetch: async () => {
                calls.push(1)
                throw new Error('should not request')
            }
        })
        assert.equal(code, 2, args.join(' '))
        assert.match(io.errors(), /Run cuttlely|must be|needs|Not a valid|CUTTLELY_API_KEY|not a check option|Unknown/, args.join(' '))
        assert.equal(calls.length, 0, args.join(' '))
        assert.equal(commandFailureCode(args), 2, args.join(' '))
    }
})

test('other commands keep their exit codes when check is not the command', async () => {
    const startPort = capture()
    assert.equal(await main(['start', '--port', '0'], startPort), 1)
    assert.match(startPort.errors(), /Port must be a number/)
    assert.equal(commandFailureCode(['start', '--port', '0']), 1)

    const startFlow = capture()
    assert.equal(await main(['start', '--flow', 'flow-1'], startFlow), 1)
    assert.match(startFlow.errors(), /Unknown option --flow/)

    const flowNamedCheck = capture()
    const calls = []
    assert.equal(
        await main(['--flow', 'check'], {
            ...flowNamedCheck,
            fetch: async () => {
                calls.push(1)
                throw new Error('should not request')
            }
        }),
        1
    )
    assert.match(flowNamedCheck.errors(), /Unknown option --flow/)
    assert.equal(calls.length, 0)
    assert.equal(commandFailureCode(['--flow', 'check']), 1)
    assert.equal(commandFailureCode(['--tag', '1.0.0', 'start']), 1)
    assert.equal(commandFailureCode(['--env-file', 'check']), 1)
    assert.equal(commandFailureCode(['-p', 'check']), 1)
})

test('check talks to a local server', async () => {
    const seen = []
    const server = createServer((req, res) => {
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.on('end', () => {
            seen.push({
                method: req.method,
                url: req.url,
                authorization: req.headers.authorization,
                body: Buffer.concat(chunks).toString('utf8')
            })
            const body = req.method === 'POST' ? checkBody({ status: 'running', completed: 0 }) : checkBody()
            res.writeHead(req.method === 'POST' ? 202 : 200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(body))
        })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
        const { port } = server.address()
        const io = checkIo({ sleep: async () => {} })
        const code = await main(
            ['check', '--flow', 'flow-1', '--server', `http://127.0.0.1:${port}`, '--fail-on-changed', '--timeout', '30'],
            io
        )
        assert.equal(code, 0)
        assert.equal(seen[0].method, 'POST')
        assert.equal(seen[0].url, '/api/v1/flow-drafts/flow-1/check')
        assert.equal(seen[0].authorization, `Bearer ${KEY}`)
        assert.deepEqual(JSON.parse(seen[0].body), { count: 4 })
        assert.equal(seen[1].method, 'GET')
        assert.match(io.text(), /0 changed/)
        assert.doesNotMatch(`${io.text()}\n${io.errors()}`, /test-key/)
    } finally {
        await new Promise((resolve) => server.close(resolve))
    }
})

function passedVerdict(passRate, threshold) {
    return { result: 'passed', threshold, passRate, passed: 1, failed: 0, errored: 0 }
}

function failedVerdict(passRate, threshold, counts = {}) {
    return {
        result: 'failed',
        threshold,
        passRate,
        passed: counts.passed ?? 0,
        failed: counts.failed ?? 1,
        errored: counts.errored ?? 0
    }
}

function scoreCase({ question, expected, draftResult, name = 'contains', draftText, same = true }) {
    const live = { text: expected, error: null, tokens: 10, ms: 100, scores: [{ id: 'ev-1', name, result: 'Pass' }] }
    const draft = {
        text: draftText || expected,
        error: null,
        tokens: 11,
        ms: 90,
        scores: [{ id: 'ev-1', name, result: draftResult }]
    }
    return { question, expected, live, draft, same }
}

function scoredCheck(verdict, cases) {
    return checkBody({
        verdict,
        cases,
        summary: {
            ran: cases.length,
            same: cases.filter((row) => row.same).length,
            changed: cases.filter((row) => row.same === false).length,
            errors: 0,
            liveTokens: 10,
            draftTokens: 11,
            liveMedianMs: 100,
            draftMedianMs: 90,
            scores: {
                draft: {
                    passed: verdict.passed,
                    failed: verdict.failed,
                    errored: verdict.errored,
                    passRate: verdict.passRate
                }
            }
        }
    })
}

function gateBody({ enabled = true, datasetId = 'ds-1', evaluatorIds = ['ev-1'], threshold = 80 } = {}) {
    return { publishGate: { enabled, datasetId, evaluatorIds, threshold, result: null, block: null } }
}

function storedPass(checkId = 'check-1', { block = null, enabled = true, verdict = 'passed' } = {}) {
    return {
        publishGate: {
            enabled,
            datasetId: enabled ? 'ds-1' : null,
            evaluatorIds: enabled ? ['ev-1'] : [],
            threshold: enabled ? 80 : null,
            block,
            result: enabled ? { checkId, verdict } : null
        }
    }
}

test('scored check exits 0 on a server pass and writes each score', async () => {
    const dir = temporaryDirectory('cuttlely-scored-')
    const jsonPath = join(dir, 'check.json')
    const io = checkIo()
    const cases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const done = scoredCheck(passedVerdict(100, 80), cases)
    const { fetch, calls } = scriptedFetch([httpResult(202, { ...done, status: 'running', completed: 0 }), httpResult(200, done)])
    const code = await main(
        [
            'check',
            '--flow',
            'flow-1',
            '--dataset',
            'ds-1',
            '--evaluator',
            'ev-1',
            '--evaluator',
            'ev-2',
            '--evaluator',
            'ev-1',
            '--threshold',
            '80',
            '--json',
            jsonPath
        ],
        { ...io, fetch }
    )
    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(calls[0].body), { datasetId: 'ds-1', evaluatorIds: ['ev-1', 'ev-2'], threshold: 80 })
    assert.equal(calls[0].body.includes('count'), false)
    assert.equal(calls.length, 2)
    assert.match(io.text(), /Pass rate: 100% \(threshold 80%\)/)
    assert.doesNotMatch(io.text(), /\nFailing\n/)
    assert.equal(io.errors(), '')
    const saved = JSON.parse(readFileSync(jsonPath, 'utf8'))
    assert.equal(saved.verdict.result, 'passed')
    assert.equal(saved.cases[0].draft.scores[0].result, 'Pass')
    assert.doesNotMatch(`${io.text()}\n${io.errors()}`, /test-key/)
    assert.deepEqual(selectVerdict(done, { scored: true }), { code: 0, label: 'passed' })
})

test('scored check exits 1 below the threshold, at the threshold, and when the server verdict disagrees with the rate', async () => {
    const belowCases = [
        scoreCase({
            question: 'Is the rye burnt?',
            expected: 'No.',
            draftResult: 'Fail',
            draftText: 'Yes, the ends are dark.',
            same: false
        })
    ]
    const below = checkIo()
    const belowFetch = scriptedFetch([httpResult(202, scoredCheck(failedVerdict(79.9, 80), belowCases))])
    assert.equal(
        await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator', 'ev-1', '--threshold', '80'], {
            ...below,
            fetch: belowFetch.fetch
        }),
        1
    )
    assert.deepEqual(JSON.parse(belowFetch.calls[0].body), { datasetId: 'ds-1', evaluatorIds: ['ev-1'], threshold: 80 })
    assert.match(below.errors(), /The test set failed at 79\.9% \(threshold 80%\)\./)
    assert.match(below.text(), /Failing/)
    assert.match(below.text(), /Is the rye burnt\?/)
    assert.match(below.text(), /contains: Fail/)
    assert.match(below.text(), /Expected: No\./)
    assert.doesNotMatch(below.errors(), /answer changed/)

    const atMark = checkIo()
    const atCases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const atFetch = scriptedFetch([httpResult(202, scoredCheck(passedVerdict(80, 80), atCases))])
    assert.equal(
        await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator', 'ev-2', '--threshold', '80'], {
            ...atMark,
            fetch: atFetch.fetch
        }),
        0
    )
    assert.equal(JSON.parse(atFetch.calls[0].body).threshold, 80)
    assert.match(atMark.text(), /Pass rate: 80% \(threshold 80%\)/)
    assert.equal(atMark.errors(), '')

    // The pass rate is above the mark. The command still exits 1 because the server said failed.
    const disagree = checkIo()
    const high = scoredCheck(failedVerdict(100, 50, { passed: 1, failed: 0, errored: 0 }), atCases)
    const disagreeFetch = scriptedFetch([httpResult(202, high)])
    assert.equal(
        await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--threshold', '50'], { ...disagree, fetch: disagreeFetch.fetch }),
        1
    )
    assert.equal(JSON.parse(disagreeFetch.calls[0].body).evaluatorIds, undefined)
    assert.deepEqual(selectVerdict(high, { scored: true }), { code: 1, label: 'score-failed' })
    assert.deepEqual(selectVerdict(scoredCheck(passedVerdict(80, 80), atCases), { scored: true }), { code: 0, label: 'passed' })
})

test('scored check uses the saved test set with --gate', async () => {
    const io = checkIo()
    const cases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const { fetch, calls } = scriptedFetch([
        httpResult(200, gateBody({ evaluatorIds: ['ev-1', 'ev-1', 'ev-2'], threshold: 0 })),
        httpResult(202, scoredCheck(passedVerdict(100, 0), cases)),
        httpResult(200, storedPass('check-1'))
    ])
    const code = await main(['check', '--flow', 'flow-1', '--gate'], { ...io, fetch })
    assert.equal(code, 0)
    assert.equal(calls[0].init.method, 'GET')
    assert.equal(calls[0].url, `${DEFAULT_SERVER}/api/v1/flow-drafts/flow-1`)
    assert.deepEqual(JSON.parse(calls[1].body), { datasetId: 'ds-1', evaluatorIds: ['ev-1', 'ev-2'], threshold: 0 })
    assert.equal(calls[1].init.method, 'POST')
    assert.equal(calls[2].init.method, 'GET')
    assert.equal(calls[2].url, calls[0].url)

    const off = checkIo()
    const disabled = scriptedFetch([httpResult(200, gateBody({ enabled: false, datasetId: null, evaluatorIds: [], threshold: null }))])
    assert.equal(await main(['check', '--flow', 'flow-1', '--gate'], { ...off, fetch: disabled.fetch }), 2)
    assert.match(off.errors(), /no saved test set/)
    assert.equal(disabled.calls.length, 1)

    const omitted = checkIo()
    const noMark = scriptedFetch([
        httpResult(200, gateBody({ threshold: null })),
        httpResult(202, scoredCheck(passedVerdict(100, 100), cases)),
        httpResult(200, storedPass('check-1'))
    ])
    assert.equal(await main(['check', '--flow', 'flow-1', '--gate'], { ...omitted, fetch: noMark.fetch }), 0)
    assert.deepEqual(JSON.parse(noMark.calls[1].body), { datasetId: 'ds-1', evaluatorIds: ['ev-1'] })
})

test('--gate refuses a withheld dataset id or evaluator list before it starts a check', async () => {
    const cases = [
        {
            body: gateBody({ evaluatorIds: [] }),
            message: /did not include the evaluator ids.*evaluators:view/
        },
        {
            body: gateBody({ datasetId: null }),
            message: /did not include the dataset id.*datasets:view/
        },
        {
            body: gateBody({ datasetId: null, evaluatorIds: [] }),
            message: /datasets:view and evaluators:view/
        }
    ]
    for (const row of cases) {
        const io = checkIo()
        const { fetch, calls } = scriptedFetch([httpResult(200, row.body)])
        assert.equal(await main(['check', '--flow', 'flow-1', '--gate'], { ...io, fetch }), 2)
        assert.match(io.errors(), row.message)
        assert.equal(calls.length, 1)
        assert.equal(calls[0].init.method, 'GET')
        assert.doesNotMatch(io.errors(), /no dataset id\./)
    }
})

test('--gate confirmation read is capped at 30 seconds', async () => {
    const original = AbortSignal.timeout
    const seen = []
    AbortSignal.timeout = (ms) => {
        seen.push(ms)
        return new AbortController().signal
    }
    const cases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const done = scoredCheck(passedVerdict(100, 80), cases)
    try {
        for (const [timeout, confirmMs] of [
            ['3600', 30000],
            ['300', 30000],
            ['30', 30000],
            ['10', 10000]
        ]) {
            seen.length = 0
            const io = checkIo()
            const { fetch, calls } = scriptedFetch([
                httpResult(200, gateBody()),
                httpResult(202, done),
                httpResult(200, storedPass('check-1'))
            ])
            assert.equal(
                await main(['check', '--flow', 'flow-1', '--gate', '--timeout', timeout], { ...io, fetch, now: () => 0 }),
                0,
                timeout
            )
            assert.equal(calls.at(-1).init.method, 'GET', timeout)
            assert.equal(seen.at(-1), confirmMs, timeout)
            assert.ok(
                seen.slice(0, -1).every((ms) => ms === Number(timeout) * 1000),
                timeout
            )
        }
    } finally {
        AbortSignal.timeout = original
    }
})

test('--gate exits 2 when the stored pass is no longer this check', async () => {
    const cases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const done = scoredCheck(passedVerdict(100, 80), cases)
    const rows = [
        {
            name: 'threshold',
            confirm: storedPass('check-1', { block: 'Publish needs a passing test set at 90%. The last result was 100% and passed.' }),
            message: /Publish needs a passing test set at 90%/
        },
        {
            name: 'rows',
            confirm: storedPass('check-1', { block: 'The test set has changed since that check.' }),
            message: /The test set has changed since that check\./
        },
        {
            name: 'check id',
            confirm: storedPass('check-other'),
            message: /The saved test set changed during the check\. Run it again\./
        },
        {
            name: 'turned off',
            confirm: storedPass('check-1', { enabled: false }),
            message: /The saved test set changed during the check\. Run it again\./
        }
    ]
    for (const row of rows) {
        const io = checkIo()
        const { fetch, calls } = scriptedFetch([httpResult(200, gateBody()), httpResult(202, done), httpResult(200, row.confirm)])
        assert.equal(await main(['check', '--flow', 'flow-1', '--gate'], { ...io, fetch }), 2, row.name)
        assert.match(io.errors(), row.message, row.name)
        assert.deepEqual(
            calls.map((call) => call.init.method),
            ['GET', 'POST', 'GET'],
            row.name
        )
        assert.equal(calls.filter((call) => call.init.method === 'POST').length, 1, row.name)
    }
})

test('scored usage errors exit 2 without calling the server', async () => {
    const rows = [
        ['check', '--flow', 'flow-1', '--gate', '--dataset', 'ds-1'],
        ['check', '--flow', 'flow-1', '--gate', '--evaluator', 'ev-1'],
        ['check', '--flow', 'flow-1', '--gate', '--threshold', '80'],
        ['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--fail-on-changed'],
        ['check', '--flow', 'flow-1', '--evaluator', 'ev-1', '--fail-on-changed'],
        ['check', '--flow', 'flow-1', '--threshold', '80', '--fail-on-changed'],
        ['check', '--flow', 'flow-1', '--gate', '--fail-on-changed'],
        ['check', '--flow', 'flow-1', '--evaluator', 'ev-1'],
        ['check', '--flow', 'flow-1', '--threshold', '80'],
        ['check', '--flow', 'flow-1', '--threshold', '101'],
        ['check', '--flow', 'flow-1', '--threshold', '-1'],
        ['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--threshold', '1.5'],
        ['check', '--flow', 'flow-1', '--dataset='],
        ['check', '--flow', 'flow-1', '--dataset', '../ds'],
        ['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator='],
        ['check', '--gate='],
        ['check', '--flow', 'flow-1', '--dataset', 'ds-1', 'extra']
    ]
    for (const args of rows) {
        const io = capture()
        const calls = []
        const code = await main(args, {
            ...io,
            env: { CUTTLELY_API_KEY: KEY },
            fetch: async () => {
                calls.push(1)
                throw new Error('should not request')
            }
        })
        assert.equal(code, 2, args.join(' '))
        assert.match(io.errors(), /need|Do not pass|cannot be combined|must be|Unknown|argument/, args.join(' '))
        assert.equal(calls.length, 0, args.join(' '))
    }
    const help = capture()
    assert.equal(await main(['check', '--help'], help), 0)
    assert.match(help.text(), /--dataset <id>/)
    assert.match(help.text(), /--gate/)
    assert.match(help.text(), /datasets:view and evaluators:view/)
    assert.match(help.text(), /server verdict is passed/)
    assert.match(help.text(), /server verdict is failed/)
})

test('scored check exits 2 on 403 and names dataset and evaluator view', async () => {
    const start = checkIo()
    const started = scriptedFetch([httpResult(403, { message: `Forbidden ${KEY}` })])
    assert.equal(
        await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator', 'ev-1'], { ...start, fetch: started.fetch }),
        2
    )
    assert.match(start.errors(), /chatflows:view and chatflows:update/)
    assert.match(start.errors(), /datasets:view and evaluators:view/)
    assert.doesNotMatch(start.errors(), /test-key/)
    assert.equal(started.calls.length, 1)

    const poll = checkIo()
    const running = checkBody({ status: 'running', completed: 0 })
    const polled = scriptedFetch([
        httpResult(202, running),
        httpResult(403, { message: `Forbidden ${KEY}` }),
        httpResult(200, { id: 'check-1', status: 'stopped' })
    ])
    assert.equal(await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1'], { ...poll, fetch: polled.fetch }), 2)
    assert.match(poll.errors(), /datasets:view and evaluators:view/)
    assert.deepEqual(
        polled.calls.map((call) => call.init.method),
        ['POST', 'GET', 'DELETE']
    )

    const gate = checkIo()
    const denied = scriptedFetch([httpResult(403, { message: 'Forbidden' })])
    assert.equal(await main(['check', '--flow', 'flow-1', '--gate'], { ...gate, fetch: denied.fetch }), 2)
    assert.match(gate.errors(), /datasets:view and evaluators:view/)
    assert.equal(denied.calls.length, 1)
    assert.equal(denied.calls[0].init.method, 'GET')

    const diff = checkIo()
    const diffFetch = scriptedFetch([httpResult(403, { message: 'Forbidden' })])
    assert.equal(await main(['check', '--flow', 'flow-1'], { ...diff, fetch: diffFetch.fetch }), 2)
    assert.match(diff.errors(), /chatflows:view and chatflows:update/)
    assert.doesNotMatch(diff.errors(), /datasets:view/)
})

test('scored check exits 2 on timeout and asks the server to stop', async () => {
    const io = checkIo()
    let clock = 0
    const running = checkBody({ status: 'running', completed: 0, summary: null, cases: [], verdict: null })
    const { fetch, calls } = scriptedFetch([
        httpResult(202, running),
        httpResult(200, running),
        httpResult(200, running),
        httpResult(200, running),
        httpResult(200, { id: 'check-1', status: 'stopped' })
    ])
    const code = await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator', 'ev-1', '--timeout', '2'], {
        ...io,
        fetch,
        now: () => clock,
        sleep: async (ms) => {
            clock += ms
        }
    })
    assert.equal(code, 2)
    assert.match(io.errors(), /Timed out after 2s waiting for check check-1/)
    assert.deepEqual(JSON.parse(calls[0].body), { datasetId: 'ds-1', evaluatorIds: ['ev-1'] })
    assert.deepEqual(
        calls.map((call) => call.init.method),
        ['POST', 'GET', 'GET', 'GET', 'DELETE']
    )
})

test('scored check exits 2 when the draft changed or the server sent no verdict', async () => {
    const stale = checkIo()
    const cases = [scoreCase({ question: 'Do you have rye bread today?', expected: 'Yes, after 10.', draftResult: 'Pass' })]
    const fetched = scriptedFetch([httpResult(202, { ...scoredCheck(passedVerdict(100, 100), cases), draftChanged: true })])
    assert.equal(await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1'], { ...stale, fetch: fetched.fetch }), 2)
    assert.match(stale.errors(), /draft changed while the check was running/)

    const missing = checkIo()
    const bare = scriptedFetch([httpResult(202, checkBody())])
    assert.equal(
        await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1', '--evaluator', 'ev-1'], { ...missing, fetch: bare.fetch }),
        2
    )
    assert.match(missing.errors(), /did not return a verdict/)

    const stopped = checkIo()
    const halted = scriptedFetch([httpResult(202, checkBody({ status: 'stopped', stopReason: 'time', verdict: failedVerdict(0, 100) }))])
    assert.equal(await main(['check', '--flow', 'flow-1', '--dataset', 'ds-1'], { ...stopped, fetch: halted.fetch }), 2)
    assert.match(stopped.errors(), /The check stopped/)
    assert.doesNotMatch(stopped.errors(), /test set failed/)
})

function runningBody() {
    return checkBody({ id: 'check-signal', status: 'running', completed: 0 })
}

function cliAgainst(port, extraArgs = []) {
    return spawn(
        process.execPath,
        [
            join(ROOT, 'bin', 'cuttlely.js'),
            'check',
            '--flow',
            'flow-1',
            '--server',
            `http://127.0.0.1:${port}`,
            '--timeout',
            '30',
            ...extraArgs
        ],
        {
            env: { ...process.env, CUTTLELY_API_KEY: KEY },
            stdio: ['ignore', 'pipe', 'pipe']
        }
    )
}

test('SIGTERM and SIGINT stop the server-side check, and a finished check does not', async () => {
    const methods = []
    let releaseGet = () => {}
    let mode = 'signal'
    const server = createServer((req, res) => {
        req.on('data', () => {})
        req.on('end', () => {
            methods.push(req.method)
            if (req.method === 'POST') {
                res.writeHead(202, { 'content-type': 'application/json' })
                res.end(JSON.stringify(runningBody()))
                return
            }
            if (req.method === 'GET') {
                releaseGet()
                const body = mode === 'finish' ? checkBody({ id: 'check-signal' }) : runningBody()
                res.writeHead(200, { 'content-type': 'application/json' })
                res.end(JSON.stringify(body))
                return
            }
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ id: 'check-signal', status: 'stopped' }))
        })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    const exitOf = (child) =>
        new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                child.kill('SIGKILL')
                reject(new Error('cli did not exit'))
            }, 8000)
            child.on('close', (code) => {
                clearTimeout(timer)
                resolve(code)
            })
        })
    try {
        for (const signal of ['SIGTERM', 'SIGINT']) {
            methods.length = 0
            mode = 'signal'
            const gotGet = new Promise((resolve) => {
                releaseGet = resolve
            })
            const child = cliAgainst(port)
            await gotGet
            child.kill(signal)
            assert.equal(await exitOf(child), 2, signal)
            assert.ok(methods.includes('POST'), signal)
            assert.ok(methods.includes('GET'), signal)
            assert.ok(methods.includes('DELETE'), signal)
            assert.equal(methods.filter((method) => method === 'DELETE').length, 1, signal)
        }
        methods.length = 0
        mode = 'finish'
        const child = cliAgainst(port)
        assert.equal(await exitOf(child), 0)
        assert.deepEqual(methods, ['POST', 'GET'])
    } finally {
        await new Promise((resolve) => server.close(resolve))
    }
})

// Enough of YAML to parse the example workflow: maps, lists, and literal blocks.
// The CLI package cannot import a YAML library from outside itself.
function parseYaml(text) {
    const lines = String(text).replace(/\r\n/g, '\n').split('\n')
    if (lines.some((line) => line.includes('\t'))) throw new Error('YAML tabs are not allowed')
    let i = 0
    const indentOf = (line) => line.match(/^ */)[0].length
    const unquote = (value) => {
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) return value.slice(1, -1)
        // The example workflows set permissions to an empty map. Any other flow collection stays refused.
        if (value === '{}') return {}
        if (value.startsWith('{') || value.startsWith('[')) throw new Error('flow collections are not supported')
        return value
    }
    const readLiteral = (parentIndent) => {
        const collected = []
        let contentIndent = null
        while (i < lines.length) {
            const line = lines[i]
            if (line.trim() === '') {
                collected.push('')
                i += 1
                continue
            }
            const indent = indentOf(line)
            if (contentIndent === null) {
                if (indent <= parentIndent) break
                contentIndent = indent
            }
            if (indent < contentIndent) break
            collected.push(line.slice(contentIndent))
            i += 1
        }
        while (collected.length && collected[collected.length - 1] === '') collected.pop()
        return collected.join('\n')
    }
    const parseBlock = (parentIndent) => {
        let level = null
        let mode = null
        const map = {}
        const seq = []
        while (i < lines.length) {
            while (i < lines.length && (lines[i].trim() === '' || /^\s*#/.test(lines[i]))) i += 1
            if (i >= lines.length) break
            const indent = indentOf(lines[i])
            if (indent <= parentIndent) break
            if (level === null) level = indent
            if (indent < level) break
            if (indent > level) throw new Error(`line ${i + 1}: unexpected indent`)
            const trimmed = lines[i].slice(indent)
            if (trimmed.startsWith('- ')) {
                if (mode === 'map') throw new Error(`line ${i + 1}: mixed list and map`)
                mode = 'seq'
                const rest = trimmed.slice(2).trim()
                i += 1
                if (!rest) {
                    seq.push(parseBlock(level))
                    continue
                }
                const colon = rest.indexOf(':')
                if (colon === -1) {
                    seq.push(unquote(rest))
                    continue
                }
                const key = rest.slice(0, colon).trim()
                const value = rest.slice(colon + 1).trim()
                const item = {}
                if (value === '|' || value === '|-' || value === '|+') item[key] = readLiteral(level)
                else if (value === '') item[key] = parseBlock(level)
                else item[key] = unquote(value)
                const more = parseBlock(level)
                if (more && typeof more === 'object' && !Array.isArray(more)) Object.assign(item, more)
                seq.push(item)
                continue
            }
            if (mode === 'seq') break
            mode = 'map'
            const colon = trimmed.indexOf(':')
            if (colon <= 0) throw new Error(`line ${i + 1}: expected a key`)
            const key = trimmed.slice(0, colon).trim()
            const value = trimmed.slice(colon + 1).trim()
            i += 1
            if (value === '|' || value === '|-' || value === '|+') map[key] = readLiteral(level)
            else if (value === '') map[key] = parseBlock(level)
            else map[key] = unquote(value)
        }
        if (mode === 'seq') return seq
        return map
    }
    return parseBlock(-1)
}

test('the example workflow is valid YAML and runs cuttlely check', () => {
    const file = join(REPO, 'examples', 'ci', 'cuttlely-check.yml')
    const text = readFileSync(file, 'utf8')
    const doc = parseYaml(text)
    assert.equal(doc.name, 'Cuttlely draft check')
    assert.deepEqual(doc.on, { pull_request: {} })
    const step = doc.jobs.check.steps[0]
    assert.equal(step.name, 'Check the draft')
    assert.match(step.run, /npx --yes cuttlely check/)
    assert.match(step.run, /--fail-on-changed/)
    assert.match(step.run, /--json check\.json/)
    assert.equal(step.env.CUTTLELY_API_KEY, '${{ secrets.CUTTLELY_API_KEY }}')
    assert.doesNotMatch(text, /sk-|ghp_|Bearer [A-Za-z0-9]/)
    assert.throws(() => parseYaml('jobs: [\n'), /flow collections/)
    assert.throws(() => parseYaml('not a mapping\n'), /expected a key/)
    const guide = readFileSync(join(REPO, 'docs', 'how-to', 'ci-gate.md'), 'utf8')
    assert.match(guide, /examples\/ci\/cuttlely-check\.yml/)
    assert.match(guide, /Exit codes/)
    const index = readFileSync(join(REPO, 'docs', 'README.md'), 'utf8')
    assert.match(index, /how-to\/ci-gate\.md/)
    const api = readFileSync(join(REPO, 'docs', 'reference', 'drafts-api.md'), 'utf8')
    assert.match(api, /how-to\/ci-gate\.md/)
})

const CLI_LIB = fileURLToPath(new URL('../lib/cli.js', import.meta.url))

function resettingServer(resets) {
    let seen = 0
    const server = createServer((req, res) => {
        seen += 1
        if (seen <= resets) {
            req.socket.destroy()
            return
        }
        res.end('pong')
    })
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen: () => seen }))
    })
}

test('health retries through connection resets and then reports ready', async () => {
    const { server, port, seen } = await resettingServer(3)
    try {
        const result = await waitForHealth({
            url: `http://127.0.0.1:${port}/api/v1/ping`,
            fetchImpl: httpHealthFetch,
            sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
            timeoutMs: 10000,
            now: Date.now
        })
        assert.deepEqual(result, { ready: true, lastError: null })
        assert.equal(seen(), 4)
    } finally {
        server.close()
    }
})

test('health gives each try its own timeout, so a stuck request is retried', async () => {
    let tries = 0
    const result = await waitForHealth({
        url: 'http://127.0.0.1:1/api/v1/ping',
        fetchImpl: async () => {
            tries += 1
            if (tries < 3) return new Promise(() => {})
            return { ok: true, text: async () => 'pong' }
        },
        sleep: async () => {},
        timeoutMs: 10000,
        now: Date.now,
        tryTimeoutMs: 30
    })
    assert.equal(result.ready, true)
    assert.equal(tries, 3)
})

test('health reports the last reset code after the deadline', async () => {
    let clock = 0
    const result = await waitForHealth({
        url: 'http://127.0.0.1:1/api/v1/ping',
        fetchImpl: async () => {
            throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
        },
        sleep: async () => {
            clock += 1000
        },
        timeoutMs: 2500,
        now: () => clock
    })
    assert.deepEqual(result, { ready: false, lastError: { code: 'ECONNRESET', retryable: true } })
})

// The Node 20 failure: a health fetch that never settles, with nothing else holding the event loop, made Node exit
// with code 13 (unsettled top-level await) before any message. This runs that case in a fresh process.
test('a never-settling health fetch does not let the process exit early', async () => {
    const script = `
        import { waitForHealth } from ${JSON.stringify(CLI_LIB)}
        const result = await waitForHealth({
            url: 'http://127.0.0.1:1/api/v1/ping',
            fetchImpl: () => new Promise(() => {}),
            sleep: (ms) => new Promise((resolve) => setTimeout(resolve, 10)),
            timeoutMs: 300,
            now: Date.now,
            tryTimeoutMs: 50
        })
        console.log(JSON.stringify(result))
    `
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    child.stdout.on('data', (chunk) => {
        stdout += chunk
    })
    const code = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(stdout.trim()), { ready: false, lastError: { code: 'HEALTH_TRY_TIMEOUT', retryable: true } })
})

test('start prints a clear error and exits non-zero when health never answers', async () => {
    const io = capture()
    const { docker } = scriptedDocker([ok('26\n'), ok(''), ok('sha256:abc\n'), absent(), ok('')])
    let clock = 0
    const code = await main(['start', '--no-open'], {
        ...io,
        docker,
        healthTimeoutMs: 120000,
        now: () => clock,
        sleep: async () => {
            clock += 60000
        },
        fetch: async () => {
            throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
        }
    })
    assert.equal(code, 1)
    assert.match(io.errors(), /did not answer http:\/\/127\.0\.0\.1:\d+\/api\/v1\/ping within 2 min \(last error: ECONNRESET\)/)
    assert.doesNotMatch(io.text(), /Cuttlely is ready/)
})

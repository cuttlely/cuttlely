// Disposable GitHub runner: start, stop and start the published npm launcher that `npx cuttlely@latest` resolves to.
// The launcher runs the matching Docker image (container "cuttlely", data in the "cuttlely-data" volume), so the
// documented stop is `npx cuttlely stop`, which sends the container a graceful stop (SIGTERM, 35 s grace).
// Reuses the manual published-install check (scripts/verify-self-host.mjs) but always targets the npm "latest" tag,
// and runs on the daily schedule and on pull requests that change this check.
// Never attach to an existing container or volume. Keep setup codes, cookies and logs private.
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { request, setupCodeFromLogs } from './smoke-server.mjs'

const PORT = 43117
const CONTAINER = 'cuttlely'
const VOLUME = 'cuttlely-data'
const base = `http://127.0.0.1:${PORT}/api/v1`
const READY_MS = 6 * 60 * 1000
const STOP_MS = 90 * 1000
let ownsContainer = false
const cwd = mkdtempSync(join(tmpdir(), 'cuttlely-npx-latest-'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Setup links carry a one-time code; never print it.
const redact = (text) => String(text || '').replace(/((?:#code=|[?&]code=))[A-Za-z0-9_-]+/g, '$1[redacted]')

function run(command, args, { timeout = 600000, allowFail = false, stdoutOnly = false } = {}) {
    return new Promise((resolve, reject) => {
        execFile(command, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
            // npm and npx can print config warnings on stderr; version checks read stdout only.
            const output = stdoutOnly ? `${stdout || ''}` : `${stdout || ''}${stderr || ''}`
            if (error && !allowFail) {
                const why = error.killed ? 'timed out' : `exit ${error.code ?? error.signal}`
                return reject(new Error(`${command} ${args.join(' ')} failed (${why}).\n${redact(output).trim()}`))
            }
            resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, output })
        })
    })
}
const cli = async (...args) => (await run('npx', ['--yes', 'cuttlely@latest', ...args])).output
const cliStdout = async (...args) => (await run('npx', ['--yes', 'cuttlely@latest', ...args], { stdoutOnly: true })).output
const docker = (...args) => run('docker', args, { allowFail: true })

async function inspect(format) {
    const result = await docker('inspect', '--format', format, CONTAINER)
    return result.code === 0 ? result.output.trim() : null
}

function portOpen() {
    return new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port: PORT })
        const done = (open) => {
            socket.destroy()
            resolve(open)
        }
        socket.setTimeout(3000, () => done(false))
        socket.once('connect', () => done(true))
        socket.once('error', () => done(false))
    })
}

async function diagnostics(label) {
    console.error(`--- diagnostics: ${label} ---`)
    const ps = await docker('ps', '-a', '--filter', `name=^${CONTAINER}$`, '--format', '{{.Names}} {{.Status}} {{.Image}}')
    console.error(`docker ps: ${ps.output.trim() || '(no cuttlely container)'}`)
    const state = await inspect(
        'status={{.State.Status}} exit={{.State.ExitCode}} health={{if .State.Health}}{{.State.Health.Status}}{{end}} restarts={{.RestartCount}}'
    )
    if (state) console.error(`container: ${state}`)
    const logs = await docker('logs', '--tail', '200', CONTAINER)
    console.error(redact(logs.output).trim() || '(no container logs)')
    console.error('--- end diagnostics ---')
}

async function fail(label, message) {
    await diagnostics(label)
    throw new Error(`${label}: ${message}`)
}

// Poll the readiness endpoints instead of sleeping a fixed time. Fail early if the container stops or crash-loops.
async function waitReady(label) {
    const deadline = performance.now() + READY_MS
    let last = 'no response yet'
    while (performance.now() < deadline) {
        const status = await inspect('{{.State.Status}} restarts={{.RestartCount}}')
        if (status === null) await fail(label, 'the cuttlely container does not exist after start')
        if (!/^(running|created|restarting)/.test(status)) await fail(label, `the container is ${status} instead of running`)
        const restarts = Number(/restarts=(\d+)/.exec(status)?.[1] || 0)
        if (restarts > 0 || status.startsWith('restarting')) await fail(label, `the container restarted (${status}); it is crash-looping`)
        try {
            const live = await request(`${base}/ping/live`, { timeoutMs: 5000 })
            const ping = await request(`${base}/ping`, { timeoutMs: 5000 })
            if (live.status === 200 && live.text.trim() === 'pong' && ping.status === 200 && ping.text.trim() === 'pong') {
                console.info(`${label}: ready (/ping/live and /ping answered pong).`)
                return
            }
            last = `/ping/live HTTP ${live.status}, /ping HTTP ${ping.status}`
        } catch (error) {
            last = error?.cause?.code || error?.code || error?.name || 'request failed'
        }
        await sleep(2000)
    }
    await fail(label, `not ready within ${READY_MS / 1000} s (last: ${last})`)
}

async function api(route, body, cookie) {
    const res = await request(base + route, { method: body ? 'POST' : 'GET', body, cookie })
    if (res.status !== 200) throw new Error(`${route} returned HTTP ${res.status}`)
    return res
}

async function verifyOwner(label, login) {
    let cookie
    try {
        ;({ cookie } = await api('/auth/login', login))
    } catch (error) {
        await fail(label, `the owner created on the first start could not sign in (${error.message}); saved data was not reused`)
    }
    if (!cookie) await fail(label, 'owner sign-in did not issue a session')
    console.info(`${label}: the owner from the first start signed in.`)
}

async function startAndVerify(label, version) {
    const started = performance.now()
    try {
        await cli('start', '--no-open')
    } catch (error) {
        await fail(label, `npx cuttlely@latest start failed: ${error.message}`)
    }
    await waitReady(label)
    const image = await inspect('{{.Config.Image}}')
    const served = JSON.parse((await api('/version')).text).version
    if (image !== `ghcr.io/cuttlely/cuttlely:${version}` || served !== version)
        await fail(label, `running image ${image} or server version ${served} does not match cuttlely@latest ${version}`)
    const health = await inspect('{{if .State.Health}}{{.State.Health.Status}}{{end}}')
    console.info(
        `${label}: started in ${Math.round((performance.now() - started) / 1000)} s, image ${image}, container health ${health || 'n/a'}.`
    )
}

async function stopAndVerify(label) {
    try {
        await cli('stop')
    } catch (error) {
        await fail(label, `npx cuttlely@latest stop failed: ${error.message}`)
    }
    const deadline = performance.now() + STOP_MS
    let status
    while (performance.now() < deadline) {
        status = await inspect('{{.State.Status}}')
        if (status !== 'running' && status !== 'restarting') break
        await sleep(1000)
    }
    if (status === 'running' || status === 'restarting') await fail(label, `the container is still ${status} after stop`)
    if (status === null) await fail(label, 'stop removed the container; the next start would not reuse it')
    const exitCode = await inspect('{{.State.ExitCode}}')
    // 0: exited on SIGTERM. 143: stopped by SIGTERM without handling it.
    if (exitCode !== '0' && exitCode !== '143') await fail(label, `the container exited with code ${exitCode} after a graceful stop`)
    const running = await docker('ps', '--filter', `name=^${CONTAINER}$`, '-q')
    if (running.output.trim()) await fail(label, 'the cuttlely container is still listed as running')
    const portDeadline = performance.now() + 15000
    while ((await portOpen()) && performance.now() < portDeadline) await sleep(1000)
    if (await portOpen()) await fail(label, `port ${PORT} still accepts connections after stop`)
    const volume = await docker('volume', 'inspect', '--format', '{{.Name}}', VOLUME)
    if (volume.code !== 0) await fail(label, `the ${VOLUME} volume is missing after stop`)
    console.info(`${label}: stopped cleanly (container ${status}, exit ${exitCode}, port ${PORT} free, ${VOLUME} kept).`)
}

async function main() {
    if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
        throw new Error('Requires a GitHub-hosted disposable runner.')
    if (
        (await docker('ps', '-a', '--filter', `name=^${CONTAINER}$`, '-q')).output.trim() ||
        (await docker('volume', 'ls', '--filter', `name=^${VOLUME}$`, '-q')).output.trim()
    )
        throw new Error('Expected an unused Docker host.')
    // From here on this run may create the container, so a later failure may stop it.
    ownsContainer = true
    const resolved = await run('npm', ['view', 'cuttlely@latest', 'version'], { stdoutOnly: true })
    const version = resolved.output.trim()
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`npm cuttlely@latest resolved to an unexpected version: ${version}`)
    const reported = (await cliStdout('--version')).trim()
    if (!reported.includes(version)) throw new Error(`npx cuttlely@latest reports "${reported}", expected ${version}`)
    console.info(`npx cuttlely@latest resolves to ${version}.`)

    const login = { email: 'first-owner@example.com', password: randomBytes(24).toString('hex') + 'Ab3!' }

    await startAndVerify('first start', version)
    const setupCode = setupCodeFromLogs(await cli('logs'))
    if (!setupCode) await fail('first start', 'no first-owner setup link in launcher logs')
    await api('/account/register', {
        user: { name: 'Fresh install', email: login.email, credential: login.password },
        setupCode
    })
    await verifyOwner('first start', login)

    await stopAndVerify('first stop')

    await startAndVerify('second start', version)
    await verifyOwner('second start', login)

    await stopAndVerify('second stop')
    console.info(`npx cuttlely@latest ${version}: start, stop, start passed.`)
}

main().catch(async (error) => {
    console.error(redact(error?.message || error))
    // Never stop a container this run did not create: the guards above may have rejected an existing installation.
    if (ownsContainer) await run('npx', ['--yes', 'cuttlely@latest', 'stop'], { allowFail: true })
    process.exitCode = 1
})

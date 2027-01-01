'use strict'

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const probe = path.resolve(__dirname, '../dist/settings/postgres-probe.js')

// Preserve command-line database overrides when checking a direct start.
function databaseFlags(args) {
    const flags = {}
    for (let i = 0; i < args.length; i++) {
        const match = /^--(DATABASE_\w+)(?:=(.*))?$/.exec(args[i])
        if (match) flags[match[1]] = match[2] ?? args[++i]
    }
    return flags
}

function directPostgres() {
    if (!['start', 'worker'].includes(process.argv[2])) return false
    if (process.env.CUTTLELY_SUPERVISED === '1' || process.env.CUTTLELY_COORDINATOR_SUPERVISED === '1') return false
    const file = path.resolve(__dirname, '../.env')
    const host = fs.existsSync(file) ? require('dotenv').parse(fs.readFileSync(file)) : {}
    const env = { ...process.env, ...host, ...databaseFlags(process.argv.slice(3)) }
    if (env.DATABASE_TYPE?.trim()) return env.DATABASE_TYPE === 'postgres'
    try {
        return require(probe).databaseEnvironment(env).DATABASE_TYPE === 'postgres'
    } catch {
        // Let normal startup diagnose a settings error.
        return false
    }
}

async function supervise(command, args, { recovering = false, direct = false } = {}) {
    const stop = new AbortController()
    let child
    let stopViaIpc = false
    const forward = (signal) => {
        stop.abort()
        const target = child
        if (stopViaIpc && target?.connected && (signal === 'SIGTERM' || signal === 'SIGINT')) {
            target.send(signal, (error) => {
                if (error) target.kill(signal)
            })
        } else target?.kill(signal)
    }
    const signals = ['SIGTERM', 'SIGINT']
    if (direct && process.platform !== 'win32') signals.push('SIGHUP', 'SIGQUIT')
    for (const signal of signals) process.on(signal, forward)

    const env = { ...process.env, CUTTLELY_COORDINATOR_SUPERVISED: '1' }
    delete env.CUTTLELY_COORDINATOR_RECOVERY
    const flags = direct ? databaseFlags(process.argv.slice(3)) : {}
    const probeEnv = { ...env, ...flags }
    let seconds = 2
    let busyRetries = 0
    let directory
    function run(executable, argv, options) {
        return new Promise((resolve, reject) => {
            child = spawn(executable, argv, options)
            // Keep OS signals during startup and for probes and commands without a drain handler.
            stopViaIpc = false
            if (direct && child.connected) {
                child.once('message', (message) => {
                    stopViaIpc = message === 'ready-for-stop'
                })
            }
            let output = ''
            child.stdout?.on('data', (chunk) => (output += chunk))
            child.once('error', reject)
            child.once('close', (code, signal) => {
                child = undefined
                resolve({ code, signal, output })
            })
        })
    }

    try {
        while (!stop.signal.aborted) {
            if (recovering) {
                console.error(`Checking PostgreSQL in ${seconds}s before restarting Cuttlely.`)
                await delay(seconds * 1000, undefined, { signal: stop.signal }).catch(() => {})
                if (stop.signal.aborted) break
                seconds = Math.min(seconds * 2, 60)
                const result = await run(process.execPath, [probe, ...Object.keys(flags)], {
                    env: probeEnv,
                    stdio: ['ignore', 'pipe', 'inherit']
                })
                if (stop.signal.aborted) break
                if (result.code !== 0) {
                    if (result.output === 'final') {
                        console.error('PostgreSQL refused sign-in or the database does not exist.')
                        return 1
                    }
                    continue
                }
                directory ??= fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-recovery-'))
            }
            const marker = directory && path.join(directory, 'busy')
            const replacement = { CUTTLELY_COORDINATOR_RECOVERY: '1', CUTTLELY_COORDINATOR_BUSY_FILE: marker }
            const started = performance.now()
            const { code, signal } = await run(command, args, {
                env: recovering ? { ...env, ...replacement } : env,
                // A terminal signal should be forwarded once, without a second delivery to the foreground group.
                detached: direct && process.platform !== 'win32',
                stdio: direct ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit'
            })
            if (signal) return 128 + os.constants.signals[signal]
            if (code !== 77 || stop.signal.aborted) return code
            if (performance.now() - started >= 600000) seconds = 2
            if (marker && fs.existsSync(marker)) {
                fs.unlinkSync(marker)
                if (++busyRetries > 10) {
                    console.error('Another instance is still upgrading storage after 10 retries.')
                    return 1
                }
            } else busyRetries = 0
            recovering = true
        }
        return 0
    } finally {
        if (directory) fs.rmSync(directory, { recursive: true, force: true })
        for (const signal of signals) process.off(signal, forward)
    }
}

function launch(...args) {
    supervise(...args).then(
        (code) => (process.exitCode = code),
        () => {
            console.error('Could not supervise Cuttlely startup.')
            process.exitCode = 1
        }
    )
}

if (require.main === module) {
    const recovering = process.argv[2] === '--recover'
    launch('bash', process.argv.slice(recovering ? 3 : 2), { recovering })
}

module.exports = { directPostgres, launch }

import { setTimeout as sleep } from 'timers/promises'
import { parseArgs } from 'util'
import { claimCoordinatorRestart, COORDINATOR_RECOVERY_EXIT_CODE, restartInPlaceAvailable } from '../settings/restart'
import { retryableDatabaseStartup, plainReason, withTimeout } from '../startup/databaseHealth'
import { applicationPostgresOptions } from '../settings/applicationPostgres'
import { startStartingPage } from '../startup/startingPage'
import { launchEnvironment } from './launchEnvironment'

type RecoveryOptions = {
    log: { warn(line: string): void; error(line: string): void }
    probe?: () => Promise<void>
    env?: NodeJS.ProcessEnv
    wait?: (ms: number) => Promise<void>
    exit?: (code: number) => void
    exec?: typeof process.execve | null
    uptime?: () => number
}

export const isRecoveryStart = (env = launchEnvironment) => Boolean(Number(env.CUTTLELY_COORDINATOR_RECOVERY))

export function retryRecoveryStart(error: unknown, env = launchEnvironment): boolean {
    const failure = error as { status?: number; retryable?: boolean } | undefined
    return isRecoveryStart(env) && failure?.status !== 409 && (failure?.retryable ?? retryableDatabaseStartup(error))
}

export function recoveryRefusal(error: Error): string {
    // Storage selection already supplies operator-safe guidance. Other errors can include SQL or host details.
    if ((error as NodeJS.ErrnoException).code === 'STORAGE_START_FAILED') return error.message
    return 'Coordinator recovery stopped before startup completed. Verify the installation key, database and storage configuration before restarting.'
}

// TypeORM's ordinary pool has no acquisition or query deadline. Racing its query alone can
// exhaust the pool with abandoned requests. Use the same connection settings and retire each probe.
async function probeDatabase(env: NodeJS.ProcessEnv) {
    const { Client } = require('pg')
    const client = new Client({ ...applicationPostgresOptions(env), connectionTimeoutMillis: 3000, query_timeout: 3000 })
    client.on('error', () => {})
    try {
        await client.connect()
        await client.query('SELECT 1')
    } finally {
        await client.end()
    }
}

// Only the launcher's helper or a fresh direct process may wait. No application pools exist yet.
export async function waitForRecovery({ log, env = launchEnvironment, wait = sleep, probe = () => probeDatabase(env) }: RecoveryOptions) {
    const attempt = Math.min(6, Math.max(1, Number(env.CUTTLELY_COORDINATOR_RECOVERY) || 1))
    const delay = Math.min(60, 2 ** attempt)
    log.warn(`Restarting Cuttlely after coordinator loss in ${delay}s (attempt ${attempt}).`)
    await wait(delay * 1000)
    for (let n = 1; ; n++) {
        try {
            await withTimeout(probe(), 3000)
            return
        } catch (error) {
            if (!retryRecoveryStart(error, env)) throw new Error('Recovery probe refused. Check the PostgreSQL connection settings.')
            const seconds = Math.min(30, 2 ** (n - 1))
            log.warn(`Coordinator recovery probe ${n} failed (${plainReason(error)}). Retrying in ${seconds}s.`)
            await wait(seconds * 1000)
        }
    }
}

export async function recoveryBoot(web: boolean) {
    const stop = () => process.exit(0)
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
    require('../settings/loadServerEnv')
    // Direct command flags override host values. Read only connection inputs and never
    // apply safe boot or mutate the environment that the real settings bootstrap will see.
    const env = { ...process.env }
    if (!restartInPlaceAvailable()) {
        const names = [
            'PORT',
            'DATABASE_TYPE',
            'DATABASE_HOST',
            'DATABASE_PORT',
            'DATABASE_USER',
            'DATABASE_PASSWORD',
            'DATABASE_NAME',
            'DATABASE_SSL',
            'DATABASE_SSL_KEY_BASE64',
            'DATABASE_REJECT_UNAUTHORIZED'
        ]
        const options = Object.fromEntries(names.map((name) => [name, { type: 'string' as const }]))
        const { values } = parseArgs({ args: process.argv.slice(3), options, strict: false, allowPositionals: true })
        for (const name of names) if (typeof values[name] === 'string') env[name] = values[name]
    }
    const page = web ? await startStartingPage(Number(env.PORT) || (restartInPlaceAvailable() ? 43117 : 3000), env.HOST) : null
    try {
        await waitForRecovery({
            log: console,
            env,
            probe: async () => {
                if (!env.DATABASE_HOST) {
                    // A local installation can select PostgreSQL entirely through saved settings.
                    const { startRecords } = require('../settings/env-cli') as typeof import('../settings/env-cli')
                    for (const pair of startRecords(env, null, () => {}, { start: false })) {
                        const key = pair.slice(0, pair.indexOf('='))
                        if (key.startsWith('DATABASE_')) env[key] = pair.slice(key.length + 1)
                    }
                }
                if (env.DATABASE_TYPE !== 'postgres') throw new Error('PostgreSQL configuration required.')
                await probeDatabase(env)
            }
        })
    } finally {
        await page?.close()
        process.off('SIGTERM', stop)
        process.off('SIGINT', stop)
    }
}

if (require.main === module) {
    recoveryBoot(process.argv[2] === 'start').catch(() => {
        console.error('Coordinator recovery could not start. Check the database configuration.')
        process.exit(1)
    })
}

// Never yield to another application callback after loss. Exit or exec closes every remaining
// descriptor, including checked-out connections and sockets held by other threads.
export function coordinatorRecovery({
    log,
    env = launchEnvironment,
    exit = process.exit,
    exec = process.execve,
    uptime = process.uptime
}: RecoveryOptions) {
    let stopped = false
    let running = false
    function replace() {
        if (running) return
        running = true
        if (stopped) return exit(0)
        claimCoordinatorRestart()
        if (restartInPlaceAvailable(env)) return exit(COORDINATOR_RECOVERY_EXIT_CODE)
        const previous = uptime() >= 600 ? 0 : Number(env.CUTTLELY_COORDINATOR_RECOVERY) || 0
        const attempt = Math.min(6, Math.max(0, Math.floor(previous)) + 1)
        try {
            exec?.(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
                ...env,
                CUTTLELY_COORDINATOR_RECOVERY: String(attempt)
            })
        } catch {
            // An exec error can include private launch inputs.
        }
        log.error('Coordinator recovery unavailable. Restart Cuttlely manually to verify storage.')
        return exit(1)
    }
    return {
        failed: ({ code }: { code: string }) => {
            if (code === 'coordinator_connection_lost') return replace()
        },
        retryStart: replace,
        cancel: () => {
            stopped = true
        }
    }
}

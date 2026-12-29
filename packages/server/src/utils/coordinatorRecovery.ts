import { setTimeout as sleep } from 'timers/promises'
import { claimCoordinatorRestart, COORDINATOR_RECOVERY_EXIT_CODE, restartInPlaceAvailable } from '../settings/restart'
import { retryableDatabaseStartup, plainReason, withTimeout } from '../startup/databaseHealth'
import { applicationPostgresOptions } from '../settings/applicationPostgres'
import { launchEnvironment } from './launchEnvironment'

type RecoveryOptions = {
    log: { warn(line: string): void; error(line: string): void }
    probe?: () => Promise<void>
    busy?: () => boolean
    shutdown?: () => Promise<void>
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
async function probeDatabase() {
    const { Client } = require('pg')
    const client = new Client({ ...applicationPostgresOptions(process.env), connectionTimeoutMillis: 3000, query_timeout: 3000 })
    client.on('error', () => {})
    try {
        await client.connect()
        await client.query('SELECT 1')
    } finally {
        await client.end()
    }
}

// The launcher's counter lives outside the application. A direct start carries it across execve.
export function coordinatorRecovery(options: RecoveryOptions) {
    const { log, env = launchEnvironment, wait = sleep, exit = process.exit, exec = process.execve, uptime = process.uptime } = options
    const supervised = restartInPlaceAvailable(env)
    let stopped = false
    let running = false
    const manual = () => log.error('Coordinator recovery unavailable. Restart Cuttlely manually to verify storage.')

    async function replace(startFailed: boolean) {
        if (stopped || running) return
        running = true
        if (!supervised && !exec) return manual()
        // A settings restart can be cancelled by its final idle check. Wait for that decision.
        while (!stopped && !claimCoordinatorRestart()) await wait(250)
        if (stopped) return
        if (!startFailed) {
            for (let i = 0; i < 120 && !stopped && options.busy?.(); i++) await wait(250)
            for (let attempt = 1; !stopped; attempt++) {
                const seconds = Math.min(30, 2 ** (attempt - 1))
                await wait(seconds * 1000)
                if (stopped) return
                try {
                    await withTimeout((options.probe ?? probeDatabase)(), 3000)
                    break
                } catch (error) {
                    log.warn(`Coordinator recovery probe ${attempt} failed after waiting ${seconds}s (${plainReason(error)}).`)
                }
            }
        }
        if (stopped) return
        const previous = uptime() >= 600 ? 0 : Number(env.CUTTLELY_COORDINATOR_RECOVERY) || 0
        const attempt = Math.min(6, Math.max(0, Math.floor(previous)) + 1)
        if (!supervised) {
            const seconds = Math.min(60, 2 ** attempt)
            log.warn(`Replacing process after coordinator loss in ${seconds}s (attempt ${attempt}).`)
            await wait(seconds * 1000)
        }
        if (stopped) return
        if (!startFailed && options.shutdown) {
            try {
                await withTimeout(options.shutdown(), 5000)
            } catch {
                log.warn('Coordinator recovery drain did not finish. Continuing replacement.')
            }
        }
        if (stopped) return
        if (supervised) return exit(COORDINATOR_RECOVERY_EXIT_CODE)
        try {
            exec!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
                ...env,
                CUTTLELY_COORDINATOR_RECOVERY: String(attempt)
            })
        } catch {
            manual()
        }
    }
    return {
        failed: ({ code }: { code: string }) => {
            if (code === 'coordinator_connection_lost') return replace(false)
        },
        retryStart: () => replace(true),
        cancel: () => {
            stopped = true
        }
    }
}

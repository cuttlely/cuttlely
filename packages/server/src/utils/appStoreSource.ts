import { databaseConnectionLost, retryableDatabaseStartup } from '../startup/databaseHealth'
import { isDraining, runsInProgress, setStorageJobsStopped, storageJobSignal } from '../settings/runs'
import { disconnectPostgresSettings } from '../settings/postgres'
import { applicationStorageDependencies } from '../settings/storageDependencies'
import fs from 'fs'
import { SettingsError } from '../settings/service'
import type { NextFunction, Request, Response } from 'express'
import path from 'path'
import { pathToFileURL } from 'url'
import { performance } from 'perf_hooks'
import { DataSource, QueryRunner } from 'typeorm'
import type { PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver'

// The server build targets CommonJS, and tsc rewrites import() into require().
// require() cannot load the ESM harness package, so keep a real dynamic import.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>

type Log = { info: (message: string) => void; warn: (message: string) => void; error: (message: string) => void }
type SessionDiagnostics = {
    driverCode: string | null
    connectionAgeMs: number
    lastSuccessfulQueryAgeMs: number | null
    backendPid?: number
}
export type AppStoreSource = {
    ownsConnection: (candidate: unknown) => boolean
    dialect: string
    session: () => Promise<{
        execute: (
            sql: string,
            params?: unknown[]
        ) => Promise<{ rows: any[]; fields: { name: string; dataTypeID: number }[]; affected: number }>
        onLost: (listener: () => void) => void
        diagnostics: (error?: unknown) => SessionDiagnostics
        release: (error?: Error) => void
    }>
    query: (sql: string, params?: unknown[]) => Promise<any[]>
    transaction: <T>(work: (tx: { query: (sql: string, params?: unknown[]) => Promise<any[]> }) => Promise<T>) => Promise<T>
}

async function rows(runner: QueryRunner, sql: string, params: unknown[] = []): Promise<any[]> {
    const result = await runner.query(sql, params as any[], true)
    return result.records || []
}

// Harness stores that follow the application database (#516) use the app's own pool and SSL settings.
export function makeAppStoreSource(dataSource: DataSource): AppStoreSource {
    const dialect = String(dataSource.options?.type || process.env.DATABASE_TYPE || 'sqlite')
        .trim()
        .toLowerCase()
    return {
        dialect,
        // Verify transaction affinity without exposing the underlying pool or its configuration.
        ownsConnection: (candidate) => candidate === dataSource,
        async session() {
            if (dialect !== 'postgres') throw new Error('ETL sessions require PostgreSQL.')
            const driver = dataSource.driver as PostgresDriver
            const [client, release] = await driver.obtainMasterConnection()
            const connectedAt = performance.now()
            let lastSuccessfulQueryAt: number | undefined
            let lost: Error | undefined
            let released = false
            let notify: (() => void) | undefined
            const onError = (error: Error) => {
                if (lost || released) return
                lost = error
                notify?.()
            }
            const onEnd = () => onError(new Error('The reserved PostgreSQL session ended.'))
            client.on('error', onError)
            client.on('end', onEnd)
            return {
                onLost: (listener) => {
                    notify = listener
                    if (lost) listener()
                },
                diagnostics: (error = lost) => {
                    const now = performance.now()
                    const code = (error as { code?: unknown })?.code
                    return {
                        driverCode: typeof code === 'string' && /^(?:[A-Z0-9]{5}|E[A-Z0-9_]{1,31})$/.test(code) ? code : null,
                        connectionAgeMs: Math.max(0, Math.floor(now - connectedAt)),
                        lastSuccessfulQueryAgeMs:
                            lastSuccessfulQueryAt === undefined ? null : Math.max(0, Math.floor(now - lastSuccessfulQueryAt)),
                        ...(Number.isSafeInteger(client.processID) && client.processID > 0 ? { backendPid: client.processID } : {})
                    }
                },
                async execute(sql, params = []) {
                    if (lost) throw lost
                    if (released) throw new Error('The reserved PostgreSQL session is closed.')
                    try {
                        const result = await client.query(sql, params)
                        lastSuccessfulQueryAt = performance.now()
                        return { rows: result.rows, fields: result.fields, affected: result.rowCount ?? 0 }
                    } catch (error) {
                        // An active query can reject before pg emits the socket's end event.
                        if (databaseConnectionLost(error)) onError(error as Error)
                        throw error
                    }
                },
                release: (error) => {
                    if (released) return
                    released = true
                    client.removeListener('error', onError)
                    client.removeListener('end', onEnd)
                    release(error || lost)
                }
            }
        },
        async query(sql, params = []) {
            const runner = dataSource.createQueryRunner()
            try {
                return await rows(runner, sql, params)
            } finally {
                await runner.release()
            }
        },
        async transaction(work) {
            const runner = dataSource.createQueryRunner()
            await runner.connect()
            try {
                await runner.startTransaction()
                const result = await work({ query: (sql, params = []) => rows(runner, sql, params) })
                await runner.commitTransaction()
                return result
            } catch (error) {
                if (runner.isTransactionActive) await runner.rollbackTransaction()
                throw error
            } finally {
                await runner.release()
            }
        }
    }
}

export async function loadStoreModule(pkg: string, file: string) {
    let dir = __dirname
    for (let i = 0; i < 8; i += 1) {
        const candidates = [path.join(dir, 'packages', pkg, file), path.join(dir, pkg, file)]
        const candidate = candidates.find((item) => fs.existsSync(item))
        if (candidate) return importEsm(pathToFileURL(candidate).href)
        dir = path.dirname(dir)
    }
    throw new Error('Storage module could not be loaded.')
}

// pg.Pool.end stops new checkouts but waits for borrowers. Track every checkout from
// registration onward, including retained query runners and the coordinator itself.
function watchPostgresPools(dataSource: DataSource) {
    const driver = dataSource.driver as PostgresDriver
    const pools = [driver?.master, ...(driver?.slaves ?? [])].filter(Boolean)
    type Client = { end(): Promise<void> }
    const active = new Set<Client>()
    for (const pool of pools) {
        pool.on('acquire', (client: Client) => active.add(client))
        pool.on('release', (_error: unknown, client: Client) => active.delete(client))
        pool.on('remove', (client: Client) => active.delete(client))
    }
    return () => {
        for (const pool of pools) void pool.end().catch(() => {})
        for (const client of active) void client.end().catch(() => {})
        disconnectPostgresSettings()
    }
}

// Runs in initDatabase, before the server listens and before the Dash Flows scheduler starts.
// PostgreSQL members check durable upgrade state before selecting their side stores.
export async function registerAppStoreSource<FileStore = unknown>(
    dataSource: DataSource,
    log: Log,
    loadModule = loadStoreModule,
    options: {
        versionHistory?: {
            inspect(): Promise<{ head: string; bytes: number } | null>
            copy(source: AppStoreSource, expected: string | null): Promise<void>
            select(source: AppStoreSource | null): Promise<void>
        }
        pausePredictions?: (paused: boolean) => void
        worker?: boolean
        newPostgresApplication?: boolean
        fileRoots?: { blobs: string; uploads: string }
        selectFiles?: (store: FileStore | null) => void
    } = {}
): Promise<unknown> {
    const source = makeAppStoreSource(dataSource)
    if (source.dialect === 'postgres') {
        try {
            const { startStorageUpgrade } = await loadModule('etl', 'storage-upgrade.mjs')
            coordinator = await startStorageUpgrade({
                source,
                log,
                ...options,
                disconnect: watchPostgresPools(dataSource),
                onFailure: (failure: CoordinatorFailure) => {
                    try {
                        setStorageJobsStopped(true)
                        options.pausePredictions?.(true)
                    } finally {
                        failureListener?.(failure)
                    }
                },
                // Run on the exclusive lock holder before permitting an upgrade or resuming jobs.
                // A single statement settles both records even if this connection drops during cleanup.
                settleStoppedJobs: (query: AppStoreSource['query']) =>
                    query(`WITH stopped AS (
                        UPDATE execution SET state='TERMINATED', "stoppedDate"=now(), "updatedDate"=now()
                        WHERE state='INPROGRESS' AND "coordinatorPid"=pg_backend_pid()
                    )
                    UPDATE schedule_trigger_log SET status='FAILED', error='Stopped for a storage upgrade.'
                    WHERE status='RUNNING' AND substring(id::text, 15, 1)='5'`),
                onJobsStopped: (stopped: boolean) => {
                    if (coordinator?.failure()) return
                    setStorageJobsStopped(stopped)
                    options.pausePredictions?.(stopped)
                },
                inspectDependencies: (etl: Parameters<typeof applicationStorageDependencies>[1]) =>
                    applicationStorageDependencies((sql) => source.query(sql), etl)
            })
            return
        } catch (error) {
            if (error instanceof Error && (error as Error & { status?: number }).status === 409)
                throw Object.assign(error, { code: 'STORAGE_START_FAILED' })
            const retryable = retryableDatabaseStartup(error)
            const message = retryable
                ? 'Storage selection failed. Restore PostgreSQL connectivity and restart.'
                : 'Storage validation failed. Preserve both copies and verify the database backup, version history, local files and installation key before restarting.'
            throw Object.assign(new Error(message), { code: 'STORAGE_START_FAILED', retryable })
        }
    }
    try {
        const { initDashStore } = await loadModule('harness', 'dashflows-postgres.mjs')
        return await initDashStore({ source: makeAppStoreSource(dataSource), log })
    } catch (error) {
        log.warn(
            `Dash Flows storage check failed (${
                (error as any)?.code || 'error'
            }). Dash Flows serves dashflows.sqlite if it is present; while only dashflows.sqlite.migrated is present, its requests answer 503.`
        )
        return undefined
    }
}

type CoordinatorFailure = { code: string; message: string }
type Coordinator = {
    memberPid: number
    liveMembers: string
    validateWriter: (query: (sql: string, params: unknown[]) => Promise<any[]>) => Promise<void>
    tryLease: (key: string) => Promise<(() => Promise<void>) | null>
    jobsPaused: () => boolean
    paused: () => boolean
    failure: () => CoordinatorFailure | null
    progress: () => { activity: { action: string; message: string; startedAt: number } | null; failure: CoordinatorFailure | null }
    status: () => Promise<unknown>
    close: () => Promise<void>
    transition: (
        action: string,
        options: { availableBytes?: number; confirm?: string; drain: () => void; jobsBusy: () => boolean }
    ) => Promise<unknown>
}
let coordinator: Coordinator | undefined
let admitted = 0
let failureListener: ((failure: CoordinatorFailure) => void) | undefined

export function setCoordinatorFailureListener(listener?: typeof failureListener) {
    failureListener = listener
    // The reserved session can disappear while the rest of the application is still starting.
    const failure = coordinator?.failure()
    if (failure) listener?.(failure)
}

export const storageCoordinatorFailure = () => coordinator?.failure()

export const storageJobsBlocked = () =>
    isDraining() || Boolean(coordinator?.failure() || coordinator?.paused() || coordinator?.jobsPaused())

// A job can finish a database write while the reserved session's disconnect event is still pending.
// Validate on the same transaction immediately before TypeORM commits it.
export async function writeStorageJob<T>(
    source: DataSource,
    write: (db: Pick<DataSource, 'getRepository' | 'query'>) => Promise<T>
): Promise<T> {
    const signal = storageJobSignal()
    signal.throwIfAborted()
    const owner = coordinator
    if (!owner) return write(source)
    return source.transaction(async (manager) => {
        signal.throwIfAborted()
        const result = await write(manager)
        await owner.validateWriter((sql, params) => manager.query(sql, params))
        signal.throwIfAborted()
        return result
    })
}

let pendingStartup: (() => void) | undefined
export function whenStorageReady(start: () => void) {
    if (coordinator?.paused()) pendingStartup = start
    else if (!storageJobsBlocked()) start()
}

export async function leaseScheduleOccurrence(id: string) {
    if (!coordinator || storageJobsBlocked()) return null
    return coordinator.tryLease('schedule:' + id)
}

// Both initial dispatch and human-input continuation record the owner in the state-change transaction.
export async function recordExecutionOwner(db: Pick<DataSource, 'query'>, id: string) {
    if (coordinator) await db.query('UPDATE execution SET "coordinatorPid"=$1 WHERE id=$2', [coordinator.memberPid, id])
}

let recheckWork: (() => Promise<void>) | undefined
let recheckTimer: NodeJS.Timeout | undefined

function warnRecheck() {
    console.warn('Could not check interrupted work. Retrying after the next interval.')
}

// PostgreSQL may retain the old session beyond replacement startup. A live owner
// can lose its lock later, so repeat the guarded updates without replaying work.
export async function reconcileInterruptedWork(dataSource: DataSource, intervalMs = 30000) {
    const owner = coordinator
    if (!owner) return
    let running = false
    const check = async () => {
        if (running || recheckWork !== check || owner !== coordinator || owner.failure()) return
        clearTimeout(recheckTimer)
        running = true
        try {
            if (!storageJobsBlocked()) await settleInterruptedWork(dataSource, owner.liveMembers)
        } finally {
            running = false
            if (recheckWork === check && !owner.failure()) {
                recheckTimer = setTimeout(() => {
                    void check().catch(warnRecheck)
                }, intervalMs)
                recheckTimer.unref()
            }
        }
    }
    recheckWork = check
    await check()
}

async function settleInterruptedWork(dataSource: DataSource, liveMembers: string) {
    await writeStorageJob(dataSource, async (db) => {
        // UUIDv5 receipts hold an occurrence lease. Older, untagged work has no provable owner.
        await db.query(`UPDATE schedule_trigger_log
            SET status='FAILED', error='Schedule interrupted. Check external results before retrying.'
            WHERE status='RUNNING' AND substring(id::text, 15, 1)='5'
            AND pg_try_advisory_xact_lock(hashtextextended('schedule:' || id::text, 517))`)
        await db.query(`UPDATE execution SET state='TERMINATED', "stoppedDate"=now(), "updatedDate"=now()
            WHERE state='INPROGRESS' AND "coordinatorPid" IS NOT NULL AND "coordinatorPid" NOT IN (${liveMembers})`)
    })
}

export function sideStoreAdmission(req: Request, res: Response, next: NextFunction) {
    const failure = storageCoordinatorFailure()
    if (req.method === 'GET' && req.path === '/api/v1/ping/storage-upgrade')
        return res.json({ paused: coordinator?.paused() || false, ...(failure && { reason: failure.code }) })
    if (req.method === 'GET' && req.path === '/api/v1/server-settings') return next()
    if (
        !coordinator ||
        !req.path.startsWith('/api/') ||
        /^\/api\/v1\/(?:server-settings\/storage(?:\/|$)|auth(?:\/|$)|ping(?:\/|$))/.test(req.path)
    )
        return next()
    if (!failure && coordinator.jobsPaused() && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return res.status(503).json({ code: 'jobs_paused', message: 'Jobs are paused for the storage upgrade.' })
    }
    if (failure || coordinator.paused()) {
        res.setHeader('Retry-After', '30')
        return res.status(503).json(failure || { code: 'store_moving', message: 'Storage upgrade in progress. Try again in 30 seconds.' })
    }
    admitted++
    res.once('close', () => {
        admitted--
    })
    next()
}

export const storageProgress = () => coordinator?.progress() || { activity: null, failure: null }
export const storageStatus = () => coordinator?.status() || { available: false }
export async function changeSideStores(
    action: 'upgrade' | 'rollback' | 'stop-jobs' | 'check-stop' | 'resume-jobs',
    body: { availableBytes?: number; confirm?: string } = {}
) {
    if (!coordinator) throw new SettingsError(409, 'STORAGE_UPGRADE', 'Storage upgrades require a PostgreSQL application database.')
    try {
        const result = await coordinator.transition(action, {
            availableBytes: body?.availableBytes,
            confirm: body?.confirm,
            jobsBusy: () => admitted > 0 || runsInProgress() > 0,
            drain: () => {
                if (admitted || runsInProgress())
                    throw Object.assign(new Error('Wait for current requests and background runs to finish and retry.'), { status: 409 })
            }
        })
        if (!storageJobsBlocked() && ['upgrade', 'rollback', 'resume-jobs'].includes(action)) await recheckWork?.().catch(warnRecheck)
        if (pendingStartup && !storageJobsBlocked()) {
            const start = pendingStartup
            pendingStartup = undefined
            start()
        }
        return result
    } catch (error) {
        const failure = storageCoordinatorFailure()
        if (failure) throw new SettingsError(503, failure.code, failure.message)
        if (error instanceof Error && (error as Error & { status?: number }).status === 409)
            throw new SettingsError(409, 'STORAGE_UPGRADE', error.message)
        throw new SettingsError(
            503,
            'STORAGE_UPGRADE',
            'The storage operation could not finish. Check the database connection, schema and backup disk, then resume from Server Settings.'
        )
    }
}
export async function closeSideStores() {
    pendingStartup = undefined
    recheckWork = undefined
    clearTimeout(recheckTimer)
    await coordinator?.close()
    coordinator = undefined
}

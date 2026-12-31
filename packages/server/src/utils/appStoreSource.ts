import { exitAfterCoordinatorLoss } from '../settings/coordinatorRecovery'
import { runsInProgress, setStorageJobsStopped } from '../settings/runs'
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
        queryActive: () => Promise<boolean>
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
                async queryActive() {
                    const [backend] = await dataSource.query("SELECT state = 'active' AS active FROM pg_stat_activity WHERE pid = $1", [
                        client.processID
                    ])
                    return backend?.active === true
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
                    const result = await client.query(sql, params)
                    lastSuccessfulQueryAt = performance.now()
                    return { rows: result.rows, fields: result.fields, affected: result.rowCount ?? 0 }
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

export async function prepareInitialStorage(source: DataSource, applicationDir: string): Promise<boolean> {
    if (source.options.type !== 'postgres' || !['1', 'true'].includes(process.env.CUTTLELY_APP_DATABASE_STORES || '')) return false
    const [application] = await source.query(`SELECT to_regclass('public.cuttlely_storage_pending') AS pending,
        NOT EXISTS (SELECT FROM pg_tables WHERE schemaname=current_schema()
        AND tablename NOT IN ('cuttlely_server_settings','cuttlely_installation_key')) AS fresh`)
    if (!application.fresh && !application.pending) return false
    if (fs.existsSync(path.join(applicationDir, 'database.sqlite'))) {
        throw Object.assign(new Error('Found an existing SQLite application. Copy the original installation before switching databases.'), {
            code: 'STORAGE_START_FAILED',
            status: 409
        })
    }
    // Migrations commit before the coordinator can save its first upgrade record.
    // Only an empty application may leave this signal for a later boot.
    if (application.fresh) await source.query('CREATE TABLE public.cuttlely_storage_pending ()')
    return application.fresh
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
                onCoordinatorLost: exitAfterCoordinatorLoss,
                onJobsStopped: (stopped: boolean) => {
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
            throw Object.assign(new Error('Storage selection failed. Restore PostgreSQL connectivity and restart.'), {
                code: 'STORAGE_START_FAILED'
            })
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
    workOwner?: string
    ownerGone: (owner: string) => Promise<boolean>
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

// Only web startup registers a direct execution owner. Broker workers never enter this path.
let directOwner: string | undefined
export const workOwner = () => directOwner

export async function settleInterruptedWork(dataSource: DataSource, queueOnly = false) {
    if (dataSource.options.type !== 'postgres' || !coordinator?.workOwner) return
    const recovery = await loadStoreModule('etl', 'interrupted-work.mjs')
    directOwner = await recovery.settleInterruptedWork(makeAppStoreSource(dataSource), coordinator, queueOnly)
}

export const storageCoordinatorFailure = () => coordinator?.failure()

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
        return await coordinator.transition(action, {
            availableBytes: body?.availableBytes,
            confirm: body?.confirm,
            jobsBusy: () => admitted > 0 || runsInProgress() > 0,
            drain: () => {
                if (admitted) throw Object.assign(new Error('Wait for current application requests to finish and retry.'), { status: 409 })
            }
        })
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
    directOwner = undefined
    await coordinator?.close()
    coordinator = undefined
}

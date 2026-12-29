import { initializeRuntimeSessions, runtimeTables } from './runtime-sessions.mjs'
import { inventoryRuntimeFiles, copyRuntimeFiles, restoreRuntimeFiles, runtimeSnapshotKey } from './migrate-runtime-files.mjs'
import { inventoryPrompts, copyPrompts, restorePrompts } from './migrate-profile-prompts.mjs'
import { verifiedHostFiles } from './host-files.mjs'
import { selectPredictionFiles } from '../harness/prediction-files.mjs'
import { uploadsRoot } from './paths.mjs'
import { selectEtlUploads } from './stored-uploads.mjs'
import { openPostgresFiles } from './postgres-files.mjs'
import { uploadEntries, inventoryUploads, copyUploads, matchingDurableUploads } from './migrate-uploads.mjs'
import { copyHarnessRecords, harnessRecordInventory } from './migrate-harness-records.mjs'
import { dataRoot } from '../harness/paths.mjs'
import { publishedSessionScope } from '../harness/session-scope.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'
import { configureHarnessPostgres } from '../harness/side-store-postgres.mjs'
import {
    checkMembership,
    harnessPgConfig,
    liveMembers,
    membershipLock as lock,
    registerSideSchema
} from '../harness/side-store-identity.mjs'
import { hasActiveTryProfiles } from '../harness/profile.mjs'
import { reconcileAbandonedJobs, stopQueueJobs } from '../harness/queue.mjs'
import { interruptOpenRuns } from '../harness/history.mjs'
import { pauseStorage, runningStorageJobs, stopJobs, resumeJobs } from '../harness/side-store-maintenance.mjs'
import { closeQueueDb } from '../harness/lock.mjs'
import { closeSessions } from '../harness/session.mjs'
import { appDatabaseStoresOn, dashStore, defaultDashFile, setDashStore } from '../harness/dashflows.mjs'
import { copyDashStoreToAppDb, initDashStore, openPostgresDashStore } from '../harness/dashflows-postgres.mjs'
import { closeDb, SCHEMA_VERSION } from './db.mjs'
import { gate, drained, useBackend as selectEtlBackend } from './store.mjs'
import { scheduleBusy as etlScheduleBusy } from './schedule.mjs'
import { scheduleBusy as harnessScheduleBusy } from '../harness/schedule.mjs'
import { abortActiveRuns, hasActiveRuns, stopEtlJobs } from './runner.mjs'
import { LocalVectorStore } from './stores.mjs'
import { missingPrivilege, openPostgresEtlStore } from './store-postgres.mjs'
import { copyEtlSnapshot, copyHarnessSnapshot, copyVectorSnapshot, snapshotSqlite, sqliteFingerprint } from './migrate-postgres.mjs'
import { discover, etlDependencyContext, fileFor, inspectStore, inspectRuntime } from './upgrade-inventory.mjs'

const control = 'cuttlely_storage.upgrade'
const progressing = (phase) => ['copying', 'retiring', 'restoring'].includes(phase)
const refuse = (message) => {
    throw Object.assign(new Error(message), { status: 409 })
}
const sum = async (file) => {
    const hash = createHash('sha256')
    for await (const block of fs.createReadStream(file)) hash.update(block)
    return hash.digest('hex')
}
const backupsDir = () => path.join(dataRoot(), 'side-store-backups')
const backupFile = (entry) => {
    if (!/^storage-backup-[a-zA-Z0-9]+$/.test(entry.backup || '')) refuse('Missing upgrade backup reference.')
    return path.join(backupsDir(), entry.backup, 'store.sqlite')
}

export async function startStorageUpgrade({
    source,
    log = console,
    config = harnessPgConfig(),
    enabled = appDatabaseStoresOn(),
    worker = false,
    inspectDependencies,
    fileRoots,
    selectFiles,
    predictionFiles,
    blobTarget = 'postgres',
    versionHistory,
    onJobsStopped = () => {},
    settleStoppedJobs,
    disconnect = () => {},
    onFailure = () => {},
    newPostgresApplication = false,
    heartbeatIntervalMs = 5 * 60 * 1000,
    heartbeatTimeoutMs = 10 * 1000
}) {
    const member = await source.session()
    const lifetime = new AbortController()
    const connectedAt = performance.now()
    let lastSuccessfulQueryAt = null
    let pendingQueries = 0
    let heartbeatTimer = null
    let heartbeatFlight = null
    let cancelHeartbeat = null
    let closing = false
    const execute = async (sql, params = []) => {
        // A heartbeat never queues behind storage work. Storage work arriving during
        // its one bounded query waits here instead of accumulating in the pg client.
        if (heartbeatFlight) await heartbeatFlight
        if (memberLost)
            throw Object.assign(new Error(failure?.message || 'The storage coordinator is closed.'), {
                code: failure?.code || 'coordinator_closed'
            })
        pendingQueries++
        try {
            const result = await member.execute(sql, params)
            lastSuccessfulQueryAt = performance.now()
            return result
        } finally {
            pendingQueries--
        }
    }
    const q = async (sql, params = []) => (await execute(sql, params)).rows
    // All migration SQL, including the copy helpers' transactions, runs on the lock holder.
    // PostgreSQL rolls back an unfinished copy when that backend dies, even before JS notices.
    const migration = {
        dialect: source.dialect,
        query: q,
        session: async () => ({
            execute,
            release(error) {
                if (error) connectionLost(error)
            }
        }),
        async transaction(work) {
            await q('BEGIN')
            try {
                const result = await work({ query: q })
                await q('COMMIT')
                return result
            } catch (error) {
                if (!memberLost) await q('ROLLBACK').catch(connectionLost)
                throw error
            }
        }
    }
    let state = { phase: 'sqlite', files: [] }
    const leases = new Set()
    // A lease uses nonblocking SQL, but a silent socket can still stall it and
    // keep every idle heartbeat from running. Copy transactions have no such limit.
    async function leaseQuery(sql, key) {
        if (heartbeatFlight) await heartbeatFlight
        requireMembership()
        let timer
        const timeout = Object.assign(new Error('The coordinator lease query timed out.'), { code: 'ETIMEDOUT' })
        try {
            return await Promise.race([
                q(sql, [key]),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(timeout), heartbeatTimeoutMs)
                    timer.unref?.()
                })
            ])
        } catch (error) {
            if (error === timeout && !closing && !memberLost) {
                connectionLost(error)
                member.release(error)
            }
            throw error
        } finally {
            clearTimeout(timer)
        }
    }
    async function tryLease(key) {
        if (failure || closing || activity || leases.has(key)) return null
        leases.add(key)
        try {
            if (!(await leaseQuery('SELECT pg_try_advisory_lock(hashtextextended($1,517)) AS ok', key))[0].ok) {
                leases.delete(key)
                return null
            }
            return async () => {
                try {
                    if (!memberLost && !closing) await leaseQuery('SELECT pg_advisory_unlock(hashtextextended($1,517))', key)
                } finally {
                    leases.delete(key)
                }
            }
        } catch (error) {
            leases.delete(key)
            throw error
        }
    }
    let holdingStopLock = false
    let stopComplete = false
    async function releaseJobPause(unlock = true) {
        if (!holdingStopLock) return
        if (unlock) await q('SELECT pg_advisory_unlock(' + lock + ')')
        holdingStopLock = false
        stopComplete = false
        waitingFor = []
        if (!failure) {
            resumeJobs()
            onJobsStopped(false)
        }
    }
    let activity = null
    let waitingFor = []
    function requireMembership() {
        if (failure) throw Object.assign(new Error(failure.message), { code: failure.code })
        if (closing) throw new Error('The storage coordinator is closing.')
    }
    function stage(message) {
        requireMembership()
        activity = { ...activity, message }
    }
    let memberLost = false
    let failure = null
    function maintenance(on) {
        const blocked = on || closing || Boolean(failure)
        pauseStorage(blocked, failure)
        if (blocked) gate.close(failure)
        else gate.open()
    }
    function fail(code, message, diagnostics) {
        if (failure && code !== 'coordinator_connection_lost') return
        failure = { code, message }
        clearTimeout(heartbeatTimer)
        heartbeatTimer = null
        try {
            maintenance(true)
            if (memberLost) disconnect()
            lifetime.abort(Object.assign(new Error(message), { code }))
            if (memberLost) closeStores()
            stopJobs()
            abortActiveRuns()
            log.error?.(`${code}: ${message}${diagnostics ? ` ${JSON.stringify(diagnostics)}` : ''}`)
        } finally {
            onFailure(failure)
        }
    }
    function connectionLost(error) {
        if (memberLost || closing) return
        memberLost = true
        const now = performance.now()
        const observed = member.diagnostics?.(error)
        const age = (value, fallback) => (Number.isSafeInteger(value) && value >= 0 ? value : fallback)
        const code = observed?.driverCode || error?.code
        const diagnostics = {
            driverCode: typeof code === 'string' && /^(?:[A-Z0-9]{5}|E[A-Z0-9_]{1,31})$/.test(code) ? code : null,
            connectionAgeMs: age(observed?.connectionAgeMs, Math.max(0, Math.floor(now - connectedAt))),
            lastSuccessfulQueryAgeMs: age(
                observed?.lastSuccessfulQueryAgeMs,
                lastSuccessfulQueryAt === null ? null : Math.max(0, Math.floor(now - lastSuccessfulQueryAt))
            ),
            ...(Number.isSafeInteger(observed?.backendPid) && observed.backendPid > 0 ? { backendPid: observed.backendPid } : {})
        }
        fail(
            'coordinator_connection_lost',
            'The storage coordinator lost its PostgreSQL connection. Storage is unavailable until restart.',
            diagnostics
        )
        cancelHeartbeat?.(error || new Error('The reserved PostgreSQL session ended.'))
    }
    member.onLost?.(() => connectionLost())
    function scheduleHeartbeat() {
        if (closing || failure) return
        heartbeatTimer = setTimeout(runHeartbeat, heartbeatIntervalMs)
        heartbeatTimer.unref?.()
    }
    async function runHeartbeat() {
        heartbeatTimer = null
        if (closing || failure) return
        // Storage copying may spend a long time on files or other pooled sessions.
        // It is safe to ping while that work is active, provided this member is idle.
        if (pendingQueries) return scheduleHeartbeat()
        heartbeatFlight = (async () => {
            let deadline
            try {
                await Promise.race([
                    Promise.resolve().then(() => {
                        if (closing || memberLost) throw new Error('The storage coordinator is closed.')
                        return member.execute('SELECT 1')
                    }),
                    new Promise((_, reject) => {
                        cancelHeartbeat = reject
                        deadline = setTimeout(
                            () => reject(Object.assign(new Error('The coordinator heartbeat timed out.'), { code: 'ETIMEDOUT' })),
                            heartbeatTimeoutMs
                        )
                        deadline.unref?.()
                    })
                ])
                lastSuccessfulQueryAt = performance.now()
            } catch (error) {
                if (closing) memberLost = true
                else connectionLost(error)
                // Discard the reserved connection: racing a pg query alone would
                // leave its active query and subsequent work pending indefinitely.
                try {
                    await member.release(error)
                } catch {
                    // Admission stays closed even if disposal itself fails.
                }
            } finally {
                clearTimeout(deadline)
                cancelHeartbeat = null
            }
        })()
        try {
            await heartbeatFlight
        } finally {
            heartbeatFlight = null
            scheduleHeartbeat()
        }
    }
    function closeStores() {
        closeDb()
        closeQueueDb()
        closeSessions()
        LocalVectorStore.closeAll()
        if (!state.pilot) setDashStore(null)
    }
    async function save(next) {
        await q(`INSERT INTO ${control} (id,state) VALUES (1,$1) ON CONFLICT (id) DO UPDATE SET state=excluded.state`, [
            JSON.stringify(next)
        ])
        state = next
    }
    // A retained handle can outlive API admission. Check after pool acquisition, at each
    // statement and at COMMIT. Discard open transactions even when input has stopped arriving.
    const borrowed = new Set()
    let memberPid
    lifetime.signal.addEventListener('abort', () => {
        for (const release of borrowed) release(lifetime.signal.reason)
    })
    async function validateWriter(query) {
        requireMembership()
        try {
            await checkMembership(query, memberPid)
        } catch (error) {
            if (error.code === 'coordinator_connection_lost') connectionLost()
            throw error
        }
        requireMembership()
    }
    async function borrow() {
        requireMembership()
        const client = await source.session()
        function release(error) {
            if (borrowed.delete(release)) client.release(error)
        }
        borrowed.add(release)
        if (lifetime.signal.aborted) release(lifetime.signal.reason)
        requireMembership()
        return {
            ...client,
            release,
            async execute(sql, params = []) {
                requireMembership()
                if (!borrowed.has(release)) throw new Error('The storage transaction has ended.')
                if (sql === 'COMMIT') await validateWriter(async (sql, params) => (await client.execute(sql, params)).rows)
                return client.execute(sql, params)
            }
        }
    }
    async function pooledTransaction(work) {
        const session = await borrow()
        try {
            await session.execute('BEGIN')
            const result = await work({ query: async (sql, params) => (await session.execute(sql, params)).rows })
            await session.execute('COMMIT')
            return result
        } catch (error) {
            session.release(error)
            throw error
        } finally {
            session.release()
        }
    }
    const pooled = {
        session: borrow,
        transaction: pooledTransaction,
        query: (sql, params) => pooledTransaction((tx) => tx.query(sql, params))
    }
    async function activate() {
        closeStores()
        // The initialized stores keep this source. Only switch to the ordinary pool once
        // every schema and local restore has finished on the reserved member.
        let backend = migration
        const selected = {
            dialect: source.dialect,
            ownsConnection: source.ownsConnection,
            session: () => backend.session(),
            query: (sql, params) => backend.query(sql, params),
            transaction: (work) => backend.transaction(work)
        }
        await versionHistory?.select(state.phase === 'postgres' ? selected : null)
        if (state.phase === 'postgres') {
            selectEtlBackend({ ...(await openPostgresEtlStore(selected)), tryLease })
            configureHarnessPostgres(config, { pid: memberPid, signal: lifetime.signal, onLost: connectionLost })
            const files = await openPostgresFiles(selected)
            await restoreRuntimeFiles(files, state.runtimeFiles, state.promptGeneration)
            await restorePrompts(files, state.prompts, state.promptGeneration)
            await initializeRuntimeSessions(migration, discover().local, config, lifetime.signal)
            if (runtimeTables.some((table) => !state.requiredTables?.includes(table))) {
                await save({ ...state, requiredTables: [...new Set([...(state.requiredTables || []), ...runtimeTables])] })
            }
            selectEtlUploads(files, state.uploads, state.etlUploadRoot)
            selectPredictionFiles(predictionFiles || files)
            selectFiles?.(files)
            setDashStore(await openPostgresDashStore(selected))
            if (!state.pilot) await registerSideSchema(execute, 'cuttlely_dashflows')
        } else {
            selectEtlBackend(null)
            configureHarnessPostgres(null, { pid: memberPid, signal: lifetime.signal, members: () => pooled.query(liveMembers) })
            selectEtlUploads(null)
            selectPredictionFiles(predictionFiles || null)
            selectFiles?.(null)
            if (state.pilot) setDashStore(await openPostgresDashStore(selected))
        }
        requireMembership()
        if (state.phase === 'postgres') await retireAbandonedTurns()
        backend = pooled
    }
    async function status() {
        const {
            stores,
            local,
            temporary: runtimeCaches,
            prompts,
            runtimeFiles,
            unresolved
        } = discover({ inspectCaches: true, hostFiles: verifiedHostFiles(state.hostFiles) })
        const inventory = stores.map(inspectStore)
        const records = state.phase === 'sqlite' ? harnessRecordInventory() : state.records || []
        const uploads = state.phase === 'sqlite' ? uploadEntries(fileRoots) : state.uploads || []
        const uploadBytes = uploads.reduce((n, entry) => n + entry.bytes, 0)
        const recordBytes = records.reduce((n, record) => n + record.bytes, 0)
        const versions = state.phase === 'sqlite' ? await versionHistory?.inspect() : state.versions
        const versionBytes = versions?.bytes || 0
        const requiredBytes =
            runtimeFiles.reduce((total, entry) => total + entry.bytes, 0) +
            prompts.reduce((total, prompt) => total + prompt.bytes, 0) +
            versionBytes * 2 +
            uploadBytes +
            recordBytes +
            inventory.filter((s) => !s.retired).reduce((n, s) => n + s.bytes * 2, 0)
        const { dependencies, rebuildable = [] } = inspectDependencies
            ? await inspectDependencies(await etlDependencyContext(source, state))
            : { dependencies: [] }
        const temporary = [
            ...(predictionFiles
                ? [
                      'Existing S3 objects stay in the selected bucket. Before upgrading, copy durable local uploads to their organization-scoped bucket keys. Temporary multipart requests must be sent again.'
                  ]
                : []),
            'If the node manifest is missing, Cuttlely scans the installed node packages at startup. The first startup can take longer.',
            'SQLite Analyst workspaces start empty in PostgreSQL. The first Analyst query creates the workspace. Rerun the chatflow or analysis to rebuild its tables.',
            'If a pre-migration ETL upload is missing, upload its source file again in the affected pipeline and rerun it.',
            ...runtimeCaches,
            ...rebuildable
        ]
        if (!state.pilot && inventory.some((item) => item.kind === 'dash' && !item.retired && item.counts.dash_flow_query_cache > 0))
            temporary.push('Dashflows refills its query cache on the next refresh. The configured data source must be reachable.')
        return {
            available: true,
            dependencies,
            prompts,
            runtimeFiles,
            unresolved,
            temporary,
            enabled,
            phase: state.phase,
            busy: Boolean(activity),
            waitingFor: holdingStopLock && !stopComplete ? waitingFor : [],
            jobsPaused: holdingStopLock,
            stopComplete,
            ...(failure && { failure }),
            requiredBytes,
            harnessRecords: records.length,
            uploads: uploads.length,
            versions,
            stores: inventory,
            local: local.map(inspectRuntime),
            report: state.report || {},
            upgradedAt: state.upgradedAt,
            reminder: state.phase === 'postgres' && Date.now() - Date.parse(state.upgradedAt) >= 30 * 86400000
        }
    }
    async function rolledBackDashSchema(query) {
        const [schema] = await query("SELECT to_regnamespace('cuttlely_dashflows')::oid AS oid")
        if (!schema.oid) return null
        const [table] = await query("SELECT to_regclass('cuttlely_dashflows.dash_flow_store_meta') AS present")
        const [marker] = table.present ? await query("SELECT value FROM cuttlely_dashflows.dash_flow_store_meta WHERE key='copy'") : []
        if (!marker || !JSON.parse(marker.value)?.rolledBackAt)
            refuse('An existing Dashflows schema has no verified rollback marker. Review its data before upgrading.')
        return Number(schema.oid)
    }
    async function preflight(info, capacity) {
        if (info.dependencies.length || info.unresolved.length)
            refuse('Resolve the local storage dependencies listed in Server Settings before upgrading.')
        if (info.stores.some((s) => s.busy) || hasActiveRuns())
            refuse('Wait for active ETL runs, harness turns, queued jobs and refreshes to finish.')
        const missing = await missingPrivilege(source)
        if (missing) refuse('The application database login needs ' + missing + '.')
        if (!(await q("SELECT has_database_privilege(current_user,current_database(),'CREATE') AS ok"))[0].ok)
            refuse('The application database login needs CREATE for side-store schemas.')
        if ((await q("SELECT to_regclass('cuttlely_etl.etl_store_meta') AS present"))[0].present) {
            const version = (await q("SELECT value FROM cuttlely_etl.etl_store_meta WHERE key='schema_version'"))[0]?.value
            if (version !== String(SCHEMA_VERSION)) refuse('Unsupported target ETL schema version.')
        }
        if (!Number.isSafeInteger(capacity) || capacity < info.requiredBytes)
            refuse('Confirm the available PostgreSQL disk space shown by the database host.')
        if (info.stores.some((item) => !item.retired)) {
            fs.mkdirSync(backupsDir(), { recursive: true, mode: 0o700 })
            if (!fs.lstatSync(backupsDir()).isDirectory()) refuse('Use a plain directory for storage backups.')
            const disk = fs.statfsSync(backupsDir())
            if (disk.bavail * disk.bsize < info.requiredBytes) refuse('Insufficient disk space in the SQLite backup directory.')
        }
        if (!state.pilot && info.stores.some((item) => item.kind === 'dash' && !item.retired)) await rolledBackDashSchema(q)
        const disks = new Map()
        for (const item of info.stores.filter((x) => !x.retired)) {
            const file = fileFor(item)
            if (fs.existsSync(file + '.migrated'))
                refuse('A retained copy already exists beside a live SQLite file. Resolve the duplicate before upgrading.')
            const device = fs.statSync(file).dev
            const stat = fs.statfsSync(path.dirname(file))
            const needed = (disks.get(device) || 0) + 2 * item.bytes
            if (stat.bavail * stat.bsize < needed) refuse('Insufficient disk space for SQLite backups and verification.')
            disks.set(device, needed)
        }
    }
    async function copy(entry) {
        const file = backupFile(entry)
        if (!fs.existsSync(file) || (await sum(file)) !== entry.sha256)
            refuse('Use the original upgrade disk with its verified backups to resume.')
        if (entry.kind === 'etl') return copyEtlSnapshot(migration, file)
        if (entry.kind === 'vector') return copyVectorSnapshot(migration, file, entry.name)
        if (entry.kind === 'dash') {
            // The pilot normalizes historical schema on open, so give it a writable scratch copy.
            const scratch = fs.mkdtempSync(path.join(path.dirname(file), 'dash-'))
            try {
                const local = path.join(scratch, 'dash.sqlite')
                fs.copyFileSync(file, local)
                fs.chmodSync(local, 0o600)
                const result = await copyDashStoreToAppDb(local, migration, { log, waitMs: 0, keepSource: true })
                if (!['already-copied', 'copied', 'reused'].includes(result.outcome)) refuse('Dashflows did not verify its copy.')
                return result
            } finally {
                fs.rmSync(scratch, { recursive: true, force: true })
            }
        }
        return copyHarnessSnapshot(
            migration,
            file,
            entry.kind === 'queue' ? 'queue' : entry.kind === 'profile' ? entry.scope : 'draft:' + entry.name
        )
    }
    async function retire(entry) {
        const live = fileFor(entry),
            archived = live + '.migrated'
        if (fs.existsSync(live)) {
            const db = new DatabaseSync(live)
            try {
                const check = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
                if (check.busy || check.log !== check.checkpointed) refuse('A SQLite reader still holds the source open.')
            } finally {
                db.close()
            }
            if (!fs.existsSync(archived)) fs.linkSync(live, archived)
            if (fs.statSync(live).ino !== fs.statSync(archived).ino) refuse('A different retained SQLite file already exists.')
            fs.unlinkSync(live)
        }
        if (!fs.existsSync(archived)) refuse('The original upgrade disk is required to finish retaining SQLite files.')
        fs.chmodSync(archived, 0o400)
        const digest = await sum(archived)
        requireMembership()
        if (entry.kind === 'profile') {
            // Team deletion may remove the entire profile directory. Keep the verified original under
            // operator control too, including when the profile and backup paths are on different devices.
            const kept = backupFile(entry) + '.migrated'
            if (!fs.existsSync(kept)) {
                const temp = kept + '.tmp'
                fs.copyFileSync(archived, temp)
                fs.chmodSync(temp, 0o400)
                fs.renameSync(temp, kept)
            }
            if ((await sum(kept)) !== digest) refuse('The retained profile transcript failed verification.')
        }
        return digest
    }

    // A failed member cannot clean up through the closed gate. Preserve untagged rows from older writers.
    async function retireAbandonedTurns() {
        const schema = 'cuttlely_harness_queue'
        if ((await q("SELECT to_regclass('cuttlely_harness_queue.agent_turns') AS present"))[0].present) {
            await q(`DELETE FROM ${schema}.agent_turns t WHERE (to_jsonb(t)->>'coordinator_pid')::int NOT IN (${liveMembers})`)
        }
        if ((await q("SELECT to_regclass('cuttlely_harness_queue.turns') AS present"))[0].present) {
            await q(`DELETE FROM ${schema}.turns WHERE substring(owner from '^pg:([0-9]+):')::int NOT IN (${liveMembers})`)
        }
    }
    async function checkPostgresIdle() {
        await retireAbandonedTurns()
        const tests = [
            ['cuttlely_etl.runs', "status IN ('queued','running','cancelling','pausing')"],
            ['cuttlely_harness_queue.turns', 'expires_at=0 OR expires_at>extract(epoch FROM clock_timestamp())*1000'],
            ['cuttlely_harness_queue.jobs', "status IN ('queued','running')"],
            ['cuttlely_harness_queue.agent_turns', 'true'],
            ['cuttlely_dashflows.dash_flow', 'lease_until>extract(epoch FROM clock_timestamp())*1000']
        ]
        for (const [table, predicate] of tests) {
            if (
                (await q('SELECT to_regclass($1) AS present', [table]))[0].present &&
                (await q('SELECT 1 FROM ' + table + ' WHERE ' + predicate + ' LIMIT 1')).length
            )
                refuse('Wait for active runs, turns and refreshes to finish.')
        }
        if (
            (
                await q(
                    "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=516 AND objsubid=2 AND granted LIMIT 1"
                )
            ).length
        )
            refuse('Wait for the active draft turn to finish.')
    }
    async function transition(action, options = {}) {
        if (failure) refuse(failure.message)
        if (closing) refuse('The storage coordinator is closing.')
        if (activity) refuse('Storage is busy.')
        if (!['stop-jobs', 'check-stop', 'resume-jobs', 'upgrade', 'rollback'].includes(action)) refuse('Unknown storage action.')
        if (action === 'stop-jobs' && (options.confirm !== 'STOP' || state.phase !== 'sqlite' || worker))
            refuse('Confirm Stop all jobs before the storage upgrade.')
        if (action === 'upgrade' && holdingStopLock && !stopComplete) refuse('Finish stopping jobs before upgrading.')
        if (!enabled && action === 'upgrade') refuse('Enable CUTTLELY_APP_DATABASE_STORES on the host and restart.')
        if (action === 'rollback' && options.confirm !== 'ROLLBACK') refuse('Confirm that later PostgreSQL writes will stay in PostgreSQL.')
        activity = { action, startedAt: Date.now(), message: 'Checking for other storage workers…' }
        let locked = false
        const guards = new Map()
        function guard(entry) {
            const file = fileFor(entry)
            if (!fs.existsSync(file)) refuse('The original SQLite disk is required to verify the upgrade.')
            if (guards.has(file)) return guards.get(file)
            const db = new DatabaseSync(file)
            try {
                db.exec('BEGIN IMMEDIATE')
                guards.set(file, db)
                return db
            } catch (error) {
                db.close()
                throw error
            }
        }
        function unguard(file) {
            const db = guards.get(file)
            if (!db) return
            try {
                db.exec('ROLLBACK')
            } finally {
                db.close()
                guards.delete(file)
            }
        }
        try {
            locked = (await q('SELECT pg_try_advisory_lock(' + lock + ') AS ok'))[0].ok
            if (!locked)
                refuse('Stop other application instances and external workers for the storage change, then restart them afterwards.')
            if (action === 'resume-jobs') {
                if (state.phase !== 'sqlite') refuse('Finish the storage change before resuming jobs.')
                if (holdingStopLock && !stopComplete) await settleStoppedJobs?.(q)
                await releaseJobPause()
                return await status()
            }
            if (action === 'check-stop' && !holdingStopLock) return await status()
            if (action === 'stop-jobs' || action === 'check-stop') {
                if (!holdingStopLock) {
                    // Keep the exclusive membership lock between requests, including while the operator reviews the inventory.
                    holdingStopLock = true
                    locked = false
                    stopJobs()
                    onJobsStopped(true)
                }
                if (stopComplete) return await status()
                stage('Cancelling jobs and checking active workers…')
                const inventory = discover().stores.map(inspectStore)
                const hasStore = (kind) => inventory.some((store) => store.kind === kind && !store.retired && store.busy)
                if (hasStore('queue')) stopQueueJobs(false)
                if (hasStore('etl')) await stopEtlJobs()
                if (hasStore('dash') && !state.pilot) await dashStore().cancelRefreshesForUpgrade()
                waitingFor = [
                    runningStorageJobs() && 'agent runs',
                    hasActiveTryProfiles() && 'draft agent sessions',
                    hasActiveRuns() && 'ETL runs',
                    leases.size && 'storage leases',
                    (etlScheduleBusy() || harnessScheduleBusy()) && 'schedulers',
                    options.jobsBusy?.() && 'application requests or background runs'
                ].filter(Boolean)
                if (!waitingFor.length) {
                    stage('Clearing abandoned jobs and waits…')
                    if (inventory.some((store) => store.kind === 'queue' && !store.retired)) {
                        stopQueueJobs(true)
                        interruptOpenRuns({ before: Date.now() + 1, message: 'Stopped for a storage upgrade.' })
                    }
                    // The exclusive session lock blocks ordinary writers, including cancellation handlers.
                    await settleStoppedJobs?.(q)
                    stopComplete = true
                }
                return await status()
            }
            if (action === 'upgrade' && state.phase === 'postgres') return await status()
            if (action === 'rollback' && !['postgres', 'restoring'].includes(state.phase)) refuse('Rollback requires a completed upgrade.')
            if (action === 'upgrade' && state.phase === 'restoring') refuse('Finish the interrupted rollback first.')
            if (hasActiveRuns() || leases.size || etlScheduleBusy() || harnessScheduleBusy()) refuse('Wait for active ETL runs to finish.')
            maintenance(true)
            stage('Waiting for active storage requests to finish…')
            await drained()
            if (options.drain) await options.drain()
            if (state.phase === 'postgres' && action === 'rollback') await checkPostgresIdle()
            if (action === 'upgrade' && state.phase === 'sqlite') {
                stage('Checking source files, database permissions and capacity…')
                const info = await status()
                await preflight(info, options.availableBytes)
                const generation = randomUUID()
                if (info.runtimeFiles.length || info.local.length) runtimeSnapshotKey(generation)
                closeStores()
                const files = []
                stage('Backing up SQLite stores…')
                for (const item of info.stores) {
                    requireMembership()
                    if (item.retired || (item.kind === 'dash' && state.pilot)) continue
                    const file = fileFor(item)
                    const fingerprint = sqliteFingerprint(guard(item))
                    const backup = await snapshotSqlite(file, backupsDir())
                    files.push({
                        kind: item.kind,
                        name: item.name,
                        scope: item.kind === 'profile' ? publishedSessionScope(item.name) : undefined,
                        backup: path.basename(path.dirname(backup)),
                        fingerprint,
                        sha256: await sum(backup)
                    })
                }
                const next = {
                    ...state,
                    phase: 'copying',
                    files,
                    versions: info.versions || null,
                    records: harnessRecordInventory(),
                    prompts: await inventoryPrompts(info.prompts),
                    runtimeFiles: await inventoryRuntimeFiles(info.runtimeFiles),
                    promptGeneration: generation,
                    hostFiles: [...verifiedHostFiles().values()].sort(),
                    blobTarget,
                    etlUploadRoot: path.resolve(uploadsRoot()),
                    uploads: await inventoryUploads(migration, fileRoots),
                    report: {},
                    dashPrepared: false
                }
                await migration.transaction(async (tx) => {
                    // A public-only restore must retain evidence that this install also needs its side schemas.
                    await tx.query('CREATE TABLE IF NOT EXISTS public.cuttlely_storage_installation (id integer PRIMARY KEY CHECK(id=1))')
                    await tx.query('INSERT INTO public.cuttlely_storage_installation VALUES (1) ON CONFLICT DO NOTHING')
                    await tx.query('CREATE SCHEMA IF NOT EXISTS cuttlely_storage')
                    await tx.query(
                        'CREATE TABLE IF NOT EXISTS cuttlely_storage.owned_schema (name TEXT PRIMARY KEY, oid OID NOT NULL UNIQUE)'
                    )
                    await tx.query(`CREATE TABLE IF NOT EXISTS ${control} (id INTEGER PRIMARY KEY CHECK(id=1), state JSONB NOT NULL)`)
                    await tx.query(`INSERT INTO ${control} (id,state) VALUES (1,$1) ON CONFLICT (id) DO UPDATE SET state=excluded.state`, [
                        JSON.stringify(next)
                    ])
                })
                state = next
            }
            if (state.phase === 'copying' || state.phase === 'retiring') {
                stage('Verifying source files against their backups…')
                const inventory = discover({ inspectCaches: true, hostFiles: verifiedHostFiles(state.hostFiles) })
                const runtimeFiles = await inventoryRuntimeFiles(inventory.runtimeFiles)
                const saved = state.runtimeFiles || []
                if (
                    runtimeFiles.length !== saved.length ||
                    runtimeFiles.some(
                        (file, i) =>
                            file.name !== saved[i].name ||
                            file.sha256 !== saved[i].sha256 ||
                            file.directory !== saved[i].directory ||
                            file.executable !== saved[i].executable
                    )
                )
                    refuse('Use the original runtime files to finish the storage upgrade.')
                const prompts = await inventoryPrompts(inventory.prompts)
                const savedPrompts = state.prompts || []
                if (
                    prompts.length !== savedPrompts.length ||
                    prompts.some((p, i) => p.name !== savedPrompts[i].name || p.sha256 !== savedPrompts[i].sha256)
                )
                    refuse('Use the original profile prompts to finish the storage upgrade.')
                if (
                    inventory.unresolved.length ||
                    (inspectDependencies && (await inspectDependencies(await etlDependencyContext(migration, state))).dependencies.length)
                )
                    refuse('Resolve the listed local storage dependencies before resuming.')
                const records = harnessRecordInventory()
                if (
                    records.length !== state.records?.length ||
                    records.some(({ entry, sha256 }, i) => entry !== state.records[i].entry || sha256 !== state.records[i].sha256)
                )
                    refuse('Use the original saved agent team records to finish the upgrade.')
                for (const entry of state.files) {
                    const file = fileFor(entry)
                    let fingerprint
                    if (state.phase === 'retiring' && !fs.existsSync(file) && fs.existsSync(file + '.migrated')) {
                        const retained = new DatabaseSync(file + '.migrated', { readOnly: true })
                        try {
                            fingerprint = sqliteFingerprint(retained)
                        } finally {
                            retained.close()
                        }
                    } else fingerprint = sqliteFingerprint(guard(entry))
                    if (fingerprint !== entry.fingerprint)
                        refuse(
                            'A source changed after its backup. Restore the matching backup or inspect the conflicting writes before resuming.'
                        )
                }
            }
            if (state.phase === 'copying' && !state.pilot && !state.dashPrepared && state.files.some((entry) => entry.kind === 'dash')) {
                // A rolled-back pilot may contain later PostgreSQL writes. Preserve that generation and copy
                // the current SQLite dashboards, which are the authoritative source for this new upgrade.
                const next = { ...state, dashPrepared: true }
                await migration.transaction(async (tx) => {
                    const old = await rolledBackDashSchema((sql) => tx.query(sql))
                    if (old) await tx.query('ALTER SCHEMA cuttlely_dashflows RENAME TO cuttlely_retired_' + old)
                    await tx.query(`UPDATE ${control} SET state=$1 WHERE id=1`, [JSON.stringify(next)])
                    requireMembership()
                })
                state = next
            }
            if (state.phase === 'copying') {
                stage('Migrating runtime sessions…')
                const sessions = discover().local
                await initializeRuntimeSessions(migration, sessions, config, lifetime.signal)
                const report = { runtimeSessions: sessions }
                let verifiedUploads = state.uploads
                if (versionHistory) {
                    const expected = (state.versions === undefined ? await versionHistory.inspect() : state.versions)?.head || null
                    stage('Copying flow version history…')
                    await versionHistory.copy(migration, expected)
                    report.versionHistory = { head: expected }
                } else if (state.versions?.head) refuse('Resume from the application server to migrate its version history.')
                if (state.pilot) report.dashflowsPilot = 'Already using PostgreSQL'
                if (state.files.some((entry) => entry.kind === 'dash')) report.dashflowsQueryCache = 'Rebuilt on demand'
                for (const [index, entry] of state.files.entries()) {
                    stage(`Copying SQLite store ${index + 1} of ${state.files.length} (${entry.kind})…`)
                    const key = [entry.kind, entry.name].filter(Boolean).join('/')
                    report[key] = await copy(entry)
                }
                if (fileRoots || state.uploads?.length) {
                    stage('Verifying uploaded files…')
                    const actual = await inventoryUploads(migration, fileRoots)
                    if (!matchingDurableUploads(actual, state.uploads)) refuse('Use the original upload files to finish the upgrade.')
                    const accepted = new Map(state.uploads?.map((entry) => [JSON.stringify(entry.key), entry.sha256]))
                    const verified = actual.filter(
                        (entry) => entry.root !== 'etlUploads' || accepted.get(JSON.stringify(entry.key)) === entry.sha256
                    )
                    if (predictionFiles) {
                        for (const entry of verified.filter((item) => item.root === 'blobs')) {
                            const hash = createHash('sha256')
                            try {
                                for await (const part of predictionFiles.stream(entry.key)) hash.update(part)
                            } catch {
                                refuse(
                                    'Copy the original file to the selected bucket at key ' + entry.key.slice(1).join('/') + ' and resume.'
                                )
                            }
                            if (hash.digest('hex') !== entry.sha256)
                                refuse('The bucket object differs from the source at key ' + entry.key.slice(1).join('/'))
                        }
                    }
                    const postgresFiles = predictionFiles ? verified.filter((item) => item.root === 'etlUploads') : verified
                    stage('Copying uploaded files…')
                    await copyUploads(await openPostgresFiles(migration), fileRoots, postgresFiles)
                    verifiedUploads = verified
                    report.uploads = { count: verified.length }
                }
                let runtimeFiles = state.runtimeFiles
                if (runtimeFiles?.length) {
                    stage('Copying runtime settings and memory…')
                    runtimeFiles = await copyRuntimeFiles(await openPostgresFiles(migration), runtimeFiles, state.promptGeneration)
                    report.runtimeFiles = { count: runtimeFiles.length }
                }
                if (state.prompts?.length) {
                    stage('Copying profile prompts…')
                    await copyPrompts(await openPostgresFiles(migration), state.prompts)
                    report.profilePrompts = { count: state.prompts.length }
                }
                stage('Copying saved agent teams…')
                await copyHarnessRecords(migration, state.records)
                report.harnessRecords = { count: state.records.length }
                await save({ ...state, uploads: verifiedUploads, runtimeFiles, phase: 'retiring', report })
            }
            if (state.phase === 'retiring') {
                const files = []
                for (const [index, entry] of state.files.entries()) {
                    stage(`Retaining SQLite original ${index + 1} of ${state.files.length}…`)
                    unguard(fileFor(entry))
                    files.push({ ...entry, retained: await retire(entry) })
                }
                stage('Verifying PostgreSQL tables…')
                // Capture the tables that must be restored together before a replacement is allowed to recreate schemas.
                await openPostgresEtlStore(migration)
                await openPostgresFiles(migration)
                await openPostgresDashStore(migration)
                const durable = await q(
                    "SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname = ANY($1) ORDER BY 1",
                    [['cuttlely_etl', 'cuttlely_files', 'cuttlely_versions', 'cuttlely_dashflows', 'cuttlely_storage', 'cuttlely_runtime']]
                )
                await save({
                    ...state,
                    phase: 'postgres',
                    files,
                    requiredTables: durable.map((row) => row.name),
                    upgradedAt: new Date().toISOString()
                })
                log.info('Verified PostgreSQL side-store upgrade ' + JSON.stringify(state.report))
            } else if (action === 'rollback') {
                stage('Verifying original files before restoring SQLite…')
                const originals = harnessRecordInventory()
                if (
                    state.records &&
                    (originals.length !== state.records.length ||
                        originals.some(({ entry, sha256 }, i) => entry !== state.records[i].entry || sha256 !== state.records[i].sha256))
                )
                    refuse('Rollback requires the original saved agent team records with their verified checksums.')
                if (state.uploads?.length) {
                    if (!fileRoots) refuse('Rollback requires the original upload directory.')
                    const actual = await inventoryUploads(migration, fileRoots)
                    if (!matchingDurableUploads(actual, state.uploads))
                        refuse('Rollback requires all original upload files with their verified checksums.')
                }
                const retainedFiles = new Map()
                for (const entry of state.files) {
                    const file = fileFor(entry)
                    if (
                        entry.kind === 'profile' &&
                        (publishedSessionScope(entry.name) !== entry.scope || !fs.existsSync(path.dirname(file)))
                    )
                        refuse(
                            'The owner of a retained agent team profile has changed. Review the original transcript with the operator before restoring.'
                        )
                    let retained = file + '.migrated'
                    if (!fs.existsSync(retained) && state.phase === 'restoring' && fs.existsSync(file)) retained = file
                    if (!fs.existsSync(retained) && entry.kind === 'profile' && entry.scope !== 'profile:' + entry.name.toLowerCase())
                        retained = backupFile(entry) + '.migrated'
                    retainedFiles.set(file, retained)
                    if (!retained || !fs.existsSync(retained) || (await sum(retained)) !== entry.retained)
                        refuse('Rollback requires all original retained SQLite files, with matching checksums.')
                    if (state.phase !== 'restoring' && fs.existsSync(file))
                        refuse('A live SQLite file already exists beside a retained file.')
                }
                if (state.phase !== 'restoring') await save({ ...state, phase: 'restoring' })
                stage('Restoring verified SQLite files…')
                closeStores()
                for (const entry of state.files) {
                    const file = fileFor(entry)
                    if (!fs.existsSync(file)) {
                        const retained = retainedFiles.get(file)
                        if (retained === file + '.migrated') fs.renameSync(retained, file)
                        else {
                            fs.copyFileSync(retained, file + '.restoring')
                            fs.renameSync(file + '.restoring', file)
                        }
                    }
                    fs.chmodSync(file, 0o600)
                }
                stage('Archiving PostgreSQL schemas…')
                // Keep PostgreSQL-only writes available for recovery, under archive schemas. Re-upgrading can copy
                // subsequent SQLite edits into fresh targets without overwriting either generation.
                const next = { ...state, phase: 'sqlite', report: {} }
                await migration.transaction(async (tx) => {
                    const owned = await tx.query(
                        'SELECT s.name,s.oid,n.nspname FROM cuttlely_storage.owned_schema s LEFT JOIN pg_namespace n ON n.oid=s.oid'
                    )
                    for (const row of owned) {
                        if (!row.nspname) continue // A deleted draft has no schema left to archive.
                        if (
                            row.nspname !== row.name ||
                            !/^cuttlely_(etl|dashflows|files|versions|runtime|harness_queue|vec_[0-9a-f]{48}|session_[0-9a-f]{44})$/.test(
                                row.name
                            )
                        )
                            refuse('An owned PostgreSQL schema changed identity. Inspect it before rollback.')
                        await tx.query('ALTER SCHEMA ' + row.name + ' RENAME TO cuttlely_retired_' + row.oid)
                    }
                    requireMembership()
                    await tx.query('DELETE FROM cuttlely_storage.owned_schema')
                    await tx.query(`UPDATE ${control} SET state=$1 WHERE id=1`, [JSON.stringify(next)])
                    requireMembership()
                })
                state = next
                log.info('Restored pre-upgrade SQLite side stores. Later PostgreSQL writes remain in PostgreSQL.')
            }
            try {
                stage('Activating the selected storage…')
                await activate()
                await releaseJobPause()
            } catch (error) {
                fail(
                    'storage_activation_failed',
                    'Cuttlely could not activate its side stores. Restart Cuttlely to verify storage and restore service.'
                )
                throw error
            }
            stage('Checking the final storage status…')
            return await status()
        } finally {
            try {
                for (const file of guards.keys()) unguard(file)
                if (locked && !memberLost) await q('SELECT pg_advisory_unlock(' + lock + ')')
            } finally {
                activity = null
                maintenance(progressing(state.phase))
            }
        }
    }
    try {
        const [membership] = await q('SELECT pg_try_advisory_lock_shared(' + lock + ') AS ok, pg_backend_pid() AS pid')
        if (!membership.ok) refuse('Another instance is upgrading storage. Retry after it finishes.')
        memberPid = membership.pid
        const connectionPid = member.diagnostics?.().backendPid
        if (connectionPid && connectionPid !== memberPid)
            log.warn?.(
                'PostgreSQL reports a different backend PID. Verify that the application uses a direct connection or session pooling. Transaction pooling is unsupported.'
            )
        // A transaction pool can change backends or clear session locks between statements.
        const [session] = await q(`SELECT pg_backend_pid()=$1 AND $1 IN (${liveMembers}) AS ok`, [memberPid])
        if (!session.ok) refuse('PostgreSQL did not retain the coordinator session lock. Use a direct connection or session pooling.')
        // Wait for any final runtime helper transaction from a lost member before inspecting storage.
        await q("SELECT pg_advisory_xact_lock(hashtextextended('cuttlely-runtime-bootstrap',516))")
        if ((await q('SELECT to_regclass($1) AS control', [control]))[0].control) {
            const saved = (await q(`SELECT state FROM ${control} WHERE id=1`))[0]?.state
            if (!saved || !['sqlite', 'copying', 'retiring', 'postgres', 'restoring'].includes(saved.phase) || !Array.isArray(saved.files))
                refuse('The PostgreSQL storage upgrade record is missing or invalid. Restore the verified database backup.')
            if (!enabled && saved.phase !== 'sqlite')
                refuse('Restore CUTTLELY_APP_DATABASE_STORES on the host before starting this PostgreSQL installation.')
            if (saved.phase === 'postgres' && saved.requiredTables) {
                const missing = await q('SELECT name FROM unnest($1::text[]) name WHERE to_regclass(name) IS NULL', [saved.requiredTables])
                if (missing.length)
                    refuse('The PostgreSQL backup is missing required storage tables. Restore the complete installation database.')
            }
            if (saved.phase !== 'sqlite' && saved.blobTarget && saved.blobTarget !== blobTarget)
                refuse('Restore the verified file storage provider, endpoint, region and bucket on this member before starting.')
            if (saved.phase !== 'sqlite') verifiedHostFiles(saved.hostFiles)
            state = saved
        } else {
            if ((await q("SELECT to_regclass('public.cuttlely_storage_installation') AS installed"))[0].installed)
                refuse('The installation is missing its PostgreSQL storage control table. Restore the verified database backup.')
            const pilot = (await q("SELECT to_regclass('cuttlely_dashflows.dash_flow_store_meta') AS pilot"))[0].pilot
            state.pilot = Boolean(enabled && pilot && !fs.existsSync(defaultDashFile()))
            if (enabled && !pilot && fs.existsSync(defaultDashFile() + '.migrated'))
                refuse('Reconnect the original Dashflows pilot database or restore its retained SQLite file before upgrading.')
            // Preserve the pilot's established local rollback when its switch is off.
            if (discover().stores.some((item) => item.kind !== 'dash' && fs.existsSync(fileFor(item) + '.migrated')))
                refuse('This volume contains retained side stores from another upgrade. Reconnect its application database.')
            if (!enabled && !worker) await initDashStore({ source, enabled: false, log })
        }
        if (state.phase === 'postgres' && discover().stores.some((item) => fs.existsSync(fileFor(item)))) {
            refuse('This volume still contains live SQLite side stores. Reconnect the verified volume or use an empty data mount.')
        }
        // A brand-new application can select PostgreSQL before the first user or worker writes a local side store.
        // A populated application or source directory goes through the operator's verified migration instead.
        if (newPostgresApplication && enabled && !worker && state.phase === 'sqlite' && !state.upgradedAt && !state.pilot) {
            const inventory = discover({ inspectCaches: true, hostFiles: verifiedHostFiles(state.hostFiles) })
            if (
                !inventory.stores.length &&
                !inventory.prompts.length &&
                !inventory.runtimeFiles.length &&
                !inventory.unresolved.length &&
                !harnessRecordInventory().length &&
                !uploadEntries(fileRoots).length &&
                !(await versionHistory?.inspect())
            ) {
                await transition('upgrade', { availableBytes: 0 })
            }
        }
        if (worker && (progressing(state.phase) || (enabled && state.phase !== 'postgres')))
            refuse('Start the web application and complete its storage upgrade before starting this worker.')
        maintenance(progressing(state.phase))
        if (!progressing(state.phase)) {
            await activate()
            await reconcileAbandonedJobs()
            resumeJobs()
        }
        scheduleHeartbeat()
        return {
            status,
            transition,
            tryLease,
            validateWriter,
            memberPid,
            liveMembers,
            jobsPaused: () => holdingStopLock,
            progress: () => ({ activity, failure }),
            paused: () => Boolean(activity) || progressing(state.phase),
            failure: () => failure,
            close: async () => {
                closing = true
                lifetime.abort()
                clearTimeout(heartbeatTimer)
                heartbeatTimer = null
                cancelHeartbeat?.(new Error('The storage coordinator is closing.'))
                let closeError
                try {
                    if (heartbeatFlight) await heartbeatFlight
                    // Never return an active copy transaction to the pool or unlock it mid-write.
                    if (activity || leases.size) {
                        memberLost = true
                        closeError = new Error('The storage coordinator closed with active work.')
                    }
                    await releaseJobPause(!memberLost)
                    if (!memberLost) await q('SELECT pg_advisory_unlock_shared(' + lock + ')')
                } catch (error) {
                    closeError = error
                    throw error
                } finally {
                    await member.release(closeError || (memberLost ? new Error('The storage coordinator lost its connection.') : undefined))
                }
            }
        }
    } catch (error) {
        closing = true
        clearTimeout(heartbeatTimer)
        await member.release(error)
        maintenance(true)
        throw error
    }
}

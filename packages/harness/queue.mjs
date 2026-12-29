import { assertJobsAllowed, assertStorageReady, jobsStopped, trackStorageJob } from './side-store-maintenance.mjs'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { assertHarnessCaller, serializableCaller, serializableNestedFlowCaller } from './caller.mjs'
import { HarnessError } from './errors.mjs'
import { validateRunMode } from './run-mode.mjs'
import { database, immediate, localTurnCandidates, lockTtlMs, queueDbPath, retireLocalTurns, turnBusyError } from './lock.mjs'
import { promptImages } from './images.mjs'
import { sessionKey } from './session.mjs'
import { acceptedUsageJob, claimLocalJobSql, localInlineOwner, openUsageRun } from './side-store-schema.mjs'
import { liveMembers } from './side-store-identity.mjs'
import {
    harnessUsesPostgres,
    listenForQueueWork,
    localQueueMember,
    notifyQueueWorkers,
    openHarnessPostgres
} from './side-store-postgres.mjs'
import { accountReturnedBackgroundRun, finishHarnessRun, getRun, newRunId, queuedHistoryIdSql, settleLostQueueRun } from './history.mjs'
import { getHarness } from './store.mjs'
import availability from './availability.cjs'
import { appendEvent, appendJobEvent, recordToolPhase } from './queue-events.mjs'
import { nativeToolJournal } from './runtime/native-journal.mjs'
import {
    admittedAgentEngine,
    admittedNativeRolePin,
    nativeRolePin,
    nativeRolePinForRequest,
    onDemandNativeRoles,
    isNativeFileRequest,
    selectAgentEngine
} from './runtime/native-prime.mjs'

export { appendEvent }

const localRuns = new Map()
let inlineActive = 0
let workerContextFor = null

// The external worker sets this after it boots the Flowise node pool.
// Inline runs keep the caller's componentNodes and flowOptions in localRuns.
export function setWorkerContext(contextFor) {
    workerContextFor = typeof contextFor === 'function' ? contextFor : null
}

export function queueMode() {
    const raw = String(process.env.CUTTLELY_HARNESS_QUEUE || 'inline')
        .trim()
        .toLowerCase()
    if (raw === 'off' || raw === 'external' || raw === 'inline') return raw
    return 'inline'
}

export function workerConcurrency() {
    const n = Number(process.env.CUTTLELY_HARNESS_WORKER_CONCURRENCY || 4)
    if (!Number.isFinite(n) || n < 1) return 1
    return Math.floor(n)
}

export function jobPayload(args) {
    const flow = args.flowOptions || {}
    if (flow.harnessCaller?.harnessIds !== undefined)
        assertHarnessCaller(args.name, flow.harnessCaller, { requirePin: true, expectedChatflowId: flow.expectedHarnessChatflowId })
    const engine = selectAgentEngine(args.name)
    const actor = serializableNestedFlowCaller(flow.nestedFlowCaller || flow.harnessCaller)
    const identity = actor?.via === 'session' ? actor.tryOwner : actor?.via === 'api_key' ? actor.apiKeyId : undefined
    const record =
        args.mode === undefined ||
        (engine === 'native' && flow.workspaceId && (onDemandNativeRoles(engine) || identity || isNativeFileRequest(args.input)))
            ? getHarness(args.name)
            : null
    const mode = validateRunMode(args.name, args.mode === undefined ? record?.chief?.mode : args.mode, args.images)
    const own = record && record.workspaceId === flow.workspaceId
    const rolePin = own ? nativeRolePinForRequest(record, engine, args.input) : null
    const cancelScope =
        own && identity && record.chatflowId && record.createdAt && record.updatedAt
            ? {
                  target: record.chatflowId,
                  createdAt: record.createdAt,
                  updatedAt: record.updatedAt,
                  originRevision: flow.harnessAbortRevision || null
              }
            : null
    return {
        name: args.name,
        ...(mode === 'agent' ? { mode } : {}),
        engine,
        ...(rolePin ? { nativeRolePin: rolePin } : {}),
        ...(cancelScope ? { cancelScope } : {}),
        chatId: args.chatId,
        input: String(args.input ?? ''),
        ...(args.managedUploadReceipts?.length ? { managedUploadReceipts: args.managedUploadReceipts } : {}),
        ...(args.trustedOutputPreview === true ? { trustedOutputPreview: true } : {}),
        budgetMs: args.budgetMs ?? null,
        timeoutMs: args.timeoutMs ?? null,
        offlineModel: args.offlineModel === true,
        callerChatflowId: flow.callerChatflowId || flow.chatflowid || null,
        // Keep the admission pin distinct from the flow that called the harness.
        expectedHarnessChatflowId: flow.expectedHarnessChatflowId ?? null,
        // The worker must not read the team off the harness file. A missing caller stays null and the job is refused.
        workspaceId: typeof flow.workspaceId === 'string' && flow.workspaceId ? flow.workspaceId : null,
        source: args.source || 'prediction',
        // An id the caller already returned, so the run history row is the one it polls.
        runId: typeof args.runId === 'string' && /^run_[A-Za-z0-9-]{8,80}$/.test(args.runId) ? args.runId : null,
        apiKeyId: typeof args.apiKeyId === 'string' && args.apiKeyId ? args.apiKeyId.slice(0, 128) : null,
        // A worker in another process checks the same caller. A job without one is refused there.
        caller: serializableCaller(flow.harnessCaller),
        // The worker rebuilds the in-process flow runner from these plain fields.
        nestedFlowCaller: actor,
        nestedFlowDepth: Number.isInteger(flow.nestedFlowDepth) && flow.nestedFlowDepth >= 0 ? flow.nestedFlowDepth : 0,
        traceId: args.traceId || flow.executionId || null,
        // A worker in another process needs the images too. They are already within the count and size limits.
        images: promptImages(args.images),
        // Run metadata (for a tool run: the agent task and the routed input source) rides with the job too.
        metadata: serializableMetadata(args.metadata)
    }
}

// Router reply deltas are not saved with the job: the router's own text is never stored. Every other event is.
// A waiter in the same process still gets them live; a worker in another process drops them.
export function keepJobEvent(event) {
    return !(event && event.type === 'partial' && event.phase === 'route')
}

const JOB_METADATA_CHARS = 65536

// A plain JSON object within a size cap, or null. A worker in another process reads it back from the payload.
function serializableMetadata(metadata) {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
    try {
        const text = JSON.stringify(metadata)
        return text && text.length <= JOB_METADATA_CHARS ? JSON.parse(text) : null
    } catch {
        return null
    }
}

// The metadata a job runs with: the caller's own object in this process, else the copy saved on the job.
export function jobMetadata(job, local) {
    if (local?.metadata) return local.metadata
    const saved = job?.payload?.metadata
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : undefined
}

// A dead worker stops touching the row. The turn lock expires; this row used to stay `running` and pin the chat.
function reapStaleRunning(db, key, now) {
    const ttl = lockTtlMs()
    if (!ttl) return
    const cutoff = now - (ttl + 15000)
    const stale = db.prepare("SELECT id FROM jobs WHERE session_key = ? AND status = 'running' AND updated_at < ?").all(key, cutoff)
    for (const row of stale) failExpiredWorker(db, row.id, cutoff, now)
}

// Both expiry paths hold the queue transaction while checking the lease and
// reconciling committed call receipts. A refreshed or finished job wins the race.
function failExpiredWorker(db, id, cutoff, now) {
    const expired = db.prepare("SELECT payload FROM jobs WHERE id = ? AND status = 'running' AND updated_at < ?").get(id, cutoff)
    if (expired) failLostJob(db, id, expired.payload, now)
}

// Local side stores keep ownership in the payload so existing SQLite files and verified
// migration snapshots retain their layout. Never hold a SQLite writer across a network wait.
async function reconcileLocalJobs(member, key) {
    if (!existsSync(queueDbPath())) return false
    const db = database()
    const active = `status IN ('queued','running') AND ${localInlineOwner} IS NOT NULL`
    const candidates = db
        .prepare(`SELECT id, ${localInlineOwner} AS pid FROM jobs WHERE ${active}${key ? ' AND session_key = ?' : ''}`)
        .all(...(key ? [key] : []))
    const turns = localTurnCandidates(db, key)
    if (!candidates.length && !turns.length) return false
    const live = new Set((await member.members()).map(({ pid }) => pid))
    member.signal.throwIfAborted()
    if (localQueueMember() !== member || database() !== db) return false
    return immediate((tx) => {
        const current = tx.prepare(`SELECT payload FROM jobs WHERE id = ? AND ${active} AND ${localInlineOwner} = ?`)
        let changed = retireLocalTurns(tx, turns, live)
        for (const { id, pid } of candidates) {
            if (live.has(pid)) continue
            const row = current.get(id, pid)
            if (!row) continue
            failLostJob(tx, id, row.payload, Date.now())
            changed = true
        }
        return changed
    })
}

// Take the queue writer lock before reading membership. A concurrent finish or claim must
// be visible before we decide which receipts and history rows belong to a lost worker.
function reconcilePostgresJobs(db, key) {
    const rows = db
        .prepare(
            `SELECT id, payload FROM jobs WHERE status IN ('queued','running')
             AND coordinator_pid IS NOT NULL AND coordinator_pid NOT IN (${liveMembers})${key ? ' AND session_key = ?' : ''}`
        )
        .all(...(key ? [key] : []))
    for (const row of rows) failLostJob(db, row.id, row.payload, Date.now())
}

export async function reconcileAbandonedJobs() {
    const local = localQueueMember()
    if (local) return reconcileLocalJobs(local)
    const db = openHarnessPostgres('queue', { existingOnly: true })
    if (!db) return
    db.exec('BEGIN IMMEDIATE')
    try {
        reconcilePostgresJobs(db)
        db.exec('COMMIT')
    } catch (error) {
        db.exec('ROLLBACK')
        throw error
    }
}

function failLostJob(db, id, payload, now) {
    const message = 'The harness worker stopped before the turn finished.' + markUnconfirmedToolCalls(db, id)
    const historyId = settleLostQueueRun(db, JSON.parse(payload), 'failed', 'worker_lost', message, now)
    db.prepare(
        `UPDATE jobs SET status = 'failed', error_code = 'worker_lost', error_message = ?, updated_at = ?, result = ?,
         payload = ${finishedPayload(db)} WHERE id = ?`
    ).run(message, now, historyId ? JSON.stringify({ runId: historyId }) : null, id)
}

// Called after the API has authorized this specific history row. A lost HTTP waiter cannot
// reconcile an orphaned job itself. The session index and admission ID identify that one job.
export function reconcilePublicQueueRun(run, workspaceId) {
    const db = database()
    const runId = queuedHistoryIdSql(db)
    const canRestoreSuccess = db.dialect === 'postgres' && Boolean(workspaceId)
    const now = Date.now()
    const stale = staleAfter()
    const row = db
        .prepare(
            `SELECT id, status FROM jobs WHERE session_key = ? AND ${runId} = ?
         AND ((status = 'running' AND updated_at < ?) OR (status = 'failed' AND error_code = 'worker_lost')
              OR (status = 'cancelled' AND error_code = 'aborted') ${canRestoreSuccess ? "OR status = 'succeeded'" : ''})`
        )
        .get(sessionKey(run.harness, run.chatId), run.id, stale ? now - stale : 0)
    if (!row) return false
    if (row.status === 'succeeded') {
        // The worker durably accepted the result, but its history/accounting transaction may have
        // rolled back. Recover only the job with the original workspace, run, chat and key.
        const job = db
            .prepare(
                `SELECT CASE WHEN h.usage_recorded THEN NULL ELSE j.result END AS result, j.updated_at, h.usage_recorded
             FROM jobs j JOIN run_history h ON ${acceptedUsageJob}
             WHERE j.id = ? AND h.id = ? AND h.harness_name = ? AND h.chat_id = ? AND h.usage_workspace_id = ?`
            )
            .get(row.id, run.id, run.harness, run.chatId, workspaceId)
        if (job?.usage_recorded) return true // A concurrent poll already recovered this run. Reload the authorized result.
        if (!job?.result) return false
        const result = JSON.parse(job.result)
        if (result?.runId !== run.id) return false
        if (run.status === 'succeeded' || run.status === 'completed_with_errors') {
            accountReturnedBackgroundRun(run.harness, run.id, workspaceId, result)
        } else {
            finishHarnessRun(run, { result, finishedAt: Number(job.updated_at), saveResult: true, usageWorkspace: workspaceId })
        }
    } else if (row.status === 'running') {
        immediate((tx) => failExpiredWorker(tx, row.id, now - stale, now))
    } else {
        // Also repair a receipt already settled by an older worker or a drained storage upgrade.
        immediate((tx) => {
            const job = tx.prepare('SELECT payload, status, error_code, error_message, updated_at FROM jobs WHERE id = ?').get(row.id)
            if (job?.error_code === 'worker_lost' || job?.error_code === 'aborted')
                settleLostQueueRun(tx, JSON.parse(job.payload), job.status, job.error_code, job.error_message, job.updated_at)
        })
    }
    return true
}

// The owning queue transaction has established that the worker can no longer acknowledge its calls.
function markUnconfirmedToolCalls(db, id) {
    const entries = db.prepare('SELECT event FROM job_events WHERE job_id = ? AND event LIKE ? ORDER BY seq').all(id, journalPrefix)
    const calls = new Map()
    for (const row of entries) {
        const entry = JSON.parse(row.event)
        calls.set(entry.callId, entry)
    }
    const pending = [...calls.values()].filter((entry) => entry.phase === 'dispatched')
    for (const entry of pending) appendJobEvent(db, id, { ...entry, phase: 'uncertain' })
    if (!pending.length) return ''
    const callsDescription = pending.length === 1 ? '1 dispatched tool call' : pending.length + ' dispatched tool calls'
    return ' The outcome of ' + callsDescription + ' could not be confirmed. Check the destination before retrying.'
}

// Images and private admission receipts only travel to the consumer. Drop both in
// the same write that marks a job terminal, including a failed worker lease.
function finishedPayload(db) {
    return db.dialect === 'postgres'
        ? "(payload::jsonb - 'images' - 'managedUploadReceipts')::text"
        : "json_remove(payload, '$.images', '$.managedUploadReceipts')"
}

export function enqueueHarnessJob(args) {
    assertJobsAllowed()
    const key = sessionKey(args.name, args.chatId)
    const id = `job_${randomUUID()}`
    const now = Date.now()
    const admitted = jobPayload(args)
    // A synchronous waiter has no precreated history row. Reserve its id before dispatch
    // so another process can settle that exact row without opting into background result retention.
    if (!admitted.runId) admitted.syncHistoryId = newRunId()
    // Inline requests depend on this process's local context, even while waiting for a slot.
    // External requests stay unowned until a worker claims them.
    const inline = queueMode() === 'inline'
    const inlineOwner = inline && database().memberPid
    const localOwner = inline && localQueueMember()?.pid
    if (localOwner) admitted.inlineCoordinatorPid = localOwner
    const payload = JSON.stringify(admitted)
    const insert = `INSERT INTO jobs (id, session_key, status, payload, cancel_requested, created_at, updated_at${
        inlineOwner ? ', coordinator_pid' : ''
    })
                    SELECT ?, ?, 'queued', ?, 0, ?, ?${inlineOwner ? ', ?' : ''}`
    const params = [id, key, payload, now, now]
    if (inlineOwner) params.push(inlineOwner)
    // The common case has no outstanding lease or job. A single conditional insert
    // establishes that fact and reserves the session under the database writer lock.
    const claimed = database()
        .prepare(
            insert +
                ` WHERE NOT EXISTS (SELECT 1 FROM turns WHERE session_key = ?)
                      AND NOT EXISTS (SELECT 1 FROM jobs WHERE session_key = ? AND status IN ('queued', 'running'))`
        )
        .run(...params, key, key)
    if (!claimed.changes) {
        // A real conflict may be an expired lease or a lost worker. Recheck and repair it under one transaction.
        immediate((db) => {
            db.prepare('DELETE FROM turns WHERE session_key = ? AND expires_at <= ?').run(key, now)
            // PostgreSQL can retain a disconnected member's lock past replacement startup.
            if (db.memberPid) {
                reconcilePostgresJobs(db, key)
                db.prepare(
                    `DELETE FROM turns WHERE session_key = ? AND substring(owner from '^pg:([0-9]+):')::int NOT IN (${liveMembers})`
                ).run(key)
            }
            reapStaleRunning(db, key, now)
            const held = db.prepare('SELECT 1 AS ok FROM turns WHERE session_key = ?').get(key)
            const active = db.prepare(`SELECT 1 AS ok FROM jobs WHERE session_key = ? AND status IN ('queued', 'running')`).get(key)
            if (held || active) throw turnBusyError()
            db.prepare(insert).run(...params)
        })
    }
    if (queueMode() === 'external' && harnessUsesPostgres()) notifyQueueWorkers()
    return { id, sessionKey: key }
}

export function claimJob(idlePoll = false) {
    // The external supervisor replaces a failed member. An operator job pause can just wait.
    if (queueMode() === 'external') assertStorageReady()
    if (jobsStopped()) return null
    // The statement claims the first queued job and returns that same row to exactly one worker.
    const db = database()
    const now = Date.now()
    const row =
        db.dialect === 'postgres'
            ? db.claimQueuedJob(now, idlePoll)
            : db.prepare(claimLocalJobSql).get(now, localQueueMember()?.pid ?? null)
    if (!row) return null
    return { id: row.id, payload: JSON.parse(row.payload), cancelRequested: row.cancel_requested === 1 }
}

// The coordinator owns the exclusive instance lock and has stopped queue admission.
export function stopQueueJobs(drained) {
    immediate((db) => {
        db.prepare("UPDATE jobs SET cancel_requested=1 WHERE status='running' AND cancel_requested=0").run()
        const message = 'Stopped for a storage upgrade.'
        const now = Date.now()
        const stop = `UPDATE jobs SET status='cancelled', cancel_requested=1, error_code='aborted', error_message=?, updated_at=?,
                      payload=${finishedPayload(db)}`
        db.prepare(stop + " WHERE status='queued'").run(message, now)
        if (drained) {
            const finish = db.prepare(stop + " WHERE id=? AND status='running'")
            for (const { id } of db.prepare("SELECT id FROM jobs WHERE status='running'").all()) {
                finish.run(message + markUnconfirmedToolCalls(db, id), now, id)
            }
            for (const table of ['turns', 'try_profile_turns', 'agent_turns']) {
                if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) db.exec('DELETE FROM ' + table)
            }
        }
    })
}

function requestJobCancellation(db, id) {
    db.prepare(
        "UPDATE jobs SET cancel_requested = 1, updated_at = ? WHERE id = ? AND cancel_requested = 0 AND status IN ('queued','running')"
    ).run(Date.now(), id)
}

// null means there is no native queue job for this origin. Only then may the API
// use the released local/Redis abort controller, which does not carry actor identity.
export function cancelOwnedPublishedTurn(origin, chatId, workspaceId, actor) {
    if (!workspaceId || !origin?.id || !chatId) return null
    const owner = actor?.via === 'session' ? actor.tryOwner : actor?.via === 'api_key' ? actor.apiKeyId : null
    return immediate((db) => {
        // Column paths below are constants. All request and actor values stay bound.
        const field = (...keys) =>
            db.dialect === 'postgres' ? `payload::jsonb #>> '{${keys.join(',')}}'` : `json_extract(payload,'$.${keys.join('.')}')`
        const originFilter = `status IN ('queued','running') AND ${field('engine')} = 'native' AND ${field('workspaceId')} = ?
            AND ${field('callerChatflowId')} = ? AND ${field('chatId')} = ?`
        const scope = [workspaceId, origin.id, chatId]
        const unmatched = () => (db.prepare(`SELECT 1 AS found FROM jobs WHERE ${originFilter} LIMIT 1`).get(...scope) ? false : null)
        if (typeof owner !== 'string' || !owner) return unmatched()
        const identity = actor.via === 'session' ? field('nestedFlowCaller', 'tryOwner') : field('nestedFlowCaller', 'apiKeyId')
        const authority = [actor.via, actor.via, owner]
        const keyMatch = actor.via === 'api_key' ? ` AND ${field('caller', 'apiKeyId')} = ?` : ''
        if (actor.via === 'api_key') authority.push(owner)
        const tickets = db.prepare(
            `SELECT id, ${field('name')} AS name, ${field('expectedHarnessChatflowId')} AS expected, ${field('nativeRolePin')} AS pin,
             ${field('cancelScope')} AS stamp FROM jobs WHERE ${originFilter} AND CAST(${field('nestedFlowDepth')} AS TEXT) = '0'
             AND ${field('caller', 'via')} = ? AND ${field('nestedFlowCaller', 'via')} = ? AND ${identity} = ?${keyMatch}
             AND id > ? ORDER BY id LIMIT 32`
        )
        let cursor = ''
        let cancelled = false
        while (true) {
            const rows = tickets.all(...scope, ...authority, cursor)
            for (const row of rows) {
                const roster = getHarness(row.name)
                if (!roster?.chatflowId || roster.workspaceId !== workspaceId || (row.expected && row.expected !== roster.chatflowId))
                    continue
                if (origin.type === 'HARNESS' && (origin.id !== roster.chatflowId || origin.name !== row.name)) continue
                if (row.stamp) {
                    const stamp = JSON.parse(row.stamp)
                    if (stamp.target !== roster.chatflowId || stamp.createdAt !== roster.createdAt || stamp.updatedAt !== roster.updatedAt)
                        continue
                    if (origin.type !== 'HARNESS' && (!stamp.originRevision || stamp.originRevision !== origin.revision)) continue
                } else if (origin.type !== 'HARNESS' || !row.pin) continue
                if (row.pin && nativeRolePin(roster) !== row.pin) continue
                requestJobCancellation(db, row.id)
                cancelled = true
            }
            if (rows.length < 32) {
                if (cancelled) return true
                if (rows.length || cursor) return false
                return unmatched()
            }
            cursor = rows[rows.length - 1].id
        }
    })
}

export function markCancel(id) {
    requestJobCancellation(database(), id)
}

// The waiter and an inline worker can observe the same disconnect. Only a successful
// queue commit satisfies it. Event handlers leave a storage failure for the waiter to retry.
function jobDisconnect(id) {
    let attempted = false
    let committed = false
    const persist = () => {
        if (committed) return
        // A previous commit may only have lost its acknowledgement.
        if (!attempted || !cancelRequested(id)) {
            attempted = true
            markCancel(id)
        }
        committed = true
    }
    return {
        persist,
        get committed() {
            return committed
        },
        onAbort() {
            try {
                persist()
            } catch {
                // Abort events cannot report a store error to their asynchronous caller.
            }
        }
    }
}

// The same writer fence used to finish jobs decides which side of the deadline won.
// A previously requested cancellation does not renew the lease or settle the job.
function statusAtWaitTimeout(id, cancellationCommitted) {
    return immediate((db) => {
        if (!cancellationCommitted) requestJobCancellation(db, id)
        const row = db.prepare('SELECT status FROM jobs WHERE id = ?').get(id)
        if (!row) throw new HarnessError('not_found', `Harness job ${id} was not found.`)
        return row.status
    })
}

export function cancelRequested(id) {
    const db = database()
    if (db.dialect === 'postgres' && typeof id === 'string' && !id.includes('\0')) return db.readJobCancellation(id)
    return db.prepare('SELECT cancel_requested FROM jobs WHERE id = ?').get(id)?.cancel_requested === 1
}

export function touchJob(id) {
    const row = database()
        .prepare(`UPDATE jobs SET updated_at = ? WHERE id = ? AND status = 'running' RETURNING cancel_requested`)
        .get(Date.now(), id)
    // A forced drain can settle the row before a live worker's next heartbeat.
    return row ? row.cancel_requested === 1 : cancelRequested(id)
}

const journalPrefix = '{"type":"nativeToolReceipt",%'

export function readEvents(id, afterSeq) {
    return database()
        .prepare('SELECT seq, event FROM job_events WHERE job_id = ? AND seq > ? AND event NOT LIKE ? ORDER BY seq')
        .all(id, afterSeq, journalPrefix)
        .map((row) => ({ seq: row.seq, event: JSON.parse(row.event) }))
}

export function readJob(id) {
    const row = database()
        .prepare('SELECT id, status, result, error_code, error_message, updated_at, cancel_requested FROM jobs WHERE id = ?')
        .get(id)
    return jobFromRow(row)
}

function jobFromRow(row) {
    if (!row) return null
    let result = null
    if (row.result) {
        try {
            result = JSON.parse(row.result)
        } catch {
            result = null
        }
    }
    return {
        id: row.id,
        status: row.status,
        result,
        errorCode: row.error_code,
        errorMessage: row.error_message,
        updatedAt: row.updated_at,
        cancelRequested: row.cancel_requested === 1
    }
}

export function finishJob(id, { status, result, errorCode, errorMessage }) {
    let body = null
    if (result != null) {
        try {
            body = JSON.stringify(result)
        } catch {
            body = null
        }
    }
    const db = database()
    db.prepare(
        `UPDATE jobs
         SET status = ?, result = ?, error_code = ?, error_message = ?, updated_at = ?, payload = ${finishedPayload(db)}
         WHERE id = ? AND status IN ('queued', 'running')`
    ).run(status, body, errorCode || null, errorMessage || null, Date.now(), id)
}

function offlineLoadNode(payload) {
    if (payload?.offlineModel !== true || process.env.CUTTLELY_HARNESS_OFFLINE_MODEL !== 'scripted') return undefined
    return async function loadNode() {
        return class OfflineChat {
            async init() {
                return {
                    async invoke(messages) {
                        const first = messages?.[0]
                        const content = typeof first?.content === 'string' ? first.content : ''
                        if (content.includes('You are Harness Prime for')) return { content: 'answer:0|writer' }
                        if (content.includes('You route work')) return { content: '{"steps":[]}' }
                        return { content: 'specialist:ok' }
                    }
                }
            }
        }
    }
}

// The node pool copies workspaceId off the harness file. The job payload is the caller's team.
export function callerFlowOptions(payload, flowOptions) {
    const next = { ...(flowOptions || {}) }
    if (payload?.callerChatflowId && next.callerChatflowId == null) next.callerChatflowId = payload.callerChatflowId
    next.workspaceId = payload?.workspaceId || undefined
    next.harnessCaller = payload?.caller || undefined
    next.expectedHarnessChatflowId = payload?.expectedHarnessChatflowId ?? undefined
    next.nestedFlowCaller = payload?.nestedFlowCaller || undefined
    next.nestedFlowDepth = Number.isInteger(payload?.nestedFlowDepth) && payload.nestedFlowDepth >= 0 ? payload.nestedFlowDepth : 0
    return next
}

async function jobRuntime(job, local, selected) {
    const offline = offlineLoadNode(job.payload)
    if (local?.componentNodes || local?.flowOptions || local?.loadNode) {
        return {
            componentNodes: local.componentNodes,
            loadNode: local.loadNode || offline,
            flowOptions: local.flowOptions
        }
    }
    if (!workerContextFor) {
        const { bootHarnessNodePool } = await import('./node-pool.mjs')
        const booted = await bootHarnessNodePool()
        if (booted?.ready) setWorkerContext(booted.contextFor)
    }
    if (typeof workerContextFor === 'function') {
        const record = selected || getHarness(job.payload.name)
        let runtime = null
        try {
            runtime = record
                ? await workerContextFor(record, {
                      nestedFlowCaller: job.payload.nestedFlowCaller,
                      nestedFlowDepth: job.payload.nestedFlowDepth
                  })
                : null
        } catch (error) {
            console.info(`[harness] worker ${process.pid} node pool context failed (${error?.name || 'Error'})`)
        }
        if (runtime?.componentNodes || runtime?.flowOptions) {
            return {
                componentNodes: runtime.componentNodes,
                loadNode: runtime.loadNode || offline,
                flowOptions: callerFlowOptions(job.payload, runtime.flowOptions)
            }
        }
    }
    return { loadNode: offline, flowOptions: callerFlowOptions(job.payload) }
}

// External workers expose only the job for this exact chat, never another chat on the same team.
export function callerWorkspaceForJob(name, chatId) {
    const flowOptions = callerFlowOptionsForJob(name, chatId)
    return flowOptions === null ? null : flowOptions?.workspaceId
}

export function callerFlowOptionsForJob(name, chatId) {
    if (!name || !chatId) return undefined
    let rows = []
    try {
        rows = database().prepare(`SELECT payload FROM jobs WHERE status = 'running' AND session_key = ?`).all(sessionKey(name, chatId))
    } catch {
        return undefined
    }
    let caller
    for (const row of rows) {
        let payload
        try {
            payload = JSON.parse(row.payload)
        } catch {
            continue
        }
        if (payload?.name !== name || payload?.chatId !== chatId) continue
        // Admission serializes a chat. Conflicting rows cannot choose a principal for a tool call.
        if (caller !== undefined) return null
        caller = callerFlowOptions(payload)
    }
    return caller
}

function savedRunId(row) {
    const id = row && typeof row.id === 'string' ? row.id : ''
    return /^run_[A-Za-z0-9-]{8,80}$/.test(id) ? id : ''
}

function resultWithRunId(result, runId) {
    if (!runId || !result || typeof result !== 'object' || Array.isArray(result)) return result
    return { ...result, runId }
}

export async function executeJob(job) {
    return trackStorageJob((signal) => executeClaimedJob(job, signal))
}

async function executeClaimedJob(job, stop, selected) {
    const request = localRuns.get(job.id)
    const local = request?.args
    const controller = new AbortController()
    const onLocalAbort = () => {
        request.disconnect.onAbort()
        controller.abort()
    }
    local?.signal?.addEventListener('abort', onLocalAbort)
    // Poll cancellation on every tick. Renew the durable worker timestamp well inside
    // the stale-worker grace period, including on the first tick after a delayed claim.
    let nextHeartbeat = 0
    const timer = setInterval(() => {
        if (stop.aborted) return
        let cancelled
        const now = performance.now()
        if (now >= nextHeartbeat) {
            nextHeartbeat = now + 500
            cancelled = touchJob(job.id)
        } else {
            cancelled = cancelRequested(job.id)
        }
        if (cancelled || local?.signal?.aborted) controller.abort()
    }, 25)
    if (typeof timer.unref === 'function') timer.unref()
    let savedId = ''
    const onRecorded = (row) => {
        const id = savedRunId(row)
        if (id) savedId = id
        local?.onRecorded?.(row)
    }
    const runArgs = {
        name: job.payload.name,
        // Omission in an admitted job represents Router, even if a later publish changes the default.
        mode: job.payload.mode ?? 'router',
        // Jobs admitted before engine selection was recorded use the released runtime.
        [admittedAgentEngine]: job.payload.engine ?? 'hermes',
        // Older native jobs and strict admissions keep strict checks even on an on-demand worker.
        [admittedNativeRolePin]: job.payload.nativeRolePin ?? null,
        chatId: job.payload.chatId,
        input: job.payload.input,
        source: local?.source || job.payload.source,
        runId: local?.runId || job.payload.runId || undefined,
        syncHistoryId: job.payload.syncHistoryId,
        apiKeyId: local?.apiKeyId || job.payload.apiKeyId || undefined,
        traceId: local?.traceId || job.payload.traceId,
        metadata: jobMetadata(job, local),
        onRecorded
    }
    try {
        // No localRuns entry means another process claimed the job. Refuse before runHarness so no history row is written.
        if (!local) {
            const caller = typeof job.payload.workspaceId === 'string' ? job.payload.workspaceId : ''
            const record = getHarness(job.payload.name)
            if (!caller || (record && caller !== (record.workspaceId || ''))) {
                throw new HarnessError('wrong_workspace', `Harness "${job.payload.name}" belongs to another workspace.`)
            }
        }
        const { runHarness, assertHarnessWorkspace, recordCancelledHarnessRun } = await import('./run.mjs')
        assertHarnessWorkspace(job.payload.name, callerFlowOptions(job.payload))
        const cancelBeforeStart = () => {
            stop.throwIfAborted()
            if (!job.cancelRequested && !cancelRequested(job.id) && !local?.signal?.aborted) return
            controller.abort()
            recordCancelledHarnessRun(runArgs)
            throw new HarnessError('aborted', 'Client disconnected')
        }
        cancelBeforeStart()
        availability.assertRuntimeAvailable(undefined, runArgs[admittedAgentEngine])
        const runtime = await jobRuntime(job, local, selected)
        cancelBeforeStart()
        // The waiter is another process when the queue is external, so its onRecorded never runs.
        // The saved history id rides on the job result. The waiter reads it and then drops the field.
        const result = await runHarness({
            ...runArgs,
            ...(selected ? { record: selected } : {}),
            images: job.payload.images,
            managedUploadReceipts: job.payload.managedUploadReceipts,
            budgetMs: local?.budgetMs ?? job.payload.budgetMs ?? undefined,
            timeoutMs: local?.timeoutMs ?? job.payload.timeoutMs ?? undefined,
            baseUrl: local?.baseUrl,
            fetchImpl: local?.fetchImpl,
            componentNodes: runtime.componentNodes,
            loadNode: runtime.loadNode,
            forceSpecialistFailure: local?.forceSpecialistFailure,
            ...(job.payload.trustedOutputPreview === true ? { trustedOutputPreview: true } : {}),
            modelBaseUrl: local?.modelBaseUrl,
            flowOptions: { ...runtime.flowOptions, [nativeToolJournal]: (entry) => recordToolPhase(job.id, entry) },
            signal: AbortSignal.any([controller.signal, stop]),
            // Tracer callbacks exist only in the process that queued the job. A worker elsewhere runs untraced.
            callbacks: local?.callbacks,
            onAnswerPins: local?.onAnswerPins,
            onEvent: (event) => {
                if (keepJobEvent(event)) appendEvent(job.id, event)
                // In this process the waiter's own callback still gets them live, without a saved copy.
                else local?.onEvent?.(event)
            }
        })
        const stored = resultWithRunId(result, savedId)
        finishJob(job.id, { status: 'succeeded', result: stored })
        console.info(`[harness] worker ${process.pid} job ${job.id} ${job.payload.name} succeeded`)
        return stored
    } catch (error) {
        const code = controller.signal.aborted ? 'aborted' : error?.code || 'harness_failed'
        const message = code === 'aborted' ? 'Client disconnected' : error?.message || 'The harness job failed.'
        finishJob(job.id, {
            status: code === 'aborted' ? 'cancelled' : 'failed',
            errorCode: code,
            errorMessage: message,
            result: savedId ? { runId: savedId } : undefined
        })
        console.info(`[harness] worker ${process.pid} job ${job.id} ${job.payload.name} ${code}`)
        throw error
    } finally {
        clearInterval(timer)
        local?.signal?.removeEventListener('abort', onLocalAbort)
        localRuns.delete(job.id)
    }
}

function staleAfter() {
    const ttl = lockTtlMs()
    if (!ttl) return 0
    return ttl + 15000
}

// PostgreSQL can read several waiters in a single snapshot. Wake pending readers together
// so their next cursors share a batch even when the original requests arrived at different times.
let nextPostgresPoll
function waitForNextPoll(db) {
    if (db.dialect !== 'postgres') return new Promise((resolve) => setTimeout(resolve, 15))
    nextPostgresPoll ??= new Promise((resolve) => {
        setTimeout(() => {
            nextPostgresPoll = undefined
            resolve()
        }, 15)
    })
    return nextPostgresPoll
}

// Image bytes only ride to the waiter. Once it has them, the stored row keeps the image names, not the bytes, so
// completed rows do not grow the queue database.
export function forgetJobImageBytes(id, result) {
    const artifacts = Array.isArray(result?.artifacts) ? result.artifacts : []
    if (!artifacts.some((item) => item && typeof item.base64 === 'string')) return
    const lean = {
        ...result,
        artifacts: artifacts.map((item) => (item && typeof item === 'object' ? { ...item, base64: undefined } : item))
    }
    database().prepare('UPDATE jobs SET result = ? WHERE id = ?').run(JSON.stringify(lean), id)
}

function deliverSQLiteEvents(id, seq, onEvent) {
    for (const row of readEvents(id, seq)) {
        seq = row.seq
        onEvent?.(row.event)
    }
    return seq
}

async function readPostgresJobUpdate(db, id, seq, onEvent) {
    const row = await db.pollJob(id, seq, journalPrefix)
    // Storage maintenance may have started while the observer yielded the API thread.
    assertJobsAllowed()
    for (const encoded of row?.events || []) {
        const event = JSON.parse(encoded)
        onEvent?.(event)
    }
    return { job: jobFromRow(row), seq: row?.last_seq ?? seq }
}

function readSQLiteJobUpdate(id, seq, onEvent) {
    // SQLite uses separate reads. Flush a final event committed after the first read.
    seq = deliverSQLiteEvents(id, seq, onEvent)
    const job = readJob(id)
    if (job?.status === 'succeeded') seq = deliverSQLiteEvents(id, seq, onEvent)
    return { job, seq }
}

export async function waitForJob(id, { onEvent, signal, timeoutMs } = {}) {
    const disconnect = signal && (localRuns.get(id)?.disconnect || jobDisconnect(id))
    signal?.addEventListener('abort', disconnect.onAbort)
    let retryCancellation = true
    let seq = 0
    const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : 0
    try {
        for (;;) {
            assertJobsAllowed()
            if (signal?.aborted && !disconnect.committed) {
                try {
                    disconnect.persist()
                } catch (error) {
                    if (!retryCancellation) throw error
                    retryCancellation = false
                    await new Promise((resolve) => setTimeout(resolve, 15))
                    continue
                }
            }
            const db = database()
            const update =
                db.dialect === 'postgres' ? await readPostgresJobUpdate(db, id, seq, onEvent) : readSQLiteJobUpdate(id, seq, onEvent)
            seq = update.seq
            const job = update.job
            if (!job) throw new HarnessError('not_found', `Harness job ${id} was not found.`)
            if (job.status === 'succeeded') {
                forgetJobImageBytes(id, job.result)
                return job.result
            }
            if (job.status === 'failed' || job.status === 'cancelled') {
                const error = new HarnessError(job.errorCode || 'harness_failed', job.errorMessage || 'The harness job failed.')
                if (error.code === 'RUNTIME_UNAVAILABLE') Object.assign(error, { statusCode: 503, retryAfterSeconds: 5 })
                const saved = savedRunId({ id: job.result?.runId })
                if (saved) error.runId = saved
                throw error
            }
            const stale = staleAfter()
            if (stale && job.status === 'running' && Date.now() - job.updatedAt > stale) {
                const now = Date.now()
                immediate((db) => failExpiredWorker(db, id, now - stale, now))
                continue
            }
            if (deadline && Date.now() >= deadline) {
                const status = statusAtWaitTimeout(id, disconnect?.committed)
                // Flush terminal events committed after this poll, using its advanced cursor.
                if (status === 'succeeded' || status === 'cancelled' || status === 'failed') continue
                throw new HarnessError('worker_timeout', 'The harness job did not finish before its wait elapsed.')
            }
            await waitForNextPoll(db)
        }
    } finally {
        signal?.removeEventListener('abort', disconnect.onAbort)
    }
}

function kickInline() {
    if (queueMode() !== 'inline') return
    const limit = workerConcurrency()
    while (inlineActive < limit) {
        const job = claimJob()
        if (!job) return
        inlineActive += 1
        executeJob(job)
            .catch(() => {
                // waitForJob throws the error stored on the job.
            })
            .finally(() => {
                inlineActive -= 1
                kickInline()
            })
    }
}

// Test seam: pause a persisted job before any worker claims it.
export const queueHooks = {
    afterEnqueue: null,
    get localRunCount() {
        return localRuns.size
    }
}

export async function runQueuedHarness(args) {
    // Refused before a job row, the same as a run that does not queue.
    assertHarnessCaller(args?.name, args?.flowOptions?.harnessCaller)
    // Resource ownership precedes availability, including calls that bypass the server.
    const { assertHarnessWorkspace } = await import('./run.mjs')
    assertHarnessWorkspace(args.name, args.flowOptions, args.record)
    availability.assertRuntimeAvailable(undefined, selectAgentEngine(args.name))
    let job
    try {
        job = enqueueHarnessJob(args)
    } catch (error) {
        if (error?.code !== 'busy') throw error
        const local = localQueueMember()
        if (local && (await reconcileLocalJobs(local, sessionKey(args.name, args.chatId)))) {
            job = enqueueHarnessJob(args)
        } else {
            kickInline()
            throw error
        }
    }
    if (queueHooks.afterEnqueue) await queueHooks.afterEnqueue(job)
    localRuns.set(job.id, { args, disconnect: args.signal && jobDisconnect(job.id) })
    try {
        kickInline()
        return await waitForJob(job.id, { onEvent: args.onEvent, signal: args.signal, timeoutMs: args.timeoutMs })
    } finally {
        // An external worker cannot remove the waiting process's request context.
        localRuns.delete(job.id)
    }
}

// Each pass considers at most eight unfinished admissions and settles at most one accepted
// job. Moving past a failed workspace lets another team's result finish on the next pass.
export function recoverAcceptedUsage(after = '') {
    if (!harnessUsesPostgres() || jobsStopped()) return ''
    const db = database()
    const candidates = db
        .prepare(
            `SELECT h.id,h.harness_name,h.usage_workspace_id,EXISTS (SELECT 1 FROM jobs j WHERE ${acceptedUsageJob}) AS accepted
         FROM (SELECT id,harness_name,chat_id,api_key_id,usage_workspace_id FROM run_history
               WHERE ${openUsageRun} AND id > ? ORDER BY id LIMIT 8) h ORDER BY h.id`
        )
        .all(after)
    for (const candidate of candidates) {
        if (!candidate.accepted) continue
        try {
            const run = getRun(candidate.harness_name, candidate.id)
            if (run) reconcilePublicQueueRun(run, candidate.usage_workspace_id)
        } catch {
            // A temporary accounting rejection leaves its result available for the next sweep.
        }
        return candidate.id
    }
    return candidates.length === 8 ? candidates.at(-1).id : ''
}

export function startAcceptedUsageRecovery() {
    if (!harnessUsesPostgres()) return
    let cursor = ''
    const timer = setInterval(() => {
        try {
            cursor = recoverAcceptedUsage(cursor)
        } catch {
            // Database health and coordinator ownership are monitored outside this optional retry.
        }
    }, 5000)
    timer.unref()
    return () => clearInterval(timer)
}

export function startWorkerLoop() {
    const stopRecovery = startAcceptedUsageRecovery()
    let stopped = false,
        wake,
        hinted = false
    const closeListener =
        queueMode() === 'external'
            ? listenForQueueWork(() => {
                  if (!wake || hinted) return
                  hinted = true
                  wake()
              })
            : undefined
    function waitForWork(poll = true) {
        return new Promise((resolve) => {
            const timer =
                poll &&
                setTimeout(() => {
                    // After a hint that another worker already consumed, keep the ordinary idle interval.
                    hinted = false
                    done(true)
                }, 50)
            function done(timedOut = false) {
                clearTimeout(timer)
                wake = undefined
                resolve(timedOut)
            }
            wake = done
        })
    }
    async function runSerial() {
        let idlePoll = false
        while (!stopped) {
            const job = claimJob(idlePoll)
            if (!job) {
                idlePoll = await waitForWork()
                continue
            }
            idlePoll = false
            hinted = false
            try {
                await executeJob(job)
            } catch {
                // The job row holds the code. The waiter throws it.
            }
        }
    }
    async function runRetrievalPair() {
        const { runExternalWorkerPair } = await import('./worker-overlap.mjs')
        const { pairedWorkerRecord } = await import('./run.mjs')
        await runExternalWorkerPair({
            database,
            jobsStopped,
            claimJob,
            pairedWorkerRecord,
            stopped: () => stopped,
            execute: (job, record) => {
                hinted = false
                return trackStorageJob((signal) => executeClaimedJob(job, signal, record))
            },
            wait: waitForWork,
            wake: () => wake?.()
        })
    }
    const finished = (async () => {
        console.info(`[harness] worker ${process.pid} started`)
        if (process.env.CUTTLELY_NATIVE_RETRIEVAL_SLOTS === '2' && queueMode() === 'external' && harnessUsesPostgres()) {
            await runRetrievalPair()
        } else {
            await runSerial()
        }
        console.info(`[harness] worker ${process.pid} stopped`)
    })()
    return {
        stop() {
            stopped = true
            wake?.()
        },
        finished: finished.finally(async () => {
            stopRecovery?.()
            await closeListener?.()
        })
    }
}

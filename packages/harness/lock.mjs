import { assertJobsAllowed, assertStorageReady } from './side-store-maintenance.mjs'
import { harnessUsesPostgres, localQueueMember, openHarnessPostgres, tryProfileLease, releaseProfileLease } from './side-store-postgres.mjs'
import { QUEUE_SCHEMA, insertTurnLease, turnLeaseStatements } from './side-store-schema.mjs'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { turnBudgetMs } from './budget.mjs'
import { HarnessError } from './errors.mjs'
import { dataRoot } from './paths.mjs'
import { sessionKey } from './session.mjs'
import { processStartTicks } from './try-live.mjs'

export const BUSY_MESSAGE = 'A reply is still in progress in this chat. Try again in a moment.'

let cached = null

export function queueDbPath() {
    return path.join(dataRoot(), 'harness-queue.sqlite')
}

export function database() {
    assertStorageReady()
    if (cached && (cached.dialect === 'postgres') !== harnessUsesPostgres()) closeQueueDb()
    if (cached) return cached
    if (harnessUsesPostgres()) {
        cached = openHarnessPostgres('queue')
        return cached
    }
    const file = queueDbPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec(`PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        ${QUEUE_SCHEMA}`)
    cached = db
    return db
}

export function closeQueueDb() {
    if (!cached) return
    try {
        cached.close()
    } catch {
        // Already closed.
    }
    cached = null
}

// 0 means the row does not expire. Otherwise a dead worker cannot pin the chat past this.
export function lockTtlMs() {
    const raw = process.env.CUTTLELY_HARNESS_LOCK_MS
    if (raw != null && String(raw).trim() !== '') {
        const n = Number(raw)
        if (Number.isFinite(n) && n >= 0) return Math.floor(n)
    }
    const budget = turnBudgetMs()
    return budget > 0 ? budget + 5000 : 120000
}

function expiresAt(now) {
    const ttl = lockTtlMs()
    return ttl === 0 ? Number.MAX_SAFE_INTEGER : now + ttl
}

function isConstraint(error) {
    const code = String(error?.code || '')
    return code === '23505' || code.includes('CONSTRAINT') || /unique|constraint/i.test(String(error?.message || ''))
}

export function immediate(fn) {
    const db = database()
    db.exec('BEGIN IMMEDIATE')
    try {
        const value = fn(db)
        db.exec('COMMIT')
        return value
    } catch (error) {
        try {
            db.exec('ROLLBACK')
        } catch {
            // The transaction is already closed.
        }
        throw error
    }
}

function writeTurnLease(action, ...params) {
    const db = database()
    if (db.dialect === 'postgres') return db.writeTurnLease(action, params)
    return db.prepare(turnLeaseStatements[action]).run(...params)
}

export function acquireTurn(name, chatId) {
    const key = sessionKey(name, chatId)
    const pid = database().memberPid ?? localQueueMember()?.pid
    const owner = `${pid ? 'pg:' + pid : process.pid}:${randomUUID()}`
    const now = Date.now()
    try {
        const acquired = writeTurnLease('acquire', key, owner, expiresAt(now))
        if (!acquired.changes) {
            // Expiry must delete the old lease so its guarded query receipts detach from this session.
            immediate((db) => {
                db.prepare('DELETE FROM turns WHERE session_key = ? AND expires_at <= ?').run(key, now)
                db.prepare(insertTurnLease).run(key, owner, expiresAt(now))
            })
        }
    } catch (error) {
        if (error?.code === 'busy') throw error
        if (isConstraint(error)) throw new HarnessError('busy', BUSY_MESSAGE)
        throw error
    }
    return { key, owner }
}

// Snapshot before checking PostgreSQL. Another process can replace the turn
// during the network wait, so deletion must also match the exact owner token.
export function localTurnCandidates(db, key) {
    return db
        .prepare(`SELECT session_key, owner FROM turns WHERE owner LIKE 'pg:%'${key ? ' AND session_key = ?' : ''}`)
        .all(...(key ? [key] : []))
}

export function retireLocalTurns(db, candidates, live) {
    let changed = false
    const remove = db.prepare('DELETE FROM turns WHERE session_key = ? AND owner = ?')
    for (const { session_key, owner } of candidates) {
        const pid = Number(/^pg:([0-9]+):/.exec(owner)?.[1])
        if (pid && !live.has(pid) && remove.run(session_key, owner).changes) changed = true
    }
    return changed
}

// Direct turns bypass queue admission. Only consult membership on a conflict.
export async function admitTurn(name, chatId) {
    try {
        return acquireTurn(name, chatId)
    } catch (error) {
        const member = localQueueMember()
        if (error?.code !== 'busy' || !member) throw error
        const db = database()
        const candidates = localTurnCandidates(db, sessionKey(name, chatId))
        if (!candidates.length) throw error
        const live = new Set((await member.members()).map(({ pid }) => pid))
        member.signal.throwIfAborted()
        if (localQueueMember() !== member || database() !== db) throw error
        retireLocalTurns(db, candidates, live)
        return acquireTurn(name, chatId)
    }
}

// One owner-scoped write: an old worker cannot renew a replacement worker's lease.
export function renewTurn(held) {
    if (!held?.key || !held?.owner) return
    const expiry = expiresAt(Date.now())
    writeTurnLease('renew', expiry, held.key, held.owner, expiry)
}

// Only the live turn owns this timer. Cancellation and its earliest hard deadline stop
// renewal even if work never settles. With every deadline off (0), it renews until
// cancellation or finally, as before. A zero lease still explicitly never expires.
export function startTurnRenewal(held, { signal, deadlineMs = 0 } = {}) {
    const deadline = deadlineMs > 0 ? performance.now() + deadlineMs : 0
    let timer
    let stopped = false
    let warned = false
    const stop = () => {
        stopped = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
    }
    const schedule = () => {
        if (stopped) return
        if (signal?.aborted || (deadline && performance.now() >= deadline)) return stop()
        const ttl = lockTtlMs()
        const interval = ttl === 0 ? 1000 : Math.max(1, Math.floor(ttl / 3))
        timer = setTimeout(
            () => {
                if (stopped) return
                if (signal?.aborted || (deadline && performance.now() >= deadline)) return stop()
                try {
                    renewTurn(held)
                } catch {
                    if (!warned) {
                        warned = true
                        console.warn('[harness] chat lock lease could not be renewed')
                    }
                }
                schedule()
            },
            deadline ? Math.min(interval, deadline - performance.now()) : interval
        )
        timer.unref()
    }
    signal?.addEventListener('abort', stop, { once: true })
    schedule()
    return stop
}

export function isCurrentTurn(held) {
    return Boolean(
        database()
            .prepare('SELECT 1 AS ok FROM turns WHERE session_key = ? AND owner = ? AND expires_at > ?')
            .get(held.key, held.owner, Date.now())
    )
}

export function releaseTurn(held) {
    if (!held?.key || !held?.owner) return
    writeTurnLease('release', held.key, held.owner)
}

export function turnBusyError() {
    return new HarnessError('busy', BUSY_MESSAGE)
}

// A fixed try path is shared by canvas and replay workers, possibly in different processes. Unlike the
// chat lease, this mutex never expires while its owner is alive: a long turn must not be cut short.
export async function acquireTryProfileTurn(scope, { wait = false } = {}) {
    assertJobsAllowed()
    assertStorageReady()
    const owner = `${process.pid}:${performance.timeOrigin}:${randomUUID()}`
    if (harnessUsesPostgres()) {
        while (!tryProfileLease(scope, owner)) {
            if (!wait) throw new HarnessError('busy', BUSY_MESSAGE)
            await new Promise((resolve) => setTimeout(resolve, 25))
        }
        return { scope, owner, postgres: true }
    }
    const startedAt = processStartTicks(process.pid)
    for (;;) {
        assertJobsAllowed()
        const acquired = immediate((db) => {
            const row = db.prepare('SELECT owner, pid, started_at FROM try_profile_turns WHERE scope = ?').get(scope)
            if (row) {
                let alive = true
                try {
                    process.kill(row.pid, 0)
                } catch (error) {
                    alive = error?.code !== 'ESRCH'
                }
                const currentStart = processStartTicks(row.pid)
                const [, origin, id] = row.owner.split(':')
                if (row.pid === process.pid && id && origin !== String(performance.timeOrigin)) alive = false
                if (alive && (!row.started_at || !currentStart || row.started_at === currentStart)) return false
                db.prepare('DELETE FROM try_profile_turns WHERE scope = ? AND owner = ?').run(scope, row.owner)
            }
            db.prepare('INSERT INTO try_profile_turns (scope, owner, pid, started_at) VALUES (?, ?, ?, ?)').run(
                scope,
                owner,
                process.pid,
                startedAt
            )
            return true
        })
        if (acquired) return { scope, owner }
        if (!wait) throw new HarnessError('busy', BUSY_MESSAGE)
        await new Promise((resolve) => setTimeout(resolve, 25))
    }
}

export function releaseTryProfileTurn(held) {
    if (held?.postgres) return releaseProfileLease(held.owner)
    database().prepare('DELETE FROM try_profile_turns WHERE scope = ? AND owner = ?').run(held.scope, held.owner)
}

import { existsSync } from 'node:fs'
import { queueDbPath } from '../harness/lock.mjs'
import { settleInterruptedQueue } from '../harness/queue.mjs'
import { harnessUsesPostgres } from '../harness/side-store-postgres.mjs'

// Run after migrations and storage selection, before accepting work. A boot ID is
// never reused. Cache one lease check per owner, then match that owner again at write time.
export async function settleInterruptedWork(source, member, queueOnly = false) {
    const postgres = source.dialect === 'postgres'
    if (postgres ? !member || member.paused() : source.dialect !== 'sqlite') return
    const observed = new Map()
    async function gone(owner) {
        if (!postgres) return true
        if (typeof owner !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(owner)) return false
        if (!observed.has(owner)) observed.set(owner, await member.ownerGone(owner))
        return observed.get(owner)
    }
    if (postgres ? harnessUsesPostgres() : existsSync(queueDbPath())) await settleInterruptedQueue(gone)
    if (queueOnly) return

    const active = [
        ['execution', "state='INPROGRESS'", `state='TERMINATED', "stoppedDate"=CURRENT_TIMESTAMP, "updatedDate"=CURRENT_TIMESTAMP`],
        ['schedule_trigger_log', "status='RUNNING'", "status='FAILED', error='The process stopped before the scheduled run finished.'"]
    ]
    for (const [table, condition, result] of active) {
        const update = `UPDATE ${table} SET ${result}, "workOwner"=NULL WHERE ${condition}`
        if (!postgres) {
            await source.query(update)
            continue
        }
        const rows = await source.query(`SELECT DISTINCT "workOwner" FROM ${table} WHERE ${condition} AND "workOwner" IS NOT NULL`)
        for (const { workOwner } of rows) {
            if (await gone(workOwner)) await source.query(update + ' AND "workOwner"=$1', [workOwner])
        }
    }

    const stores = await source.query("SELECT id,loaders,status FROM document_store WHERE loaders LIKE '%SYNCING%'")
    for (const store of stores) {
        let loaders
        try {
            loaders = JSON.parse(store.loaders)
        } catch {
            continue
        }
        if (!Array.isArray(loaders)) continue
        let interrupted = false
        for (const loader of loaders) {
            if (loader?.status !== 'SYNCING' || !(await gone(loader.workOwner))) continue
            loader.status = 'STALE'
            loader.error = 'The process stopped during refresh. Refresh again before using these documents.'
            delete loader.workOwner
            interrupted = true
        }
        if (!interrupted) continue
        // A concurrent save of any sibling wins. Never replace chunks during recovery.
        const sql = `UPDATE document_store SET loaders=?, status='STALE', "updatedDate"=CURRENT_TIMESTAMP
            WHERE id=? AND loaders=? AND status=?`
        let position = 0
        await source.query(postgres ? sql.replaceAll('?', () => '$' + ++position) : sql, [
            JSON.stringify(loaders),
            store.id,
            store.loaders,
            store.status
        ])
    }
}

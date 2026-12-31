import { existsSync } from 'node:fs'
import { queueDbPath } from '../harness/lock.mjs'
import { settleInterruptedQueue } from '../harness/queue.mjs'
import { harnessUsesPostgres } from '../harness/side-store-postgres.mjs'
import { localOwnerGone, localWorkOwner } from '../harness/try-live.mjs'

// Run after storage selection. A PostgreSQL application can still use local harness stores.
export async function settleInterruptedWork(source, member, queueOnly = false) {
    if (process.env.MODE === 'queue' || !['postgres', 'sqlite'].includes(source.dialect)) return
    const postgres = source.dialect === 'postgres'
    if (postgres && (!member || member.paused())) return
    const observed = new Map()
    async function postgresOwnerGone(owner) {
        if (!member || typeof owner !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(owner)) return false
        if (!observed.has(owner)) observed.set(owner, await member.ownerGone(owner))
        return observed.get(owner)
    }
    if (harnessUsesPostgres()) await settleInterruptedQueue(postgresOwnerGone)
    else if (existsSync(queueDbPath())) await settleInterruptedQueue(localOwnerGone)
    if (queueOnly) return

    // An untagged owner could have run through the broker, even after a mode change.
    const gone = postgres ? postgresOwnerGone : localOwnerGone
    const active = [
        ['execution', "state='INPROGRESS'", `state='TERMINATED', "stoppedDate"=CURRENT_TIMESTAMP, "updatedDate"=CURRENT_TIMESTAMP`],
        ['schedule_trigger_log', "status='RUNNING'", "status='FAILED', error='The process stopped before the scheduled run finished.'"]
    ]
    for (const [table, condition, result] of active) {
        const rows = await source.query(`SELECT DISTINCT "workOwner" FROM ${table} WHERE ${condition} AND "workOwner" LIKE 'direct.%'`)
        for (const { workOwner } of rows) {
            if (!workOwner.startsWith('direct.') || !(await gone(workOwner.slice(7)))) continue
            await source.query(
                `UPDATE ${table} SET ${result}, "workOwner"=NULL WHERE ${condition} AND "workOwner"=${postgres ? '$1' : '?'}`,
                [workOwner]
            )
        }
    }
    const owner = postgres ? member.workOwner : localWorkOwner
    return owner && 'direct.' + owner
}

import { settleInterruptedQueue } from '../harness/queue.mjs'

export async function settleInterruptedWork(source, member, queueOnly = false) {
    if (source.dialect !== 'postgres' || process.env.MODE === 'queue' || !member || member.paused()) return
    const observed = new Map()
    async function gone(owner) {
        if (typeof owner !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(owner)) return false
        if (!observed.has(owner)) observed.set(owner, await member.ownerGone(owner))
        return observed.get(owner)
    }
    await settleInterruptedQueue(gone)
    if (queueOnly) return

    // Untagged rows may have run through the broker before a mode change.
    const active = [
        ['execution', "state='INPROGRESS'", `state='TERMINATED', "stoppedDate"=CURRENT_TIMESTAMP, "updatedDate"=CURRENT_TIMESTAMP`],
        ['schedule_trigger_log', "status='RUNNING'", "status='FAILED', error='The process stopped before the scheduled run finished.'"]
    ]
    for (const [table, condition, result] of active) {
        const rows = await source.query(`SELECT DISTINCT "workOwner" FROM ${table} WHERE ${condition} AND "workOwner" LIKE 'direct.%'`)
        for (const { workOwner } of rows) {
            if (!workOwner.startsWith('direct.') || !(await gone(workOwner.slice(7)))) continue
            await source.query(`UPDATE ${table} SET ${result}, "workOwner"=NULL WHERE ${condition} AND "workOwner"=$1`, [workOwner])
        }
    }
    return 'direct.' + member.workOwner
}

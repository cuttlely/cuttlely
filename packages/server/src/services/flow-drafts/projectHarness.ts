import type { ChatFlow } from '../accessKeys/resources'
import { AppError } from '../accessKeys/errors'
import { acquireNameLock, assertHarnessAvailable, assertNameAvailable, loadHarness, withProfileLock } from '../harnesses'
import { draftNodeRegistry } from './index'

const conflict = () => new AppError(409, 'The saved Harness could not be synchronized. Check the roster and ownership in Studio.')
const args = (flow: ChatFlow) => ({
    name: flow.name,
    chatflowId: flow.id,
    workspaceId: flow.workspaceId,
    flowData: flow.flowData,
    componentNodes: draftNodeRegistry()
})

// A plan and a draft may compile a roster in memory but never claim a name or write a profile.
export async function checkHarnessRoster(flow: ChatFlow) {
    try {
        const engine = await loadHarness('sync-from-flow.mjs')
        engine.assertSavedHarnessName(flow.name)
        if (flow.cliUnpublished && (await loadHarness('record-files.mjs')).readRecord(flow.name + '.json') !== null) throw conflict()
        const roster = engine.rosterFromFlow(args(flow), { inheritSavedFields: false })
        ;(await loadHarness('store.mjs')).assertRosterLimits(roster)
        ;(await loadHarness('pinned-names.mjs')).assertPinnedQueryRoster(roster)
        await assertNameAvailable(flow.name, flow.workspaceId, { claiming: true, readOnly: true, record: roster })
        return roster
    } catch {
        throw conflict()
    }
}

// Roster storage can be external to the application database. Hold the name lock
// across SQL commit. Undo only this writer's roster if the SQL transaction rolls back.
export function harnessPublication() {
    let release: (() => void) | undefined
    let restore: (() => Promise<void>) | undefined
    async function transaction<T>(work: () => Promise<T>) {
        try {
            return await work()
        } catch (error) {
            if (restore) {
                try {
                    await withProfileLock(restore)
                } catch {
                    throw new AppError(503, 'Harness synchronization needs operator recovery. Verify the active roster before retrying.')
                }
            }
            throw error
        } finally {
            release?.()
        }
    }
    async function sync(flow: ChatFlow, principal: string, createOnly = false) {
        release = await acquireNameLock(flow.name)
        await withProfileLock(async () => {
            const roster = await checkHarnessRoster(flow)
            try {
                assertHarnessAvailable(flow.name)
                const records = await loadHarness('record-files.mjs')
                const engine = await loadHarness('sync-from-flow.mjs')
                const profile = await loadHarness('profile.mjs')
                const entry = flow.name + '.json'
                const prior = records.readRecord(entry)
                const previous = prior === null ? null : JSON.parse(prior)
                if (createOnly) {
                    if (prior !== null) throw conflict()
                    // As in Studio, clear leftovers only while holding the native locks.
                    await assertNameAvailable(flow.name, flow.workspaceId, { claiming: true, record: roster })
                } else if (previous?.chatflowId !== flow.id || previous.workspaceId !== flow.workspaceId || previous.name !== flow.name)
                    throw conflict()
                const caller = { via: 'api_key', apiKeyId: principal, harnesses: [flow.name], harnessIds: { [flow.name]: flow.id } }
                let saved: string | undefined
                await engine.syncHarnessFromFlow({ ...args(flow), caller, createOnly }, (bytes: string, undoSettings?: () => boolean) => {
                    saved = bytes
                    restore = async () => {
                        if (records.readRecord(entry) !== bytes) throw conflict()
                        if (createOnly) {
                            // Use native conditional staging before removal. As in a
                            // canvas delete, cleanup treats even staged records as saved.
                            records.stageRecord(flow.name, JSON.parse(bytes))
                            let restored = false
                            try {
                                restored = undoSettings?.() === true
                            } catch {
                                // Still remove our local roster and profiles, then
                                // report the incomplete recovery to the operator.
                            }
                            records.removeRecord(entry + '.deleting')
                            const cleanup = await loadHarness('cleanup.mjs')
                            const outcome = await cleanup.removeHarnessProfiles(flow.name, { reason: 'project publication rolled back' })
                            if (!restored || outcome.error || outcome.kept?.length) throw conflict()
                            return
                        }
                        records.writeRecord(entry, prior, bytes)
                        profile.compileProfile(previous)
                    }
                })
                if (!saved || records.readRecord(entry) !== saved) throw conflict()
            } catch {
                throw conflict()
            }
        })
    }
    return { transaction, sync }
}

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { HarnessError } from '../errors.mjs'
import { managedUploadActor } from '../prediction-files.mjs'
import { bundledExecutorSelected } from './native-bundled-executor.mjs'
import { offlineWorkerGrantSource } from './native-offline-worker.mjs'

const turns = new AsyncLocalStorage()
const idle = new Map()
const borrowed = new Set()
const maxIdle = 2
const idleMs = 30_000

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const uploadFingerprint = (files) => hash(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1)))

function scope(context, specialist) {
    const actor = managedUploadActor(context.moduleOptions?.flowOptions?.nestedFlowCaller)
    if (
        !actor ||
        context.moduleOptions?.flowOptions?.nestedFlowDepth !== 0 ||
        context.replay ||
        typeof context.chatId !== 'string' ||
        !context.chatId ||
        context.chatId.length > 160 ||
        !specialist.name
    )
        return null
    const roster = context.roster
    if (!roster || (roster.tryId && roster.tryOwner !== actor)) return null
    const saved = offlineWorkerGrantSource(context, specialist, 'CUTTLELY_NATIVE_OFFLINE_PYTHON')
    if (!saved?.workspaceId || !saved.chatflowId || !saved.createdAt || !saved.updatedAt) return null
    return {
        // This tuple is used only to compare callers in this process’s idle and borrowed maps.
        key: JSON.stringify([saved.workspaceId, saved.chatflowId, actor, context.chatId, specialist.name]),
        revision: hash([
            saved.createdAt,
            saved.updatedAt,
            process.env.CUTTLELY_NATIVE_WORKER_IMAGE,
            process.env.CUTTLELY_NATIVE_EXECUTOR_SOCKET
        ])
    }
}

function take(key) {
    const entry = idle.get(key)
    if (entry) {
        clearTimeout(entry.timer)
        idle.delete(key)
    }
    return entry?.state
}

async function release(state) {
    try {
        await state?.session.close()
    } catch {
        // The worker also has a hard lifetime independent of this process.
    }
}

async function cache(key, state) {
    const timer = setTimeout(() => {
        if (idle.get(key)?.state === state) void release(take(key))
    }, idleMs)
    timer.unref()
    idle.set(key, { state, timer })
    if (idle.size > maxIdle) await release(take(idle.keys().next().value))
}

// The caller wraps its complete runtime turn, including result and artifact
// delivery. A successful tool alone does not commit its kernel to another turn.
export function withOfflinePythonTurn(run) {
    if (!process.env.CUTTLELY_NATIVE_OFFLINE_PYTHON && !bundledExecutorSelected()) return run()
    const finishes = []
    return turns.run(finishes, async () => {
        let completed = false
        try {
            const result = await run()
            completed = result?.trace?.status === 'completed'
            return result
        } finally {
            await Promise.allSettled(finishes.map((finish) => finish(completed)))
        }
    })
}

export async function checkoutOfflinePython(context, specialist, files) {
    const finishes = turns.getStore()
    if (!finishes) return null
    const identity = scope(context, specialist)
    if (!identity) return null
    context.assertNativeAuthority()
    const { key, revision } = identity
    if (borrowed.has(key)) throw new HarnessError('native_worker_busy', 'An offline Python turn is already active in this chat.')
    const fingerprint = Object.keys(files).length ? uploadFingerprint(files) : null
    borrowed.add(key)

    let state
    try {
        const previous = take(key)
        if (
            previous &&
            previous.revision === revision &&
            previous.session.available !== false &&
            (!fingerprint || previous.fingerprint === fingerprint)
        )
            state = previous
        else await release(previous)

        let retained
        let disposed = false
        const lease = {
            state,
            reset: Boolean(previous && !state),
            complete(next) {
                retained = {
                    ...next,
                    revision,
                    fingerprint: uploadFingerprint(next.uploads)
                }
            },
            discard() {
                disposed = true
            }
        }
        finishes.push(async (completed) => {
            try {
                if (disposed) return
                if (completed && retained && retained.session.available !== false) {
                    context.workSignal?.throwIfAborted()
                    context.assertNativeAuthority()
                    const present = scope(context, specialist)
                    if (present?.key === key && present.revision === revision) {
                        await cache(key, retained)
                        return
                    }
                }
            } catch {
                // Lost authority releases the current isolated interpreter.
            } finally {
                borrowed.delete(key)
            }
            await release(retained)
        })
        return lease
    } catch (error) {
        borrowed.delete(key)
        throw error
    }
}

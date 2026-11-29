import { HarnessError } from '../errors.mjs'

// Transfer a released slot to the oldest waiting caller. An aborted waiter never starts work.
export function workerSlots(concurrency, maxWaiting, busyMessage) {
    const waiting = new Set()
    let active = 0

    async function acquire(signal) {
        signal?.throwIfAborted()
        if (active < concurrency) {
            active++
            return
        }
        if (waiting.size >= maxWaiting) throw new HarnessError('busy', busyMessage)
        await new Promise((resolve, reject) => {
            function available() {
                signal?.removeEventListener('abort', cancelled)
                resolve()
            }
            function cancelled() {
                waiting.delete(available)
                reject(signal.reason)
            }
            waiting.add(available)
            signal?.addEventListener('abort', cancelled, { once: true })
        })
    }

    function release() {
        const next = waiting.values().next().value
        if (next) {
            waiting.delete(next)
            next()
        } else active--
    }

    return { acquire, release }
}

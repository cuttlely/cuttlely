import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { HarnessError } from '../errors.mjs'
import { workerSlots } from './native-worker-slots.mjs'

const script = fileURLToPath(new URL('./managed-files/row_worker.py', import.meta.url))
const unavailable = () => new HarnessError('workspace_unavailable', 'The native row processor is unavailable.')

function startWorker() {
    const child = spawn('/usr/bin/python3', ['-I', '-S', '-B', script], {
        cwd: '/',
        env: { LANG: 'C.UTF-8' },
        stdio: ['pipe', 'ignore', 'ignore', 'pipe']
    })
    const replyStream = child.stdio[3]
    let closed = false
    const done = new Promise((resolve) =>
        child.once('close', () => {
            closed = true
            resolve()
        })
    )
    // A child may disappear while idle; close is the definitive fence before replacement.
    child.on('error', () => {})
    child.stdin.on('error', () => child.kill('SIGKILL'))
    replyStream.on('error', () => child.kill('SIGKILL'))
    function ref(on) {
        for (const handle of [child, child.stdin, replyStream]) {
            if (on) handle.ref()
            else handle.unref()
        }
    }
    return {
        child,
        replyStream,
        done,
        ref,
        get stopped() {
            return closed || child.killed || child.exitCode !== null || child.signalCode !== null
        }
    }
}

function exchange(worker, data, maxBytes) {
    const { child, replyStream } = worker
    return new Promise((resolve, reject) => {
        const chunks = []
        let size = 0
        function finish(error, value) {
            replyStream.off('data', output)
            child.off('close', fail)
            if (error) reject(error)
            else resolve(value)
        }
        function fail() {
            finish(unavailable())
        }
        function output(chunk) {
            size += chunk.length
            if (size > maxBytes) return fail()
            chunks.push(chunk)
            const newline = chunk.indexOf(10)
            if (newline < 0) return
            if (newline !== chunk.length - 1) return fail()
            let value
            try {
                value = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
            } catch {
                return fail()
            }
            finish(null, value)
        }
        child.once('close', fail)
        replyStream.on('data', output)
        child.stdin.write(data)
    })
}

// Each lane retains at most one child, including one still exiting after cancellation.
const lanes = Array.from({ length: 4 }, () => ({}))
const free = [...lanes]
const slots = workerSlots(lanes.length, 64, 'The native row processor is busy.')
process.once('exit', () => {
    for (const lane of lanes) lane.worker?.child.kill('SIGKILL')
})

export async function callRowWorker(request, signal, maxBytes) {
    await slots.acquire(signal)
    const lane = free.pop()
    clearTimeout(lane.idle)
    const deadline = performance.now() + 3000
    const stop = () => lane.worker?.child.kill('SIGKILL')
    const timeout = setTimeout(stop, 3000)
    signal?.addEventListener('abort', stop, { once: true })
    try {
        signal?.throwIfAborted()
        const data = JSON.stringify(request) + '\n'
        for (let attempt = 0; attempt < 2; attempt++) {
            signal?.throwIfAborted()
            if (lane.worker?.stopped) {
                await lane.worker.done
                lane.worker = null
            }
            signal?.throwIfAborted()
            if (performance.now() >= deadline) throw unavailable()
            lane.worker ||= startWorker()
            lane.worker.ref(true)
            const reply = await exchange(lane.worker, data, maxBytes)
            signal?.throwIfAborted()
            if (performance.now() >= deadline) throw unavailable()
            // The host requests replacement only before executing a cell, under the installer lock.
            if (reply === 'reload-sdk') {
                stop()
                continue
            }
            if (!reply || Array.isArray(reply) || typeof reply !== 'object') throw unavailable()
            return reply
        }
        throw unavailable()
    } catch (error) {
        stop()
        if (lane.worker) await lane.worker.done
        lane.worker = null
        signal?.throwIfAborted()
        throw error
    } finally {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', stop)
        if (lane.worker) {
            lane.worker.ref(false)
            lane.idle = setTimeout(stop, 2000).unref()
        }
        free.push(lane)
        slots.release()
    }
}

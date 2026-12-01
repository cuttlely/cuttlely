import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { HarnessError } from '../errors.mjs'
import { acquireOfflineWorkerSlot, offlineWorkerContainer, removeOfflineWorker } from './native-offline-worker.mjs'

const program = readFileSync(new URL('./managed-files/offline_python_session.py', import.meta.url), 'utf8')
const maxFrame = 7 * 1024 * 1024
const maxFile = 256 * 1024
const outputPath = /^output\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const unavailable = () => new HarnessError('native_worker_unavailable', 'The offline Python kernel ended. Use reset to start again.')
const timedOut = () =>
    new HarnessError('native_worker_timeout', 'The offline Python kernel reached its time limit. Use reset to start again.')

function resultFrame(bytes, id) {
    const result = JSON.parse(bytes.toString('utf8'))
    if (result?.error === 'native_worker_busy')
        throw new HarnessError('native_worker_busy', 'The offline execution worker is busy. Retry shortly.')
    if (
        !result ||
        result.id !== id ||
        !Number.isInteger(result.exitCode) ||
        result.exitCode < 0 ||
        result.exitCode > 255 ||
        typeof result.stdout !== 'string' ||
        typeof result.stderr !== 'string' ||
        !Number.isInteger(result.stdoutBytesTotal) ||
        result.stdoutBytesTotal < 0 ||
        result.stdoutBytesTotal > maxFile ||
        !result.files ||
        typeof result.files !== 'object' ||
        Array.isArray(result.files)
    )
        throw unavailable()
    const entries = Object.entries(result.files)
    if (entries.length > 16) throw unavailable()
    for (const [name, data] of entries) {
        if (!outputPath.test(name) || typeof data !== 'string' || data.length > Math.ceil(maxFile / 3) * 4) throw unavailable()
        const bytes = Buffer.from(data, 'base64')
        if (!bytes.length || bytes.length > maxFile || bytes.toString('base64') !== data) throw unavailable()
    }
    return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stdoutBytesTotal: result.stdoutBytesTotal,
        stderr: result.stderr,
        files: Object.fromEntries(entries)
    }
}

// One foreground cell at a time. This child only speaks to the fixed guest
// supervisor. Any extra reply, lost pipe, timeout or cancellation ends the
// container, so an uncertain cell can never be run again implicitly.
export function openOfflinePythonSession({ files, signal, cellTimeoutMs = 20_000 }) {
    signal?.throwIfAborted()
    const name = 'cuttlely-offline-' + randomUUID()
    const { executable, args } = offlineWorkerContainer(name, program, 'python')
    const release = acquireOfflineWorkerSlot(signal)
    let child
    try {
        child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    } catch {
        release()
        throw unavailable()
    }

    let nextId = 1
    let chunks = []
    let frameBytes = 0
    let pending, idle, closing, fault
    const expire = setTimeout(() => close(timedOut()), 180_000)
    expire.unref()
    const onAbort = () => close(signal.reason)

    function close(reason = unavailable()) {
        if (closing) return closing
        fault = reason
        clearTimeout(expire)
        clearTimeout(idle)
        clearTimeout(pending?.timer)
        pending?.signal?.removeEventListener('abort', pending.abort)
        signal?.removeEventListener('abort', onAbort)
        const waiter = pending
        pending = undefined
        chunks = []
        closing = Promise.resolve()
            .then(async () => {
                child.stdin.destroy()
                child.kill('SIGKILL')
                await removeOfflineWorker(executable, name)
            })
            .finally(release)
        // The caller owns this rejection. Cleanup proceeds independently of it.
        waiter?.reject(reason)
        return closing
    }

    child.on('error', () => close())
    child.on('close', () => close())
    child.stdin.on('error', () => close())
    child.stdout.on('data', (chunk) => {
        if (closing) return
        frameBytes += chunk.length
        if (!pending || frameBytes > maxFrame) {
            close()
            return
        }
        const newline = chunk.indexOf(10)
        if (newline < 0) {
            chunks.push(chunk)
            return
        }
        if (newline !== chunk.length - 1) {
            close()
            return
        }
        try {
            chunks.push(chunk.subarray(0, newline))
            const result = resultFrame(Buffer.concat(chunks), pending.id)
            signal?.throwIfAborted()
            pending.signal?.throwIfAborted()
            const waiter = pending
            pending = undefined
            chunks = []
            frameBytes = 0
            clearTimeout(waiter.timer)
            waiter.signal?.removeEventListener('abort', waiter.abort)
            idle = setTimeout(() => close(timedOut()), 45_000)
            idle.unref()
            waiter.resolve(result)
        } catch (error) {
            close(error?.harnessError ? error : unavailable())
        }
    })
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()

    return {
        get available() {
            return !closing && nextId <= 32
        },
        async execute(source, { signal: cellSignal, language, timeoutMs } = {}) {
            signal?.throwIfAborted()
            cellSignal?.throwIfAborted()
            if (fault) throw fault
            if (pending || nextId > 32) throw unavailable()
            clearTimeout(idle)
            const id = nextId++
            if (language !== undefined && (language !== 'shell' || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000))
                throw unavailable()
            const input = JSON.stringify({ id, source, ...(language && { language, timeoutMs }), ...(id === 1 && { files }) }) + '\n'
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => close(timedOut()), (language ? timeoutMs + 1000 : cellTimeoutMs) + (id === 1 ? 8000 : 0))
                const abort = () => close(cellSignal.reason)
                pending = { id, resolve, reject, timer, signal: cellSignal, abort }
                cellSignal?.addEventListener('abort', abort, { once: true })
                if (cellSignal?.aborted) {
                    abort()
                    return
                }
                child.stdin.write(input, (error) => {
                    if (error) close()
                })
            })
        },
        close
    }
}

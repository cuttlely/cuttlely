import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { HarnessError } from '../errors.mjs'
import { workerSlots } from './native-worker-slots.mjs'

const script = fileURLToPath(new URL('./managed-files/browser_output.py', import.meta.url))
const slots = workerSlots(2, 32, 'The static page reader is busy.')
const unavailable = () => new HarnessError('native_unsupported', 'Static page output could not be safely prepared.')

// Redact once before a page can enter the navigation cache or any model-facing result.
// URLs used for authorization and reference IDs never come from the redacted text.
export async function redactPageText({ tree, compact, title }, url, signal) {
    await slots.acquire(signal)
    try {
        signal?.throwIfAborted()
        const finished = Promise.withResolvers()
        const child = execFile(
            '/usr/bin/python3',
            ['-I', '-S', '-B', script],
            { cwd: '/', env: { LANG: 'C.UTF-8' }, signal, timeout: 3000, maxBuffer: 512 * 1024 },
            (error, stdout) => finished.resolve({ error, stdout })
        )
        const closed = new Promise((resolve) => child.once('close', resolve))
        child.stdin.on('error', () => {})
        child.stdin.end(JSON.stringify([tree, compact, title, url]))
        await closed
        const { error, stdout } = await finished.promise
        signal?.throwIfAborted()
        if (error) throw unavailable()
        let values
        try {
            values = JSON.parse(stdout)
        } catch {
            throw unavailable()
        }
        if (!Array.isArray(values) || values.length !== 4 || !values.every((v) => typeof v === 'string')) throw unavailable()
        return { tree: values[0], compact: values[1], title: values[2], url: values[3] }
    } finally {
        slots.release()
    }
}

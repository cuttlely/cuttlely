import { CliError } from './remote.js'

const MAX_BYTES = 8 * 1024 * 1024

function invalidStream() {
    return new CliError('INVALID_STREAM', 'The server returned an invalid prediction stream.')
}

// Cuttlely writes "message:" followed by JSON in data fields. Only a blank
// line dispatches an event. A truncated final frame cannot complete a run.
export async function* predictionEvents(body, signal) {
    if (!body) throw invalidStream()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0
    let pending = ''
    let data = []
    signal?.throwIfAborted()
    const reader = body.getReader()
    const cancel = () => reader.cancel().catch(() => {})
    signal?.addEventListener('abort', cancel, { once: true })
    try {
        for (;;) {
            const { done, value: chunk } = await reader.read()
            signal?.throwIfAborted()
            if (done) break
            bytes += chunk.byteLength
            if (bytes > MAX_BYTES) throw new CliError('RESPONSE_TOO_LARGE', 'The prediction stream exceeded 8 MiB.')
            const text = decoder.decode(chunk, { stream: true })
            let start = 0
            for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', start)) {
                const line = (pending + text.slice(start, i)).replace(/\r$/, '')
                pending = ''
                start = i + 1
                if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
                else if (line === '' && data.length) {
                    const event = JSON.parse(data.join('\n'))
                    if (typeof event?.event !== 'string' || !event.event) throw invalidStream()
                    data = []
                    yield event
                }
            }
            pending += text.slice(start)
        }
        decoder.decode()
    } catch (error) {
        signal?.throwIfAborted()
        if (error instanceof CliError) throw error
        if (error instanceof SyntaxError || error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') throw invalidStream()
        throw new CliError('STREAM_DISCONNECTED', 'The prediction stream disconnected. The run may still exist.')
    } finally {
        signal?.removeEventListener('abort', cancel)
        cancel()
        reader.releaseLock()
    }
}

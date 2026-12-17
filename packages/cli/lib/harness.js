import { CliError } from './remote.js'

// Match the named Harness routes and history.safeRunId, including letter case.
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const RUN_ID = /^run_[A-Za-z0-9-]{8,80}$/
const PENDING = new Set(['queued', 'running'])
const UNSUCCESSFUL = new Set(['completed_with_errors', 'failed', 'cancelled'])

function invalidResponse() {
    throw new CliError('INVALID_RESPONSE', 'The server returned an inconsistent Harness run response.')
}

async function start(ctx, name, base) {
    const body = { question: ctx.input }
    if (ctx.flags['chat-id']) body.chatId = ctx.flags['chat-id']
    const response = await ctx.request(base + '/async', { body })
    const data = await ctx.json(response)
    if (response.status !== 202 || data?.harness !== name || typeof data.runId !== 'string' || !RUN_ID.test(data.runId)) {
        throw new CliError('INVALID_RESPONSE', 'Could not confirm the Harness start. Check run history before starting another run.')
    }
    // The server returns root-relative paths. Only accept absolute equivalents on the configured origin.
    const expected = `/api/v1${base}/${data.runId}`
    const matches = (url, path) => url === path || (ctx.origin && url === ctx.origin + path)
    if (
        data.status !== 'queued' ||
        !matches(data.statusUrl, expected) ||
        !matches(data.resultUrl, expected + '/result') ||
        typeof data.chatId !== 'string' ||
        !data.chatId ||
        (body.chatId && data.chatId !== body.chatId)
    ) {
        throw new CliError('INVALID_RESPONSE', 'Check the returned run ID before starting another run.', 2, {
            data: { harness: name, runId: data.runId }
        })
    }
    return data
}

// The result API stores metadata. Do not expose bytes, internal receipts or arbitrary download links.
function artifactMetadata(items, path) {
    if (!Array.isArray(items)) invalidResponse()
    return items.map((item, index) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) invalidResponse()
        const metadata = {}
        for (const key of ['type', 'name', 'mime', 'specialist']) {
            if (typeof item[key] === 'string') metadata[key] = item[key]
        }
        if (Number.isSafeInteger(item.bytes)) metadata.bytes = item.bytes
        if (item.downloadUrl === `/api/v1${path}/artifacts/${index}`) metadata.downloadUrl = item.downloadUrl
        return metadata
    })
}

async function read(ctx, name, runId, path) {
    const result = ctx.command === 'harness result'
    let delay = 1000
    let missing = 0
    for (;;) {
        ctx.signal.throwIfAborted()
        const response = await ctx.request(result ? path + '/result' : path)
        const row = await ctx.json(response)
        if (response.status !== 200 || row?.harness !== name || (result ? row.runId : row.id) !== runId) invalidResponse()

        const data = result ? row : { ...row, runId }
        const pending = PENDING.has(data.status)
        if (!pending && data.status !== 'succeeded' && !UNSUCCESSFUL.has(data.status)) invalidResponse()
        if (result) {
            if (data.finished !== !pending || (pending && data.result !== null)) invalidResponse()
            if (data.result?.artifacts !== undefined) data.result.artifacts = artifactMetadata(data.result.artifacts, path)
        }
        if (UNSUCCESSFUL.has(data.status) || data.error) {
            throw new CliError('RUN_FAILED', 'The Harness run did not complete successfully.', 1, { data })
        }
        if (!result) return data
        if (!pending) {
            // History may settle just before the result is saved. Only --wait may repeat this read.
            if (data.result !== null) {
                if (typeof data.result?.text !== 'string') invalidResponse()
                return data
            }
            if (!ctx.flags.wait || ++missing > 2) {
                throw new CliError('RESULT_UNAVAILABLE', 'The Harness finished without a saved result.', 1, { data })
            }
        } else if (!ctx.flags.wait) return data
        // The shared transport bounds the total deadline, including sleeps and read retries.
        await ctx.sleep(delay)
        delay = Math.min(delay * 2, 5000)
    }
}

export async function harnessCommand(ctx) {
    const [name, runId] = ctx.args
    if (typeof name !== 'string' || !NAME.test(name)) {
        throw new CliError('USAGE', 'Use a Harness name starting with a letter, then letters, digits, underscores or hyphens (maximum 64).')
    }
    const base = `/harnesses/${name}/runs`
    if (ctx.command === 'harness run') return start(ctx, name, base)
    if (typeof runId !== 'string' || !RUN_ID.test(runId)) {
        throw new CliError('USAGE', 'Provide the exact run ID returned by harness run.')
    }
    try {
        return await read(ctx, name, runId, `${base}/${runId}`)
    } catch (error) {
        if (ctx.signal.aborted) {
            const timeout = ctx.signal.reason === 'timeout' || ctx.signal.reason?.name === 'TimeoutError'
            const message = 'Stopped waiting. The remote run may still be active.'
            throw new CliError(timeout ? 'TIMEOUT' : 'INTERRUPTED', message, timeout ? 2 : 130, { data: { harness: name, runId } })
        }
        if (error instanceof CliError) error.details.data ??= { harness: name, runId }
        throw error
    }
}

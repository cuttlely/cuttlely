import { CliError } from './remote.js'
import { predictionEvents } from './sse.js'

const failed = new Set(['failed', 'cancelled', 'completed_with_errors', 'ERROR', 'TIMEOUT'])
const privateField =
    /^(?:authorization|auth|cookie|sessionToken|apiKey|accessToken|password|stack|base64|audioChunk|runFileReceipt|agentFlowExecutedData)$/i
const artifactFields = new Set(['type', 'id', 'name', 'mime', 'specialist', 'size', 'bytes'])

// Keep conversation IDs and trace evidence, but no session credentials,
// diagnostic messages or embedded files in either event or summary output.
function publicData(value, depth = 0, artifact = false) {
    if (depth > 64) throw new CliError('INVALID_RESPONSE', 'The prediction response is too deeply nested.')
    if (Array.isArray(value)) return value.map((item) => publicData(item, depth + 1, artifact))
    if (!value || typeof value !== 'object') return artifact ? null : value
    const entries = []
    for (const [key, item] of Object.entries(value)) {
        if (privateField.test(key.replace(/[-_]/g, ''))) continue
        if (artifact && (!artifactFields.has(key) || (typeof item !== 'string' && !Number.isSafeInteger(item)))) continue
        if (artifact && key === 'bytes' && !Number.isSafeInteger(item)) continue
        if (key === 'error' && item) {
            if (typeof item.code === 'string') entries.push([key, { code: item.code }])
            continue
        }
        entries.push([key, publicData(item, depth + 1, key === 'artifacts' || (key === 'data' && value.event === 'artifacts'))])
    }
    return Object.fromEntries(entries)
}

function executionFailed(data) {
    if (typeof data.run?.id === 'string') data.runId = data.run.id
    throw new CliError('PREDICTION_FAILED', 'The prediction failed or completed with errors.', 1, { data, retryable: false })
}

function checkResult(data) {
    if (failed.has(data.run?.status) || failed.has(data.status)) executionFailed(data)
    return data
}

async function streamedResult(ctx, response) {
    const result = { text: '', events: [] }
    let finalText
    let agentAnswer
    for await (const raw of predictionEvents(response.body, ctx.signal)) {
        if (raw.event === 'error' || raw.event === 'abort') {
            if (raw.data?.run) result.run = publicData(raw.data.run)
            // Error frames can include provider messages. Keep only recovery details.
            const failure = { event: raw.event }
            if (Number.isInteger(raw.status)) failure.status = raw.status
            if (Number.isSafeInteger(raw.retryAfter)) failure.retryAfter = raw.retryAfter
            if (ctx.flags.output === 'ndjson') ctx.event(failure)
            result.events.push(failure)
            executionFailed(result)
        }
        // Agentflow can deliver its answer in the last node instead of tokens.
        // Intermediate node inputs and outputs are outside the CLI result.
        if (raw.event === 'agentFlowExecutedData') {
            if (Array.isArray(raw.data)) agentAnswer = raw.data.at(-1)?.data?.output?.content
            continue
        }
        const event = publicData(raw)
        if (ctx.flags.output === 'ndjson') ctx.event(event)
        const { data } = event
        switch (event.event) {
            case 'start':
                break
            case 'token':
                if (typeof data !== 'string') throw new CliError('INVALID_STREAM', 'Invalid prediction token.')
                result.text += data
                break
            case 'end':
                // A Harness card also emits tokens, a direct canvas only emits final.
                if (finalText !== undefined && (result.run || !result.text)) result.text = finalText
                if (!result.text && typeof agentAnswer === 'string') result.text = agentAnswer
                return checkResult(result)
            case 'metadata':
            case 'harness.recorded':
                for (const key of ['chatId', 'chatMessageId', 'sessionId', 'run', 'traceId']) {
                    if (data?.[key] !== undefined) result[key] = data[key]
                }
                result.events.push(event)
                break
            case 'artifacts':
            case 'sourceDocuments':
                if (Array.isArray(data)) {
                    const items = (result[event.event] ??= [])
                    for (const item of data) items.push(item)
                }
                break
            default:
                if (event.event === 'harness.final' && typeof data?.text === 'string') finalText = data.text
                if (event.event === 'agentFlowEvent' && typeof data === 'string') result.status = data
                result.events.push(event)
        }
    }
    throw new CliError('INCOMPLETE_STREAM', 'The prediction stream ended before completion. The run may still exist.', 1, { data: result })
}

export async function runPrediction(ctx) {
    const stream = Boolean(ctx.flags.stream)
    const body = { question: ctx.input, streaming: stream }
    const response = await ctx.request(`/prediction/${ctx.args[0]}`, { body, stream })
    if (stream && /^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type'))) return streamedResult(ctx, response)

    // The published flow may not support streaming. Use its JSON answer as-is.
    const payload = await ctx.json(response)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new CliError('INVALID_RESPONSE', 'Expected a prediction result.')
    }
    const data = publicData(payload)
    if (payload.error || payload.success === false) {
        delete data.message
        executionFailed(data)
    }
    checkResult(data)
    if (typeof data.text !== 'string' && data.json === undefined && !data.action && !data.artifacts?.length) {
        throw new CliError('INVALID_RESPONSE', 'The server returned no prediction result.')
    }
    return data
}

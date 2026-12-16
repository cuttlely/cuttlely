import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runPrediction } from '../lib/run.js'

const frame = (event, data) => 'message:\ndata:' + JSON.stringify({ event, data }) + '\n\n'
const end = frame('end', '[DONE]')
const stream = (body) => new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })

function prediction(response, flags = {}, signal = new AbortController().signal) {
    const calls = []
    const events = []
    const result = runPrediction({
        args: ['flow-1'],
        flags: { output: 'json', stream: true, ...flags },
        input: 'hi',
        signal,
        request: async (path, options) => {
            calls.push({ path, ...options })
            return response
        },
        json: (res) => res.json(),
        event: (event) => events.push(event)
    })
    return { calls, events, result }
}

test('fresh Live prediction accepts JSON even when a flow cannot stream and never replays the POST', async () => {
    for (const streaming of [false, true]) {
        const { result, calls } = prediction(Response.json({ text: 'ok', chatId: 'chat-1', sessionToken: 'secret' }), { stream: streaming })
        assert.deepEqual(await result, { text: 'ok', chatId: 'chat-1' })
        assert.deepEqual(calls, [{ path: '/prediction/flow-1', body: { question: 'hi', streaming }, stream: streaming }])
    }
})

test('bytewise UTF-8, CRLF, comments, multiline JSON, unknown events and Harness cards preserve evidence without duplicate text', async () => {
    const frames =
        ':heartbeat\n\ndata: {"event":"token",\ndata: "data":"食🍞"}\n\n' +
        frame('future', { id: 1 }) +
        frame('token', '!') +
        frame('harness.final', { text: '食🍞!' }) +
        frame('sourceDocuments', [{ page: 1 }]) +
        frame('metadata', { chatId: 'c1', sessionToken: 'secret' }) +
        end
    const bytes = new TextEncoder().encode(frames.replaceAll('\n', '\r\n'))
    const body = new ReadableStream({
        start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
            controller.close()
        }
    })
    const { result, events } = prediction(stream(body), { output: 'ndjson' })
    const answer = await result
    assert.equal(answer.text, '食🍞!')
    assert.equal(answer.chatId, 'c1')
    assert.deepEqual(answer.sourceDocuments, [{ page: 1 }])
    assert.deepEqual(
        events.map((e) => e.event),
        ['token', 'future', 'token', 'harness.final', 'sourceDocuments', 'metadata', 'end']
    )
    assert.doesNotMatch(JSON.stringify([answer, events]), /secret/)
})

test('direct Harness returns final text, recorded run, artifact metadata and progress events', async () => {
    const run = { id: 'run-1', mode: 'router', status: 'succeeded', trace: { id: 'trace-1' } }
    const frames =
        frame('harness.route', { type: 'route' }) +
        frame('artifacts', [{ type: 'png', data: 'data:image/png;base64,secret' }]) +
        frame('harness.partial', { text: 'partial' }) +
        frame('harness.final', { type: 'final', text: 'from the harness' }) +
        frame('harness.recorded', { run, chatId: 'chat-1', sessionToken: 'secret' }) +
        frame('end', {})
    const { result, events } = prediction(stream(frames))
    const answer = await result
    assert.equal(answer.text, 'from the harness')
    assert.equal(answer.chatId, 'chat-1')
    assert.deepEqual(answer.run, run)
    assert.deepEqual(answer.artifacts, [{ type: 'png' }])
    assert.ok(answer.events.some((e) => e.event === 'harness.route'))
    assert.doesNotMatch(JSON.stringify(answer), /secret/)
    assert.deepEqual(events, [])
})

test('failed or partial run status overrides HTTP success in JSON and SSE', async () => {
    for (const status of ['failed', 'completed_with_errors', 'cancelled']) {
        const run = { id: 'run-1', status, error: { message: 'secret' } }
        for (const response of [
            Response.json({ text: 'partial', run, sessionToken: 'secret' }),
            stream(frame('harness.final', { text: 'partial' }) + frame('harness.recorded', { run }) + end)
        ]) {
            const { result, events } = prediction(response, { output: 'ndjson' })
            await assert.rejects(result, (error) => {
                assert.equal(error.exit, 1)
                assert.equal(error.details.data.run.id, run.id)
                assert.equal(error.details.data.run.status, status)
                assert.doesNotMatch(JSON.stringify([error.message, error.details, events]), /secret/)
                return true
            })
        }
    }
})

test('error, abort or missing end fails even after an answer, without exposing server diagnostics', async () => {
    for (const tail of [
        frame('error', 'secret') + end,
        frame('error', { message: 'secret', run: { id: 'run-1' } }) + frame('end', {}),
        frame('abort', '[DONE]') + end,
        '',
        end.trimEnd()
    ]) {
        const { result, events, calls } = prediction(stream(frame('token', 'partial') + tail), { output: 'ndjson' })
        await assert.rejects(result, (error) => {
            assert.equal(error.exit, 1)
            assert.doesNotMatch(JSON.stringify([error.message, error.details, events]), /secret/)
            return true
        })
        assert.equal(calls.length, 1)
    }
})

test('invalid UTF-8, malformed frames and over-limit responses fail closed', async () => {
    for (const body of [Uint8Array.of(0xff), 'data: secret\n\n' + end, 'data: {}\n\n' + end, 'x'.repeat(8 * 1024 * 1024) + end]) {
        await assert.rejects(prediction(stream(body)).result, (error) => {
            assert.equal(error.exit, 2)
            assert.doesNotMatch(error.message, /secret/)
            return true
        })
    }
})

test('Agentflow final node supplies a non-token answer, and error status cannot pass as a success', async () => {
    const frames = frame('agentFlowExecutedData', [{ data: { input: 'secret', output: { content: 'Answer' } } }])
    const { result, events } = prediction(stream(frames + frame('agentFlowEvent', 'FINISHED') + end), { output: 'ndjson' })
    const answer = await result
    assert.equal(answer.text, 'Answer')
    assert.equal(answer.status, 'FINISHED')
    assert.doesNotMatch(JSON.stringify([answer, events]), /secret/)
    await assert.rejects(prediction(stream(frames + frame('agentFlowEvent', 'ERROR') + end)).result, { exit: 1 })
})

test('JSON preserves structured output and artifact sizes without returning credentials, downloads or stack traces', async () => {
    const data = await prediction(
        Response.json({
            json: { answer: 42 },
            artifacts: [{ name: 'output.png', bytes: 25, base64: 'secret', downloadUrl: 'secret' }],
            trace: { auth: 'secret', authorization: 'secret', traceId: 'abc' },
            stack: 'secret'
        })
    ).result
    assert.deepEqual(data, { json: { answer: 42 }, artifacts: [{ name: 'output.png', bytes: 25 }], trace: { traceId: 'abc' } })
    await assert.rejects(prediction(Response.json({})).result, { exit: 2 })
})

test('a streamed rate-limit failure preserves its timing without exposing the upstream message', async () => {
    const body = 'data: {"event":"error","status":429,"code":"RATE_LIMITED","retryAfter":30,"data":"secret"}\n\n'
    const { result, events } = prediction(stream(body + end), { output: 'ndjson' })
    await assert.rejects(result, { exit: 1 })
    assert.deepEqual(events, [{ event: 'error', status: 429, retryAfter: 30 }])
})

test('interruption releases a stalled stream without replaying the prediction', async () => {
    const controller = new AbortController()
    let cancelled = false
    const body = new ReadableStream({
        cancel() {
            cancelled = true
        }
    })
    const { result, calls } = prediction(stream(body), {}, controller.signal)
    await new Promise((resolve) => setImmediate(resolve))
    controller.abort()
    await assert.rejects(result, { name: 'AbortError' })
    assert.equal(cancelled, true)
    assert.equal(calls.length, 1)
    assert.equal(body.locked, false)
})

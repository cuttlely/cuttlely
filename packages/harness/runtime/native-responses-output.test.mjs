import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import testTemp from '../../../scripts/test-temp.cjs'
import test from 'node:test'
import { invokeChat, modelReplyMessage } from '../model.mjs'
import { freshNodeInstance } from '../bridge.mjs'
import { runNativeToolLoop } from './native-prime.mjs'
import { declaredSavedDrawing } from './native-presentation.mjs'

// Node initialization loads application logger/storage helpers. Keep their writes
// in this process's owned scope even with inherited S3 or application paths.
const temporary = testTemp.activateTestTempScope()
Object.assign(process.env, {
    BLOB_STORAGE_PATH: path.join(temporary.root, 'storage'),
    SECRETKEY_PATH: path.join(temporary.root, 'secrets'),
    CUTTLELY_DATA_DIR: temporary.root,
    LOG_PATH: path.join(temporary.root, 'logs'),
    STORAGE_TYPE: 'local'
})

// Load the owned model through the same package bridge used by native runs.
const node = await freshNodeInstance('chatOpenAI')
const template = await node.init(
    { id: 'synthetic-template', inputs: { modelName: 'gpt-5.6-luna', openAIApiKey: 'synthetic-key', streaming: false } },
    '',
    {}
)
assert.equal(node.name, 'chatOpenAI')
assert.equal(template.constructor.name, 'ChatOpenAI')
assert.equal(template.responses.constructor.name, 'ToolChoiceResponses')
assert.equal(template.apiKey, 'synthetic-key')
assert.equal(template.responses.apiKey, 'synthetic-key')
const ChatOpenAI = template.constructor
const tools = ['first', 'second', 'third'].map((name) => ({
    type: 'function',
    function: {
        name,
        description: 'Synthetic local-only operation',
        parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
}))
const opaque = 'synthetic-provider-private-encrypted-continuation'
const group = (name, id, callId = `call_${id}`) => [
    {
        type: 'reasoning',
        id: `rs_${id}`,
        summary: [{ type: 'summary_text', text: 'Synthetic private continuation' }],
        encrypted_content: opaque
    },
    { type: 'function_call', id: `fc_${id}`, name, call_id: callId, arguments: '{}', status: 'completed' }
]
const answer = (text) => [
    { type: 'message', id: 'msg_final', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
]
const response = (output, id) => ({
    id: `resp_${id}`,
    object: 'response',
    created_at: 1,
    status: 'completed',
    model: 'gpt-5.6-luna',
    output,
    usage: {
        input_tokens: 2,
        output_tokens: 2,
        total_tokens: 4,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 1 }
    }
})

async function provider(t, next) {
    const requests = []
    const server = http.createServer(async (req, res) => {
        let raw = ''
        for await (const chunk of req) raw += chunk
        const body = JSON.parse(raw)
        requests.push(body)
        const result = await next(body, requests.length)
        if (result.error) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(
                JSON.stringify({
                    error: { type: 'invalid_request_error', code: 'invalid_request_error', param: 'input', message: result.error }
                })
            )
            return
        }
        const data = response(result.output, requests.length)
        if (!body.stream) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify(data))
            return
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const emit = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        emit({ type: 'response.created', response: { ...data, output: [], status: 'in_progress' } })
        data.output.forEach((item, output_index) => {
            emit({
                type: 'response.output_item.added',
                output_index,
                item: item.type === 'function_call' ? { ...item, arguments: '' } : item
            })
            if (item.type === 'function_call')
                emit({ type: 'response.function_call_arguments.delta', output_index, item_id: item.id, delta: item.arguments })
            if (item.type === 'message')
                for (const content of item.content)
                    emit({ type: 'response.output_text.delta', output_index, item_id: item.id, content_index: 0, delta: content.text })
            emit({ type: 'response.output_item.done', output_index, item })
        })
        emit({ type: 'response.completed', response: data })
        res.end()
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(async () => {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
    })
    const model = (streaming = false, zdrEnabled = false) => {
        const chat = new ChatOpenAI('synthetic-provider', {
            apiKey: 'synthetic-key',
            model: 'gpt-5.6-luna',
            useResponsesApi: true,
            streaming,
            zdrEnabled,
            maxRetries: 0,
            configuration: { baseURL: `http://127.0.0.1:${server.address().port}/v1` }
        })
        assert.equal(chat.constructor, ChatOpenAI)
        assert.equal(chat.responses.constructor.name, 'ToolChoiceResponses')
        assert.equal(chat.apiKey, 'synthetic-key')
        assert.equal(chat.responses.apiKey, 'synthetic-key')
        return { chat, toolCalling: true, label: 'Synthetic provider' }
    }
    return { requests, model }
}

function dependencyError(body) {
    const input = body.input || []
    for (const item of input.filter((entry) => entry.type === 'function_call' && entry.id)) {
        const expected = item.id.replace(/^fc_/, 'rs_')
        const before = input.slice(0, input.indexOf(item))
        if (!before.some((entry) => entry.type === 'reasoning' && entry.id === expected))
            return 'Function item was provided without its required reasoning item.'
    }
}

for (const streaming of [false, true])
    test(`real SDK preserves multiple ordered reasoning/function groups, streaming=${streaming}`, async (t) => {
        const f = await provider(t, (body) => {
            const error = dependencyError(body)
            if (error) return { error }
            if (!body.tools?.length) return { output: answer('{"answer":"fallback lost continuation"}') }
            return {
                output: body.input.some((x) => x.type === 'function_call_output')
                    ? answer('all complete')
                    : [...group('first', 'a'), ...group('second', 'b')]
            }
        })
        const resolved = f.model(streaming),
            executed = []
        let callbackCount = 0
        const text = await runNativeToolLoop({
            messages: [{ role: 'user', content: 'Run two synthetic operations.' }],
            tools,
            maxCalls: 4,
            complete: (messages, offered) =>
                invokeChat(resolved, {
                    messages,
                    tools: offered,
                    toolChoice: 'auto',
                    timeoutMs: 5000,
                    callbacks: [
                        {
                            handleLLMEnd: () => {
                                callbackCount++
                            }
                        }
                    ]
                }),
            execute: async (name) => {
                executed.push(name)
                return { content: 'done' }
            }
        })
        assert.equal(text, 'all complete')
        assert.deepEqual(executed, ['first', 'second'])
        assert.equal(f.requests.length, 2, 'no rejection or JSON fallback')
        assert.equal(callbackCount, 2, 'normal SDK callbacks remain active')
        assert.equal(resolved.chat.streaming, streaming, 'saved model setting is unchanged')
        assert.ok(
            f.requests.every((request) => request.stream === streaming),
            'saved transport behavior is unchanged'
        )
        assert.deepEqual(
            f.requests[1].input.filter((x) => ['reasoning', 'function_call'].includes(x.type)).map((x) => x.id),
            ['rs_a', 'fc_a', 'rs_b', 'fc_b']
        )
    })

for (const streaming of [false, true])
    test(`ZDR replays every encrypted reasoning/function group without stored function IDs, streaming=${streaming}`, async (t) => {
        const f = await provider(t, (body) => {
                assert.equal(body.store, false)
                const input = body.input || [],
                    outputs = input.filter((item) => item.type === 'function_call_output')
                if (!outputs.length) return { output: [...group('first', 'a'), ...group('second', 'b')] }
                const native = input.filter((item) => ['reasoning', 'function_call'].includes(item.type))
                assert.deepEqual(
                    native.map((item) => (item.type === 'reasoning' ? item.id : item.name)),
                    ['rs_a', 'first', 'rs_b', 'second']
                )
                assert.ok(native.filter((item) => item.type === 'reasoning').every((item) => item.encrypted_content === opaque))
                assert.ok(native.filter((item) => item.type === 'function_call').every((item) => !item.id))
                assert.deepEqual(
                    outputs.map((item) => item.call_id),
                    native.filter((item) => item.type === 'function_call').map((item) => item.call_id)
                )
                return { output: answer('ZDR complete') }
            }),
            resolved = f.model(streaming, true)
        const text = await runNativeToolLoop({
            messages: [{ role: 'user', content: 'synthetic' }],
            tools,
            maxCalls: 4,
            complete: (messages, offered) => invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto' }),
            execute: async () => ({ content: 'done' })
        })
        assert.equal(text, 'ZDR complete')
        assert.equal(f.requests.length, 2)
        assert.equal(resolved.chat.streaming, streaming)
    })

test('full provider output is opaque to JSON and never crosses resolved model identity', async (t) => {
    const f = await provider(t, (_body, id) => ({
        output: id === 1 ? [...group('first', 'a'), ...group('second', 'b')] : answer('alternate')
    }))
    const resolved = f.model()
    const first = await invokeChat(resolved, { messages: [{ role: 'user', content: 'synthetic' }], tools, toolChoice: 'auto' })
    const issued = modelReplyMessage(first, { role: 'assistant', content: first.content, tool_calls: first.toolCalls })
    assert.doesNotMatch(JSON.stringify([first, issued]), /encrypted|Synthetic private|synthetic-provider-private|rs_a|rs_b/)
    await invokeChat(f.model(), { messages: [issued], tools, toolChoice: 'auto' })
    assert.doesNotMatch(JSON.stringify(f.requests[1]), /encrypted|Synthetic private|synthetic-provider-private|rs_a|rs_b|fc_a|fc_b/)
})

test('simultaneous calls on one owned nonstream model keep their native output isolated', async (t) => {
    let arrived = 0,
        release
    const barrier = new Promise((resolve) => {
        release = resolve
    })
    const f = await provider(t, async (body) => {
            const label = body.input.find((item) => item.role === 'user')?.content
            const input = body.input || []
            if (!input.some((item) => item.type === 'function_call_output')) {
                if (++arrived === 2) release()
                await barrier
                return { output: [...group('first', `${label}_a`), ...group('second', `${label}_b`)] }
            }
            assert.equal(dependencyError(body), undefined)
            assert.deepEqual(
                input.filter((item) => item.type === 'reasoning').map((item) => item.id),
                [`rs_${label}_a`, `rs_${label}_b`]
            )
            return { output: answer(label) }
        }),
        resolved = f.model(false)
    const run = async (label) => {
        const messages = [{ role: 'user', content: label }]
        const first = await invokeChat(resolved, { messages, tools, toolChoice: 'auto' })
        const issued = modelReplyMessage(first, { role: 'assistant', content: first.content, tool_calls: first.toolCalls })
        return invokeChat(resolved, {
            messages: [...messages, issued, ...first.toolCalls.map((call) => ({ role: 'tool', tool_call_id: call.id, content: 'done' }))],
            tools,
            toolChoice: 'auto'
        })
    }
    const [left, right] = await Promise.all([run('left'), run('right')])
    assert.equal(left.content, 'left')
    assert.equal(right.content, 'right')
    assert.equal(f.requests.length, 4)
    assert.equal(resolved.chat.streaming, false)
})

test('owned nonstream caller JSON retains exact keys/types without public text deltas', async (t) => {
    const expected = { amount: 12, ok: true }
    const f = await provider(t, () => ({ output: [group('unused', 'json')[0], ...answer(JSON.stringify(expected))] }))
    const resolved = f.model(false)
    const reply = await invokeChat(resolved, { messages: [{ role: 'user', content: 'Return only the requested JSON.' }], json: true })
    assert.deepEqual(JSON.parse(reply.content), expected)
    assert.equal(reply.toolCalls.length, 0)
    assert.doesNotMatch(JSON.stringify(reply), /encrypted|Synthetic private|synthetic-provider-private|rs_json/)
    assert.equal(f.requests.length, 1)
    assert.equal(f.requests[0].stream, false)
    assert.equal(resolved.chat.streaming, false)
})

test('a rejected nonstream request does not retain or attach another invocation output', async (t) => {
    const f = await provider(t, (_body, id) =>
            id === 1
                ? { output: [...group('first', 'earlier_a'), ...group('second', 'earlier_b')] }
                : id === 2
                ? { error: 'Synthetic request rejected' }
                : { output: answer('recovered') }
        ),
        resolved = f.model(false)
    await invokeChat(resolved, { messages: [{ role: 'user', content: 'first' }] })
    await assert.rejects(invokeChat(resolved, { messages: [{ role: 'user', content: 'second' }] }), { code: 'model_failed' })
    const reply = await invokeChat(resolved, { messages: [{ role: 'user', content: 'third' }] })
    assert.equal(reply.content, 'recovered')
    assert.equal(reply.toolCalls.length, 0)
    assert.equal(f.requests.length, 3)
    assert.doesNotMatch(JSON.stringify(reply), /earlier|encrypted|synthetic-provider-private/)
})

for (const long of [false, true])
    test(`opaque output retains normalized call/output pairing within a batch, long=${long}`, async (t) => {
        const wire = long ? 'call_' + 'x'.repeat(90) : 'call_repeat'
        const f = await provider(t, (body) => {
                const outputs = body.input.filter((item) => item.type === 'function_call_output')
                if (!outputs.length) return { output: [...group('first', 'a', wire), ...group('second', 'b', wire)] }
                const calls = body.input.filter((item) => item.type === 'function_call')
                assert.equal(dependencyError(body), undefined)
                assert.equal(new Set(calls.map((item) => item.call_id)).size, 2)
                assert.ok(calls.every((item) => item.call_id.length <= 64))
                assert.deepEqual(
                    outputs.map((item) => item.call_id),
                    calls.map((item) => item.call_id)
                )
                return { output: answer('paired batch') }
            }),
            resolved = f.model(false)
        const text = await runNativeToolLoop({
            messages: [{ role: 'user', content: 'synthetic' }],
            tools,
            maxCalls: 4,
            complete: (messages, offered) => invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto' }),
            execute: async () => ({ content: 'done' })
        })
        assert.equal(text, 'paired batch')
        assert.equal(f.requests.length, 2)
    })

test('full opaque output counts against native context budget', async (t) => {
    const large = group('first', 'large')
    large[0].encrypted_content = 'x'.repeat(8192)
    const f = await provider(t, () => ({ output: large })),
        resolved = f.model()
    await assert.rejects(
        runNativeToolLoop({
            messages: [{ role: 'user', content: 'synthetic' }],
            tools,
            maxCalls: 3,
            budget: 200,
            complete: (messages, offered) => invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto' }),
            execute: async () => ({ content: 'done' })
        }),
        { code: 'context_limit' }
    )
    assert.equal(f.requests.length, 1)
})

test('native full-output replay preserves attested saved-declaration compaction and its budget', async (t) => {
    const compact = 'Saved drawing declaration remains registered.'
    const f = await provider(t, (body) => {
            const calls = body.input.filter((item) => item.type === 'function_call')
            if (!calls.length) {
                const output = group('execute_code', 'declaration')
                output[1].arguments = JSON.stringify({ code: 'x'.repeat(6000) })
                return { output }
            }
            assert.equal(dependencyError(body), undefined)
            assert.equal(JSON.parse(calls[0].arguments).code, compact)
            return { output: answer('registered') }
        }),
        resolved = f.model(true)
    const offered = [
        { type: 'function', function: { name: 'execute_code', parameters: { type: 'object', properties: { code: { type: 'string' } } } } }
    ]
    const text = await runNativeToolLoop({
        messages: [{ role: 'user', content: 'Register the synthetic saved declaration.' }],
        tools: offered,
        maxCalls: 3,
        budget: 1000,
        complete: (messages, tools) => invokeChat(resolved, { messages, tools, toolChoice: 'auto' }),
        execute: async () => ({ content: 'Registered.', [declaredSavedDrawing]: compact })
    })
    assert.equal(text, 'registered')
    assert.equal(f.requests.length, 2)
})

test('full output replay preserves function/output pairing when wire call IDs repeat across turns', async (t) => {
    const f = await provider(t, (body) => {
            const error = dependencyError(body)
            if (error) return { error }
            if (!body.tools?.length) return { output: answer('{"answer":"fallback"}') }
            const calls = body.input.filter((x) => x.type === 'function_call'),
                outputs = body.input.filter((x) => x.type === 'function_call_output')
            assert.equal(new Set(calls.map((x) => x.call_id)).size, calls.length)
            assert.ok(outputs.every((x) => calls.some((call) => call.call_id === x.call_id)))
            return {
                output:
                    outputs.length === 0
                        ? group('first', 'a', 'call_repeat')
                        : outputs.length === 1
                        ? group('second', 'b', 'call_repeat')
                        : answer('paired')
            }
        }),
        resolved = f.model()
    const text = await runNativeToolLoop({
        messages: [{ role: 'user', content: 'synthetic' }],
        tools,
        maxCalls: 4,
        complete: (messages, offered) => invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto' }),
        execute: async () => ({ content: 'done' })
    })
    assert.equal(text, 'paired')
    assert.equal(f.requests.length, 3)
})

test('provider reasoning dependency errors outrank generic required-field diagnostics and never log raw secrets', async (t) => {
    const captured = []
    t.mock.method(console, 'info', (...args) => captured.push(args))
    const secret = 'synthetic-secret-never-log-this'
    const f = await provider(t, (body) =>
        body.tools?.length
            ? { error: `Function item required reasoning call_id; ${secret}` }
            : { output: answer('{"answer":"unavailable"}') }
    )
    const result = await invokeChat(f.model(), { messages: [{ role: 'user', content: 'synthetic' }], tools, toolChoice: 'auto' })
    assert.equal(result.content, 'unavailable')
    assert.equal(captured.length, 1)
    assert.equal(captured[0][1].reason, 'tool_history')
    assert.equal(captured[0][1].parameter, 'input')
    assert.doesNotMatch(JSON.stringify(captured), new RegExp(secret))
})

for (const streaming of [false, true])
    for (const streamEntry of [false, true])
        test(`onDelta retains ordered provider groups, streaming=${streaming}, streamEntry=${streamEntry}`, async (t) => {
            const f = await provider(t, (body) => {
                const error = dependencyError(body)
                if (error) return { error }
                if (!body.tools?.length) return { output: answer('{"answer":"fallback lost continuation"}') }
                return {
                    output: body.input.some((item) => item.type === 'function_call_output')
                        ? answer('all complete')
                        : [...group('first', 'a'), ...group('second', 'b')]
                }
            })
            const resolved = f.model(streaming),
                executed = [],
                deltas = []
            // SDK default tools keep the owned model intact while selecting
            // invokeChat's no-per-call-tools streamChat path rather than bound.invoke.
            if (streamEntry) resolved.chat.defaultOptions = { tools, tool_choice: 'auto' }
            const text = await runNativeToolLoop({
                messages: [{ role: 'user', content: 'Run two synthetic operations.' }],
                tools,
                maxCalls: 4,
                complete: async (messages, offered) => {
                    const reply = await invokeChat(resolved, {
                        messages,
                        ...(streamEntry ? {} : { tools: offered, toolChoice: 'auto' }),
                        timeoutMs: 5000,
                        onDelta: (piece) => deltas.push(piece)
                    })
                    assert.doesNotMatch(JSON.stringify(reply), /encrypted|Synthetic private|synthetic-provider-private|rs_a|rs_b/)
                    return reply
                },
                execute: async (name) => {
                    executed.push(name)
                    return { content: 'done' }
                }
            })
            assert.equal(text, 'all complete')
            assert.deepEqual(executed, ['first', 'second'])
            assert.equal(f.requests.length, 2, 'no provider rejection or JSON fallback')
            assert.equal(resolved.chat.streaming, streaming, 'saved model setting is unchanged')
            assert.ok(f.requests.every((request) => request.stream === streaming))
            assert.deepEqual(
                f.requests[1].input.filter((item) => ['reasoning', 'function_call'].includes(item.type)).map((item) => item.id),
                ['rs_a', 'fc_a', 'rs_b', 'fc_b']
            )
            assert.deepEqual(deltas, ['all complete'])
        })

for (const json of [false, true])
    test(`streamChat preserves multiple plain non-concat chunks and JSON normalization, json=${json}`, async () => {
        const pieces = json ? ['{"ok":', 'true,"count":', '12}'] : ['alpha ', 'beta ', 'gamma']
        const resolved = {
            label: 'Synthetic plain chunks',
            chat: {
                invoke: async () => assert.fail('stream entry should not invoke directly'),
                stream: async function* () {
                    for (const content of pieces) yield { content }
                }
            }
        }
        const deltas = []
        const reply = await invokeChat(resolved, {
            messages: [{ role: 'user', content: 'synthetic' }],
            json,
            onDelta: (piece) => deltas.push(piece)
        })
        assert.equal(reply.content, pieces.join(''))
        assert.deepEqual(deltas, pieces)
        assert.deepEqual(reply.toolCalls, [])
        if (json) assert.deepEqual(JSON.parse(reply.content), { ok: true, count: 12 })
    })

test('streamChat preserves empty-stream and failed-stream behavior', async () => {
    const failure = new Error('Synthetic stream interruption')
    const resolved = {
        label: 'Synthetic empty chunks',
        chat: {
            invoke: async () => assert.fail('stream entry should not invoke directly'),
            stream: async function* () {}
        }
    }
    const deltas = []
    const options = { messages: [{ role: 'user', content: 'synthetic' }], onDelta: (piece) => deltas.push(piece) }
    const empty = await invokeChat(resolved, options)
    assert.deepEqual(empty, { content: '', toolCalls: [], usage: null })
    assert.deepEqual(deltas, [])
    resolved.chat.stream = async function* () {
        yield { content: 'partial' }
        throw failure
    }
    await assert.rejects(invokeChat(resolved, options), (error) => error === failure)
    assert.deepEqual(deltas, ['partial'])
})

test('nonstream onDelta full-output continuation stays private and counts against native context budget', async (t) => {
    const large = [...group('first', 'large_a'), ...group('second', 'large_b')]
    large[0].encrypted_content = 'x'.repeat(8192)
    const f = await provider(t, () => ({ output: large })),
        resolved = f.model(false),
        deltas = []
    resolved.chat.defaultOptions = { tools, tool_choice: 'auto' }
    await assert.rejects(
        runNativeToolLoop({
            messages: [{ role: 'user', content: 'Run the synthetic operations.' }],
            tools,
            maxCalls: 4,
            budget: 200,
            complete: async (messages) => {
                const reply = await invokeChat(resolved, { messages, onDelta: (piece) => deltas.push(piece) })
                assert.doesNotMatch(JSON.stringify(reply), /encrypted|Synthetic private|rs_large|x{100}/)
                return reply
            },
            execute: async () => ({ content: 'done' })
        }),
        { code: 'context_limit' }
    )
    assert.equal(f.requests.length, 1)
    assert.deepEqual(deltas, [])
    assert.equal(resolved.chat.streaming, false)
})

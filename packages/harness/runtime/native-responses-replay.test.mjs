import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import test from 'node:test'
import { invokeChat, modelReplyMessage } from '../model.mjs'
import { runNativeToolLoop } from './native-prime.mjs'

const require = createRequire(new URL('../../components/package.json', import.meta.url))
const { ChatOpenAI } = require('@langchain/openai')
const capability = 'pq_utilization_source_capabilities'
const reporting = 'pq_account_all_source_utilization'
const tools = [capability, reporting].map((name) => ({
    type: 'function',
    function: {
        name,
        description: 'Synthetic read-only reporting fixture',
        parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
}))
const opaque = 'synthetic-opaque-provider-state'

function response(output, id) {
    return {
        id: 'resp_' + id,
        object: 'response',
        created_at: 1,
        status: 'completed',
        model: 'gpt-5.6-luna',
        output,
        usage: {
            input_tokens: 3,
            output_tokens: 3,
            total_tokens: 6,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens_details: { reasoning_tokens: 1 }
        }
    }
}
function call(name, id, encrypted = opaque) {
    return [
        {
            id: 'rs_' + id,
            type: 'reasoning',
            summary: [{ type: 'summary_text', text: 'Synthetic provider continuation' }],
            encrypted_content: encrypted
        },
        { id: 'fc_' + id, type: 'function_call', call_id: 'call_' + id, name, arguments: '{}', status: 'completed' }
    ]
}
function answer(text) {
    return [
        {
            id: 'msg_final',
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text, annotations: [] }]
        }
    ]
}
async function provider(t, reply) {
    const requests = []
    const server = http.createServer(async (req, res) => {
        let text = ''
        for await (const chunk of req) text += chunk
        const body = JSON.parse(text)
        requests.push({ path: req.url, body })
        const next = reply(body, req.url, requests.length)
        res.writeHead(next.status || 200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(next.body))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(async () => {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
    })
    function model(responses = true) {
        const chat = new ChatOpenAI({
            apiKey: 'synthetic-key',
            model: responses ? 'gpt-5.6-luna' : 'gpt-4.1',
            useResponsesApi: responses,
            streaming: false,
            configuration: { baseURL: 'http://127.0.0.1:' + server.address().port + '/v1' }
        })
        return { chat, toolCalling: true, label: 'Synthetic provider', modelId: responses ? 'gpt-5.6-luna' : 'gpt-4.1' }
    }
    return { requests, model }
}

test('the real Responses SDK retains provider state from discovery through the reporting query', async (t) => {
    const fixture = await provider(t, (body, _path, id) => {
        const input = body.input || []
        const outputs = input.filter((item) => item.type === 'function_call_output')
        // Reproduce the provider's dependency between function items and their
        // original reasoning item. JSON fallback cannot repair a broken replay.
        for (const item of input.filter((entry) => entry.type === 'function_call' && entry.id)) {
            const expected = item.id.replace(/^fc_/, 'rs_')
            if (!input.some((entry) => entry.type === 'reasoning' && entry.id === expected))
                return {
                    status: 400,
                    body: {
                        error: {
                            type: 'invalid_request_error',
                            param: 'input',
                            message: 'Function call item was provided without its required reasoning item.'
                        }
                    }
                }
        }
        if (!body.tools?.length) return { body: response(answer('{"answer":"Reporting unavailable."}'), id) }
        return {
            body: response(
                !outputs.length
                    ? call(capability, 'discovery')
                    : outputs.length === 1
                    ? call(reporting, 'report')
                    : answer('{"rows":12,"coverage":"all"}'),
                id
            )
        }
    })
    const resolved = fixture.model()
    const executed = []
    const final = await runNativeToolLoop({
        messages: [{ role: 'user', content: 'Report monthly utilization across all sources.' }],
        tools,
        maxCalls: 4,
        complete: (messages, offered) => {
            assert.doesNotMatch(JSON.stringify(messages), /synthetic-opaque|Synthetic provider continuation/)
            return invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto', timeoutMs: 10000 })
        },
        execute: async (name) => {
            executed.push(name)
            return { content: JSON.stringify({ rows: name === reporting ? 12 : 0 }) }
        }
    })
    assert.deepEqual(executed, [capability, reporting])
    assert.deepEqual(JSON.parse(final), { rows: 12, coverage: 'all' })
    assert.equal(fixture.requests.length, 3, 'no rejected request or JSON fallback is needed')
    const replay = fixture.requests[2].body.input
    assert.deepEqual(
        replay.filter((item) => item.type === 'reasoning').map((item) => item.id),
        ['rs_discovery', 'rs_report']
    )
})

test('provider state is opaque in JSON and is never forwarded to another Responses or Completions model', async (t) => {
    const fixture = await provider(t, (_body, path, id) => ({
        body: path.endsWith('/chat/completions')
            ? {
                  id: 'chat_fixture',
                  object: 'chat.completion',
                  model: 'gpt-4.1',
                  choices: [{ index: 0, message: { role: 'assistant', content: 'alternate' }, finish_reason: 'stop' }],
                  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
              }
            : response(id === 1 ? call(capability, 'private') : answer('alternate'), id)
    }))
    const original = fixture.model()
    const messages = [{ role: 'user', content: 'Run a synthetic discovery.' }]
    const first = await invokeChat(original, { messages, tools, toolChoice: 'auto', timeoutMs: 10000 })
    assert.doesNotMatch(JSON.stringify(first), /synthetic-opaque|Synthetic provider continuation/)
    const issued = modelReplyMessage(first, { role: 'assistant', content: first.content, tool_calls: first.toolCalls })
    const history = [...messages, issued, { role: 'tool', tool_call_id: first.toolCalls[0].id, content: 'done' }]
    for (const alternate of [fixture.model(), fixture.model(false)]) {
        await invokeChat(alternate, { messages: history, tools, toolChoice: 'auto', timeoutMs: 10000 })
        const request = fixture.requests.at(-1).body
        assert.doesNotMatch(JSON.stringify(request), /synthetic-opaque|Synthetic provider continuation|rs_private|fc_private/)
    }
})

test('opaque provider continuation counts against the native loop context budget', async (t) => {
    const fixture = await provider(t, (_body, _path, id) => ({ body: response(call(capability, 'bounded', 'x'.repeat(8192)), id) }))
    const resolved = fixture.model()
    await assert.rejects(
        runNativeToolLoop({
            messages: [{ role: 'user', content: 'Run a synthetic discovery.' }],
            tools,
            maxCalls: 4,
            budget: 200,
            complete: (messages, offered) => invokeChat(resolved, { messages, tools: offered, toolChoice: 'auto', timeoutMs: 10000 }),
            execute: async () => ({ content: 'done' })
        }),
        { code: 'context_limit' }
    )
    assert.equal(fixture.requests.length, 1)
})

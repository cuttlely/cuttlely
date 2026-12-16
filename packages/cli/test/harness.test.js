import assert from 'node:assert/strict'
import { test } from 'node:test'
import { harnessCommand } from '../lib/harness.js'
import { CliError } from '../lib/remote.js'

const name = 'Bakery-team_2'
const runId = 'run_7d1c2a4e-5b6f-4c3d-9e8f-0a1b2c3d4e5f'
const base = `/harnesses/${name}/runs`
const path = `${base}/${runId}`
const started = {
    harness: name,
    runId,
    chatId: 'api-17',
    status: 'queued',
    statusUrl: '/api/v1' + path,
    resultUrl: '/api/v1' + path + '/result'
}
const pending = { harness: name, runId, status: 'running', finished: false, result: null }
const done = { ...pending, status: 'succeeded', finished: true, result: { text: '38 loaves', sources: ['Bakes'], artifacts: [] } }

function fixture(command, ...responses) {
    const calls = []
    const delays = []
    const controller = new AbortController()
    return {
        command: 'harness ' + command,
        args: command === 'run' ? [name] : [name, runId],
        origin: 'https://demo.invalid',
        input: 'How many loaves?',
        flags: {},
        signal: controller.signal,
        controller,
        calls,
        delays,
        request: async (url, { body } = {}) => {
            calls.push({ url, body })
            assert.ok(responses.length, 'unexpected request')
            const value = responses.shift()
            if (value instanceof Error) throw value
            if (value instanceof Response) return value
            return Response.json(value, { status: body ? 202 : 200 })
        },
        json: (response) => response.json(),
        sleep: async (ms) => delays.push(ms)
    }
}

test('start posts one question and defaults to a fresh chat and the published mode', async () => {
    for (const chatId of [undefined, 'api-17']) {
        const ctx = fixture('run', started)
        const body = { question: ctx.input }
        if (chatId) ctx.flags['chat-id'] = body.chatId = chatId
        assert.deepEqual(await harnessCommand(ctx), started)
        assert.deepEqual(ctx.calls, [{ url: base + '/async', body }])
    }
})

test('accepts only the configured origin and canonical path for absolute polling URLs', async () => {
    const data = {
        ...started,
        statusUrl: 'https://demo.invalid' + started.statusUrl,
        resultUrl: 'https://demo.invalid' + started.resultUrl
    }
    const ctx = fixture('run', data)
    assert.deepEqual(await harnessCommand(ctx), data)
    assert.equal(ctx.calls.length, 1)
    await assert.rejects(harnessCommand(fixture('run', { ...data, statusUrl: data.statusUrl.replace('https:', 'http:') })), CliError)
})

test('refuses invalid names and run IDs before making requests', async () => {
    for (const args of [['../team'], ['a'.repeat(65)], ['1team'], [name, '../run'], [name, 'run_short'], [name, runId + '?x']]) {
        const ctx = fixture(args.length === 1 ? 'run' : 'status')
        ctx.args = args
        await assert.rejects(harnessCommand(ctx), { exit: 2 })
        assert.equal(ctx.calls.length, 0)
    }
})

test('never replays an ambiguous start or follows returned URLs', async () => {
    for (const response of [
        new CliError('TRANSPORT', 'Connection lost'),
        Response.json(started, { status: 200 }),
        { ...started, statusUrl: 'https://other.invalid' + started.statusUrl },
        { ...started, resultUrl: started.resultUrl + '?next=anything' },
        { ...started, harness: 'other' },
        { ...started, runId: 'untrusted' },
        { ...started, status: 'succeeded' }
    ]) {
        const ctx = fixture('run', response)
        await assert.rejects(harnessCommand(ctx), { exit: 2 })
        assert.equal(ctx.calls.length, 1)
    }
})

test('status uses the history id, retains trace and agent mode, and never fabricates mode', async () => {
    for (const mode of [{}, { mode: 'agent' }]) {
        const row = { id: runId, harness: name, status: 'succeeded', ...mode, traceId: 'trace-17', trace: { specialists: [] } }
        const ctx = fixture('status', row)
        assert.deepEqual(await harnessCommand(ctx), { ...row, runId })
        assert.deepEqual(ctx.calls, [{ url: path, body: undefined }])
    }
})

test('result reads once by default, including while running', async () => {
    const ctx = fixture('result', pending)
    assert.deepEqual(await harnessCommand(ctx), pending)
    assert.equal(ctx.calls.length, 1)
    assert.deepEqual(ctx.delays, [])
})

test('wait polls only the requested result and tolerates a short delay saving the answer', async () => {
    const ctx = fixture('result', { ...pending, status: 'queued' }, pending, { ...done, result: null }, done)
    ctx.flags.wait = true
    assert.deepEqual(await harnessCommand(ctx), done)
    assert.deepEqual(ctx.calls, Array(4).fill({ url: path + '/result', body: undefined }))
    assert.equal(ctx.delays.length, 3)
    assert.ok(ctx.delays.every((ms) => ms >= 1000 && ms <= 10000))
})

test('returns artifact metadata without fetching URLs or passing file content or receipts through', async () => {
    const metadata = { name: 'a.csv', mime: 'text/csv', type: 'csv', bytes: 3, downloadUrl: started.statusUrl + '/artifacts/0' }
    const file = { ...metadata, base64: 'YSxi', runFileReceipt: 'private', data: 'raw' }
    const ctx = fixture('result', { ...done, result: { ...done.result, artifacts: [file] } })
    assert.deepEqual((await harnessCommand(ctx)).result.artifacts, [metadata])
    assert.equal(ctx.calls.length, 1)
})

test('terminal errors and partial answers exit 1 with the returned evidence', async () => {
    for (const status of ['failed', 'completed_with_errors', 'cancelled']) {
        const error = { code: 'busy', message: 'Already running' }
        const result = status === 'completed_with_errors' ? done.result : null
        const row = { id: runId, harness: name, status, error }
        const read = { ...done, status, error, result }
        await assert.rejects(harnessCommand(fixture('status', row)), { exit: 1, details: { data: { ...row, runId } } })
        await assert.rejects(harnessCommand(fixture('result', read)), { exit: 1, details: { data: read } })
    }
})

test('refuses a missing answer, wrong identity, unknown state and inconsistent completion', async () => {
    for (const data of [
        { ...done, result: null },
        { ...done, result: {} },
        { ...done, harness: 'Other' },
        { ...done, runId: 'run_12345678' },
        { ...done, status: 'other' },
        { ...done, finished: false },
        { ...pending, finished: true },
        { ...pending, result: done.result }
    ]) {
        await assert.rejects(harnessCommand(fixture('result', data)), CliError)
    }
    await assert.rejects(harnessCommand(fixture('status', { ...done, id: 'run_12345678' })), CliError)
})

test('revocation while waiting preserves the refusal and stops polling', async () => {
    const ctx = fixture('result', pending, new CliError('AUTH', 'Revoked', 3, { status: 401 }))
    ctx.flags.wait = true
    await assert.rejects(harnessCommand(ctx), { exit: 3, code: 'AUTH' })
    assert.equal(ctx.calls.length, 2)
})

test('local interruption preserves the run ID without issuing a cancellation', async () => {
    const ctx = fixture('result', pending)
    ctx.flags.wait = true
    ctx.sleep = async () => ctx.controller.abort(new CliError('INTERRUPTED', 'Stopped waiting', 130))
    await assert.rejects(harnessCommand(ctx), (error) => error.exit === 130 && error.details.data.runId === runId)
    assert.equal(ctx.calls.length, 1)
})

test('wait stops after bounded reads when history finished but no result was saved', async () => {
    const ctx = fixture('result', ...Array(3).fill({ ...done, result: null }))
    ctx.flags.wait = true
    await assert.rejects(harnessCommand(ctx), { exit: 1, code: 'RESULT_UNAVAILABLE' })
    assert.equal(ctx.calls.length, 3)
})

test('a deadline interrupting a poll delay retains recovery information', async () => {
    const ctx = fixture('result', pending)
    ctx.flags.wait = true
    ctx.sleep = async () => {
        ctx.controller.abort('timeout')
        ctx.signal.throwIfAborted()
    }
    await assert.rejects(harnessCommand(ctx), { exit: 2, code: 'TIMEOUT', details: { data: { harness: name, runId } } })
    assert.equal(ctx.calls.length, 1)
})

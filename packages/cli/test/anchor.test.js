import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorCommand } from '../lib/anchor.js'
import { POLL_MS } from '../lib/check.js'
import { createRemote } from '../lib/remote.js'

const server = 'https://example.invalid'
const flowId = '11111111-2222-4333-8444-555555555555'
const checkId = '22222222-3333-4444-8555-666666666666'
const draftHash = 'a'.repeat(64)
const liveRevision = 'b'.repeat(64)
const running = { flowId, checkId, draftHash, liveRevision, status: 'running', verdict: null, passed: 0, failed: 0, errored: 0, total: 2 }
const done = { ...running, status: 'done', verdict: 'passed', passed: 2 }
const flags = { flow: flowId, 'expect-draft': draftHash, 'expect-live': liveRevision, gate: true, server, output: 'json' }
const base = server + '/api/v1/flow-drafts/' + flowId + '/cli-checks'
const poll = base + '/' + checkId
const key = 'synthetic-anchor-key'

function fixture(responses, changes = {}, onSleep) {
    const controller = new AbortController()
    const calls = []
    const delays = []
    const sleep = async (ms) => {
        delays.push(ms)
        onSleep?.(controller)
        controller.signal.throwIfAborted()
    }
    const fetch = async (url, options) => {
        calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body), signal: options.signal })
        const next = responses.shift()
        if (next instanceof Error) throw next
        if (next instanceof Response) return next
        return Response.json(next ?? {})
    }
    const remote = (signal) => createRemote({ server, key, signal, fetch, sleep })
    const ctx = { ...remote(controller.signal), flags: { ...flags, ...changes }, signal: controller.signal, sleep, cleanupRemote: remote }
    return { calls, delays, ctx }
}

test('only the approved gate can run, on an explicit server and exact candidate', async () => {
    for (const change of [
        { gate: false },
        { flow: '' },
        { flow: '../flow' },
        { server: undefined },
        { server: 'https://wrong.invalid' },
        { output: 'ndjson' },
        { 'expect-draft': 'none' },
        { 'expect-live': undefined },
        { 'expect-live': '1'.repeat(63) },
        { dataset: 'other' },
        { threshold: '0' },
        { 'include-risky-steps': true }
    ]) {
        const { ctx, calls } = fixture([], change)
        await assert.rejects(anchorCommand(ctx), { exit: 2 })
        assert.equal(calls.length, 0)
    }
})

test('starts once, polls before sleeping and confirms success with the identical check ID and candidate', async () => {
    const { ctx, calls, delays } = fixture([
        Response.json(running, { status: 202 }),
        { ...running, passed: 1 },
        done,
        { ...done, secret: key, cases: ['DO_NOT_ECHO'] }
    ])
    assert.deepEqual(await anchorCommand(ctx), done)
    assert.deepEqual(delays, [POLL_MS])
    assert.deepEqual(
        calls.map((c) => [c.method, c.url]),
        [
            ['POST', base],
            ['GET', poll],
            ['GET', poll],
            ['GET', poll]
        ]
    )
    assert.deepEqual(calls[0].body, { expectedDraftHash: draftHash, expectedLiveRevision: liveRevision })
    assert.ok(calls.slice(1).every((c) => c.body === undefined))
})

test('an immediately completed check also requires a confirmation read, including default text output', async () => {
    for (const output of ['text', undefined]) {
        const { ctx, calls } = fixture([done, done], { output })
        assert.deepEqual(await anchorCommand(ctx), done)
        assert.deepEqual(
            calls.map((c) => c.method),
            ['POST', 'GET']
        )
    }
})

test('failed, stopped, missing, incomplete, errored and partial verdicts fail closed without server diagnostics', async () => {
    for (const change of [
        { status: 'failed', verdict: null },
        { status: 'stopped', verdict: null },
        { verdict: 'failed' },
        { verdict: null },
        { verdict: undefined },
        { passed: 1 },
        { passed: 1, errored: 1 },
        { passed: 1, failed: 1 },
        { total: 0, passed: 0 },
        { passed: -1 },
        { passed: '2' },
        { errored: 0.1 }
    ]) {
        const { ctx, calls } = fixture([{ ...done, ...change, error: 'DO_NOT_ECHO', stack: key }])
        await assert.rejects(anchorCommand(ctx), (error) => {
            assert.ok([1, 2].includes(error.exit))
            assert.doesNotMatch(JSON.stringify([error.message, error.details]), /DO_NOT_ECHO|synthetic-anchor-key/)
            return true
        })
        assert.equal(calls.length, 1)
    }
})

test('mismatched ownership, changed revisions and stale confirmation cannot pass or retarget an operation', async () => {
    for (const change of [
        { flowId: checkId },
        { checkId: flowId },
        { checkId: '../other' },
        { liveRevision: draftHash },
        { draftHash: liveRevision },
        { status: 'running', verdict: null },
        { verdict: 'failed' },
        { total: 1, passed: 1 }
    ]) {
        const { ctx, calls } = fixture([running, done, { ...done, ...change }])
        await assert.rejects(anchorCommand(ctx), (error) => {
            assert.notEqual(error.exit, 0)
            assert.equal(error.details.data.checkId, checkId)
            return true
        })
        assert.deepEqual(
            calls.map((c) => c.url),
            [base, poll, poll]
        )
    }
    const { ctx, calls } = fixture([{ ...running, checkId: '../stop' }])
    await assert.rejects(anchorCommand(ctx), { exit: 2 })
    assert.equal(calls.length, 1)
})

test('no lost start replay, no legacy route, no attempt to stop a foreign or stale check', async () => {
    for (const [response, exit] of [
        [new Error(key), 2],
        [new Response(key, { status: 403 }), 3],
        [new Response(key, { status: 409 }), 5],
        [new Response(key, { status: 429 }), 6]
    ]) {
        const { ctx, calls } = fixture([response])
        await assert.rejects(anchorCommand(ctx), { exit })
        assert.deepEqual(
            calls.map((c) => c.url),
            [base]
        )
    }
    for (const status of [403, 404, 409]) {
        const { ctx, calls } = fixture([running, new Response(key, { status })])
        await assert.rejects(anchorCommand(ctx), (error) => {
            assert.equal(error.details.status, status)
            assert.equal(error.details.data.checkId, checkId)
            return true
        })
        assert.deepEqual(
            calls.map((c) => c.url),
            [base, poll]
        )
    }
})

test('interrupt and timeout stop only an accepted running check, once, with a fresh bounded signal', async () => {
    for (const [reason, exit] of [
        ['timeout', 2],
        [undefined, 130]
    ]) {
        const { ctx, calls } = fixture([running, running, new Error(key)], {}, (controller) => controller.abort(reason))
        await assert.rejects(anchorCommand(ctx), (error) => {
            assert.equal(error.exit, exit)
            assert.equal(error.details.data.checkId, checkId)
            assert.doesNotMatch(JSON.stringify([error.message, error.details]), /synthetic-anchor-key/)
            return true
        })
        assert.deepEqual(
            calls.map((c) => [c.method, c.url]),
            [
                ['POST', base],
                ['GET', poll],
                ['POST', poll + '/stop']
            ]
        )
        assert.deepEqual(calls[2].body, {})
        assert.notEqual(calls[2].signal, ctx.signal)
        assert.equal(calls[2].signal.aborted, false)
    }
})

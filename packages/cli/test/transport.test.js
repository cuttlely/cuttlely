import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { CliError, createRemote } from '../lib/remote.js'

const server = 'https://example.test'
const key = 'synthetic-private-value'
const remote = (options = {}) => createRemote({ server, key, fetch: assert.fail, ...options })

test('only a bare HTTPS origin or HTTP loopback is accepted', () => {
    for (const target of ['https://EXAMPLE.test:443/', 'http://localhost:43117', 'http://127.0.0.1', 'http://[::1]:43117/'])
        assert.equal(remote({ server: target }).origin, new URL(target).origin)
    for (const target of [
        'not a url',
        'file:///tmp',
        'http://127.0.0.1.example.test',
        'http://localhost.example.test',
        'http://[::2]',
        'http://intranet',
        'http://0.0.0.0',
        'https://user:' + key + '@example.test',
        'https://@example.test',
        'https://example.test/api/v1',
        'https://example.test/../',
        'https://example.test/?',
        'https://example.test/#',
        'https://example.test\\other',
        'https://example.test\n'
    ]) {
        assert.throws(() => remote({ server: target }), { code: 'invalid_server', exit: 2 })
    }
})

test('no caller-supplied absolute URLs, traversal, queries or malformed keys reach the transport', async () => {
    let called = 0
    const client = remote({ fetch: () => called++ })
    for (const path of [
        'https://example.test/ping',
        '//example.test',
        '/../admin',
        '/%2e%2e/admin',
        '/foo%2fbar',
        '/a\\b',
        '/a?token=x',
        '/ping#x'
    ])
        await assert.rejects(client.request(path), { code: 'invalid_path' })
    for (const candidate of [undefined, '', ' a ', 'abc\r\nBad: header'])
        await assert.rejects(remote({ key: candidate, fetch: () => called++ }).request('/ping'), { exit: 2 })
    assert.equal(called, 0)
})

test('loopback fetch keeps private calls scoped, omits auth for health and never follows redirects', async (t) => {
    const calls = []
    const fixture = createServer(async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        calls.push([req.method, req.url, req.headers.authorization, body, req.headers.accept, req.headers['content-type']])
        if (req.url.endsWith('/redirect')) {
            res.writeHead(307, { location: '/elsewhere' })
            return res.end(key)
        }
        res.end('{"ok":true}')
    })
    await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve))
    t.after(() => fixture.close())
    const client = createRemote({ server: 'http://127.0.0.1:' + fixture.address().port, key })
    assert.deepEqual(await client.json(await client.request('/ping', { auth: false })), { ok: true })
    const body = { question: 'Synthetic example' }
    await client.json(await client.request('/prediction/example', { body, stream: true }))
    await assert.rejects(client.request('/redirect'), { code: 'redirect_refused', exit: 2 })
    assert.equal(calls.length, 3)
    assert.deepEqual(calls[0].slice(0, 3), ['GET', '/api/v1/ping', undefined])
    assert.deepEqual(calls[1], [
        'POST',
        '/api/v1/prediction/example',
        'Bearer ' + key,
        JSON.stringify(body),
        'text/event-stream',
        'application/json'
    ])
})

test('GET retries are bounded, respect Retry-After and release discarded bodies', async () => {
    const delays = []
    let count = 0
    let cancelled = false
    const client = remote({
        sleep: async (ms) => delays.push(ms),
        fetch: async () => {
            count++
            if (count === 1) throw new Error(key)
            if (count === 2)
                return new Response(new ReadableStream({ cancel: () => (cancelled = true) }), {
                    status: 429,
                    headers: { 'Retry-After': '2' }
                })
            return Response.json('OK')
        }
    })
    assert.equal(await client.json(await client.request('/verify/apikey')), 'OK')
    assert.deepEqual(delays, [250, 2000])
    assert.equal(cancelled, true)
})

test('HTTP-date Retry-After is respected and no request begins after the deadline', async () => {
    const waits = []
    let count = 0
    const until = new Date(Date.now() + 15000).toUTCString()
    const client = remote({
        sleep: async (ms) => waits.push(ms),
        fetch: async () => {
            count++
            if (count === 1) return new Response(null, { status: 503, headers: { 'Retry-After': until } })
            return new Response('pong')
        }
    })
    assert.equal(await client.text(await client.request('/ping', { auth: false })), 'pong')
    assert.equal(waits.length, 1)
    assert.ok(waits[0] > 1000 && waits[0] <= 15000)
    const expired = remote({ signal: AbortSignal.abort('timeout') })
    await assert.rejects(expired.request('/ping'), { code: 'timeout', exit: 2 })
})

test('refusals have stable sanitized details, with no retries on policy or long rate limits', async () => {
    for (const [status, exit] of [
        [400, 2],
        [401, 3],
        [403, 3],
        [404, 4],
        [409, 5],
        [412, 5],
        [429, 6],
        [503, 2]
    ]) {
        let calls = 0
        const client = remote({
            sleep: async () => {},
            fetch: async () => {
                calls++
                return new Response(key, { status, statusText: key, headers: status === 429 ? { 'Retry-After': '99999999' } : {} })
            }
        })
        await assert.rejects(client.request('/chatflows/one'), (error) => {
            assert.ok(error instanceof CliError)
            assert.equal(error.exit, exit)
            assert.equal(error.details.status, status)
            assert.equal(error.details.retryable, status === 429 || status === 503)
            assert.ok(!String(error).includes(key) && !JSON.stringify(error).includes(key))
            return true
        })
        assert.equal(calls, status === 503 ? 3 : 1)
    }
})

test('a POST is never replayed, even after rate limiting, network loss or a server error', async () => {
    for (const status of [0, 429, 503]) {
        let calls = 0
        const client = remote({
            sleep: assert.fail,
            fetch: async () => {
                calls++
                if (!status) throw new Error(key)
                return new Response(key, { status })
            }
        })
        await assert.rejects(client.request('/prediction/example', { body: { question: key } }), (error) => {
            assert.equal(error.details.retryable, false)
            assert.ok(!String(error).includes(key) && !JSON.stringify(error).includes(key))
            if (!status) assert.match(error.message, /before.*again|before.*retry/i)
            return true
        })
        assert.equal(calls, 1)
    }
})

test('the same abort signal stops backoff and a pending body read', async () => {
    for (const duringRead of [false, true]) {
        const controller = new AbortController()
        let calls = 0
        const client = remote({
            signal: controller.signal,
            fetch: async (url, options) => {
                assert.equal(options.signal, controller.signal)
                calls++
                return new Response(new ReadableStream(), { status: duringRead ? 200 : 429 })
            }
        })
        const pending = client.request('/flow-versions/example').then(client.json)
        setImmediate(() => controller.abort(new CliError('interrupted', 'Stopped.', 130)))
        await assert.rejects(pending, { code: 'interrupted', exit: 130 })
        assert.equal(calls, 1)
    }
})

test('JSON parsing checks advertised and actual bytes, fragmented UTF-8 and invalid content', async () => {
    const { json } = remote()
    const limit = 8 * 1024 * 1024
    await assert.rejects(json(new Response('{}', { headers: { 'Content-Length': String(limit + 1) } })), { code: 'response_too_large' })
    const data = new TextEncoder().encode('"☀"')
    const chunks = (parts) =>
        new Response(
            new ReadableStream({
                start(controller) {
                    for (const part of parts) controller.enqueue(part)
                    controller.close()
                }
            })
        )
    assert.equal(await json(chunks([data.slice(0, 2), data.slice(2)])), '☀')
    await assert.rejects(json(chunks([new Uint8Array(limit), data])), { code: 'response_too_large' })
    await assert.rejects(json(chunks([new Uint8Array([34, 0xff, 34])])), { code: 'invalid_response' })
    await assert.rejects(json(new Response(key)), (error) => error.code === 'invalid_response' && !String(error).includes(key))
})

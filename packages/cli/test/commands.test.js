import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { main, helpText } from '../lib/cli.js'
const id = '11111111-2222-3333-4444-555555555555'
const key = 'fictional-test-key'
async function call(argv, fetch, extras = {}) {
    const out = [],
        err = []
    const code = await main(argv, {
        out: (s) => out.push(s),
        err: (s) => err.push(s),
        env: { CUTTLELY_API_KEY: key },
        fetch:
            fetch ||
            (() => {
                throw Error('network unexpected')
            }),
        ...extras
    })
    const raw = out.join('\n')
    assert.ok(!raw.includes(key) && !err.join('').includes(key))
    return { out, err, raw, code }
}

test('packaged instructions match supported commands and cannot replace local instructions', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'cuttlely guide '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const file = join(dir, 'AGENTS.md')
    const { data } = JSON.parse((await call(['capabilities', '--output=json'])).raw)
    const guide = (await call(['agent-guide'])).raw
    for (const { name, flags } of data.commands) {
        assert.ok(helpText().includes('cuttlely ' + name), name)
        assert.ok(guide.includes(name), name)
        for (const flag of flags) assert.ok(helpText().includes('--' + flag) && guide.includes('--' + flag), flag)
    }
    const write = (p) => call(['agent-guide', '--out', p, '--output', 'json'])
    assert.equal((await write(file)).code, 0)
    assert.equal((await write(file)).code, 5)
    if (process.platform !== 'win32') {
        await symlink(file, file + '.link')
        assert.equal((await write(file + '.link')).code, 5)
    }
    assert.equal((await readFile(file, 'utf8')).trim(), guide)
    assert.equal((await call(['flow', 'publish', id, '--output', 'json'])).code, 2)
})
test('doctor sends bearer only for key verification, checks all three results and honors explicit origin', async () => {
    const paths = []
    const response = await call(
        ['doctor', '--output', 'json', '--server', 'https://demo.invalid/'],
        async (url, { headers }) => {
            paths.push([url, headers.Authorization])
            return url.endsWith('/ping') ? new Response('pong') : Response.json(url.endsWith('/version') ? { version: '2.3.1' } : 'OK')
        },
        { env: { CUTTLELY_URL: 'https://wrong.invalid', CUTTLELY_API_KEY: key } }
    )
    assert.equal(response.code, 0)
    assert.equal(JSON.parse(response.raw).data.resourceAccess, 'unknown')
    assert.deepEqual(
        paths,
        ['ping', 'version', 'verify/apikey'].map((p, i) => ['https://demo.invalid/api/v1/' + p, i === 2 ? 'Bearer ' + key : undefined])
    )
    assert.equal((await call(['doctor'], () => new Response('ok'))).code, 2)
})
test('inspection projects safe fields and ordinary output strips control sequences', async () => {
    const fetch = () => Response.json({ id, name: '\x1b[35mTitle\x1b[0m', flowData: key, apiConfig: 'sensitive', type: 'CHATFLOW' })
    const args = ['flow', 'inspect', id]
    const a = await call([...args, '--output', 'json'], fetch)
    assert.equal(a.code, 0)
    assert.deepEqual(Object.keys(JSON.parse(a.raw).data), ['id', 'name', 'type'])
    assert.equal((await call(args, fetch)).raw.includes('\x1b'), false)
    const result = await call(['run', id, '--input', 'q'], () => Response.json({ text: '\x1b[2JDone\x1b[0m\r' }))
    assert.equal(result.raw, 'Done')
})
test('input from stdin is explicit and literal. Redact nested secrets and fail malformed invocations', async () => {
    const result = await call(
        ['run', id, '--input-file', '-', '--output=json'],
        async (url, opts) => {
            assert.equal(JSON.parse(opts.body).question, 'hi\n')
            return Response.json({
                text: 'answer ' + key,
                sources: [{ secret: 'sensitive', link: '?access_token=sensitive', metadata: { sessionToken: 'sensitive' } }]
            })
        },
        { stdin: Readable.from(['hi\n']) }
    )
    assert.equal(result.code, 0)
    assert.equal(result.raw.includes('sensitive'), false)
    assert.equal(result.out.length, 1)
    for (const args of [
        [],
        ['--input', 'a', '--input-file', '-'],
        ['--input', 'a', '--input', 'b'],
        ['--token', key],
        ['--stream=yes'],
        ['--input-file', '-', '--timeout', '0']
    ]) {
        const failure = await call(['run', id, ...args, '--output', 'json'])
        assert.deepEqual([failure.code, JSON.parse(failure.raw).ok, failure.err.length], [2, false, 0])
    }
})
test('interrupt exits 130 with no replay or residual handler', async () => {
    const count = process.listenerCount('SIGINT')
    const result = await call(['run', id, '--input', 'question', '--output', 'json'], async () => {
        process.emit('SIGINT')
        throw Error('sensitive')
    })
    assert.equal(result.code, 130)
    assert.equal(JSON.parse(result.raw).error.code, 'interrupted')
    assert.equal(process.listenerCount('SIGINT'), count)
})

test('access keys in metadata names and fragmented token frames stay private', async () => {
    const other = 'ctu_test_' + 'a'.repeat(16) + '_' + 'b'.repeat(43)
    const frame = (event, data) => 'data: ' + JSON.stringify({ event, data }) + '\n\n'
    const body =
        frame('token', 'prefix ' + key.slice(0, 5)) +
        frame('metadata', { ['trace-' + key]: 'safe' }) +
        frame('token', key.slice(5) + ' ') +
        Array.from(other, (c) => frame('token', c)).join('') +
        frame('token', ' music') +
        frame('end', {})
    const response = () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
    const { code, out, raw } = await call(['run', id, '--input', 'hi', '--stream', '--output', 'ndjson'], response)
    assert.equal(code, 0)
    assert.equal(raw.includes(other), false)
    const lines = out.map((line) => JSON.parse(line))
    const tokens = lines.filter((x) => x.event?.event === 'token').map((x) => x.event.data)
    assert.equal(tokens.join(''), 'prefix [redacted] [redacted] music')
    assert.equal(lines.at(-1).data.text, tokens.join(''))
})

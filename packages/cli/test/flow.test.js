import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../lib/cli.js'

const id = '11111111-2222-3333-4444-555555555555'
const server = 'https://example.invalid'
const key = 'synthetic-flow-auth'
const base = '/api/v1/flow-drafts/' + id
const liveRevision = 'a'.repeat(64)
const draftHash = 'b'.repeat(64)
const target = { flowId: id, kind: 'AGENTFLOW', source: 'draft', liveRevision, draftHash }
const delta = { added: [], removed: [], modified: [], reordered: false }
const preview = {
    ...target,
    readOnly: true,
    changed: true,
    unresolvedReferences: [],
    changes: { nodes: { ...delta, modified: ['directReplyAgentflow_0'] }, edges: delta, settings: [] }
}
const receipt = { ...target, liveRevision: 'd'.repeat(64), liveChanged: false }
const template = JSON.parse(await readFile(new URL('../lib/templates/agentflow.json', import.meta.url), 'utf8'))
async function directory(t) {
    const dir = await mkdtemp(join(tmpdir(), 'cli drafts '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    return dir
}
async function localFile(t) {
    const path = join(await directory(t), 'flow.json')
    await writeFile(path, JSON.stringify(template))
    return path
}

async function call(args, responder, env = { CUTTLELY_URL: server, CUTTLELY_API_KEY: key }) {
    const out = [],
        err = [],
        calls = []
    const exit = await main(['flow', ...args, '--output=json'], {
        env,
        out: (s) => out.push(s),
        err: (s) => err.push(s),
        fetch: async (url, options) => {
            calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body) })
            return responder(calls.length)
        }
    })
    assert.deepEqual(err, [])
    assert.equal(out.length, 1)
    assert.doesNotMatch(out[0], /synthetic-flow-auth|DO_NOT_ECHO/)
    const parsed = JSON.parse(out[0])
    assert.equal(parsed.ok, exit === 0)
    return { ...parsed, exit, calls }
}

test('offline init and validation never contact a server or overwrite the local canvas', async (t) => {
    const file = join(await directory(t), 'flow.json')
    const init = ['init', '--kind', 'AGENTFLOW', '--out', file]
    const created = await call(init, null, {})
    assert.equal(created.exit, 0)
    assert.equal(created.calls.length, 0)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), template)
    const checked = await call(['validate', file], null, {})
    assert.equal(checked.data.validation, 'local structure only')
    assert.equal(checked.calls.length, 0)
    assert.equal((await call(init, null, {})).exit, 5)
})

test('pull selects Live or the requested draft, writes only raw validated JSON, and never falls back', async (t) => {
    const dir = await directory(t)
    const live = { id, type: 'AGENTFLOW', flowData: JSON.stringify(template), transport: 'DO_NOT_ECHO' }
    const draft = structuredClone(template)
    draft.nodes.reverse()
    const fetch = (i) => Response.json(i === 1 ? live : { draft: { flowData: JSON.stringify(draft) } })
    for (const source of ['live', 'draft']) {
        const path = join(dir, source + '.json')
        const got = await call(['pull', id, '--out', path, ...(source === 'draft' ? ['--draft'] : [])], fetch)
        assert.equal(got.data.source, source)
        assert.deepEqual(
            got.calls.map((r) => r.url),
            [server + '/api/v1/chatflows/' + id, ...(source === 'draft' ? [server + base] : [])]
        )
        assert.ok(got.calls.every((r) => r.method === 'GET'))
        assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), source === 'draft' ? draft : template)
    }
    const path = join(dir, 'refused.json')
    const absent = await call(['pull', id, '--draft', '--out', path], (i) => Response.json(i === 1 ? live : { draft: null }))
    assert.equal(absent.exit, 4)
    const bad = await call(['pull', id, '--out', path], () => Response.json({ ...live, flowData: '{"DO_NOT_ECHO":true}' }))
    assert.equal(bad.exit, 2)
    assert.deepEqual((await readdir(dir)).sort(), ['draft.json', 'live.json'])
})

test('remote validation and plan only use the read-only plan route and reject incomplete receipts', async (t) => {
    const file = await localFile(t)
    for (const args of [
        ['validate', file, '--remote', '--flow', id],
        ['plan', id, '--file', file]
    ]) {
        const got = await call(args, () => Response.json(preview))
        assert.equal(got.exit, 0)
        assert.equal(got.data.readOnly, true)
        if (args[0] === 'plan') assert.deepEqual(got.data, preview)
        else assert.equal(got.data.valid, true)
        assert.deepEqual(got.calls, [{ url: server + base + '/plan', method: 'POST', body: { flowData: JSON.stringify(template) } }])
        for (const change of [
            { readOnly: false },
            { flowId: 'wrong' },
            { draftHash: null },
            { liveRevision: [liveRevision] },
            { unresolvedReferences: ['DO_NOT_ECHO'] }
        ]) {
            assert.equal((await call(args, () => Response.json({ ...preview, ...change }))).exit, 2)
        }
    }
})

function apply(file, draft = 'none') {
    return ['apply', id, '--file', file, '--expect-live', liveRevision, '--expect-draft', draft]
}

test('apply sends the validated canvas and exact server revisions once to the restricted draft route', async (t) => {
    const file = await localFile(t)
    for (const draft of ['none', 'c'.repeat(64)]) {
        const args = apply(file, draft)
        if (draft === 'none') args.push('--server', server)
        const got = await call(args, () => Response.json({ ...receipt, extra: 'DO_NOT_ECHO' }), {
            CUTTLELY_API_KEY: key,
            CUTTLELY_URL: draft === 'none' ? undefined : server
        })
        assert.equal(got.exit, 0)
        assert.deepEqual(got.data, receipt)
        assert.deepEqual(got.calls, [
            {
                url: server + base + '/cli-draft',
                method: 'PUT',
                body: {
                    flowData: JSON.stringify(template),
                    expectedLiveRevision: liveRevision,
                    expectedDraftHash: draft === 'none' ? null : draft
                }
            }
        ])
    }
})

test('apply requires explicit server, target, both preconditions and a safe file before network access', async (t) => {
    const file = await localFile(t)
    const unconfigured = await call(apply(file), null, { CUTTLELY_API_KEY: key })
    assert.equal(unconfigured.exit, 2)
    assert.deepEqual(unconfigured.calls, [])
    for (const args of [
        apply(file, 'null'),
        apply(file, 'a'.repeat(63)),
        apply(file).slice(0, -2),
        apply(file).map((s) => (s === liveRevision ? 'none' : s)),
        [...apply(file), '--force'],
        apply(file).map((s) => (s === id ? '' : s))
    ]) {
        const got = await call(args, () => Response.json(receipt))
        assert.equal(got.exit, 2)
        assert.deepEqual(got.calls, [])
    }
    await writeFile(file, '{"DO_NOT_ECHO":true}')
    const bad = await call(apply(file), () => Response.json(receipt))
    assert.equal(bad.exit, 2)
    assert.deepEqual(bad.calls, [])
})

test('a conflict calls for a fresh plan, and no refusal is retried or routed through an alternative API', async (t) => {
    const file = await localFile(t)
    for (const [status, exit] of [
        [401, 3],
        [403, 3],
        [404, 4],
        [409, 5],
        [429, 6],
        [307, 2]
    ]) {
        const got = await call(apply(file), () => new Response('DO_NOT_ECHO', { status }))
        assert.equal(got.exit, exit)
        assert.equal(got.error.status, status)
        assert.equal(got.error.retryable, false)
        if (status === 409) assert.match(got.error.message, /flow plan/)
        assert.deepEqual(
            got.calls.map((c) => c.method),
            ['PUT']
        )
    }
})

test('a lost or inconsistent receipt never counts as a successful write, even if a fresh plan matches', async (t) => {
    const file = await localFile(t)
    const observations = { ...preview, liveRevision: receipt.liveRevision, changed: false, changes: { ...preview.changes, nodes: delta } }
    for (const response of [
        () => {
            throw Error('DO_NOT_ECHO')
        },
        () => new Response('DO_NOT_ECHO', { status: 503 }),
        () => new Response('DO_NOT_ECHO', { status: 408 }),
        () => new Response('DO_NOT_ECHO'),
        () => Response.json({ ...receipt, liveChanged: true }),
        () => Response.json({ ...receipt, source: 'live' }),
        () => Response.json({ ...receipt, liveRevision }),
        () => Response.json({ ...receipt, liveRevision: ['d'.repeat(64)] }),
        () => Response.json({ ...receipt, liveRevision: '' }),
        () => Response.json({ ...receipt, draftHash: [draftHash] }),
        () => Response.json({ ...receipt, flowId: 'wrong' }),
        () => Response.json(receipt, { status: 202 })
    ]) {
        const got = await call(apply(file), (i) => (i === 1 ? response() : Response.json(observations)))
        assert.equal(got.exit, 2)
        assert.equal(got.error.code, 'apply_unconfirmed')
        assert.equal(got.error.retryable, false)
        assert.equal(got.data.draftMatches, true)
        assert.equal(got.data.draftHash, draftHash)
        assert.deepEqual(
            got.calls.map((c) => [c.method, c.url]),
            [
                ['PUT', server + base + '/cli-draft'],
                ['POST', server + base + '/plan']
            ]
        )
        assert.deepEqual(got.calls[1].body, { flowData: JSON.stringify(template) })
    }
})

test('recovery reports changed or unreadable state without retrying a write', async (t) => {
    const file = await localFile(t)
    for (const snapshot of [preview, { ...preview, source: 'live', draftHash: null, changed: false }, null]) {
        const got = await call(apply(file), (i) =>
            i === 1 ? new Response(null, { status: 500 }) : snapshot ? Response.json(snapshot) : new Response(null, { status: 403 })
        )
        assert.equal(got.exit, 2)
        assert.equal(got.error.status, 500)
        assert.equal(got.data.flowId, id)
        assert.equal(got.data.draftMatches, snapshot ? false : undefined)
        assert.match(got.error.message, /flow plan/)
        assert.deepEqual(
            got.calls.map((c) => c.method),
            ['PUT', 'POST']
        )
    }
})

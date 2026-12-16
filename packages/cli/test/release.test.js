import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { main } from '../lib/cli.js'

const file = fileURLToPath(new URL('../lib/templates/agentflow.json', import.meta.url))
const flowData = JSON.stringify(JSON.parse(await readFile(file, 'utf8')))
const expectedDraftHash = createHash('sha256').update(flowData).digest('hex')
const expectedLiveRevision = 'a'.repeat(64)
const liveRevision = 'b'.repeat(64)
const flowId = 'ffff1111-2222-3333-4444-555555555555'
const checkId = 'abcd2222-3333-4444-5555-666666666666'
const requestId = 'abcd3333-4444-5555-6666-777777777777'
const name = 'Synthetic flow'
const kind = 'AGENTFLOW'
const version = 'c'.repeat(40)
const server = 'https://example.invalid'
const create = ['flow', 'create', '--kind', kind, '--name', name, '--request-id', requestId, '--server', server]
const importing = ['flow', 'import', file, ...create.slice(2)]
const publish = [
    'flow',
    'publish',
    flowId,
    '--check-id',
    checkId,
    '--expect-live',
    expectedLiveRevision,
    '--expect-draft',
    expectedDraftHash,
    '--server',
    server
]
const deploy = ['deploy', '--flow', ...publish.slice(2)]
const created = { flowId, kind, name, requestId, liveRevision, liveChanged: false, draftHash: null, operation: 'create' }
const imported = { ...created, operation: 'import', draftHash: expectedDraftHash }
const published = { flowId, kind, checkId, version, liveRevision, liveChanged: true, publishedHash: expectedDraftHash }
const route = '/flow-drafts/' + flowId
async function call(args, responder) {
    const out = [],
        calls = []
    const exit = await main([...args, '--output=json'], {
        env: { CUTTLELY_URL: 'https://other.invalid', CUTTLELY_API_KEY: 'synthetic-cli-auth' },
        out: (s) => out.push(s),
        err: assert.fail,
        fetch: async (url, { method, body }) => {
            assert.ok(url.startsWith(server + '/api/v1/'))
            calls.push({ method, path: url.slice((server + '/api/v1').length), ...(body ? { body: JSON.parse(body) } : {}) })
            return responder(calls.length)
        }
    })
    assert.equal(out.length, 1)
    assert.doesNotMatch(out[0], /synthetic-cli-auth|DO_NOT_ECHO|directReplyMessage/)
    const result = JSON.parse(out[0])
    assert.equal(result.ok, exit === 0)
    return { ...result, exit, calls }
}

test('private creation and import each use one scoped request and return only the bound receipt', async () => {
    for (const [args, receipt] of [
        [create, created],
        [importing, imported]
    ]) {
        const got = await call(args, () => Response.json({ ...receipt, extra: 'DO_NOT_ECHO' }))
        assert.equal(got.exit, 0)
        assert.deepEqual(got.data, receipt)
        assert.deepEqual(got.calls, [
            {
                method: 'POST',
                path: '/flow-drafts/cli-create',
                body: { kind, name, operation: receipt.operation, requestId, ...(args === importing ? { flowData } : {}) }
            }
        ])
    }
})

test('flow publish and deploy use the same exact checked release request', async () => {
    for (const args of [publish, deploy]) {
        const got = await call(args, () => Response.json({ ...published, extra: 'DO_NOT_ECHO' }))
        assert.equal(got.exit, 0)
        assert.deepEqual(got.data, published)
        assert.deepEqual(got.calls, [
            { method: 'POST', path: route + '/cli-publish', body: { checkId, expectedLiveRevision, expectedDraftHash } }
        ])
    }
})

test('creation and publication require explicit server, exact flags and supported identifiers before contact', async () => {
    for (const args of [
        ...[create, importing, publish, deploy].map((cmd) => cmd.slice(0, -2)),
        create.map((v) => (v === kind ? 'CHATFLOW' : v)),
        create.map((v) => (v === requestId ? 'new' : v)),
        create.map((v) => (v === name ? '  private' : v)),
        importing.map((v) => (v === file ? file + '.missing' : v)),
        publish.map((v) => (v === expectedDraftHash ? 'none' : v)),
        deploy.map((v) => (v === expectedLiveRevision ? 'a'.repeat(63) : v)),
        publish.map((v) => (v === checkId ? 'passed' : v)),
        [...deploy, '--skip-test'],
        [...publish, '--force'],
        [...create, '--workspace', 'other'],
        [...importing, '--public'],
        [...publish, '--check-id', checkId]
    ]) {
        const got = await call(args, () => Response.json(published))
        assert.equal(got.exit, 2)
        assert.deepEqual(got.calls, [])
    }
})

test('an empty shell is a valid initial plan only with a null draft hash', async () => {
    const args = ['flow', 'plan', flowId, '--file', file, '--server', server]
    const plan = {
        flowId,
        kind,
        source: 'empty',
        draftHash: null,
        liveRevision,
        readOnly: true,
        changed: true,
        changes: { nodes: {}, edges: {} },
        unresolvedReferences: []
    }
    assert.deepEqual((await call(args, () => Response.json(plan))).data, plan)
    assert.equal((await call(args, () => Response.json({ ...plan, draftHash: expectedDraftHash }))).exit, 2)
})

test('definitive refusals never fall back to generic API routes or reissue writes', async () => {
    for (const [status, exit] of [
        [401, 3],
        [403, 3],
        [404, 4],
        [409, 5],
        [412, 5],
        [429, 6],
        [307, 2]
    ]) {
        for (const args of [create, importing, publish, deploy]) {
            const got = await call(args, () => new Response('DO_NOT_ECHO', { status }))
            assert.equal(got.exit, exit)
            assert.equal(got.calls.length, 1)
            assert.equal(got.error.retryable, false)
        }
    }
})

test('creation loss or inconsistent identity keeps the original request ID without automatic retries', async () => {
    for (const responder of [
        () => {
            throw new Error('DO_NOT_ECHO')
        },
        () => new Response('DO_NOT_ECHO', { status: 503 }),
        () => new Response('DO_NOT_ECHO'),
        ...[
            { operation: 'create' },
            { requestId: checkId },
            { draftHash: 'a'.repeat(64) },
            { liveChanged: true },
            { flowId: 'invalid' },
            { name: 'DO_NOT_ECHO' },
            { liveRevision: null }
        ].map((delta) => () => Response.json({ ...imported, ...delta }))
    ]) {
        const got = await call(importing, responder)
        assert.equal(got.exit, 2)
        assert.equal(got.calls.length, 1)
        assert.equal(got.error.code, 'creation_unconfirmed')
        assert.equal(got.error.retryable, false)
        assert.deepEqual(got.data, { requestId, operation: 'import' })
    }
    const got = await call(create, () => Response.json({ ...created, draftHash: expectedDraftHash }))
    assert.equal(got.error.code, 'creation_unconfirmed')
})

const live = { id: flowId, type: kind, flowData }
const history = {
    enabled: true,
    liveSha: version,
    lastPublished: { sha: version },
    versions: [{ sha: version, kind: 'publish', published: true }]
}
const stored = { sha: version, type: kind, flowData: JSON.stringify(JSON.parse(flowData), null, 2) }

test('lost publication confirms only observed Live bytes and matching read-only version evidence', async () => {
    for (const first of [
        () => {
            throw new Error('DO_NOT_ECHO')
        },
        () => new Response('DO_NOT_ECHO', { status: 503 }),
        () => new Response('DO_NOT_ECHO'),
        ...[
            { checkId: requestId },
            { flowId: requestId },
            { liveChanged: false },
            { version: version.slice(0, 7) },
            { liveRevision: expectedLiveRevision },
            { publishedHash: liveRevision },
            { kind: 'HARNESS' }
        ].map((delta) => () => Response.json({ ...published, ...delta }))
    ]) {
        const got = await call(deploy, (i) => (i === 1 ? first() : Response.json([live, history, stored][i - 2])))
        assert.equal(got.exit, 2)
        assert.equal(got.error.code, 'publication_unconfirmed')
        assert.equal(got.error.retryable, false)
        assert.deepEqual(got.data, { flowId, checkId, liveMatches: true, observedVersion: version })
        assert.deepEqual(
            got.calls.map(({ method, path }) => [method, path]),
            [
                ['POST', route + '/cli-publish'],
                ['GET', '/chatflows/' + flowId],
                ['GET', '/flow-versions/' + flowId],
                ['GET', '/flow-versions/' + flowId + '/' + version]
            ]
        )
    }
})

test('a refusal to read or mismatched Live bytes, history identity or restored graph cannot confirm a release', async () => {
    const changed = JSON.parse(flowData)
    changed.nodes[1].data.inputs.directReplyMessage = 'Changed'
    for (const responses of [
        [],
        [{ ...live, id: requestId }],
        [{ ...live, flowData: flowData + ' ' }, history, stored],
        [live, { ...history, lastPublished: null }, stored],
        [live, { ...history, lastError: 'DO_NOT_ECHO' }, stored],
        [live, { ...history, versions: [] }, stored],
        [live, history, { ...stored, sha: 'd'.repeat(40) }],
        [live, history, { ...stored, flowData: JSON.stringify(changed) }]
    ]) {
        const got = await call(publish, (i) =>
            i === 1
                ? new Response('', { status: 408 })
                : responses[i - 2]
                ? Response.json(responses[i - 2])
                : new Response('', { status: 403 })
        )
        assert.equal(got.exit, 2)
        assert.equal(got.data.observedVersion, undefined)
        assert.ok(got.calls.length >= 2 && got.calls.length <= 4)
        assert.ok(got.calls.slice(1).every((c) => c.method === 'GET'))
    }
})

test('a committed publication preserves the pending local refresh signal without replay', async () => {
    for (const historyRefreshPending of [true, false, 'DO_NOT_ECHO']) {
        const got = await call(publish, () => Response.json({ ...published, historyRefreshPending }))
        assert.equal(got.exit, 0)
        assert.equal(got.calls.length, 1)
        assert.deepEqual(got.data, historyRefreshPending === true ? { ...published, historyRefreshPending } : published)
    }
})

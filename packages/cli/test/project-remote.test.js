import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../lib/cli.js'
import { baseDigest } from '../lib/project/diagnose.js'
import { template as team } from '../lib/project/harness.js'
import { template as chat } from '../lib/project/chatflow.js'
import { template as dashboard } from '../lib/project/dashflow.js'

const server = 'https://studio.example.invalid'
const id = '10101010-2222-4333-8444-555555555555'
const checkId = '20202020-2222-4333-8444-555555555555'
const runId = 'run_01010101-abcd-1234'
const liveRevision = '1'.repeat(64)
const draftHash = '2'.repeat(64)
const before = '3'.repeat(64)
const version = '4'.repeat(40)
const key = 'synthetic-cli-test-key'
const hidden = 'never-return-this'
const running = { checkId, status: 'running', total: 2, completed: 0, passed: 0, failed: 0, errored: 0, failures: [] }
const passed = { ...running, status: 'passed', completed: 2, passed: 2 }

async function fixture(t, kind = 'HARNESS') {
    const dir = await mkdtemp(join(tmpdir(), 'cuttlely scoped project '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const path = (name) => join(dir, name + '.json')
    const write = (name, value) => writeFile(path(name), JSON.stringify(value))
    const document = { HARNESS: team, CHATFLOW: chat, DASHFLOW: dashboard }[kind]
    const digest = baseDigest(document)
    await write('design', document)
    const target = { kind, id, liveRevision, draftHash }
    const saved = { ...target, server, baseDigest: digest, changed: true, liveChanged: false }
    const receipt = (action, data) => ({ command: 'project ' + action, ok: true, data })
    await write('saved', receipt('apply', saved))
    const calls = []
    const responses = []
    async function invoke(args) {
        const lines = []
        const exit = await main(['project', ...args, '--output', 'json'], {
            env: { CUTTLELY_API_KEY: key },
            out: (s) => lines.push(s),
            err: (s) => lines.push(s),
            fetch: async (url, opts) => {
                const { method, body } = opts
                calls.push({ url, method, body: body && JSON.parse(body), auth: opts.headers.Authorization === 'Bearer ' + key })
                const next = responses.shift()
                if (next instanceof Error) throw next
                if (next instanceof Response) return next
                return Response.json({ ...target, ...next })
            }
        })
        assert.equal(lines.length, 1)
        assert.doesNotMatch(lines[0], /synthetic-cli-test-key|never-return-this/)
        const result = JSON.parse(lines[0])
        assert.equal(result.ok, exit === 0)
        return result
    }
    const run = (action, ...args) => invoke([action, id, '--kind', kind, '--server', server, ...args])
    const consume = (action, file, ...args) => run(action, '--receipt', path(file), ...args)
    return { path, write, document, digest, target, saved, receipt, calls, responses, invoke, run, consume }
}

for (const kind of ['HARNESS', 'CHATFLOW', 'DASHFLOW']) {
    test(kind + ' follows the exact target from state to plan, protected save, check and release', async (t) => {
        const { path, write, document, digest, calls, responses, run, consume } = await fixture(t, kind)
        const dash = kind === 'DASHFLOW'
        const prior = { liveRevision: before, draftHash: dash ? before : null }
        const proposal = { baseDigest: digest, changed: true }
        responses.push(
            prior,
            { ...prior, ...proposal, readOnly: true },
            { ...proposal, liveChanged: false },
            dash ? { checkId, status: 'running' } : running,
            dash ? { checkId, status: 'passed' } : passed,
            {
                liveChanged: true,
                liveRevision: '5'.repeat(64),
                checkId,
                ...(dash ? {} : { publishedHash: draftHash, version, draftHash: null })
            }
        )
        assert.deepEqual((await run('state')).data, { id, kind, server, ...prior })
        const plan = await run('plan', '--file', path('design'))
        assert.equal(plan.data.readOnly, true)
        assert.equal(plan.data.baseDigest, digest)
        const save = await run(
            'apply',
            '--file',
            path('design'),
            '--expect-live',
            plan.data.liveRevision,
            '--expect-draft',
            plan.data.draftHash ?? 'none'
        )
        assert.equal(save.data.liveChanged, false)
        await write('applied', save)
        const start = await consume('test', 'applied')
        assert.equal(start.data.status, 'running')
        await write('started', start)
        const check = await consume('check', 'started', '--wait')
        assert.equal(check.data.status, 'passed')
        await write('checked', check)
        const release = await consume('deploy', 'checked')
        assert.equal(release.data.liveChanged, true)
        assert.equal(release.data.draftHash, dash ? draftHash : null)
        if (!dash) assert.equal(release.data.version, version)
        const root = server + '/api/v1/projects/' + kind.toLowerCase() + '/' + id + '/'
        const expect = { expectLive: liveRevision, expectDraft: draftHash }
        const routes = [
            ['GET', 'state'],
            ['POST', 'plan', { definition: document }],
            ['PUT', 'draft', { definition: document, expectLive: before, expectDraft: prior.draftHash }],
            ['POST', 'checks', expect],
            ['GET', 'checks/' + checkId],
            ['POST', 'publish', { ...expect, checkId }]
        ]
        assert.deepEqual(
            calls,
            routes.map(([method, route, body]) => ({ method, url: root + route, body, auth: true }))
        )
    })
}

test('discover projects only named choices and tested source metadata', async (t) => {
    const { run, responses, calls } = await fixture(t)
    responses.push({
        credentials: [{ name: 'Approved model', credentialName: 'openAIApi', id: hidden }],
        models: [{ name: 'chatOpenAI', label: 'OpenAI', modelNames: ['sample'], credentialNames: ['openAIApi'], config: hidden }],
        sources: [
            {
                key: 'demo:0:sales',
                name: 'sales',
                hash: draftHash,
                sql: hidden,
                columns: [{ name: 'month', type: 'date', sample: hidden }],
                params: [{ name: 'day', type: 'date', required: true, default: hidden }]
            }
        ]
    })
    const result = await run('discover')
    assert.deepEqual(result.data.credentialChoices, [{ name: 'Approved model', credentialName: 'openAIApi' }])
    assert.deepEqual(result.data.models[0].modelNames, ['sample'])
    assert.deepEqual(result.data.sources[0].columns, [{ name: 'month', type: 'date' }])
    assert.equal(calls[0].method, 'GET')
    assert.ok(calls[0].url.endsWith('/discovery'))
})

test('trace is scoped to the same Harness and run and returns fixed failure guidance', async (t) => {
    const { run, responses, calls } = await fixture(t)
    const trace = {
        runId,
        status: 'failed',
        durationMs: 5,
        route: { status: 'succeeded', ms: 1, steps: 1, question: hidden },
        specialists: [
            { name: 'brief', status: 'failed', ms: 3, answer: hidden, tools: [{ name: 'clock', status: 'failed', ms: 2, args: hidden }] }
        ],
        failures: [{ code: 'tool_failed', step: 0, detail: hidden }],
        tokens: { prompt: 2, completion: 1 },
        prompt: hidden
    }
    responses.push(trace, { ...trace, runId: 'run_other1234' })
    const result = await run('trace', '--run-id', runId)
    assert.equal(result.data.diagnosis.suggestions[0].code, 'tool_failed')
    assert.ok(calls[0].url.endsWith('/trace/' + runId))
    assert.equal((await run('trace', '--run-id', runId)).error.code, 'invalid_response')
    assert.equal((await run('trace', '--run-id', 'wrong')).ok, false)
    assert.equal(calls.length, 2)
    const other = await fixture(t, 'CHATFLOW')
    assert.equal((await other.run('trace', '--run-id', runId)).ok, false)
    assert.equal(other.calls.length, 0)
})

test('a failed evaluation receipt can guide a separate local repair without leaking any case content', async (t) => {
    const { path, write, consume, calls, responses, invoke } = await fixture(t)
    responses.push({
        ...passed,
        status: 'failed',
        passed: 3,
        failed: 1,
        answer: hidden,
        failures: [{ caseIndex: 0, code: 'evaluation_failed', repair: hidden }]
    })
    const failure = await consume('test', 'saved', '--wait')
    assert.equal(failure.error.code, 'check_failed')
    assert.equal(failure.data.diagnosis.repairable, true)
    await write('failure', failure)
    assert.equal((await consume('deploy', 'failure')).error.code, 'invalid_receipt')
    assert.deepEqual((await invoke(['diagnose', path('failure')])).data, failure.data.diagnosis)
    await write('edits', [{ op: 'replace', path: '/nodes/2/data/inputs/instructions', value: 'Check the selected date first.' }])
    const fixed = await invoke(['repair', path('design'), '--report', path('failure'), '--patch', path('edits'), '--out', path('fixed')])
    assert.equal(fixed.data.requiresRecheck, true)
    assert.equal(JSON.parse(await readFile(path('fixed'), 'utf8')).nodes[2].data.inputs.instructions, 'Check the selected date first.')
    assert.equal(calls.length, 1)
})

test('an interrupted poll keeps the exact check and resumes without a second start', async (t) => {
    const { calls, responses, consume, write } = await fixture(t)
    responses.push(running, new Response(hidden, { status: 403 }), passed)
    const first = await consume('test', 'saved', '--wait')
    assert.equal(first.error.code, 'permission_denied')
    assert.equal(first.data.status, 'running')
    assert.equal(first.data.checkId, checkId)
    await write('paused', first)
    const done = await consume('check', 'paused', '--wait')
    assert.equal(done.data.status, 'passed')
    assert.deepEqual(
        calls.map(({ method, url }) => [method, url.split('/checks')[1]]),
        [
            ['POST', ''],
            ['GET', '/' + checkId],
            ['GET', '/' + checkId]
        ]
    )
})

test('a receipt must match the server, target, version shape and successful command before a request', async (t) => {
    const { write, receipt, saved, calls, consume, invoke, path } = await fixture(t)
    const checked = { ...saved, ...passed }
    for (const change of [
        { server: 'https://other.example.invalid' },
        { kind: 'DASHFLOW' },
        { id: checkId },
        { liveRevision: 'none' },
        { baseDigest: '' },
        { draftHash: null },
        { status: 'running' },
        { status: 'failed' },
        { status: 'stale' },
        { checkId: '../bad' }
    ]) {
        await write('other', receipt('check', { ...checked, ...change }))
        assert.equal((await consume('deploy', 'other')).error.code, 'invalid_receipt')
    }
    await write('other', receipt('plan', saved))
    assert.equal((await consume('test', 'other')).error.code, 'invalid_receipt')
    assert.equal((await invoke(['test', id, '--kind', 'HARNESS', '--receipt', path('saved')])).ok, false)
    await write('other', receipt('apply', { ...saved, checkId }))
    assert.equal((await consume('test', 'other')).error.code, 'invalid_receipt')
    assert.equal(calls.length, 0)
})

test('a stale revision or invalid status cannot become publication evidence', async (t) => {
    const { write, receipt, saved, calls, responses, consume } = await fixture(t)
    await write('poll', receipt('test', { ...saved, ...running }))
    for (const change of [{ liveRevision: before }, { draftHash: before }, { status: 'stale' }]) {
        responses.push({ ...passed, ...change })
        const result = await consume('check', 'poll')
        assert.equal(result.error.code, 'stale_check')
        await write('stale', result)
        assert.equal((await consume('deploy', 'stale')).ok, false)
    }
    for (const change of [
        { checkId: id },
        { id: checkId },
        { status: 'unknown' },
        { completed: 1 },
        { errored: 1 },
        { total: 0 },
        { passed: 0 },
        { passed: -1 },
        { passed: undefined },
        { failures: [{ caseIndex: 0, code: 'replay_error' }] },
        { failures: [{ caseIndex: 99, code: 'evaluation_failed' }] },
        {
            passed: 2,
            failed: 2,
            failures: [
                { caseIndex: 0, code: 'evaluation_failed' },
                { caseIndex: 0, code: 'evaluation_failed' }
            ]
        }
    ]) {
        responses.push({ ...passed, ...change })
        assert.equal((await consume('check', 'poll')).ok, false, JSON.stringify(change))
    }
    assert.ok(calls.every((c) => c.method === 'GET'))
})

test('unexpected draft identity or publication hash and version never count as successful writes', async (t) => {
    const { run, path, write, receipt, saved, responses, consume } = await fixture(t)
    await write('checked', receipt('check', { ...saved, ...passed }))
    const published = { liveRevision: before, liveChanged: true, draftHash: null, publishedHash: draftHash, checkId, version }
    for (const change of [
        { checkId: id },
        { liveChanged: false },
        { publishedHash: before },
        { draftHash: before },
        { version: 'unknown' }
    ]) {
        responses.push({ ...published, ...change })
        assert.equal((await consume('deploy', 'checked')).ok, false, JSON.stringify(change))
    }
    responses.push({ liveChanged: false, changed: true, baseDigest: before })
    assert.equal((await run('apply', '--file', path('design'), '--expect-live', before, '--expect-draft', 'none')).ok, false)
})

test('a lost draft write, check start or publication is never repeated', async (t) => {
    const { run, path, write, receipt, saved, calls, responses, consume } = await fixture(t)
    await write('checked', receipt('test', { ...saved, ...passed }))
    responses.push(new Error(hidden), new Error(hidden), new Error(hidden))
    assert.equal(
        (await run('apply', '--file', path('design'), '--expect-live', before, '--expect-draft', 'none')).error.code,
        'transport_error'
    )
    assert.equal((await consume('test', 'saved')).error.code, 'transport_error')
    assert.equal((await consume('deploy', 'checked')).error.code, 'transport_error')
    assert.deepEqual(
        calls.map((c) => c.method),
        ['PUT', 'POST', 'POST']
    )
})

test('dashboard check failure reports preserve the safe action and cannot be released', async (t) => {
    const { write, consume, calls, responses } = await fixture(t, 'DASHFLOW')
    responses.push({ status: 'failed', code: 'DASHFLOW_REFRESH_FAILED', checkId, errorMessage: hidden })
    const failed = await consume('test', 'saved')
    assert.equal(failed.error.code, 'check_failed')
    assert.equal(failed.data.diagnosis.suggestions[0].code, 'dashflow_refresh_failed')
    await write('failed', failed)
    assert.equal((await consume('deploy', 'failed')).error.code, 'invalid_receipt')
    assert.equal(calls.length, 1)
})

test('read-only setup rejects an implicit server, unsupported target, wrong revisions and cross-kind proposals', async (t) => {
    const { invoke, run, write, path, calls, responses } = await fixture(t)
    await write('chat', chat)
    assert.equal((await invoke(['state', id, '--kind', 'HARNESS'])).ok, false)
    assert.equal((await invoke(['state', id, '--server', server, '--kind', 'AGENTFLOW'])).ok, false)
    assert.equal((await run('apply', '--file', path('design'), '--expect-live', 'none', '--expect-draft', 'none')).ok, false)
    assert.equal((await run('plan', '--file', path('chat'))).ok, false)
    assert.equal(calls.length, 0)
    for (const bad of [{ id: checkId }, { kind: 'DASHFLOW' }, { draftHash: 'none' }, { liveRevision: null }]) {
        responses.push(bad)
        assert.equal((await run('state')).error.code, 'invalid_response')
    }
})

test('a passing multi-evaluator threshold can carry case guidance and release directly from the test receipt', async (t) => {
    const { responses, consume, write, calls } = await fixture(t)
    responses.push(
        { ...passed, passed: 3, failed: 1, failures: [{ caseIndex: 1, code: 'evaluation_failed' }] },
        { liveRevision: before, liveChanged: true, draftHash: null, publishedHash: draftHash, version, checkId }
    )
    const result = await consume('test', 'saved', '--wait')
    assert.equal(result.ok, true)
    assert.equal(result.data.diagnosis.repairable, false)
    await write('checked', result)
    assert.equal((await consume('deploy', 'checked')).ok, true)
    assert.equal(calls.length, 2)
})

test('discovery refuses nested objects in name fields instead of forwarding arbitrary payloads', async (t) => {
    const { responses, run } = await fixture(t)
    responses.push({ models: [], credentials: [{ name: { value: hidden }, credentialName: 'openAIApi' }], sources: [] })
    assert.equal((await run('discover')).ok, false)
})

test('a passed receipt requires score evidence and a trace requires structured steps', async (t) => {
    const { write, receipt, saved, responses, consume, run, calls } = await fixture(t)
    await write('incomplete', receipt('test', { ...saved, checkId, status: 'passed' }))
    assert.equal((await consume('deploy', 'incomplete')).error.code, 'invalid_receipt')
    assert.equal(calls.length, 0)
    responses.push({
        runId,
        status: 'succeeded',
        durationMs: 1,
        route: { status: 'done', ms: 1 },
        specialists: [],
        failures: [],
        tokens: { prompt: null, completion: null }
    })
    assert.equal((await run('trace', '--run-id', runId)).ok, false)
})

test('project errors retain only known codes and local advice', async (t) => {
    const { run, responses } = await fixture(t)
    responses.push(
        Response.json({ code: 'missing_credential', message: hidden }, { status: 422 }),
        Response.json({ code: hidden, message: hidden }, { status: 409 })
    )
    assert.equal((await run('discover')).error.code, 'missing_credential')
    assert.equal((await run('state')).error.code, 'conflict')
})

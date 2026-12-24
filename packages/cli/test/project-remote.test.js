import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../lib/cli.js'
import { components } from '../lib/project/components.js'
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

const requestId = '30303030-2222-4333-8444-555555555555'
const createArgs = (kind, file) => [
    'create',
    '--kind',
    kind,
    '--server',
    server,
    '--file',
    file,
    '--name',
    'sample-team',
    '--request-id',
    requestId
]
const catalogArgs = (kind) => ['catalog', '--kind', kind, '--server', server]

for (const kind of ['HARNESS', 'CHATFLOW', 'DASHFLOW']) {
    test(kind + ' creation sends one protected draft and its receipt can start a check', async (t) => {
        const { invoke, path, digest, document, calls, responses, write, consume, target } = await fixture(t, kind)
        const dash = kind === 'DASHFLOW'
        const response = { ...target, requestId, created: true, baseDigest: digest, liveChanged: false, changed: true, extra: hidden }
        responses.push(Response.json(response, { status: 201 }), dash ? { status: 'running', checkId } : running)
        const result = await invoke(createArgs(kind, path('design')))
        assert.equal(result.ok, true)
        assert.equal(result.data.created, true)
        assert.equal(result.data.liveChanged, false)
        assert.equal(result.data.requestId, requestId)
        assert.equal(result.data.baseDigest, digest)
        assert.equal(result.data.server, server)
        assert.equal(result.data.id, id)
        await write('new', result)
        const check = await consume('test', 'new')
        assert.equal(check.data.status, 'running')
        assert.equal(calls.length, 2)
        assert.deepEqual(calls[0], {
            url: server + '/api/v1/projects/' + kind.toLowerCase() + '/create',
            method: 'POST',
            body: { name: 'sample-team', definition: document, requestId },
            auth: true
        })
        assert.deepEqual(calls[1].body, { expectLive: liveRevision, expectDraft: draftHash })
    })
}

test('pre-target catalog preserves alternative model settings, named references and source scopes without raw response extras', async (t) => {
    const { invoke, calls, responses } = await fixture(t)
    const ref = { name: 'Approved model', credentialName: 'openAIApi' }
    const model = { name: 'chatOpenAI', label: 'OpenAI', modelNames: ['example'], credentialNames: ['openAIApi'] }
    const example = components('HARNESS').find((n) => n.name === model.name).example
    delete example.data.credential
    example.data.approvedProfile = example.id
    example.data.inputs.FLOWISE_CREDENTIAL_ID = { $credential: ref }
    const alternative = { ...example, id: 'other_1', data: { ...example.data, id: 'other_1', approvedProfile: 'other_1' } }
    const nodes = [example, alternative].map((node) => ({ name: model.name, label: model.label, example: node }))
    const source = {
        harness: 'approved-sales',
        key: 'finance:0:summary',
        name: 'summary',
        hash: draftHash,
        columns: [{ name: 'day', type: 'date' }],
        params: []
    }
    responses.push(
        Response.json({ kind: 'HARNESS', nodes, models: [model], credentials: [{ ...ref, id: hidden }], sources: [], operator: hidden }),
        Response.json({ kind: 'DASHFLOW', models: [], credentials: [], nodes: [], sources: [{ ...source, sql: hidden }] })
    )
    const harness = await invoke(catalogArgs('HARNESS'))
    assert.deepEqual(harness.data.credentialChoices, [ref])
    assert.deepEqual(harness.data.nodes, nodes)
    assert.deepEqual((await invoke(catalogArgs('DASHFLOW'))).data.sources, [source])
    assert.deepEqual(
        calls.map((c) => [c.method, c.url]),
        ['harness', 'dashflow'].map((name) => ['GET', server + '/api/v1/projects/' + name + '/catalog'])
    )
})

test('wrong target, invalid local design, unknown name and missing creation arguments never send a write', async (t) => {
    const { invoke, path, write, calls } = await fixture(t)
    const args = createArgs('HARNESS', path('design'))
    const replace = (key, value) => args.map((arg, i) => (args[i - 1] === key ? value : arg))
    await write('bad', { ...team, edges: [] })
    await write('secret', { ...team, password: hidden })
    for (const flags of [
        replace('--name', 'bad\nname'),
        replace('--name', 'name '),
        replace('--name', 'n'.repeat(81)),
        replace('--name', 'n'.repeat(65)),
        replace('--name', 'sales team'),
        replace('--name', '9sales'),
        replace('--name', 'trydeadbeef'),
        replace('--request-id', 'none'),
        replace('--kind', 'CHATFLOW'),
        replace('--file', path('bad')),
        replace('--file', path('secret')),
        args.slice(0, -2),
        ['catalog', '--kind', 'CHATFLOW'],
        catalogArgs('AGENTFLOW')
    ]) {
        assert.equal((await invoke(flags)).ok, false)
    }
    assert.equal(calls.length, 0)
})

test('lost creation and mismatched responses keep the same request ID and never retry', async (t) => {
    const { invoke, path, digest, calls, responses } = await fixture(t)
    const result = { baseDigest: digest, created: true, requestId, liveChanged: false }
    for (const failure of [
        new Error(hidden),
        new Response(hidden, { status: 503 }),
        new Response('broken'),
        { ...result, requestId: checkId },
        { ...result, kind: 'CHATFLOW' },
        { ...result, id: 'invalid' },
        { ...result, liveChanged: true },
        { ...result, draftHash: null },
        { ...result, baseDigest: undefined },
        { ...result, baseDigest: before },
        { ...result, checkId },
        { ...result, created: 'yes' }
    ]) {
        const count = calls.length
        responses.push(failure)
        const response = await invoke(createArgs('HARNESS', path('design')))
        assert.equal(response.error.code, 'creation_unconfirmed')
        assert.equal(response.data.requestId, requestId)
        assert.equal(response.error.retryable, false)
        assert.equal(calls.length, count + 1)
    }
    responses.push(new Response(hidden, { status: 409 }))
    assert.equal((await invoke(createArgs('HARNESS', path('design')))).error.code, 'conflict')
})

test('foreign catalog kinds, opaque credentials and duplicate example IDs are never returned', async (t) => {
    const { invoke, responses } = await fixture(t)
    const base = { kind: 'HARNESS', models: [], credentials: [], nodes: [], sources: [] }
    const example = team.nodes[0]
    const entry = { name: example.data.name, label: example.data.label, example }
    for (const change of [
        { kind: 'DASHFLOW' },
        { nodes: [entry, entry] },
        { nodes: [{ ...entry, example: { ...example, data: { ...example.data, credential: id } } }] },
        { nodes: [{ ...entry, example: { ...example, data: { ...example.data, inputs: { password: hidden } } } }] }
    ]) {
        responses.push(Response.json({ ...base, ...change }))
        assert.equal((await invoke(catalogArgs('HARNESS'))).ok, false)
    }
})

test('exact recovery is a valid test receipt but never a publication receipt', async (t) => {
    const { invoke, path, digest, calls, responses, consume, write } = await fixture(t)
    responses.push({ created: false, liveChanged: false, requestId, baseDigest: digest }, passed)
    const recovered = await invoke(createArgs('HARNESS', path('design')))
    assert.equal(recovered.ok, true)
    assert.equal(recovered.data.created, false)
    for (const change of [{ created: undefined }, { requestId: undefined }, { checkId }]) {
        await write('invalid', { ...recovered, data: { ...recovered.data, ...change } })
        assert.equal((await consume('test', 'invalid')).error.code, 'invalid_receipt')
    }
    await write('recovered', recovered)
    assert.equal((await consume('deploy', 'recovered')).error.code, 'invalid_receipt')
    assert.equal(calls.length, 1)
    assert.equal((await consume('test', 'recovered')).data.status, 'passed')
    assert.equal(calls.length, 2)
})

test('dashboard creation rejects bare layouts and catalog sources without an approved Harness', async (t) => {
    const { invoke, path, calls, write, responses } = await fixture(t, 'DASHFLOW')
    await write('layout', dashboard.template)
    assert.equal((await invoke(createArgs('DASHFLOW', path('layout')))).error.code, 'invalid_project')
    assert.equal(calls.length, 0)
    responses.push({
        models: [],
        credentials: [],
        nodes: [],
        sources: [{ key: 'unknown', name: 'sum', hash: draftHash, columns: [], params: [] }]
    })
    assert.equal((await invoke(catalogArgs('DASHFLOW'))).error.code, 'invalid_response')
})

test('creation refusals include only approved error codes with actionable local advice', async (t) => {
    const { invoke, path, responses } = await fixture(t)
    for (const [code, status] of [
        ['project_name_taken', 409],
        ['project_request_conflict', 409],
        ['project_creation_policy', 403]
    ]) {
        responses.push(Response.json({ code, message: hidden }, { status }))
        const result = await invoke(createArgs('HARNESS', path('design')))
        assert.equal(result.error.code, code)
        assert.equal(result.error.retryable, false)
        assert.equal(result.error.status, status)
        assert.match(result.error.message, /name|request|policy/)
    }
})

for (const kind of ['CHATFLOW', 'HARNESS', 'DASHFLOW']) {
    test(kind + ' catalog → offline init → review → create uses only selected bindings', async (t) => {
        const { invoke, write, path, calls, responses } = await fixture(t, kind)
        const dash = kind === 'DASHFLOW'
        const ref = { name: 'Approved model', credentialName: 'openAIApi' }
        const entry = {
            harness: 'approved-sales',
            key: 'finance:0:summary',
            name: 'Summary',
            hash: draftHash,
            columns: [
                { name: 'day', type: 'date' },
                { name: 'amount', type: 'number' }
            ],
            params: [{ name: 'start', type: 'date', required: true }]
        }
        const component = components('HARNESS').find((n) => n.name === 'chatOpenAI')
        const { name, label, example } = component
        delete example.data.credential
        example.data.inputs.FLOWISE_CREDENTIAL_ID = { $credential: ref }
        example.data.approvedProfile = example.id
        const settings = { params: { start: '2026-01-01' }, scope: 'All regions from January 1, 2026', columns: ['amount'] }
        await write('settings', settings)
        responses.push(
            Response.json({
                kind,
                credentials: dash ? [] : [ref],
                models: [],
                sources: dash ? [entry] : [],
                nodes: dash ? [] : [{ name, label, example }]
            })
        )
        const catalog = await invoke(catalogArgs(kind))
        assert.equal(catalog.ok, true)
        await write('catalog', catalog)
        const select = dash ? ['--harness', entry.harness, '--source', entry.key, '--with', path('settings')] : ['--profile', example.id]
        const init = ['init', '--kind', kind, '--catalog', path('catalog'), '--out', path('candidate')]
        assert.equal((await invoke(init)).ok, false)
        assert.equal((await invoke([...init, ...(dash ? select.slice(0, -2) : ['--profile', 'unknown'])])).ok, false)
        assert.equal((await invoke([...init, ...select])).ok, true)
        assert.equal((await invoke(['validate', path('candidate'), '--kind', kind])).ok, true)
        const candidate = JSON.parse(await readFile(path('candidate'), 'utf8'))
        if (dash) {
            assert.equal(candidate.harness, entry.harness)
            assert.equal(candidate.cards[0].source, entry.key)
            assert.equal(candidate.cards[0].hash, entry.hash)
            assert.deepEqual(candidate.cards[0].columns, settings.columns)
            assert.deepEqual(candidate.cards[0].params, settings.params)
            assert.equal(candidate.cards[0].scope, settings.scope)
            assert.equal(candidate.intervalSeconds, 0)
        } else {
            const model = candidate.nodes.find((node) => node.id === example.id)
            assert.deepEqual(model.data, example.data)
            assert.equal(
                candidate.nodes.some((n) => ['chatOllama', 'calculator'].includes(n.data.name)),
                false
            )
            assert.ok(candidate.edges.some((edge) => edge.source === model.id))
        }
        assert.equal(calls.length, 1)
        responses.push({ baseDigest: baseDigest(candidate), liveChanged: false, requestId, created: true })
        const created = await invoke(createArgs(kind, path('candidate')))
        assert.equal(created.ok, true)
        assert.deepEqual(calls[1].body.definition, candidate)
    })
}

test('catalog initialization fails closed on wrong kind, missing or conflicting profile ID and untrusted contents', async (t) => {
    const { invoke, write, path, calls } = await fixture(t)
    const model = components('HARNESS').find((n) => n.name === 'chatOpenAI').example
    const profile = model.id
    model.data.approvedProfile = profile
    const entry = { name: model.data.name, example: model }
    const data = { nodes: [entry], sources: [], kind: 'HARNESS' }
    const valid = { command: 'project catalog', ok: true, data }
    const args = ['init', '--kind', 'HARNESS', '--out', path('new'), '--profile', profile]
    assert.equal((await invoke(args)).ok, false)
    for (const doc of [
        { ...valid, ok: false },
        { ...valid, command: 'project discover' },
        { ...valid, data: { ...data, kind: 'CHATFLOW' } },
        { ...valid, data: { ...data, nodes: [entry, entry] } },
        { ...valid, data: { ...data, nodes: [{ ...entry, example: { ...model, data: { ...model.data, approvedProfile: 'other' } } }] } },
        { ...valid, data: { ...data, nodes: [{ ...entry, example: { ...model, data: { ...model.data, credential: id } } }] } }
    ]) {
        await write('catalog', doc)
        assert.equal((await invoke([...args, '--catalog', path('catalog')])).ok, false)
    }
    assert.equal(calls.length, 0)
    await assert.rejects(readFile(path('new')), { code: 'ENOENT' })
})

test('Dashflow starter requires exact source, known params, explicit scope and no silent column truncation', async (t) => {
    const { invoke, write, path, calls } = await fixture(t, 'DASHFLOW')
    const row = {
        harness: 'sales',
        key: 'sales:0:orders',
        name: 'Orders',
        hash: draftHash,
        columns: Array.from({ length: 13 }, (_, i) => ({ name: 'field' + i, type: 'string' })),
        params: [{ name: 'region', type: 'string', required: false }]
    }
    const data = { kind: 'DASHFLOW', sources: [row], nodes: [] }
    await write('catalog', { command: 'project catalog', ok: true, data })
    const init = ['init', '--kind', 'DASHFLOW', '--catalog', path('catalog'), '--out', path('new'), '--source', row.key, '--harness']
    assert.equal((await invoke([...init, 'another'])).ok, false)
    assert.equal((await invoke([...init, row.harness])).ok, false)
    const columns = ['field2']
    for (const settings of [
        { columns, params: { missing: 1 }, scope: 'unrelated' },
        { columns, params: { region: 'north' } },
        { columns: ['other'] },
        { columns, extra: hidden },
        { columns: [...columns, ...columns] }
    ]) {
        await write('settings', settings)
        assert.equal((await invoke([...init, row.harness, '--with', path('settings')])).ok, false)
    }
    await write('settings', { columns })
    assert.equal((await invoke([...init, row.harness, '--with', path('settings')])).ok, true)
    assert.equal(calls.length, 0)
})

test('contract commands bind the saved draft to the reviewed private target and file without printing its content', async (t) => {
    const { path, write, target, responses, calls, run } = await fixture(t)
    const file = path('contract')
    const contract = { schemaVersion: 1, ownerId: 'owner', terms: [], metrics: [], joins: [], expectations: [] }
    const snapshot = {
        ...target,
        version: 1,
        stateRevision: 2,
        draftRevision: 3,
        specialistScopes: [{ specialistId: 'sales', connectionAlias: 'pg', mode: 'inherit', relations: ['sales.orders'] }],
        contract
    }
    responses.push({ ...snapshot, ignored: hidden })
    assert.ok((await run('contract-export', '--out', file)).ok)
    const exported = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(exported, { server, ...snapshot })
    responses.push(snapshot)
    assert.equal((await run('contract-export', '--out', file)).error.code, 'file_exists')
    const edited = { ...exported, contract: { ...contract, ownerId: 'second' } }
    await write('contract', edited)
    const { server: origin, ...definition } = edited
    const digest = baseDigest(definition)
    responses.push({ baseDigest: digest, changed: ['ownerId'], draftRevision: 3, stateRevision: 2, readOnly: true })
    const diff = await run('contract-diff', '--file', file)
    assert.deepEqual(diff.data.changed, ['ownerId'])
    assert.equal(diff.data.server, origin)
    await write('review', diff)
    const apply = () => run('contract-apply', '--file', file, '--receipt', path('review'))
    await write('contract', exported)
    assert.equal((await apply()).error.code, 'invalid_receipt')
    await write('contract', edited)
    responses.push({ baseDigest: digest, draftRevision: 4, stateRevision: 2, liveChanged: false, ignored: hidden })
    const result = await apply()
    assert.equal(result.data.draftRevision, 4)
    assert.equal(result.data.liveChanged, false)
    assert.deepEqual(
        calls.map((call) => call.method),
        ['GET', 'GET', 'POST', 'PUT']
    )
    assert.equal(calls[3].url, server + '/api/v1/projects/harness/' + id + '/contract/draft')
    assert.deepEqual(calls[3].body, { definition, expectDigest: digest })
    await write('contract', { ...edited, server: 'https://elsewhere.example.invalid' })
    assert.equal((await apply()).ok, false)
    await write('contract', { ...edited, contract: { ...contract, credentials: hidden } })
    assert.equal((await run('contract-diff', '--file', file)).ok, false)
    assert.equal(calls.length, 4)
})

test('contract export refuses non-Harness targets and unrecognized scope or secret-bearing data', async (t) => {
    const { path, responses, run, calls } = await fixture(t)
    const args = ['contract-export', '--out', path('export')]
    const base = { version: 1, stateRevision: 1, draftRevision: 0, specialistScopes: [], contract: null }
    responses.push({
        ...base,
        specialistScopes: [{ specialistId: 's', connectionAlias: 'pg', mode: 'inherit', relations: [], sql: hidden }]
    })
    assert.equal((await run(...args)).error.code, 'invalid_contract')
    responses.push({
        ...base,
        contract: { schemaVersion: 1, terms: [{ definition: 'password=synthetic-example' }], metrics: [], joins: [] }
    })
    assert.equal((await run(...args)).error.code, 'invalid_contract')
    assert.equal(calls.length, 2)
    await assert.rejects(readFile(path('export')), { code: 'ENOENT' })
    const chat = await fixture(t, 'CHATFLOW')
    assert.equal((await chat.run(...args)).error.code, 'invalid_project')
    assert.equal(chat.calls.length, 0)
})

test('contract diff and apply bind a reviewed scope reduction to a new canvas draft hash', async (t) => {
    const { path, write, target, responses, run } = await fixture(t)
    const definition = {
        ...target,
        version: 1,
        stateRevision: 2,
        draftRevision: 3,
        specialistScopes: [{ specialistId: 'sales', connectionAlias: 'pg', mode: 'inherit', relations: ['sales.orders'] }],
        contract: { schemaVersion: 1, ownerId: 'owner', terms: [], metrics: [], joins: [] }
    }
    await write('contract', { server, ...definition })
    const stamp = { baseDigest: baseDigest(definition), stateRevision: 2, draftRevision: 3 }
    responses.push({ ...stamp, changed: ['specialistScopes'], readOnly: true })
    const diff = await run('contract-diff', '--file', path('contract'))
    assert.deepEqual(diff.data.changed, ['specialistScopes'])
    await write('review', diff)
    const apply = () => run('contract-apply', '--file', path('contract'), '--receipt', path('review'))
    responses.push({ ...stamp, liveChanged: false, draftRevision: 4 })
    assert.equal((await apply()).error.code, 'invalid_response')
    responses.push({ ...stamp, liveChanged: false, draftRevision: 4, draftHash: 'a'.repeat(64) })
    assert.equal((await apply()).error.code, 'invalid_response')
    responses.push({ ...stamp, liveChanged: false, draftRevision: 4, liveRevision: 'b'.repeat(64), draftHash: 'a'.repeat(64) })
    assert.equal((await apply()).data.draftHash, 'a'.repeat(64))
})

test('dashboard lifecycle commands read, archive, restore and delete with --yes', async (t) => {
    const { calls, responses, invoke } = await fixture(t, 'DASHFLOW')
    responses.push({ id, title: 'Sales', archived: true, revision: 4 })
    const life = await invoke(['lifecycle', id, '--kind', 'DASHFLOW', '--server', server])
    assert.equal(life.data.revision, 4)
    assert.equal(life.data.archived, true)
    assert.equal(calls[0].url, server + '/api/v1/projects/dashflow/' + id + '/lifecycle')
    responses.push({ id, title: 'Sales', archived: true, revision: 5 })
    const archived = await invoke(['archive', id, '--kind', 'DASHFLOW', '--revision', '4', '--server', server])
    assert.equal(archived.data.revision, 5)
    assert.deepEqual(calls[1].body, { revision: 4, archived: true })
    responses.push({ id, title: 'Sales', archived: false, revision: 6 })
    const restored = await invoke(['restore', id, '--kind', 'DASHFLOW', '--revision', '5', '--server', server])
    assert.equal(restored.data.archived, false)
    const refused = await invoke(['delete', id, '--kind', 'DASHFLOW', '--revision', '6', '--server', server])
    assert.equal(refused.ok, false)
    assert.equal(refused.error.message, 'Pass --yes to permanently delete this archived dashboard.')
    assert.equal(calls.length, 3)
    responses.push({ id, deleted: true })
    const deleted = await invoke(['delete', id, '--kind', 'DASHFLOW', '--revision', '6', '--yes', '--server', server])
    assert.equal(deleted.data.deleted, true)
    assert.equal(calls[3].method, 'DELETE')
    assert.deepEqual(calls[3].body, { revision: 6 })
    responses.push(Response.json({ code: 'DASHFLOW_NOT_ARCHIVED', message: 'Archive this dashboard before deleting it.' }, { status: 409 }))
    const unarchived = await invoke(['delete', id, '--kind', 'DASHFLOW', '--revision', '6', '--yes', '--server', server])
    assert.equal(unarchived.ok, false)
    assert.equal(unarchived.error.message, 'Archive this dashboard before deleting it.')
    responses.push(Response.json({ code: 'DASHFLOW_NOT_FOUND', message: 'Dashboard not found.' }, { status: 404 }))
    const missing = await invoke(['lifecycle', id, '--kind', 'DASHFLOW', '--server', server])
    assert.equal(missing.ok, false)
    assert.equal(missing.error.message, 'Dashboard not found.')
    responses.push(Response.json({ code: 'DASHFLOW_DELETE_STALE', message: 'Reload this dashboard before deleting it.' }, { status: 409 }))
    const stale = await invoke(['delete', id, '--kind', 'DASHFLOW', '--revision', '6', '--yes', '--server', server])
    assert.equal(stale.ok, false)
    assert.equal(stale.error.message, 'Reload this dashboard before deleting it.')
    responses.push({ id, title: 'Sales', archived: true, revision: 7 })
    const again = await invoke(['lifecycle', id, '--kind', 'DASHFLOW', '--server', server])
    assert.equal(again.data.revision, 7)
    responses.push({ id, deleted: true })
    const retried = await invoke(['delete', id, '--kind', 'DASHFLOW', '--revision', '7', '--yes', '--server', server])
    assert.equal(retried.data.deleted, true)
    assert.deepEqual(calls.at(-1).body, { revision: 7 })
})

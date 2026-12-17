import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../lib/cli.js'

async function call(argv, opts = {}) {
    const lines = []
    const exit = await main([...argv, '--output', 'json'], {
        env: {},
        out: (s) => lines.push(s),
        err: (s) => lines.push(s),
        fetch: () => assert.fail('unexpected network'),
        ...opts
    })
    assert.equal(lines.length, 1)
    return { exit, ...JSON.parse(lines[0]) }
}
const temp = async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'cuttlely project '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    return (...files) => join(dir, ...files)
}
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
test('project setup puts routable schemas next to the agent guide and usable Studio examples in a fresh directory', async (t) => {
    const path = await temp(t)
    const setup = ['project', 'setup', '--out', path('new')]
    assert.equal((await call(setup)).exit, 0)
    const guide = await readFile(path('new', 'AGENTS.md'), 'utf8')
    for (const type of ['chatflow', 'harness', 'dashflow']) {
        const file = path('new', 'examples', type + '.json')
        const location = 'schemas/' + type + '.schema.json'
        assert.ok(guide.includes(location))
        const schema = await read(path('new', location))
        assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
        const checked = await call(['project', 'validate', file])
        assert.equal(checked.exit, 0, JSON.stringify(checked))
        assert.equal(checked.data.kind, type.toUpperCase())
        assert.ok(!(await read(file)).$schema)
    }
    assert.equal((await call(setup)).exit, 5)
})

const fromTemplate = async (kind) => read(new URL('../lib/templates/' + kind + '.json', import.meta.url))
const save = async (file, value) => {
    await writeFile(file, JSON.stringify(value))
    return file
}
const run = async (...args) => {
    const result = await call(['project', ...args])
    assert.equal(result.exit, 0, JSON.stringify(result.error))
    return result.data
}

test('catalog lookup is case-sensitive, and adding and connecting a native node updates handles and references together', async (t) => {
    const f = await temp(t)
    const start = f('team')
    await run('init', '--kind', 'harness', '--out', start)
    const times = await run('nodes', '--kind', 'HARNESS', '--search', 'time')
    assert.ok(times.nodes.some((n) => n.name === 'currentDateTime'))
    const model = await run('nodes', '--kind', 'HARNESS', '--name', 'chatOpenAI')
    assert.deepEqual(model.credentialTypes, ['openAIApi'])
    const wrong = await call(['project', 'nodes', '--kind', 'HARNESS', '--name', 'chatopenai'])
    assert.equal(wrong.exit, 2)
    const settings = await save(f('zone'), { timezone: 'America/Chicago' })
    await run(
        'add',
        start,
        '--node',
        'currentDateTime',
        '--id',
        'clock_2',
        '--with',
        settings,
        '--to',
        'harnessSpecialist_1',
        '--port',
        'attached',
        '--out',
        f('team2')
    )
    await run('connect', f('team2'), '--from', 'clock_2', '--to', 'harnessSpecialist_0', '--port', 'attached', '--out', f('team3'))
    const final = await read(f('team3'))
    const clock = final.nodes.at(-1)
    assert.equal(clock.data.inputs.timezone, 'America/Chicago')
    assert.ok(clock.data.inputParams[0].id.startsWith('clock_2-'))
    assert.equal(final.edges.filter((e) => e.sourceHandle.startsWith('clock_2-')).length, 2)
    assert.ok((await run('inspect', f('team3'))).elements.some((n) => n.id === 'clock_2'))
    assert.deepEqual(await read(start), await fromTemplate('harness'))
})

test('a Chatflow can be rewired and patched with a precondition. Diffs report pointers only', async (t) => {
    const f = await temp(t)
    const graph = await fromTemplate('chatflow')
    graph.edges.shift()
    const target = graph.nodes.find((n) => n.id === 'conversationChain_0')
    delete target.data.inputs.model
    await save(f('partial'), graph)
    await run('connect', f('partial'), '--from', 'chatOllama_0', '--to', target.id, '--port', 'model', '--out', f('complete'))
    const path = '/nodes/2/data/inputs/systemMessagePrompt'
    const ops = [
        { op: 'test', path, value: graph.nodes[2].data.inputs.systemMessagePrompt },
        { op: 'replace', path, value: 'Unique sample prompt' }
    ]
    await save(f('ops'), ops)
    await run('patch', f('complete'), '--patch', f('ops'), '--out', f('updated'))
    assert.deepEqual(await run('diff', f('complete'), f('updated')), { kind: 'CHATFLOW', count: 1, paths: [path], truncated: false })
    const fail = await call(['project', 'patch', f('updated'), '--patch', f('ops'), '--out', f('stale')])
    assert.equal(fail.error.code, 'invalid_patch')
    assert.ok(!JSON.stringify(fail).includes('Unique sample prompt'))
    await assert.rejects(readFile(f('stale')), { code: 'ENOENT' })
})

test('dashboard cards separate layout from source bindings and preserve existing cards', async (t) => {
    const f = await temp(t)
    const before = await fromTemplate('dashflow')
    await save(f('base'), before)
    const settings = await save(f('options'), { title: 'By region', labelField: 'region', valueField: 'revenue' })
    await run('add', f('base'), '--node', 'donut', '--id', 'regional', '--with', settings, '--out', f('bound'))
    await run('layout', f('bound'), '--out', f('design'))
    const layout = await read(f('design'))
    const bound = await read(f('bound'))
    assert.deepEqual(layout, bound.template)
    assert.equal(layout.cards.at(-1).title, 'By region')
    assert.equal(bound.bindings.at(-1).valueField, 'revenue')
    assert.deepEqual(bound.bindings.slice(0, -1), before.bindings)
    assert.ok(!JSON.stringify(layout).includes('sample-analyst'))
})

test('reject unsafe patch paths, invalid graph edits, credentials and duplicate decoded keys without output files', async (t) => {
    const f = await temp(t)
    await save(f('start'), await fromTemplate('chatflow'))
    const sensitive = 'doNotEchoSampleValue'
    const paths = [
        '/__proto__/unexpected',
        '/nodes/0/constructor',
        '/nodes/01',
        '/nodes/0/data/inputs/apiKey',
        '/edges/0/target',
        '/missing/key',
        '/unsafe~3'
    ]
    for (const path of paths) {
        await save(f('ops'), [{ op: 'add', path, value: sensitive }])
        const result = await call(['project', 'patch', f('start'), '--patch', f('ops'), '--out', f('fail')])
        assert.equal(result.exit, 2, path)
        assert.ok(!JSON.stringify(result).includes(sensitive))
    }
    assert.equal({}.unexpected, undefined)
    await assert.rejects(readFile(f('fail')), { code: 'ENOENT' })
    await writeFile(f('bad'), String.raw`{"nodes":[],"\u006eodes":[]}`)
    assert.match((await call(['project', 'validate', f('bad')])).error.message, /duplicate/)
})

test('project pull reads only the granted ID and draft, omits the envelope, and binds IDs by explicit name', async (t) => {
    const f = await temp(t)
    const id = '11111111-2222-3333-4444-555555555555'
    const model = { id: '054cf571-600c-43b6-9d62-3eff09bbf50a', name: 'Team model', credentialName: 'openAIApi' }
    const graph = await fromTemplate('chatflow')
    const node = (await run('nodes', '--kind', 'CHATFLOW', '--name', 'chatOpenAI')).example
    node.data.credential = node.data.inputs.FLOWISE_CREDENTIAL_ID = model.id
    graph.nodes.push(node)
    const flow = { id, type: 'CHATFLOW', flowData: JSON.stringify(await fromTemplate('chatflow')), apikey: 'private-metadata' }
    const map = await save(f('mapping'), [model])
    const origin = 'https://studio.example'
    const paths = []
    const opts = {
        env: { CUTTLELY_API_KEY: 'fictional-test-key' },
        fetch: async (url, init) => {
            paths.push(String(url))
            assert.equal(init.method ?? 'GET', 'GET')
            return Response.json(String(url).includes('/flow-drafts/') ? { draft: { flowData: JSON.stringify(graph) } } : flow)
        }
    }
    const args = ['project', 'pull', id, '--draft', '--server', origin, '--out', f('output')]
    const refused = await call(args, opts)
    assert.equal(refused.exit, 2)
    await assert.rejects(readFile(f('output')), { code: 'ENOENT' })
    paths.length = 0
    const result = await call([...args, '--credentials', map], opts)
    assert.equal(result.exit, 0, JSON.stringify(result))
    assert.deepEqual(paths, [origin + '/api/v1/chatflows/' + id, origin + '/api/v1/flow-drafts/' + id])
    const content = await readFile(f('output'), 'utf8')
    assert.ok(!content.includes(model.id) && !content.includes('private-metadata'))
    assert.equal(JSON.parse(content).nodes.at(-1).data.credential.$credential.name, model.name)
    await run('portable', await save(f('raw'), graph), '--credentials', map, '--out', f('converted'))
    assert.equal(await readFile(f('converted'), 'utf8'), content)
    flow.id = model.id
    assert.equal((await call([...args, '--credentials', map], opts)).exit, 2)
})

test('pull and edits remove approval material while preserving the query for Studio re-verification', async (t) => {
    const f = await temp(t)
    const id = '11111111-2222-3333-4444-555555555555'
    const graph = await fromTemplate('harness')
    const query = { name: 'sample', sql: 'SELECT 1 AS amount', testedStamp: 'fixture-stamp', testedBy: 'fixture-author' }
    graph.nodes[3].data.inputs.pinnedQueries = JSON.stringify([query])
    const response = await call(['project', 'pull', id, '--server', 'https://studio.example', '--out', f('team')], {
        env: { CUTTLELY_API_KEY: 'fictional-test-key' },
        fetch: async () => Response.json({ id, type: 'HARNESS', flowData: JSON.stringify(graph) })
    })
    assert.ok(response.data?.requiresQueryVerification, JSON.stringify(response))
    const edits = await save(f('patch'), [{ op: 'add', path: '/nodes/3/data/inputs/instructions', value: 'Verify the result.' }])
    await run('patch', await save(f('raw'), graph), '--patch', edits, '--out', f('changed'))
    for (const file of ['team', 'changed']) {
        const value = await read(f(file))
        const [saved] = JSON.parse(value.nodes[3].data.inputs.pinnedQueries)
        assert.equal(saved.sql, query.sql)
        assert.equal(saved.needsRetest, true)
        assert.doesNotMatch(JSON.stringify(value), /fixture-stamp|fixture-author/)
    }
})

test('patch applies dependent operations once and safely handles escaped pointers and array inserts', async (t) => {
    const f = await temp(t)
    const file = await save(f('base'), await fromTemplate('chatflow'))
    const changes = await save(f('changes'), [
        { op: 'add', path: '/custom', value: { 'a/b~': [] } },
        { op: 'add', path: '/custom/a~1b~0/-', value: 1 },
        { op: 'add', path: '/custom/a~1b~0/0', value: 0 },
        { op: 'remove', path: '/custom/a~1b~0/1' },
        { op: 'test', path: '/custom/a~1b~0', value: [0] },
        { op: 'remove', path: '/custom' }
    ])
    await run('patch', file, '--patch', changes, '--out', f('result'))
    assert.deepEqual(await read(file), await read(f('result')))
})

test('reject application envelopes, misplaced access settings and masked values in otherwise valid canvases', async (t) => {
    const f = await temp(t)
    const base = await fromTemplate('harness')
    for (const extra of [
        { isPublic: true },
        { flowData: '{}' },
        { schedule: 'hourly' },
        { importVerification: 'verified' },
        { description: '[REDACTED]' }
    ]) {
        const file = await save(f('source'), { ...base, ...extra })
        assert.equal((await call(['project', 'validate', file])).exit, 2)
    }
})

test('broken Harnesses remain inspectable and diagnostics point to valid destinations and expected instance references', async (t) => {
    const f = await temp(t)
    const original = await fromTemplate('harness')
    const working = await save(f('working'), original)
    const validRole = original.nodes[2].data.inputs.specialistName
    const invalid = structuredClone(original)
    invalid.nodes[1].data.inputs.defaultSpecialist = 'missing'
    invalid.nodes[2].data.inputs.attached = ['{{unknown.data.instance}}']
    await save(f('broken'), invalid)
    const status = await run('inspect', f('broken'))
    assert.equal(status.valid, false)
    assert.ok(status.elements.some((entry) => entry.specialistName === validRole))
    const validation = await call(['project', 'validate', f('broken')])
    assert.equal(validation.exit, 2)
    assert.ok(validation.data.issues.some((issue) => issue.choices?.includes(validRole)))
    assert.ok(validation.data.issues.some((issue) => issue.expectedReferences?.includes('{{calculator_0.data.instance}}')))
    const changes = await run('diff', working, f('broken'))
    assert.ok(changes.afterIssues.length >= 2)
    assert.ok(changes.paths.includes('/nodes/1/data/inputs/defaultSpecialist'))
    const sensitive = await save(f('blocked'), { ...invalid, secret: 'private-sample' })
    for (const args of [
        ['inspect', sensitive],
        ['diff', working, sensitive]
    ]) {
        const result = await call(['project', ...args])
        assert.equal(result.exit, 2)
        assert.ok(!JSON.stringify(result).includes('private-sample'))
    }
})

test('successive additions place roles below siblings and the attached clock beside its reviewer', async (t) => {
    const f = await temp(t)
    const original = await fromTemplate('harness')
    const file = await save(f('team'), original)
    await run(
        'add',
        file,
        '--node',
        'harnessSpecialist',
        '--id',
        'reviewer_0',
        '--to',
        'harnessChief_0',
        '--port',
        'specialists',
        '--out',
        f('team2')
    )
    await run(
        'add',
        f('team2'),
        '--node',
        'currentDateTime',
        '--id',
        'clock_0',
        '--to',
        'reviewer_0',
        '--port',
        'attached',
        '--out',
        f('team3')
    )
    const { nodes } = await read(f('team3'))
    const [role, clock] = nodes.slice(-2)
    const sibling = original.nodes[3]
    assert.deepEqual(
        nodes.slice(0, -2).map((n) => n.position),
        original.nodes.map((n) => n.position)
    )
    assert.equal(role.position.x, sibling.position.x)
    assert.ok(role.position.y >= sibling.position.y + sibling.height + 80)
    assert.ok(clock.position.x + clock.width < role.position.x)
    assert.equal(clock.position.y, role.position.y)
})

import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { initCanvas, parseCanvas, readCanvas, validateCanvas, writeCanvas, writeExclusive } from '../lib/canvas.js'

const fixture = JSON.parse(await readFile(new URL('../lib/templates/agentflow.json', import.meta.url), 'utf8'))
async function directory(t) {
    const dir = await mkdtemp(join(tmpdir(), 'cuttlely canvas '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    return dir
}

test('init produces the raw executable Studio template and no other files', async (t) => {
    const dir = await directory(t)
    const path = join(dir, 'flow.json')
    await assert.rejects(initCanvas('CHATFLOW', path), { exit: 2 })
    assert.deepEqual(await initCanvas('AGENTFLOW', path), fixture)
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), fixture)
    assert.deepEqual(await readCanvas(path), fixture)
    await assert.rejects(initCanvas('AGENTFLOW', path), { exit: 5 })
    assert.deepEqual(await readdir(dir), ['flow.json'])
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600)
})

test('Studio layout, node ordering, matching IDs, labels and static reply survive a round trip', async (t) => {
    const path = join(await directory(t), 'flow.json')
    const canvas = structuredClone(fixture)
    const [reply, start] = canvas.nodes.reverse()
    const edge = canvas.edges[0]
    reply.id = reply.data.id = edge.target = edge.targetHandle = 'directReplyAgentflow_19'
    start.id = start.data.id = edge.source = 'startAgentflow_4'
    edge.sourceHandle = start.id + '-output-startAgentflow'
    edge.id = 'edge-7'
    edge.selected = true
    reply.data.inputs.directReplyMessage = 'Welcome!\nHow can I help you today? 🍞'
    reply.data.label = 'Greeting'
    start.data.title = 'Get started'
    start.data.selected = false
    Object.assign(start, {
        width: 300,
        height: 50,
        measured: { width: 300, height: 50 },
        selected: false,
        dragging: false,
        positionAbsolute: { x: -7.2, y: 8 }
    })
    canvas.viewport = { x: 0, y: -35.5, zoom: 1.25 }
    const original = structuredClone(canvas)
    assert.equal(validateCanvas(canvas), canvas)
    await writeCanvas(path, canvas)
    assert.deepEqual(await readCanvas(path), original)
})

test('reject wrappers, unknown fields, graph changes, noncanonical metadata and invalid layout before writing', async (t) => {
    const path = join(await directory(t), 'flow.json')
    for (const change of [
        (c) => (c.canvas = {}),
        (c) => (c.isPublic = false),
        (c) => (c.transport = { token: 'private-value' }),
        (c) => (c['private-value'] = 1),
        (c) => c.nodes.push(c.nodes[0]),
        (c) => (c.nodes[1] = c.nodes[0]),
        (c) => (c.nodes[0].id = c.nodes[1].id),
        (c) => (c.nodes[0].data.id = 'other'),
        (c) => (c.nodes[1].data.name = 'toolAgentflow'),
        (c) => (c.nodes[1].data.inputs.credential = 'private-value'),
        (c) => (c.nodes[1].data.inputs.directReplyMessage = null),
        (c) => (c.nodes[0].data.inputs.startInputType = 'webhookTrigger'),
        (c) => (c.nodes[0].data.inputs.schedule = 'private-value'),
        (c) => delete c.nodes[0].data.inputParams,
        (c) => (c.nodes[0].data.inputParams[0].options[0].description = 'private-value'),
        (c) => (c.nodes[1].data.inputParams[0].loadMethod = 'private-value'),
        (c) => (c.nodes[1].data.version = 2),
        (c) => (c.nodes[0].data.title = 'A\nB'),
        (c) => (c.nodes[0].data.label = 'masked'),
        (c) => (c.nodes[0].position.x = Infinity),
        (c) => (c.nodes[1].width = -1),
        (c) => (c.viewport = { x: 0, y: 0, zoom: 0 }),
        (c) => (c.edges[0].target = 'no-node'),
        (c) => (c.edges[0].sourceHandle = 'other'),
        (c) => (c.edges[0].targetHandle = c.edges[0].source),
        (c) => (c.edges[0].id = 'constructor'),
        (c) => (c.edges[0].id = 'ghp_private-value'),
        (c) => (c.edges[0].data = { code: 'private-value' }),
        (c) => c.edges.pop()
    ]) {
        const canvas = structuredClone(fixture)
        change(canvas)
        await assert.rejects(writeCanvas(path, canvas), (error) => {
            assert.equal(error.exit, 2, change.toString())
            assert.doesNotMatch(error.message, /private-value/)
            return true
        })
    }
    await assert.rejects(stat(path), { code: 'ENOENT' })
})

test('reply diagnostics locate the node and field without revealing unsafe text', () => {
    for (const text of [
        '   ',
        'a '.repeat(2049),
        '{{question}}',
        '$env',
        '<script>',
        '＜script＞',
        '&#123;',
        '[redacted]',
        '****',
        'Bearer abc',
        'ghp_private-value',
        'api_key = private-value',
        'a'.repeat(32),
        'hello\u202e',
        'hello\u0000',
        'FILE-STORAGE:private-value',
        'https://example.org',
        'data:image/png;base64,aaa',
        'javascript:alert(1)'
    ]) {
        const c = structuredClone(fixture)
        c.nodes[1].data.inputs.directReplyMessage = text
        assert.throws(
            () => validateCanvas(c),
            (error) => {
                assert.equal(error.exit, 2)
                assert.match(error.message, /directReplyAgentflow_0.*directReplyMessage/)
                assert.ok(!error.message.includes(text))
                return true
            }
        )
    }
})

test('reject malformed UTF-8, invalid JSON, hidden duplicate fields, oversize and deep files without disclosing contents', async (t) => {
    const path = join(await directory(t), 'flow.json')
    for (const body of [
        Buffer.from([0xff]),
        '{"private-value":',
        '{"nodes":[],' + JSON.stringify(fixture).slice(1),
        ' '.repeat(65536) + JSON.stringify(fixture),
        '['.repeat(10000) + ']'.repeat(10000)
    ]) {
        await writeFile(path, body)
        await assert.rejects(readCanvas(path), (error) => {
            assert.equal(error.exit, 2)
            assert.doesNotMatch(error.message, /private-value/)
            return true
        })
    }
})

test('atomic creation refuses races, existing files and symlinks without temporary leftovers', async (t) => {
    const dir = await directory(t)
    const path = join(dir, 'AGENTS.md')
    const writes = await Promise.allSettled(['one', 'two'].map((s) => writeExclusive(path, s)))
    assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1)
    assert.equal(writes.find((w) => w.status === 'rejected').reason.exit, 5)
    const content = await readFile(path, 'utf8')
    assert.ok(['one', 'two'].includes(content))
    assert.deepEqual(await readdir(dir), ['AGENTS.md'])
    await assert.rejects(readCanvas(dir), { exit: 2 })
    if (process.platform !== 'win32') {
        const target = join(dir, 'canvas.json')
        await writeCanvas(target, fixture)
        await symlink(target, path + '.link')
        await assert.rejects(readCanvas(path + '.link'), { exit: 2 })
        await assert.rejects(writeCanvas(path + '.link', fixture), { exit: 5 })
    }
    assert.equal(await readFile(path, 'utf8'), content)
})

test('serialized pull responses receive the same bounds and duplicate field checks as local files', () => {
    const valid = JSON.stringify(fixture)
    assert.deepEqual(parseCanvas(valid), fixture)
    for (const value of [
        fixture,
        'DO_NOT_ECHO',
        ' '.repeat(65536) + valid,
        '{"no\\u0064es":null,' + valid.slice(1),
        valid.replace('"outputs":{}', '"outputs":{"DO_NOT_ECHO":true},"outputs":{}')
    ]) {
        assert.throws(
            () => parseCanvas(value),
            (error) => {
                assert.equal(error.exit, 2)
                assert.doesNotMatch(error.message, /DO_NOT_ECHO/)
                return true
            }
        )
    }
})

test('raw object validation cannot invoke accessors or hidden serialization hooks', () => {
    for (const key of ['nodes', 'toJSON']) {
        const raw = structuredClone(fixture)
        Object.defineProperty(raw, key, { get: assert.fail })
        assert.throws(() => validateCanvas(raw), { exit: 2 })
    }
    const cyclic = structuredClone(fixture)
    cyclic.nodes[0].data.inputs.extra = cyclic
    assert.throws(() => validateCanvas(cyclic), { exit: 2 })
})

test('credential fragments in edge IDs and replies are rejected even after an underscore', () => {
    for (const value of ['sample_ctu_test_fragment', 'ctu_live_fragment', 'sample_ghp_fragment']) {
        const raw = structuredClone(fixture)
        raw.edges[0].id = value
        assert.throws(() => validateCanvas(raw), { exit: 2 })
        const reply = structuredClone(fixture)
        reply.nodes[1].data.inputs.directReplyMessage = value
        assert.throws(() => validateCanvas(reply), { exit: 2 })
    }
})

test('a numeric-looking property cannot substitute for a missing array entry', () => {
    const raw = structuredClone(fixture)
    raw.nodes['01'] = raw.nodes[1]
    delete raw.nodes[1]
    assert.throws(() => validateCanvas(raw), { code: 'invalid_canvas', message: 'Canvas requires plain JSON.' })
})

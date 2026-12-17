import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../lib/cli.js'
import { template } from '../lib/project/harness.js'

async function fixture(t) {
    const dir = await mkdtemp(join(tmpdir(), 'cuttlely repairs '))
    t.after(() => rm(dir, { force: true, recursive: true }))
    const path = (name) => join(dir, name + '.json')
    const write = (name, value) => writeFile(path(name), JSON.stringify(value))
    const read = async (name) => JSON.parse(await readFile(path(name), 'utf8'))
    async function run(...args) {
        const lines = []
        const exit = await main(['project', ...args, '--output', 'json'], {
            env: {},
            out: (line) => lines.push(line),
            err: (line) => lines.push(line),
            fetch: () => assert.fail('Unexpected network call')
        })
        assert.equal(lines.length, 1)
        const result = JSON.parse(lines[0])
        assert.equal(result.ok, exit === 0)
        return result
    }
    const repair = () => run('repair', path('design'), '--report', path('report'), '--patch', path('edits'), '--out', path('candidate'))
    return { path, write, read, run, repair }
}

test('the packaged guide can repair fallback routing from inspection and validate before writing a new file', async (t) => {
    const { path, write, read, run, repair } = await fixture(t)
    const broken = structuredClone(template)
    broken.nodes[1].data.inputs.defaultSpecialist = 'old-name'
    await write('design', broken)
    const report = await run('inspect', path('design'))
    assert.equal(report.data.valid, false)
    await write('report', report)
    const result = await run('diagnose', path('report'))
    assert.equal(result.data.repairable, true)
    assert.equal(result.data.suggestions[0].code, 'invalid_route')
    const guide = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8')
    const ops = JSON.parse(guide.split('### Diagnose and repair a local copy')[1].split('```json')[1].split('```')[0])
    await write('edits', [ops[0], { ...ops[1], value: 'missing-specialist' }])
    assert.equal((await repair()).error.code, 'invalid_project')
    await assert.rejects(read('candidate'), { code: 'ENOENT' })
    await write('edits', ops)
    assert.equal((await repair()).data.requiresRecheck, true)
    assert.deepEqual(await read('candidate'), template)
    assert.deepEqual(await read('design'), broken)
    assert.equal((await run('validate', path('candidate'))).ok, true)
    assert.equal((await repair()).error.code, 'file_exists')
})

test('failed check allows a guarded local instruction change only on its exact input', async (t) => {
    const { path, write, read, run, repair } = await fixture(t)
    await write('design', template)
    const { baseDigest } = (await run('inspect', path('design'))).data
    const report = {
        ok: false,
        command: 'project check',
        error: { code: 'check_failed' },
        data: {
            baseDigest,
            kind: 'HARNESS',
            status: 'failed',
            total: 2,
            completed: 2,
            passed: 3,
            failed: 1,
            errored: 0,
            failures: [{ caseIndex: 1, code: 'evaluation_failed', repair: 'private message' }]
        }
    }
    await write('report', report)
    const patch = [{ op: 'replace', path: '/nodes/2/data/inputs/instructions', value: 'Give the answer in one sentence.' }]
    await write('edits', patch)
    await write('design', { ...template, description: 'Changed' })
    assert.equal((await repair()).error.code, 'stale_report')
    await assert.rejects(read('candidate'), { code: 'ENOENT' })
    await write('design', template)
    const repaired = await repair()
    assert.equal(repaired.data.requiresRecheck, true)
    assert.doesNotMatch(JSON.stringify(repaired), /private message|one sentence/)
    assert.equal((await read('candidate')).nodes[2].data.inputs.instructions, patch[0].value)
    assert.deepEqual(await read('design'), template)
})

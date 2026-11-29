import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import '../test/legacy-gateway-policy.mjs'
import availability from '../availability.cjs'
import { jobPayload } from '../queue.mjs'
import { rosterFromFlow } from '../sync-from-flow.mjs'
import { saveHarness } from '../store.mjs'

function setEngineEnv(t, entries) {
    for (const [key, value] of Object.entries(entries)) {
        const prior = process.env[key]
        process.env[key] = value
        t.after(() => (prior === undefined ? delete process.env[key] : (process.env[key] = prior)))
    }
}

test('native outage admission proves the current roster, workspace and actual draft; old pinned turns still need the supervisor', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-outage-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    setEngineEnv(t, { CUTTLELY_DATA_DIR: dir, CUTTLELY_AGENT_ENGINE_DEFAULT: '', CUTTLELY_NATIVE_PRIME_TEAMS: ' other , saved ' })
    const canvas = JSON.parse(fs.readFileSync(new URL('../../../samples/harnesses/ops.canvas.json', import.meta.url)))
    const target = { ...canvas, name: 'saved', id: 'original-id', workspaceId: 'owner' }
    const parsed = rosterFromFlow({ ...target, chatflowId: target.id })
    saveHarness(parsed)
    const graph = JSON.parse(canvas.flowData)
    graph.nodes.find((n) => n.data.name === 'harnessSpecialist').data.inputs.enableShell = true
    const unsupported = JSON.stringify(graph)
    const refused = { code: 'RUNTIME_UNAVAILABLE', statusCode: 503, retryAfterSeconds: 5 }
    fs.writeFileSync(path.join(dir, 'hermes-supervisor.json'), JSON.stringify({ state: 'cooldown' }))
    assert.equal(availability.selectAgentEngine('saved'), 'native')
    assert.equal(availability.selectAgentEngine('sa'), 'hermes')
    assert.throws(() => availability.assertRuntimeAvailable(dir), refused)
    assert.throws(() => availability.assertRuntimeAvailable(dir, 'hermes'), refused)
    assert.doesNotThrow(() => availability.assertRuntimeAvailable(dir, 'native'))
    await availability.assertSelectedHarnessAvailable('saved', { workspaceId: 'owner' })
    await assert.rejects(availability.assertSelectedHarnessAvailable('saved', { workspaceId: 'other' }), refused)
    await assert.rejects(availability.assertSelectedHarnessAvailable('other', { record: parsed }), refused)
    // A native draft can run over an unsupported Live canvas and vice versa. The selected
    // canvas still has to supply its own complete, supported roster.
    await availability.assertSelectedHarnessAvailable('saved', {
        canvas: { ...target, flowData: unsupported },
        readFlowData: async () => canvas.flowData
    })
    await assert.rejects(
        availability.assertSelectedHarnessAvailable('saved', { canvas: target, readFlowData: async () => unsupported }),
        refused
    )
    await assert.rejects(
        availability.assertSelectedHarnessAvailable('saved', {
            canvas: { ...target, workspaceId: 'other' },
            readFlowData: async () => canvas.flowData
        }),
        refused
    )
    assert.throws(() => availability.assertSelectedHarnessAvailable('unselected', { canvas: target, readFlowData: assert.fail }), refused)
    fs.writeFileSync(path.join(dir, 'hermes-supervisor.json'), JSON.stringify({ state: 'up' }))
    await availability.assertSelectedHarnessAvailable('saved', { canvas: target, readFlowData: assert.fail })
})

test('package-local native-distribution marker selects the installed engine and refuses pinned bundled jobs independently of health', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-install-flavor-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    setEngineEnv(t, { CUTTLELY_AGENT_ENGINE_DEFAULT: 'native', CUTTLELY_BUNDLED_TEAMS: 'never-selected', CUTTLELY_NATIVE_PRIME_TEAMS: '' })
    const modulePath = path.join(dir, 'availability.cjs')
    const load = createRequire(import.meta.url)
    fs.copyFileSync(new URL('../availability.cjs', import.meta.url), modulePath)
    const isolated = () => {
        delete load.cache[modulePath]
        return load(modulePath)
    }
    fs.writeFileSync(path.join(dir, 'hermes-supervisor.json'), '{"state":"exhausted"}')
    assert.equal(isolated().selectAgentEngine('never-selected'), 'hermes')
    const bundled = isolated()
    assert.equal(bundled.runtimeState(dir), 'exhausted')
    fs.writeFileSync(path.join(dir, 'native-distribution.json'), '{}')
    const clean = isolated()
    assert.equal(clean.selectAgentEngine('never-selected'), 'native')
    assert.equal(clean.runtimeState(dir), 'native')
    assert.throws(() => clean.assertRuntimeAvailable(dir, 'hermes'), { statusCode: 503 })
    fs.unlinkSync(path.join(dir, 'hermes-supervisor.json'))
    assert.throws(() => clean.assertRuntimeAvailable(dir, 'hermes'), { statusCode: 503 })
    assert.doesNotThrow(() => clean.assertRuntimeAvailable(dir, 'native'))
})

test('full installations can default new admissions to native with exact bundled exceptions', (t) => {
    setEngineEnv(t, {
        CUTTLELY_AGENT_ENGINE_DEFAULT: '',
        CUTTLELY_NATIVE_PRIME_TEAMS: 'canary,named-in-both',
        CUTTLELY_BUNDLED_TEAMS: ' old-team , named-in-both '
    })
    const args = { name: 'new-team', input: 'hello', engine: 'hermes' }
    const original = jobPayload(args)
    assert.equal(original.engine, 'hermes')
    assert.equal(availability.selectAgentEngine('canary'), 'native')
    assert.equal(availability.selectAgentEngine('named-in-both'), 'native')
    process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = 'native'
    const promoted = jobPayload(args)
    assert.equal(promoted.engine, 'native')
    assert.equal(original.engine, 'hermes')
    assert.equal(availability.selectAgentEngine('old-team'), 'hermes')
    assert.equal(availability.selectAgentEngine('old-team-other'), 'native')
    assert.equal(availability.selectAgentEngine('named-in-both'), 'hermes')
    assert.equal(availability.selectAgentEngine(''), 'hermes')
    process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = 'unrecognized'
    assert.equal(availability.selectAgentEngine('new-team'), 'hermes')
    assert.equal(availability.selectAgentEngine('canary'), 'native')
    assert.equal(promoted.engine, 'native')
})

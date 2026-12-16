import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

test('project sync exposes exactly the normalized saved roster before profile compilation', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-sync-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    process.env.CUTTLELY_DATA_DIR = dir
    process.env.CUTTLELY_HERMES_HOME = path.join(dir, 'hermes')
    const { syncHarnessFromFlow } = await import('./sync-from-flow.mjs')
    const { readRecord } = await import('./record-files.mjs')
    const flowData = fs.readFileSync(new URL('../cli/lib/templates/harness.json', import.meta.url), 'utf8')
    const args = {
        name: 'sample-team',
        chatflowId: 'sample-id',
        workspaceId: 'sample-workspace',
        flowData,
        caller: { via: 'api_key', apiKeyId: 'sample-key', harnesses: ['sample-team'], harnessIds: { 'sample-team': 'sample-id' } }
    }
    let seen
    const saved = await syncHarnessFromFlow(args, (bytes) => {
        assert.equal(bytes, readRecord('sample-team.json'))
        seen = bytes
    })
    assert.equal(seen, JSON.stringify(saved, null, 2))
    assert.ok(seen)
})

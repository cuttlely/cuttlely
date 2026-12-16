import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { createTestDatabase, skipReason } from '../etl/check/pg-source.mjs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

test('project sync exposes exactly the normalized saved roster before profile compilation', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-sync-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    process.env.CUTTLELY_DATA_DIR = dir
    process.env.CUTTLELY_HERMES_HOME = path.join(dir, 'hermes')
    const { syncHarnessFromFlow } = await import('./sync-from-flow.mjs')
    const { readRecord, writeRecord } = await import('./record-files.mjs')
    const flowData = fs.readFileSync(new URL('../cli/lib/templates/harness.json', import.meta.url), 'utf8')
    const args = {
        createOnly: true,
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
    assert.deepEqual(
        saved.specialists.map((member) => [member.name, member.modules.map((tool) => tool.nodeName)]),
        [
            ['metrics', ['calculator']],
            ['brief', []]
        ]
    )
    await assert.rejects(syncHarnessFromFlow(args), { code: 'name_taken' })
    // A separate process can claim the name after the caller observed no record.
    assert.throws(() => writeRecord('sample-team.json', '{}', null), { code: 'EEXIST' })
    assert.equal(seen, readRecord('sample-team.json'))
})

test('first roster compensation restores encrypted settings and preserves a newer writer', { skip: skipReason }, async (t) => {
    const fixture = await createTestDatabase()
    const { Client } = createRequire(new URL('../server/package.json', import.meta.url))('pg')
    const client = new Client(fixture.connection)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-settings-'))
    const { configureHarnessPostgres } = await import('./side-store-postgres.mjs')
    t.after(async () => {
        configureHarnessPostgres(null)
        await client.end()
        await fixture.cleanup()
        fs.rmSync(dir, { recursive: true, force: true })
    })
    process.env.CUTTLELY_DATA_DIR = dir
    process.env.CUTTLELY_HERMES_HOME = path.join(dir, 'hermes')
    process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomBytes(32).toString('hex')
    await client.connect()
    await client.query('CREATE SCHEMA cuttlely_runtime')
    await client.query('CREATE TABLE cuttlely_runtime.runtime_settings(scope text PRIMARY KEY, payload bytea NOT NULL)')
    configureHarnessPostgres(fixture.connection)
    const { syncHarnessFromFlow } = await import('./sync-from-flow.mjs')
    const flowData = fs.readFileSync(new URL('../cli/lib/templates/harness.json', import.meta.url), 'utf8')
    const original = randomBytes(48)
    const newer = randomBytes(48)
    const rows = async () => (await client.query('SELECT scope,payload FROM cuttlely_runtime.runtime_settings ORDER BY scope')).rows
    const prior = 'profiles/new-team/config.yaml'
    await client.query('INSERT INTO cuttlely_runtime.runtime_settings VALUES ($1,$2)', [prior, original])
    let undo
    await syncHarnessFromFlow(
        {
            name: 'new-team',
            workspaceId: 'sample-workspace',
            chatflowId: 'new-id',
            createOnly: true,
            flowData,
            caller: { via: 'api_key', apiKeyId: 'sample-key', harnesses: ['new-team'], harnessIds: { 'new-team': 'new-id' } }
        },
        (_bytes, restore) => {
            undo = restore
        }
    )
    const written = await rows()
    assert.ok(written.length > 2)
    assert.notDeepEqual(written.find((x) => x.scope === prior).payload, original)
    const other = written.find((x) => x.scope !== prior).scope
    await client.query('UPDATE cuttlely_runtime.runtime_settings SET payload=$2 WHERE scope=$1', [other, newer])
    assert.equal(undo(), false)
    assert.deepEqual(
        new Map((await rows()).map((r) => [r.scope, r.payload])),
        new Map([
            [prior, original],
            [other, newer]
        ])
    )
})

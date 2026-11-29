import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { closeQueueDb, database } from './lock.mjs'
import { beginHarnessRun, finishHarnessRun, getRunResult, newRunId } from './history.mjs'
import { managedFileOwnerTag } from './prediction-files.mjs'
import { collectRunArtifacts, persistRunArtifacts, readRunArtifact, runArtifactPublication } from './run-artifacts.mjs'

test('async artifact references retain exact caller-owned bytes on the configured provider, including a truncated result', async (t) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'run-file-'))
    const env = {
        CUTTLELY_DATA_DIR: base,
        BLOB_STORAGE_PATH: path.join(base, 'blobs'),
        CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
        STORAGE_TYPE: 'local'
    }
    const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
    Object.assign(process.env, env)
    t.after(() => {
        closeQueueDb()
        for (const [k, v] of Object.entries(previous)) {
            if (v === undefined) delete process.env[k]
            else process.env[k] = v
        }
        fs.rmSync(base, { recursive: true, force: true })
    })
    const name = 'reports',
        runId = newRunId(),
        chatId = randomUUID(),
        workspace = randomUUID(),
        nestedFlowCaller = { via: 'api_key', apiKeyId: randomUUID() }
    const rec = beginHarnessRun({ id: runId, name, chatId, input: 'Report', source: 'api', apiKeyId: nestedFlowCaller.apiKeyId })
    const publication = runArtifactPublication({ chatflowId: randomUUID(), createdAt: 'creation' })
    const args = { name, chatId, runId, flowOptions: { orgId: randomUUID(), workspaceId: workspace, nestedFlowCaller } }
    const bytes = Buffer.from('area,count\nNorth,27\n')
    const item = { type: 'csv', mime: 'text/csv', name: 'report.csv', bytes: bytes.length, base64: bytes.toString('base64') }
    const result = { text: 'a'.repeat(2 ** 20), artifacts: [item], agents: [], sources: [], trace: { route: {} } }
    await persistRunArtifacts(args, result, () => publication)
    finishHarnessRun(rec, { result, saveResult: true })
    const retained = getRunResult(name, runId)
    assert.equal(retained.truncated, true)
    assert.equal(retained.artifacts.length, 1)
    assert.equal(retained.artifacts[0].base64, undefined)
    const owner = await managedFileOwnerTag(nestedFlowCaller, workspace, chatId)
    const read = { name, runId, index: '0', workspace, publication, owner, item: retained.artifacts[0] }
    assert.deepEqual((await readRunArtifact(read)).bytes, bytes)
    for (const wrong of [
        { workspace: randomUUID() },
        { publication: 'changed' },
        { owner: 'someone' },
        { index: '1' },
        { index: '00' },
        { item }
    ])
        assert.equal(await readRunArtifact({ ...read, ...wrong }), null)
    const db = database()
    const stored = db.prepare('SELECT * FROM run_artifact_batches WHERE run_id=?').get(runId)
    const folder = path.join(env.BLOB_STORAGE_PATH, stored.org_id, 'harness-run-files', runId, stored.batch)
    assert.ok(fs.existsSync(path.join(folder, '0')))
    await collectRunArtifacts()
    assert.ok(fs.existsSync(path.join(folder, '0')))
    await assert.rejects(
        persistRunArtifacts(args, { artifacts: [item] }, () => publication),
        { code: 'artifact_storage' }
    )
    assert.equal(db.prepare('SELECT count(*) AS count FROM run_artifact_batches WHERE run_id=?').get(runId).count, 1)
    db.prepare("UPDATE run_history SET status='completed_with_errors' WHERE id=?").run(runId)
    assert.deepEqual((await readRunArtifact(read)).bytes, bytes)
    await collectRunArtifacts(Date.now() + 2 * 86400000)
    assert.ok(fs.existsSync(path.join(folder, '0')))
    const originalBody = db.prepare('SELECT result_json FROM run_results WHERE run_id=?').get(runId).result_json
    // v1.7.15 strips base64 but retains per-artifact metadata when an older API saves the job again.
    const previousSerializer = {
        text: 'old waiter',
        agents: [],
        sources: [],
        artifacts: result.artifacts.map((item) => ({ ...item, base64: undefined })),
        report: null
    }
    db.prepare('UPDATE run_results SET result_json=? WHERE run_id=?').run(JSON.stringify(previousSerializer), runId)
    assert.deepEqual((await readRunArtifact(read)).bytes, bytes)
    const stale = JSON.parse(originalBody)
    stale.artifacts[0].runFileReceipt = randomUUID()
    db.prepare('UPDATE run_results SET result_json=? WHERE run_id=?').run(JSON.stringify(stale), runId)
    assert.equal(await readRunArtifact(read), null)
    db.prepare('UPDATE run_results SET result_json=? WHERE run_id=?').run(originalBody, runId)
    db.prepare('DELETE FROM run_history WHERE id=?').run(runId)
    await collectRunArtifacts()
    assert.equal(fs.existsSync(path.join(folder, '0')), false)
    assert.equal(db.prepare('SELECT batch FROM run_artifact_batches WHERE run_id=?').get(runId), undefined)
    // Simulate a replacement/older caller having finished without publishing the first worker's batch.
    for (const state of ['writing', 'ready']) {
        const abandoned = { ...args, runId: newRunId() }
        const history = beginHarnessRun({ id: abandoned.runId, name, chatId, source: 'api', input: 'two attempts' })
        const payload = { text: 'rendered', artifacts: [item] }
        await persistRunArtifacts(abandoned, payload, () => publication)
        db.prepare('UPDATE run_artifact_batches SET state=? WHERE run_id=?').run(state, abandoned.runId)
        finishHarnessRun(history, { result: { text: 'legacy success', artifacts: [] }, saveResult: true })
        assert.equal(await readRunArtifact({ ...read, runId: abandoned.runId, item: payload.artifacts[0] }), null)
        await collectRunArtifacts(Date.now() + 2 * 86400000)
        assert.equal(db.prepare('SELECT batch FROM run_artifact_batches WHERE run_id=?').get(abandoned.runId), undefined)
    }
    const clean = { name, chatId, flowOptions: args.flowOptions }
    const plain = { artifacts: [{ ...item }] }
    await persistRunArtifacts(clean, plain, () => publication)
    assert.equal(plain.artifacts[0].downloadUrl, undefined)
    const revoked = { ...args, runId: newRunId() }
    let checks = 0
    await assert.rejects(
        persistRunArtifacts(revoked, { artifacts: [item] }, () => (++checks < 4 ? publication : 'replacement')),
        { code: 'harness_changed' }
    )
    assert.equal(db.prepare('SELECT batch FROM run_artifact_batches WHERE run_id=?').get(revoked.runId), undefined)
    await assert.rejects(
        persistRunArtifacts(args, { artifacts: [{ ...item, type: 'pdf' }] }, () => publication),
        { code: 'artifact_storage' }
    )
})

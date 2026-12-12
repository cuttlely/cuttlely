// Exercise the real adapter boundary. Inject a process loss on the provider side of the call,
// without relying on engine fault hooks. No external stores or credentials.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { api, check, flowFor, root, WS } from './lib.mjs'
import { CrashSignal } from '../faults.mjs'
import { createFake, shapeFor } from '../store-adapter.mjs'
import { stmt } from '../db.mjs'

async function exercise(provider, point) {
    const id = `sweep-${provider}-${point}`
    const file = path.join(root, id + '.csv')
    const kept = 'sku,name,notes\nK,kept,keep this vector\n'
    fs.writeFileSync(file, kept + 'D,stale,remove this vector\n')
    const flowData = flowFor(file, id)
    const pine = provider === 'pinecone'
    const inputs = pine ? { pineconeIndex: 'test-index', pineconeNamespace: id } : { collectionName: id }
    flowData.nodes[3].data = { name: provider, label: provider, category: 'Vector Stores', inputs, credential: 'fixture' }
    const client = createFake(shapeFor(provider))
    if (pine) client.namespace = id
    const method = pine ? 'deleteMany' : 'delete'
    const remove = client[method].bind(client)
    let interrupt = false
    client[method] = async (arg) => {
        if (!interrupt) return remove(arg)
        interrupt = false
        if (point === 'after') await remove(arg)
        throw new CrashSignal('provider delete ' + point)
    }
    api.configureRunner({ contextFor: () => ({ storeClients: { [provider]: client }, storeCountSettle: { windowMs: 0 } }) })
    const version = await api.recordVersion({ workspaceId: WS, id, name: id, flowData })
    assert.deepEqual(version.problems, [])
    const start = async () => {
        const run = await api.startRun(id, { mode: 'incremental', settings: { maxRetries: 0 } })
        await api.waitForIdle()
        return api.runDetail(run.id)
    }
    const first = await start()
    assert.equal(first.status, 'succeeded', first.error)
    assert.equal(client.rows.size, 2)
    const keepId = [...client.rows].find(([, row]) => row.text.includes('keep this vector'))[0]
    fs.writeFileSync(file, kept)
    interrupt = true
    const held = await start()
    assert.equal(held.status, 'running', held.error)
    assert.equal(held.checkpoint.phase, 'sweep')
    assert.equal(client.rows.size, point === 'after' ? 1 : 2)
    if (point === 'lost-active') client.rows.delete(keepId)
    assert.ok((await api.resumeInterruptedRuns()).includes(held.id))
    await api.waitForIdle()
    let resumed = await api.runDetail(held.id)
    // Older checkpoints have no saved batch. A count mismatch must stop safely and a deliberate
    // retry must converge. Once the batch is journaled, require automatic recovery and exact accounting.
    const legacy = pine && point === 'after' && !held.checkpoint.pendingDeleteIds
    if (legacy && resumed.status === 'failed') {
        assert.match(resumed.error, /store_count_mismatch/)
        assert.deepEqual([...client.rows.keys()], [keepId])
        await api.resumeRun(held.id)
        await api.waitForIdle()
        resumed = await api.runDetail(held.id)
    }
    if (point === 'lost-active') {
        assert.equal(resumed.status, 'failed')
        assert.match(resumed.error, /store_count_mismatch/)
        assert.equal(resumed.counters.deleted, 0)
        assert.equal(client.rows.size, 1)
    } else {
        assert.equal(resumed.status, 'succeeded', resumed.error)
        assert.equal(resumed.counters.deleted, legacy && resumed.attempt > 1 ? 0 : 1)
        assert.deepEqual([...client.rows.keys()], [keepId])
        assert.deepEqual(
            stmt('SELECT chunk_id FROM records WHERE pipeline_id = ?')
                .all(id)
                .map((row) => row.chunk_id),
            [keepId]
        )
    }
    check(`recovery at provider delete (${id})`, true)
}

try {
    await exercise('chroma', 'before')
    await exercise('chroma', 'after')
    await exercise('pinecone', 'before')
    await exercise('pinecone', 'after')
    await exercise('pinecone', 'lost-active')
} finally {
    api.configureRunner({ contextFor: () => ({}) })
}

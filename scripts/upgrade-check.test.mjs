import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import {
    DEFAULT_FIXTURE,
    compareFlow,
    compareNames,
    compareVersions,
    fixtureProblems,
    harnessMigrationProblems,
    SEEDED_DRAFT_COLLECTION,
    SEEDED_LIVE_COLLECTION,
    pipelineMigrationProblems,
    seededPipelineUpgradeProblems,
    upgradePipelineCanvas,
    keyAliasEnv,
    nodeCount,
    readFixture,
    versionList
} from './upgrade-check.mjs'

test('key alias modes set the existing name, the product name, both, or a mismatch', () => {
    const key = 'fixture-key'
    assert.deepEqual(keyAliasEnv('file', key), {})
    assert.deepEqual(keyAliasEnv('existing', key), { FLOWISE_SECRETKEY_OVERWRITE: key })
    assert.deepEqual(keyAliasEnv('new', key), { CUTTLELY_SECRETKEY_OVERWRITE: key })
    const both = keyAliasEnv('both', key)
    assert.equal(both.FLOWISE_SECRETKEY_OVERWRITE, key)
    assert.equal(both.CUTTLELY_SECRETKEY_OVERWRITE, key)
    const conflict = keyAliasEnv('conflict', key)
    assert.notEqual(conflict.FLOWISE_SECRETKEY_OVERWRITE, conflict.CUTTLELY_SECRETKEY_OVERWRITE)
    assert.equal(conflict.FLOWISE_SECRETKEY_OVERWRITE, key)
})

test('the bundled fixture is complete and laid out like the Docker volume', () => {
    const { meta, archive } = readFixture(DEFAULT_FIXTURE)
    assert.deepEqual(fixtureProblems(meta), [])
    const types = meta.expected.flows.map((f) => f.type).sort()
    assert.deepEqual(types, ['AGENTFLOW', 'CHATFLOW', 'HARNESS'])
    assert.ok(
        meta.expected.flows.some((f) => f.predict && f.versions.length >= 2),
        'a chatflow with at least two versions that the check can predict on'
    )
    assert.ok(meta.expected.harnesses[0].specialists.length >= 2)
    assert.equal(meta.expected.credentials[0].name, 'Bakery OpenAI')
    const list = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8' })
    assert.equal(list.status, 0, list.stderr)
    for (const entry of [
        './data/database.sqlite',
        './data/encryption.key',
        './versions/.git/HEAD',
        `./harnesses/${meta.expected.harnesses[0].name}.json`
    ]) {
        assert.ok(list.stdout.split('\n').includes(entry), entry)
    }
    assert.ok(!list.stdout.includes('database.sqlite-wal'), 'the database is checkpointed')
})

test('fixtureProblems names what is missing', () => {
    assert.deepEqual(fixtureProblems({}).length > 0, true)
    const ok = {
        baseline: { commit: 'abcdef1' },
        account: { email: 'a@example.com', password: 'x' },
        expected: { flows: [{ id: '1', name: 'n', type: 'CHATFLOW', versions: [] }], credentials: [{ id: 'c', name: 'C' }], harnesses: [] }
    }
    assert.deepEqual(fixtureProblems(ok), [])
    assert.match(fixtureProblems({ ...ok, expected: { ...ok.expected, flows: [] } }).join(), /flows is empty/)
})

test('comparisons report a lost flow, a renamed flow, lost cards, lost versions and lost names', () => {
    const flow = { id: '1', name: 'Bakery helper', type: 'CHATFLOW', nodes: 3, versions: ['a', 'b'] }
    const flowData = JSON.stringify({ nodes: [{}, {}, {}], edges: [] })
    assert.deepEqual(compareFlow(flow, { name: 'Bakery helper', type: 'CHATFLOW', flowData }), [])
    assert.match(compareFlow(flow, null)[0], /is gone/)
    assert.match(compareFlow(flow, { name: 'Other', type: 'CHATFLOW', flowData }).join(), /is named Other/)
    assert.match(compareFlow(flow, { name: 'Bakery helper', type: 'CHATFLOW', flowData: '{"nodes":[]}' }).join(), /0 cards, expected 3/)
    assert.deepEqual(compareVersions(flow, [{ sha: 'a' }, { sha: 'b' }, { sha: 'c' }]), [])
    assert.match(compareVersions(flow, [{ sha: 'a' }]).join(), /lost 1 of 2/)
    assert.deepEqual(compareNames('credential', ['A', 'B'], ['B', 'A', 'C']), [])
    assert.deepEqual(compareNames('credential', ['A', 'B'], ['B']), ['credential A is gone'])
    assert.equal(nodeCount('not json'), null)
    assert.deepEqual(versionList({ json: { versions: [{ sha: 'x' }] } }), [{ sha: 'x' }])
    assert.deepEqual(versionList({ json: [{ sha: 'y' }] }), [{ sha: 'y' }])
    assert.deepEqual(versionList({ json: null }), [])
})

test('a 1.0.2 harness stays Live version 1 until the first edit creates a draft', () => {
    const live = '{"nodes":[{"data":{"name":"harnessChief"}}],"edges":[]}'
    const sha = '3973d3913ec88133cd769a7a049ef2715690655b'
    const roster = { chief: { instructions: 'Route the bakery.' }, specialists: [{ name: 'baker' }, { name: 'orders' }] }
    const ok = harnessMigrationProblems({
        status: { mode: 'draft', draft: null },
        history: { liveSha: sha, versions: [{ sha }] },
        liveBefore: live,
        liveAfter: live,
        rosterBefore: roster,
        rosterAfter: { ...roster, specialists: [{ name: 'baker' }, { name: 'orders' }] },
        draft: { draft: { flowData: `${live} draft` } }
    })
    assert.deepEqual(ok, [])
    const edited = harnessMigrationProblems({
        status: { mode: 'draft', draft: null },
        history: { liveSha: sha, versions: [{ sha }] },
        liveBefore: live,
        liveAfter: '{"nodes":[],"edges":[]}',
        rosterBefore: roster,
        rosterAfter: { chief: { instructions: 'changed' }, specialists: [{ name: 'baker' }] },
        draft: { draft: null }
    })
    assert.match(edited.join('\n'), /not Live version 1|changed the Live canvas|changed the roster|did not create a draft/)
    assert.match(edited.join('\n'), /changed the Live canvas/)
    assert.match(edited.join('\n'), /changed the roster/)
    assert.match(edited.join('\n'), /did not create a draft/)
})

test('a pipeline stays Live version 1 until the first edit creates a draft', () => {
    const live = '{"nodes":[{"data":{"name":"etlFileSource","inputs":{"paths":"/data/catalog.csv"}}}],"edges":[]}'
    const sha = 'a'.repeat(40)
    const ok = pipelineMigrationProblems({
        status: { mode: 'draft', draft: null },
        history: { liveSha: sha, versions: [{ sha }] },
        liveBefore: live,
        liveAfter: live,
        servedBefore: 1,
        servedAfter: 1,
        draft: { draft: { flowData: `${live} draft` } }
    })
    assert.deepEqual(ok, [])
    const missingRow = pipelineMigrationProblems({
        status: { mode: 'draft', draft: null },
        history: { liveSha: sha, versions: [{ sha }] },
        liveBefore: live,
        liveAfter: live,
        servedBefore: null,
        servedAfter: null,
        draft: { draft: { flowData: `${live} draft` } }
    })
    assert.deepEqual(missingRow, [])
    const edited = pipelineMigrationProblems({
        status: { mode: 'live', draft: { flowData: 'x' } },
        history: { liveSha: 'nope', versions: [] },
        liveBefore: live,
        liveAfter: '{"nodes":[],"edges":[]}',
        servedBefore: 1,
        servedAfter: 2,
        draft: { draft: null }
    })
    assert.match(edited.join('\n'), /not Live with no draft/)
    assert.match(edited.join('\n'), /not Live version 1/)
    assert.match(edited.join('\n'), /changed the Live canvas/)
    assert.match(edited.join('\n'), /changed the pipeline runs serve/)
    assert.match(edited.join('\n'), /did not create a draft/)
})

test('a seeded pipeline stays Live until Publish, and a run keeps reading it', () => {
    const live = upgradePipelineCanvas('/tmp/catalog.csv', SEEDED_LIVE_COLLECTION)
    const draft = upgradePipelineCanvas('/tmp/catalog.csv', SEEDED_DRAFT_COLLECTION)
    const ok = seededPipelineUpgradeProblems({
        statusBefore: { mode: 'draft', draft: null },
        liveBefore: live,
        liveAfterEdit: live,
        servedBefore: 1,
        servedAfterEdit: 1,
        runBefore: live,
        runAfterEdit: live,
        draft: { draft: { flowData: draft } },
        runAfterPublish: draft
    })
    assert.deepEqual(ok, [])
    const edited = seededPipelineUpgradeProblems({
        statusBefore: { mode: 'live', draft: { flowData: 'x' } },
        liveBefore: live,
        liveAfterEdit: draft,
        servedBefore: 1,
        servedAfterEdit: 2,
        runBefore: 'other',
        runAfterEdit: draft,
        draft: { draft: null },
        runAfterPublish: live
    })
    assert.match(edited.join('\n'), /not Live with no draft/)
    assert.match(edited.join('\n'), /changed the Live canvas/)
    assert.match(edited.join('\n'), /changed the pipeline runs serve/)
    assert.match(edited.join('\n'), /did not create a draft/)
    assert.match(edited.join('\n'), /did not read the Live pipeline/)
    assert.match(edited.join('\n'), /did not keep reading the Live pipeline/)
    assert.match(edited.join('\n'), /did not read the published draft/)
})

test('a disposable boot binds its own gateway even when the inherited gateway port is occupied', async () => {
    const fs = await import('node:fs')
    const os = await import('node:os')
    const path = await import('node:path')
    const net = await import('node:net')
    const { startServer, freePort } = await import('./upgrade-check.mjs')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-gateway-'))
    const occupied = net.createServer()
    await new Promise((resolve, reject) => {
        occupied.once('error', reject)
        occupied.listen(0, '127.0.0.1', resolve)
    })
    let server
    try {
        const bin = path.join(root, 'packages', 'server', 'bin')
        fs.mkdirSync(bin, { recursive: true })
        // The child really binds the selected port. Without fixture isolation it exits EADDRINUSE.
        fs.writeFileSync(
            path.join(bin, 'run'),
            `const net=require('node:net');const s=net.createServer();s.listen(Number(process.env.CUTTLELY_HARNESS_GATEWAY_PORT),'127.0.0.1',()=>console.log('fixture gateway ready'));`
        )
        const appPort = occupied.address().port
        let allocations = 0
        server = await startServer(
            root,
            { PATH: process.env.PATH, PORT: String(appPort), CUTTLELY_HARNESS_GATEWAY_PORT: String(appPort) },
            {
                allocatePort: () => (++allocations === 1 ? Promise.resolve(appPort) : freePort())
            }
        )
        assert.equal(allocations, 2)
        const deadline = performance.now() + 5000
        while (!server.logs.join('').includes('fixture gateway ready') && server.child.exitCode === null && performance.now() < deadline)
            await new Promise((resolve) => setTimeout(resolve, 20))
        assert.equal(server.child.exitCode, null, server.logs.join(''))
        assert.match(server.logs.join(''), /fixture gateway ready/)
        assert.equal(occupied.listening, true)
    } finally {
        if (server) await server.stop()
        await new Promise((resolve) => occupied.close(resolve))
        fs.rmSync(root, { recursive: true, force: true })
    }
})

test('a terminated fixture cannot claim another listener as ready', { skip: process.platform === 'win32' }, async () => {
    const { spawn } = await import('node:child_process')
    const { once } = await import('node:events')
    const { createServer } = await import('node:http')
    const { waitForPing } = await import('./upgrade-check.mjs')
    const replacement = createServer((_request, res) => res.end('pong'))
    replacement.listen(0, '127.0.0.1')
    await once(replacement, 'listening')
    try {
        const child = spawn(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"], { stdio: 'ignore' })
        await once(child, 'exit')
        assert.equal(child.exitCode, null)
        assert.equal(child.signalCode, 'SIGTERM')
        await assert.rejects(
            waitForPing('http://127.0.0.1:' + replacement.address().port, { child, logs: [] }),
            /exited SIGTERM before ping/
        )
    } finally {
        await new Promise((resolve) => replacement.close(resolve))
    }
})

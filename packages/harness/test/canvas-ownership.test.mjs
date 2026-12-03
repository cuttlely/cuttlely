import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { inspectExport } from '../../../scripts/kraken-preflight.mjs'
import { stageRecord, restoreRecord, removeRecord } from '../record-files.mjs'
import { getHarness, saveHarness } from '../store.mjs'
import { rosterForCanvasRun, rosterFromFlow } from '../sync-from-flow.mjs'
import { ownedDraftSource, publishedCanvasSource, runCanvasIdentity } from '../canvas-ownership.mjs'
import { specialistProfileName, specialistWorkspace, tryIdForFlow } from '../profile.mjs'
import { nativeCompatibilityGaps, nativeRolePin } from '../runtime/native-prime.mjs'
const sample = JSON.parse(fs.readFileSync(new URL('../../../samples/harnesses/calculator.canvas.json', import.meta.url)))
test('only the selected Live graph can use a matched published host identity; restore keeps it and replacement invalidates it', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-canvas-'))
    const old = process.env.CUTTLELY_DATA_DIR
    process.env.CUTTLELY_DATA_DIR = root
    t.after(() => {
        if (old === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = old
        fs.rmSync(root, { recursive: true, force: true })
    })
    const input = { name: 'qa-inventory', workspaceId: 'business', chatflowId: 'canvas-id', flowData: JSON.parse(sample.flowData) }
    const base = rosterFromFlow(input, { inheritSavedFields: false })
    base.specialists[0].shell = true
    const saved = saveHarness(base)
    const tryOwner = 'user:operator'
    const selected = rosterForCanvasRun(input, { published: true, tryOwner })
    assert.equal(selected.tryId, tryIdForFlow(input.chatflowId, tryOwner))
    assert.equal(selected.specialists[0].shell, false)
    assert.deepEqual(nativeCompatibilityGaps(selected), [])
    assert.equal(publishedCanvasSource(selected).createdAt, saved.createdAt)
    assert.equal(publishedCanvasSource(selected, { livePrediction: true }), undefined)
    const live = rosterForCanvasRun(input, { published: true, tryOwner, livePrediction: true })
    assert.equal(publishedCanvasSource(live, { livePrediction: true }).createdAt, saved.createdAt)
    assert.equal(publishedCanvasSource(JSON.parse(JSON.stringify(live)), { livePrediction: true }), undefined)
    const draft = rosterForCanvasRun({ ...input, createdAt: saved.createdAt }, { published: false, tryOwner })
    assert.equal(publishedCanvasSource(draft), undefined)
    assert.deepEqual(runCanvasIdentity(draft), { id: input.chatflowId, edition: 'draft' })
    assert.deepEqual(runCanvasIdentity(selected), { id: input.chatflowId, edition: 'live' })
    assert.deepEqual(runCanvasIdentity(saved), { id: input.chatflowId, edition: 'live' })
    assert.equal(runCanvasIdentity({ name: 'without-canvas' }), undefined)
    assert.equal(publishedCanvasSource(JSON.parse(JSON.stringify(selected))), undefined)
    assert.throws(() => rosterForCanvasRun({ ...input, workspaceId: 'other' }, { published: true, tryOwner }), { code: 'wrong_workspace' })
    assert.throws(() => rosterForCanvasRun({ ...input, chatflowId: 'other' }, { published: true, tryOwner }), { code: 'wrong_workspace' })
    const mixed = structuredClone(input)
    mixed.flowData.nodes.find((n) => n.data.name === 'harnessSpecialist').data.inputs.enableCodeExecution = true
    const draftAuthority = {
        owner: tryOwner,
        workspaceId: input.workspaceId,
        chatflowId: input.chatflowId,
        revision: 'fixture-revision',
        recheck: async () => {}
    }
    const own = rosterForCanvasRun(mixed, { published: false, tryOwner, draftAuthority })
    assert.equal(ownedDraftSource(own)?.recheck, draftAuthority.recheck)
    assert.equal(own.credentials, undefined)
    assert.equal(publishedCanvasSource(own), undefined)
    assert.match(nativeRolePin(own), /^[a-f0-9]{64}$/)
    assert.equal(nativeRolePin(JSON.parse(JSON.stringify(own))), null)
    for (const changed of [{ owner: 'user:other' }, { workspaceId: 'another' }, { chatflowId: 'another' }, { recheck: true }]) {
        const refused = rosterForCanvasRun(mixed, { published: false, tryOwner, draftAuthority: { ...draftAuthority, ...changed } })
        assert.equal(ownedDraftSource(refused), undefined)
        assert.equal(nativeRolePin(refused), null)
    }
    stageRecord(input.name, saved)
    assert.throws(() => publishedCanvasSource(selected), { code: 'harness_changed' })
    restoreRecord(input.name)
    assert.deepEqual(getHarness(input.name), JSON.parse(JSON.stringify(saved)))
    assert.equal(publishedCanvasSource(selected).createdAt, saved.createdAt)
    removeRecord(input.name + '.json')
    saveHarness({ ...base, chatflowId: 'replacement' })
    assert.throws(() => publishedCanvasSource(selected), { code: 'harness_changed' })
    assert.throws(() => rosterForCanvasRun(input, { published: true, tryOwner }), { code: 'wrong_workspace' })
})
test('offline preflight identifies matching legacy files while a forged export generation never grants installed playbook access', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-canvas-'))
    const old = process.env.CUTTLELY_DATA_DIR
    process.env.CUTTLELY_DATA_DIR = root
    t.after(() => {
        if (old === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = old
        fs.rmSync(root, { recursive: true, force: true })
    })
    const name = 'qa-stock-desk',
        graph = JSON.parse(sample.flowData),
        role = graph.nodes.find((n) => n.data.name === 'harnessSpecialist')
    role.data.inputs.playbooks = [{ name: 'handbook', content: 'Read references/confidential.md.' }]
    const exported = {
        name,
        type: 'HARNESS',
        workspaceId: 'business',
        id: 'canvas',
        createdAt: 'forged',
        tryId: '5555555555555555',
        flowData: graph
    }
    let report = inspectExport(exported)[0]
    assert.equal(report.status, 'needs-installation-check')
    assert.equal(report.gaps.length, 0)
    assert.ok(report.installationChecks[0].capabilities.some((x) => x.includes('generation')))
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/kraken-preflight.mjs', import.meta.url)), '-'], {
        input: JSON.stringify(exported),
        encoding: 'utf8'
    })
    assert.equal(cli.status, 3)
    assert.deepEqual(JSON.parse(cli.stdout).teams, [report])
    assert.ok(report.installationChecks[0].capabilities.some((item) => item.includes('immutable playbook companion')))
    const authored = role.data.inputs.playbooks[0]
    const original = authored.content
    for (const [content, capability] of [
        ['You must execute scripts/private-command.py.', 'playbook requires execution of an unsupported operator dependency'],
        ['Read scripts/private-command.py.', 'unsupported playbook companion file'],
        ['Run steps/readme.md.', 'playbook requires execution of an unsupported operator dependency'],
        ['Execute [a file](references/script.txt).', 'playbook requires execution of an unsupported operator dependency'],
        ['You must invoke `script.txt`.', 'playbook requires execution of an unsupported operator dependency'],
        ['This is not optional, run scripts/private-command.py.', 'playbook requires execution of an unsupported operator dependency'],
        [
            'Run [the helper][tool].\n\n[tool]: scripts/private-command.py',
            'playbook requires execution of an unsupported operator dependency'
        ]
    ]) {
        authored.content = content
        const blocked = inspectExport(exported)[0]
        assert.equal(blocked.status, 'requires-bundled-runtime')
        assert.ok(blocked.gaps[0].capabilities.includes(capability))
        assert.doesNotMatch(JSON.stringify(blocked), /private-command/)
    }
    for (const content of [
        'The old instructions mentioned scripts/private-command.py.',
        'Run the inventory reconciliation.',
        'Example: Run steps/readme.md.',
        'You may invoke script.txt if helpful.',
        'For example: run scripts/private-command.py.',
        'If desired, run [the optional helper](scripts/private-command.py).',
        'Optionally, run `scripts/private-command.py`.',
        'Example: `Run scripts/private-command.py.`',
        '> Example: run scripts/private-command.py.',
        '```text\nRun scripts/private-command.py.\n```'
    ]) {
        authored.content = content
        const literal = inspectExport(exported)[0]
        assert.equal(literal.status, 'needs-installation-check')
        assert.deepEqual(literal.gaps, [])
        assert.equal(literal.installationChecks[0].capabilities.length, 1)
    }
    authored.content = original
    role.data.inputs.enableFileAccess = true
    const home = specialistWorkspace(specialistProfileName(name, 'math'))
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(path.join(home, 'private-name.csv'), 'PRIVATE-CONTENT')
    report = inspectExport(exported)[0]
    assert.ok(report.installationChecks[0].capabilities.includes('matching local workspace files need owner-scoped upload'))
    assert.doesNotMatch(JSON.stringify(report), /confidential|PRIVATE|private-name|forged/)
    assert.ok(
        !inspectExport({ ...exported, name: 'Other Display Name' })[0].installationChecks[0].capabilities.includes(
            'matching local workspace files need owner-scoped upload'
        )
    )
    role.data.inputs.enableShell = true
    report = inspectExport(exported)[0]
    assert.equal(report.status, 'requires-bundled-runtime')
    assert.ok(report.gaps[0].capabilities.includes('shell'))
})

test('operator executor inventory isolates named profiles, redacts destinations and preserves strict export gaps', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'executor-audit-'))
    const original = { ...process.env }
    Object.assign(process.env, { CUTTLELY_DATA_DIR: root, CUTTLELY_HERMES_HOME: path.join(root, 'runtime'), TERMINAL_ENV: 'ssh' })
    t.after(() => {
        for (const key of ['CUTTLELY_DATA_DIR', 'CUTTLELY_HERMES_HOME', 'TERMINAL_ENV'])
            if (original[key] === undefined) delete process.env[key]
            else process.env[key] = original[key]
        fs.rmSync(root, { recursive: true, force: true })
    })
    const { inspectInstalledExecutors } = await import('../../../scripts/kraken-preflight.mjs')
    const name = 'executor-qa'
    const exported = JSON.parse(fs.readFileSync(new URL('../../../samples/harnesses/upload.canvas.json', import.meta.url)))
    const roster = rosterFromFlow({ name, flowData: JSON.parse(exported.flowData) }, { inheritSavedFields: false })
    saveHarness(roster)
    const python = path.join(process.env.CUTTLELY_HERMES_HOME, 'profiles', specialistProfileName(name, 'python'))
    const shell = path.join(process.env.CUTTLELY_HERMES_HOME, 'profiles', specialistProfileName(name, 'shell'))
    const backends = async () =>
        Object.fromEntries((await inspectInstalledExecutors(name)).specialists.map((row) => [row.specialist, row.backend]))
    assert.deepEqual(await backends(), { python: 'unverified', shell: 'unverified' })
    for (const folder of [python, shell]) fs.mkdirSync(folder, { recursive: true })
    assert.deepEqual(await backends(), { python: 'local', shell: 'local' }) // Ambient SSH is outside the named gateway scope.
    fs.writeFileSync(
        path.join(shell, '.env'),
        'TERMINAL_ENV=local\nexport TERMINAL_ENV = "ssh" # selected\nTERMINAL_SSH_HOST=private-example\n'
    )
    fs.writeFileSync(path.join(python, '.env'), 'TERMINAL_ENV=ssh\n')
    fs.writeFileSync(path.join(python, 'config.yaml'), 'terminal:\n  backend: docker\n  docker_image: private-image\n')
    assert.deepEqual(await backends(), { python: 'docker', shell: 'ssh' })
    const report = inspectExport({ ...exported, name })[0]
    assert.equal(report.status, 'requires-bundled-runtime')
    assert.deepEqual(
        report.gaps.map((r) => r.capabilities),
        [['code execution'], ['shell']]
    )
    assert(report.installationChecks.every((r) => r.capabilities.some((c) => c.includes('--installed-executors'))))
    assert.doesNotMatch(JSON.stringify(report), /private-example|private-image|"ssh"|"docker"/)
    const cli = spawnSync(
        process.execPath,
        [fileURLToPath(new URL('../../../scripts/kraken-preflight.mjs', import.meta.url)), '--installed-executors', name],
        { encoding: 'utf8' }
    )
    assert.equal(cli.status, 3)
    assert.deepEqual(JSON.parse(cli.stdout), await inspectInstalledExecutors(name))
    assert.doesNotMatch(cli.stdout, /private-example|private-image/)
    for (const dialect of ['mysql', 'mariadb']) {
        const cliFile = fileURLToPath(new URL('../../../scripts/kraken-preflight.mjs', import.meta.url))
        const options = { encoding: 'utf8', env: { ...process.env, DATABASE_TYPE: dialect } }
        const executors = spawnSync(process.execPath, [cliFile, '--installed-executors', name], options)
        assert.equal(executors.status, 3)
        assert.deepEqual(JSON.parse(executors.stdout), JSON.parse(cli.stdout))
        const search = spawnSync(process.execPath, [cliFile, '--installed-search', name], options)
        assert.equal(search.status, 2)
        assert.equal(search.stdout, '')
        assert.match(search.stderr, /supports SQLite and PostgreSQL application databases/)
    }
    fs.writeFileSync(path.join(shell, '.env'), 'TERMINAL_ENV=unknown-private-setting\n')
    fs.writeFileSync(path.join(python, 'config.yaml'), 'terminal: [invalid\n')
    assert.deepEqual(await backends(), { python: 'unverified', shell: 'unverified' })
    assert.doesNotMatch(JSON.stringify(await inspectInstalledExecutors(name)), /unknown-private-setting/)
    fs.writeFileSync(path.join(python, 'config.yaml'), 'terminal: {backend: local}\n')
    fs.unlinkSync(path.join(shell, '.env'))
    fs.symlinkSync(path.join(python, 'config.yaml'), path.join(shell, '.env'))
    assert.deepEqual(await backends(), { python: 'local', shell: 'unverified' })
    assert.ok(fs.lstatSync(path.join(shell, '.env')).isSymbolicLink())
    fs.unlinkSync(path.join(shell, '.env'))
    fs.writeFileSync(path.join(shell, '.env'), 'TERMINAL_ENV=ssh\n' + 'a'.repeat(2 * 1024 ** 2))
    assert.deepEqual(await backends(), { python: 'local', shell: 'unverified' })
    fs.unlinkSync(path.join(shell, '.env'))
    assert.equal((await inspectInstalledExecutors(name)).status, 'no-nonlocal-executor-observed')
    await assert.rejects(inspectInstalledExecutors('../../unrelated'))
    await assert.rejects(inspectInstalledExecutors('not-installed'))
})

test('installed search CLI verifies the live card and owning workspace, preserves strict sibling grants and ignores drafts', async (t) => {
    const { DatabaseSync } = await import('node:sqlite')
    const { randomUUID } = await import('node:crypto')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-search-'))
    const old = process.env.CUTTLELY_DATA_DIR
    process.env.CUTTLELY_DATA_DIR = tmp
    t.after(() => {
        if (old === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = old
        fs.rmSync(tmp, { recursive: true, force: true })
    })
    const workspaceId = randomUUID(),
        id = randomUUID(),
        name = 'qa-search',
        secret = randomUUID(),
        credentialId = randomUUID()
    const graph = JSON.parse(sample.flowData)
    const role = graph.nodes.find((n) => n.data.name === 'harnessSpecialist')
    role.data.inputs.enableBrowser = true
    const card = graph.nodes.find((n) => n.data.name === 'calculator')
    card.data.name = 'serpAPI'
    card.data.type = 'SerpAPI'
    card.data.label = 'Serp API'
    card.data.inputs = {}
    const other = structuredClone(role)
    other.id = 'other_0'
    other.data.id = other.id
    other.data.inputs.specialistName = 'shipping'
    other.data.inputs.enableBrowser = false
    other.data.inputs.enableShell = true
    graph.nodes.push(other)
    graph.edges.push({ id: 'other-chief', source: other.id, target: graph.nodes.find((n) => n.data.name === 'harnessChief').id })
    const env = { ...process.env, DATABASE_TYPE: 'sqlite', DATABASE_PATH: tmp, CUTTLELY_NATIVE_SEARCH_CREDENTIALS: '', SERPAPI_API_KEY: '' }
    const db = new DatabaseSync(path.join(tmp, 'database.sqlite'))
    t.after(() => db.close())
    // Deliberately omit encryptedData: a metadata preflight has no reason to even select it.
    db.exec(
        'CREATE TABLE credential(id TEXT,workspaceId TEXT,credentialName TEXT,createdDate TEXT,updatedDate TEXT); CREATE TABLE chat_flow(id TEXT,name TEXT,workspaceId TEXT,flowData TEXT,type TEXT); CREATE TABLE flow_version_state(chatflowId TEXT,draftFlowData TEXT)'
    )
    db.prepare('INSERT INTO chat_flow VALUES(?,?,?,?,?)').run(id, name, workspaceId, JSON.stringify(graph), 'HARNESS')
    db.prepare('INSERT INTO credential VALUES(?,?,?,?,?)').run(
        credentialId,
        workspaceId,
        'serpApi',
        '2020-01-01 00:00:00',
        '2020-01-01 00:00:00'
    )
    const publish = () =>
        saveHarness(rosterFromFlow({ name, workspaceId, chatflowId: id, flowData: graph }, { inheritSavedFields: false }), {
            overwrite: true
        })
    const saved = publish()
    const entry = {
        workspaceId,
        flowId: id,
        generation: saved.createdAt,
        revision: saved.updatedAt,
        role: 'math',
        nodeId: card.id,
        credentialId
    }
    function cli(entries, code = 1) {
        const run = spawnSync(
            process.execPath,
            [fileURLToPath(new URL('../../../scripts/kraken-preflight.mjs', import.meta.url)), '--installed-search', name],
            { env: { ...env, CUTTLELY_NATIVE_SEARCH_CREDENTIALS: entries === undefined ? '' : JSON.stringify(entries) }, encoding: 'utf8' }
        )
        assert.equal(run.status, code, run.stderr)
        assert.ok(![secret, id, credentialId, workspaceId].some((v) => run.stdout.includes(v)))
        return run.stdout.trim() ? JSON.parse(run.stdout) : null
    }
    const verified = cli([entry])
    assert.deepEqual(verified.search, [
        {
            specialist: 'math',
            status: 'workspace-owned-credential-record',
            selection: 'operator-pin',
            credentialRecordChangedSincePublication: false
        }
    ])
    assert.equal(verified.status, 'requires-bundled-runtime')
    assert.deepEqual(verified.gaps, [
        { specialist: 'math', capabilities: ['browser'] },
        { specialist: 'shipping', capabilities: ['shell'] }
    ])
    const noProvider = cli()
    assert.equal(noProvider.search[0].status, 'provider-not-configured')
    assert.deepEqual(noProvider.gaps, verified.gaps)
    env.SERPAPI_API_KEY = secret
    assert.equal(cli().search[0].status, 'no-current-publication-binding')
    delete env.SERPAPI_API_KEY
    for (const invalid of [
        [],
        [entry, entry],
        [{ ...entry, revision: 'prior' }],
        [{ ...entry, generation: 'prior' }],
        [{ ...entry, workspaceId: randomUUID() }]
    ]) {
        const result = cli(invalid)
        assert.equal(result.search[0].status, 'no-current-publication-binding')
        assert.ok(result.gaps[0].capabilities.includes('browser'))
    }
    for (const [owner, type] of [
        [randomUUID(), 'serpApi'],
        [workspaceId, 'wrong']
    ]) {
        db.prepare('UPDATE credential SET workspaceId=?,credentialName=?').run(owner, type)
        assert.equal(cli([entry]).search[0].status, 'credential-not-verified-in-workspace')
    }
    db.prepare('UPDATE credential SET workspaceId=?,credentialName=?,updatedDate=?').run(workspaceId, 'serpApi', '2090-01-01 00:00:00')
    assert.equal(cli([entry]).search[0].credentialRecordChangedSincePublication, true)
    card.data.credential = credentialId
    db.prepare('INSERT INTO flow_version_state VALUES(?,?)').run(id, JSON.stringify(graph))
    assert.equal(cli().search[0].status, 'provider-not-configured')
    db.prepare('UPDATE chat_flow SET flowData=?').run(JSON.stringify(graph))
    assert.equal(cli().publication, 'out-of-sync') // Live changed before the named roster caught up.
    publish()
    assert.equal(cli().search[0].selection, 'saved-card')
    db.exec('DELETE FROM credential')
    assert.equal(cli().search[0].status, 'credential-not-verified-in-workspace')
    delete card.data.credential
    role.data.inputs.enableBrowser = false
    other.data.inputs.enableShell = false
    db.prepare('UPDATE chat_flow SET flowData=?').run(JSON.stringify(graph))
    publish()
    const searchOnly = cli(undefined, 3)
    assert.deepEqual(searchOnly.gaps, [])
    assert.equal(searchOnly.status, 'needs-installation-check')
    assert.equal(searchOnly.search[0].status, 'provider-not-configured')
    db.exec('DELETE FROM chat_flow')
    assert.equal(cli(undefined, 2), null)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTestSource } from '../packages/etl/check/pg-source.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'
import { fileURLToPath } from 'node:url'
import { managedFilesReady } from '../packages/harness/runtime/native-files.mjs'
import { nativePackageRoot } from './kraken-package-fixture.mjs'
const root = fileURLToPath(new URL('../', import.meta.url))
const ready = managedFilesReady()
test(
    'saved file-only role runs on both native modes and restores its workspace on empty replacement disk',
    { skip: !ready && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1' },
    async (t) => {
        assert.ok(ready, 'Provision the independent managed file decoder and pinned search tool.')
        const db = await createTestSource(),
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-role-')),
            port = await freePort(),
            url = 'http://127.0.0.1:' + port
        const auth = { email: 'qa@example.invalid', password: randomUUID() + 'Z52a!' },
            key = randomUUID(),
            secret = randomUUID(),
            name = 'qa-file-role',
            numericTeam = 'qa-numeric-csv'
        const cfg = {
            DATABASE_TYPE: 'postgres',
            DATABASE_HOST: db.connection.host,
            DATABASE_PORT: String(db.connection.port),
            DATABASE_USER: db.connection.user,
            DATABASE_PASSWORD: db.connection.password,
            DATABASE_NAME: db.connection.database,
            CUTTLELY_APP_DATABASE_STORES: '1',
            CUTTLELY_INITIAL_OWNER_EMAIL: auth.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: auth.password,
            CUTTLELY_SECRETKEY_OVERWRITE: secret,
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_NATIVE_PRIME_TEAMS: name + ',' + numericTeam,
            CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
            KRAKEN_OPS_MODEL_KEY: key,
            CUTTLELY_NATIVE_FILE_DECODER: process.env.CUTTLELY_NATIVE_FILE_DECODER,
            CUTTLELY_NATIVE_FILE_SEARCH: process.env.CUTTLELY_NATIVE_FILE_SEARCH
        }
        let server, cookie
        t.after(async () => {
            try {
                await server?.stop()
            } finally {
                await db.cleanup()
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        async function boot(d) {
            server = await startServer(nativePackageRoot() || root, dataEnv(path.join(dir, d), port, cfg), {
                preload: [path.join(root, 'scripts/fixtures/kraken-managed-file-provider.cjs')]
            })
            await waitForPing(url, server)
            cookie = (await request(url + '/api/v1/auth/local/login', { method: 'POST', body: auth })).cookie
        }
        async function post(endpoint, body) {
            const r = await request(url + '/api/v1/' + endpoint, { method: 'POST', cookie, body, timeoutMs: 50000 })
            assert.ok(r.status < 300, endpoint + ' ' + r.status + ' ' + r.text.slice(0, 450))
            return r.json
        }
        await boot('first')
        const credential = await post('credentials', { name: 'QA simulation', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(root + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes = graph.nodes.filter((n) => n.data.name !== 'calculator')
        graph.edges = graph.edges.filter((e) => e.source !== 'calculator_0')
        const model = graph.nodes.find((n) => n.data.name === 'chatXAI').data
        model.credential = credential.id
        model.inputs.modelName = 'gpt-file-qa'
        const role = graph.nodes.find((n) => n.data.name === 'harnessSpecialist')
        role.data.inputs.enableFileAccess = true
        const savedCanvas = await post('chatflows', {
            name,
            type: 'HARNESS',
            isPublic: false,
            deployed: false,
            flowData: JSON.stringify(graph),
            chatbotConfig: JSON.stringify({ fullFileUpload: { status: true, allowedUploadFileTypes: 'text/csv' } })
        })
        let agentOutput
        const chats = { agent: randomUUID(), router: randomUUID() }
        for (const [mode, chatId] of Object.entries(chats)) {
            const run = await post('harnesses/' + name + '/runs', { question: 'WRITE file and calculate report.', mode, chatId })
            assert.equal(run.trace.engine, 'native')
            assert.equal(run.agents[0].status, 'completed', run.agents[0].error)
            assert.match(run.text, /Synthetic receipt 19/)
            assert.ok(run.artifacts?.length)
            assert.equal(Buffer.from(run.artifacts[0].base64, 'base64').toString(), 'result,value\nscore,19')
            if (mode === 'agent') agentOutput = run
        }
        const pg = createRequire(root + '/packages/etl/package.json')('pg')
        const connection = new pg.Client(db.connection)
        await connection.connect()
        const roles = (await connection.query('SELECT id,name FROM role')).rows
        const roleChoice = roles.find((r) => /admin/i.test(r.name)) || roles.find((r) => !/owner/i.test(r.name))
        const second = { email: 'reader@example.invalid', password: randomUUID() + 'Q2a!' }
        const invite = await post('account/invite', {
            user: { name: 'QA Reader', email: second.email, credential: second.password },
            workspace: { id: savedCanvas.workspaceId },
            role: { id: roleChoice.id },
            link: true
        })
        const link = new URL(invite.link)
        const token = link.searchParams.get('token') || new URLSearchParams(link.hash.slice(1)).get('token')
        assert.ok(token, 'expected single-use local fixture invitation')
        const accepted = await request(url + '/api/v1/auth/local/accept', { method: 'POST', body: { token, password: second.password } })
        assert.ok(accepted.status < 300, 'synthetic invite ' + accepted.status + ' ' + accepted.text.slice(0, 160))
        const owner = (await connection.query('SELECT id FROM "user" WHERE email=$1', [auth.email])).rows[0].id
        await connection.end()
        const secondLogin = await request(url + '/api/v1/auth/local/login', { method: 'POST', body: second })
        assert.equal(secondLogin.status, 200)
        const probe = await request(url + '/api/v1/harnesses/' + name + '/runs', {
            method: 'POST',
            cookie: secondLogin.cookie,
            body: { mode: 'agent', chatId: chats.agent, question: 'PROBE isolation.', streaming: true },
            timeoutMs: 45000
        })
        assert.equal(probe.status, 200, probe.text.slice(0, 220))
        const events = probe.text
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => JSON.parse(line.slice(5)))
        const final = events.find((event) => event.event === 'harness.final').data
        assert.equal(final.agents[0].status, 'completed', final.agents[0].error)
        assert.match(final.text, /Scoped file unavailable/)
        const chips = events.filter((event) => event.event === 'harness.tool' && event.data.name === 'read_file').map((event) => event.data)
        assert.deepEqual(
            chips.map((chip) => [chip.phase, Boolean(chip.error), chip.detail]),
            [
                ['start', false, undefined],
                ['done', true, 'File not found.']
            ]
        )
        for (const suffix of ['', '/result', '/diagnostics']) {
            const at = url + '/api/v1/harnesses/' + name + '/runs/' + agentOutput.run.id + suffix
            const first = await request(at, { cookie })
            if (suffix !== '/diagnostics') assert.equal(first.status, 200, suffix + ' first ' + first.status)
            const other = await request(at, { cookie: secondLogin.cookie })
            assert.equal(other.status, 404, suffix + ' foreign ' + other.status)
        }
        async function backgroundArtifact(team, question, expected) {
            const submitted = await request(url + '/api/v1/harnesses/' + team + '/runs/async', {
                method: 'POST',
                cookie,
                body: { question, mode: 'router', chatId: randomUUID() }
            })
            assert.equal(submitted.status, 202)
            for (let i = 0; i < 200; i++) {
                const status = await request(url + submitted.json.resultUrl, { cookie })
                assert.equal(status.status, 200)
                if (status.json.finished) {
                    assert.ok(status.json.result?.artifacts?.[0], status.text)
                    const artifact = status.json.result.artifacts[0]
                    assert.ok(artifact.downloadUrl.endsWith('/artifacts/0'))
                    assert.equal(artifact.base64, undefined)
                    assert.equal(artifact.bytes, Buffer.byteLength(expected))
                    return (ownerCookie) =>
                        fetch(url + artifact.downloadUrl, { headers: { cookie: ownerCookie, 'x-request-from': 'internal' } })
                }
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
            assert.fail(`Background run for ${team} did not finish.`)
        }
        const managedCsv = 'result,value\nscore,19'
        const readRetained = await backgroundArtifact(name, 'WRITE file and calculate report.', managedCsv)
        const firstFile = await readRetained(cookie)
        assert.equal(firstFile.status, 200)
        assert.equal(await firstFile.text(), managedCsv)
        assert.equal((await readRetained(secondLogin.cookie)).status, 404)

        const numericGraph = structuredClone(graph)
        const numericRole = numericGraph.nodes.find((n) => n.data.name === 'harnessSpecialist')
        Object.assign(numericRole.data.inputs, { enableFileAccess: false, enableCodeExecution: true })
        await post('chatflows', { name: numericTeam, type: 'HARNESS', flowData: JSON.stringify(numericGraph) })
        const numericCsv = 'Région,Total\r\nMontréal,19\r\n'
        const readNumeric = await backgroundArtifact(numericTeam, 'Write a numeric CSV.', numericCsv)
        const numericFile = await readNumeric(cookie)
        assert.equal(numericFile.status, 200)
        assert.equal(await numericFile.text(), numericCsv)
        assert.equal((await readNumeric(secondLogin.cookie)).status, 404)
        const list = await request(url + '/api/v1/harnesses/' + name + '/runs', { cookie: secondLogin.cookie })
        assert.equal(list.status, 200)
        assert.ok(!list.text.includes(agentOutput.run.id))

        const require = createRequire(root + '/packages/server/package.json')
        process.env.CUTTLELY_SECRETKEY_OVERWRITE = secret
        const { openPostgresFiles } = await import('../packages/etl/postgres-files.mjs')
        const store = await openPostgresFiles(db)
        require(root + '/packages/server/dist/utils')
            .applicationFileStorage()
            .selectFiles(store)
        const { selectPredictionFiles } = await import('../packages/harness/prediction-files.mjs')
        selectPredictionFiles(store)
        const uploadBytes = Buffer.from('item,value\n' + 'sample,19\n'.repeat(1200))
        const form = new FormData()
        form.append('files', new Blob([uploadBytes], { type: 'text/csv' }), 'catalog.csv')
        const upload = await fetch(url + '/api/v1/attachments/' + savedCanvas.id + '/' + randomUUID() + '?isBase64=true', {
            method: 'POST',
            headers: { cookie, 'x-request-from': 'internal' },
            body: form
        })
        assert.equal(upload.status, 200, (await upload.clone().text()).slice(0, 120))
        const uploadChat = upload.headers.get('x-cuttlely-chat-id')
        const parts = (await store.list(['blobs'])).find((x) => x.segments.at(-1) === 'catalog.csv').segments.slice(1)
        const uploads = require(root + '/packages/server/dist/utils/predictionUploads.js')
        const prepared = await uploads.preparePredictionUpload('catalog.csv', 'text/csv', uploadBytes)
        const stub = await uploads.renderPredictionUploadQuestion('catalog.csv', prepared, undefined, {
            workspace: savedCanvas.workspaceId,
            flow: savedCanvas.id,
            chat: uploadChat,
            parts,
            caller: { via: 'session', tryOwner: 'user:' + owner }
        })
        assert.match(stub, /proof='/)
        const visit = async (visitor, question) => {
            const r = await request(url + '/api/v1/harnesses/' + name + '/runs', {
                method: 'POST',
                cookie: visitor,
                body: { mode: 'agent', chatId: uploadChat, question: 'CATALOG_SCOPE ' + question },
                timeoutMs: 45000
            })
            assert.ok(r.status < 300, 'upload test ' + r.status)
            return r.json
        }
        assert.match((await visit(secondLogin.cookie, stub)).text, /Scoped upload unavailable/)
        assert.match((await visit(cookie, stub)).text, /Owned upload displayed/)
        const publicRow = randomUUID()
        await db.query(
            'INSERT INTO chat_message(id,role,content,chatflowid,"chatId","chatType","harnessPayload",artifacts) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [
                publicRow,
                'apiMessage',
                agentOutput.text,
                savedCanvas.id,
                chats.agent,
                'INTERNAL',
                JSON.stringify({ trace: agentOutput.trace, artifacts: agentOutput.artifacts }),
                JSON.stringify(agentOutput.artifacts)
            ]
        )
        for (const route of ['chatmessage', 'internal-chatmessage']) {
            const at = url + '/api/v1/' + route + '/' + savedCanvas.id + '?chatId=' + chats.agent
            const owned = await request(at, { cookie })
            assert.equal(owned.status, 200, owned.text.slice(0, 130))
            assert.ok(owned.text.includes('summary.csv'), route + ' expected owner artifact')
            const foreign = await request(at, { cookie: secondLogin.cookie })
            assert.equal(foreign.status, 200, foreign.text.slice(0, 130))
            assert.ok(!foreign.text.includes('summary.csv'), route + ' disclosed another owner artifact')
        }
        const readUrl =
            url +
            '/api/v1/get-upload-file?' +
            new URLSearchParams({ chatflowId: savedCanvas.id, chatId: uploadChat, fileName: 'catalog.csv' })
        const wrongDownload = await fetch(readUrl, { headers: { cookie: secondLogin.cookie, 'x-request-from': 'internal' } })
        assert.ok(wrongDownload.status === 403 || wrongDownload.status === 404, 'foreign download ' + wrongDownload.status)
        const goodDownload = await fetch(readUrl, { headers: { cookie, 'x-request-from': 'internal' } })
        assert.equal(goodDownload.status, 200)
        assert.ok(Buffer.from(await goodDownload.arrayBuffer()).equals(uploadBytes))

        await server.stop()
        server = null
        fs.rmSync(path.join(dir, 'first'), { recursive: true, force: true })
        await boot('replacement')
        const retainedAfterRestart = await readRetained(cookie)
        assert.equal(retainedAfterRestart.status, 200)
        assert.equal(await retainedAfterRestart.text(), managedCsv)
        const numericAfterRestart = await readNumeric(cookie)
        assert.equal(numericAfterRestart.status, 200)
        assert.equal(await numericAfterRestart.text(), numericCsv)

        for (const [mode, chatId] of Object.entries(chats)) {
            const r = await post('harnesses/' + name + '/runs', { question: 'RECOVER stored result.', mode, chatId })
            assert.match(r.text, /Recovered 19/)
            assert.equal(r.artifacts.length, 0)
        }
    }
)

test('local receipts bind the actual bytes, admitted user/key and every filesystem ancestor', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-local-'))
    const previous = process.env.CUTTLELY_SECRETKEY_OVERWRITE
    process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
    t.after(() => {
        if (previous === undefined) delete process.env.CUTTLELY_SECRETKEY_OVERWRITE
        else process.env.CUTTLELY_SECRETKEY_OVERWRITE = previous
        fs.rmSync(dir, { recursive: true, force: true })
    })
    const { createHash } = await import('node:crypto')
    const { issueManagedUpload, readManagedUpload, selectPredictionFiles } = await import('../packages/harness/prediction-files.mjs')
    selectPredictionFiles(null)
    const org = randomUUID(),
        flow = randomUUID(),
        chat = randomUUID(),
        workspace = randomUUID(),
        parts = [org, flow, chat, 'input.csv']
    const bytes = Buffer.from('synthetic,total\na,19\n')
    const rootDir = path.join(dir, 'storage'),
        own = path.join(rootDir, org, flow, chat)
    fs.mkdirSync(own, { recursive: true })
    fs.writeFileSync(path.join(own, parts.at(-1)), bytes)
    const caller = { via: 'api_key', apiKeyId: randomUUID() },
        scope = { workspace, flow, chat, caller }
    const proof = await issueManagedUpload(scope, parts, createHash('sha256').update(bytes).digest('hex'))
    assert.deepEqual((await readManagedUpload(proof, scope, rootDir, 1000)).body, bytes)
    assert.equal(await readManagedUpload(proof, { ...scope, caller: { ...caller, apiKeyId: randomUUID() } }, rootDir, 1000), null)
    assert.equal(
        await readManagedUpload(proof, { ...scope, caller: { via: 'session', tryOwner: 'user:' + caller.apiKeyId } }, rootDir, 1000),
        null
    )
    assert.equal(
        await issueManagedUpload({ ...scope, caller: { via: 'flow' } }, parts, createHash('sha256').update(bytes).digest('hex')),
        ''
    )
    fs.writeFileSync(path.join(own, parts.at(-1)), 'new contents')
    assert.equal(await readManagedUpload(proof, scope, rootDir, 1000), null)
    fs.renameSync(path.join(rootDir, org), path.join(dir, 'existing'))
    fs.symlinkSync(path.join(dir, 'existing'), path.join(rootDir, org))
    await assert.rejects(readManagedUpload(proof, scope, rootDir, 1000))
})

test(
    'managed files commit the visible turn and all workspaces together and isolate draft principals',
    { skip: !ready && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1' },
    async (t) => {
        assert.ok(ready)
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-files-'))
        const old = process.env.CUTTLELY_DATA_DIR
        process.env.CUTTLELY_DATA_DIR = dir
        const { appendTurn, closeSessions, draftSessionScope, readMessages } = await import('../packages/harness/session.mjs')
        const { openManagedFiles } = await import('../packages/harness/runtime/native-files.mjs')
        t.after(() => {
            closeSessions()
            if (old === undefined) delete process.env.CUTTLELY_DATA_DIR
            else process.env.CUTTLELY_DATA_DIR = old
            fs.rmSync(dir, { recursive: true, force: true })
        })
        const roster = {
            workspaceId: randomUUID(),
            chatflowId: randomUUID(),
            tryId: randomUUID(),
            createdAt: new Date().toISOString(),
            chief: { model: { modelName: 'gpt-qa' } }
        }
        const name = 'qa-draft',
            chatId = randomUUID(),
            scope = draftSessionScope(roster)
        const user = { via: 'session', tryOwner: 'user:' + randomUUID() }
        function context(caller = user, generation = roster.createdAt) {
            const controller = new AbortController()
            return {
                name,
                chatId,
                sessionScope: scope,
                roster: { ...roster, createdAt: generation },
                controller,
                workSignal: controller.signal,
                assertNativeAuthority() {
                    controller.signal.throwIfAborted()
                },
                moduleOptions: { flowOptions: { nestedFlowCaller: caller } }
            }
        }
        const specialist = { name: 'files' }
        const run = async (work, tool, args) => JSON.parse((await work.execute(tool, args)).content)
        const commit = (ctx, label) =>
            appendTurn(name, chatId, label, label, [], undefined, { scope, managedWorkspaces: ctx.managedWorkspaces.values() })
        const a = context(),
            b = context()
        const left = openManagedFiles(a, specialist),
            right = openManagedFiles(b, specialist)
        assert.equal((await run(left, 'write_file', { path: './draft.txt', content: 'accepted' })).resolved_path, 'draft.txt')
        await run(right, 'write_file', { path: 'draft.txt', content: 'stale' })
        await left.finish()
        await right.finish()
        commit(a, 'first')
        assert.throws(() => commit(b, 'stale'), { code: 'workspace_changed' })
        const cancelled = context(),
            abandoned = openManagedFiles(cancelled, specialist)
        await run(abandoned, 'write_file', { path: 'aborted.txt', content: 'not committed' })
        cancelled.controller.abort()
        await assert.rejects(abandoned.finish(), { name: 'AbortError' })
        for (const ctx of [
            context({ via: 'api_key', apiKeyId: randomUUID() }),
            context({ via: 'session', tryOwner: 'user:' + randomUUID() }),
            context(user, 'new-generation')
        ]) {
            const result = await run(openManagedFiles(ctx, specialist), 'read_file', { path: './draft.txt' })
            assert.ok(result.error)
        }
        closeSessions()
        const owned = context(),
            recovered = openManagedFiles(owned, specialist)
        assert.equal((await run(recovered, 'read_file', { path: 'draft.txt' })).content, '1|accepted')
        assert.ok((await run(recovered, 'read_file', { path: 'aborted.txt' })).error)
        assert.equal((await run(recovered, 'read_file', { path: '././draft.txt' })).content, '1|accepted')
        assert.equal((await run(recovered, 'search_files', { path: './', pattern: 'accepted' })).total_count, 1)
        const moved = await run(recovered, 'patch', {
            mode: 'patch',
            patch: '*** Begin Patch\n*** Move File: ./draft.txt -> ./renamed.txt\n*** End Patch'
        })
        assert.equal(moved.success, true)
        assert.equal((await run(recovered, 'read_file', { path: 'renamed.txt' })).content, '1|accepted')
        for (const invalid of ['./../other.txt', './.env', './/other.txt', './~', './C:/other.txt', './']) {
            assert.ok((await run(recovered, 'write_file', { path: invalid, content: 'invalid' })).error)
        }
        assert.deepEqual(
            readMessages(name, chatId, undefined, { scope }).map((x) => x.content),
            ['first', 'first']
        )
        const output = 'output/reordered.csv'
        const content = 'SKU,Units\r\n"abc,123",4\r\n"two\nlines",7\r\n'
        await run(recovered, 'write_file', { path: output, content: '\uFEFFold,header\nold,2\n' })
        const writtenCsv = await run(recovered, 'write_csv_output', { path: output, content })
        assert.equal(writtenCsv.bytes_written, Buffer.byteLength(content))
        const tooLarge = await run(recovered, 'write_csv_output', { path: output, content: 'x'.repeat(8193) })
        assert.ok(tooLarge.error)
        assert.ok((await run(recovered, 'write_csv_output', { path: 'draft.txt', content })).error)
        assert.ok(!recovered.tools.some((tool) => tool.function.name === 'write_csv_output'))
        const valid = await run(recovered, 'write_file', { path: 'sample.js', content: 'export const value = 1' })
        assert.equal(valid.lint.status, 'ok')
        const invalid = await run(recovered, 'write_file', { path: 'sample.js', content: 'const illegal = ;' })
        assert.equal(invalid.lint.status, 'error')
        const note = 'ghp_' + 'X'.repeat(36)
        await run(recovered, 'write_file', { path: 'sample.txt', content: 'API_KEY=' + note })
        const delivered = await recovered.finish()
        assert.equal(delivered.length, 1)
        assert.equal(delivered[0].name, 'reordered.csv')
        assert.equal(Buffer.from(delivered[0].base64, 'base64').toString(), content)
        commit(owned, 'second')
        const reader = openManagedFiles(context(), specialist)
        const page = await run(reader, 'read_file', { path: 'sample.txt' })
        assert.ok(!page.content.includes(note))
        assert.ok((await run(reader, 'write_file', { path: 'sample.txt', content: 'discard' })).error)
        const difference = await run(reader, 'patch', {
            mode: 'patch',
            patch: '*** Begin Patch\n*** Update File: sample.txt\n@@\n-API_KEY=' + note + '\n+value=0\n*** End Patch'
        })
        assert.ok(difference.success)
        assert.ok(!JSON.stringify(difference).includes(note))
        assert.ok((await run(reader, 'read_file', { path: 'sampl.txt' })).similar_files.includes('sample.txt'))
    }
)

test('file compatibility reports configured optional services and unowned local workspaces', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'file-services-')),
        oldRoot = process.env.CUTTLELY_DATA_DIR,
        oldHome = process.env.CUTTLELY_HERMES_HOME
    process.env.CUTTLELY_DATA_DIR = root
    process.env.CUTTLELY_HERMES_HOME = path.join(root, 'runtime')
    t.after(() => {
        for (const [key, old] of [
            ['CUTTLELY_DATA_DIR', oldRoot],
            ['CUTTLELY_HERMES_HOME', oldHome]
        ]) {
            if (old === undefined) delete process.env[key]
            else process.env[key] = old
        }
        fs.rmSync(root, { recursive: true, force: true })
    })
    const { nativeCompatibilityGaps } = await import('../packages/harness/runtime/native-prime.mjs')
    const { specialistProfileName, specialistWorkspace } = await import('../packages/harness/profile.mjs')
    const { profileDir } = await import('../packages/harness/paths.mjs')
    const role = { name: 'files', fileAccess: true, credentials: { FIRECRAWL_API_KEY: 'local-synthetic' } }
    const team = { name: 'managed', specialists: [role] }
    const check = () => nativeCompatibilityGaps(team).flatMap((s) => s.capabilities)
    const name = specialistProfileName(team.name, role.name),
        profile = profileDir(name),
        located = specialistWorkspace(name)
    fs.mkdirSync(profile, { recursive: true })
    assert.ok(check().includes('configured hosted document OCR'))
    fs.writeFileSync(path.join(profile, 'config.yaml'), 'file_tools:\n  hosted_ocr: false\nlsp:\n  enabled: true\n')
    assert.ok(!check().includes('configured hosted document OCR'))
    assert.ok(check().includes('configured workspace language server'))
    fs.mkdirSync(path.join(located, 'chat-images'), { recursive: true })
    const oldFiles = 'existing workspace files need owner-scoped upload'
    assert.ok(!check().includes(oldFiles))
    // A linked worktree's .git file belongs to the existing disk.
    const gitFile = path.join(located, '.git')
    fs.writeFileSync(gitFile, 'gitdir: ../repository/worktrees/example\n')
    assert.ok(check().includes(oldFiles))
    fs.unlinkSync(gitFile)
    assert.ok(!check().includes(oldFiles))
    fs.writeFileSync(path.join(located, 'chat-images', 'previous.png'), 'fixture')
    assert.ok(check().includes(oldFiles))
    fs.rmSync(located, { recursive: true })
    fs.symlinkSync(root, located)
    assert.ok(check().includes(oldFiles))
})

test(
    'published native prediction checks only its admitted caller legacy Try workspace before taking ownership of cleanup',
    {
        skip: !ready && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1',
        timeout: 90000
    },
    async (t) => {
        assert.ok(ready)
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-workspace-'))
        const db = await createTestSource(),
            pg = db.connection,
            port = await freePort(),
            url = 'http://127.0.0.1:' + port
        const account = { email: 'workspace@example.invalid', password: randomUUID() + 'Aa1!' }
        const modelKey = randomUUID()
        const name = 'legacy-files',
            otherName = 'other-files'
        const env = dataEnv(dir, port, {
            DATABASE_TYPE: 'postgres',
            DATABASE_HOST: pg.host,
            DATABASE_PORT: String(pg.port),
            DATABASE_NAME: pg.database,
            DATABASE_USER: pg.user,
            DATABASE_PASSWORD: pg.password,
            CUTTLELY_APP_DATABASE_STORES: '1',
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_NATIVE_PRIME_TEAMS: name + ',' + otherName,
            INBOUND_ACCESS_V2: 'on',
            KRAKEN_TICKET_KEY: modelKey,
            KRAKEN_TICKET_DIR: dir
        })
        let server
        t.after(async () => {
            try {
                await server?.stop()
            } finally {
                await db.cleanup()
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        const serverRoot = nativePackageRoot() || root
        server = await startServer(serverRoot, env, {
            preload: [path.join(root, 'scripts/fixtures/kraken-published-prediction-provider.cjs')]
        })
        await waitForPing(url, server)
        const login = await request(url + '/api/v1/auth/local/login', { method: 'POST', body: account })
        assert.equal(login.status, 200)
        const api = async (route, body) => {
            const r = await request(url + '/api/v1/' + route, { method: 'POST', cookie: login.cookie, body })
            assert.equal(r.status, 200, route)
            return r.json
        }
        const cred = await api('credentials', { name: 'Fixture', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: modelKey } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(root + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes.find((n) => n.data.name === 'harnessSpecialist').data.inputs.enableFileAccess = true
        graph.nodes.find((n) => n.data.name === 'chatXAI').data.credential = cred.id
        const save = (name) => api('chatflows', { name, type: 'HARNESS', apiAccessMode: 'private', flowData: JSON.stringify(graph) })
        const first = await save(name),
            other = await save(otherName)
        const resources = [first, other].map((x) => ({ resourceType: 'HARNESS', resourceId: x.id }))
        const scopedKey = async (keyName) =>
            (
                await api('apikey', {
                    keyName,
                    permissions: ['chatflows:view'],
                    accessPolicy: { scopes: ['predict', 'harness:run'] },
                    resources
                })
            ).find((row) => row.keyName === keyName)
        const key = await scopedKey('old-caller'),
            second = await scopedKey('another-caller')
        const { tryIdForFlow, tryProfileName, specialistProfileName } = await import('../packages/harness/profile.mjs')
        const parent = tryProfileName(tryIdForFlow(first.id, 'api:' + key.id)),
            specialist = specialistProfileName(parent, 'math')
        const sticky = path.join(dir, 'workspaces', specialist),
            note = path.join(sticky, 'handoff-note.txt')
        const markerDir = path.join(env.CUTTLELY_HERMES_HOME, 'profiles', parent)
        fs.mkdirSync(markerDir, { recursive: true })
        fs.writeFileSync(path.join(markerDir, 'harness-try-keep'), parent + '\n')
        fs.mkdirSync(sticky, { recursive: true })
        fs.writeFileSync(note, 'Synthetic shift handoff.')
        const predict = async (resource, caller, ticket, session) => {
            const transport = caller ? 'prediction' : 'internal-prediction'
            const headers = caller ? { authorization: 'Bearer ' + caller.apiKey } : { cookie: login.cookie, 'x-request-from': 'internal' }
            const r = await fetch(url + '/api/v1/' + transport + '/' + resource.id, {
                method: 'POST',
                headers: { ...headers, 'content-type': 'application/json' },
                body: JSON.stringify({ mode: 'agent', question: 'Open ' + ticket, ...session }),
                signal: AbortSignal.timeout(15000)
            })
            const b = await r.json()
            assert.doesNotMatch(JSON.stringify(b), /handoff-note|Synthetic shift handoff|\/workspaces\/|harness-try-keep/)
            return { status: r.status, body: b, retryAfter: r.headers.get('retry-after') }
        }
        const nativeOnly = fs.existsSync(path.join(serverRoot, 'packages/harness/native-distribution.json'))
        const denied = async (resource, caller, ticket, supervisorDown = false) => {
            const r = await predict(resource, caller, ticket)
            if (nativeOnly || supervisorDown) {
                // Strict availability admission never exposes the underlying capability or supervisor state.
                assert.equal(r.status, 503)
                assert.equal(r.body.code, 'RUNTIME_UNAVAILABLE')
                assert.equal(r.body.message, 'The agent runtime is unavailable. Try again shortly or contact the instance operator.')
                assert.equal(r.retryAfter, '5')
            } else {
                assert.equal(r.status, 422)
                assert.match(r.body.message, /existing workspace files need owner-scoped upload/)
                assert.equal(r.retryAfter, null)
            }
            assert.equal(fs.existsSync(path.join(dir, ticket + '.entered')), false)
        }
        const accepted = async (resource, caller, ticket, session) => {
            const r = await predict(resource, caller, ticket, session)
            assert.equal(r.status, 200)
            assert.equal(r.body.text, 'Receipt ' + ticket)
            assert.ok(fs.existsSync(path.join(dir, ticket + '.entered')))
            return { chatId: r.body.chatId, sessionToken: r.body.sessionToken }
        }
        const [operator] = await db.query('SELECT id FROM "user" WHERE email=$1', [account.email])
        const operatorProfile = tryProfileName(tryIdForFlow(first.id, 'user:' + operator.id))
        const operatorWorkspace = path.join(dir, 'workspaces', specialistProfileName(operatorProfile, 'math'))
        fs.mkdirSync(operatorWorkspace, { recursive: true })
        const operatorNote = path.join(operatorWorkspace, 'handoff-note.txt')
        fs.writeFileSync(operatorNote, 'Synthetic shift handoff.')
        await denied(first, null, 'TKT-700')
        assert.equal(fs.readFileSync(operatorNote, 'utf8'), 'Synthetic shift handoff.')
        await denied(first, key, 'TKT-701')
        assert.deepEqual(fs.readdirSync(markerDir), ['harness-try-keep'])
        assert.equal(fs.readFileSync(note, 'utf8'), 'Synthetic shift handoff.')
        const supervisor = path.join(dir, 'hermes-supervisor.json')
        fs.writeFileSync(supervisor, JSON.stringify({ state: 'down' }))
        try {
            const unauthenticated = await predict(first, { apiKey: randomUUID() }, 'TKT-709')
            assert.equal(unauthenticated.status, 401)
            assert.doesNotMatch(unauthenticated.body.message, /workspace files|runtime is unavailable/)
            assert.equal(fs.existsSync(path.join(dir, 'TKT-709.entered')), false)
            await denied(first, key, 'TKT-707', true)
            await accepted(first, second, 'TKT-708')
        } finally {
            fs.unlinkSync(supervisor)
        }
        const ownChat = await accepted(first, second, 'TKT-702')
        await accepted(other, key, 'TKT-703')
        // An interrupted disk restore might leave only the workspace. Admission cannot schedule it for deletion.
        fs.unlinkSync(path.join(markerDir, 'harness-try-keep'))
        await denied(first, key, 'TKT-704')
        assert.equal(fs.readFileSync(note, 'utf8'), 'Synthetic shift handoff.')
        const deployed = path.join(dir, 'workspaces', specialistProfileName(name, 'math'))
        fs.mkdirSync(deployed, { recursive: true })
        fs.writeFileSync(path.join(deployed, 'handoff-note.txt'), 'Synthetic shift handoff.')
        await denied(first, second, 'TKT-705')
        fs.unlinkSync(path.join(deployed, 'handoff-note.txt'))
        const continued = await accepted(first, second, 'TKT-706', ownChat)
        assert.equal(continued.chatId, ownChat.chatId)
        assert.equal(fs.readFileSync(note, 'utf8'), 'Synthetic shift handoff.')
    }
)

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openUploadSampler } from '../packages/harness/runtime/native-files.mjs'
import { openNativeNumericCode } from '../packages/harness/runtime/native-numeric-code.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

import { nativePackageRoot } from './kraken-package-fixture.mjs'

const sourceRoot = fileURLToPath(new URL('../', import.meta.url))
const root = nativePackageRoot() || sourceRoot
const provider = path.join(sourceRoot, 'scripts/fixtures/kraken-upload-sampler.cjs')
const graph = (type, name) => JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples', type, name + '.canvas.json'))).flowData)
test(
    'original Upload code and shell roles inspect only the signed caller’s verified CSV on a published prediction',
    { timeout: 90000 },
    async (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-fixed-sample-')),
            port = await freePort()
        const account = { email: 'sampler@example.invalid', password: randomUUID() + 'Pa1!' },
            name = 'qa-upload-sampler'
        const env = dataEnv(dir, port, {
            INBOUND_ACCESS_V2: 'on',
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            KRAKEN_SAMPLE_MODEL: randomUUID(),
            KRAKEN_UPLOAD_HOLD: path.join(dir, 'hold-inspection'),
            CUTTLELY_HARNESS_QUEUE: 'external',
            CUTTLELY_NATIVE_PRIME_TEAMS: name,
            CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
            CUTTLELY_ANALYST: 'off'
        })
        const base = 'http://127.0.0.1:' + port,
            url = base + '/api/v1/'
        let server, worker
        async function stopWorker() {
            if (!worker || worker.exitCode !== null || worker.signalCode !== null) return
            const done = once(worker, 'exit')
            worker.kill('SIGTERM')
            const it = setTimeout(() => worker.kill('SIGKILL'), 4000)
            try {
                await done
            } finally {
                clearTimeout(it)
            }
        }
        t.after(async () => {
            try {
                await stopWorker()
            } finally {
                try {
                    await server?.stop()
                } finally {
                    fs.rmSync(dir, { recursive: true, force: true })
                }
            }
        })
        server = await startServer(root, env, { preload: [provider] })
        await waitForPing(base, server)
        const login = await request(url + 'auth/local/login', { method: 'POST', body: account })
        assert.equal(login.status, 200)
        async function post(route, body) {
            const r = await request(url + route, { method: 'POST', cookie: login.cookie, body })
            assert(r.status < 300, 'fixture ' + route + ' ' + r.status)
            return r.json
        }
        const cred = await post('credentials', {
            name: 'Sample model',
            credentialName: 'xaiApi',
            plainDataObj: { xaiApiKey: env.KRAKEN_SAMPLE_MODEL }
        })
        const teamGraph = graph('harnesses', 'upload')
        teamGraph.nodes.find((x) => x.data.name === 'chatXAI').data.credential = cred.id
        const python = teamGraph.nodes.find((x) => x.data.inputs?.specialistName === 'python')
        assert.equal(python.data.inputs.enableFileAccess || false, false)
        const team = await post('chatflows', { name, type: 'HARNESS', flowData: JSON.stringify(teamGraph) })
        // The outer standalone card is the real prediction API upload receiver.
        const outerGraph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/chatflows/ops.chatflow.json'))).flowData)
        outerGraph.nodes[0].data.inputs.harnessName = name
        const outer = await post('chatflows', {
            name: 'QA sample receiver',
            apiAccessMode: 'private',
            type: 'CHATFLOW',
            flowData: JSON.stringify(outerGraph),
            chatbotConfig: JSON.stringify({ fullFileUpload: { status: true, allowedUploadFileTypes: 'text/csv,application/pdf' } })
        })
        async function key(keyName) {
            const keys = await post('apikey', {
                keyName,
                permissions: ['chatflows:view', 'agentflows:view'],
                accessPolicy: { scopes: ['predict', 'stream', 'upload', 'harness:run', 'harness:read'] },
                resources: [
                    { resourceType: 'CHATFLOW', resourceId: outer.id },
                    { resourceType: 'HARNESS', resourceId: team.id }
                ]
            })
            return keys.find((x) => x.keyName === keyName).apiKey
        }
        const a = await key('Original'),
            b = await key('Other')
        const bytes = Buffer.from('region,amount,note\r\nNorth,7.25,"before, after"\r\nSouth,13.5,context\r\nNorth,11.75,final\r\n')
        const chat = randomUUID(),
            upload = { type: 'file:full', name: 'sales.csv', mime: 'text/csv', data: 'data:text/csv;base64,' + bytes.toString('base64') }
        async function predict(token, question, uploads, extra = {}) {
            const r = await fetch(url + 'prediction/' + outer.id, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
                body: JSON.stringify({ chatId: chat, question, ...(uploads ? { uploads } : {}), ...extra }),
                signal: AbortSignal.timeout(35000)
            })
            return { status: r.status, body: await r.json() }
        }
        const queueFile = path.join(env.CUTTLELY_DATA_DIR, 'harness-queue.sqlite')
        async function queued() {
            for (let i = 0; i < 240; i++) {
                if (fs.existsSync(queueFile)) {
                    const db = new DatabaseSync(queueFile, { readOnly: true })
                    try {
                        if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' and name='jobs'").get()) {
                            const job = db
                                .prepare(
                                    "SELECT payload FROM jobs WHERE status='queued' AND json_array_length(payload,'$.managedUploadReceipts')=1"
                                )
                                .get()
                            if (job) return JSON.parse(job.payload).managedUploadReceipts[0]
                        }
                    } finally {
                        db.close()
                    }
                }
                await new Promise((r) => setTimeout(r, 50))
            }
            throw Error('Expected one queued receipt')
        }
        const start = () => {
            worker = spawn(process.execPath, ['-r', provider, path.join(root, 'packages/harness/worker.mjs')], {
                cwd: root,
                env,
                stdio: 'ignore'
            })
        }
        assert([401, 403].includes((await predict(null, 'Summarize.', [upload])).status))
        const submitted = predict(a, 'Summarize the verified CSV by region.', [upload])
        submitted.catch(() => {})
        const receipt = await queued()
        assert(receipt.proof)
        start()
        const accepted = await submitted
        assert.equal(accepted.status, 200, accepted.body.message)
        assert.equal(accepted.body.text, 'North 19.00 from two observations; South 13.50 from one.')
        assert(!JSON.stringify(accepted.body).includes(receipt.proof))
        const rowChat = randomUUID()
        const rowTask = 'Aggregate the units from the verified rows.'
        const values = [0, 1].map(() => parseInt(randomUUID().slice(0, 6), 16) + 1)
        for (const [i, token] of [a, b].entries()) {
            const content = 'units,description\r\n' + values[i] + ',"North, shipments"\r\n2,South\r\n'
            const own = { ...upload, data: 'data:text/csv;base64,' + Buffer.from(content).toString('base64') }
            const rows = await predict(token, rowTask, [own], { chatId: rowChat })
            assert.equal(rows.status, 200, rows.body.message)
            assert.equal(rows.body.text, 'Uploaded total ' + (values[i] + 2) + ' 2')
        }
        if (
            fs.existsSync(path.join(root, 'packages/harness/runtime/analysis-assets/analysis.cwasm')) ||
            fs.existsSync('/opt/cuttlely-analysis-assets/analysis.cwasm') ||
            process.env.CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED === '1'
        ) {
            const sharedChat = randomUUID()
            for (const [i, token] of [a, b].entries()) {
                const date = ['02/29/2024', '03/01/2024'][i]
                const content = `units,description,reported_on\r\n${values[i]},"North, shipments",${date}\r\n2,South,${date}\r\n`
                const own = { ...upload, data: 'data:text/csv;base64,' + Buffer.from(content).toString('base64') }
                const answer = await predict(token, 'Compute the median and group totals in my CSV.', [own], { chatId: sharedChat })
                assert.equal(answer.status, 200, answer.body.message)
                const total = values[i] + 2
                const formatted = total.toLocaleString('en-US', { minimumFractionDigits: 2 })
                assert.equal(answer.body.text, `CSV statistics ${total / 2} ${total} ${['2024-02-29', '2024-03-01'][i]}/02/${formatted}`)
            }
        }
        // Replay the exact valid proof and a fabricated path with another admitted key on the identical chat.
        const other = await predict(
            b,
            "<file name='sales.csv' path='/synthetic/uploads/sales.csv' proof='" + receipt.proof + "'></file> Summarize.",
            undefined,
            { managedUploadReceipts: [receipt] }
        )
        assert(other.status >= 400)
        assert(!JSON.stringify(other.body).includes('North 19.00'))
        const ownOther = { ...upload, data: 'data:text/csv;base64,' + Buffer.from('region,amount\nWest,28\n').toString('base64') }
        const otherAccepted = await predict(b, 'Summarize my verified CSV by region.', [ownOther])
        assert.equal(otherAccepted.status, 200, otherAccepted.body.message)
        assert.equal(otherAccepted.body.text, 'West 28.00 from one observation.')
        assert(!JSON.stringify(otherAccepted.body).includes('North 19.00'))
        // Exercise the original Upload shell role on another chat with two real scoped keys.
        const shellChat = randomUUID()
        const opening = randomUUID().slice(0, 8),
            closing = randomUUID().slice(0, 8)
        const lines = [
            'item,amount',
            'OPEN-' + opening + ',1',
            ...Array.from({ length: 20 }, (_, i) => 'item,' + i),
            'CLOSE-' + closing + ',3'
        ]
        const reportBytes = Buffer.from(lines.join('\r\n') + '\r\n')
        const shellUpload = { ...upload, data: 'data:text/csv;base64,' + reportBytes.toString('base64') }
        const inspect = 'Inspect the uploaded text with counts and edge samples.'
        const extra = Buffer.from('invoice,amount\nWest,' + randomUUID() + '\n')
        const otherUpload = { ...upload, name: 'sales west.csv', data: 'data:text/csv;base64,' + extra.toString('base64') }
        const inspection = await predict(a, inspect, [shellUpload, otherUpload], { chatId: shellChat })
        assert.equal(inspection.status, 200, inspection.body.message)
        const digest = createHash('sha256').update(reportBytes).digest('hex')
        assert.equal(
            inspection.body.text,
            'Upload inspection: ' +
                (reportBytes.length + extra.length) +
                ' bytes, ' +
                lines.length +
                ' lines, ' +
                opening +
                ' to ' +
                closing +
                ', SHA-256 ' +
                digest
        )
        const missing = await predict(b, inspect, undefined, { chatId: shellChat })
        assert.equal(missing.status, 422)
        assert.match(missing.body.message, /shell/i)
        assert(!JSON.stringify(missing.body).includes(opening) && !JSON.stringify(missing.body).includes(closing))
        assert(!JSON.stringify(missing.body).includes(digest))
        const pageText = 'BT /F1 12 Tf 20 50 Td (Synthetic signed upload) Tj ET\n'
        const objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
            `<< /Length ${pageText.length} >>\nstream\n${pageText}endstream`,
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
        ]
        let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
        const offsets = []
        for (const [index, body] of objects.entries()) {
            offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n')
            pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
        }
        const xref = pdf.length
        pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
        const binary = Buffer.from(pdf, 'latin1')
        const binaryFile = {
            type: 'file:full',
            name: 'report image.pdf',
            mime: 'application/pdf',
            data: 'data:application/pdf;base64,' + binary.toString('base64')
        }
        const pdfChat = randomUUID()
        const pdfRequest = 'Verify the SHA-256 checksum of my uploaded PDF.'
        const checksum = await predict(a, pdfRequest, [binaryFile], { chatId: pdfChat })
        assert.equal(checksum.status, 200, checksum.body.message)
        const binaryDigest = createHash('sha256').update(binary).digest('hex')
        assert.equal(checksum.body.text, binaryDigest + '  uploads/report image.pdf')
        const privateBinary = await predict(b, pdfRequest, undefined, { chatId: pdfChat })
        assert.equal(privateBinary.status, 422)
        assert(!JSON.stringify(privateBinary.body).includes(binaryDigest))
        // Cancel a real streaming prediction while the simulated model is preparing its first terminal call.
        const heldChat = randomUUID()
        const controller = new AbortController()
        const queue = new DatabaseSync(queueFile, { readOnly: true })
        const heldLabel = 'held-' + randomUUID()
        function heldJob() {
            return queue
                .prepare("SELECT id,status,cancel_requested FROM jobs WHERE instr(json_extract(payload,'$.input'),?)>0")
                .get(heldLabel)
        }
        async function waitFor(check) {
            for (let i = 0; i < 200; i++) {
                const result = check()
                if (result) return result
                await new Promise((resolve) => setTimeout(resolve, 25))
            }
            throw Error('The expected worker state was not observed.')
        }
        fs.writeFileSync(env.KRAKEN_UPLOAD_HOLD, '')
        const socket = fetch(url + 'prediction/' + outer.id, {
            method: 'POST',
            headers: { authorization: 'Bearer ' + a, 'content-type': 'application/json' },
            body: JSON.stringify({ chatId: heldChat, streaming: true, question: inspect + ' ' + heldLabel, uploads: [shellUpload] }),
            signal: controller.signal
        })
            .then((r) => {
                assert.equal(r.status, 200)
                assert.match(r.headers.get('content-type'), /text\/event-stream/)
                return r.text()
            })
            .catch((e) => assert.equal(e.name, 'AbortError'))
        try {
            await waitFor(() => fs.existsSync(env.KRAKEN_UPLOAD_HOLD + '.ready'))
            const job = heldJob()
            assert.equal(job.status, 'running')
            controller.abort()
            await waitFor(() => heldJob()?.cancel_requested === 1)
            fs.unlinkSync(env.KRAKEN_UPLOAD_HOLD)
            await waitFor(() => heldJob()?.status === 'cancelled')
            const calls = (id) =>
                queue
                    .prepare('SELECT event FROM job_events WHERE job_id=?')
                    .all(id)
                    .map((x) => JSON.parse(x.event))
                    .filter((e) => e.name === 'terminal' || e.tool === 'terminal')
            assert(
                queue
                    .prepare(
                        "SELECT 1 FROM job_events WHERE json_extract(event,'$.name')='terminal' OR json_extract(event,'$.tool')='terminal' LIMIT 1"
                    )
                    .get()
            )
            assert.equal(calls(job.id).length, 0)
        } finally {
            controller.abort()
            await socket
            fs.rmSync(env.KRAKEN_UPLOAD_HOLD, { force: true })
            queue.close()
        }
        await stopWorker()
        const modified = predict(a, 'Summarize the verified CSV by region.', [upload])
        modified.catch(() => {})
        await queued()
        for (const blob of fs.readdirSync(env.BLOB_STORAGE_PATH, { recursive: true }).filter((f) => f.endsWith('sales.csv')))
            fs.writeFileSync(path.join(env.BLOB_STORAGE_PATH, blob), 'region,amount\nSUBSTITUTED,707\n')
        start()
        const mismatch = await modified
        assert(mismatch.status >= 400)
        assert.match(mismatch.body.message, /could not be verified/i)
        assert(!JSON.stringify(mismatch.body).includes('SUBSTITUTED'))
        await stopWorker()
        const changed = predict(a, 'Summarize the verified CSV by region.', [upload])
        changed.catch(() => {})
        await queued()
        const blobs = fs.readdirSync(env.BLOB_STORAGE_PATH, { recursive: true }).filter((f) => f.endsWith('sales.csv'))
        assert(blobs.length > 0)
        const foreign = path.join(dir, 'unrelated.csv')
        fs.writeFileSync(foreign, 'region,amount\nUNRELATED,999\n')
        for (const blob of blobs) {
            const target = path.join(env.BLOB_STORAGE_PATH, blob)
            fs.unlinkSync(target)
            fs.symlinkSync(foreign, target)
        }
        start()
        const denied = await changed
        assert(denied.status >= 400)
        assert.match(denied.body.message, /could not be verified/i)
        assert(!JSON.stringify(denied.body).includes('UNRELATED'))

        await t.test('a code and file role exports its verified CSV only to the owning caller', async () => {
            const query = 'Export the uploaded rows as an ordered CSV.'
            const predictFile = async (token, reference, chatId) => {
                const form = new FormData()
                form.append('files', new Blob(['item,units\r\n"Order, ""' + reference + '""",17\r\n'], { type: 'text/csv' }), 'orders.csv')
                form.append('question', query)
                form.append('chatId', chatId)
                const r = await fetch(url + 'prediction/' + outer.id, {
                    method: 'POST',
                    headers: { authorization: 'Bearer ' + token },
                    body: form,
                    signal: AbortSignal.timeout(30000)
                })
                return { status: r.status, body: await r.json() }
            }
            const declined = await predictFile(a, randomUUID(), randomUUID())
            assert.equal(declined.status, 422, 'the original code-only role has no writable workspace')
            assert.deepEqual(declined.body.artifacts || [], [])

            // Use the normal saved role editor's field for this code and file assignment.
            python.data.inputs.enableFileAccess = true
            const updated = await request(url + 'chatflows/' + team.id, {
                method: 'PUT',
                cookie: login.cookie,
                body: { flowData: JSON.stringify(teamGraph) }
            })
            assert.equal(updated.status, 200)
            const commonChat = randomUUID(),
                deliveredChats = new Set()
            for (const [owner, other] of [
                [a, b],
                [b, a]
            ]) {
                const reference = 'ghp_QA' + randomUUID().replaceAll('-', '')
                const { status, body } = await predictFile(owner, reference, commonChat)
                assert.equal(status, 200, body.message)
                assert.equal(body.text, 'Your CSV is ready.')
                assert.deepEqual(
                    body.artifacts.map(({ type, name }) => [type, name]),
                    [['csv', 'orders.csv']]
                )
                assert.ok(body.sessionToken)
                deliveredChats.add(body.chatId)
                const stored = body.artifacts[0].data
                assert.ok(stored.startsWith('FILE-STORAGE::'))
                const params = new URLSearchParams({
                    chatflowId: outer.id,
                    chatId: body.chatId,
                    fileName: stored.slice('FILE-STORAGE::'.length)
                })
                const download = (token) =>
                    fetch(url + 'get-upload-file?' + params, {
                        headers: { authorization: 'Bearer ' + token, 'x-cuttlely-session-token': body.sessionToken }
                    })
                const file = await download(owner)
                assert.equal(file.status, 200)
                assert.deepEqual(
                    Buffer.from(await file.arrayBuffer()),
                    Buffer.from('Units,Reference\r\n17,"Order, ""' + reference + '"""\r\n')
                )
                const foreign = await download(other)
                assert.equal(foreign.status, 403)
                assert.ok(!(await foreign.text()).includes(reference))
            }
            assert.equal(deliveredChats.size, 2)
        })
    }
)

test('the sampler accepts only the exact packaged invocation and rechecks the current publication before returning bytes', async () => {
    const context = {
        managedFileOwner: 'verified-owner',
        sampleInputs: new Set(['uploads/sales.csv']),
        managedUploads: { 'uploads/sales.csv': Buffer.from('region,amount\nNorth,1\n').toString('base64') }
    }
    assert.equal(openUploadSampler({ ...context, replay: true }), null)
    assert.equal(openUploadSampler({ ...context, managedFileOwner: null }), null)
    let checks = 0
    context.assertNativeAuthority = () => {
        if (++checks === 2) throw Object.assign(Error('Published team changed.'), { code: 'harness_changed' })
    }
    const sample = openUploadSampler(context)
    const op = openNativeNumericCode({ codeExecution: true }, 'on-demand', sample)
    const source =
        'import subprocess\nprint(subprocess.check_output(["python", "uploads/sample_csv.py", "uploads/sales.csv"], text=True), end="")'
    for (const altered of [
        source.replace('uploads/sample_csv.py', '../sample_csv.py'),
        source.replace('uploads/sales.csv', 'uploads/other.csv'),
        source.replace('uploads/sales.csv', '/etc/other.csv'),
        source.replace('text=True', 'shell=True'),
        source + '\nprint(2)'
    ])
        assert.throws(() => op.validate('execute_code', { code: altered }), { code: 'native_unsupported' })
    assert.equal(checks, 0)
    await assert.rejects(op.execute('execute_code', { code: source }), { code: 'harness_changed' })
    assert.equal(checks, 2)
})

test('the verified CSV preview filters model output separately from the original input and captured bytes', async () => {
    const source = 'uploads/qa.csv'
    const token = 'ghp_' + 'QAFakeAbc123'.repeat(3)
    const content = Buffer.from('name,amount\n' + token + ',5\nordinary,8\n')
    const managedUploads = { [source]: content.toString('base64') }
    const sampler = openUploadSampler({
        managedFileOwner: 'fixture-owner',
        sampleInputs: new Set([source]),
        managedUploads,
        assertNativeAuthority() {}
    })
    const op = openNativeNumericCode({ codeExecution: true }, 'on-demand', sampler)
    const code =
        'import subprocess\nprint(subprocess.check_output(["python", "uploads/sample_csv.py", "uploads/qa.csv"], text=True), end="")'
    const result = JSON.parse(await op.execute('execute_code', { code }))
    assert.equal(result.status, 'success')
    assert.ok(!result.output.includes(token))
    assert.equal(result.output.split('ghp_QA...c123').length - 1, 2)
    assert.ok(result.output.includes("['ordinary', '8']"))
    assert.equal(result.stdout_bytes_total, Buffer.byteLength(result.output.replaceAll('ghp_QA...c123', token)))
    assert.deepEqual(Buffer.from(managedUploads[source], 'base64'), content)
    // At the report boundary only ten characters of the dummy would remain. The
    // formatter must recognize the full value before it produces this excerpt.
    const width = 4200
    const size = Buffer.byteLength('name,amount\n' + 'x'.repeat(width) + ',7\n')
    const heading = `path=${source}\nsize_bytes=${size}\nrow_count=1\nheaders=['name', 'amount']\nfirst_5_rows:\n  ['`
    const before = 'x'.repeat(3920 - heading.length - 11) + ' '
    const data = Buffer.from('name,amount\n' + (before + token + ' ').padEnd(width, 'x') + ',7\n')
    managedUploads[source] = data.toString('base64')
    const capped = JSON.parse(await op.execute('execute_code', { code }))
    const marker = '\n...[TRUNCATED by sample_csv.py hard cap]\n'
    assert.ok(capped.output.endsWith('ghp_QA...c' + marker))
    assert.equal(capped.stdout_bytes_total, 3920 + Buffer.byteLength(marker))
    assert.deepEqual(Buffer.from(managedUploads[source], 'base64'), data)
})

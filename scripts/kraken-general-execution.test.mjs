import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { matchesTurnType } from '../packages/harness/images.mjs'
import { bundledExecutorSelected } from '../packages/harness/runtime/native-bundled-executor.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

function readAcknowledgedFile(format, bytes) {
    return JSON.parse(
        execFileSync(
            '/usr/bin/python3',
            [
                '-IB',
                '-c',
                `
import io,json,sys
sys.path.insert(0,sys.argv[1])
kind=sys.argv[2]; data=io.BytesIO(sys.stdin.buffer.read())
if kind=='pptx':
 from pptx import Presentation
 deck=Presentation(data)
 text='\\n'.join(shape.text for slide in deck.slides for shape in slide.shapes if shape.has_text_frame)
 assert len(deck.slides)==3
 assert all(value in text for value in ['Example','137.25','2026-10-31'])
 result={'slides':len(deck.slides),'verified':True}
elif kind=='xlsx':
 from openpyxl import load_workbook
 book=load_workbook(data)
 assert book.sheetnames==['Example']
 sheet=book.active
 assert list(sheet.values)==[('Account','Amount','Source date'),('Example',137.25,'2026-10-31')]
 assert sheet['B2'].data_type=='n'
 book.close()
 result={'rows':2,'numeric':True,'verified':True}
else:
 from PIL import Image
 image=Image.open(data); image.load()
 assert image.format=='PNG' and image.width>=900 and image.height>=160
 colors=image.getcolors(4000000)
 assert colors and len(colors)>2
 result={'format':image.format,'width':image.width,'height':image.height,'verified':True}
print(json.dumps(result))`,
                process.env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets',
                format
            ],
            { input: bytes, encoding: 'utf8' }
        )
    )
}

function acknowledgementQuestion(format) {
    const description =
        format === 'pptx'
            ? 'Create a three-slide PPTX file containing account Example, amount 137.25 and source date 2026-10-31.'
            : format === 'xlsx'
            ? 'Create an XLSX workbook with worksheet Example and columns Account, Amount, Source date. Include Example, 137.25, 2026-10-31 with a numeric Amount.'
            : 'Create a PNG file containing a readable table with account Example, amount 137.25 and source date 2026-10-31.'
    return description + ' Give me the ' + format.toUpperCase() + ' download. PYTHON_AUTHORING_' + format.toUpperCase()
}
test(
    'signed router, agent, background and prediction routes execute general Python and shell without enrollment',
    {
        skip: process.env.CUTTLELY_TEST_BUNDLED_EXECUTOR_REQUIRED !== '1' && !bundledExecutorSelected(),
        timeout: 180000
    },
    async (t) => {
        assert.equal(bundledExecutorSelected(), true)
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-general-api-'))
        const port = await freePort(),
            base = `http://127.0.0.1:${port}`,
            url = base + '/api/v1/'
        const account = { email: 'execution@example.invalid', password: randomUUID() + 'Pa1!' }
        const key = randomUUID(),
            name = 'qa-general-execution',
            authoringName = 'qa-python-authoring'
        let server, worker
        let workerLog = ''
        t.after(async () => {
            if (worker && worker.exitCode === null && worker.signalCode === null) {
                const exited = once(worker, 'exit')
                worker.kill('SIGTERM')
                const timer = setTimeout(() => worker.kill('SIGKILL'), 4000)
                try {
                    await exited
                } finally {
                    clearTimeout(timer)
                }
            }
            await server?.stop()
            fs.rmSync(directory, { recursive: true, force: true })
        })
        const environment = dataEnv(directory, port, {
            DATABASE_TYPE: 'sqlite',
            CUTTLELY_INITIAL_OWNER_EMAIL: account.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: account.password,
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_LOCAL_ADMIN: 'true',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_AGENT_ENGINE_DEFAULT: 'native',
            CUTTLELY_NATIVE_PRIME_TEAMS: name + ',' + authoringName,
            CUTTLELY_NATIVE_ROLE_POLICY: 'strict',
            INBOUND_ACCESS_V2: 'on',
            KRAKEN_GENERAL_EXECUTION_KEY: key
        })
        environment.CUTTLELY_HARNESS_QUEUE = 'external'
        server = await startServer(root, environment, {
            preload: [path.join(root, 'scripts/fixtures/kraken-general-execution-provider.cjs')]
        })
        await waitForPing(base, server)
        const login = await request(url + 'auth/local/login', { method: 'POST', body: account })
        assert.equal(login.status, 200)
        const cookie = login.cookie
        async function post(route, body) {
            const result = await request(url + route, { method: 'POST', cookie, body, timeoutMs: 60000 }).catch((error) => {
                throw new Error(route + ': ' + error.message + '\n' + workerLog)
            })
            assert.ok(result.status >= 200 && result.status < 300, route + ' ' + result.status + ' ' + result.text.slice(0, 1000))
            return result.json
        }
        const credential = await post('credentials', { name: 'QA execution', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(root + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes = graph.nodes.filter((node) => node.data.name !== 'calculator')
        graph.edges = graph.edges.filter((edge) => edge.source !== 'calculator_0')
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        const role = graph.nodes.find((node) => node.data.name === 'harnessSpecialist').data.inputs
        Object.assign(role, { enableCodeExecution: true, enableShell: true, enableFileAccess: true })
        const saved = await post('chatflows', { name, type: 'HARNESS', isPublic: false, flowData: JSON.stringify(graph) })
        const authoringGraph = structuredClone(graph)
        Object.assign(authoringGraph.nodes.find((node) => node.data.name === 'harnessSpecialist').data.inputs, {
            enableShell: false,
            instructions:
                'Use general execute_code and installed Python libraries to create the requested files. Preserve the source date and numeric amount. Do not use a bounded renderer merely to verify a file.'
        })
        await post('chatflows', { name: authoringName, type: 'HARNESS', isPublic: false, flowData: JSON.stringify(authoringGraph) })
        const question =
            'Using only the supplied numbers 40 and 2, ask the file-creation specialist to execute Python, then an actual terminal command, then Python again in the shared workspace. In the first Python call set saved_value=40 and write 2 followed by a newline to output/input.txt. In the terminal call use a Bash pipeline to turn that file into output/result.csv containing exactly value,2 followed by a newline. In the final Python call read result.csv and print saved_value plus that number. Return the computed number and the real CSV download. This is a general execution test with caller-supplied data; no business lookup is needed.'
        async function check(run, { downloadRequired = false } = {}) {
            assert.equal(run.trace.engine, 'native')
            assert.equal(run.agents[0].status, 'completed', JSON.stringify(run.agents))
            const calls = run.trace.specialists.find((specialist) => specialist.name === 'math')?.tools || []
            assert.ok(
                calls.some((call) => call.name === 'execute_code' && call.status === 'done'),
                JSON.stringify(run.trace)
            )
            assert.ok(
                calls.some((call) => call.name === 'terminal' && call.status === 'done'),
                JSON.stringify(calls)
            )
            assert.equal(calls.filter((call) => call.name === 'execute_code').length, 2, 'completed Python cells must not replay')
            assert.equal(calls.filter((call) => call.name === 'terminal').length, 1)
            const csv = run.artifacts.find((artifact) => artifact.name === 'result.csv')
            assert.ok(csv, JSON.stringify(run.artifacts))
            if (downloadRequired) {
                assert.equal(csv.bytes, 8)
                assert.ok(csv.downloadUrl, JSON.stringify(csv))
                const download = await fetch(base + csv.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
                assert.equal(download.status, 200)
                assert.equal(await download.text(), 'value,2\n')
            } else {
                assert.equal(typeof csv.base64, 'string', 'inline predictions and synchronous runs retain verified file bytes')
                assert.equal(Buffer.from(csv.base64, 'base64').toString(), 'value,2\n')
            }
        }
        worker = spawn(
            process.execPath,
            ['-r', path.join(root, 'scripts/fixtures/kraken-general-execution-provider.cjs'), 'packages/harness/worker.mjs'],
            {
                cwd: root,
                env: environment,
                stdio: ['ignore', 'pipe', 'pipe']
            }
        )
        worker.stdout.on('data', (chunk) => {
            workerLog += chunk
        })
        worker.stderr.on('data', (chunk) => {
            workerLog += chunk
        })
        for (const mode of ['router', 'agent']) {
            await check(await post(`harnesses/${name}/runs`, { question, mode, chatId: randomUUID() }))
            await check(await background(question, mode), { downloadRequired: true })
            await check(await background('GENERAL_RECOVER_DOWNLOAD ' + question, mode), { downloadRequired: true })
            const refused = await request(url + `harnesses/${name}/runs`, {
                method: 'POST',
                cookie,
                body: { question: 'GENERAL_MISSING_DOWNLOAD ' + question, mode, chatId: randomUUID() },
                timeoutMs: 60000
            })
            assert.ok(refused.status >= 400, refused.text)
            assert.match(refused.text, /A requested file was not created/)
            assert.doesNotMatch(refused.text, /\[result\.csv\]|output\/result\.csv/)
            assert.ok(!refused.json?.artifacts?.some((file) => file.name === 'result.csv'))
        }
        // Async named runs retain a result and receive durable authenticated download URLs.
        // Synchronous named runs and both prediction routes legitimately deliver inline bytes.
        async function background(question, mode, harness = name, chatId = randomUUID()) {
            const submitted = await post(`harnesses/${harness}/runs/async`, { question, mode, chatId })
            let finished
            for (let attempt = 0; attempt < 300; attempt++) {
                const status = await request(base + submitted.resultUrl, { cookie })
                assert.equal(status.status, 200, status.text + workerLog)
                if (status.json.finished) {
                    finished = status.json
                    break
                }
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
            assert.ok(finished?.result, workerLog)
            const recorded = await request(base + submitted.statusUrl, { cookie })
            assert.equal(recorded.status, 200)
            return { ...finished.result, trace: recorded.json.trace }
        }
        // The real bundled interpreter and bounded authoring tools coexist on this saved role.
        // Actual Python files must satisfy the same completion guards and authenticated delivery.
        for (const mode of ['router', 'agent']) {
            for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'png']) {
                const question = `Create a ${format.toUpperCase()} file containing account Example, amount 137.25 and source date 2026-10-31. Use Python. PYTHON_AUTHORING_${format.toUpperCase()}`
                const run = await background(question, mode, authoringName)
                assert.equal(run.trace.engine, 'native')
                assert.equal(run.agents[0].status, 'completed', JSON.stringify(run.agents))
                const calls = run.trace.specialists.find((specialist) => specialist.name === 'math')?.tools || []
                assert.equal(calls.filter((call) => call.name === 'execute_code' && call.status === 'done').length, 1)
                assert.equal(
                    calls.some((call) => ['render_pdf', 'render_file', 'terminal'].includes(call.name)),
                    false
                )
                const artifact = run.artifacts.find((file) => file.type === format)
                assert.ok(artifact?.downloadUrl, JSON.stringify(run.artifacts))
                assert.equal(artifact.base64, undefined, 'retained runs deliver URLs instead of inline bytes')
                const download = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
                assert.equal(download.status, 200)
                const bytes = Buffer.from(await download.arrayBuffer())
                assert.equal(bytes.length, artifact.bytes)
                assert.ok(matchesTurnType(format, bytes), `${mode} Python ${format}`)
            }
        }
        for (const format of ['pdf', 'xlsx']) {
            const question = `Create a ${format.toUpperCase()} file with amount 137.25 and source date 2026-10-31 using Python. PYTHON_AUTHORING_${format.toUpperCase()}`
            const corrected = await background(question + ' AUTHORING_EARLY_EXIT', 'router', authoringName)
            assert.equal(corrected.agents[0].status, 'completed', JSON.stringify(corrected.agents))
            assert.equal(corrected.artifacts.length, 1)
            assert.equal(corrected.artifacts[0].type, format)
            const artifact = corrected.artifacts[0]
            assert.ok(artifact.downloadUrl)
            const download = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
            assert.equal(download.status, 200)
            const correctedBytes = Buffer.from(await download.arrayBuffer())
            assert.equal(correctedBytes.length, artifact.bytes)
            assert.ok(matchesTurnType(format, correctedBytes))
            const refused = await request(url + `harnesses/${authoringName}/runs`, {
                method: 'POST',
                cookie,
                body: { question: question + ' AUTHORING_MISSING_OUTPUT', mode: 'router', chatId: randomUUID() },
                timeoutMs: 60000
            })
            assert.equal(refused.status, 422, refused.text)
            assert.match(refused.text, /requested (?:file|PDF) was not created/i)
            assert.equal(refused.json.artifacts, undefined)
        }
        // A malformed bounded renderer call must reject its entire batch without
        // dispatching the valid Python companion. The same interpreter can then
        // author and verify the caller's workbook while keeping completed state.
        const repairQuestion =
            'Create an XLSX workbook with worksheet Example and columns Item, Amount, Source date. Include exactly Alpha, 10.5, 2026-10-31 and Beta, 20, 2026-10-31. Amount cells must be numeric. PYTHON_AUTHORING_XLSX'
        for (const mode of ['router', 'agent']) {
            const corrected = await background(repairQuestion + ' AUTHORING_RENDER_INPUT_RECOVER', mode, authoringName)
            assert.equal(corrected.trace.engine, 'native')
            assert.equal(corrected.agents[0].status, 'completed', JSON.stringify(corrected.agents))
            const calls = corrected.trace.specialists.find((specialist) => specialist.name === 'math')?.tools || []
            assert.equal(calls.filter((call) => call.name === 'execute_code' && call.status === 'done').length, 2)
            assert.equal(
                calls.some((call) => ['render_file', 'terminal'].includes(call.name)),
                false,
                'rejected calls never dispatch'
            )
            assert.equal(corrected.artifacts.length, 1, 'the rejected companion must not create an extra file')
            const artifact = corrected.artifacts[0]
            assert.equal(artifact.type, 'xlsx')
            assert.equal(artifact.name, 'repaired.xlsx')
            assert.ok(artifact.downloadUrl)
            const download = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
            assert.equal(download.status, 200)
            const bytes = Buffer.from(await download.arrayBuffer())
            assert.equal(bytes.length, artifact.bytes)
            assert.ok(matchesTurnType('xlsx', bytes))
            // Python reopened these exact bytes and checked Example, both literal
            // rows, native numeric cells and supplied source dates before hashing.
            const verifiedHash = /RENDER_INPUT_DOWNLOAD_SHA256:([a-f0-9]{64})/.exec(corrected.text)?.[1]
            assert.ok(verifiedHash, corrected.text)
            assert.equal(createHash('sha256').update(bytes).digest('hex'), verifiedHash)
            for (const marker of ['AUTHORING_RENDER_INPUT_EXHAUST', 'AUTHORING_RENDER_INPUT_NO_OUTPUT']) {
                const refused = await request(url + `harnesses/${authoringName}/runs`, {
                    method: 'POST',
                    cookie,
                    body: { question: repairQuestion + ' ' + marker, mode, chatId: randomUUID() },
                    timeoutMs: 60000
                })
                assert.equal(refused.status, 422, refused.text)
                assert.match(
                    refused.text,
                    marker === 'AUTHORING_RENDER_INPUT_EXHAUST'
                        ? /Use the requested file format with bounded text and rectangular tables/
                        : /requested (?:file|PDF) was not created/i
                )
                assert.equal(refused.json.artifacts, undefined, 'neither exhausted validation nor a no-op creates an artifact')
            }
        }
        // File-only completion uses verified artifacts rather than model acknowledgement prose.
        const staleChats = new Map()
        for (const mode of ['router', 'agent']) {
            for (const format of ['pptx', 'png', 'xlsx']) {
                for (const producer of ['python', 'renderer']) {
                    for (const acknowledgement of ['AUTHORING_ACK_EMPTY', 'AUTHORING_ACK_WHITESPACE']) {
                        const chatId = randomUUID()
                        const selected = producer === 'renderer' ? ' AUTHORING_ACK_RENDERER' : ''
                        const completed = await background(
                            acknowledgementQuestion(format) + ' ' + acknowledgement + selected,
                            mode,
                            authoringName,
                            chatId
                        )
                        assert.equal(completed.agents[0].status, 'completed', JSON.stringify(completed.agents))
                        const calls = completed.trace.specialists.find((specialist) => specialist.name === 'math')?.tools || []
                        const generated = calls.filter((call) => ['execute_code', 'render_file', 'render_pdf'].includes(call.name))
                        assert.equal(generated.length, 1, 'completed generation must not replay to obtain prose')
                        assert.equal(generated[0].name, producer === 'python' ? 'execute_code' : 'render_file')
                        assert.equal(generated[0].status, 'done')
                        assert.equal(
                            calls.some((call) => call.name === 'terminal'),
                            false
                        )
                        assert.equal(completed.artifacts.length, 1)
                        const artifact = completed.artifacts[0]
                        assert.equal(artifact.type, format)
                        assert.ok(artifact.downloadUrl)
                        assert.equal(artifact.base64, undefined, 'retained run delivers the real authenticated URL')
                        const downloaded = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
                        assert.equal(downloaded.status, 200)
                        const bytes = Buffer.from(await downloaded.arrayBuffer())
                        assert.equal(bytes.length, artifact.bytes)
                        assert.ok(matchesTurnType(format, bytes))
                        assert.equal(readAcknowledgedFile(format, bytes).verified, true)
                        if (format === 'xlsx' && producer === 'python' && acknowledgement === 'AUTHORING_ACK_EMPTY')
                            staleChats.set(mode, chatId)
                    }
                }
            }
            for (const marker of [
                'AUTHORING_ACK_NO_FILE',
                'AUTHORING_ACK_WRONG_FORMAT',
                'AUTHORING_ACK_FAILED_OUTPUT_ONLY',
                'AUTHORING_ACK_STALE_OUTPUT'
            ]) {
                const refused = await request(url + 'harnesses/' + authoringName + '/runs', {
                    method: 'POST',
                    cookie,
                    body: {
                        question: acknowledgementQuestion('xlsx') + ' AUTHORING_ACK_EMPTY ' + marker,
                        mode,
                        chatId: marker === 'AUTHORING_ACK_STALE_OUTPUT' ? staleChats.get(mode) : randomUUID()
                    },
                    timeoutMs: 60000
                })
                assert.equal(refused.status, 422, refused.text)
                assert.match(refused.text, /(?:requested (?:file|PDF) was not created|returned an empty answer)/i)
                assert.equal(refused.json.artifacts, undefined, 'missing, wrong, failed-only and prior-turn files cannot qualify')
            }
            const compound = await request(url + 'harnesses/' + name + '/runs', {
                method: 'POST',
                cookie,
                body: { question: 'GENERAL_EMPTY_ACK_COMPOUND ' + question, mode, chatId: randomUUID() },
                timeoutMs: 60000
            })
            assert.equal(compound.status, 422, compound.text)
            assert.match(compound.text, /returned an empty answer/)
            assert.equal(compound.json.artifacts, undefined, 'a file receipt cannot replace the separately requested computed answer')
        }
        const keys = await post('apikey', {
            keyName: 'execution-client',
            permissions: ['chatflows:view'],
            accessPolicy: { scopes: ['predict', 'harness:run'] },
            resources: [{ resourceType: 'HARNESS', resourceId: saved.id }]
        })
        const token = keys.find((entry) => entry.keyName === 'execution-client').apiKey
        const response = await fetch(url + 'prediction/' + saved.id, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
            body: JSON.stringify({ question, chatId: randomUUID() })
        })
        const predicted = await response.json()
        assert.equal(response.status, 200, JSON.stringify(predicted))
        await check(predicted)
        await check(await post('internal-prediction/' + saved.id, { question, chatId: randomUUID() }))
    }
)

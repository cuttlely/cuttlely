import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fileOnlyArtifactRequest } from '../run.mjs'
import { managedFilesReady } from './native-files.mjs'
import { matchesTurnType } from '../images.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from '../../../scripts/upgrade-check.mjs'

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

function context(question) {
    return {
        nativeSpecialists: true,
        roster: { workspaceId: 'workspace' },
        recall: { receipt: { ownerScope: 'signed' } },
        assertNativeAuthority() {},
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question } }
    }
}

test('artifact acknowledgement eligibility preserves literal file content and Python authoring choices', () => {
    for (const question of [
        'Create a three-slide PPTX file containing account Example, amount 137.25 and source date 2026-10-31. Give me the PPTX download.',
        'Create an XLSX workbook with worksheet Example and columns Account, Amount, Source date. Include Example, 137.25, 2026-10-31 with a numeric Amount.',
        'Create a PNG file containing a readable table. Give me the PNG download.',
        'Create a DOCX file with the supplied text. Use Python.'
    ])
        assert.equal(fileOnlyArtifactRequest(context(question)), true, question)
})

test('file acknowledgement cannot replace computation, source work, structured answers or editing', () => {
    for (const question of [
        'Create a CSV file and return the computed number.',
        'Create a CSV file. Return results in chat.',
        'Create a CSV file. Also calculate the sum and row count.',
        'Execute Python, run a shell command, then create a CSV file.',
        'Run a SQL query and create an XLSX file.',
        'Return only JSON with keys file and amount. Create an XLSX file.',
        'Return exactly this text. Create a PNG file.',
        'Edit only this title: Create a PNG file.',
        'Create a DOCX file and then explain what changed.',
        'Create a PNG file. What is the answer?',
        'Create a PNG image. Explain why this is useful in the final response.',
        'Create a PNG file. Please tell me what changed.',
        'Do not create a PNG file.',
        'Example request: Create a PPTX file.',
        'Explain how to create a PDF file.',
        'Calculate 19 plus 7.'
    ])
        assert.equal(fileOnlyArtifactRequest(context(question)), false, question)
})

test('file acknowledgement eligibility requires the original admitted caller turn', () => {
    const base = context('Create a PNG file.')
    for (const change of [
        { nativeSpecialists: false },
        { replay: true },
        { roster: {} },
        { recall: { receipt: {} } },
        { assertNativeAuthority: undefined },
        { moduleOptions: { nativeSourceTurn: { question: 'Create a PNG file.', directCallerQuestion: false } } }
    ])
        assert.equal(fileOnlyArtifactRequest({ ...base, ...change }), false)
})

test('missing source predecessors exclude blank file acknowledgements without rejecting author recovery', () => {
    const c = context('Create a PNG file.')
    assert.equal(fileOnlyArtifactRequest(c, 'author', true), false)
    c.nativePrime = true
    for (const status of ['failed', 'cancelled']) {
        c.nativeResults = [{ name: 'source', status }]
        assert.equal(fileOnlyArtifactRequest(c, 'author'), false)
        c.nativeResults = [{ name: 'author', status }]
        assert.equal(fileOnlyArtifactRequest(c, 'author'), true)
    }
    c.nativeResults = [{ name: 'source', status: 'completed' }]
    assert.equal(fileOnlyArtifactRequest(c, 'author'), true)
})

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const assetsReady = managedFilesReady() && fs.existsSync(process.env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets')
test(
    'real bounded renderers deliver requested files after empty or whitespace final acknowledgements in both modes',
    { skip: !assetsReady && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1', timeout: 60000 },
    async (t) => {
        assert.ok(assetsReady, 'Provision native renderer libraries')
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-file-ack-'))
        const port = await freePort(),
            base = 'http://127.0.0.1:' + port,
            endpoint = base + '/api/v1/',
            name = 'qa-file-ack'
        const auth = { email: 'file-ack@example.invalid', password: randomUUID() + 'P51z!' }
        const key = randomUUID()
        let server
        t.after(async () => {
            await server?.stop()
            fs.rmSync(directory, { recursive: true, force: true })
        })
        server = await startServer(
            repository,
            dataEnv(directory, port, {
                DATABASE_TYPE: 'sqlite',
                CUTTLELY_INITIAL_OWNER_EMAIL: auth.email,
                CUTTLELY_INITIAL_OWNER_PASSWORD: auth.password,
                CUTTLELY_LOCAL_USERS: 'true',
                CUTTLELY_LOCAL_ADMIN: 'true',
                CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
                CUTTLELY_AGENT_ENGINE_DEFAULT: 'native',
                CUTTLELY_NATIVE_PRIME_TEAMS: name,
                CUTTLELY_NATIVE_ROLE_POLICY: 'strict',
                INBOUND_ACCESS_V2: 'on',
                KRAKEN_GENERAL_EXECUTION_KEY: key
            }),
            { preload: [path.join(repository, 'scripts/fixtures/kraken-general-execution-provider.cjs')] }
        )
        await waitForPing(base, server)
        const login = await request(endpoint + 'auth/local/login', { method: 'POST', body: auth })
        assert.equal(login.status, 200)
        const cookie = login.cookie
        async function post(route, body) {
            const response = await request(endpoint + route, { method: 'POST', cookie, body, timeoutMs: 30000 })
            assert.ok(response.status >= 200 && response.status < 300, route + ': ' + response.text)
            return response.json
        }
        const credential = await post('credentials', { name: 'QA file ack', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(repository + '/samples/harnesses/calculator.canvas.json')).flowData)
        graph.nodes = graph.nodes.filter((node) => node.data.name !== 'calculator')
        graph.edges = graph.edges.filter((edge) => edge.source !== 'calculator_0')
        graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
        Object.assign(graph.nodes.find((node) => node.data.name === 'harnessSpecialist').data.inputs, {
            enableFileAccess: true,
            enableCodeExecution: true,
            enableShell: false
        })
        await post('chatflows', { name, type: 'HARNESS', isPublic: false, flowData: JSON.stringify(graph) })
        for (const mode of ['router', 'agent'])
            for (const format of ['pptx', 'png', 'xlsx'])
                for (const ack of ['AUTHORING_ACK_EMPTY', 'AUTHORING_ACK_WHITESPACE']) {
                    const question =
                        (format === 'pptx' ? 'Create a three-slide PPTX file.' : 'Create an ' + format.toUpperCase() + ' file.') +
                        ' Include account Example, amount 137.25 and source date 2026-10-31. Give me the download. PYTHON_AUTHORING_' +
                        format.toUpperCase() +
                        ' AUTHORING_ACK_RENDERER ' +
                        ack
                    const submitted = await post('harnesses/' + name + '/runs/async', { question, mode, chatId: randomUUID() })
                    let final
                    for (let attempt = 0; attempt < 300; attempt++) {
                        const response = await request(base + submitted.resultUrl, { cookie })
                        assert.equal(response.status, 200)
                        if (response.json.finished) {
                            final = response.json
                            break
                        }
                        await new Promise((resolve) => setTimeout(resolve, 100))
                    }
                    assert.ok(final?.result, JSON.stringify(final))
                    const run = final.result
                    assert.equal(run.agents[0].status, 'completed', JSON.stringify(run))
                    const recorded = await request(base + submitted.statusUrl, { cookie })
                    assert.equal(recorded.status, 200)
                    const calls = recorded.json.trace.specialists
                        .find((role) => role.name === 'math')
                        .tools.filter((tool) => tool.name === 'render_file')
                    assert.equal(calls.length, 1, 'acknowledgement cannot replay generation')
                    assert.equal(calls[0].status, 'done')
                    assert.equal(run.artifacts.length, 1)
                    const artifact = run.artifacts[0]
                    assert.equal(artifact.type, format)
                    assert.ok(artifact.downloadUrl)
                    const download = await fetch(base + artifact.downloadUrl, { headers: { cookie, 'x-request-from': 'internal' } })
                    assert.equal(download.status, 200)
                    const bytes = Buffer.from(await download.arrayBuffer())
                    assert.equal(bytes.length, artifact.bytes)
                    assert.ok(matchesTurnType(format, bytes))
                    assert.equal(readAcknowledgedFile(format, bytes).verified, true)
                }
    }
)

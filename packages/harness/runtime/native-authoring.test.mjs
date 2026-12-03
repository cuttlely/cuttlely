import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { openNativeAuthoring } from './native-authoring.mjs'
import { NativeAuthoringInputError } from './native-authoring-input.mjs'
import { runNativeToolLoop } from './native-prime.mjs'
import { HarnessError } from '../errors.mjs'
import { artifactFormatsInRequest, documentFormatsInRequest } from './native-pin-presentation.mjs'

const role = { name: 'author', fileAccess: true, codeExecution: true }
const assets = process.env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets'
const physical = {
    skip: !existsSync(assets + '/docx') && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1' ? 'report libraries unavailable' : false
}
const table = [['Account', 'Amount', 'Active', 'Source date'], [['Example', 214934.93, true, '2026-10-31']]]
function context(format = 'docx') {
    return {
        checkRole() {},
        assertNativeAuthority() {},
        nativeSpecialists: true,
        recall: { receipt: { ownerScope: 'signed' } },
        roster: { workspaceId: 'workspace' },
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question: `Create a ${format} file.` } }
    }
}
function args(format) {
    return { name: `report.${format}`, format, title: 'Verified results', blocks: [['table', table]] }
}

test('file requests preserve Office-only query projections and ignore quoted, JSON and editing tasks', () => {
    assert.deepEqual(artifactFormatsInRequest('Create a PDF, PowerPoint, DOCX, XLSX, CSV and PNG.'), [
        'pptx',
        'pdf',
        'docx',
        'xlsx',
        'csv',
        'png'
    ])
    assert.deepEqual(documentFormatsInRequest('Create a CSV and PNG.'), [])
    assert.deepEqual(artifactFormatsInRequest('Create an XSLX file.'), ['xlsx'])
    for (const q of [
        'Edit this title: Create a PNG.',
        'Return JSON with keys format and value.',
        'Do not create a DOCX.',
        'Example request: Create a PPTX.',
        'Explain how PNG compression works.'
    ]) {
        const c = context()
        c.moduleOptions.nativeSourceTurn.question = q
        assert.equal(openNativeAuthoring(c, role), null, q)
    }
    for (const change of [{ codeExecution: false }, { fileAccess: false }, { shell: true }, { browser: true }, { trustedOutputs: [{}] }])
        assert.equal(openNativeAuthoring(context(), { ...role, ...change }), null)
})

test('file authoring rejects paths, executable payloads, unrequested formats and malformed data', () => {
    const tool = openNativeAuthoring(context(), role)
    for (const change of [
        { name: '../report.docx' },
        { name: '/tmp/report.docx' },
        { code: 'import os' },
        { format: 'xlsx' },
        { blocks: [['image', 'https://example.invalid/private.png']] },
        { blocks: [['table', [['a'], [['x', 'extra']]]]] }
    ])
        assert.throws(() => tool.validate({ ...args('docx'), ...change }), { code: 'native_unsupported' })
    const c = context()
    const revoked = openNativeAuthoring(c, role)
    c.assertNativeAuthority = () => {
        throw Error('revoked')
    }
    assert.throws(() => revoked.validate(args('docx')), /revoked/)
})

test('revocation during rendering prevents publication', async () => {
    const c = context('csv')
    const tool = openNativeAuthoring(c, role, {
        render: async () => {
            c.assertNativeAuthority = () => {
                throw Error('changed')
            }
            return { base64: Buffer.from('Account\r\nExample\r\n').toString('base64') }
        }
    })
    await assert.rejects(tool.execute(args('csv')), /changed/)
    assert.deepEqual(tool.artifacts(), [])
})

for (const format of ['docx', 'xlsx', 'pptx', 'csv', 'png'])
    test(`bundled ${format} renders readable native content`, physical, async () => {
        const tool = openNativeAuthoring(context(format), role)
        const response = await tool.execute(args(format))
        assert.equal(response.error, false, response.content)
        const [artifact] = tool.artifacts()
        assert.equal(artifact.name, `report.${format}`)
        const parsed = JSON.parse(
            execFileSync(
                '/usr/bin/python3',
                [
                    '-IB',
                    '-c',
                    `
import sys,io,json
sys.path.insert(0,sys.argv[1])
fmt=sys.argv[2]; data=sys.stdin.buffer.read(); stream=io.BytesIO(data)
if fmt=='docx':
 from docx import Document
 doc=Document(stream); result={'text':[p.text for p in doc.paragraphs],'rows':[[[c.text for c in r.cells] for r in t.rows] for t in doc.tables]}
elif fmt=='xlsx':
 from openpyxl import load_workbook
 b=load_workbook(stream); s=b.active; result={'rows':list(s.values),'freeze':s.freeze_panes,'filter':s.auto_filter.ref,'type':s['B2'].data_type}
elif fmt=='pptx':
 from pptx import Presentation
 p=Presentation(stream); result={'slides':len(p.slides),'rows':[[[c.text for c in r.cells] for r in sh.table.rows] for sl in p.slides for sh in sl.shapes if sh.has_table]}
elif fmt=='csv':
 import csv
 result={'rows':list(csv.reader(io.StringIO(data.decode('utf-8'))))}
else:
 from PIL import Image
 im=Image.open(stream); im.load(); result={'format':im.format,'size':im.size,'colors':len(im.getcolors(5000000))}
print(json.dumps(result))`,
                    assets,
                    format
                ],
                { input: Buffer.from(artifact.base64, 'base64'), encoding: 'utf8' }
            )
        )
        if (format === 'png') {
            assert.equal(parsed.format, 'PNG')
            assert.equal(parsed.size[0], 1200)
            assert.ok(parsed.colors > 2)
            const layout = JSON.parse(
                execFileSync(
                    '/usr/bin/python3',
                    [
                        '-IB',
                        fileURLToPath(new URL('../../../scripts/fixtures/native-png-table.py', import.meta.url)),
                        assets,
                        fileURLToPath(new URL('./managed-files/authored_file.py', import.meta.url))
                    ],
                    { input: Buffer.from(artifact.base64, 'base64'), encoding: 'utf8', timeout: 10000 }
                )
            )
            assert.equal(layout.physicalFormat, 'PNG')
            assert.ok(layout.physicalColumnGridPixels >= 100)
            assert.ok(layout.physicalRowGridBands >= 3)
            assert.equal(layout.cellAndBoundsTests, 6)
        } else {
            assert.ok(JSON.stringify(parsed.rows).includes('214934.93'))
            assert.ok(JSON.stringify(parsed.rows).includes('2026-10-31'))
            assert.ok(JSON.stringify(parsed.rows).includes('Example'))
        }
        if (format === 'xlsx') {
            assert.equal(parsed.type, 'n')
            assert.equal(parsed.freeze, 'A2')
            assert.equal(parsed.filter, 'A1:D2')
            assert.equal(parsed.rows[1][2], true)
        }
        if (format === 'pptx') assert.equal(parsed.slides, 1)
        assert.throws(() => tool.validate(args(format)), { code: 'native_unsupported' })
    })

test('Excel strings cannot become external formulas and CSV escapes spreadsheet commands', physical, async () => {
    for (const format of ['xlsx', 'csv']) {
        const tool = openNativeAuthoring(context(format), role)
        const input = {
            ...args(format),
            blocks: [['table', [['Value'], [['=HYPERLINK("https://example.invalid", "click")'], ['0042'], [-2.5], [null]]]]]
        }
        const result = await tool.execute(input)
        assert.equal(result.error, false, result.content)
        const [artifact] = tool.artifacts()
        if (format === 'csv') assert.match(Buffer.from(artifact.base64, 'base64').toString(), /'=HYPERLINK/)
        else {
            const parsed = JSON.parse(
                execFileSync(
                    '/usr/bin/python3',
                    [
                        '-IB',
                        '-c',
                        'import sys,io,json;sys.path.insert(0,sys.argv[1]);from openpyxl import load_workbook;s=load_workbook(io.BytesIO(sys.stdin.buffer.read())).active;print(json.dumps([[s.cell(i,1).value,s.cell(i,1).data_type] for i in range(2,6)]))',
                        assets
                    ],
                    { input: Buffer.from(artifact.base64, 'base64'), encoding: 'utf8' }
                )
            )
            assert.equal(parsed[0][1], 's')
            assert.equal(parsed[1][0], '0042')
            assert.equal(parsed[2][0], -2.5)
            assert.equal(parsed[3][0], null)
        }
    }
})

const proposedCall = (id, name, args) => ({ id, function: { name, arguments: JSON.stringify(args) } })
const proposedTurn = (...toolCalls) => ({ content: '', toolCalls })
const loopTools = ['execute_code', 'render_file'].map((name) => ({ function: { name } }))

test('malformed renderer input rejects the whole batch and correction preserves completed work', async () => {
    const tool = openNativeAuthoring(context('xlsx'), role)
    const invalid = { ...args('xlsx'), name: 'output/report.xlsx' }
    const valid = args('xlsx')
    const queued = [],
        executed = []
    let turns = 0
    const output = await runNativeToolLoop({
        messages: [],
        tools: loopTools,
        maxCalls: 8,
        validateCall: (name, input) => {
            if (name === 'render_file') tool.validate(input)
        },
        complete: async (history) => {
            turns++
            if (turns === 1) return proposedTurn(proposedCall('prior', 'execute_code', { code: 'already completed' }))
            if (turns === 2)
                return proposedTurn(
                    proposedCall('held', 'execute_code', { code: 'must not run' }),
                    proposedCall('invalid', 'render_file', invalid)
                )
            if (turns === 3) {
                const feedback = history.slice(-2)
                assert.deepEqual(
                    feedback.map((entry) => entry.tool_call_id),
                    ['held', 'invalid']
                )
                for (const entry of feedback) {
                    const error = JSON.parse(entry.content)
                    assert.equal(error.executed, false)
                    assert.match(error.error, /entire tool batch was not executed/)
                    assert.match(error.correction, /bounded text and rectangular tables/)
                }
                assert.equal(history.find((entry) => entry.tool_call_id === 'prior').content, 'confirmed prior')
                return proposedTurn(proposedCall('corrected', 'render_file', valid))
            }
            return { content: 'The requested file is ready.', toolCalls: [] }
        },
        queueCall: (name) => {
            queued.push(name)
            return { name }
        },
        execute: (name, input) => {
            executed.push([name, input])
            return 'confirmed ' + (name === 'execute_code' ? 'prior' : 'file')
        }
    })
    assert.equal(output, 'The requested file is ready.')
    assert.deepEqual(queued, ['execute_code', 'render_file'])
    assert.deepEqual(executed, [
        ['execute_code', { code: 'already completed' }],
        ['render_file', valid]
    ])
})

test('renderer input correction stops after two feedback turns and consumes the normal call budget', async () => {
    for (const maxCalls of [10, 2]) {
        let turns = 0,
            executions = 0,
            queued = 0
        await assert.rejects(
            runNativeToolLoop({
                messages: [],
                tools: loopTools,
                maxCalls,
                limitCode: 'tool_limit',
                complete: async () => {
                    turns++
                    return proposedTurn(proposedCall('bad-' + turns, 'render_file', {}))
                },
                validateCall: () => {
                    throw new NativeAuthoringInputError('Use the declared renderer schema.')
                },
                queueCall: () => {
                    queued++
                },
                execute: () => {
                    executions++
                }
            }),
            { code: maxCalls === 2 ? 'tool_limit' : 'native_unsupported' }
        )
        assert.equal(turns, 3)
        assert.equal(executions, 0)
        assert.equal(queued, 0)
    }
})

test('authority, ordinary validation, unavailable tools and malformed JSON remain fatal before dispatch', async () => {
    for (const failure of ['authority', 'ordinary', 'unavailable', 'json', 'aborted']) {
        let turns = 0,
            queued = 0,
            executions = 0
        const controller = new AbortController()
        const expected =
            failure === 'authority'
                ? 'harness_changed'
                : failure === 'unavailable'
                ? 'forbidden'
                : failure === 'json'
                ? 'bad_task'
                : failure === 'aborted'
                ? 'aborted'
                : 'native_unsupported'
        await assert.rejects(
            runNativeToolLoop({
                messages: [],
                tools: loopTools,
                maxCalls: 8,
                signal: controller.signal,
                complete: async () => {
                    turns++
                    const call = proposedCall('bad', failure === 'unavailable' ? 'ungranted' : 'render_file', {})
                    if (failure === 'json') call.function.arguments = '{'
                    return proposedTurn(call)
                },
                validateCall: () => {
                    if (failure === 'aborted') {
                        controller.abort(new HarnessError('aborted', 'Stopped.'))
                        throw new NativeAuthoringInputError('Do not retry a stopped request.')
                    }
                    throw new HarnessError(expected, 'Validation failed closed.')
                },
                queueCall: () => {
                    queued++
                },
                execute: () => {
                    executions++
                }
            }),
            { code: expected }
        )
        assert.equal(turns, 1)
        assert.equal(queued, 0)
        assert.equal(executions, 0)
    }
})

test('renderer backend failure is never retried by the input-correction path', async () => {
    let turns = 0,
        executions = 0
    await assert.rejects(
        runNativeToolLoop({
            messages: [],
            tools: loopTools,
            maxCalls: 8,
            complete: async () => {
                turns++
                return proposedTurn(proposedCall('valid', 'render_file', args('xlsx')))
            },
            validateCall: (name, input) => openNativeAuthoring(context('xlsx'), role).validate(input),
            execute: () => {
                executions++
                throw new NativeAuthoringInputError('Execution failed after dispatch.')
            }
        }),
        { code: 'native_unsupported' }
    )
    assert.equal(turns, 1)
    assert.equal(executions, 1)
})

test('completed renderer output and exhausted render attempts cannot request input corrections', async () => {
    const completed = openNativeAuthoring(context('csv'), role, {
        render: async () => ({ base64: Buffer.from('Item,Amount\r\nExample,10.5\r\n').toString('base64') })
    })
    await completed.execute({ ...args('csv'), blocks: [['table', [['Item', 'Amount'], [['Example', 10.5]]]]] })
    assert.throws(
        () => completed.validate(args('csv')),
        (error) => error.code === 'native_unsupported' && !(error instanceof NativeAuthoringInputError)
    )
    const exhausted = openNativeAuthoring(context('csv'), role, { render: async () => ({ error: 'Layout unavailable.' }) })
    for (let attempt = 0; attempt < 2; attempt++) assert.equal((await exhausted.execute(args('csv'))).error, true)
    assert.throws(
        () => exhausted.validate(args('csv')),
        (error) => error.code === 'native_unsupported' && !(error instanceof NativeAuthoringInputError)
    )
    assert.deepEqual(exhausted.artifacts(), [])
})

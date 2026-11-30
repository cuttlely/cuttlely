import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { openNativeAuthoring } from './native-authoring.mjs'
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

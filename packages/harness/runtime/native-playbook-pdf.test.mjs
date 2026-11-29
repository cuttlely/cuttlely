import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { openPlaybookPdf, publishedPdfOnly } from './native-playbook-pdf.mjs'

const source = `import io
import os
import tempfile
from pathlib import Path
from html import escape
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table
from reportlab.lib.styles import ParagraphStyle

def annual(folder, name, title, blocks, limit=None, subtitle='', links=None):
    stream = io.BytesIO()
    style = ParagraphStyle('body', fontName='Helvetica', fontSize=11)
    story = [Paragraph(escape(title), style)]
    for kind, content in blocks:
        if kind == 'table':
            headers, rows = content
            story.append(Table([headers] + rows))
        else:
            story.append(Paragraph(escape(content), style))
    SimpleDocTemplate(stream, title=title).build(story)
    body = stream.getvalue()
    with tempfile.NamedTemporaryFile(dir=Path(folder), delete=False) as tmp:
        tmp.write(body)
        pending = tmp.name
    os.replace(pending, Path(folder)/name)
    return {'name':name,'bytes':len(body),'pages':1}`

const question = 'Make a PDF titled Workshop. Include an Agenda paragraph. Columns are Location and Units. North 18; South 38.'
const args = {
    name: 'report.pdf',
    title: 'Workshop',
    blocks: [
        ['p', 'Agenda'],
        [
            'table',
            [
                ['Location', 'Units'],
                [
                    ['North', '18'],
                    ['South', '38']
                ]
            ]
        ]
    ]
}
const role = { name: 'writer', fileAccess: true, codeExecution: true, playbooks: [{ content: '```python\n' + source + '\n```' }] }
function context() {
    return {
        checkRole() {},
        assertNativeAuthority() {},
        nativeSpecialists: true,
        recall: { receipt: { ownerScope: 'signed' } },
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question } },
        roster: { workspaceId: 'workspace' }
    }
}

test('published PDF comes from one eligible assigned playbook and the direct caller', () => {
    const contextValue = context()
    for (const override of [
        { codeExecution: false },
        { fileAccess: false },
        { shell: true },
        { browser: true },
        { trustedOutputs: [{}] },
        { playbooks: [] },
        { playbooks: [...role.playbooks, { content: role.playbooks[0].content.replace('annual(', 'monthly(') }] }
    ]) {
        assert.equal(openPlaybookPdf(contextValue, { ...role, ...override }), null)
    }
    for (const change of [
        (c) => {
            c.replay = true
        },
        (c) => {
            c.recall = null
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.directCallerQuestion = false
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = 'Do not make a PDF.'
        }
    ]) {
        const c = context()
        change(c)
        assert.equal(openPlaybookPdf(c, role), null)
    }
    const pdf = openPlaybookPdf(contextValue, role)
    pdf.validate(args)
    for (const values of [[['North', '38']], [['South', '8']], [['East', '18']]]) {
        assert.throws(() => pdf.validate({ ...args, blocks: [['table', [['Location', 'Units'], values]]] }), { code: 'native_unsupported' })
    }
    assert.throws(() => pdf.validate({ ...args, source: source }), { code: 'native_unsupported' })
    assert.throws(() => pdf.validate({ ...args, name: '../report.pdf' }), { code: 'native_unsupported' })
    assert.throws(() => pdf.validate({ ...args, references: ['https://example.invalid/other'] }), { code: 'native_unsupported' })
    contextValue.assertNativeAuthority = () => {
        throw Error('revoked')
    }
    assert.throws(() => pdf.validate(args), /revoked/)
})

const installed =
    existsSync(new URL('./analysis-assets/current/reportlab.cwasm', import.meta.url)) ||
    existsSync('/opt/cuttlely-analysis-assets/current/reportlab.cwasm') ||
    existsSync('/opt/cuttlely-analysis-assets/reportlab.cwasm')
test(
    'the installed no-import PDF component runs the published layout and checks its result',
    {
        skip: !installed && process.env.CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED !== '1' ? 'document component unavailable' : false
    },
    async () => {
        const pdf = openPlaybookPdf(context(), role)
        const response = await pdf.execute(args)
        assert.equal(response.error, false)
        assert.equal(JSON.parse(response.content).pages, 1)
        const artifact = pdf.artifact()
        assert.equal(artifact.name, 'report.pdf')
        assert.equal(artifact.mime, 'application/pdf')
        assert.equal(Buffer.from(artifact.base64, 'base64').subarray(0, 5).toString(), '%PDF-')
        assert.throws(() => pdf.validate(args), { code: 'native_unsupported' })
        const unsupported = {
            ...role,
            playbooks: [{ content: role.playbooks[0].content.replace('import io', 'import statistics\nimport io') }]
        }
        const refused = openPlaybookPdf(context(), unsupported)
        await assert.rejects(refused.execute(args), { code: 'native_unsupported' })
        assert.equal(refused.artifact(), undefined)
    }
)

test('a full file, code, shell and browser role can select only the published PDF operation', () => {
    const mixed = { ...role, shell: true, browser: true }
    assert.ok(publishedPdfOnly(context(), mixed))
    for (const override of [
        { fileAccess: false },
        { codeExecution: false },
        { browser: false },
        { shell: false },
        { mcpServers: [{}] },
        { modules: [{}] },
        { pinFirst: true },
        { trustedOutputs: [{}] }
    ]) {
        assert.ok(!publishedPdfOnly(context(), { ...mixed, ...override }))
    }
    const c = context()
    c.moduleOptions.nativeSourceTurn.question += ' Browse the website for the rest.'
    assert.ok(!publishedPdfOnly(c, mixed))
})

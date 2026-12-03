import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { openNativePdf, requestedPdfPageLimit } from './native-pdf.mjs'
import { NativeAuthoringInputError } from './native-authoring-input.mjs'
import { runNativeToolLoop } from './native-prime.mjs'

const question = 'Create a one-page PDF briefing explaining how namespaces help separate teams. Give me the PDF download.'
const role = { name: 'assets', codeExecution: true, fileAccess: true }
const url = 'https://docs.example.invalid/namespaces'
const args = {
    name: 'briefing.pdf',
    title: 'Namespaces and Team Separation',
    blocks: [
        ['p', 'Namespaces provide separate administrative spaces for teams.'],
        [
            'table',
            [
                ['Namespace', 'Team'],
                [
                    ['team-a/', 'Team A'],
                    ['team-b/', 'Team B']
                ]
            ]
        ],
        ['bullet', 'Scope policies and secrets to the appropriate namespace.']
    ]
}
function context() {
    return {
        checkRole() {},
        assertNativeAuthority() {},
        nativeSpecialists: true,
        recall: { receipt: { ownerScope: 'signed-fixture' } },
        roster: { workspaceId: 'workspace' },
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question } }
    }
}

test('the packaged PDF operation accepts authored briefing content without an offline worker or a published Python helper', () => {
    const pdf = openNativePdf(context(), role, { sources: () => [{ name: url }] })
    assert.equal(pdf.tool.function.name, 'render_pdf')
    assert.deepEqual(pdf.validate(args), { ...args, pageLimit: 1, references: [url] })
    for (const change of [{ codeExecution: false }, { fileAccess: false }, { shell: true }, { browser: true }, { trustedOutputs: [{}] }])
        assert.equal(openNativePdf(context(), { ...role, ...change }), null)
    for (const change of [
        (c) => {
            c.checkRole = undefined
        },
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
            c.moduleOptions.nativeSourceTurn.question = 'Return only JSON with the requested account and amount.'
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = 'Edit this title: Make a PDF for the customer.'
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = 'Do not create a PDF.'
        }
    ]) {
        const c = context()
        change(c)
        assert.equal(openNativePdf(c, role), null)
    }
})

test('PDF input cannot select code, host paths, mismatched tables or another caller’s citation', () => {
    const pdf = openNativePdf(context(), role, { sources: () => [{ name: url }] })
    for (const input of [
        { ...args, name: '../briefing.pdf' },
        { ...args, name: '/tmp/briefing.pdf' },
        { ...args, source: 'import os' },
        { ...args, pageLimit: 2 },
        { ...args, references: ['https://other.example.invalid/private'] },
        { ...args, blocks: [['table', [['Team'], [['Team A', 'wrong column']]]]] },
        { ...args, blocks: [['image', 'https://other.example.invalid/image.png']] }
    ])
        assert.throws(() => pdf.validate(input), { code: 'native_unsupported' })
    const other = openNativePdf(context(), role)
    assert.throws(() => other.validate({ ...args, references: [url] }), { code: 'native_unsupported' })
    const c = context()
    const revoked = openNativePdf(c, role)
    c.assertNativeAuthority = () => {
        throw Error('revoked')
    }
    assert.throws(() => revoked.validate(args), /revoked/)
})

test('PDF page limits preserve strict upper bounds and the caller’s explicit one-page request', () => {
    for (const [question, expected] of [
        ['Create a one-page PDF.', 1],
        ['Create a single page PDF.', 1],
        ['Create a PDF under five pages.', 4],
        ['Make a PDF with fewer than 3 pages.', 2],
        ['Create a PDF up to 5 pages.', 5],
        ['Create a PDF at most two pages long.', 2],
        ['Create a 2-page PDF.', 2],
        ['Create a PDF.', undefined]
    ])
        assert.equal(requestedPdfPageLimit(question), expected, question)
})

test('publication change after rendering cannot publish completed bytes', async () => {
    const c = context()
    const pdf = openNativePdf(c, role, {
        render: async () => {
            c.assertNativeAuthority = () => {
                throw Error('publication changed')
            }
            return { pages: 1, pdf: Buffer.from('%PDF-1.4\n').toString('base64') }
        }
    })
    await assert.rejects(pdf.execute(args), /publication changed/)
    assert.equal(pdf.artifact(), undefined)
})

const root = [
    fileURLToPath(new URL('./analysis-assets/current/', import.meta.url)),
    '/opt/cuttlely-analysis-assets/current/',
    '/opt/cuttlely-analysis-assets/'
].find((dir) => existsSync(dir + 'reportlab.cwasm'))
const physical = { skip: !root && process.env.CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED !== '1' ? 'document component unavailable' : false }

test('the real isolated renderer produces a readable one-page sourced briefing', physical, async () => {
    const pdf = openNativePdf(context(), role, { sources: () => [{ name: url }] })
    const result = await pdf.execute(args)
    assert.equal(result.error, false)
    assert.equal(JSON.parse(result.content).pages, 1)
    const artifact = pdf.artifact()
    assert.equal(artifact.mime, 'application/pdf')
    const bytes = Buffer.from(artifact.base64, 'base64')
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    const parsed = JSON.parse(
        execFileSync(
            '/usr/bin/python3',
            [
                '-I',
                '-c',
                'import sys,io,json;sys.path.insert(0,sys.argv[1]);from pypdf import PdfReader;r=PdfReader(io.BytesIO(sys.stdin.buffer.read()),strict=True);print(json.dumps({"pages":len(r.pages),"text":"\\n".join(p.extract_text() for p in r.pages)}))',
                root + 'pdf-verifier'
            ],
            { input: bytes, encoding: 'utf8' }
        )
    )
    assert.equal(parsed.pages, 1)
    for (const value of ['Namespaces and Team Separation', 'Team A', 'Team B', 'Scope policies', url])
        assert.ok(parsed.text.includes(value), value)
    assert.throws(() => pdf.validate(args), { code: 'native_unsupported' })
    // Standard Symbol arrows/math are ordinary briefing content. Their fallback
    // must work inside the zero-import component, in headings, paragraphs and cells.
    const symbols = openNativePdf(context(), role, { sources: () => [{ name: url }] })
    const symbolArgs = {
        ...args,
        blocks: [
            ['h', 'Parent → child namespace'],
            ['p', 'Policy strength ≥ minimum privilege.'],
            ['table', [['Boundary', 'Rule'], [['parent → child', 'minimum ≥ required']]]]
        ]
    }
    assert.equal((await symbols.execute(symbolArgs)).error, false)
    const symbolicText = execFileSync(
        '/usr/bin/python3',
        [
            '-I',
            '-c',
            'import sys,io;sys.path.insert(0,sys.argv[1]);from pypdf import PdfReader;r=PdfReader(io.BytesIO(sys.stdin.buffer.read()),strict=True);assert len(r.pages)==1;print(r.pages[0].extract_text())',
            root + 'pdf-verifier'
        ],
        { input: Buffer.from(symbols.artifact().base64, 'base64'), encoding: 'utf8' }
    )
    for (const value of ['Parent → child namespace', 'Policy strength ≥ minimum privilege.', 'parent → child', 'minimum ≥ required', url])
        assert.ok(symbolicText.includes(value), value)
    const unsupported = openNativePdf(context(), role)
    assert.equal((await unsupported.execute({ ...args, blocks: [['p', 'Team 東京 namespace.']] })).error, true)
    assert.equal(unsupported.artifact(), undefined, 'unsupported glyphs cannot silently become replacement boxes')
})

test('an overlong one-page briefing publishes nothing and can be condensed once', physical, async () => {
    const pdf = openNativePdf(context(), role)
    const long = { ...args, blocks: Array.from({ length: 90 }, () => ['p', 'This is source-backed briefing text. '.repeat(4)]) }
    const failure = await pdf.execute(long)
    assert.equal(failure.error, true)
    assert.equal(pdf.artifact(), undefined)
    assert.equal((await pdf.execute(args)).error, false)
    assert.ok(pdf.artifact())
})

test('rejected PDF input can be corrected without authorizing paths, pages or invented citations', async () => {
    for (const change of [{ name: 'output/briefing.pdf' }, { pageLimit: 2 }, { references: ['https://unreturned.example.invalid/'] }]) {
        const pdf = openNativePdf(context(), role, { sources: () => [{ name: url }] })
        let turns = 0,
            executed = 0
        const answer = await runNativeToolLoop({
            messages: [],
            tools: [pdf.tool],
            maxCalls: 4,
            complete: async (history) => {
                turns++
                if (turns === 2) {
                    const feedback = JSON.parse(history.at(-1).content)
                    assert.equal(feedback.executed, false)
                    assert.match(feedback.correction, /bounded PDF text/)
                }
                return turns > 2
                    ? { content: 'Ready', toolCalls: [] }
                    : {
                          content: '',
                          toolCalls: [
                              {
                                  id: 'pdf-' + turns,
                                  function: { name: 'render_pdf', arguments: JSON.stringify(turns === 1 ? { ...args, ...change } : args) }
                              }
                          ]
                      }
            },
            validateCall: (name, input) => pdf.validate(input),
            execute: (name, input) => {
                executed++
                assert.deepEqual(pdf.validate(input), { ...args, pageLimit: 1, references: [url] })
                return 'validated'
            }
        })
        assert.equal(answer, 'Ready')
        assert.equal(executed, 1)
        assert.deepEqual(pdf.artifact(), undefined)
    }
    const revokedContext = context()
    const pdf = openNativePdf(revokedContext, role)
    revokedContext.assertNativeAuthority = () => {
        throw new Error('Authority lost')
    }
    assert.throws(
        () => pdf.validate({ ...args, name: 'output/briefing.pdf' }),
        (error) => error.message === 'Authority lost' && !(error instanceof NativeAuthoringInputError)
    )
})

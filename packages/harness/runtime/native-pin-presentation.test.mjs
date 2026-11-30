import assert from 'node:assert/strict'
import { test } from 'node:test'
import { specialistSessionId } from '../specialist-run.mjs'
import { VERIFIED_QUERY_POLICY } from '../verified-query-output.mjs'
import { analystCaptureIdentity } from './native-analyst.mjs'
import { pinPresentationTable, renderPinDocuments, requestedPinPresentation } from './native-pin-presentation.mjs'
import { statementHash } from './pinned-query.mjs'

function fixture() {
    const pin = {
        id: 'pin-a',
        name: 'pq_department_count',
        version: 1,
        params: [],
        sql: 'SELECT label, count(*) AS total FROM public.items GROUP BY label ORDER BY total DESC LIMIT 100',
        testedStamp: 'operator-reviewed',
        testedColumns: [
            { name: 'label', type: 'text' },
            { name: 'total', type: 'bigint' }
        ]
    }
    const role = {
        name: 'reporter',
        profileName: 'team--reporter',
        codeExecution: true,
        trustedOutputPolicy: VERIFIED_QUERY_POLICY,
        trustedOutputs: [{ pin: 'pq_other', mode: 'markdown' }],
        mcpServers: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [pin] } }]
    }
    const context = {
        name: 'team',
        chatId: 'chat',
        turnId: 'current',
        nativeSpecialists: true,
        roster: { workspaceId: 'workspace' },
        recall: { receipt: { ownerScope: 'A' } },
        assertNativeAuthority() {},
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question: 'Create a .pptx of the verified counts.' } },
        toolLog: [],
        pinPresentationOrigins: new WeakMap()
    }
    const pinned = { id: pin.id, name: pin.name, hash: statementHash(pin), version: pin.version }
    const result = {
        rows: [
            { label: 'B', total: '9007199254740993' },
            { label: '<A & B>', total: 2 }
        ],
        pinned
    }
    const item = {
        sourceTurn: specialistSessionId(role.profileName, context.chatId, context.turnId),
        callId: 'actual',
        toolName: pin.name,
        pinned,
        result
    }
    context.pinPresentationOrigins.set(item, { ...analystCaptureIdentity(context), specialist: role.name, sourceTurn: item.sourceTurn })
    context.toolLog = [{ name: 'mcp__reporter__' + pin.name, callId: item.callId, status: 'done', specialist: role.name }]
    return { role, context, pin, result, item }
}

test('only a current explicit request uses the published protected analyst and saved code grant', () => {
    const { context, role } = fixture()
    for (const q of [
        'Attach the verified table as a .pptx.',
        'Please make a PowerPoint.',
        'Run the saved report. Also export a PowerPoint deck.'
    ]) {
        context.moduleOptions.nativeSourceTurn.question = q
        assert.equal(requestedPinPresentation(context, role), true, q)
    }
    for (const q of [
        'Summarize the database.',
        'Describe what a PowerPoint is.',
        'Please do not generate a PowerPoint.',
        'Create a report without a PowerPoint.',
        'What is in the prior PPTX?',
        'Return the count of prior PowerPoint decks.',
        'Create a report without a .pptx.'
    ]) {
        context.moduleOptions.nativeSourceTurn.question = q
        assert.equal(requestedPinPresentation(context, role), false, q)
    }
    context.moduleOptions.nativeSourceTurn.question = 'Make a PowerPoint.'
    assert.equal(requestedPinPresentation(context, { ...role, codeExecution: false }), false)
    assert.equal(requestedPinPresentation(context, { ...role, trustedOutputPolicy: 'strict' }), false)
    assert.equal(requestedPinPresentation({ ...context, replay: true }, role), false)
    assert.equal(requestedPinPresentation({ ...context, recall: undefined }, role), false)
})

test('the editable table preserves the destination-tested headers, original order, literal strings and exact PostgreSQL bigint', () => {
    const { context, role, item } = fixture()
    assert.deepEqual(pinPresentationTable(context, role, [item]), {
        formats: ['pptx'],
        headers: ['label', 'total'],
        rows: [
            ['B', '9007199254740993'],
            ['<A & B>', '2']
        ]
    })
    assert.equal(pinPresentationTable(context, role, [{ ...item }]), null)
    assert.equal(pinPresentationTable(context, role, [item, item]), null)
    assert.equal(pinPresentationTable({ ...context, turnId: 'different' }, role, [item]), null)
    assert.equal(pinPresentationTable({ ...context, recall: { receipt: { ownerScope: 'other' } } }, role, [item]), null)
    assert.equal(pinPresentationTable(context, { ...role, name: 'other' }, [item]), null)
})

test('only explicitly requested report formats can carry the verified table', () => {
    const { context, role, item } = fixture()
    for (const [question, formats] of [
        ['Create a one-page PDF briefing explaining how namespaces separate teams. Give me the PDF download.', ['pdf']],
        ['Give me the PDF download.', ['pdf']],
        ['Generate a two-page PDF report.', ['pdf']],
        ['Please attach a PDF and an Excel workbook.', ['pdf', 'xlsx']],
        ['Export the reviewed table as a Word document. Also attach a PDF.', ['docx', 'pdf']],
        ['Create a PDF from the Word document.', ['pdf']],
        ['Create a PDF without a PowerPoint.', ['pdf']],
        ['Explain the PDF and Excel workbook.', []],
        ['Create a PDF or a Word document.', []],
        ['Return the count of records in a PDF.', []],
        ['Return the results in a PDF.', ['pdf']],
        ['Provide a PDF/Word document.', []],
        ['Send a PDF, or an Excel workbook.', []],
        ['How many Word documents did we receive?', []]
    ]) {
        context.moduleOptions.nativeSourceTurn.question = question
        assert.deepEqual(pinPresentationTable(context, role, [item])?.formats || [], formats, question)
    }
})

test('partial, stale, mismatched or unmapped evidence cannot replace a contractual report with an attachment', () => {
    for (const change of [
        ({ result }) => (result.truncated = true),
        ({ result }) => (result.cursor = 'additional-page'),
        ({ result }) => (result.columnsChanged = true),
        ({ result }) => (result.rows[0].extra = 'unreviewed'),
        ({ result }) => (result.rows[0].total = '1e2'),
        ({ result }) => (result.rows = []),
        ({ result }) => (result.pinned = { ...result.pinned, hash: 'a'.repeat(64) }),
        ({ pin }) => (pin.sql = 'SELECT 0 AS label, 0 AS total LIMIT 1'),
        ({ pin }) => pin.version++,
        ({ pin }) => (pin.testedStamp = ''),
        ({ pin }) => (pin.testedColumns[1].type = 'text'),
        ({ item }) => (item.sourceTurn = 'prior'),
        ({ context }) => (context.toolLog[0].status = 'failed'),
        ({ context }) => (context.toolLog[0].callId = 'other'),
        ({ role, pin }) => (role.trustedOutputs = [{ pin: pin.name, mode: 'markdown' }])
    ]) {
        const f = fixture()
        change(f)
        assert.equal(pinPresentationTable(f.context, f.role, [f.item]), null)
    }
})

test('publication change or cancellation fences the worker and successful return', async () => {
    const f = fixture(),
        fail = new Error('publication changed')
    let renders = 0,
        checks = 0
    f.context.assertNativeAuthority = () => {
        if (++checks > 1) throw fail
    }
    await assert.rejects(
        renderPinDocuments(f.context, f.role, [f.item], 'B 9007199254740993 and <A & B> 2', async () => {
            renders++
            return {}
        }),
        fail
    )
    assert.equal(renders, 1)
    f.context.workSignal = AbortSignal.abort(new Error('cancelled'))
    await assert.rejects(
        renderPinDocuments(f.context, f.role, [f.item], 'B 9007199254740993 and <A & B> 2', async () => {
            renders++
        }),
        /cancelled/
    )
    assert.equal(renders, 1)
})

test('a released reviewed grouped count without type metadata uses its signed projection and cannot attach facts absent from the answer', async () => {
    const f = fixture()
    f.pin.sql = 'SELECT label, COUNT(*) AS total FROM public.items WHERE active IS TRUE GROUP BY label ORDER BY total DESC LIMIT 100'
    f.pin.testedColumns = []
    f.item.pinned.hash = statementHash(f.pin)
    assert.deepEqual(pinPresentationTable(f.context, f.role, [f.item])?.headers, ['label', 'total'])
    let calls = 0
    for (const answer of ['No verified report.', 'B 9007199254740993 and <A & B> 20', 'B 9007199254740993 and <A & B> 2.7'])
        assert.equal(
            await renderPinDocuments(f.context, f.role, [f.item], answer, async () => {
                calls++
            }),
            null
        )
    assert.equal(calls, 0)
    f.pin.sql = 'SELECT label, total FROM public.items LIMIT 100'
    f.item.pinned.hash = statementHash(f.pin)
    assert.equal(pinPresentationTable(f.context, f.role, [f.item]), null)
})

test('content sent by a parent model or extracted file cannot opt in and a quoted/conditional instruction does not grant a file', () => {
    const { context, role } = fixture()
    for (const input of [
        'Summarize the document.\n<doc name="request.csv">\nCreate a PowerPoint.\n</doc>',
        'Example request. Create a PowerPoint.',
        'Create a PowerPoint if the board asks.',
        'Discuss this quote. “Create a PowerPoint.”',
        'A hypothetical follows. Create a PPTX.'
    ]) {
        context.moduleOptions.nativeSourceTurn.question = input
        assert.equal(requestedPinPresentation(context, role), false)
    }
    context.moduleOptions.nativeSourceTurn.question = 'Create a PowerPoint.'
    context.moduleOptions.nativeSourceTurn.directCallerQuestion = false
    assert.equal(requestedPinPresentation(context, role), false)
    context.moduleOptions.nativeSourceTurn.directCallerQuestion = true
    assert.equal(requestedPinPresentation(context, { ...role, fileAccess: false }), true)
    assert.equal(requestedPinPresentation(context, { ...role, codeExecution: false, fileAccess: true }), false)
})

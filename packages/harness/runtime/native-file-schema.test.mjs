import assert from 'node:assert/strict'
import test from 'node:test'
import { openNativePdf } from './native-pdf.mjs'
import { openNativeAuthoring } from './native-authoring.mjs'
import { openPlaybookPdf } from './native-playbook-pdf.mjs'

// Function-calling providers require an item schema on every nested array.
// Check the actual offered schemas, including arrays under anyOf branches.
function providerSchema(schema, path = '$') {
    if (!schema || typeof schema !== 'object') return
    if (schema.type === 'array') assert.ok(schema.items && typeof schema.items === 'object', `${path}: array items are required`)
    for (const [key, value] of Object.entries(schema)) {
        if (Array.isArray(value)) value.forEach((item, i) => providerSchema(item, `${path}.${key}[${i}]`))
        else if (value && typeof value === 'object') providerSchema(value, `${path}.${key}`)
    }
}
const role = { name: 'author', fileAccess: true, codeExecution: true }
function context(format) {
    return {
        checkRole() {},
        assertNativeAuthority() {},
        nativeSpecialists: true,
        recall: { receipt: { ownerScope: 'signed' } },
        roster: { workspaceId: 'workspace' },
        moduleOptions: { nativeSourceTurn: { directCallerQuestion: true, question: `Create a ${format} file.` } }
    }
}

test('authored file tools offer complete nested array schemas to function-calling providers', () => {
    for (const format of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png']) {
        const operation = format === 'pdf' ? openNativePdf(context(format), role) : openNativeAuthoring(context(format), role)
        assert.ok(operation, format)
        providerSchema(operation.tool.function.parameters, format)
    }
})

test('the existing published PDF tool also offers complete array schemas', () => {
    const c = context('PDF')
    c.moduleOptions.nativeSourceTurn.question = 'Create a PDF titled Briefing with paragraph Source.'
    const playbooks = [
        { content: '```python\nfrom reportlab.platypus import SimpleDocTemplate, Paragraph\ndef create_pdf():\n    pass\n```' }
    ]
    const pdf = openPlaybookPdf(c, { ...role, playbooks })
    assert.ok(pdf)
    providerSchema(pdf.tool.function.parameters)
})

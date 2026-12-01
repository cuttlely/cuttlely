const assert = require('node:assert/strict')
const Module = require('node:module'),
    original = Module._load
const text = (content) => ({ content, usage_metadata: { input_tokens: 4, output_tokens: 3 } })
const call = (name, args) => ({ ...text('Create requested file'), tool_calls: [{ name, args, id: 'authoring-call' }] })
function providerSchema(schema) {
    if (!schema || typeof schema !== 'object') return
    if (schema.type === 'array') assert.ok(schema.items, 'function-calling array schema needs items')
    for (const value of Object.values(schema)) {
        if (Array.isArray(value)) value.forEach(providerSchema)
        else providerSchema(value)
    }
}
const question = (messages) => {
    const body = messages.map((m) => String(m.content)).join('\n')
    const format = /Create a (PDF|DOCX|XLSX|PPTX|CSV|PNG) file/i.exec(body)?.[1].toLowerCase()
    assert.ok(format, 'caller format missing')
    return {
        format,
        task:
            `Create a ${format.toUpperCase()} file containing the verified source date 2026-10-31 and amount 214934.93.` +
            (body.includes('existing managed writer') ? ' Use the existing managed writer.' : '') +
            (body.includes('SIMULATE_EARLY_EXIT') ? ' SIMULATE_EARLY_EXIT' : '') +
            (body.includes('SIMULATE_MISSING_OUTPUT') ? ' SIMULATE_MISSING_OUTPUT' : '')
    }
}
Module._load = function (request, parent) {
    const lib = original.apply(this, arguments)
    if (request !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return lib
    return {
        ...lib,
        ChatXAI: class extends lib.ChatXAI {
            constructor(id, fields) {
                assert.equal(fields.apiKey, process.env.KRAKEN_AUTHORING_KEY)
                super(id, fields)
            }
            bindTools(tools) {
                const names = tools.map((tool) => tool.function?.name || tool.name)
                for (const tool of tools)
                    if (['render_pdf', 'render_file'].includes(tool.function?.name)) providerSchema(tool.function.parameters)
                return {
                    invoke: async (messages) => {
                        const after = messages.at(-1)._getType() === 'tool'
                        if (after) {
                            if (!names.includes('run_specialist')) assert.ok(!JSON.parse(messages.at(-1).content).error)
                            return text('Requested file created with source date 2026-10-31 and amount 214934.93.')
                        }
                        const { format, task } = question(messages)
                        if (names.includes('run_specialist')) return call('run_specialist', { name: 'math', task })
                        if (
                            task.includes('SIMULATE_EARLY_EXIT') &&
                            !messages.some((message) => String(message.content).includes('download has not been created'))
                        )
                            return text('The requested file is ready.')
                        if (task.includes('SIMULATE_MISSING_OUTPUT')) return text('Requested file created.')
                        if (task.includes('existing managed writer')) {
                            assert.ok(names.includes('write_file'))
                            return call('write_file', {
                                path: 'output/report.csv',
                                content: 'Account,Amount,Source date\nExample,214934.93,2026-10-31\n'
                            })
                        }
                        const blocks = [
                            [
                                'table',
                                [
                                    ['Account', 'Amount', 'Source date'],
                                    [['Example', format === 'pdf' ? '214934.93' : 214934.93, '2026-10-31']]
                                ]
                            ]
                        ]
                        if (format === 'pdf') {
                            assert.ok(names.includes('render_pdf'))
                            return call('render_pdf', { name: 'report.pdf', title: 'Verified results', blocks })
                        }
                        assert.ok(names.includes('render_file'))
                        return call('render_file', { name: `report.${format}`, format, title: 'Verified results', blocks })
                    }
                }
            }
            async invoke(messages) {
                if (String(messages[0]?.content).startsWith('You name chat sessions.')) return text('File rendering QA')
                const body = messages.map((m) => String(m.content)).join('\n')
                if (body.includes('Requested file created'))
                    return text('Requested file created with source date 2026-10-31 and amount 214934.93.')
                return text(JSON.stringify({ steps: [{ specialist: 'math', task: question(messages).task }] }))
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}

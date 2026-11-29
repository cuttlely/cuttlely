// Only the model transport is simulated. The report tool reads the signed source and renders real artifacts.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')
const load = Module._load
const text = (content) => ({ content, usage_metadata: { input_tokens: 10, output_tokens: 3 } })
const call = (name, args) => ({ ...text(''), tool_calls: [{ id: randomUUID(), name, args }] })
const task = 'Calculate net sales per region from the attached CSV and make a bar chart.'
Module._load = function (request, parent) {
    const value = load.apply(this, arguments)
    if (request !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return value
    return {
        ...value,
        ChatXAI: class extends value.ChatXAI {
            constructor(id, fields) {
                assert.equal(fields.apiKey, process.env.KRAKEN_REPORT_MODEL_KEY)
                super(id, fields)
            }
            bindTools(tools) {
                return {
                    async invoke(messages) {
                        const last = messages.at(-1)
                        const reply = last._getType() === 'tool'
                        if (messages.some((message) => String(message.content).includes('approved depot counts'))) {
                            const chief = tools.find((x) => x.function.name === 'run_specialist')
                            if (chief)
                                return reply
                                    ? text('Unverified replacement.')
                                    : call(chief.function.name, { name: 'operator', task: 'Run the approved depot counts.' })
                            const named = tools.find((x) => /(?:^|__)pq_depot_counts$/.test(x.function.name))
                            assert.ok(named, 'The saved reviewed count pin must be advertised.')
                            if (!reply) return call(named.function.name, {})
                            const { rows } = JSON.parse(last.content)
                            assert.deepEqual(
                                rows.map((r) => r.depot),
                                ['East', 'West']
                            )
                            return text(rows.map((r) => r.depot + ' ' + r.records).join(' and ') + '.')
                        }
                        if (tools.some((x) => x.function.name === 'run_specialist'))
                            return reply ? text('Invented turnover 9876543') : call('run_specialist', { name: 'operator', task })
                        const plot = tools.find(
                            (tool) =>
                                tool.function.name === 'execute_code' &&
                                tool.function.description.startsWith('Draw the exact caller-approved uploaded CSV chart.')
                        )
                        if (plot) {
                            if (reply) {
                                const result = JSON.parse(last.content)
                                assert.equal(result.status, 'success')
                                if (plot.function.parameters.properties.code.description?.includes('from PIL import Image')) {
                                    if (result.kernel.mode === 'stateless')
                                        return call('execute_code', { code: 'from PIL import Image\nprint(Image.open("chart.png").size)' })
                                    assert.equal(result.output, '(1024, 480)\n')
                                }
                                return text('Chart created.')
                            }
                            const code = plot.function.description.split('code argument:\n')[1]
                            return call('execute_code', { code })
                        }
                        const report = tools.find((x) => x.function.name === 'analyze_csv_report')
                        assert.ok(report, 'This saved specialist needs an admitted CSV and report grant.')
                        if (reply) {
                            const evidence = JSON.parse(last.content)
                            assert.ok(!evidence.error, evidence.error)
                            if (last.name === 'execute_code' || evidence.kernel) {
                                assert.equal(evidence.status, 'success')
                                assert.equal(evidence.output, 'None\n')
                                const { output, stdout_bytes_total, status } = evidence
                                require('node:fs').writeFileSync(
                                    process.env.KRAKEN_OFFICE_RECEIPT,
                                    JSON.stringify({ output, stdout_bytes_total, status }),
                                    { flag: 'wx' }
                                )
                                return text('Verified the generated presentation.')
                            }
                            const office = evidence.files?.find((name) => name.endsWith('.pptx'))
                            if (office && tools.some((x) => x.function.name === 'execute_code'))
                                return call('execute_code', {
                                    code: 'import zipfile\nwith zipfile.ZipFile("' + office + '") as z:\n    print(z.testzip())'
                                })
                            return text('Invented turnover 9876543')
                        }
                        const prefix = 'Run exactly the caller-approved CSV report using these arguments: '
                        if (report.function.description.startsWith(prefix))
                            return call(report.function.name, JSON.parse(report.function.description.slice(prefix.length)))
                        const source = report.function.parameters.properties.source.enum[0]
                        const documents = source === 'uploads/document-sales.csv'
                        return call(report.function.name, {
                            source,
                            operation: 'sum',
                            groupBy: 'Region',
                            valueColumn: 'Net',
                            order: 'descending',
                            format: documents ? 'table' : 'table_and_bar_chart',
                            ...(documents ? { documentFormats: ['pdf', 'docx', 'xlsx'] } : {})
                        })
                    }
                }
            }
            async invoke(messages) {
                const first = String(messages[0]?.content || '')
                const all = messages.map((m) => String(m.content)).join('\n')
                if (messages.some((message) => String(message.content).includes('approved depot counts'))) {
                    if (first.startsWith('You choose the analyst')) return text(JSON.stringify({ analysts: ['operator'] }))
                    if (first.includes('You route work for'))
                        return text(JSON.stringify({ steps: [{ specialist: 'operator', task: 'Run the approved depot counts.' }] }))
                    if (first.startsWith('You name chat sessions.')) return text('Depot report')
                    return text('Unverified replacement.')
                }
                if (first.startsWith('You name chat sessions.')) return text('Regional sales')
                if (first.includes('steps') || first.includes('choose the analyst'))
                    return text(JSON.stringify({ steps: [{ specialist: 'operator', task }] }))
                if (all.includes('Invented turnover') || all.includes('Uploaded CSV')) return text('Invented turnover 9876543')
                return text(JSON.stringify({ steps: [{ specialist: 'operator', task }] }))
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}

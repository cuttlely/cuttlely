const assert = require('node:assert/strict')
const Module = require('node:module')
const original = Module._load
const text = (content) => ({ content, usage_metadata: { input_tokens: 5, output_tokens: 4 } })
const call = (name, args) => ({ ...text('Run saved execution tools'), tool_calls: [{ name, args, id: 'execution-fixture' }] })
const task = 'GENERAL_EXECUTION Use Python, then a Bash pipeline, then Python to verify the same files and variables.'
const repairNote = 'The requested csv download is not available for delivery.'
function executionTask(messages) {
    const content = messages
        .map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content)))
        .join('\n')
    const marker = ['GENERAL_RECOVER_DOWNLOAD', 'GENERAL_MISSING_DOWNLOAD'].find((name) => content.includes(name))
    return marker ? marker + ' ' + task : task
}

Module._load = function (request, parent) {
    const lib = original.apply(this, arguments)
    if (request !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return lib
    return {
        ...lib,
        ChatXAI: class extends lib.ChatXAI {
            constructor(id, fields) {
                assert.equal(fields.apiKey, process.env.KRAKEN_GENERAL_EXECUTION_KEY)
                super(id, fields)
            }
            bindTools(tools) {
                const names = tools.map((tool) => tool.function?.name || tool.name)
                return {
                    invoke: async (messages) => {
                        const currentTask = executionTask(messages)
                        if (names.includes('run_specialist'))
                            return messages.at(-1)._getType() === 'tool'
                                ? text('Verified result: 42.')
                                : call('run_specialist', { name: 'math', task: currentTask })
                        assert.ok(names.includes('terminal'), 'saved shell permission must provide terminal')
                        assert.ok(
                            tools.find((tool) => tool.function?.name === 'execute_code')?.function.parameters.properties.code,
                            'general code must accept Python source'
                        )
                        const results = messages.filter((message) => message._getType() === 'tool')
                        if (!results.length)
                            return call('execute_code', {
                                code: 'from pathlib import Path\nassert "saved_value" not in globals(), "completed cells must not replay"\nsaved_value = 40\nPath("output/input.txt").write_text("2\\n")\nprint("python-ready")'
                            })
                        if (results.length === 1) {
                            assert.match(results[0].content, /python-ready/)
                            const corrections = messages.filter(
                                (message) => typeof message.content === 'string' && message.content.startsWith(repairNote)
                            )
                            assert.ok(corrections.length <= 2, 'file recovery must remain bounded')
                            if (
                                currentTask.includes('GENERAL_MISSING_DOWNLOAD') ||
                                (currentTask.includes('GENERAL_RECOVER_DOWNLOAD') && !corrections.length)
                            )
                                return text('Verified result: 42. [result.csv](output/result.csv)')
                            if (currentTask.includes('GENERAL_RECOVER_DOWNLOAD')) assert.equal(corrections.length, 1)
                            return call('terminal', {
                                command: 'cat output/input.txt | awk \'{ print "value," $1 }\' > output/result.csv'
                            })
                        }
                        if (results.length === 2) {
                            assert.equal(JSON.parse(results[1].content).output, '', 'a successful redirect needs no stdout')
                            return call('execute_code', {
                                code: 'print(saved_value + int(Path("output/result.csv").read_text().strip().split(",")[1]))'
                            })
                        }
                        assert.match(results[2].content, /42/)
                        return text('Verified result: 42.')
                    }
                }
            }
            async invoke(messages) {
                if (String(messages[0]?.content).startsWith('You name chat sessions.')) return text('General execution')
                if (messages.some((message) => String(message.content).includes('Verified result: 42.')))
                    return text('Verified result: 42.')
                return text(JSON.stringify({ steps: [{ specialist: 'math', task: executionTask(messages) }] }))
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}

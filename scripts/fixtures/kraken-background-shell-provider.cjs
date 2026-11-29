const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')

const say = (content) => ({ content, usage_metadata: { input_tokens: 10, output_tokens: 4 } })
const call = (name, args) => ({ ...say(''), tool_calls: [{ id: randomUUID(), name, args }] })
function answer(tools, messages) {
    const texts = messages.map((message) => String(message.content || ''))
    const history = texts.join('\n')
    const last = texts.at(-1)
    const names = tools.map((tool) => tool.name || tool.function?.name)
    const task = history.match(/Offline Bash resume proc_[0-9a-f]{32} fixture/)?.[0] || history.match(/Offline Bash launch fixture/)?.[0]
    if (texts[0].includes('You name chat sessions')) return say('Background Bash fixture')
    assert.ok(task, 'Expected the current signed shell job task')
    const id = task.match(/proc_[0-9a-f]{32}/)?.[0]
    const backgroundResult = last.match(/Background Bash result: [a-z0-9-]+/)?.[0]
    if (backgroundResult) return say(backgroundResult)
    const created = last.match(/"session_id":"(proc_[0-9a-f]{32})"/)?.[1]
    if (!id && created) return say('Background id: ' + created)
    const issued = last.match(/Background id: proc_[0-9a-f]{32}/)?.[0]
    if (!id && issued) return say(issued)
    if (names.includes('run_specialist')) return call('run_specialist', { name: 'shell', task })
    if (texts[0].includes('You route work for')) return say(JSON.stringify({ steps: [{ specialist: 'shell', task }] }))
    if (names.includes('terminal')) {
        assert.ok(names.includes('process_manage'), 'Background tool should be admitted on this signed route')
        if (id) return call('process_manage', { action: 'wait', session_id: id, timeout: 15 })
        return call('terminal', {
            background: true,
            command: 'sleep 2; printf "Background Bash result: %s\\n" ' + process.env.QA_BACKGROUND_VALUE
        })
    }
    throw new Error('Test model did not see a supported step')
}

const load = Module._load
Module._load = function (id, parent) {
    const library = load.apply(this, arguments)
    if (id !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return library
    return {
        ...library,
        ChatXAI: class extends library.ChatXAI {
            constructor(id, options) {
                assert.equal(options.apiKey, process.env.QA_BACKGROUND_MODEL)
                super(id, options)
            }
            bindTools(tools) {
                return {
                    invoke: async (messages) => answer(tools, messages),
                    stream: async function* (messages) {
                        yield answer(tools, messages)
                    }
                }
            }
            async invoke(messages) {
                return answer([], messages)
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}

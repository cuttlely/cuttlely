const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')

const live = Boolean(process.env.QA_INTERACTIVE_LIVE_SOURCE)
const entry = process.env.QA_INTERACTIVE_ENTRY || 'https://catalog.example.invalid/'
const receipt = live ? 'Live catalog receipt verified.' : 'Offline receipt for Kraken test reference.'
const task = 'Preview a synthetic catalog receipt.'
const say = (content) => ({ content, usage_metadata: { input_tokens: 10, output_tokens: 4 } })
const call = (name, args) => ({ ...say(''), tool_calls: [{ id: randomUUID(), name, args }] })
const reference = (packet, label) => {
    const line = packet.snapshot.split('\n').find((text) => text.startsWith('[@e') && text.endsWith(' ' + label))
    assert.ok(line, 'Browser snapshot is missing ' + label)
    return /^\[(@e\d+)\]/.exec(line)[1]
}
function reply(tools, messages) {
    const names = tools.map((t) => t.name || t.function?.name)
    const texts = messages.map((message) => String(message.content || ''))
    const last = texts.at(-1)
    if (names.includes('run_specialist')) {
        if (last.includes(receipt)) return say(receipt)
        return call('run_specialist', { name: 'browser', task })
    }
    if (texts[0]?.includes('You route work for')) return say(JSON.stringify({ steps: [{ specialist: 'browser', task }] }))
    if (names.includes('browser_navigate')) {
        assert.deepEqual([...names].sort(), [
            'browser_back',
            'browser_click',
            'browser_navigate',
            'browser_press',
            'browser_scroll',
            'browser_snapshot',
            'browser_type'
        ])
        const json = last.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)?.[1]
        const packet = json && JSON.parse(json)
        if (!packet) {
            fs.appendFileSync(process.env.QA_INTERACTIVE_PIDS, process.pid + '\n')
            return call('browser_navigate', { url: entry })
        }
        if (packet.snapshot.includes(receipt)) return say(receipt)
        if (!packet.snapshot.includes('JavaScript confirmed 42')) return call('browser_click', { ref: reference(packet, 'Calculate') })
        if (live) return call('browser_click', { ref: reference(packet, 'Read receipt') })
        if (messages.some((message) => message.tool_calls?.some((tool) => tool.name === 'browser_type')))
            return call('browser_press', { key: 'Enter' })
        return call('browser_type', { ref: reference(packet, 'Reference'), text: 'Kraken test reference' })
    }
    return say(texts.some((text) => text.includes(receipt)) ? receipt : 'New chat')
}
const load = Module._load
Module._load = function (id, parent) {
    const lib = load.apply(this, arguments)
    if (live && id === '@cuttlely/components/httpSecurity') {
        const pages = JSON.parse(process.env.QA_INTERACTIVE_LIVE_SOURCE)
        return {
            ...lib,
            async secureFetch(url, options, redirects, policy) {
                assert.ok(Object.hasOwn(pages, url))
                assert.equal(options.method, 'GET')
                assert.deepEqual(options.headers, { accept: 'text/html' })
                assert.equal(redirects, 0)
                assert.deepEqual(policy.staticPage.destinations, [url])
                policy.staticPage.assertCurrent()
                return {
                    ok: true,
                    url,
                    headers: new Headers({ 'content-type': 'text/html' }),
                    text: async () => pages[url]
                }
            }
        }
    }
    if (id !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return lib
    return {
        ...lib,
        ChatXAI: class extends lib.ChatXAI {
            constructor(id, options) {
                assert.equal(options.apiKey, process.env.QA_INTERACTIVE_MODEL)
                super(id, options)
            }
            bindTools(tools) {
                return {
                    invoke: async (messages) => reply(tools, messages),
                    stream: async function* (messages) {
                        yield reply(tools, messages)
                    }
                }
            }
            async invoke(messages) {
                return reply([], messages)
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}

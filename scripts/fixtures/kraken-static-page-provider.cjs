const assert = require('node:assert/strict')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')
const approved = 'http://catalog.example.invalid/shipping'
const linked = 'http://catalog.example.invalid/index'
const read = (messages) => messages.map((m) => String(m.content || ''))
const linkTask = (history) => {
    const option = ['bad ref', 'other ref', 'bare ref', 'refresh ref', 'return to the index', 'back before reading', 'back twice'].find(
        (word) => history.includes(word)
    )
    return 'Read the linked shipping detail.' + (option ? ' ' + option : '')
}
const say = (content) => ({ content, usage_metadata: { input_tokens: 10, output_tokens: 4 } })
const call = (name, args) => ({ ...say(''), tool_calls: [{ id: randomUUID(), name, args }] })
function answer(tools, messages) {
    const texts = read(messages),
        history = texts.join('\n'),
        last = texts.at(-1)
    // Check what the simulated provider actually receives on both browser paths.
    assert.ok(!history.includes('ghp_' + 'Q'.repeat(36)), 'page marker reached provider unmasked')
    const readsLinkedPage = history.split(/[\s<>"'`(){}[\]]+/).some((token) => URL.canParse(token) && new URL(token).href === linked)
    const names = tools.map((t) => t.name || t.function?.name)
    const marker = last?.match(/Shipping reference [a-f0-9]{8}\./)?.[0]
    const outline = 'Read the reviewed heading.'
    const holiday = 'Holiday fixture hours.'
    const completed = marker && last.includes(holiday) ? marker + ' ' + holiday : marker
    if (names.includes('run_specialist')) {
        if (history.includes('headings on') && last.includes('Shipping desk')) return say('Shipping desk')
        if (completed) return say(completed)
        return call('run_specialist', {
            name: 'browser',
            task: history.includes('headings on')
                ? outline
                : readsLinkedPage
                ? linkTask(history)
                : history.includes('other action')
                ? 'Read the other action fixture.'
                : 'Report the shipping desk text.'
        })
    }
    if (texts[0]?.includes('You route work for'))
        return say(
            JSON.stringify({
                steps: [
                    {
                        specialist: 'browser',
                        task: history.includes('headings on')
                            ? outline
                            : readsLinkedPage
                            ? linkTask(history)
                            : 'Report the shipping desk text.'
                    }
                ]
            })
        )
    if (names.includes('browser_navigate')) {
        fs.appendFileSync(process.env.QA_STATIC_MODEL_PIDS, process.pid + '\n')
        if (fs.existsSync(process.env.QA_STATIC_PAGING)) {
            const saved = fs.readFileSync(process.env.QA_STATIC_PAGING, 'utf8')
            const fileless = saved.startsWith('fileless-')
            assert.deepEqual(
                [...names].sort(),
                fileless ? ['browser_navigate', 'browser_snapshot'] : ['browser_navigate', 'browser_snapshot', 'read_file']
            )
            if (saved.startsWith('guess:')) return call('read_file', { path: saved.slice(6) })
            const packet = last.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)?.[1]
            if (!packet) return call('browser_navigate', { url: approved })
            const page = JSON.parse(packet)
            if (fileless) {
                assert.equal(last.includes('read_file'), false)
                if (saved === 'fileless-first' && marker) return say(marker)
                assert.ok(page.url && page.snapshot.includes('use browser_snapshot for full content'))
                return call('browser_snapshot', { full: true })
            }
            if (page.url) return call('browser_snapshot', { full: true })
            const path = saved,
                offsets = process.env.QA_STATIC_PAGING + '.offsets'
            if (typeof page.content === 'string') {
                const previous = Number(fs.readFileSync(offsets, 'utf8').trim().split('\n').at(-1))
                const numbers = page.content.split('\n').map((line) => Number(/^(\d+)\|/.exec(line)?.[1]))
                assert.ok(
                    numbers.length && numbers.every((n, i) => n === previous + i),
                    'read every numbered line without skipping or repeating'
                )
                if (marker) return say(marker)
                assert.equal(page.truncated, true)
                const next = Number(/offset=(\d+)/.exec(page.hint)?.[1])
                assert.equal(next, previous + numbers.length)
                fs.appendFileSync(offsets, next + '\n')
                return call('read_file', { path, offset: next, limit: 200 })
            }
            const continuation = page.snapshot.match(
                /read_file path="(cache\/web\/browser-snapshot-[a-f0-9]{10}\.txt)" offset=(\d+) limit=200/
            )
            assert.ok(continuation, 'oversized full snapshot must include a working continuation')
            const first = Number(continuation[2])
            assert.equal(first, page.snapshot.split('\n\n[...')[0].split('\n').filter(Boolean).length + 1)
            fs.writeFileSync(offsets, first + '\n')
            fs.writeFileSync(process.env.QA_STATIC_PAGING, continuation[1])
            const next = call('read_file', { path: continuation[1], offset: first, limit: 200 })
            if (saved !== 'revoke') return next
            return (async () => {
                const gate = process.env.QA_STATIC_PAGING + '.release'
                for (let i = 0; i < 300 && !fs.existsSync(gate); i++) await new Promise((resolve) => setTimeout(resolve, 25))
                assert.ok(fs.existsSync(gate), 'test completed its publication change')
                return next
            })()
        }
        if (history.includes(outline)) {
            assert.deepEqual([...names].sort(), ['browser_navigate', 'browser_snapshot'])
            const item = JSON.parse(last.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)?.[1] || '{}')
            if (!item.snapshot) return call('browser_navigate', { url: approved })
            if (item.url) assert.equal(item.title, 'Shipping desk ghp_QQ...QQQQ')
            const compact = '- main\n  - heading "Shipping desk ghp_QQ...QQQQ" [level=1, ref=e1]'
            const snapshots = messages.filter((message) => message._getType?.() === 'tool')
            assert.equal(item.element_count, 1)
            if (snapshots.length <= 2) {
                assert.equal(item.snapshot, compact)
                return call('browser_snapshot', snapshots.length === 1 ? {} : { full: true })
            }
            assert.equal(snapshots.length, 3)
            assert.match(
                item.snapshot,
                /^- main\n {2}- heading "Shipping desk ghp_QQ\.\.\.QQQQ" \[level=1, ref=e1\]\n {2}- paragraph\n {4}- StaticText "Shipping reference [a-f0-9]{8}\."$/
            )
            return say('Shipping desk')
        }
        if (names.includes('browser_click') && !names.includes('browser_back')) {
            assert.deepEqual([...names].sort(), ['browser_click', 'browser_navigate', 'browser_snapshot'])
            const item = JSON.parse(last.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)?.[1] || '{}')
            if (item.clicked) return call('browser_snapshot', { full: true })
            if (!item.snapshot) return call('browser_navigate', { url: approved })
            assert.ok(!item.snapshot.includes('Non-selected fixture text'))
            const control = process.env.QA_STATIC_DENIED_CARD + '.disclosure'
            const refused = fs.existsSync(control) ? fs.readFileSync(control, 'utf8') : ''
            if (refused === 'unselected reference') {
                const ref = item.snapshot.match(/link "Other location" \[ref=(e[0-9]+)\]/)?.[1]
                assert.ok(ref, 'The model can see the unapproved anchor')
                return call('browser_click', { ref: '@' + ref })
            }
            if (marker && (refused === 'finish early' || item.snapshot.includes(holiday))) return say(completed)
            const title = marker ? 'Holiday hours' : 'Delivery hours'
            const entry = item.snapshot.split('\n').find((line) => line.includes('DisclosureTriangle "' + title + '"'))
            const ref = entry?.match(/\[ref=(e[0-9]+)\]/)?.[1]
            assert.ok(ref, 'The requested closed disclosure is available by reference')
            return call('browser_click', { ref: '@' + ref })
        }
        if (names.includes('browser_click')) {
            assert.deepEqual([...names].sort(), ['browser_back', 'browser_click', 'browser_navigate', 'browser_snapshot'])
            if (fs.existsSync(process.env.QA_STATIC_DENIED_CARD)) return call('current_date_time', { timezone: 'UTC' })
        }
        if (marker) {
            if (names.includes('browser_click')) {
                const value = JSON.parse(last.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)[1])
                if (value.snapshot.includes('- table')) {
                    assert.equal(value.element_count, 3)
                    assert.equal(
                        value.snapshot,
                        '- main\n  - heading "Details" [level=1, ref=e1]\n  - table\n    - rowgroup\n      - row\n        - columnheader "Receipt" [ref=e2]\n    - rowgroup\n      - row\n        - cell ' +
                            JSON.stringify(marker) +
                            ' [ref=e3]'
                    )
                } else {
                    assert.equal(value.element_count, 1)
                    assert.equal(
                        value.snapshot,
                        '- main\n  - heading "Details" [level=1, ref=e1]\n  - paragraph\n    - StaticText ' + JSON.stringify(marker)
                    )
                }
            }
            if (fs.existsSync(process.env.QA_STATIC_DENIED_CARD + '.omit-back')) return say(marker)
            if (history.includes('return to the index') || history.includes('back twice')) return call('browser_back', {})
            return say(marker)
        }
        if (names.includes('browser_click')) {
            const value = last?.match(/\n(\{[^\n]+\})\n<\/untrusted_tool_result>/)?.[1]
            const item = value ? JSON.parse(value) : {}
            if (item.clicked) {
                assert.equal(item.clicked, '@e3')
                if (history.includes('back before reading')) return call('browser_back', {})
                if (history.includes('refresh ref')) return call('browser_snapshot', { full: false })
                return call('browser_snapshot', { full: true })
            }
            if (item.snapshot && !item.url && /heading "Details"/.test(item.snapshot)) {
                assert.equal(item.snapshot, '- main\n  - heading "Details" [level=1, ref=e1]')
                return call('browser_snapshot', { full: true })
            }
            if (item.url === linked && !item.snapshot) {
                assert.deepEqual(item, { success: true, url: linked })
                if (history.includes('back twice')) return call('browser_back', {})
                return call('browser_snapshot', { full: true })
            }
            if (item.snapshot?.includes('heading "Catalog"') && !item.url && /"success":true,"url":"[^"]+"\}/.test(history)) {
                assert.match(item.snapshot, /link "Shipping details ghp_QQ\.\.\.QQQQ" \[ref=e2\]/)
                assert.match(
                    item.snapshot,
                    /link "Shipping details ghp_QQ\.\.\.QQQQ" \[ref=e3\]\n {4}- image "Shipping details ghp_QQ\.\.\.QQQQ"/
                )
                assert.ok(!item.snapshot.includes('unapproved-image'))
                const earlier = history.match(/Shipping reference [a-f0-9]{8}\./)?.[0]
                if (history.includes('back before reading')) return say('The destination was never read.')
                assert.ok(earlier)
                return say(earlier)
            }
            if (item.url || item.snapshot) {
                if (item.url) {
                    assert.equal(item.url, linked)
                    assert.equal(item.title, 'Catalog ghp_QQ...QQQQ')
                }
                if (item.url && history.includes('refresh ref')) return call('browser_snapshot', {})
                assert.equal(item.success, true)
                const ref = [...item.snapshot.matchAll(/link "Shipping details ghp_QQ\.\.\.QQQQ" \[ref=(e[1-9]\d*)\]/g)].at(-1)?.[1]
                if (ref) {
                    assert.equal(ref, 'e3')
                    assert.equal(item.element_count, 3)
                    assert.equal(
                        item.snapshot,
                        '- main\n  - heading "Catalog" [level=1, ref=e1]\n  - link "Shipping details ghp_QQ...QQQQ" [ref=e2]\n  - link "Shipping details ghp_QQ...QQQQ" [ref=e3]'
                    )
                }
                if (!ref) return call('browser_click', { ref: '@e999999' })
                return call('browser_click', {
                    ref: history.includes('bad ref')
                        ? '@e999999'
                        : history.includes('other ref')
                        ? '@e2'
                        : history.includes('bare ref')
                        ? ref
                        : '@' + ref
                })
            }
            return call('browser_navigate', { url: linked })
        }
        if (history.includes('other action')) return call('browser_navigate', { url: 'http://catalog.example.invalid/unreviewed' })
        if (last?.includes('"title"')) return call('browser_snapshot', { full: true })
        return call('browser_navigate', { url: approved })
    }
    return say(
        completed || (history.includes('headings on') && history.includes('Shipping desk') ? 'Shipping desk' : 'Shipping desk report.')
    )
}
const load = Module._load
Module._load = function (id, parent) {
    const lib = load.apply(this, arguments)
    if (id !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return lib
    return {
        ...lib,
        ChatXAI: class extends lib.ChatXAI {
            constructor(id, options) {
                assert.equal(options.apiKey, process.env.QA_STATIC_MODEL)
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

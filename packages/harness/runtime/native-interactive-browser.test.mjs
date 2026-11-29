import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readlinkSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { approvedInteractiveBrowser, openInteractiveBrowser } from './native-interactive-browser.mjs'

const setting = 'CUTTLELY_NATIVE_BROWSER_SESSIONS'
const origin = 'https://catalog.example.invalid'
const entry = origin + '/'
const receipt = origin + '/receipt'
const role = { name: 'browser', browser: true }
const manifest = {
    workspaceId: 'fixtures',
    flowId: 'approved-flow',
    generation: 'generation-1',
    role: role.name,
    actor: 'api:owner-key',
    entry,
    pages: [
        {
            url: entry,
            html: `<!doctype html><title>Order preview</title>
<main><button id="calculator">Calculate</button>
<span id="total"></span>
<form action="/receipt"><label>Order reference <input name="reference" required></label><button type="submit">Review order</button></form>
<div style="height:2000px"></div><p id="scrolled"></p>
<a href="https://disallowed.example.invalid/">Unapproved site</a></main>
<script>
document.querySelector('#calculator').addEventListener('click', () => { document.querySelector('#total').textContent = 'Native JavaScript result ' + (6 * 7) })
window.addEventListener('scroll', () => { document.querySelector('#scrolled').textContent = window.scrollY > 0 ? 'Scrolled in browser' : '' })
</script>`
        },
        {
            url: receipt,
            query: ['reference'],
            html: `<!doctype html><title>Review</title><p id="receipt">This is a local preview.</p>
<script>document.querySelector('#receipt').textContent += ' Reference ' + new URLSearchParams(location.search).get('reference')</script>`
        }
    ]
}

function context(signal) {
    return {
        name: 'saved-browser',
        roster: { workspaceId: manifest.workspaceId, chatflowId: manifest.flowId, createdAt: manifest.generation },
        checkRole() {},
        assertNativeAuthority() {},
        workSignal: signal,
        moduleOptions: {
            nativeSourceTurn: { question: '/browser_session ' + entry + '\nReview the sample order.' },
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: { via: 'api_key', apiKeyId: 'owner-key' },
                harnessCaller: { via: 'api_key', apiKeyId: 'owner-key', harnessIds: { 'saved-browser': manifest.flowId } },
                expectedHarnessChatflowId: manifest.flowId
            }
        }
    }
}

function settings(t, manifestValue) {
    const previous = process.env[setting]
    process.env[setting] = JSON.stringify(manifestValue)
    t.after(() => {
        if (previous === undefined) delete process.env[setting]
        else process.env[setting] = previous
    })
}

function unpack(result) {
    assert.match(result, /^<untrusted_tool_result>/)
    const json = result.split('\n')[1]
    return JSON.parse(json)
}

function reference(packet, label) {
    const line = packet.snapshot.split('\n').find((value) => value.startsWith('[@e') && value.endsWith(' ' + label))
    assert.ok(line, 'Expected current browser control ' + label + '\n' + packet.snapshot)
    return /^\[(@e[0-9]+)\]/.exec(line)[1]
}

function canLaunchBrowser() {
    if (process.platform !== 'linux' || !existsSync('/usr/bin/unshare') || !existsSync('/usr/bin/setpriv')) return false
    try {
        const { chromium } = createRequire(new URL('../../components/package.json', import.meta.url))('playwright')
        if (!existsSync('/usr/local/bin/cuttlely-chromium') && !existsSync(chromium.executablePath())) return false
        return spawnSync('/usr/bin/unshare', ['--user', '--map-current-user', '--net', '--', '/usr/bin/true']).status === 0
    } catch {
        return false
    }
}

const browserAvailable = canLaunchBrowser()
const browserRequired = process.env.CUTTLELY_TEST_INTERACTIVE_BROWSER_REQUIRED === '1'

test('a browser session is scoped to the signed original caller, publication and approved virtual fixture', (t) => {
    settings(t, [manifest])
    assert.ok(approvedInteractiveBrowser(context(), role))
    const altered = [
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = 'Open ' + entry
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = '/browser_session https://real.example.com/'
        },
        (c) => {
            c.moduleOptions.flowOptions.nestedFlowDepth = 1
        },
        (c) => {
            c.roster.createdAt = 'replacement-publication'
        },
        (c) => {
            c.roster.workspaceId = 'foreign-workspace'
        },
        (c) => {
            c.moduleOptions.flowOptions.expectedHarnessChatflowId = 'different-flow'
        },
        (c) => {
            c.moduleOptions.flowOptions.nestedFlowCaller.apiKeyId = 'foreign-key'
            c.moduleOptions.flowOptions.harnessCaller.apiKeyId = 'foreign-key'
        }
    ]
    for (const change of altered) {
        const c = context()
        change(c)
        assert.equal(approvedInteractiveBrowser(c, role), undefined)
    }
    assert.equal(approvedInteractiveBrowser(context(), { ...role, codeExecution: true }), undefined)
    assert.equal(approvedInteractiveBrowser(context(), { ...role, playbooks: [{}] }), undefined)
    process.env[setting] = JSON.stringify([manifest, manifest])
    assert.equal(approvedInteractiveBrowser(context(), role), undefined)
})

test('a live browser session requires an exact reviewed public HTTPS entry and destinations', (t) => {
    const url = 'https://shop.example.com/'
    const pages = [{ url }, { url: url + 'receipt' }]
    const live = { ...manifest, entry: url, pages, mode: 'live' }
    settings(t, [live])
    const caller = context()
    caller.moduleOptions.nativeSourceTurn.question = '/browser_session ' + url
    const granted = approvedInteractiveBrowser(caller, role)
    assert.equal(granted?.live, true)
    assert.equal(granted?.origin, 'https://shop.example.com')
    assert.deepEqual(
        [...granted.pages.keys()],
        pages.map(({ url }) => url)
    )
    for (const change of [
        { mode: undefined },
        { pages: [{ url, html: '<p>unauthorized override</p>' }] },
        { pages: [{ url }, { url: 'https://other.example.com/receipt' }] },
        { pages: [{ url }, { url: url + 'receipt?query=value' }] },
        { pages: [{ url }, { url: url + 'receipt#fragment' }] },
        { pages: [{ url }, { url: url + 'receipt', query: ['reference'] }] }
    ]) {
        process.env[setting] = JSON.stringify([{ ...live, ...change }])
        assert.equal(approvedInteractiveBrowser(caller, role), undefined)
    }
    for (const entry of [manifest.entry, 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/']) {
        caller.moduleOptions.nativeSourceTurn.question = '/browser_session ' + entry
        process.env[setting] = JSON.stringify([{ ...live, entry, pages: [{ url: entry }] }])
        assert.equal(approvedInteractiveBrowser(caller, role), undefined)
    }
})

test('browser launcher joins a distinct network namespace with loopback disabled', { skip: !browserRequired && !browserAvailable }, () => {
    assert.ok(browserAvailable, 'Native browser launch prerequisites are missing')
    const wrapper = fileURLToPath(new URL('./native-browser-launch.sh', import.meta.url))
    const parent = readlinkSync('/proc/self/ns/net')
    const env = { CUTTLELY_BROWSER_PARENT_NET: parent, CUTTLELY_BROWSER_EXECUTABLE: '/usr/bin/readlink' }
    const different = spawnSync(wrapper, ['/proc/self/ns/net'], { env, encoding: 'utf8' })
    assert.equal(different.status, 0, different.stderr)
    assert.match(different.stdout.trim(), /^net:\[\d+\]$/)
    assert.notEqual(different.stdout.trim(), parent)
    const routes = spawnSync(wrapper, ['/proc/net/route'], {
        env: { ...env, CUTTLELY_BROWSER_EXECUTABLE: '/usr/bin/cat' },
        encoding: 'utf8'
    })
    assert.equal(routes.status, 0, routes.stderr)
    assert.deepEqual(
        routes.stdout.split('\n').filter((line) => line && !line.startsWith('Iface')),
        []
    )
})

test(
    'Chromium reports its renderer sandbox layers through the native launcher',
    { skip: !browserRequired && !browserAvailable },
    async (t) => {
        assert.ok(browserAvailable, 'Native browser launch prerequisites are missing')
        const { chromium } = createRequire(new URL('../../components/package.json', import.meta.url))('playwright')
        const packaged = '/usr/local/bin/cuttlely-chromium'
        const directory = mkdtempSync(path.join(tmpdir(), 'native-browser-sandbox-'))
        let browser
        t.after(async () => {
            try {
                await browser?.close()
            } finally {
                rmSync(directory, { recursive: true, force: true })
            }
        })
        browser = await chromium.launch({
            executablePath: fileURLToPath(new URL('./native-browser-launch.sh', import.meta.url)),
            chromiumSandbox: true,
            timeout: 5000,
            env: {
                PATH: '/usr/bin:/bin',
                HOME: directory,
                TMPDIR: directory,
                CUTTLELY_BROWSER_PARENT_NET: readlinkSync('/proc/self/ns/net'),
                CUTTLELY_BROWSER_EXECUTABLE: existsSync(packaged) ? packaged : chromium.executablePath()
            }
        })
        const page = await browser.newPage()
        await page.goto('chrome://sandbox')
        const status = await page.locator('body').innerText()
        assert.match(status, /^Layer 1 Sandbox\s+Namespace$/m)
        assert.match(status, /^PID namespaces\s+Yes$/m)
        assert.match(status, /^Network namespaces\s+Yes$/m)
        assert.match(status, /^Seccomp-BPF sandbox\s+Yes$/m)
    }
)

test(
    'real sandboxed Chromium runs JavaScript, typing, form navigation, scrolling and back on approved offline pages',
    {
        skip: !browserRequired && !browserAvailable,
        timeout: 25000
    },
    async (t) => {
        assert.ok(browserAvailable, 'Native browser launch prerequisites are missing')
        settings(t, [manifest])
        const native = openInteractiveBrowser(context(), role)
        assert.ok(native)
        t.after(() => native.close())

        assert.throws(() => native.validate('browser_snapshot', {}), { code: 'native_unsupported' })
        assert.throws(() => native.validate('browser_navigate', { url: receipt }), { code: 'native_unsupported' })
        let page = unpack(await native.execute('browser_navigate', { url: entry }))
        assert.equal(page.title, 'Order preview')
        const calculate = reference(page, 'Calculate')
        page = unpack(await native.execute('browser_click', { ref: calculate }))
        assert.match(page.snapshot, /Native JavaScript result 42/)
        assert.throws(() => native.validate('browser_click', { ref: calculate }), { code: 'native_unsupported' })

        page = unpack(await native.execute('browser_scroll', { direction: 'down' }))
        assert.match(page.snapshot, /Scrolled in browser/)
        page = unpack(await native.execute('browser_type', { ref: reference(page, 'Order reference'), text: 'signed sample 42' }))
        assert.equal(page.url, entry)
        page = unpack(await native.execute('browser_click', { ref: reference(page, 'Review order') }))
        assert.equal(page.url, receipt)
        assert.match(page.snapshot, /Reference signed sample 42/)
        assert.ok(native.delivered())
        page = unpack(await native.execute('browser_back', {}))
        assert.equal(page.url, entry)

        await assert.rejects(() => native.execute('browser_click', { ref: reference(page, 'Unapproved site') }), {
            code: 'native_unsupported'
        })
    }
)

test(
    'an aborted browser delegation and a revoked manifest refuse subsequent actions',
    { skip: !browserRequired && !browserAvailable },
    async (t) => {
        assert.ok(browserAvailable, 'Native browser launch prerequisites are missing')
        settings(t, [manifest])
        const abort = new AbortController()
        const browser = openInteractiveBrowser(context(abort.signal), role)
        t.after(() => browser.close())
        await browser.execute('browser_navigate', { url: entry })
        process.env[setting] = '[]'
        assert.throws(() => browser.validate('browser_snapshot', {}), { code: 'native_unsupported' })
        abort.abort(new Error('ended caller session'))
        assert.throws(() => browser.validate('browser_snapshot', {}), /ended caller session/)
        await browser.close()
    }
)

test(
    'a live browser fetches exact reviewed main-frame pages and drops cookies and subrequests',
    { skip: !browserRequired && !browserAvailable, timeout: 15000 },
    async (t) => {
        assert.ok(browserAvailable, 'Native browser launch prerequisites are missing')
        const first = 'https://shop.example.com/'
        const next = first + 'receipt'
        settings(t, [{ ...manifest, entry: first, pages: [{ url: first }, { url: next }], mode: 'live' }])
        const caller = context()
        caller.moduleOptions.nativeSourceTurn.question = '/browser_session ' + first
        const req = createRequire(new URL('../../components/package.json', import.meta.url))
        const http = req('@cuttlely/components/httpSecurity')
        const visits = []
        t.mock.method(http, 'secureFetch', async (url, options, maxRedirects, policy) => {
            visits.push(url)
            assert.equal(options.method, 'GET')
            assert.deepEqual(options.headers, { accept: 'text/html' })
            assert.equal(options.size, 65536)
            assert.equal(maxRedirects, 0)
            assert.equal(policy.publicPageOrigin, 'https://shop.example.com')
            assert.deepEqual(policy.staticPage.destinations, [url])
            policy.staticPage.assertCurrent()
            return {
                ok: true,
                url,
                headers: new Headers({ 'content-type': 'text/html', 'set-cookie': 'synthetic=hidden' }),
                text: async () =>
                    url === first
                        ? '<title>Live catalog</title><img src="/unexpected"><a href="/receipt">Receipt</a>'
                        : '<title>Live receipt</title><p id="proof">Synthetic receipt.</p>' +
                          '<script>document.querySelector("#proof").textContent += document.cookie || " No cookie."</script>' +
                          '<a href="/receipt?reference=secret">Unreviewed query</a>'
            }
        })
        const native = openInteractiveBrowser(caller, role)
        t.after(() => native.close())
        let page = unpack(await native.execute('browser_navigate', { url: first }))
        assert.equal(page.title, 'Live catalog')
        page = unpack(await native.execute('browser_click', { ref: reference(page, 'Receipt') }))
        assert.match(page.snapshot, /Synthetic receipt\. No cookie\./)
        await assert.rejects(() => native.execute('browser_click', { ref: reference(page, 'Unreviewed query') }), {
            code: 'native_unsupported'
        })
        assert.deepEqual(visits, [first, next])
    }
)

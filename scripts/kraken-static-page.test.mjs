import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { nativePackageRoot } from './kraken-package-fixture.mjs'
import { dataEnv, freePort, request, startServer, waitForPing } from './upgrade-check.mjs'

const root = path.resolve(import.meta.dirname, '..'),
    page = 'http://catalog.example.invalid/shipping'
test(
    'signed static-page specialist uses the original message and the published generation on prediction and named runs',
    {
        skip:
            process.env.CUTTLELY_TEST_STATIC_PAGE_REQUIRED !== '1' &&
            'requires an isolated loopback namespace with the local synthetic catalog and sandboxed Chromium',
        timeout: 120000
    },
    async (t) => {
        // The public-shaped address terminates on this namespace's private loopback. No host network is permitted.
        assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'])
        const ip = '11.111.32.2'
        assert.ok(os.networkInterfaces().lo.some((a) => a.address === ip))
        assert.deepEqual(
            (await lookup('catalog.example.invalid', { all: true })).map((x) => x.address),
            [ip]
        )
        assert.equal(
            fs
                .readFileSync('/proc/net/route', 'utf8')
                .split('\n')
                .some((row) => /^\S+\s+00000000\s/.test(row)),
            false
        )
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kraken-static-')),
            port = await freePort(),
            base = 'http://127.0.0.1:' + port
        const pageToken = 'ghp_' + 'Q'.repeat(36)
        const acct = { email: 'reader@example.invalid', password: randomUUID() + 'Test1!' },
            model = randomUUID(),
            name = 'field-team'
        const marker = 'Shipping reference ' + randomUUID().slice(0, 8) + '.',
            hits = []
        let burstGate
        let catalogMode = 'linked',
            pauseDetails,
            detailMarker = marker
        const fixture = http.createServer(async (req, res) => {
            const route = req.url
            if (req.method === 'GET' && req.headers.host === 'catalog.example.invalid' && ['/index', '/details'].includes(route)) {
                hits.push({ authorized: true, authenticated: Boolean(req.headers.cookie || req.headers.authorization), route })
                res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'discarded=1' })
                if (route === '/index' && catalogMode === 'hidden')
                    res.end('<main class="catalog" hidden><a href="/details">Shipping details</a></main>')
                else if (route === '/index' && catalogMode === 'active-link')
                    res.end('<main><a href="/details" aria-label="Details" onclick="void 0">Item</a></main>')
                else if (route === '/index' && catalogMode === 'active-image')
                    res.end('<main><a href="/details"><img src="/unapproved-image" alt="Details" onerror="void 0"></a></main>')
                else if (route === '/index' && catalogMode === 'other-meta')
                    res.end('<head><meta charset="UTF-8" name="description"></head><main><a href="/details">Shipping details</a></main>')
                else if (route === '/index' && catalogMode === 'unlinked')
                    res.end('<html><body><p>The scope does not link to the destination.</p></body></html>')
                else if (route === '/index' && catalogMode === 'form')
                    res.end('<html><body><form action="/details"><button>Shipping details</button></form></body></html>')
                else if (route === '/index')
                    res.end(
                        '<!doctype html><html class="catalog-page"><head><meta charset="UTF-8"><title>Catalog ' +
                            pageToken +
                            '</title></head><body><main id="inventory"><h1 class="page-title">Catalog</h1><a id="reviewed" href="/unapproved" aria-label="Shipping details ' +
                            pageToken +
                            '"><span>Other destination</span></a> <a class="action link" title="Reviewed item" href="/details"><img src="/unapproved-image" srcset="/unapproved-image-2x 2x" ' +
                            (catalogMode === 'table' ? 'alt' : 'title') +
                            '="Shipping details ' +
                            pageToken +
                            '"></a></main></body></html>'
                    )
                else {
                    if (pauseDetails) await pauseDetails()
                    if (catalogMode === 'table') {
                        res.end(
                            '<html lang="en-CA"><body><main><h1>Details</h1><table><thead><tr><th scope="col">Receipt</th></tr></thead><tbody id="receipts"><tr><td>' +
                                detailMarker +
                                '</td></tr></tbody></table></main></body></html>'
                        )
                        return
                    }
                    res.end(
                        '<html><head><title>Reviewed detail</title></head><body><main><h1>Details</h1><p>' +
                            detailMarker +
                            '</p></main></body></html>'
                    )
                }
                return
            }
            const ok = req.method === 'GET' && req.headers.host === 'catalog.example.invalid' && req.url === '/shipping'
            hits.push({ authorized: ok, authenticated: Boolean(req.headers.cookie || req.headers.authorization) })
            if (ok && burstGate) {
                if (hits.length === burstGate.target) burstGate.resolve()
                await burstGate.promise
            }
            res.writeHead(ok ? 200 : 404, { 'Content-Type': 'text/html', 'Set-Cookie': 'sample=discard; Path=/' })
            if (ok && catalogMode.startsWith('disclosure')) {
                const active = catalogMode === 'disclosure-active' ? ' ontoggle="void 0"' : ''
                res.end(
                    '<main><h1>Shipping FAQ</h1><a href="/unapproved">Other location</a><details' +
                        active +
                        '><summary>Delivery hours</summary><p>' +
                        marker +
                        '</p></details><details><summary>Holiday hours</summary><p>Holiday fixture hours.</p></details>' +
                        '<details><summary>Other section</summary><p>Non-selected fixture text.</p></details></main>'
                )
                return
            }
            if (ok && catalogMode.startsWith('long')) {
                const tag = catalogMode.startsWith('long-fileless') ? 'h2' : 'p'
                res.end(
                    '<main><h1>' +
                        (catalogMode === 'long-fileless-first' ? marker : 'Ledger') +
                        '</h1>' +
                        Array.from(
                            { length: 440 },
                            (_, i) => '<' + tag + '>Reviewed shipment ' + i + ' ' + 'café'.repeat(14) + '</' + tag + '>'
                        ).join('') +
                        '<p>' +
                        marker +
                        '</p></main>'
                )
                return
            }
            res.end(
                ok
                    ? '<html><head><title>Shipping desk ' +
                          pageToken +
                          '</title></head><body><main><h1>Shipping desk ' +
                          pageToken +
                          '</h1><p>' +
                          marker +
                          '</p></main></body></html>'
                    : ''
            )
        })
        let app, worker
        t.after(async () => {
            try {
                if (worker && worker.exitCode === null && !worker.signalCode) {
                    const exited = once(worker, 'exit')
                    worker.kill('SIGTERM')
                    const grace = setTimeout(() => worker.kill('SIGKILL'), 6000)
                    try {
                        await exited
                    } finally {
                        clearTimeout(grace)
                    }
                }
                await app?.stop()
            } finally {
                fixture.closeAllConnections()
                await new Promise((r) => fixture.close(r))
                fs.rmSync(dir, { recursive: true, force: true })
            }
        })
        fixture.listen(80, ip)
        await once(fixture, 'listening')
        const env = dataEnv(dir, port, {
            CUTTLELY_NATIVE_PRIME_TEAMS: name,
            CUTTLELY_NATIVE_ROLE_POLICY: 'on-demand',
            CUTTLELY_LOCAL_USERS: 'true',
            CUTTLELY_INITIAL_OWNER_EMAIL: acct.email,
            CUTTLELY_INITIAL_OWNER_PASSWORD: acct.password,
            INBOUND_ACCESS_V2: 'on',
            CUTTLELY_HARNESS_QUEUE: 'external',
            CUTTLELY_SECRETKEY_OVERWRITE: randomUUID(),
            CUTTLELY_ANALYST: 'off',
            QA_STATIC_MODEL_PIDS: path.join(dir, 'model-pids'),
            QA_STATIC_DENIED_CARD: path.join(dir, 'denied-card'),
            QA_STATIC_PAGING: path.join(dir, 'snapshot-paging'),
            QA_STATIC_MODEL: model
        })
        delete env.CUTTLELY_NATIVE_STATIC_PAGES
        const boot = async () => {
            app = await startServer(nativePackageRoot() || root, env, {
                preload: [path.join(import.meta.dirname, 'fixtures/kraken-static-page-provider.cjs')]
            })
            await waitForPing(base, app)
        }
        await boot()
        const login = await request(base + '/api/v1/auth/local/login', { method: 'POST', body: acct })
        assert.equal(login.status, 200)
        const operator = async (route, body) => {
            const r = await request(base + '/api/v1/' + route, { method: body ? 'POST' : 'GET', body, cookie: login.cookie })
            assert.equal(r.status, 200, route)
            return r.json
        }
        const credential = await operator('credentials', {
            name: 'Synthetic QA model',
            credentialName: 'xaiApi',
            plainDataObj: { xaiApiKey: model }
        })
        const graph = JSON.parse(JSON.parse(fs.readFileSync(path.join(root, 'samples/harnesses/field-team.canvas.json'))).flowData)
        graph.nodes.find((n) => n.data.name === 'chatXAI').data.credential = credential.id
        const flow = await operator('chatflows', { type: 'HARNESS', name, apiAccessMode: 'private', flowData: JSON.stringify(graph) })
        const roster = await operator('harnesses/' + name)
        assert.ok(roster.workspaceId && roster.createdAt && roster.chatflowId === flow.id)
        async function issueReader(keyName) {
            const issued = await operator('apikey', {
                keyName,
                permissions: ['chatflows:view'],
                accessPolicy: { scopes: ['predict', 'harness:run', 'harness:read'] },
                resources: [{ resourceType: 'HARNESS', resourceId: flow.id }]
            })
            return issued.find((k) => k.keyName === keyName).apiKey
        }
        const key = await issueReader('page-reader')
        const second = await issueReader('second-page-reader')
        env.CUTTLELY_NATIVE_STATIC_PAGES = JSON.stringify([
            ...[page, 'http://catalog.example.invalid/index', 'http://catalog.example.invalid/details'].map((url) => ({
                workspaceId: roster.workspaceId,
                flowId: flow.id,
                generation: roster.createdAt,
                role: 'browser',
                url
            }))
        ])
        await app.stop()
        await boot()
        worker = spawn(
            process.execPath,
            [
                '-r',
                path.join(import.meta.dirname, 'fixtures/kraken-static-page-provider.cjs'),
                path.join(nativePackageRoot() || root, 'packages/harness/worker.mjs')
            ],
            { cwd: nativePackageRoot() || root, env, stdio: 'ignore' }
        )
        const call = async (route, question, mode = 'agent', signed = true, session = {}) => {
            const response = await fetch(base + '/api/v1/' + route, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    ...(signed && { authorization: 'Bearer ' + (typeof signed === 'string' ? signed : key) })
                },
                body: JSON.stringify({ question, mode, chatId: randomUUID(), ...session }),
                signal: AbortSignal.timeout(30000)
            })
            return { status: response.status, body: await response.json() }
        }
        const prediction = 'prediction/' + flow.id,
            named = 'harnesses/' + name + '/runs'
        assert.equal((await call(prediction, 'Read ' + page, 'agent', false)).status, 401)
        for (const [route, question, mode] of [
            [prediction, 'What hours are on ' + page + '?', 'agent'],
            [prediction, '¿Qué dice ' + page + '?', 'router'],
            [named, 'Read ' + page, 'agent']
        ]) {
            const result = await call(route, question, mode)
            assert.equal(result.status, 200, result.body.message)
            assert.equal(result.body.text, marker)
            if (route === named)
                assert.ok(
                    fs.readFileSync(env.QA_STATIC_MODEL_PIDS, 'utf8').trim().split('\n').includes(String(worker.pid)),
                    'named turn needs its actual external worker'
                )
        }
        for (const question of [
            'Read the page we discussed.',
            'Compare ' + page + ' with http://other.example.invalid/catalog',
            'Test our other action at ' + page
        ]) {
            const before = hits.length
            assert.equal((await call(prediction, question)).status, 422)
            assert.equal(hits.length, before)
        }
        assert.deepEqual(
            hits,
            Array.from({ length: 3 }, () => ({ authorized: true, authenticated: false }))
        )
        const disclosure = 'Open ' + page + ' and expand "Delivery hours" and "Holiday hours" and report their text.'
        catalogMode = 'disclosure'
        for (const route of [prediction, named]) {
            for (const mode of ['agent', 'router']) {
                const incoming = hits.length
                const result = await call(route, disclosure, mode)
                assert.equal(result.status, 200, result.body.message)
                assert.equal(result.body.text, marker + ' Holiday fixture hours.')
                assert.deepEqual(hits.slice(incoming), [{ authorized: true, authenticated: false }])
            }
        }
        const disclosureAttempt = hits.length
        assert.equal((await call(prediction, disclosure, 'agent', false)).status, 401)
        assert.equal((await call(prediction, disclosure.replace('/shipping', '/missing'))).status, 422)
        assert.equal(hits.length, disclosureAttempt)
        for (const bad of ['unknown disclosure', 'disclosure-active', 'unselected reference', 'finish early']) {
            catalogMode = bad === 'disclosure-active' ? bad : 'disclosure'
            const input = bad === 'unknown disclosure' ? disclosure.replace('Holiday hours', 'Unknown hours') : disclosure
            const control = env.QA_STATIC_DENIED_CARD + '.disclosure'
            if (['unselected reference', 'finish early'].includes(bad)) fs.writeFileSync(control, bad)
            const before = hits.length
            const denied = await call(prediction, input)
            assert.equal(denied.status, 422, bad)
            assert.ok(!JSON.stringify(denied.body).includes(marker))
            assert.deepEqual(hits.slice(before), [{ authorized: true, authenticated: false }])
            fs.rmSync(control, { force: true })
        }
        catalogMode = 'linked'
        const callers = [key, second, await issueReader('third-page-reader'), await issueReader('fourth-page-reader')]
        const beforeBurst = hits.length
        burstGate = { ...Promise.withResolvers(), target: beforeBurst + callers.length }
        const timer = setTimeout(burstGate.resolve, 5000)
        try {
            const results = await Promise.all(callers.map((caller) => call(prediction, 'Read ' + page, 'router', caller)))
            assert.deepEqual(
                results.map((result) => result.status),
                callers.map(() => 200)
            )
            assert.deepEqual(
                results.map((result) => result.body.text),
                callers.map(() => marker)
            )
            assert.equal(new Set(results.map((result) => result.body.chatId)).size, callers.length)
            assert.deepEqual(
                hits.slice(beforeBurst),
                callers.map(() => ({ authorized: true, authenticated: false }))
            )
        } finally {
            burstGate.resolve()
            burstGate = undefined
            clearTimeout(timer)
        }
        const source = 'http://catalog.example.invalid/index',
            destination = 'http://catalog.example.invalid/details'
        const follow = 'Follow the link from ' + source + ' to ' + destination + ' and report its text.'
        const initial = hits.length
        for (const [route, mode] of [
            [prediction, 'agent'],
            [prediction, 'router'],
            [named, 'router']
        ]) {
            const option = route === named ? ' refresh ref' : mode === 'router' ? ' bare ref' : ''
            const got = await call(route, follow + option, mode)
            assert.equal(got.status, 200, got.body.message)
            assert.equal(got.body.text, marker)
        }
        assert.deepEqual(
            hits.slice(initial).map((x) => [x.route, x.authenticated]),
            Array.from({ length: 3 }, () => [
                ['/index', false],
                ['/details', false]
            ]).flat()
        )
        for (const route of [prediction, named]) {
            const begin = hits.length
            const got = await call(route, follow + ' Then return to the index.', 'agent')
            assert.equal(got.status, 200, got.body.message)
            assert.equal(got.body.text, marker)
            assert.deepEqual(
                hits.slice(begin).map((hit) => hit.route),
                ['/index', '/details']
            )
        }
        for (const control of ['back before reading', 'back twice']) {
            const begin = hits.length
            const denied = await call(prediction, follow + ' ' + control, 'agent')
            assert.equal(denied.status, 422, denied.body.message)
            assert.deepEqual(
                hits.slice(begin).map((hit) => hit.route),
                ['/index', '/details']
            )
        }
        for (const q of [
            'Compare ' + source + ' with ' + destination,
            'Click @e4 from our previous message.',
            'Follow the link from ' + source + ' to http://catalog.example.invalid/unapproved'
        ]) {
            const before = hits.length
            const got = await call(prediction, q)
            assert.equal(got.status, 422, got.body.message)
            assert.equal(hits.length, before)
        }
        for (const mode of ['unlinked', 'form', 'hidden', 'active-link', 'active-image', 'other-meta']) {
            catalogMode = mode
            const n = hits.length,
                got = await call(prediction, follow)
            assert.equal(got.status, 422, got.body.message)
            assert.deepEqual(
                hits.slice(n).map((x) => x.route),
                ['/index']
            )
        }
        catalogMode = 'table'
        const tableRead = await call(prediction, follow)
        assert.equal(tableRead.status, 200, tableRead.body.message)
        assert.equal(tableRead.body.text, detailMarker)
        catalogMode = 'linked'
        detailMarker = 'Shipping reference ' + randomUUID().slice(0, 8) + '.'
        const firstOwned = await call(prediction, follow)
        assert.equal(firstOwned.body.text, detailMarker)
        assert.ok(firstOwned.body.sessionToken)
        const n = hits.length,
            stolen = { chatId: firstOwned.body.chatId, sessionToken: firstOwned.body.sessionToken }
        const denied = await call(prediction, 'Read the previous link reference @e4.', 'agent', second, stolen)
        assert.equal(denied.status, 422)
        assert.equal(hits.length, n)
        assert.ok(!JSON.stringify(denied.body).includes(detailMarker))
        detailMarker = 'Shipping reference ' + randomUUID().slice(0, 8) + '.'
        const own = await call(prediction, follow, 'agent', second, stolen)
        assert.equal(own.status, 200, own.body.message)
        assert.equal(own.body.text, detailMarker)
        assert.notEqual(own.body.sessionToken, firstOwned.body.sessionToken)
        assert.notEqual(own.body.chatId, firstOwned.body.chatId)
        const before = hits.length
        for (const wrong of ['bad ref', 'other ref']) {
            const bad = await call(prediction, follow + ' ' + wrong)
            assert.equal(bad.status, 422, bad.body.message)
        }
        assert.deepEqual(
            hits.slice(before).map((x) => x.route),
            ['/index', '/index']
        )
        let signalReached, release
        const reached = new Promise((r) => {
                signalReached = r
            }),
            held = new Promise((r) => {
                release = r
            })
        pauseDetails = async () => {
            signalReached()
            await held
        }
        const pending = call(named, follow, 'router')
        try {
            await Promise.race([
                reached,
                pending.then(() => {
                    throw new Error('destination request was never observed')
                })
            ])
            const edit = structuredClone(graph)
            edit.nodes.find(
                (x) => x.data.name === 'harnessSpecialist' && x.data.inputs.specialistName === 'browser'
            ).data.inputs.instructions += ' Report only the published text.'
            const updated = await request(base + '/api/v1/chatflows/' + flow.id, {
                method: 'PUT',
                cookie: login.cookie,
                body: { id: flow.id, name, type: 'HARNESS', flowData: JSON.stringify(edit) }
            })
            assert.equal(updated.status, 200, 'ordinary publication replacement')
        } finally {
            release()
        }
        const changed = await pending
        assert.ok([409, 422].includes(changed.status), 'changed publication got ' + changed.status)
        assert.ok(!JSON.stringify(changed.body).includes(detailMarker), 'stale destination contents escaped')
        // Keep the saved clock attached. A signed two-page read must not prepare
        // that card or offer it to the specialist, on either public entry point.
        pauseDetails = undefined
        const withClock = structuredClone(graph)
        withClock.nodes.push({
            id: 'clock_0',
            data: { name: 'currentDateTime', label: 'Current Date and Time', category: 'Tools', inputs: { timezone: 'UTC' } }
        })
        withClock.edges.push({
            id: 'clock_0-browser_0-attached',
            source: 'clock_0',
            target: 'browser_0',
            targetHandle: 'browser_0-input-attached'
        })
        const assigned = await request(base + '/api/v1/chatflows/' + flow.id, {
            method: 'PUT',
            cookie: login.cookie,
            body: { id: flow.id, name, type: 'HARNESS', flowData: JSON.stringify(withClock) }
        })
        assert.equal(assigned.status, 200)
        const savedBrowser = (await operator('harnesses/' + name)).specialists.find((role) => role.name === 'browser')
        assert.deepEqual(
            savedBrowser.modules.map((card) => card.nodeName),
            ['currentDateTime']
        )
        for (const [route, mode, instruction] of [
            [prediction, 'agent', follow],
            [named, 'router', follow],
            [prediction, 'agent', follow + ' Then return to the index.'],
            [named, 'router', follow + ' Then return to the index.']
        ]) {
            const before = hits.length
            const read = await call(route, instruction, mode)
            assert.equal(read.status, 200, read.body.message)
            assert.equal(read.body.text, detailMarker)
            assert.deepEqual(
                hits.slice(before).map((hit) => hit.route),
                ['/index', '/details']
            )
        }
        const beforeOmission = hits.length
        fs.writeFileSync(env.QA_STATIC_DENIED_CARD + '.omit-back', '')
        try {
            const incomplete = await call(prediction, follow + ' Then return to the index.', 'agent')
            assert.equal(incomplete.status, 422)
            assert.ok(!JSON.stringify(incomplete.body).includes(detailMarker))
            assert.deepEqual(
                hits.slice(beforeOmission).map((hit) => hit.route),
                ['/index', '/details']
            )
        } finally {
            fs.unlinkSync(env.QA_STATIC_DENIED_CARD + '.omit-back')
        }
        for (const [route, mode] of [
            [prediction, 'agent'],
            [named, 'router']
        ]) {
            const beforeHeadingRead = hits.length
            const outline = await call(route, 'List the headings on ' + page, mode)
            assert.equal(outline.status, 200, outline.body.message)
            assert.equal(outline.body.text, 'Shipping desk')
            assert.deepEqual(hits.slice(beforeHeadingRead), [{ authorized: true, authenticated: false }])
        }
        for (const [route, mode, instruction] of [
            [prediction, 'agent', 'Read '],
            [named, 'router', 'Summarize ']
        ]) {
            const before = hits.length
            const read = await call(route, instruction + page, mode)
            assert.equal(read.status, 200, read.body.message)
            assert.equal(read.body.text, marker)
            assert.deepEqual(hits.slice(before), [{ authorized: true, authenticated: false }])
        }
        const beforeDenied = hits.length
        fs.writeFileSync(env.QA_STATIC_DENIED_CARD, '')
        assert.equal((await call(prediction, follow)).status, 422)
        fs.unlinkSync(env.QA_STATIC_DENIED_CARD)
        for (const q of [
            follow.replace('/details', '/unapproved'),
            follow + ' Then search the web for alternatives.',
            follow + ' Then return to the index and search the web for alternatives.',
            follow + ' Then search for alternatives and return to the index.',
            'List the headings on ' + page + ' and search for other suppliers.',
            'List the headings on http://catalog.example.invalid/outside',
            'Read ' + page + ' and search for alternatives.',
            'Summarize http://catalog.example.invalid/outside'
        ]) {
            assert.equal((await call(prediction, q)).status, 422)
        }
        assert.equal(hits.length, beforeDenied)
        for (const behavior of ['fileless-first', 'fileless-full']) {
            catalogMode = 'long-' + behavior
            fs.writeFileSync(env.QA_STATIC_PAGING, behavior)
            const answer = await call(named, 'Read ' + page, 'router')
            if (behavior === 'fileless-first') {
                assert.equal(answer.status, 200, answer.body.message)
                assert.equal(answer.body.text, marker)
            } else {
                assert.equal(answer.status, 422)
                assert.match(answer.body.message, /context/)
            }
        }
        const mixed = structuredClone(withClock)
        const role = mixed.nodes.find((node) => node.id === 'browser_0').data.inputs
        Object.assign(role, { enableShell: true, enableCodeExecution: true, enableFileAccess: true })
        const mixedSaved = await request(base + '/api/v1/chatflows/' + flow.id, {
            method: 'PUT',
            cookie: login.cookie,
            body: { id: flow.id, name, type: 'HARNESS', flowData: JSON.stringify(mixed) }
        })
        assert.equal(mixedSaved.status, 200)
        catalogMode = 'long'
        fs.writeFileSync(env.QA_STATIC_PAGING, '')
        for (const [route, mode] of [
            [named, 'router'],
            [prediction, 'agent']
        ]) {
            const before = hits.length
            const paged = await call(route, 'Read ' + page, mode)
            assert.equal(paged.status, 200, paged.body.message)
            assert.equal(paged.body.text, marker)
            assert.ok(
                fs
                    .readFileSync(env.QA_STATIC_PAGING + '.offsets', 'utf8')
                    .trim()
                    .split('\n').length >= 2,
                'traversed more than one read_file page'
            )
            assert.deepEqual(hits.slice(before), [{ authorized: true, authenticated: false }])
        }
        const cachePath = fs.readFileSync(env.QA_STATIC_PAGING, 'utf8')
        assert.match(cachePath, /^cache\/web\/browser-snapshot-[a-f0-9]{10}\.txt$/)
        fs.writeFileSync(env.QA_STATIC_PAGING, 'guess:' + cachePath)
        const beforeGuess = hits.length
        assert.equal((await call(named, 'Read ' + page, 'router', second)).status, 422)
        assert.equal(hits.length, beforeGuess)
        fs.writeFileSync(env.QA_STATIC_PAGING, 'revoke')
        const invalidated = call(named, 'Read ' + page, 'router')
        try {
            for (let i = 0; i < 300 && fs.readFileSync(env.QA_STATIC_PAGING, 'utf8') === 'revoke'; i++)
                await new Promise((resolve) => setTimeout(resolve, 25))
            assert.match(fs.readFileSync(env.QA_STATIC_PAGING, 'utf8'), /^cache\/web\/browser-snapshot-/)
            const updated = await request(base + '/api/v1/chatflows/' + flow.id, {
                method: 'PUT',
                cookie: login.cookie,
                body: { id: flow.id, name, type: 'HARNESS', flowData: JSON.stringify(withClock) }
            })
            assert.equal(updated.status, 200)
        } finally {
            fs.writeFileSync(env.QA_STATIC_PAGING + '.release', '')
        }
        const revokedRead = await invalidated
        assert.ok([409, 422].includes(revokedRead.status))
        assert.ok(!JSON.stringify(revokedRead.body).includes(marker), 'revoked cached page was withheld')
        t.diagnostic(
            `Reviewed links matched the released snapshot on signed agent, router and named worker requests. Publication change returned HTTP ${changed.status}.`
        )
    }
)

test('a caller and operator can select exact numbered pages from the same static catalog', async (t) => {
    const { approvedStaticPage, asksForStaticRead } = await import('../packages/harness/runtime/native-static-page.mjs')
    const role = { name: 'catalog', browser: true }
    const publication = { createdAt: 'published', workspaceId: 'workspace', chatflowId: 'flow' }
    const first = 'https://catalog.example.invalid/list?page=1'
    const second = 'https://catalog.example.invalid/list?page=2'
    const source = (question) => ({
        name: 'team',
        roster: publication,
        checkRole: true,
        assertNativeAuthority() {},
        moduleOptions: {
            nativeSourceTurn: { directCallerQuestion: true, question },
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: { via: 'api_key', apiKeyId: 'owner' },
                harnessCaller: { via: 'api_key', apiKeyId: 'owner', harnessIds: { team: 'flow' } },
                expectedHarnessChatflowId: 'flow'
            }
        }
    })
    const old = process.env.CUTTLELY_NATIVE_STATIC_PAGES
    t.after(() => {
        if (old === undefined) delete process.env.CUTTLELY_NATIVE_STATIC_PAGES
        else process.env.CUTTLELY_NATIVE_STATIC_PAGES = old
    })
    const select = (urls) => {
        process.env.CUTTLELY_NATIVE_STATIC_PAGES = JSON.stringify(
            urls.map((url) => ({ workspaceId: 'workspace', flowId: 'flow', generation: 'published', role: 'catalog', url }))
        )
    }
    select([first, second])
    const disclosure = (url) => `Open ${url} and expand "Delivery hours" and "Holiday hours" and report their text.`
    const sectionRequest = source(disclosure(first))
    assert.deepEqual(approvedStaticPage(sectionRequest, role)?.disclosures, ['Delivery hours', 'Holiday hours'])
    assert(asksForStaticRead(sectionRequest))
    const wrongPublication = source(disclosure(first))
    wrongPublication.roster = { ...publication, createdAt: 'replaced' }
    assert.equal(approvedStaticPage(wrongPublication, role), undefined)
    const differentCaller = source(disclosure(first))
    differentCaller.moduleOptions.flowOptions.nestedFlowCaller.apiKeyId = 'other'
    assert.equal(approvedStaticPage(differentCaller, role), undefined)
    assert.equal(approvedStaticPage(source(disclosure(first.replace('=1', '=3'))), role), undefined)
    assert.equal(approvedStaticPage(source(disclosure(first)), { ...role, shell: true }), undefined)
    assert.equal(approvedStaticPage(source(disclosure(first).replace('Holiday hours', 'Delivery hours')), role), undefined)
    const question = (to) => 'Follow the link from ' + first + ' to ' + to + ' and return to the source page.'
    assert.equal(approvedStaticPage(source('Read ' + second), role)?.url, second)
    const linkRequest = (target) =>
        `Could you start at [Overview](${first})? Then follow its link to [Shipping](${target}), quote its text, then return to the source page.`
    const direct = source(`What does [Shipping](${second}) say?`)
    assert(asksForStaticRead(direct))
    assert.equal(approvedStaticPage(direct, role)?.url, second)
    for (const address of [second, '?page=2', '/list?page=2']) {
        const ctx = source(linkRequest(address))
        assert(asksForStaticRead(ctx))
        const link = approvedStaticPage(ctx, role)
        assert.equal(link.target.url, second)
        assert(link.returnToSource)
    }
    for (const message of [
        linkRequest('?page=3'),
        linkRequest('//elsewhere.invalid/list?page=2'),
        linkRequest('/other/../list?page=2'),
        linkRequest('%3fpage=2'),
        linkRequest(second).replace('[Overview]', '![Overview]'),
        linkRequest(second).replace('[Shipping]', '[https://elsewhere.invalid]'),
        linkRequest(second).replace('[Shipping]', '[Nested [Shipping]]'),
        `Read [Shipping](?page=2)`,
        `Read [Shipping][ref]\n[ref]: ${second}`,
        `Read an example: \`[Shipping](${second})\``
    ])
        assert.equal(approvedStaticPage(source(message), role), undefined)
    assert.equal(asksForStaticRead(source('Search catalog sites for public pricing.')), false)
    assert.equal(asksForStaticRead(source(`What does ${second} rank for in search?`)), false)
    const granted = approvedStaticPage(source(question(second)), role)
    assert.equal(granted.target.url, second)
    assert.equal(granted.returnToSource, true)
    assert.equal(approvedStaticPage(source(question(second.replace('=2', '=3'))), role), undefined)
    const binding = JSON.parse(process.env.CUTTLELY_NATIVE_STATIC_PAGES)
    binding[0].redirects = [first.replace('=1', '=3')]
    process.env.CUTTLELY_NATIVE_STATIC_PAGES = JSON.stringify(binding)
    assert.equal(approvedStaticPage(source(question(second)), role), undefined)
    for (const query of [
        '?',
        '?page=0',
        '?page=01',
        '?page=10000',
        '?page=%32',
        '?PAGE=2',
        '?page=2&token=x',
        '?page=2&page=3',
        '?next=/private',
        '?page=2#detail'
    ]) {
        const url = first.split('?')[0] + query
        select([url])
        assert.equal(approvedStaticPage(source('Read ' + url), role), undefined)
    }
    for (const other of [second.replace('/list', '/other'), second.replace('catalog.', 'other.')]) {
        select([first, other])
        assert.equal(approvedStaticPage(source(question(other)), role), undefined)
    }
})

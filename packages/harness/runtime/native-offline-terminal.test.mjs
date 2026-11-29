import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { bindCanvasOwner } from '../canvas-ownership.mjs'
import { saveHarness } from '../store.mjs'
import { openOfflineTerminal } from './native-offline-terminal.mjs'

const setting = 'CUTTLELY_NATIVE_OFFLINE_TERMINALS'
const role = { name: 'terminal', shell: true }
const workspaceId = '11111111-1111-4111-8111-111111111111'
const flowId = '22222222-2222-4222-8222-222222222222'
const generation = '2026-11-28T12:00:00.000Z'
const authorization = { via: 'api_key', apiKeyId: 'fixture-key', harnessIds: { fixture: flowId } }
const base64 = (value) => Buffer.from(value).toString('base64')
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

function context(options) {
    return {
        name: 'fixture',
        checkRole() {},
        assertNativeAuthority() {},
        roster: { name: 'fixture', createdAt: generation, workspaceId, chatflowId: flowId, specialists: [role] },
        moduleOptions: {
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: { via: 'api_key', apiKeyId: authorization.apiKeyId },
                harnessCaller: authorization,
                expectedHarnessChatflowId: flowId
            },
            nativeSourceTurn: { question: 'Use my terminal to process the uploaded report.' }
        },
        ...options
    }
}

function enable(t) {
    const prior = process.env[setting]
    process.env[setting] = JSON.stringify([{ workspaceId, flowId, generation, role: role.name }])
    t.after(() => {
        if (prior === undefined) delete process.env[setting]
        else process.env[setting] = prior
    })
}

const result = (overrides) => ({ exitCode: 0, stdout: '', stderr: '', files: {}, ...overrides })

test('the offline terminal requires a ready worker, a saved enrolled role, and a current direct caller', (t) => {
    enable(t)
    const current = context()
    const testBackend = { ready: () => true, run: async () => assert.fail('validation must not execute code') }
    assert.ok(openOfflineTerminal(current, role, testBackend))
    assert.equal(openOfflineTerminal(current, role, { ready: () => false }), null)
    for (const other of [
        { ...role, shell: false },
        { ...role, name: 'another-role' },
        { ...role, browser: true },
        { ...role, codeExecution: true }
    ]) {
        assert.equal(openOfflineTerminal(current, other, testBackend), null)
    }
    for (const other of [
        context({ checkRole: undefined }),
        context({ replay: true }),
        context({ roster: { ...current.roster, workspaceId: '44444444-4444-4444-8444-444444444444' } }),
        context({ roster: { ...current.roster, createdAt: '2026-11-28T12:00:01.000Z' } }),
        context({
            moduleOptions: { ...current.moduleOptions, flowOptions: { ...current.moduleOptions.flowOptions, nestedFlowDepth: 1 } }
        }),
        context({
            moduleOptions: {
                ...current.moduleOptions,
                flowOptions: {
                    ...current.moduleOptions.flowOptions,
                    nestedFlowCaller: { ...current.moduleOptions.flowOptions.nestedFlowCaller, apiKeyId: 'unrelated-key' }
                }
            }
        }),
        context({
            moduleOptions: {
                ...current.moduleOptions,
                flowOptions: { ...current.moduleOptions.flowOptions, expectedHarnessChatflowId: 'not-the-admitted-canvas' }
            }
        })
    ]) {
        assert.equal(openOfflineTerminal(other, role, testBackend), null)
    }
})

test('normal terminal arguments and multiline commands cross the protocol without rewriting shell syntax', async (t) => {
    enable(t)
    const calls = []
    const tool = openOfflineTerminal(context(), role, {
        ready: () => true,
        run: async (request) => {
            calls.push(request)
            return result({ exitCode: 3, stdout: '\x1b[32m7\x1b[0m\n', stderr: 'warning\nBearer fake-token-1234\n' })
        }
    })
    assert.equal(tool.tool.function.name, 'terminal')
    const command = "printf '%s\\n' 7 3 | sort -n\nexit 3"
    const args = { command, timeout: 5, workdir: '/work/output', background: false, pty: false }
    tool.validate(args)
    assert.equal(calls.length, 0)
    assert.deepEqual(JSON.parse(await tool.execute(args)), { output: '7\nwarning\nBearer [redacted]', exit_code: 3, error: null })
    assert.deepEqual(calls, [
        { language: 'shell', source: "cd -- '/work/output' || exit\n" + command, files: {}, timeoutMs: 5000, signal: undefined }
    ])
    for (const invalid of [
        { command: '' },
        { command: 'printf ok', background: true },
        { command: 'printf ok', pty: true },
        { command: 'printf ok', workdir: '/outside' },
        { command: 'printf ok', workdir: '/' },
        { command: 'printf ok', workdir: '/work/../outside' },
        { command: 'printf ok', workdir: '/work/./output' },
        { command: 'printf ok', timeout: 31 },
        { command: 'printf ok', unexpected: {} },
        { command: 'x\0y' },
        { command: 'é'.repeat(17 * 1024) }
    ])
        assert.throws(() => tool.validate(invalid), { code: 'native_unsupported' })
    assert.equal(calls.length, 1)
})

test('only receipt-verified uploads and successful caller-local output copies enter a worker call', async (t) => {
    enable(t)
    const sales = 'order,total\nA,4\nB,9\n'
    const c = context({
        checkedUploadDigests: new Map([
            ['uploads/report.csv', sha256(sales)],
            ['uploads/changed.csv', sha256('original')]
        ]),
        managedUploads: {
            'uploads/report.csv': base64(sales),
            'uploads/changed.csv': base64('substituted'),
            'uploads/unverified.csv': base64('unverified')
        }
    })
    const calls = []
    const next = [
        result({
            files: {
                'output/summary.csv': base64('total\n13\n'),
                'output/work.txt': base64('intermediate'),
                'output/invalid.pdf': base64('not a PDF'),
                '../outside.csv': base64('never deliver')
            }
        }),
        result({ exitCode: 2, stdout: 'partial output', files: { 'output/uncommitted.csv': base64('never deliver') } }),
        result({ stdout: '13\n', files: {} })
    ]
    const backend = {
        ready: () => true,
        run: async (request) => {
            calls.push(request)
            return next.shift()
        }
    }
    const tool = openOfflineTerminal(c, role, backend)
    await tool.execute({ command: 'printf report' })
    const [artifact, ...otherArtifacts] = tool.generatedFiles()
    assert.equal(artifact.name, 'summary.csv')
    assert.equal(artifact.type, 'csv')
    assert.equal(artifact.base64, base64('total\n13\n'))
    assert.equal(otherArtifacts.length, 0)
    await tool.execute({ command: 'exit 2' })
    assert.deepEqual(
        tool.generatedFiles().map((item) => item.name),
        ['summary.csv']
    )
    const differentCall = openOfflineTerminal(context(), role, backend)
    assert.deepEqual(differentCall.generatedFiles(), [])
    await differentCall.execute({ command: 'printf 13' })
    assert.deepEqual(
        calls.map((call) => call.files),
        [
            { 'uploads/report.csv': base64(sales) },
            {
                'uploads/report.csv': base64(sales),
                'output/summary.csv': base64('total\n13\n'),
                'output/work.txt': base64('intermediate'),
                'output/invalid.pdf': base64('not a PDF')
            },
            {}
        ]
    )
})

test('checks cancellation and grant revocation before dispatch and after the guest completes', async (t) => {
    enable(t)
    const cancellation = new AbortController()
    let calls = 0
    const cancelled = openOfflineTerminal(context({ workSignal: cancellation.signal }), role, {
        ready: () => true,
        run: async ({ signal }) => {
            calls++
            assert.equal(signal, cancellation.signal)
            cancellation.abort(new Error('Fixture cancellation'))
            return result({ files: { 'output/late.csv': base64('late') } })
        }
    })
    await assert.rejects(cancelled.execute({ command: 'printf ok' }), /Fixture cancellation/)
    assert.throws(() => cancelled.generatedFiles(), /Fixture cancellation/)
    await assert.rejects(cancelled.execute({ command: 'printf never' }), /Fixture cancellation/)
    assert.equal(calls, 1)

    const revoked = openOfflineTerminal(context(), role, {
        ready: () => true,
        run: async () => {
            delete process.env[setting]
            return result({ files: { 'output/late.csv': base64('late') } })
        }
    })
    await assert.rejects(revoked.execute({ command: 'printf ok' }), { code: 'forbidden' })
    assert.throws(() => revoked.generatedFiles(), { code: 'forbidden' })
})

const testGuest = process.env.CUTTLELY_TEST_NATIVE_OFFLINE_REQUIRED === '1' || Boolean(process.env.CUTTLELY_NATIVE_WORKER_IMAGE)
test(
    'the real guest runs a report pipeline, reads its retained files and isolates a new delegation',
    { skip: !testGuest, timeout: 90000 },
    async (t) => {
        enable(t)
        const sales = 'order,total\nB,9\nA,4\n'
        const shell = openOfflineTerminal(
            context({
                checkedUploadDigests: new Map([['uploads/orders.csv', sha256(sales)]]),
                managedUploads: { 'uploads/orders.csv': base64(sales) }
            }),
            role
        )
        assert.ok(shell)
        const command = [
            'printf "order,total\\n" > output/sorted.csv',
            'tail -n +2 uploads/orders.csv | sort >> output/sorted.csv',
            'awk -F, \'NR > 1 { sum += $2 } END { printf "total\\n%d\\n", sum }\' output/sorted.csv > output/summary.csv',
            'cat output/summary.csv'
        ].join('\n')
        const first = JSON.parse(await shell.execute({ command }))
        assert.deepEqual(first, { output: 'total\n13', exit_code: 0, error: null })
        assert.equal(
            Buffer.from(shell.generatedFiles().find((file) => file.name === 'sorted.csv').base64, 'base64').toString(),
            'order,total\nA,4\nB,9\n'
        )
        const later = JSON.parse(await shell.execute({ command: 'cat summary.csv', workdir: '/work/output/' }))
        assert.deepEqual(later, first)
        const unrelated = openOfflineTerminal(context(), role)
        assert.deepEqual(JSON.parse(await unrelated.execute({ command: 'test ! -e output/summary.csv && printf empty' })), {
            output: 'empty',
            exit_code: 0,
            error: null
        })
    }
)

function chat(overrides) {
    return context({ chatId: 'shell-background-chat', ...overrides })
}

function guestOnDemand() {
    const calls = []
    return {
        ready: () => true,
        calls,
        run(request) {
            const { promise, resolve, reject } = Promise.withResolvers()
            request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
            calls.push({ ...request, resolve })
            return promise
        }
    }
}

test('background terminal processes are resumable by their signed chat, never by a foreign chat or actor', async (t) => {
    enable(t)
    const guest = guestOnDemand()
    const first = openOfflineTerminal(chat(), role, guest)
    assert.equal(first.processTool.function.name, 'process_manage')
    first.validate({ command: 'printf job', background: true })
    assert.deepEqual(guest.calls, [])
    const launched = JSON.parse(await first.execute({ command: 'printf job', background: true }))
    const id = launched.session_id
    assert.match(id, /^proc_[0-9a-f]{32}$/)
    assert.deepEqual(launched, { session_id: id, status: 'running', exit_code: null, output: '' })
    assert.equal(guest.calls[0].source, 'printf job')

    const c = chat()
    const otherCaller = { ...authorization, apiKeyId: 'foreign-key' }
    for (const foreign of [
        chat({ chatId: 'other-chat' }),
        chat({
            moduleOptions: {
                ...c.moduleOptions,
                flowOptions: { ...c.moduleOptions.flowOptions, nestedFlowCaller: otherCaller, harnessCaller: otherCaller }
            }
        })
    ]) {
        const shell = openOfflineTerminal(foreign, role, guest)
        assert.deepEqual(JSON.parse(await shell.manageProcess({ action: 'list' })), { processes: [] })
        await assert.rejects(shell.manageProcess({ action: 'poll', session_id: id }), { code: 'native_unsupported' })
        await assert.rejects(shell.manageProcess({ action: 'cancel', session_id: id }), { code: 'native_unsupported' })
    }
    assert.equal(guest.calls[0].signal.aborted, false)

    const resumed = openOfflineTerminal(chat(), role, guest)
    const completion = resumed.manageProcess({ action: 'wait', session_id: id, timeout: 5 })
    guest.calls[0].resolve(result({ stdout: 'x'.repeat(9000) + '\nBearer not-a-secret\n', exitCode: 7 }))
    const final = JSON.parse(await completion)
    assert.equal(final.exit_code, 7)
    assert.equal(final.status, 'exited')
    assert.equal(final.output.length, 8192)
    assert.match(final.output, /Bearer \[redacted\]$/)
    assert.deepEqual(JSON.parse(await resumed.manageProcess({ action: 'log', session_id: id })), final)
    assert.deepEqual(resumed.generatedFiles(), [])
})

test('the owning chat can cancel a background job and the per-chat active limit is enforced', async (t) => {
    enable(t)
    const guest = guestOnDemand()
    const shell = openOfflineTerminal(chat({ chatId: 'shell-cancel-chat' }), role, guest)
    const first = JSON.parse(await shell.execute({ command: 'long one', background: true }))
    const second = JSON.parse(await shell.execute({ command: 'long two', background: true }))
    await assert.rejects(shell.execute({ command: 'third', background: true }), { code: 'native_worker_busy' })
    const firstResult = JSON.parse(await shell.manageProcess({ action: 'kill', session_id: first.session_id }))
    assert.equal(firstResult.status, 'cancelling')
    assert.equal(guest.calls[0].signal.aborted, true)
    const stopped = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: first.session_id }))
    assert.equal(stopped.status, 'cancelled')
    assert.equal(stopped.output, '')
    const next = JSON.parse(await shell.execute({ command: 'replacement', background: true }))
    await shell.manageProcess({ action: 'kill', session_id: next.session_id })
    await shell.manageProcess({ action: 'kill', session_id: second.session_id })
    for (const job of [second, next]) await shell.manageProcess({ action: 'wait', session_id: job.session_id })
})

test('a chat can start more commands after its oldest completed results fill its retention limit', async (t) => {
    enable(t)
    const shell = openOfflineTerminal(chat({ chatId: 'shell-result-retention-chat' }), role, {
        ready: () => true,
        run: async () => result({})
    })
    const ids = []
    for (let i = 0; i < 10; i++) {
        const launched = JSON.parse(await shell.execute({ command: 'printf done', background: true }))
        ids.push(launched.session_id)
        await shell.manageProcess({ action: 'wait', session_id: launched.session_id })
    }
    assert.deepEqual(
        JSON.parse(await shell.manageProcess({ action: 'list' })).processes.map((entry) => entry.session_id),
        ids.slice(-8)
    )
    await assert.rejects(shell.manageProcess({ action: 'log', session_id: ids[0] }), { code: 'native_unsupported' })
})

test('aborted starts and revoked grants cancel pending work and hide the old result', async (t) => {
    enable(t)
    const guest = guestOnDemand()
    const controller = new AbortController()
    const chatId = 'shell-revoke-chat'
    const shell = openOfflineTerminal(chat({ chatId, workSignal: controller.signal }), role, guest)
    const first = JSON.parse(await shell.execute({ command: 'long one', background: true }))
    controller.abort()
    assert.equal(guest.calls[0].signal.aborted, true)

    const resumed = openOfflineTerminal(chat({ chatId }), role, guest)
    await assert.rejects(resumed.manageProcess({ action: 'poll', session_id: first.session_id }), { code: 'native_unsupported' })
    const second = JSON.parse(await resumed.execute({ command: 'long two', background: true }))
    const activeGrant = process.env[setting]
    delete process.env[setting]
    await new Promise((resolve) => guest.calls[1].signal.addEventListener('abort', resolve, { once: true }))
    process.env[setting] = activeGrant
    await assert.rejects(resumed.manageProcess({ action: 'poll', session_id: second.session_id }), { code: 'native_unsupported' })
})

function liveFixture(t) {
    enable(t)
    const before = process.env.CUTTLELY_DATA_DIR
    const dir = mkdtempSync(path.join(tmpdir(), 'cuttlely-live-terminal-'))
    process.env.CUTTLELY_DATA_DIR = dir
    t.after(() => {
        if (before === undefined) delete process.env.CUTTLELY_DATA_DIR
        else process.env.CUTTLELY_DATA_DIR = before
        rmSync(dir, { recursive: true, force: true })
    })
    const record = saveHarness({
        ...chat().roster,
        chief: { model: { nodeName: 'chatXAI' } },
        specialists: [{ ...role }]
    })
    process.env[setting] = JSON.stringify([{ workspaceId, flowId, generation: record.createdAt, role: role.name }])
    const live = () => bindCanvasOwner({ ...record, tryId: 'released-live-try', tryOwner: 'api:' + authorization.apiKeyId }, true, true)
    return { record, live, chatId: 'published-shell-chat' }
}

test('a witnessed live prediction retains its scoped background job after the physical turn, while drafts are refused', async (t) => {
    const { record, live, chatId } = liveFixture(t)
    const guest = guestOnDemand()
    let turnActive = true
    const turn = new AbortController()
    const client = new AbortController()
    const request = chat({
        chatId,
        roster: live(),
        clientSignal: client.signal,
        workSignal: AbortSignal.any([client.signal, turn.signal]),
        assertNativeAuthority() {
            assert.ok(turnActive, 'The first Live Try was released')
        }
    })
    assert.equal(openOfflineTerminal({ ...request, roster: JSON.parse(JSON.stringify(request.roster)) }, role, guest), null)
    const shell = openOfflineTerminal(request, role, guest)
    const started = JSON.parse(await shell.execute({ command: 'printf from-published', background: true }))
    turnActive = false
    turn.abort()
    assert.equal(guest.calls[0].signal.aborted, false)
    const resumed = openOfflineTerminal(chat({ chatId, roster: live() }), role, guest)
    guest.calls[0].resolve(result({ stdout: 'from-published' }))
    const outcome = JSON.parse(await resumed.manageProcess({ action: 'wait', session_id: started.session_id }))
    assert.deepEqual(outcome, { session_id: started.session_id, status: 'exited', exit_code: 0, output: 'from-published' })

    const cancelled = new AbortController()
    const abandoned = openOfflineTerminal(chat({ chatId, roster: live(), clientSignal: cancelled.signal }), role, guest)
    const abandonedJob = JSON.parse(await abandoned.execute({ command: 'long call', background: true }))
    cancelled.abort()
    assert.equal(guest.calls[1].signal.aborted, true)
    await assert.rejects(resumed.manageProcess({ action: 'poll', session_id: abandonedJob.session_id }), { code: 'native_unsupported' })

    await delay(5)
    saveHarness({ ...record, specialists: [{ ...role }], description: 'New published revision' }, { overwrite: true })
    const revised = openOfflineTerminal(chat({ chatId, roster: live() }), role, guest)
    await assert.rejects(revised.manageProcess({ action: 'poll', session_id: started.session_id }), { code: 'native_unsupported' })
})

test(
    'a real background job remains readable in a second signed live prediction after the first releases its Try',
    { skip: !testGuest, timeout: 90000 },
    async (t) => {
        const { live, chatId } = liveFixture(t)
        const originalTurn = new AbortController()
        const original = openOfflineTerminal(chat({ chatId, roster: live(), workSignal: originalTurn.signal }), role)
        const started = JSON.parse(await original.execute({ command: "sleep 1; printf 'published Bash job\\n'", background: true }))
        originalTurn.abort()
        const resumed = openOfflineTerminal(chat({ chatId, roster: live() }), role)
        const completion = JSON.parse(await resumed.manageProcess({ action: 'wait', session_id: started.session_id, timeout: 15 }))
        assert.deepEqual(completion, { session_id: started.session_id, status: 'exited', exit_code: 0, output: 'published Bash job' })
    }
)

test(
    'the real offline guest completes a background command and a second job can be stopped',
    { skip: !testGuest, timeout: 90000 },
    async (t) => {
        enable(t)
        const shell = openOfflineTerminal(chat({ chatId: 'shell-real-guest-chat' }), role)
        assert.ok(shell)
        const started = JSON.parse(
            await shell.execute({ command: "sleep 1; printf 'started in background\\n'; test ! -e /run/secrets", background: true })
        )
        assert.equal(started.status, 'running')
        const completion = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: started.session_id, timeout: 15 }))
        assert.deepEqual(completion, { session_id: started.session_id, status: 'exited', exit_code: 0, output: 'started in background' })
        const pending = JSON.parse(await shell.execute({ command: 'sleep 10; printf never', background: true }))
        await delay(800)
        await shell.manageProcess({ action: 'kill', session_id: pending.session_id })
        const cancelled = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: pending.session_id, timeout: 10 }))
        assert.equal(cancelled.status, 'cancelled')
        assert.equal(cancelled.output, '')

        const exceeded = JSON.parse(await shell.execute({ command: 'sleep 5', timeout: 1, background: true }))
        const timeout = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: exceeded.session_id, timeout: 10 }))
        assert.equal(timeout.status, 'timed_out')
        assert.equal(timeout.exit_code, 124)
    }
)

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { openOfflinePythonSession } from './native-offline-python-session.mjs'
import { openOfflinePython } from './native-offline-python.mjs'
import { acquireOfflineWorkerSlot } from './native-offline-worker.mjs'

const role = { name: 'python', codeExecution: true, fileAccess: true }
const encode = (value) => Buffer.from(value).toString('base64')
const output = 'output/counts.csv'
const upload = 'uploads/orders.csv'
const csv = encode('region,orders\nEast,3\n')
const source = { code: 'print("complete")' }
const options = {
    ready: () => true,
    granted: () => true
}
const success = (files = {}, stdout = '') => ({ exitCode: 0, stderr: '', stdout, files })

function context(extra = {}) {
    return {
        assertNativeAuthority() {},
        checkedUploadDigests: new Map([[upload, createHash('sha256').update(Buffer.from(csv, 'base64')).digest('hex')]]),
        managedUploads: { [upload]: csv, 'uploads/legacy.csv': encode('should not enter this workspace') },
        ...extra
    }
}

test('offline Python needs an available worker and the ordinary saved Python role and operator grant', () => {
    const open = (specialist = role, overrides = {}) => openOfflinePython(context(), specialist, { ...options, ...overrides })
    assert.equal(open(role, { ready: () => false }), null)
    assert.equal(open(role, { granted: () => false }), null)
    for (const flags of [{ codeExecution: false }, { shell: true }, { browser: true }, { pinFirst: true }, { trustedOutputs: [{}] }])
        assert.equal(open({ ...role, ...flags }), null)
    let setting
    const worker = open(role, {
        granted(_context, specialist, key) {
            assert.equal(specialist, role)
            setting = key
            return true
        }
    })
    assert.equal(setting, 'CUTTLELY_NATIVE_OFFLINE_PYTHON')
    assert.deepEqual(
        worker.tools.map((tool) => tool.function.name),
        ['execute_code']
    )
    assert.doesNotMatch(worker.tools[0].function.description, /legacy\.csv/)
})

test('validate checks the whole call before starting the offline interpreter', async () => {
    let ran = false
    const worker = openOfflinePython(context(), role, {
        ...options,
        run() {
            ran = true
        }
    })
    assert.throws(() => worker.validate('terminal', source), { code: 'native_unsupported' })
    for (const args of [
        { code: '' },
        { code: 'print(1)\0' },
        { code: '🌳'.repeat(8193) },
        { code: 'print(1)', reset: 'true' },
        { code: 'print(1)', files: { '/etc/environment': 'pass through' } },
        { code: 'print(1)', timeoutMs: 900000 },
        { code: 'print(1)', image: 'ordinary asset' }
    ])
        await assert.rejects(worker.execute('execute_code', args), { code: 'native_unsupported' })
    assert.equal(ran, false)
})

test('a changed verified upload stops the tool before the kernel launches', async () => {
    const c = context({ managedUploads: { [upload]: encode('replacement bytes') } })
    const worker = openOfflinePython(c, role, {
        ...options,
        openSession() {
            assert.fail('the unverified file must not enter an execution workspace')
        }
    })
    await assert.rejects(worker.execute('execute_code', source), { code: 'upload_changed' })
})

test('a failed kernel must reset explicitly and cannot publish an earlier session after loss', async () => {
    let starts = 0,
        stops = 0,
        runs = 0
    const worker = openOfflinePython(context(), role, {
        ...options,
        openSession() {
            starts++
            return {
                async execute() {
                    if (++runs === 2) throw Object.assign(Error('worker timed out'), { code: 'native_worker_timeout' })
                    return success({ [output]: csv })
                },
                async close() {
                    stops++
                }
            }
        }
    })
    const first = JSON.parse(await worker.execute('execute_code', source))
    assert.deepEqual(first.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: false })
    await assert.rejects(worker.execute('execute_code', source), { code: 'native_worker_timeout' })
    assert.deepEqual(worker.generatedFiles(), [])
    await assert.rejects(worker.execute('execute_code', source), { code: 'native_worker_unavailable' })
    assert.equal(starts, 1)
    assert.equal(stops, 1)
    const reset = JSON.parse(await worker.execute('execute_code', { ...source, reset: true }))
    assert.deepEqual(reset.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: true })
    assert.equal(starts, 2)
    await worker.close()
    assert.equal(stops, 2)
    await assert.rejects(worker.execute('execute_code', source), { code: 'native_worker_unavailable' })
})

test('offline Python receives only verified uploads and successfully produced files in the current delegation', async () => {
    const received = []
    const workers = {
        ...options,
        run: async (request) => {
            received.push(request)
            return success({ [output]: csv, 'output/scratch.json': encode('{"count":3}') }, '3\n')
        }
    }
    const worker = openOfflinePython(context(), role, workers)
    const fresh = openOfflinePython(context(), role, workers)
    const first = JSON.parse(await worker.execute('execute_code', source))
    assert.deepEqual(first.kernel, { mode: 'stateless', reused: false, execution_count: 1, state_reset: false })
    assert.equal(first.output, '3\n')
    assert.equal(first.stdout_bytes_total, 2)
    assert.equal(received[0].language, 'python')
    assert.deepEqual(received[0].files, { [upload]: csv })
    const files = worker.generatedFiles()
    assert.equal(files.length, 2)
    assert.deepEqual([files[1].name, files[1].type, files[1].mime], ['scratch.json', 'bin', 'application/octet-stream'])
    assert.equal(files[0].name, 'counts.csv')
    assert.equal(files[0].type, 'csv')
    assert.equal(files[0].base64, csv)
    await worker.execute('execute_code', source)
    assert.deepEqual(received[1].files, { [upload]: csv, [output]: csv, 'output/scratch.json': encode('{"count":3}') })
    await fresh.execute('execute_code', source)
    assert.deepEqual(received[2].files, { [upload]: csv })
    const reset = JSON.parse(await worker.execute('execute_code', { ...source, reset: true }))
    assert.equal(reset.kernel.state_reset, true)
    assert.deepEqual(received[3].files, { [upload]: csv })
})

test('files and charts require File Access, typed bytes must match, and failed cells cannot publish their writes', async () => {
    const png = encode(Buffer.from('89504e470d0a1a0a', 'hex'))
    const expected = ['counts.csv', 'chart.PNG', 'report.svg']
    const results = [
        success({
            [output]: csv,
            'output/hollow.pdf': encode('not a PDF'),
            'output/chart.PNG': png,
            'output/invalid.png': encode('<svg/>'),
            'output/report.svg': encode('<svg/>'),
            'output/path..html': encode('<p/>'),
            'output/unreadable.csv': encode(Buffer.from([0]))
        }),
        { exitCode: 3, stdout: 'partial\n', stderr: 'test failure\n', files: { 'output/partial.csv': csv } }
    ]
    const worker = openOfflinePython(context(), role, { ...options, run: async () => results.shift() })
    await worker.execute('execute_code', source)
    assert.deepEqual(
        worker.generatedFiles().map((item) => item.name),
        expected
    )
    const failure = JSON.parse(await worker.execute('execute_code', source))
    assert.equal(failure.status, 'error')
    assert.equal(failure.exit_code, 3)
    assert.match(failure.output, /partial\n\n--- stderr ---\ntest failure/)
    assert.deepEqual(
        worker.generatedFiles().map((item) => item.name),
        expected
    )

    const noFiles = openOfflinePython(
        context(),
        { ...role, fileAccess: false },
        { ...options, run: async () => success({ [output]: csv, 'output/chart.png': png, 'output/report.svg': encode('<svg/>') }) }
    )
    await noFiles.execute('execute_code', source)
    assert.deepEqual(noFiles.generatedFiles(), [])
})

test('Python output follows existing controls and rechecks the saved grant before making output available', async () => {
    let current = true
    const c = context({
        assertNativeAuthority() {
            if (!current) throw Object.assign(Error('Saved team changed'), { code: 'harness_changed' })
        }
    })
    const worker = openOfflinePython(c, role, {
        ...options,
        run: async () => success({}, '\u001b[32m' + 'x'.repeat(50000) + '\u001b[0m')
    })
    const result = JSON.parse(await worker.execute('execute_code', source))
    assert.equal(result.stdout_truncated, true)
    assert.equal(result.stdout_bytes_total, 50009)
    assert.equal(result.stdout_bytes_captured, 50000)
    assert.doesNotMatch(result.output, /\u001b/)
    const changed = openOfflinePython(c, role, {
        ...options,
        run: async () => {
            current = false
            return success({ [output]: csv })
        }
    })
    await assert.rejects(changed.execute('execute_code', source), { code: 'harness_changed' })
    assert.throws(() => changed.generatedFiles(), { code: 'harness_changed' })
})

test('an aborted Python delegation cancels its running cell and prevents queued dispatch', async () => {
    const controller = new AbortController()
    let calls = 0
    let notifyStarted
    const started = new Promise((resolve) => {
        notifyStarted = resolve
    })
    const worker = openOfflinePython(context({ workSignal: controller.signal }), role, {
        ...options,
        run: ({ signal }) =>
            new Promise((_resolve, reject) => {
                calls++
                assert.equal(signal, controller.signal)
                signal.addEventListener('abort', () => reject(signal.reason), { once: true })
                notifyStarted()
            })
    })
    const first = worker.execute('execute_code', source)
    await started
    const second = worker.execute('execute_code', source)
    const stopped = [assert.rejects(first, { name: 'AbortError' }), assert.rejects(second, { name: 'AbortError' })]
    controller.abort()
    await Promise.all(stopped)
    assert.equal(calls, 1)
})

test(
    'the signed role executes stock Python with verified CSV input, no host environment and delegation-local output files',
    {
        skip: !process.env.CUTTLELY_TEST_NATIVE_PYTHON_DOCKER,
        timeout: 60_000
    },
    async (t) => {
        const roster = { workspaceId: 'fixture-workspace', chatflowId: 'fixture-flow', createdAt: '2026-11-28T00:00:00Z' }
        const actor = { via: 'api_key', apiKeyId: 'fixture-caller' }
        const c = context({
            name: 'fixture-team',
            roster,
            checkRole() {},
            moduleOptions: {
                flowOptions: {
                    nestedFlowDepth: 0,
                    nestedFlowCaller: actor,
                    harnessCaller: { ...actor, harnessIds: { 'fixture-team': roster.chatflowId } },
                    expectedHarnessChatflowId: roster.chatflowId
                }
            }
        })
        const settings = {
            CUTTLELY_NATIVE_OFFLINE_PYTHON: JSON.stringify([
                { workspaceId: roster.workspaceId, flowId: roster.chatflowId, generation: roster.createdAt, role: role.name }
            ]),
            CUTTLELY_PYTHON_FIXTURE_SECRET: 'host-only-synthetic-value'
        }
        for (const [name, value] of Object.entries(settings)) {
            const previous = process.env[name]
            process.env[name] = value
            t.after(() => {
                if (previous === undefined) delete process.env[name]
                else process.env[name] = previous
            })
        }
        const worker = openOfflinePython(c, role)
        assert.ok(worker, 'the test must configure a local pinned Docker worker image')
        t.after(() => worker.close())
        assert.equal(openOfflinePython({ ...c, replay: true }, role), null)
        assert.equal(openOfflinePython({ ...c, roster: { ...roster, createdAt: 'other-generation' } }, role), null)

        const code = [
            'import csv, os, socket, pip',
            'assert pip.__version__',
            'from dataclasses import dataclass',
            'from pathlib import Path',
            '@dataclass',
            'class Row:',
            '    region: str',
            '    orders: int',
            'with Path("uploads/orders.csv").open() as stream:',
            '    rows = [Row(row["region"], int(row["orders"])) for row in csv.DictReader(stream)]',
            'assert not Path("uploads/legacy.csv").exists()',
            'assert "CUTTLELY_PYTHON_FIXTURE_SECRET" not in os.environ',
            'assert {name for _, name in socket.if_nameindex()} == {"lo"}',
            'def twice(value):',
            '    return value * 2',
            'Path("output/counts.csv").write_text("region,count\\n" + "".join(f"{x.region},{x.orders * 2}\\n" for x in rows))',
            'print({x.region: x.orders * 2 for x in rows})'
        ].join('\n')
        const result = JSON.parse(await worker.execute('execute_code', { code }))
        assert.equal(result.status, 'success', result.output)
        assert.equal(result.output, "{'East': 6}\n")
        assert.equal(Buffer.from(worker.generatedFiles()[0].base64, 'base64').toString(), 'region,count\nEast,6\n')

        assert.deepEqual(result.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: false })
        const read = { code: 'print(rows[0].region, twice(rows[0].orders), Path("output/counts.csv").is_file())' }
        const next = JSON.parse(await worker.execute('execute_code', read))
        assert.equal(next.output, 'East 6 True\n')
        assert.deepEqual(next.kernel, { mode: 'session', reused: true, execution_count: 2, state_reset: false })
        const error = JSON.parse(
            await worker.execute('execute_code', {
                code: 'Path("output/failed.csv").write_text("failed,data\\n")\nraise ValueError("fixture failure")'
            })
        )
        assert.equal(error.status, 'error')
        assert.match(error.output, /ValueError: fixture failure/)
        const after = JSON.parse(await worker.execute('execute_code', read))
        assert.equal(after.output, next.output)
        assert.equal(after.kernel.execution_count, 4)
        assert.deepEqual(
            worker.generatedFiles().map((entry) => entry.name),
            ['counts.csv']
        )
        const large = JSON.parse(await worker.execute('execute_code', { code: 'os.write(1, b"x" * 40000)' }))
        assert.equal(large.stdout_bytes_total, 40000)
        assert.equal(large.stdout_bytes_captured, 32768)
        assert.equal(large.stdout_bytes_omitted, 7232)
        assert.equal(large.stdout_truncated, true)
        const reset = JSON.parse(await worker.execute('execute_code', { ...read, reset: true }))
        assert.equal(reset.status, 'error')
        assert.match(reset.output, /NameError/)
        assert.deepEqual(reset.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: true })
        assert.deepEqual(worker.generatedFiles(), [])
    }
)

test(
    'an actual Python kernel timeout ends the interpreter without accepting another cell',
    { skip: !process.env.CUTTLELY_TEST_NATIVE_PYTHON_DOCKER, timeout: 30000 },
    async (t) => {
        const worker = openOfflinePythonSession({ files: {}, cellTimeoutMs: 200 })
        t.after(() => worker.close())
        const first = await worker.execute('count = 5\nprint(count)')
        assert.equal(first.stdout, '5\n')
        await assert.rejects(worker.execute('while True:\n    pass'), { code: 'native_worker_timeout' })
        await assert.rejects(worker.execute('print(count)'), { code: 'native_worker_timeout' })
        await worker.close()
        const slots = Array.from({ length: 4 }, () => acquireOfflineWorkerSlot())
        try {
            assert.throws(() => acquireOfflineWorkerSlot(), { code: 'native_worker_busy' })
        } finally {
            for (const release of slots) release()
        }
    }
)

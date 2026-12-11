import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { openReportSizeCode, reportSizeReader } from './native-report-size.mjs'

function fixture() {
    const role = { name: 'reporter', shell: true, fileAccess: true, codeExecution: true }
    const abort = new AbortController()
    const context = { managedFileOwner: 'owner', checkRole: true, assertNativeAuthority() {}, workSignal: abort.signal }
    const name = 'report-1234567890abcdef.xlsx'
    const items = [{ specialist: role.name, name, base64: Buffer.alloc(2049, 42).toString('base64') }]
    const outputs = () => items
    const open = () => openReportSizeCode(reportSizeReader(context, role, outputs))
    return { role, abort, context, name, items, outputs, open }
}

test('completed artifact metadata preserves Python printing, byte and KiB semantics', async () => {
    const { name, open } = fixture(),
        code = open()
    for (const [source, text] of [
        ['import os\nprint(os.path.getsize("' + name + '"))', '2049'],
        ['import os\nf = "' + name + '"\namount = os.path.getsize(f)\nprint(amount)', '2049'],
        ['import os\nf = "' + name + '"\nprint(os.path.getsize(f) // 1024)', '2'],
        [
            'import os\nf = "' + name + '"\nprint(f"Ready {os.path.basename(f)}: {os.path.getsize(f) // 1024} KiB")',
            'Ready ' + name + ': 2 KiB'
        ],
        ['from pathlib import Path\nprint(Path("' + name + '").stat().st_size)', '2049'],
        ['from pathlib import Path\nout = Path("' + name + '")\nprint(out.stat().st_size == 0)', 'False']
    ]) {
        code.validate({ code: source })
        const result = JSON.parse(await code.execute({ code: source }))
        assert.equal(result.output, text + '\n')
        assert.equal(result.stdout_bytes_total, Buffer.byteLength(text + '\n'))
        assert.equal(result.tool_calls_made, 0)
    }
})

test('metadata filters credentials in formatted text while counting its original UTF-8 bytes', async () => {
    const { name, open } = fixture()
    const token = 'ghp_QA' + 'a'.repeat(32)
    const source = 'import os\nf = "' + name + '"\nprint(f"📊 ' + token + ' {os.path.basename(f)} {os.path.getsize(f) // 1024}")'
    const raw = '📊 ' + token + ' ' + name + ' 2\n'
    const result = JSON.parse(await open().execute({ code: source }))
    assert.match(result.output, /^📊 ghp_QA\.\.\.[a-f0-9]{4} /)
    assert.equal(result.stdout_bytes_captured, Buffer.byteLength(raw))
    assert.equal(result.output.includes(token), false)
})

test('artifact inspection requires all saved grants and rechecks cancellation, generation and delegation at execution', async () => {
    const { role, abort, context, name, items, outputs, open } = fixture()
    const args = { code: 'import os\nprint(os.path.getsize("' + name + '"))' }
    for (const key of ['shell', 'fileAccess', 'codeExecution'])
        assert.equal(reportSizeReader(context, { ...role, [key]: false }, outputs), null)
    for (const patch of [{ replay: true }, { checkRole: false }, { managedFileOwner: null }])
        assert.equal(reportSizeReader({ ...context, ...patch }, role, outputs), null)
    assert.equal(openReportSizeCode(null), undefined)
    const handler = open()
    handler.validate(args)
    items[0].specialist = 'sibling'
    await assert.rejects(() => handler.execute(args), { code: 'native_unsupported' })
    items[0].specialist = role.name
    items.push(items[0])
    await assert.rejects(() => handler.execute(args), { code: 'native_unsupported' })
    items.length = 0
    await assert.rejects(() => handler.execute(args), { code: 'native_unsupported' })
    context.assertNativeAuthority = () => {
        throw Error('generation changed')
    }
    await assert.rejects(() => handler.execute(args), /generation changed/)
    abort.abort()
    await assert.rejects(() => handler.execute(args), { name: 'AbortError' })
})

test('unbound variables, imports, foreign paths, mixed cells and forged tool options cannot provide artifact metadata', async () => {
    const code = fixture().open()
    for (const source of [
        'print(os.path.getsize("chart.png"))',
        'import os\nprint(os.path.getsize(file))',
        'import os\nos = "chart.png"\nprint(os.path.getsize(os))',
        'import os\na = "../chart.png"\nprint(os.path.getsize(a))',
        'import os\nprint(os.path.getsize("uploads/report.csv"))',
        'import os\na = "chart.png"\nprint(f"{os.path.basename(a)}: {os.path.getsize(b) // 1024}")',
        'import os\na = "chart.png"\nprint(a.stat().st_size)',
        'from pathlib import Path\np = Path("chart.png")\nprint(p.exists())',
        'import os\nf = "chart.png"\nprint(os.path.getsize(f))\nprint(42)',
        'import os\nprint(os.path.getsize("chart.png") or 0)'
    ])
        assert.throws(() => code.validate({ code: source }), { code: 'native_unsupported' })
    const valid = 'import os\nprint(os.path.getsize("chart.png"))'
    for (const options of [{ reset: 'true' }, { cwd: '.' }, { base64: 'YQ==' }])
        await assert.rejects(() => code.execute({ code: valid, ...options }), { code: 'native_unsupported' })
})

test('one filename binding lives only within the current metadata handle and can be explicitly reset', async () => {
    const { name, open } = fixture()
    const handle = open(),
        first = { code: 'import os\nf = "' + name + '"\nprint(os.path.getsize(f))' }
    const again = { code: 'print(os.path.getsize(f))' }
    handle.validate(first)
    assert.throws(() => handle.validate(again), { code: 'native_unsupported' })
    const run = async (h, args) => JSON.parse(await h.execute(args))
    assert.deepEqual((await run(handle, first)).kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: false })
    assert.deepEqual((await run(handle, again)).kernel, { mode: 'session', reused: true, execution_count: 2, state_reset: false })
    await assert.rejects(() => open().execute(again), { code: 'native_unsupported' })
    const fresh = await run(handle, { reset: true, code: 'from pathlib import Path\nprint(Path("' + name + '").stat().st_size)' })
    assert.deepEqual(fresh.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: true })
    assert.throws(() => handle.validate(again), { code: 'native_unsupported' })
})

test('the reporting role can inspect dimensions and verify its own generated PNG across cells', async () => {
    const { createCanvas } = await import('@napi-rs/canvas')
    const { items, role, open } = fixture()
    const bytes = await createCanvas(73, 29).encode('png')
    const artifact = { specialist: role.name, name: 'chart.png', base64: bytes.toString('base64') }
    items.push(artifact)
    const handle = open()
    const call = async (source, reset = false) => JSON.parse(await handle.execute({ code: source, reset }))
    const first = await call('from PIL import Image\npicture = "chart.png"\nwidth, height = Image.open(picture).size\nprint(width, height)')
    assert.equal(first.output, '73 29\n')
    assert.equal((await call('print(Image.open(picture).size)')).output, '(73, 29)\n')
    assert.equal((await call('with Image.open(picture) as image:\n    print(image.height)')).output, '29\n')
    const verify = 'with Image.open(picture) as image:\n    image.verify()'
    const receipt = await call(verify)
    assert.equal(receipt.output, '')
    assert.equal(receipt.stdout_bytes_total, 0)
    assert.equal(receipt.kernel.execution_count, 4)
    for (const code of [
        'from PIL import Image\nprint(Image.open("../chart.png").size)',
        'with Image.open(picture) as picture:\n    picture.verify()',
        'print(Image.open(picture).convert("RGB"))',
        'with Image.open(picture) as img:\n    img.save("out.png")'
    ])
        await assert.rejects(() => call(code), { code: 'native_unsupported' })
    handle.validate({ code: verify })
    artifact.specialist = 'another-reporter'
    await assert.rejects(() => call(verify), { code: 'native_unsupported' })
    artifact.specialist = role.name
    const corrupt = Buffer.from(bytes)
    corrupt[corrupt.indexOf('IDAT') + 4] ^= 1
    artifact.base64 = corrupt.toString('base64')
    await assert.rejects(() => call(verify), { code: 'native_unsupported' })
    artifact.base64 = bytes.subarray(0, -12).toString('base64')
    await assert.rejects(() => call(verify), { code: 'native_unsupported' })
    await assert.rejects(() => call(verify, true), { code: 'native_unsupported' })
})

test('report validation helpers check only named outputs and keep Python state local to one delegation', async (t) => {
    const { items, open } = fixture()
    const file = 'report-1234567890abcdef.csv'
    items[0].name = file
    const body = [
        'import os',
        'def inspect_files(files):',
        '    for path in files:',
        '        size = os.path.getsize(path)',
        '        print(os.path.basename(path), size // 1024)'
    ].join('\n')
    const call = 'inspect_files(["' + file + '"])'
    const handler = open()
    const firstCall = handler.execute({ code: body + '\n' + call })
    // Run the real worker first. A missing decoder or optional report assets do not
    // prevent this helper from working. Only a known unsupported host qualifies.
    let first
    try {
        first = JSON.parse(await firstCall)
    } catch (error) {
        if (error.code !== 'workspace_unavailable' || process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED === '1' || !lacksLandlock())
            throw error
        await assert.rejects(handler.execute({ code: call }), { code: 'native_unsupported' })
        t.skip('Host lacks Landlock ABI 3. Worker refused execution and retained no helper.')
        return
    }
    assert.equal(first.output, file + ' 2\n')
    assert.equal(first.kernel.reused, false)
    const size = JSON.parse(await handler.execute({ code: 'import os\nprint(os.path.getsize("' + file + '"))' }))
    assert.equal(size.output, '2049\n')
    const again = JSON.parse(await handler.execute({ code: call }))
    assert.equal(again.output, first.output)
    assert.equal(again.kernel.reused, true)
    await assert.rejects(open().execute({ code: call }), { code: 'native_unsupported' })
    await assert.rejects(handler.execute({ code: call, reset: true }), { code: 'native_unsupported' })
    const run = (text) => handler.execute({ code: body.replace('size // 1024', text) + '\n' + call })
    await assert.rejects(run('open(path, "rb").read(1000)'), { code: 'native_unsupported' })
    await assert.rejects(run('os.path.dirname(path)'), { code: 'native_unsupported' })
    await assert.rejects(run('os.path.getsize("other.csv")'), { code: 'native_unsupported' })
    const shadow = open()
    await shadow.execute({ code: body + '\n' + call })
    await shadow.execute({ code: 'import os\ninspect_files = "' + file + '"\nprint(os.path.getsize(inspect_files))' })
    await assert.rejects(shadow.execute({ code: call }), { code: 'native_unsupported' })
    items[0].specialist = 'neighbor'
    await assert.rejects(handler.execute({ code: call }), { code: 'native_unsupported' })
})

// Check the kernel prerequisite independently so application and Python worker
// errors still fail this integration test on supported hosts.
function lacksLandlock() {
    if (process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) return true
    const probe = spawnSync(
        '/usr/bin/python3',
        [
            '-ISB',
            '-c',
            [
                'import ctypes, errno, sys',
                'libc = ctypes.CDLL(None, use_errno=True)',
                'abi = libc.syscall(444, 0, 0, 1)', // landlock_create_ruleset, VERSION
                'unavailable = 0 <= abi < 3 or (abi < 0 and ctypes.get_errno() in (errno.ENOSYS, errno.EOPNOTSUPP, errno.EPERM))',
                'sys.exit(77 if unavailable else 0)'
            ].join('\n')
        ],
        { timeout: 3000 }
    )
    return probe.status === 77
}

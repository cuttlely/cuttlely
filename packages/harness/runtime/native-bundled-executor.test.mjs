import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { bundledExecutorSelected } from './native-bundled-executor.mjs'
import { hasOfflineWorkerGrant, offlineWorkerReady, runOfflineWorker } from './native-offline-worker.mjs'
import { openOfflinePythonSession } from './native-offline-python-session.mjs'
import { openOfflinePython } from './native-offline-python.mjs'
import { openOfflineTerminal } from './native-offline-terminal.mjs'
import { withOfflinePythonTurn } from './native-offline-python-continuity.mjs'
import { matchesTurnType } from '../images.mjs'

const required = process.env.CUTTLELY_TEST_BUNDLED_EXECUTOR_REQUIRED === '1'
const physical = { skip: !required && !bundledExecutorSelected(), timeout: 60000 }
const encode = (text) => Buffer.from(text).toString('base64')
const role = { name: 'execution', codeExecution: true, fileAccess: true }
function context(specialist = role) {
    const caller = { via: 'api_key', apiKeyId: 'bundled-executor-fixture' }
    return {
        name: 'executor-fixture',
        checkRole() {},
        assertNativeAuthority() {},
        roster: { workspaceId: 'fixture-workspace', chatflowId: 'fixture-flow', createdAt: 'current', specialists: [specialist] },
        moduleOptions: {
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: caller,
                harnessCaller: { ...caller, harnessIds: { 'executor-fixture': 'fixture-flow' } },
                expectedHarnessChatflowId: 'fixture-flow'
            }
        }
    }
}

test('bundled execution uses saved role permissions and the signed caller without enrollment', physical, async (t) => {
    assert.equal(bundledExecutorSelected(), true)
    assert.equal(offlineWorkerReady(), true)
    const request = context()
    assert.equal(hasOfflineWorkerGrant(request, role, 'CUTTLELY_NATIVE_OFFLINE_PYTHON'), true)
    assert.equal(hasOfflineWorkerGrant(request, { ...role }, 'CUTTLELY_NATIVE_OFFLINE_PYTHON'), false)
    assert.equal(hasOfflineWorkerGrant({ ...request, replay: true }, role, 'CUTTLELY_NATIVE_OFFLINE_PYTHON'), false)
    const foreign = context()
    foreign.moduleOptions.flowOptions.harnessCaller.apiKeyId = 'foreign'
    assert.equal(hasOfflineWorkerGrant(foreign, role, 'CUTTLELY_NATIVE_OFFLINE_PYTHON'), false)
    process.env.CUTTLELY_NATIVE_OFFLINE_PYTHON = '[]'
    assert.equal(hasOfflineWorkerGrant(request, role, 'CUTTLELY_NATIVE_OFFLINE_PYTHON'), false)
    delete process.env.CUTTLELY_NATIVE_OFFLINE_PYTHON
    const python = openOfflinePython(request, role)
    assert.ok(python)
    t.after(() => python.close())
    const result = JSON.parse(await python.execute('execute_code', { code: 'from statistics import mean\nprint(mean([3, 5, 7]))' }))
    assert.equal(result.status, 'success')
    assert.equal(result.output, '5\n')
    assert.equal(openOfflineTerminal(context(), role), null)
    const terminalRole = { name: 'shell', shell: true, fileAccess: true }
    const shell = openOfflineTerminal(context(terminalRole), terminalRole)
    assert.ok(shell)
    const command = JSON.parse(
        await shell.execute({ command: "printf 'pear\\napple\\npear\\n' | sort | uniq -c > output/fruit.csv; cat output/fruit.csv" })
    )
    assert.equal(command.exit_code, 0)
    assert.match(command.output, /1 apple\n\s+2 pear/)
    assert.equal(shell.generatedFiles()[0].name, 'fruit.csv')
})

test('general Python has ordinary imports, loops, classes and a private persistent interpreter', physical, async (t) => {
    const kernel = openOfflinePythonSession({ files: { 'uploads/values.csv': encode('region,count\nEast,3\nWest,7\n') } })
    t.after(() => kernel.close())
    const first = await kernel.execute(
        [
            'from dataclasses import dataclass',
            'from pathlib import Path',
            'import csv',
            '@dataclass',
            'class Row:',
            '    region: str',
            '    count: int',
            'with Path("uploads/values.csv").open() as source:',
            '    rows = [Row(row["region"], int(row["count"])) for row in csv.DictReader(source)]',
            'print(sum(row.count for row in rows))'
        ].join('\n')
    )
    assert.equal(first.exitCode, 0, first.stderr)
    assert.equal(first.stdout, '10\n')
    const next = await kernel.execute('print(rows[1].region)\nPath("output/summary.csv").write_text("total,10\\n")')
    assert.equal(next.stdout, 'West\n')
    assert.equal(Buffer.from(next.files['output/summary.csv'], 'base64').toString(), 'total,10\n')
    const separate = openOfflinePythonSession({ files: {} })
    t.after(() => separate.close())
    const other = await separate.execute('from pathlib import Path\nprint("rows" in globals())\nprint(Path("output/summary.csv").exists())')
    assert.equal(other.stdout, 'False\nFalse\n')
    assert.equal(other.exitCode, 0)
    const failed = await kernel.execute('Path("output/failed.csv").write_text("failed,data\\n")\nraise ValueError("expected")')
    assert.equal(failed.exitCode, 1)
    const after = await kernel.execute('pass')
    assert.equal(after.files['output/failed.csv'], undefined)
})

test('Python can create readable PDF, Office, CSV and PNG with the bundled libraries', physical, async () => {
    const result = await runOfflineWorker({
        language: 'python',
        files: {},
        source: [
            'from reportlab.pdfgen import canvas',
            'from pypdf import PdfReader',
            'from docx import Document',
            'from openpyxl import Workbook, load_workbook',
            'from pptx import Presentation',
            'from PIL import Image, ImageDraw',
            'import csv',
            'pdf = canvas.Canvas("output/brief.pdf"); pdf.drawString(40, 700, "Readable execution report"); pdf.save()',
            'assert "Readable execution report" in PdfReader("output/brief.pdf").pages[0].extract_text()',
            'doc = Document(); doc.add_paragraph("Editable execution report"); doc.save("output/brief.docx")',
            'assert Document("output/brief.docx").paragraphs[0].text == "Editable execution report"',
            'book = Workbook(); book.active.append(["Native count", 12.5]); book.save("output/brief.xlsx")',
            'assert load_workbook("output/brief.xlsx").active["B1"].value == 12.5',
            'slides = Presentation(); slides.slides.add_slide(slides.slide_layouts[5]); slides.save("output/brief.pptx")',
            'assert len(Presentation("output/brief.pptx").slides) == 1',
            'image = Image.new("RGB", (320, 120), "white"); ImageDraw.Draw(image).text((20, 40), "Execution report", fill="black"); image.save("output/brief.png")',
            'assert Image.open("output/brief.png").size == (320, 120)',
            'with open("output/brief.csv", "w") as target: csv.writer(target).writerows([["name", "count"], ["Example", 12.5]])',
            'print("six readable formats")'
        ].join('\n')
    })
    assert.equal(result.exitCode, 0, result.stderr)
    assert.equal(result.stdout, 'six readable formats\n')
    for (const type of ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'png'])
        assert.equal(matchesTurnType(type, Buffer.from(result.files['output/brief.' + type], 'base64')), true, type)
})

test('jobs cannot read host files or secrets, mutate the image, create namespaces or open sockets', physical, async (t) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'executor-host-only-'))
    t.after(() => rmSync(directory, { recursive: true, force: true }))
    const marker = path.join(directory, 'private.txt')
    writeFileSync(marker, 'synthetic host-only marker')
    process.env.CUTTLELY_EXECUTOR_FIXTURE_SECRET = 'synthetic-env-marker'
    t.after(() => delete process.env.CUTTLELY_EXECUTOR_FIXTURE_SECRET)
    const result = await runOfflineWorker({
        language: 'python',
        files: {},
        source: [
            'import os, socket, ctypes, errno, platform, stat',
            'from pathlib import Path',
            'assert os.getuid() not in (0, 1000)',
            'assert "CUTTLELY_EXECUTOR_FIXTURE_SECRET" not in os.environ',
            `assert not Path(${JSON.stringify(marker)}).exists()`,
            'assert not Path("/proc").exists() and not Path("/usr/src/cuttlely").exists()',
            'for name, minor, mode in [("null", 3, 0o666), ("urandom", 9, 0o444)]:',
            '    device = os.lstat("/dev/" + name)',
            '    assert stat.S_ISCHR(device.st_mode) and device.st_rdev == os.makedev(1, minor)',
            '    assert device.st_uid == 0 and device.st_gid == 0 and stat.S_IMODE(device.st_mode) == mode',
            'with open("/dev/null", "wb") as sink: assert sink.write(b"probe") == 5',
            'with open("/dev/null", "rb") as empty: assert empty.read(1) == b""',
            'with open("/dev/urandom", "rb") as entropy:',
            '    first, second = entropy.read(32), entropy.read(32)',
            '    assert len(first) == len(second) == 32 and first != second',
            'for action in [lambda: socket.socket(), lambda: Path("/usr/bin/python3").chmod(0o777), lambda: Path("/escaped").write_text("bad")]:',
            '    try: action()',
            '    except OSError: pass',
            '    else: raise AssertionError("sandbox escape")',
            'libc = ctypes.CDLL(None, use_errno=True)',
            'assert libc.syscall(435, 0, 0) == -1 and ctypes.get_errno() == errno.ENOSYS',
            'clone = 56 if platform.machine() == "x86_64" else 220',
            'assert libc.syscall(clone, 0x10000000 | 17, 0, 0, 0, 0) == -1 and ctypes.get_errno() == errno.EPERM',
            'Path("output/link.csv").symlink_to("/etc/shadow")',
            'print("confined")'
        ].join('\n')
    })
    assert.equal(result.exitCode, 0, result.stderr)
    assert.equal(result.stdout, 'confined\n')
    assert.deepEqual(result.files, {})
    assert.equal(readFileSync(marker, 'utf8'), 'synthetic host-only marker')
})

test('mixed Python and shell roles share successful files and preserve Python variables', physical, async (t) => {
    const mixed = { ...role, shell: true }
    const request = context(mixed)
    const python = openOfflinePython(request, mixed)
    t.after(() => python.close())
    const shell = openOfflineTerminal(request, mixed, { run: (task) => python.runShell(task), sharedFiles: true })
    assert.ok(shell)
    assert.equal(shell.processTool, undefined, 'foreground commands share one interpreter')
    assert.equal(
        JSON.parse(
            await python.execute('execute_code', {
                code: 'from pathlib import Path\ncount = 40\nPath("output/value.txt").write_text("2\\n")'
            })
        ).status,
        'success'
    )
    const firstAttempt = JSON.parse(await shell.execute({ command: 'printf "value,2\\n" > output/count.csv; exit 7' }))
    assert.equal(firstAttempt.exit_code, 7)
    assert.equal(
        python.generatedFiles().some((file) => file.name === 'count.csv'),
        false
    )
    const result = JSON.parse(await shell.execute({ command: 'cat output/value.txt | awk \'{print "value," $1}\' > output/count.csv' }))
    assert.equal(result.exit_code, 0)
    assert.equal(result.output, '', 'redirection-only successful commands still export files')
    const continued = JSON.parse(
        await python.execute('execute_code', { code: 'print(count + int(Path("output/count.csv").read_text().strip().split(",")[1]))' })
    )
    assert.equal(continued.output, '42\n')
    const failed = JSON.parse(await shell.execute({ command: 'printf failed > output/failed.csv; exit 7' }))
    assert.equal(failed.exit_code, 7)
    assert.equal(JSON.parse(await python.execute('execute_code', { code: 'pass' })).status, 'success')
    assert.deepEqual(
        python.generatedFiles().map((file) => file.name),
        ['count.csv', 'value.txt']
    )
    assert.deepEqual(shell.generatedFiles(), [], 'files are delivered once through their shared owner')
})

test('process, memory and output-file limits are enforced inside the actual job', physical, async () => {
    const result = await runOfflineWorker({
        language: 'python',
        files: {},
        source: [
            'import os, time, signal, errno',
            'from pathlib import Path',
            'children = []',
            'try:',
            '    for _ in range(40):',
            '        pid = os.fork()',
            '        if pid == 0: time.sleep(10); os._exit(0)',
            '        children.append(pid)',
            'except OSError as error:',
            '    assert error.errno == errno.EAGAIN',
            'else: raise AssertionError("process limit missing")',
            'finally:',
            '    for pid in children: os.kill(pid, signal.SIGKILL)',
            '    for pid in children: os.waitpid(pid, 0)',
            'assert len(children) < 16',
            'try: body = bytearray(512 * 1024**2)',
            'except MemoryError: pass',
            'else: raise AssertionError("memory limit missing")',
            'try: Path("output/too-large.csv").write_bytes(b"x" * 262145)',
            'except OSError: pass',
            'else: raise AssertionError("file limit missing")',
            'print("bounded")'
        ].join('\n')
    })
    assert.equal(result.exitCode, 0, result.stderr)
    assert.equal(result.stdout, 'bounded\n')
})

test('concurrent jobs use distinct uids and cannot signal each other', physical, async (t) => {
    const first = openOfflinePythonSession({ files: {} })
    const second = openOfflinePythonSession({ files: {} })
    t.after(() => Promise.all([first.close(), second.close()]))
    const initial = await first.execute('import os\nprint(os.getuid(), os.getpid())')
    const [uid, pid] = initial.stdout.trim().split(' ').map(Number)
    const isolated = await second.execute(
        [
            'import os',
            `assert os.getuid() != ${uid}`,
            'try:',
            `    os.kill(${pid}, 0)`,
            'except PermissionError: print("separate uid")',
            'else: raise AssertionError("foreign process visible")'
        ].join('\n')
    )
    assert.equal(isolated.exitCode, 0, isolated.stderr)
    assert.equal(isolated.stdout, 'separate uid\n')
    assert.equal((await first.execute('print("still alive")')).stdout, 'still alive\n')
})

test('a real signed Python continuation survives a turn and resets for another caller or revision', physical, async () => {
    const chatId = randomUUID()
    async function turn(code, actor = 'bundled-executor-fixture', revision = 'current', completed = true) {
        const request = context()
        request.chatId = chatId
        request.roster.updatedAt = revision
        request.moduleOptions.flowOptions.nestedFlowCaller.apiKeyId = actor
        request.moduleOptions.flowOptions.harnessCaller.apiKeyId = actor
        return withOfflinePythonTurn(async () => {
            const worker = openOfflinePython(request, role)
            try {
                const result = JSON.parse(await worker.execute('execute_code', { code }))
                worker.complete()
                return { result, trace: { status: completed ? 'completed' : 'partial' } }
            } finally {
                await worker.close()
            }
        })
    }
    assert.equal((await turn('value = 41\nprint(value)')).result.output, '41\n')
    const continued = await turn('print(value + 1)')
    assert.equal(continued.result.kernel.reused, true)
    assert.equal(continued.result.output, '42\n')
    assert.equal((await turn('print("value" in globals())', 'different-authorized-caller', 'current', false)).result.output, 'False\n')
    const changed = await turn('print("value" in globals())', 'bundled-executor-fixture', 'new-revision', false)
    assert.equal(changed.result.output, 'False\n')
    assert.equal(changed.result.kernel.reused, false)
})

test('a real automatic shell background job finishes, cancels and enforces its timeout', physical, async () => {
    const shellRole = { name: 'background-shell', shell: true }
    const request = context(shellRole)
    request.chatId = randomUUID()
    const shell = openOfflineTerminal(request, shellRole)
    assert.ok(shell.processTool)
    const started = JSON.parse(await shell.execute({ command: 'sleep 0.2; printf finished', background: true }))
    const finished = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: started.session_id, timeout: 10 }))
    assert.equal(finished.status, 'exited')
    assert.equal(finished.output, 'finished')
    const pending = JSON.parse(await shell.execute({ command: 'sleep 10; printf never', background: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
    await shell.manageProcess({ action: 'kill', session_id: pending.session_id })
    const cancelled = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: pending.session_id, timeout: 10 }))
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(cancelled.output, '')
    const bounded = JSON.parse(await shell.execute({ command: 'sleep 5', timeout: 1, background: true }))
    const expired = JSON.parse(await shell.manageProcess({ action: 'wait', session_id: bounded.session_id, timeout: 10 }))
    assert.equal(expired.status, 'timed_out')
    assert.equal(expired.exit_code, 124)
})

test('timeouts, cancellation and detached children retire the complete job', physical, async (t) => {
    await assert.rejects(runOfflineWorker({ language: 'shell', source: 'sleep 10', files: {}, timeoutMs: 300 }), {
        code: 'native_worker_timeout'
    })
    const controller = new AbortController()
    const cancelled = runOfflineWorker({ language: 'python', source: 'import time; time.sleep(30)', files: {}, signal: controller.signal })
    const timer = setTimeout(() => controller.abort(new Error('test cancellation')), 300)
    t.after(() => clearTimeout(timer))
    await assert.rejects(cancelled, /test cancellation/)
    const detached = await runOfflineWorker({
        language: 'python',
        files: {},
        source: [
            'import os, time',
            'pid = os.fork()',
            'if pid == 0:',
            '    os.setsid()',
            '    time.sleep(100)',
            '    os._exit(0)',
            'print(pid, flush=True)'
        ].join('\n')
    })
    assert.equal(detached.exitCode, 0, detached.stderr)
    assert.equal(existsSync('/proc/' + Number(detached.stdout.trim())), false, 'detached child must be reaped before delivery')
    const kernel = openOfflinePythonSession({ files: {}, cellTimeoutMs: 200 })
    t.after(() => kernel.close())
    assert.equal((await kernel.execute('print(6 * 7)')).stdout, '42\n')
    await assert.rejects(kernel.execute('while True: pass'), { code: 'native_worker_timeout' })
    await assert.rejects(kernel.execute('print(1)'), { code: 'native_worker_timeout' })
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { openUploadShell } from './native-upload-shell.mjs'
import { withManagedUploads } from './native-files.mjs'
import { issueManagedUpload, selectPredictionFiles } from '../prediction-files.mjs'

const file = 'uploads/sales.csv'
const src =
    'item,amount\r\n' +
    Array.from({ length: 19 }, (_, i) => 'item' + String(i + 1).padStart(2, '0') + ',' + (i + 1) * 7 + '\r\n').join('') +
    'last,140'
const role = { shell: true }
function context(body = src, source = file) {
    return {
        checkRole() {},
        managedFileOwner: 'bound-owner',
        checkedUploadFiles: new Set([source]),
        managedUploads: { [source]: Buffer.from(body).toString('base64') },
        assertNativeAuthority() {}
    }
}
test('verified CSV uses the released foreground terminal result shape and preserves CRLF and the unterminated last line', () => {
    const reader = openUploadShell(context(), role)
    for (const [command, output] of [
        ['wc -c', '234 uploads/sales.csv'],
        ['wc -l', '20 uploads/sales.csv'],
        ['wc -lc', '20 234 uploads/sales.csv'],
        ['wc -l -c', '20 234 uploads/sales.csv'],
        ['head -n 2', 'item,amount\r\nitem01,7'],
        ['tail -2', 'item19,133\r\nlast,140']
    ])
        assert.deepEqual(JSON.parse(reader.execute({ command: command + ' ' + file, workdir: '.' })), { output, exit_code: 0, error: null })
    const name = 'uploads/sales east.txt'
    const quoted = openUploadShell(context(src, name), role)
    assert.equal(JSON.parse(quoted.execute({ command: 'wc -l "' + name + '"' })).output, '20 ' + name)
    assert.throws(() => quoted.validate({ command: 'wc -l ' + name }), { code: 'native_unsupported' })
})
test('requires selected on-demand shell and current private receipts; supports one file and one fixed operation', () => {
    const c = context()
    for (const options of [{ checkRole: null }, { replay: true }, { managedFileOwner: null }, { checkedUploadFiles: new Set() }])
        assert.equal(openUploadShell({ ...c, ...options }, role), null)
    for (const options of [
        { shell: false },
        { browser: true },
        { codeExecution: true },
        { fileAccess: true },
        { modules: [{ nodeName: 'calculator' }] },
        { mcpServers: [{}] },
        { playbooks: [{}] }
    ])
        assert.equal(openUploadShell(c, { ...role, ...options }), null)
    const reader = openUploadShell(c, role)
    const invalid = [
        { command: 'wc -c uploads/previous.csv' },
        { command: 'wc -l ' + file, workdir: '/elsewhere' },
        { command: 'wc -l ' + file, background: true },
        { command: 'head -n 0 ' + file },
        { command: 'head -11 ' + file },
        { command: 'ls uploads' },
        { command: 'wc -lc < ' + file + ' ' + file },
        { command: 'cat ' + file },
        { command: 'head -1 ' + file + ' | wc -l | wc -c' },
        { command: 'wc -lc ' + file + '\n' }
    ]
    for (const args of invalid) assert.throws(() => reader.validate(args), { code: 'native_unsupported' })
})
test('bounded windows leave private middle rows, limit output, and recheck cancellation and publication', () => {
    const a = openUploadShell(context('one\ntwo\nthree\n'), role)
    assert.equal(JSON.parse(a.execute({ command: 'head -1 ' + file })).output, 'one')
    assert.equal(JSON.parse(a.execute({ command: 'tail -1 ' + file })).output, 'three')
    assert.throws(() => a.execute({ command: 'head -2 ' + file }), { code: 'native_unsupported' })
    const b = openUploadShell(context('x'.repeat(4097) + '\nmiddle\nend\n'), role)
    assert.throws(() => b.execute({ command: 'head -1 ' + file }), { code: 'native_unsupported' })
    const c = openUploadShell(context(Buffer.from([27, 10, 1, 10, 0, 10])), role)
    assert.throws(() => c.execute({ command: 'tail -1 ' + file }), { code: 'native_unsupported' })
    const aborted = AbortSignal.abort()
    const cancelled = openUploadShell({ ...context(), workSignal: aborted }, role)
    assert.throws(() => cancelled.execute({ command: 'wc -l ' + file }), { name: 'AbortError' })
    let reads = 0
    const revoked = openUploadShell(
        {
            ...context(),
            assertNativeAuthority() {
                if (++reads === 2) throw Object.assign(Error('changed'), { code: 'harness_changed' })
            }
        },
        role
    )
    assert.throws(() => revoked.execute({ command: 'head -1 ' + file }), { code: 'harness_changed' })
})

test('wc counts multiple verified operands in shell order and supports input redirection', () => {
    const c = context('x\n'.repeat(10), 'uploads/a.txt')
    const wide = 'uploads/wide b.txt'
    c.checkedUploadFiles.add(wide)
    c.managedUploads[wide] = Buffer.from('x'.repeat(219) + '\n').toString('base64')
    const reader = openUploadShell(c, role)
    const run = (command) => JSON.parse(reader.execute({ command })).output
    assert.equal(run('wc -lc -- uploads/a.txt "uploads/wide b.txt"'), '10  20 uploads/a.txt\n  1 220 uploads/wide b.txt\n 11 240 total')
    assert.equal(
        run("wc -c 'uploads/wide b.txt' uploads/a.txt uploads/a.txt"),
        '220 uploads/wide b.txt\n 20 uploads/a.txt\n 20 uploads/a.txt\n260 total'
    )
    assert.equal(run('wc -cl < "uploads/wide b.txt"'), '1 220')
    for (const args of [
        'wc -l uploads/a.txt uploads/missing.txt',
        'wc -c "uploads/wide b.txt"x',
        'wc -c uploads/a.txt > output',
        'wc -l <',
        'head -1 uploads/a.txt uploads/a.txt'
    ])
        assert.throws(() => run(args), { code: 'native_unsupported' })
})

test('sha256sum reports only admitted digests in operand order and cannot read binary text', () => {
    const c = context('item,amount\r\nlast,140')
    const binary = 'uploads/archive copy.xlsx'
    const binaryDigest = 'fa052d3aebe5fb83f466c32ba2846347583bf1113d25cfaa939c041a3e7f38f5'
    const textDigest = 'fc0e90039520cb8ecc2d756a2ff6b5d6aadcc3ea08fa780ef09ea879472da81d'
    c.managedUploads[binary] = Buffer.from([0, 255, 192, 128, 10]).toString('base64')
    c.managedUploads['uploads/legacy.xlsx'] = c.managedUploads[binary]
    c.checkedUploadDigests = new Map([
        [file, textDigest],
        [binary, binaryDigest]
    ])
    const reader = openUploadShell(c, role)
    const run = (command) => JSON.parse(reader.execute({ command, workdir: '.' }))
    assert.deepEqual(run('sha256sum -- "uploads/archive copy.xlsx" uploads/sales.csv'), {
        output: binaryDigest + '  ' + binary + '\n' + textDigest + '  ' + file,
        exit_code: 0,
        error: null
    })
    for (const command of [
        'sha256sum uploads/legacy.xlsx',
        'sha256sum uploads/../sales.csv',
        'sha256sum uploads/sales.csv | wc -c',
        'sha256sum uploads/sales.csv > out.txt',
        'sha256sum < uploads/sales.csv',
        'sha256sum --check uploads/sales.csv',
        'wc -c "uploads/archive copy.xlsx"',
        'head -n 1 "uploads/archive copy.xlsx"'
    ])
        assert.throws(() => run(command), { code: 'native_unsupported' })
    const onlyBinary = openUploadShell(
        { ...c, checkedUploadFiles: new Set(), checkedUploadDigests: new Map([[binary, binaryDigest]]) },
        role
    )
    assert.match(onlyBinary.tool.function.description, /sha256sum FILE/)
    assert.doesNotMatch(onlyBinary.tool.function.description, /Verified text uploads/)
    assert.deepEqual(JSON.parse(onlyBinary.execute({ command: 'sha256sum "uploads/archive copy.xlsx"' })), {
        output: binaryDigest + '  ' + binary,
        exit_code: 0,
        error: null
    })
})

test('a verified binary checksum is scoped to the authenticated attachment owner and chat', async (t) => {
    const caller = { via: 'api_key', apiKeyId: randomUUID() }
    const scope = { workspace: randomUUID(), flow: randomUUID(), chat: randomUUID(), caller }
    const parts = [randomUUID(), scope.flow, scope.chat, 'report.xlsx']
    const body = Buffer.from([0, 255, 192, 128, 10])
    const digest = 'fa052d3aebe5fb83f466c32ba2846347583bf1113d25cfaa939c041a3e7f38f5'
    const prior = process.env.CUTTLELY_SECRETKEY_OVERWRITE
    process.env.CUTTLELY_SECRETKEY_OVERWRITE = randomUUID()
    t.after(() => {
        selectPredictionFiles(null)
        if (prior === undefined) delete process.env.CUTTLELY_SECRETKEY_OVERWRITE
        else process.env.CUTTLELY_SECRETKEY_OVERWRITE = prior
    })
    selectPredictionFiles({
        stream(keys) {
            assert.deepEqual(keys, ['blobs', ...parts])
            return [body]
        }
    })
    const proof = await issueManagedUpload(scope, parts, digest)
    const request = (nestedFlowCaller, chatId = scope.chat) => ({
        roster: { workspaceId: scope.workspace, createdAt: new Date().toISOString(), chatflowId: scope.flow },
        moduleOptions: { flowOptions: { nestedFlowCaller } },
        chatId,
        managedUploadReceipts: [{ name: 'report.xlsx', proof }],
        checkRole() {},
        assertNativeAuthority() {}
    })
    const context = request(caller)
    await withManagedUploads(context, 'Check the file digest.', () => {
        const reader = openUploadShell(context, { shell: true })
        assert.deepEqual(JSON.parse(reader.execute({ command: 'sha256sum uploads/report.xlsx' })), {
            output: digest + '  uploads/report.xlsx',
            exit_code: 0,
            error: null
        })
        assert.throws(() => reader.validate({ command: 'wc -c uploads/report.xlsx' }), { code: 'native_unsupported' })
    })
    for (const wrong of [request({ ...caller, apiKeyId: randomUUID() }), request(caller, randomUUID())])
        await assert.rejects(
            withManagedUploads(wrong, 'Check the file digest.', () => assert.fail('wrong receipt admitted')),
            {
                code: 'upload_changed'
            }
        )
})

test('sample pipelines count the original byte stream including CRLF, UTF-8 and an unterminated final row', () => {
    const reader = openUploadShell(context(' first \r\n' + 'middle\n'.repeat(12) + ' tail é'), role)
    const result = (command) => JSON.parse(reader.execute({ command })).output
    assert.equal(result('head -2 ' + file + '|wc -lc'), '2      16')
    assert.equal(result('tail -2 ' + file + ' | wc -c -l'), '1      15')
    assert.equal(result('tail -1 ' + file + ' | wc -l'), '0')
    for (const command of ['wc -l ' + file + ' | wc -c', 'head -2 ' + file + ' | ', 'tail -1 ' + file + ' | wc -c uploads/other.csv'])
        assert.throws(() => result(command), { code: 'native_unsupported' })
})

test('count-only pipelines handle small files and wide rows without releasing their content', () => {
    for (const [text, head, tail] of [
        ['', '0       0', '0       0'],
        ['x', '0       1', '0       1'],
        ['\nA\r\nZ', '2       4', '1       4'],
        ['x'.repeat(5001) + '\nY\nZ\n', '2    5004', '2       4']
    ]) {
        const shell = openUploadShell(context(text), role)
        for (const [command, expected] of [
            ['head', head],
            ['tail', tail]
        ]) {
            const args = { command: command + ' -2 ' + file + ' | wc -lc' }
            assert.equal(JSON.parse(shell.execute(args)).output, expected)
            assert.throws(() => shell.execute({ command: command + ' -2 ' + file }), { code: 'native_unsupported' })
        }
    }
})

test('the saved shell grant can measure only files generated by its current report delegation', async () => {
    const { openReportSizeShell } = await import('./native-upload-shell.mjs')
    const controller = new AbortController()
    let current = true
    const ctx = {
        checkRole: true,
        managedFileOwner: 'test',
        workSignal: controller.signal,
        assertNativeAuthority() {
            if (!current) throw Error('changed')
        }
    }
    const role = { name: 'reports', shell: true, fileAccess: true, codeExecution: true }
    const outputs = []
    const inspector = openReportSizeShell(ctx, role, () => outputs)
    assert.equal(
        openReportSizeShell(ctx, { ...role, shell: false }, () => outputs),
        null
    )
    assert.equal(
        openReportSizeShell({ ...ctx, replay: true }, role, () => outputs),
        null
    )
    const stat = { command: 'stat -c %s chart.png' }
    assert.throws(() => inspector.validate(stat), { code: 'native_unsupported' })
    for (const size of [1, 2, 3, 32769]) {
        outputs.splice(0, outputs.length, { specialist: 'reports', name: 'chart.png', base64: Buffer.alloc(size, 42).toString('base64') })
        assert.deepEqual(JSON.parse(inspector.execute(stat)), { output: String(size), exit_code: 0, error: null })
        assert.equal(JSON.parse(inspector.execute({ command: 'wc -c -- ./chart.png' })).output, size + ' ./chart.png')
    }
    for (const args of [
        { command: 'wc -c uploads/chart.png' },
        { command: 'wc -c ../chart.png' },
        { command: 'wc -c chart.png | wc -c' },
        { command: 'wc -c chart.png', workdir: '/tmp' },
        { command: 'wc -c chart.png', background: true }
    ])
        assert.throws(() => inspector.execute(args), { code: 'native_unsupported' })
    outputs[0].specialist = 'other'
    assert.throws(() => inspector.execute(stat), { code: 'native_unsupported' })
    current = false
    assert.throws(() => inspector.execute(stat), /changed/)
    controller.abort()
    assert.throws(() => inspector.execute(stat), { name: 'AbortError' })
})

test('a count-only terminal pipeline must reproduce every grouping-column value from this caller’s completed report', async () => {
    const { openReportSizeShell } = await import('./native-upload-shell.mjs')
    const { openNativeTabularReport, renderTabularEvidence } = await import('./native-tabular-report.mjs')
    const role = { name: 'reports', fileAccess: true, codeExecution: true, shell: true, browser: true }
    const command = 'tail -n +2 uploads/sales.csv | cut -d, -f2 | LC_ALL=C sort -u | wc -l'
    const grant = { source: file, operation: 'count', groupBy: 'Region', format: 'table', order: 'group' }
    async function report(body, controller, ready = true) {
        const ctx = { ...context(body), workSignal: controller?.signal }
        const table = openNativeTabularReport(ctx, role, grant)
        const shell = openReportSizeShell(ctx, role, () => table.finish(), table.groupCountSource)
        assert.throws(() => shell.validate({ command }), { code: 'native_unsupported' })
        if (ready) assert.equal((await table.execute(grant)).error, false)
        return { table, shell, ctx }
    }
    const input = 'id,Region,Note\r\n1,East,"this, is quoted"\r\n2,West,plain\r\n3,East,ok'
    const a = await report(input)
    const expected = { output: '2', exit_code: 0, error: null }
    const visible = () => renderTabularEvidence(a.table.evidence())
    for (const bad of [
        command.replace('-f2', '-f1'),
        command.replace('sales.csv', 'other.csv'),
        command.replace('wc -l', 'head -1'),
        command.replace('sales.csv', '../sales.csv'),
        command + ' | wc -l',
        command.replace('sort -u', 'sort -r')
    ])
        assert.throws(() => a.shell.validate({ command: bad }), { code: 'native_unsupported' })
    a.shell.validate({ command })
    assert.doesNotMatch(visible(), /Verified distinct groups/)
    assert.deepEqual(JSON.parse(await a.shell.execute({ command })), expected)
    assert.deepEqual(JSON.parse(await a.shell.execute({ command: command.replace('sort -u', 'sort | uniq') })), expected)
    assert.match(visible(), /Verified distinct groups: 2\./)
    // The raw field and parsed CSV group must match even if their counts happen to be equal.
    const b = await report(input.replaceAll(',East,', ',"East",'))
    await assert.rejects(b.shell.execute({ command }), { code: 'native_unsupported' })
    assert.doesNotMatch(renderTabularEvidence(b.table.evidence()), /Verified distinct groups/)
    assert.throws(() => openUploadShell(context(input), { shell: true }).validate({ command }), { code: 'native_unsupported' })
    const large = (n) => 'id,Region\n' + Array.from({ length: 3000 }, (_, i) => i + ',' + String(i % n)).join('\n')
    const controller = new AbortController()
    const [cancelled, other] = await Promise.all([report(large(3), controller), report(large(13))])
    const running = cancelled.shell.execute({ command })
    const sibling = other.shell.execute({ command })
    setImmediate(() => controller.abort())
    await assert.rejects(running, { name: 'AbortError' })
    assert.equal(JSON.parse(await sibling).output, '13')
    assert.throws(() => cancelled.table.evidence(), { name: 'AbortError' })
    const changed = await report(large(4))
    const inFlight = changed.shell.execute({ command })
    setImmediate(() => {
        changed.ctx.assertNativeAuthority = () => {
            throw Error('publication revoked')
        }
    })
    await assert.rejects(inFlight, /publication revoked/)
    changed.ctx.assertNativeAuthority = () => {}
    assert.doesNotMatch(renderTabularEvidence(changed.table.evidence()), /Verified distinct groups/)
})

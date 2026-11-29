import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { hasOfflineWorkerGrant, offlineWorkerReady, runOfflineWorker } from './native-offline-worker.mjs'

const settings = 'CUTTLELY_TEST_OFFLINE_GRANTS'
const fixtures = { workspaceId: 'workspace', flowId: 'flow', generation: 'current', role: 'worker' }
const encode = (value) => Buffer.from(value).toString('base64')

test('offline roles require current workspace, canvas and generation with a directly admitted caller', (t) => {
    t.after(() => delete process.env[settings])
    const caller = { via: 'api_key', apiKeyId: 'fixture' }
    let checks = 0
    const context = {
        name: 'team',
        checkRole() {},
        roster: { workspaceId: 'workspace', chatflowId: 'flow', createdAt: 'current' },
        assertNativeAuthority() {
            checks += 1
        },
        moduleOptions: {
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: caller,
                harnessCaller: { ...caller, harnessIds: { team: 'flow' } },
                expectedHarnessChatflowId: 'flow'
            }
        }
    }
    const role = { name: 'worker' }
    process.env[settings] = JSON.stringify([fixtures])
    assert.equal(hasOfflineWorkerGrant(context, role, settings), true)
    assert.equal(checks, 1)
    assert.equal(hasOfflineWorkerGrant({ ...context, replay: true }, role, settings), false)
    assert.equal(hasOfflineWorkerGrant(context, { name: 'foreign' }, settings), false)
    assert.equal(hasOfflineWorkerGrant({ ...context, roster: { ...context.roster, createdAt: 'previous' } }, role, settings), false)
    context.moduleOptions.flowOptions.nestedFlowDepth = 1
    assert.equal(hasOfflineWorkerGrant(context, role, settings), false)
    context.moduleOptions.flowOptions.nestedFlowDepth = 0
    context.moduleOptions.flowOptions.nestedFlowCaller = { ...caller, apiKeyId: 'different' }
    assert.equal(hasOfflineWorkerGrant(context, role, settings), false)
})

const realWorkerRequired = process.env.CUTTLELY_TEST_NATIVE_OFFLINE_REQUIRED === '1'
const skip = !realWorkerRequired && !offlineWorkerReady()

test('a real offline guest executes POSIX pipelines and can pass bounded outputs to Python', { skip, timeout: 60000 }, async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cuttlely-offline-host-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const marker = path.join(dir, 'host-marker.txt')
    writeFileSync(marker, 'outside the worker')
    const options = { files: { 'uploads/fruit.txt': encode('pear\napple\npear\n') } }
    const shell = await runOfflineWorker({
        ...options,
        language: 'shell',
        source: 'sort uploads/fruit.txt | uniq -c > output/counts.txt; cat output/counts.txt'
    })
    assert.deepEqual(shell, {
        stdout: '      1 apple\n      2 pear\n',
        stdoutBytesTotal: Buffer.byteLength('      1 apple\n      2 pear\n'),
        stderr: '',
        exitCode: 0,
        files: { 'output/counts.txt': encode('      1 apple\n      2 pear\n') }
    })
    const source = [
        'from pathlib import Path',
        'import csv, statistics',
        'with Path("output/counts.txt").open() as input_file:',
        '    counts = [int(row.split()[0]) for row in input_file]',
        'with Path("output/summary.csv").open("w") as output:',
        '    csv.writer(output).writerow(["median", statistics.median(counts)])',
        `print(Path(${JSON.stringify(marker)}).exists())`,
        'print(",".join(sorted(entry.name for entry in Path("/sys/class/net").iterdir())))'
    ].join('\n')
    const python = await runOfflineWorker({ language: 'python', source, files: shell.files })
    assert.equal(python.exitCode, 0)
    assert.equal(python.stdout, 'False\nlo\n')
    assert.equal(Buffer.from(python.files['output/summary.csv'], 'base64').toString(), 'median,1.5\r\n')
    await assert.rejects(
        runOfflineWorker({ language: 'shell', source: 'cat anything', files: { 'uploads/../sample.txt': encode('foreign') } }),
        { code: 'native_worker_unavailable' }
    )
})

test('a failed or cancelled real guest cannot publish files', { skip, timeout: 60000 }, async () => {
    const shell = await runOfflineWorker({
        language: 'shell',
        source: 'printf sample > output/test.txt; ln -s /etc/hosts output/link.txt; printf error >&2; exit 7',
        files: {}
    })
    assert.deepEqual(shell, { exitCode: 7, stdout: '', stdoutBytesTotal: 0, stderr: 'error', files: {} })
    const successful = await runOfflineWorker({ language: 'shell', source: 'ln -s /etc/hosts output/link.txt', files: {} })
    assert.deepEqual(successful.files, {})
    await assert.rejects(runOfflineWorker({ language: 'shell', source: 'sleep 10', files: {}, timeoutMs: 1000 }), {
        code: 'native_worker_timeout'
    })
    const controller = new AbortController()
    const pending = runOfflineWorker({ language: 'python', source: 'import time; time.sleep(10)', files: {}, signal: controller.signal })
    const reason = Error('fixture cancel')
    const timer = setTimeout(() => controller.abort(reason), 500)
    try {
        await assert.rejects(pending, (error) => error === reason)
    } finally {
        clearTimeout(timer)
    }
})

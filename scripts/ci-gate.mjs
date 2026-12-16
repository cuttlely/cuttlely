// Shared by Node CI, Docker and release preparation. A partial verification is never merge evidence.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { combineShards, quickPlan } from './verify-plan.mjs'
import { STEPS, writeReport } from './verify.mjs'

export function docsOnly(files) {
    return (
        files.length > 0 &&
        files.every(
            (file) =>
                !/[\r\n\\]/.test(file) &&
                !file.split('/').some((part) => ['', '.', '..'].includes(part)) &&
                (/^(?:website|docs|i18n)\//.test(file) || /^(?:[^/]+|\.projects\/cuttlely\/.+)\.(md|markdown)$/i.test(file))
        )
    )
}

export function gateMode(event, git = execFileSync) {
    if (event !== 'pull_request') return 'full'
    // Both sides of a rename count. NUL separators preserve unusual filenames. Check both the
    // merge diff and the actual PR head, so a conflict resolution cannot hide a code change.
    for (const target of ['HEAD', 'HEAD^2']) {
        const diff = git('git', ['diff', '--no-renames', '--name-only', '-z', 'HEAD^1', target, '--'], { encoding: 'utf8' })
        if (!diff.endsWith('\0') || !docsOnly(diff.slice(0, -1).split('\0'))) return 'full'
    }
    return 'quick'
}

// Run the actual sampler policy in a disposable child. No database connections or worker assets needed.
export function checkRunner(run = execFileSync) {
    const failures = []
    const cwd = mkdtempSync(join(tmpdir(), 'native-check-'))
    const probe = (tool, args, message) => {
        try {
            run(tool, args, { cwd, timeout: 10000, stdio: 'pipe' })
        } catch (error) {
            failures.push(message + ' (' + (error.code || 'exit ' + error.status) + ')')
        }
    }
    try {
        probe('psql', ['--version'], 'Install the PostgreSQL client and put psql on PATH')
        const worker = fileURLToPath(new URL('../packages/harness/runtime/managed-files/', import.meta.url))
        probe(
            '/usr/bin/python3',
            [
                '-IB',
                '-c',
                'import sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); from confine import confine; confine(Path.cwd(), None, None)',
                worker
            ],
            'The file sandbox requires Linux with Landlock ABI 3+, libseccomp2 and /usr/bin/python3'
        )
    } finally {
        rmSync(cwd, { recursive: true, force: true })
    }
    if (failures.length) throw new Error(failures.join('\n'))
}

export function validateReport(report, sha, mode) {
    assert.match(sha, /^[a-f0-9]{40}$/)
    assert.ok(['quick', 'fast', 'full'].includes(mode), 'Invalid verification mode')
    assert.equal(report.head, sha, 'Verification is for a different commit')
    assert.match(report.node, /^v24\./)
    assert.equal(report.mode, mode)
    assert.equal(report.ok, true)
    assert.ok(!report.error)
    assert.deepEqual(
        report.steps.map(({ name, status }) => [name, status]),
        (mode === 'quick' ? quickPlan(STEPS) : STEPS).map(({ name, fast }) => [name, mode !== 'fast' || fast ? 'pass' : 'skip']),
        'Missing, skipped, reordered or unsuccessful verification steps'
    )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv[2] === 'preflight') {
        try {
            checkRunner()
            console.log('PostgreSQL client and native file sandbox ready')
        } catch (error) {
            console.error(error.message)
            process.exitCode = 1
        }
    } else if (process.argv[2] === 'classify') {
        const mode = gateMode(process.env.GITHUB_EVENT_NAME)
        console.log('Verification mode', mode)
        appendFileSync(process.env.GITHUB_OUTPUT, `code=${mode === 'full'}\nmode=${mode}\n`)
    } else if (process.argv[2] === 'validate') {
        const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
        assert.equal(head, process.env.SOURCE_SHA)
        const mode = process.env.GATE_MODE
        if (process.argv[3] === '--combine') {
            assert.equal(mode, 'full')
            const dir = join(process.env.RUNNER_TEMP, 'evidence')
            const reports = readdirSync(dir)
                .sort()
                .map((entry) => {
                    const report = JSON.parse(readFileSync(join(dir, entry, 'verify-report.json'), 'utf8'))
                    assert.equal(entry, 'proof-' + process.env.GITHUB_RUN_ID + '-' + report.lane)
                    return report
                })
            const report = combineShards(STEPS, reports, head, process.version, process.env.GITHUB_RUN_ID)
            validateReport(report, head, mode)
            writeReport(report)
        } else {
            const file = mode === 'quick' ? 'quick-report.json' : 'verify-report.json'
            validateReport(JSON.parse(readFileSync(join('.verify', file), 'utf8')), head, mode)
        }
        console.log('Verified', head, process.env.GATE_MODE)
    } else throw new Error('Expected preflight, classify or validate')
}

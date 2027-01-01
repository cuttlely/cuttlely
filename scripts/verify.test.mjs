import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { combineShards, lanes, shardPlan } from './verify-plan.mjs'
import { testGit } from './test-git.mjs'
import {
    STEPS,
    checkDistPreflight,
    jestMaxWorkers,
    nodeLoadBudgetJestArgs,
    parseArgs,
    runPlan,
    runStep,
    timingTable,
    uiJestArgs,
    unitJestArgs,
    writeReport
} from './verify.mjs'

const KEY = 'CUTTLELY_VERIFY_JEST_WORKERS'
const previous = process.env[KEY]

it('fails verification when no PostgreSQL tree stop tests match', { skip: process.platform === 'win32' }, () => {
    const step = STEPS.find((step) => step.name === 'verify-test')
    const file = path.resolve('scripts/start-restart-loop.test.mjs')
    assert.ok(step.args.includes(file))
    const env = { ...process.env, ...step.env }
    delete env.NODE_TEST_CONTEXT
    const result = spawnSync(step.command, ['--test', '--test-reporter=tap', '--test-name-pattern=(?!)', file], { env, encoding: 'utf8' })
    assert.ifError(result.error)
    assert.equal(result.status, 1, result.stdout + result.stderr)
    assert.match(result.stdout, /Missing PostgreSQL tree stop tests/)
})

describe('release version-consistency gate', () => {
    it('runs alongside versioning in both full and fast verification', () => {
        for (const steps of [STEPS, STEPS.filter((step) => step.fast)]) {
            const index = steps.findIndex((step) => step.name === 'versioning')
            const check = steps[index + 1]
            assert.equal(check.name, 'version-consistency')
            assert.equal(check.command, process.execPath)
            assert.deepEqual(check.args, [path.resolve('scripts/version-consistency.mjs')])
        }
    })

    it('runs the consistency fixtures with the other script tests', () => {
        assert.ok(STEPS.find((step) => step.name === 'verify-test').args.includes(path.resolve('scripts/version-consistency.test.mjs')))
    })

    it('documents version-consistency in the full and fast help orders', (t) => {
        const env = { ...process.env }
        delete env.NODE_TEST_CONTEXT
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-help-'))
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
        const output = path.join(dir, 'output.log')
        const fd = fs.openSync(output, 'w')
        let help
        try {
            help = spawnSync(process.execPath, [fileURLToPath(new URL('./verify.mjs', import.meta.url)), '--help'], {
                stdio: ['ignore', fd, fd],
                env
            })
        } finally {
            fs.closeSync(fd)
        }
        assert.ifError(help.error)
        const text = fs.readFileSync(output, 'utf8')
        assert.equal(help.status, 0, text)
        for (const prefix of ['steps:', '--fast runs']) {
            assert.ok(
                text
                    .split('\n')
                    .find((line) => line.startsWith(prefix))
                    .includes('versioning, version-consistency,')
            )
        }
    })
})

afterEach(() => {
    if (previous === undefined) delete process.env[KEY]
    else process.env[KEY] = previous
})

describe('verify jest workers', () => {
    it('defaults the unit step to 50% when the env is unset or blank', () => {
        delete process.env[KEY]
        assert.equal(jestMaxWorkers(), '50%')
        assert.deepEqual(unitJestArgs(), [
            '--dir',
            'packages/server',
            'exec',
            'jest',
            '--watchAll=false',
            '--forceExit',
            '--maxWorkers=50%'
        ])
        process.env[KEY] = '   '
        assert.equal(jestMaxWorkers(), '50%')
    })

    it('defaults the ui-unit step to 50% when the env is unset or blank', () => {
        delete process.env[KEY]
        assert.equal(jestMaxWorkers(), '50%')
        assert.deepEqual(uiJestArgs(), ['--dir', 'packages/ui', 'exec', 'jest', '--ci', '--watchAll=false', '--maxWorkers=50%'])
        process.env[KEY] = '   '
        assert.equal(jestMaxWorkers(), '50%')
        assert.ok(uiJestArgs().includes('--maxWorkers=50%'))
    })

    it('accepts a fixed cap or a percentage', () => {
        process.env[KEY] = '4'
        assert.equal(jestMaxWorkers(), '4')
        process.env[KEY] = '25%'
        assert.ok(unitJestArgs().includes('--maxWorkers=25%'))
        assert.ok(uiJestArgs().includes('--maxWorkers=25%'))
    })

    it('passes --ci and --watchAll=false for the ui-unit step', () => {
        delete process.env[KEY]
        const args = uiJestArgs()
        assert.ok(args.includes('--ci'))
        assert.ok(args.includes('--watchAll=false'))
        assert.ok(args.includes('--maxWorkers=50%'))
    })

    it('runs the node load test from the unit step with coverage forced off', () => {
        delete process.env[KEY]
        const args = nodeLoadBudgetJestArgs()
        assert.ok(args.includes('--dir'))
        assert.ok(args.includes('packages/components'))
        assert.ok(args.includes('--coverage=false'))
        assert.equal(args.includes('--coverage'), false)
        assert.ok(args.includes('nodes/load-coverage.test.ts'))
        assert.ok(args.includes('--maxWorkers=50%'))
    })

    it('rejects a value Jest would not treat as a worker count', () => {
        for (const value of ['0', '0%', 'half', '-1', '50 %']) {
            process.env[KEY] = value
            assert.throws(() => jestMaxWorkers(), /CUTTLELY_VERIFY_JEST_WORKERS/)
            assert.throws(() => uiJestArgs(), /CUTTLELY_VERIFY_JEST_WORKERS/)
        }
    })
})

describe('verify timing table', () => {
    it('lists the steps that ran, slowest first, with a total', () => {
        const lines = timingTable([
            { name: 'lint', status: 'pass', durationMs: 2000 },
            { name: 'build', status: 'pass', durationMs: 6000 },
            { name: 'typecheck', status: 'skip', durationMs: null },
            { name: 'unit', status: 'fail', durationMs: 2000 },
            { name: 'smoke', status: 'not-run', durationMs: null }
        ])
        const names = lines.slice(2).map((line) => line.split(/\s+/)[0])
        assert.deepEqual(names, ['build', 'lint', 'unit', 'total'])
        assert.match(lines[2], /^build\s+pass\s+6\.0s\s+60\.0%$/)
        assert.match(lines[4], /^unit\s+fail\s+2\.0s\s+20\.0%$/)
        assert.match(lines.at(-1), /^total\s+10\.0s\s+100\.0%$/)
    })

    it('prints nothing when no step ran', () => {
        assert.deepEqual(timingTable([{ name: 'lint', status: 'skip', durationMs: null }]), [])
        assert.deepEqual(timingTable([]), [])
    })
})

function setPauseThreshold(t) {
    const previous = process.env.CUTTLELY_VERIFY_PAUSE_SECONDS
    process.env.CUTTLELY_VERIFY_PAUSE_SECONDS = '60'
    t.after(() => {
        if (previous === undefined) delete process.env.CUTTLELY_VERIFY_PAUSE_SECONDS
        else process.env.CUTTLELY_VERIFY_PAUSE_SECONDS = previous
    })
}

describe('verification attempts', () => {
    beforeEach(setPauseThreshold)

    const step = { name: 'eval-routes', command: 'node', args: ['x'] }

    function attempt(results, pauseMs = parseArgs([]).pauseMs) {
        let wall = 1000
        let mono = 0
        const calls = []
        const outcome = runStep(step, {
            pauseMs,
            clock: () => ({ wall, mono }),
            run: (command, args) => {
                const { gap, status, signal } = results[calls.length]
                calls.push([command, args])
                mono += 100000
                wall += 100000 + gap
                return { status, signal }
            }
        })
        return { outcome, calls }
    }

    it('retries once at the threshold and records the interruption separately from active time', () => {
        const { outcome, calls } = attempt([
            { gap: 60000, status: 1 },
            { gap: 0, status: 0 }
        ])
        assert.equal(calls.length, 2)
        assert.deepEqual(calls[1], calls[0])
        assert.equal(outcome.status, 'pass')
        assert.equal(outcome.durationMs, 200000)
        assert.deepEqual(outcome.interrupted, { status: 'interrupted by box pause', gapMs: 60000, durationMs: 100000 })
    })

    it('shows both attempts in the summary', (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-summary-'))
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
        const { outcome } = attempt([
            { gap: 60000, status: 1 },
            { gap: 0, status: 0 }
        ])
        writeReport({ mode: 'full', ok: true, steps: [outcome] }, dir)
        assert.match(fs.readFileSync(path.join(dir, 'verify-summary.md'), 'utf8'), /pass, first attempt interrupted by box pause .*60.0s/)
    })

    it('keeps the interruptions from later test shards in the combined report and summary', (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-shards-'))
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
        const head = 'a'.repeat(40)
        const reports = lanes.map((lane) => ({
            lane,
            mode: 'shard',
            head,
            node: process.version,
            runId: '42',
            ok: true,
            steps: shardPlan(STEPS, lane).map(({ name, files }) => ({ name, files, status: 'pass', durationMs: 10 }))
        }))
        for (const [lane, gapMs] of [
            ['runtime', 70000],
            ['scripts', 80000]
        ]) {
            const part = reports.find((r) => r.lane === lane).steps.find((s) => s.name === 'verify-test')
            part.interrupted = { status: 'interrupted by box pause', gapMs, durationMs: 5 }
        }
        const report = combineShards(STEPS, reports, head, process.version, '42')
        writeReport(report, dir)
        const summary = fs.readFileSync(path.join(dir, 'verify-summary.md'), 'utf8')
        assert.match(summary, /runtime first attempt interrupted by box pause .*70.0s/)
        assert.match(summary, /scripts first attempt interrupted by box pause .*80.0s/)
    })

    it('reads a positive threshold in seconds', () => {
        const key = 'CUTTLELY_VERIFY_PAUSE_SECONDS'
        delete process.env[key]
        assert.equal(parseArgs([]).pauseMs, 60000)
        process.env[key] = '120'
        assert.equal(parseArgs([]).pauseMs, 120000)
        for (const value of ['0', '-1', 'NaN', 'Infinity', '']) {
            process.env[key] = value
            assert.throws(() => parseArgs([]), /CUTTLELY_VERIFY_PAUSE_SECONDS/)
        }
    })

    it('keeps a second failure even if another jump occurs', () => {
        const { outcome, calls } = attempt([
            { gap: 70000, status: 1 },
            { gap: 80000, status: 1 }
        ])
        assert.equal(calls.length, 2)
        assert.equal(outcome.status, 'fail')
        assert.equal(outcome.gapMs, 80000)
    })

    it('does not retry a slow failure, a backward adjustment, a small gap, or a successful step', () => {
        for (const gap of [0, -70000, 59999]) assert.equal(attempt([{ gap, status: 1 }]).outcome.status, 'fail')
        assert.equal(attempt([{ gap: 60000, status: 1 }], 61000).outcome.status, 'fail')
        const { outcome } = attempt([{ gap: 70000, status: 0 }])
        assert.equal(outcome.status, 'pass')
        assert.equal(outcome.gapMs, 70000)
        assert.equal(outcome.durationMs, 100000)
    })

    it('does not round a gap below the threshold up to a pause', () => {
        let calls = 0
        const result = runStep(step, {
            pauseMs: parseArgs([]).pauseMs,
            clock: () => ({ wall: calls * 61000, mono: calls * 1000.25 }),
            run: () => {
                calls++
                return { status: 1 }
            }
        })
        assert.equal(calls, 1)
        assert.equal(result.status, 'fail')
    })

    it('does not retry a signal without a clock jump', () => {
        const { outcome, calls } = attempt([{ gap: 0, status: null, signal: 'SIGKILL' }])
        assert.equal(outcome.status, 'fail')
        assert.equal(calls.length, 1)
    })

    it('reports a real signal exit without a second process launch', (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-signal-'))
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
        const file = path.join(dir, 'attempts')
        const code = `require('node:fs').appendFileSync(process.argv[1], 'x'); process.kill(process.pid, 'SIGKILL')`
        const result = runStep({ ...step, command: process.execPath, args: ['-e', code, file] }, { clock: () => ({ mono: 0, wall: 0 }) })
        assert.equal(result.status, 'fail')
        assert.equal(fs.readFileSync(file, 'utf8'), 'x')
    })

    it('reruns both commands of the unit step when the load check is interrupted', () => {
        const calls = []
        const outcome = runStep(
            { name: 'unit' },
            {
                clock: () => ({ wall: calls.length >= 2 ? 60000 : 0, mono: 0 }),
                run: (_, args) => {
                    calls.push(args)
                    return { status: calls.length === 2 ? 1 : 0 }
                }
            }
        )
        assert.equal(outcome.status, 'pass')
        assert.equal(calls.length, 4)
        assert.deepEqual(calls.slice(2), calls.slice(0, 2))
    })
})

describe('verification HEAD checks', () => {
    beforeEach(setPauseThreshold)

    function fixture(t, { logAllRefUpdates = true } = {}) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-head-'))
        t.after(() => fs.rmSync(root, { recursive: true, force: true }))
        const git = (...args) => {
            const result = testGit(root, args, { tmpRoot: root })
            assert.equal(result.status, 0, result.stderr)
            return result.stdout.trim()
        }
        git('init', '-q')
        git('config', 'core.logAllRefUpdates', String(logAllRefUpdates))
        fs.writeFileSync(path.join(root, '.gitignore'), '.verify/\n')
        git('add', '.gitignore')
        const commit = () =>
            git(
                '-c',
                'user.name=test',
                '-c',
                'user.email=test@example.invalid',
                '-c',
                'commit.gpgsign=false',
                'commit',
                '--allow-empty',
                '-qm',
                'fixture'
            )
        commit()
        fs.mkdirSync(path.join(root, 'packages'))
        return { root, git, commit, head: git('rev-parse', 'HEAD') }
    }

    it('fails before running any steps when Git metadata is inaccessible', (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-no-git-'))
        t.after(() => fs.rmSync(root, { recursive: true, force: true }))
        fs.writeFileSync(path.join(root, '.git'), 'gitdir: missing\n')
        const report = runPlan(
            { ...parseArgs(['--quick']), steps: [{ name: 'one' }] },
            { root, run: () => assert.fail('unexpected verification step') }
        )
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
        assert.deepEqual(report.steps, [])
        const saved = JSON.parse(fs.readFileSync(path.join(root, '.verify', 'quick-report.json'), 'utf8'))
        assert.deepEqual(saved, report)
    })

    it('requires the starting HEAD to resolve to a commit object', (t) => {
        const { root, head } = fixture(t)
        fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'a'.repeat(head.length) + '\n')
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }] },
            { root, run: () => assert.fail('unexpected verification step') }
        )
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
    })

    it('fails before running any steps when the HEAD reflog is missing', (t) => {
        const { root, git, head } = fixture(t, { logAllRefUpdates: false })
        assert.equal(git('rev-list', '--walk-reflogs', '--count', 'HEAD'), '0')
        const report = runPlan(
            { ...parseArgs(['--quick']), steps: [{ name: 'one' }] },
            { root, run: () => assert.fail('unexpected verification step') }
        )
        assert.equal(report.head, head)
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD reflog/)
        assert.deepEqual(report.steps, [])
        const saved = JSON.parse(fs.readFileSync(path.join(root, '.verify', 'quick-report.json'), 'utf8'))
        assert.deepEqual(saved, report)
    })

    it('does not accept a branch reflog in place of the missing HEAD reflog', (t) => {
        const { root, git } = fixture(t, { logAllRefUpdates: false })
        git('branch', '--create-reflog', 'other')
        git('symbolic-ref', 'HEAD', 'refs/heads/other')
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }] },
            { root, run: () => assert.fail('unexpected verification step') }
        )
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD reflog/)
    })

    it('fails if the HEAD reflog is emptied during a passing step', (t) => {
        const { root, git, head } = fixture(t)
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }] },
            {
                root,
                run: () => {
                    git('reflog', 'expire', '--expire=all', 'HEAD')
                    return { status: 0 }
                }
            }
        )
        assert.equal(git('rev-parse', 'HEAD'), head)
        assert.equal(report.steps[0].status, 'pass')
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
    })

    it('stops when HEAD becomes unreadable during a passing step', (t) => {
        const { root, git, head } = fixture(t)
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }, { name: 'two' }] },
            {
                root,
                run: () => {
                    git('symbolic-ref', 'HEAD', 'refs/heads/missing')
                    return { status: 0 }
                }
            }
        )
        assert.equal(report.head, head)
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
        assert.deepEqual(
            report.steps.map((step) => step.status),
            ['fail', 'not-run']
        )
    })

    for (const args of [[], ['--quick'], ['--fast'], ['--skip', 'lint'], ['--shard', 'compile']]) {
        it(`fails a ${args.join(' ') || 'full'} run if HEAD moves during a passing step`, (t) => {
            const { root, commit, head } = fixture(t)
            const steps = ['one', 'two'].map((name) => ({ name, command: name, fast: true }))
            const report = runPlan(
                { ...parseArgs(args), steps },
                {
                    root,
                    run: () => {
                        commit()
                        return { status: 0 }
                    }
                }
            )
            const file = args.includes('--quick') ? 'quick-report.json' : 'verify-report.json'
            const saved = JSON.parse(fs.readFileSync(path.join(root, '.verify', file), 'utf8'))
            assert.equal(report.ok, false)
            assert.equal(saved.head, head)
            assert.equal(saved.ok, false)
            assert.match(saved.error, /HEAD/)
            assert.deepEqual(
                saved.steps.map((step) => step.status),
                ['fail', 'not-run']
            )
        })
    }

    it('stops before a pause retry when HEAD changes in a dirty worktree', (t) => {
        const { root, commit, head } = fixture(t)
        fs.writeFileSync(path.join(root, 'extra'), 'change')
        let calls = 0
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }] },
            {
                root,
                clock: () => ({ wall: calls * 60000, mono: 0 }),
                run: () => {
                    calls++
                    commit()
                    return { status: 1 }
                }
            }
        )
        assert.equal(calls, 1)
        assert.equal(report.head, head)
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
    })

    it('rejects a step that switches commits and returns to the starting HEAD', (t) => {
        const { root, git, commit, head } = fixture(t)
        const report = runPlan(
            { ...parseArgs(['--quick']), steps: [{ name: 'one' }] },
            {
                root,
                run: () => {
                    commit()
                    git('checkout', '-q', '--detach', head)
                    return { status: 0 }
                }
            }
        )
        assert.equal(git('rev-parse', 'HEAD'), head)
        assert.equal(report.ok, false)
        assert.match(report.error, /HEAD/)
    })

    it('allows worktree edits when the commit stays the same', (t) => {
        const { root, head } = fixture(t)
        const report = runPlan(
            { ...parseArgs([]), steps: [{ name: 'one' }] },
            {
                root,
                run: () => {
                    fs.appendFileSync(path.join(root, '.gitignore'), 'extra\n')
                    return { status: 0 }
                }
            }
        )
        assert.equal(report.head, head)
        assert.equal(report.ok, true)
    })
})

describe('dist preflight', () => {
    it('passes when all dist directories are present and non-empty', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-dist-'))
        try {
            const packagesDir = path.join(root, 'packages')
            fs.mkdirSync(packagesDir, { recursive: true })

            fs.mkdirSync(path.join(packagesDir, 'server'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'package.json'), JSON.stringify({ name: '@cuttlely/server' }))
            fs.mkdirSync(path.join(packagesDir, 'server', 'dist'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'dist', 'index.js'), '')

            fs.mkdirSync(path.join(packagesDir, 'ui'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'package.json'), JSON.stringify({ name: '@cuttlely/ui' }))
            fs.mkdirSync(path.join(packagesDir, 'ui', 'dist'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'dist', 'bundle.js'), '')

            const steps = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: ['exec', 'turbo', 'run', 'build', '--filter=@cuttlely/server', '--filter=@cuttlely/ui']
                }
            ]
            const skip = new Set(['build'])
            const fast = false

            const result = checkDistPreflight(steps, skip, fast, root)
            assert.equal(result.ok, true)
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('reports exactly the missing packages when dist is missing', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-dist-'))
        try {
            const packagesDir = path.join(root, 'packages')
            fs.mkdirSync(packagesDir, { recursive: true })

            fs.mkdirSync(path.join(packagesDir, 'server'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'package.json'), JSON.stringify({ name: '@cuttlely/server' }))

            fs.mkdirSync(path.join(packagesDir, 'ui'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'package.json'), JSON.stringify({ name: '@cuttlely/ui' }))
            fs.mkdirSync(path.join(packagesDir, 'ui', 'dist'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'dist', 'bundle.js'), '')

            const steps = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: ['exec', 'turbo', 'run', 'build', '--filter=@cuttlely/server', '--filter=@cuttlely/ui']
                }
            ]
            const skip = new Set(['build'])
            const fast = false

            const result = checkDistPreflight(steps, skip, fast, root)
            assert.equal(result.ok, false)
            assert.deepEqual(result.missing, ['@cuttlely/server'])
            assert.match(result.message, /@cuttlely\/server/)
            assert.match(result.message, /pnpm build/)
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('follows the build step filter args as the single source of truth', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-dist-'))
        try {
            const packagesDir = path.join(root, 'packages')
            fs.mkdirSync(packagesDir, { recursive: true })

            fs.mkdirSync(path.join(packagesDir, 'server'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'package.json'), JSON.stringify({ name: '@cuttlely/server' }))

            fs.mkdirSync(path.join(packagesDir, 'ui'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'package.json'), JSON.stringify({ name: '@cuttlely/ui' }))
            fs.mkdirSync(path.join(packagesDir, 'ui', 'dist'))
            fs.writeFileSync(path.join(packagesDir, 'ui', 'dist', 'bundle.js'), '')

            fs.mkdirSync(path.join(packagesDir, 'extra'))
            fs.writeFileSync(path.join(packagesDir, 'extra', 'package.json'), JSON.stringify({ name: '@cuttlely/extra' }))

            const stepsWithoutExtra = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: ['exec', 'turbo', 'run', 'build', '--filter=@cuttlely/server', '--filter=@cuttlely/ui']
                }
            ]
            const skip = new Set(['build'])
            const fast = false

            const result1 = checkDistPreflight(stepsWithoutExtra, skip, fast, root)
            assert.equal(result1.ok, false)
            assert.deepEqual(result1.missing, ['@cuttlely/server'])

            const stepsWithExtra = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: [
                        'exec',
                        'turbo',
                        'run',
                        'build',
                        '--filter=@cuttlely/server',
                        '--filter=@cuttlely/ui',
                        '--filter=@cuttlely/extra'
                    ]
                }
            ]

            const result2 = checkDistPreflight(stepsWithExtra, skip, fast, root)
            assert.equal(result2.ok, false)
            assert.deepEqual(result2.missing, ['@cuttlely/server', '@cuttlely/extra'])
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('passes when build is not skipped', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-dist-'))
        try {
            const packagesDir = path.join(root, 'packages')
            fs.mkdirSync(packagesDir, { recursive: true })

            fs.mkdirSync(path.join(packagesDir, 'server'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'package.json'), JSON.stringify({ name: '@cuttlely/server' }))

            const steps = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: ['exec', 'turbo', 'run', 'build', '--filter=@cuttlely/server']
                }
            ]
            const skip = new Set()
            const fast = false

            const result = checkDistPreflight(steps, skip, fast, root)
            assert.equal(result.ok, true)
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })

    it('reports missing when dist exists but is empty', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-dist-'))
        try {
            const packagesDir = path.join(root, 'packages')
            fs.mkdirSync(packagesDir, { recursive: true })

            fs.mkdirSync(path.join(packagesDir, 'server'))
            fs.writeFileSync(path.join(packagesDir, 'server', 'package.json'), JSON.stringify({ name: '@cuttlely/server' }))
            fs.mkdirSync(path.join(packagesDir, 'server', 'dist'))

            const steps = [
                {
                    name: 'build',
                    fast: false,
                    command: 'pnpm',
                    args: ['exec', 'turbo', 'run', 'build', '--filter=@cuttlely/server']
                }
            ]
            const skip = new Set(['build'])
            const fast = false

            const result = checkDistPreflight(steps, skip, fast, root)
            assert.equal(result.ok, false)
            assert.deepEqual(result.missing, ['@cuttlely/server'])
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })
})

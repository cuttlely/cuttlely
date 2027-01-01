import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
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

describe('verification attempts', () => {
    const step = { name: 'eval-routes', command: 'node', args: ['x'] }

    function attempt(results, pauseMs) {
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

    it('shows both attempts in the summary and excludes reused timings from this run', (t) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-summary-'))
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
        const { outcome } = attempt([
            { gap: 60000, status: 1 },
            { gap: 0, status: 0 }
        ])
        writeReport({ mode: 'full', ok: true, steps: [outcome] }, dir)
        assert.match(fs.readFileSync(path.join(dir, 'verify-summary.md'), 'utf8'), /pass, first attempt interrupted by box pause .*60.0s/)
        assert.deepEqual(timingTable([{ ...outcome, resumed: true }]), [])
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

    it('reads a positive threshold in seconds', (t) => {
        const key = 'CUTTLELY_VERIFY_PAUSE_SECONDS'
        const saved = process.env[key]
        t.after(() => {
            if (saved === undefined) delete process.env[key]
            else process.env[key] = saved
        })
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

describe('full verification progress', () => {
    function fixture(t) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-progress-'))
        t.after(() => fs.rmSync(root, { recursive: true, force: true }))
        const git = (...args) => {
            const result = testGit(root, args, { tmpRoot: root })
            assert.equal(result.status, 0, result.stderr)
        }
        git('init', '-q')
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
        const steps = ['one', 'two', 'three'].map((name) => ({ name, command: name }))
        const file = path.join(root, '.verify', 'verify-report.json')
        const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
        const calls = []
        const verify = (resume, execute = () => 0, clock) => {
            calls.length = 0
            return runPlan(
                { ...parseArgs(resume ? ['--resume'] : []), steps },
                {
                    root,
                    clock,
                    run: (name) => {
                        calls.push(name)
                        return { status: execute(name) }
                    }
                }
            )
        }
        return { root, git, commit, file, read, calls, verify, steps }
    }

    it('saves each pass before the next step starts and resumes only the completed prefix', (t) => {
        const { verify, read, calls } = fixture(t)
        assert.throws(
            () =>
                verify(false, (name) => {
                    if (name === 'two') throw new Error('terminated')
                    return 0
                }),
            /terminated/
        )
        assert.equal(read().ok, false)
        assert.deepEqual(
            read().steps.map((s) => s.status),
            ['pass', 'not-run', 'not-run']
        )
        verify(true, () => 1)
        assert.deepEqual(calls, ['two'])
        assert.equal(read().ok, false)
        assert.deepEqual(
            read().steps.map((s) => s.status),
            ['pass', 'fail', 'not-run']
        )
        verify(true)
        assert.deepEqual(calls, ['two', 'three'])
        assert.equal(read().steps[0].resumed, true)
        assert.equal(read().ok, true)
        verify(false)
        assert.deepEqual(calls, ['one', 'two', 'three'])
    })

    it('keeps the interrupted attempt visible after resuming a later failure', (t) => {
        const { verify, read, calls } = fixture(t)
        const gap = parseArgs([]).pauseMs
        let wall = 0
        verify(
            false,
            (name) => {
                wall += gap
                return name === 'one' && calls.length === 2 ? 0 : 1
            },
            () => ({ wall, mono: 0 })
        )
        assert.deepEqual(calls, ['one', 'one', 'two', 'two'])
        assert.equal(read().error, 'two failed')
        verify(true)
        assert.deepEqual(calls, ['two', 'three'])
        assert.equal(read().steps[0].interrupted.status, 'interrupted by box pause')
        assert.equal(read().steps[1].interrupted, undefined)
    })

    it('refuses progress from another commit', (t) => {
        const { verify, commit, calls } = fixture(t)
        verify(false)
        commit()
        assert.throws(() => verify(true), /HEAD/)
        assert.deepEqual(calls, [])
    })

    for (const dirty of [false, true]) {
        it(`stops a fresh full run when HEAD moves from a ${dirty ? 'dirty' : 'clean'} checkout`, (t) => {
            const { verify, root, commit, calls, read } = fixture(t)
            if (dirty) fs.writeFileSync(path.join(root, 'extra'), 'change')
            verify(false, () => {
                commit()
                return 0
            })
            assert.deepEqual(calls, ['one'])
            assert.equal(read().clean, false)
            assert.equal(read().ok, false)
            assert.match(read().error, /HEAD/)
            assert.equal(read().steps[1].status, 'not-run')
        })
    }

    it('refuses a dirty checkout, including untracked files, and cannot reuse a dirty run', (t) => {
        const { verify, root, git } = fixture(t)
        verify(false)
        const file = path.join(root, 'extra')
        fs.writeFileSync(file, 'change')
        assert.throws(() => verify(true), /clean/)
        git('add', 'extra')
        assert.throws(() => verify(true), /clean/)
        assert.equal(verify(false).ok, true)
        git('rm', '-q', '--cached', 'extra')
        fs.unlinkSync(file)
        assert.throws(() => verify(true), /clean/)
    })

    for (const resume of [false, true]) {
        it(`stops a ${resume ? 'resumed' : 'fresh'} run if tracked files change`, (t) => {
            const { verify, root, calls, read } = fixture(t)
            if (resume) verify(false, (name) => (name === 'two' ? 1 : 0))
            verify(resume, () => {
                fs.appendFileSync(path.join(root, '.gitignore'), 'extra\n')
                return 0
            })
            assert.equal(read().clean, false)
            assert.equal(read().ok, false)
            assert.deepEqual(calls, [resume ? 'two' : 'one'])
            assert.equal(read().steps[2].status, 'not-run')
        })
    }

    it('reuses only identical build output and reruns downstream checks after a change', (t) => {
        const { verify, root, steps, calls, read } = fixture(t)
        steps[1] = { name: 'build', command: 'build', args: ['--filter=fixture'] }
        const pkg = path.join(root, 'packages', 'fixture')
        const dist = path.join(pkg, 'dist', 'nested')
        fs.mkdirSync(dist, { recursive: true })
        fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'fixture' }))
        fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\npackages/\n')
        const output = path.join(dist, 'index.js')
        fs.writeFileSync(output, 'a')
        verify(false)
        verify(true)
        assert.deepEqual(calls, [])
        fs.writeFileSync(output, 'b')
        verify(true, (name) => (name === 'three' ? 1 : 0))
        assert.deepEqual(calls, ['build', 'three'])
        assert.equal(read().ok, false)
        verify(true)
        assert.deepEqual(calls, ['three'])
        const dependency = path.join(root, 'packages', 'dependency', 'build')
        fs.mkdirSync(dependency, { recursive: true })
        fs.writeFileSync(path.join(dependency, 'chunk.js'), 'c')
        verify(true)
        assert.deepEqual(calls, ['build', 'three'])
        fs.rmSync(path.join(pkg, 'dist'), { recursive: true })
        verify(true)
        assert.deepEqual(calls, ['build', 'three'])
    })

    for (const [key, before, after] of [
        ['CUTTLELY_PICKER_ONLY', '1', undefined],
        ['E2E_BASE_URL', 'https://first.invalid', 'https://second.invalid'],
        ['PGPORT', '33801', '33802'],
        ['CUTTLELY_TEST_PG_PORT', '33801', '33802'],
        ['CUTTLELY_TEST_PG_HOST', 'first.invalid', 'second.invalid'],
        ['CUTTLELY_TEST_PG_PASSWORD', 'synthetic-connection-value', 'different-value'],
        ['CUTTLELY_TEST_PG_REQUIRED', undefined, '1'],
        ['CUTTLELY_TEST_NATIVE_FILES_REQUIRED', undefined, '1'],
        ['CUTTLELY_VERIFY_DISK_LOSS', undefined, '1']
    ]) {
        it(`refuses to reuse passes after changing ${key}`, (t) => {
            const { verify, calls, file } = fixture(t)
            const previous = process.env[key]
            function set(value) {
                if (value === undefined) delete process.env[key]
                else process.env[key] = value
            }
            t.after(() => set(previous))
            set(before)
            verify(false)
            assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /first\.invalid|synthetic-connection-value/)
            set(after)
            assert.throws(() => verify(true), /different verification settings/)
            assert.deepEqual(calls, [])
            set(before)
            verify(true)
            assert.deepEqual(calls, [])
        })
    }

    it('refuses missing, malformed, incomplete, skipped, or incompatible evidence', (t) => {
        const { verify, file, read } = fixture(t)
        assert.throws(() => verify(true), /resume/)
        verify(false)
        const good = read()
        for (const bad of [
            '{',
            { ...good, mode: 'fast' },
            { ...good, profile: undefined },
            { ...good, node: 'v24.0.0-test' },
            { ...good, steps: [] },
            { ...good, error: 'one failed' },
            ...['skip', 'not-run', 'fail'].map((status) => ({ ...good, steps: [{ ...good.steps[0], status }, ...good.steps.slice(1)] }))
        ]) {
            fs.writeFileSync(file, typeof bad === 'string' ? bad : JSON.stringify(bad))
            assert.throws(() => verify(true), /resume/)
        }
        for (const args of [['--fast'], ['--quick'], ['--shard', 'unit'], ['--skip', 'lint']]) {
            assert.throws(() => parseArgs(['--resume', ...args]), /resume/)
        }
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

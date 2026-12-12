import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { docsOnly, gateMode, validateReport } from './ci-gate.mjs'
import { promote } from './promote-image.mjs'
import { loadAllowlist, scanText } from './scan-secrets.mjs'
import { STEPS } from './verify.mjs'

const yaml = createRequire(import.meta.url)('js-yaml')
const dir = new URL('../.github/workflows/', import.meta.url)
const workflow = (file) => yaml.load(readFileSync(new URL(file, dir), 'utf8'))
const jobs = workflow('main.yml').jobs
const head = 'a'.repeat(40)

test('only an unambiguous Markdown-only PR can take the fast path', () => {
    assert.ok(docsOnly(['.projects/cuttlely/PLAN.md', 'docs/Quick start.markdown']))
    for (const path of ['a.md.js', 'x.test.ts', 'package.json', '.projects/tool.sh', 'old.js\nnew.md', '.github/workflows/x.yml']) {
        assert.equal(docsOnly(['README.md', path]), false)
    }
    assert.equal(gateMode('schedule'), 'full')
    assert.equal(gateMode('workflow_dispatch'), 'full')
    assert.equal(
        gateMode('pull_request', () => ''),
        'full'
    )
    assert.throws(
        () =>
            gateMode('pull_request', () => {
                throw new Error('diff failed')
            }),
        /diff failed/
    )
    const diff = (_, args) => {
        assert.ok(args.includes('--no-renames') && args.includes('-z'))
        return 'docs/foo.md\0'
    }
    assert.equal(gateMode('pull_request', diff), 'fast')
    assert.equal(
        gateMode('pull_request', (_, args) => (args.includes('HEAD^2') ? 'a.js\0' : diff(_, args))),
        'full'
    )
    assert.deepEqual(workflow('test_docker_build.yml').jobs.changes, jobs.changes)
})

test('reports require the current revision, mode, Node 24 and every expected result', () => {
    for (const mode of ['full', 'fast']) {
        const steps = STEPS.map(({ name, fast }) => ({ name, status: fast || mode === 'full' ? 'pass' : 'skip' }))
        const good = { head, mode, ok: true, node: 'v24.15.0', steps }
        validateReport(good, head, mode)
        for (const edit of [
            { head: 'b'.repeat(40) },
            { mode: 'partial' },
            { node: 'v22.0.0' },
            { ok: false },
            { steps: steps.slice(1) },
            { steps: [...steps, steps[0]] }
        ]) {
            assert.throws(() => validateReport({ ...good, ...edit }, head, mode))
        }
        for (const status of ['not-run', 'fail', 'skip']) {
            assert.throws(() => validateReport({ ...good, steps: [{ ...steps[0], status }, ...steps.slice(1)] }, head, mode))
        }
        if (mode === 'fast') assert.throws(() => validateReport(good, head, 'full'))
    }
})

test('the required build context rejects cancellation and missing jobs, including a failed classifier', () => {
    assert.equal(jobs.build.name, 'build (ubuntu-latest, 24.15.0)')
    assert.match(jobs.build.if, /always\(\)/)
    assert.deepEqual(jobs.build.needs, ['changes', 'lint', 'check-site', 'verify', 'integration', 'cli-node'])
    const step = jobs.build.steps[0]
    const run = (env) => spawnSync('bash', ['-eo', 'pipefail', '-c', step.run], { env }).status
    const full = {
        MODE: 'full',
        CHANGES: 'success',
        LINT: 'success',
        SITE: 'success',
        VERIFY: 'success',
        INTEGRATION: 'success',
        CLI: 'success'
    }
    const fast = { ...full, MODE: 'fast', INTEGRATION: 'skipped', CLI: 'skipped' }
    assert.deepEqual(Object.keys(step.env).sort(), Object.keys(full).sort())
    for (const valid of [full, fast]) {
        assert.equal(run(valid), 0)
        for (const key of Object.keys(valid)) {
            for (const value of ['failure', 'cancelled', 'skipped', '']) {
                if (value !== valid[key]) assert.notEqual(run({ ...valid, [key]: value }), 0)
            }
        }
    }
    assert.match(jobs.verify.env.SOURCE_SHA, /pull_request.head.sha/)
    assert.equal(jobs.verify.steps[0].with.ref, '${{ env.SOURCE_SHA }}')
    assert.ok(jobs.verify.steps.some((step) => step.run?.includes('node scripts/ci-gate.mjs validate')))
    assert.ok(jobs.integration.steps.some((step) => step.run === 'pnpm etl:check'))
    for (const name of ['cypress', 'queue-abort']) {
        const steps = jobs[name].steps
        assert.ok(steps.some((step) => step.with?.['artifact-ids'] === '${{ needs.integration.outputs.compiled }}'))
        assert.ok(!steps.some((step) => step.run === 'pnpm build'))
    }
})

test('workflow actions are immutable, checkout tokens are ephemeral and installs use the lockfile', () => {
    for (const file of readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
        const doc = workflow(file)
        for (const job of Object.values(doc.jobs)) {
            for (const step of job.steps || []) {
                if (step.uses && !step.uses.startsWith('./')) assert.match(step.uses, /@[0-9a-f]{40}$/)
                if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with['persist-credentials'], false)
                if (step.run?.startsWith('pnpm install')) assert.match(step.run, /--frozen-lockfile/)
            }
        }
    }
})

const digest = 'sha256:' + 'd'.repeat(64)
const image = 'ghcr.io/example/app'
const candidate = { IMAGE: image, BUILD_DIGEST: digest, TAG_NAMES: '2.1.1\nlatest', VERSION_TAG: '2.1.1', PLATFORMS: 'linux/amd64' }

function registry({ bad, newer = false } = {}) {
    const writes = []
    const execute = (command, args) => {
        if (command === 'git') return 'abc\trefs/tags/v2.1.1\n' + (newer ? 'def\trefs/tags/v2.1.2\n' : '')
        const ref = args.at(-1)
        if (args[2] === 'inspect') return `Digest:    ${ref === bad ? 'unknown' : digest}\n  Platform: linux/amd64\n`
        assert.equal(args[2], 'create')
        assert.equal(ref, image + '@' + digest)
        writes.push(args.at(-2))
    }
    return { execute, writes }
}

test('promotion checks the same digest before and after each tag and cannot move latest on a test run', () => {
    const stable = registry()
    promote(candidate, stable.execute)
    assert.deepEqual(stable.writes, [image + ':2.1.1', image + ':latest'])
    for (const version of ['ci-test', '2.1.1-rc.1']) {
        const staged = registry()
        const input = { ...candidate, VERSION_TAG: version, TAG_NAMES: version }
        promote(input, staged.execute)
        assert.throws(() => promote({ ...input, TAG_NAMES: version + '\nlatest' }, staged.execute))
        assert.deepEqual(staged.writes, [image + ':' + version])
    }
    for (const options of [{ bad: image + '@' + digest }, { bad: image + ':2.1.1' }, { newer: true }]) {
        const fake = registry(options)
        assert.throws(() => promote(candidate, fake.execute))
        assert.ok(!fake.writes.includes(image + ':latest'))
    }
    const missing = registry()
    assert.throws(() => promote({ ...candidate, PLATFORMS: 'linux/amd64,linux/arm64' }, missing.execute))
    assert.deepEqual(missing.writes, [])
})

test('npm token findings contain only the location and kind', () => {
    const value = 'npm_' + 'x'.repeat(36)
    const hits = scanText('example', 'first line\n' + value, loadAllowlist(''))
    assert.deepEqual(hits, [{ file: 'example', line: 2, pattern: 'npm' }])
})

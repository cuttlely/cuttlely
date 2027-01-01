// Partition the existing commands. Keep serial file execution inside each disposable runner.
import assert from 'node:assert/strict'
import { basename, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const groups = {
    compile: ['build'],
    analyst: [],
    runtime: ['typecheck', 'lint', 'harness-queue-trace', 'harness-langsmith', 'harness'],
    scripts: [
        'versioning',
        'version-consistency',
        'website-docs',
        'boundaries',
        'media-size',
        'tar-reach',
        'handoff',
        'handoff-test',
        'render-blueprint',
        'secrets',
        'smoke'
    ],
    unit: [
        'unit',
        'eval-routes',
        'chat-widget',
        'identity-migration',
        'identity-entity-smoke',
        'workspace-scope-isolation',
        'canvas-actions'
    ],
    ui: ['ui-unit'],
    recovery: ['native-source', 'native-recovery', 'upgrade', 'storage-recovery', 'safeboot']
}
export const lanes = Object.keys(groups)

function testLane(file) {
    const name = basename(file)
    if (name.startsWith('analyst-')) return 'analyst'
    if (/^(hermes-|harness-|worker-|native-|queue-|mcp-|roster-|tool-timeout|budget-tool-|agent-mode)/.test(name)) return 'runtime'
    return 'scripts'
}

const quick = [
    'lint',
    'boundaries',
    'website-docs',
    'version-consistency',
    'media-size',
    'tar-reach',
    'secrets',
    'handoff-test',
    'render-blueprint'
]
const quickTests = [
    'verify',
    'ci-gate',
    'check-boundaries',
    'version-consistency',
    'readme-translations',
    'media-size',
    'check-tar-reach',
    'pr-text-banned'
]

export function quickPlan(steps, ci = process.env.CI) {
    const selected = steps.filter(({ name }) => quick.includes(name))
    assert.equal(selected.length, quick.length)
    // Cache only the developer feedback pass. Hosted and full lint always start clean.
    if (!ci) {
        const index = selected.findIndex((step) => step.name === 'lint')
        const lint = selected[index]
        selected[index] = {
            ...lint,
            args: [...lint.args, '--cache', '--cache-strategy', 'content', '--cache-location', '.verify/eslint-cache']
        }
    }
    selected.unshift({
        name: 'policy-tests',
        command: process.execPath,
        args: ['--test', ...quickTests.map((name) => 'scripts/' + name + '.test.mjs')]
    })
    return selected
}

export function shardPlan(steps, lane) {
    assert.ok(lanes.includes(lane), 'Unknown verification shard')
    const assigned = Object.values(groups).flat()
    assert.deepEqual(
        assigned.sort(),
        steps
            .map((s) => s.name)
            .filter((name) => name !== 'verify-test')
            .sort(),
        'Each stage needs exactly one owner'
    )
    const tests = steps.find((step) => step.name === 'verify-test')
    const [flag, serial, ...files] = tests.args
    assert.deepEqual([flag, serial], ['--test', '--test-concurrency=1'])
    assert.ok(files.every((file) => file.endsWith('.mjs') || file.endsWith('.cjs') || file.endsWith('.js')))
    assert.equal(new Set(files).size, files.length, 'Duplicate test file')
    const subset = files.filter((file) => testLane(file) === lane)
    return steps.flatMap((step) => {
        if (step === tests && subset.length)
            return [{ ...step, args: [flag, serial, ...subset], files: subset.map((file) => relative(root, file)) }]
        return groups[lane].includes(step.name) ? [step] : []
    })
}

// Reports are scoped to one workflow run. A retry may reuse successful jobs within that run.
export function combineShards(steps, reports, head, node, runId) {
    assert.match(runId || '', /^\d+$/)
    assert.deepEqual(reports.map((report) => report.lane).sort(), [...lanes].sort(), 'Missing or duplicate verification shard')
    const results = new Map()
    for (const report of reports) {
        const { lane } = report
        assert.equal(report.mode, 'shard')
        assert.equal(report.head, head)
        assert.equal(report.node, node)
        assert.equal(report.runId, runId)
        assert.equal(report.ok, true)
        assert.ok(!report.error)
        const plan = shardPlan(steps, lane)
        assert.deepEqual(
            report.steps.map((s) => s.name),
            plan.map((s) => s.name)
        )
        for (const [i, step] of report.steps.entries()) {
            assert.deepEqual(step.files, plan[i].files)
            assert.equal(step.status, 'pass')
            assert.ok(Number.isSafeInteger(step.durationMs) && step.durationMs >= 0)
            const previous = results.get(step.name)
            if (previous) {
                assert.equal(step.name, 'verify-test')
                previous.durationMs += step.durationMs
                previous.files.push(...step.files)
            } else {
                const result = structuredClone(step)
                if (step.name === 'verify-test') {
                    delete result.interrupted
                    result.interruptions = []
                }
                results.set(step.name, result)
            }
            if (step.name === 'verify-test' && step.interrupted) results.get(step.name).interruptions.push({ ...step.interrupted, lane })
        }
    }
    const expectedFiles = steps
        .find((s) => s.name === 'verify-test')
        .args.slice(2)
        .map((file) => relative(root, file))
    assert.deepEqual(results.get('verify-test').files.sort(), expectedFiles.sort())
    return { head, node, runId, mode: 'full', ok: true, error: '', steps: steps.map((step) => results.get(step.name)), shards: reports }
}

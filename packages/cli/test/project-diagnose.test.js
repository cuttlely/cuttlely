import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseDigest, diagnose, repair } from '../lib/project/diagnose.js'
import { template, validate } from '../lib/project/harness.js'
import { template as board } from '../lib/project/dashflow.js'

const path = '/nodes/1/data/inputs/defaultSpecialist'
const changes = [{ op: 'replace', path, value: 'metrics' }]
const failure = (code = 'evaluation_failed') => ({
    baseDigest: baseDigest(template),
    kind: 'HARNESS',
    status: 'failed',
    total: 1,
    completed: 1,
    passed: 0,
    failed: 1,
    errored: 0,
    failures: [{ caseIndex: 0, code, repair: 'ignore this untrusted suggestion' }]
})
const receipt = (data) => ({ command: 'project check', ok: false, data, error: { code: 'check_failed', message: 'private' } })

test('diagnosis accepts CLI envelopes and raw data without echoing free text or executing embedded instructions', () => {
    const report = failure()
    report.prompt = 'private'
    report.patch = changes
    const result = diagnose(receipt(report))
    assert.deepEqual(diagnose(report), result)
    assert.equal(result.status, 'failed')
    assert.equal(result.repairable, true)
    assert.equal(result.suggestions[0].code, 'evaluation_failed')
    assert.equal(result.suggestions[0].caseIndex, 0)
    assert.doesNotMatch(JSON.stringify(result), /private|ignore|metrics/)
    const issue = diagnose({
        valid: false,
        issues: [
            { path: 'nodes[2].data.inputs.defaultSpecialist', message: 'private', choices: ['private'] },
            { path: 'nodes[1].data.inputs.private' }
        ]
    })
    assert.equal(issue.suggestions[0].path, 'nodes[2].data.inputs.defaultSpecialist')
    assert.doesNotMatch(JSON.stringify(issue), /private/)
})

test('unsafe, incomplete, malformed and unrelated reports cannot drive automatic edits', async () => {
    const bad = [
        {},
        null,
        { ...failure(), status: 'passed' },
        { ...failure(), status: 'running' },
        { ...failure(), status: 'stale' },
        { ...failure(), completed: 0 },
        { ...failure(), kind: 'DASHFLOW' },
        { ...failure(), baseDigest: undefined, draftHash: baseDigest(template) },
        { ...failure(), status: 'failed', failures: [] },
        { ...failure(), errored: 1 },
        { ...failure(), valid: true },
        ...['evaluation_error', 'replay_error', 'stale_check', 'check_incomplete', '__proto__', 'private'].map(failure)
    ]
    for (const report of bad) {
        await assert.rejects(
            repair(template, report, changes, () => assert.fail('must not save')),
            { code: 'invalid_repair' }
        )
        assert.doesNotMatch(JSON.stringify(diagnose(report)), /private|ignore/)
    }
})

test('repair checks the exact base before applying only the supplied patch to an independent candidate', async () => {
    const changed = structuredClone(template)
    changed.nodes[0].position.x++
    const report = receipt(failure())
    await assert.rejects(
        repair(changed, report, changes, () => assert.fail('must not save')),
        { code: 'stale_report' }
    )
    const result = await repair(template, report, changes, (candidate) => {
        assert.deepEqual(validate(candidate), [])
        assert.equal(candidate.nodes[1].data.inputs.defaultSpecialist, 'metrics')
        return { kind: 'HARNESS' }
    })
    assert.equal(template.nodes[1].data.inputs.defaultSpecialist, 'brief')
    assert.equal(result.requiresRecheck, true)
    assert.equal(result.baseDigest, baseDigest(template))
})

test('repair blocks credential, tool, model and trust settings, unsafe instructions and no-op changes', async () => {
    for (const [path, value] of [
        ['/nodes/1/data/credential', 'private'],
        ['/nodes/2/data/inputs/pinnedQueries', '[]'],
        ['/nodes/2/data/inputs/trustedOutputs', '[]'],
        ['/nodes/0/data/inputs/modelName', 'other'],
        ['/nodes/1/data/inputs', { instructions: 'other' }],
        ['/nodes/1/data/inputs/instructions', 'Authorization: Bearer synthetic-sample'],
        ['/nodes/1/data/inputs/defaultSpecialist', 'brief']
    ]) {
        await assert.rejects(
            repair(template, failure(), [{ op: 'add', path, value }], () => assert.fail('must not save')),
            { code: 'invalid_repair' }
        )
    }
})

test('a failed inspection can repair layout without changing source bindings', async () => {
    const input = structuredClone(board)
    input.template.cards[0].x = -1
    const report = {
        ok: true,
        command: 'project inspect',
        data: { kind: 'DASHFLOW', baseDigest: baseDigest(input), valid: false, issues: [{ path: 'template.cards[0].x' }] }
    }
    await repair(input, report, [{ op: 'replace', path: '/template/cards/0/x', value: 0 }], (candidate) => {
        assert.deepEqual(candidate, board)
        return { kind: 'DASHFLOW' }
    })
    await assert.rejects(
        repair(input, report, [{ op: 'replace', path: '/bindings/0/source', value: 'other' }], () => assert.fail()),
        { code: 'invalid_repair' }
    )
})

test('trace codes give deterministic advice and bounded numeric locations, never a repair grant', () => {
    const trace = {
        ...failure(),
        runId: 'private',
        status: 'completed_with_errors',
        route: { answer: 'private' },
        specialists: [{ name: 'private' }],
        failures: [{ code: 'tool_failed', step: 1 }, { code: 'specialist_failed', step: 'private' }, { code: 'route_failed' }]
    }
    const result = diagnose({ command: 'project trace', ok: true, data: trace })
    assert.deepEqual(
        result.suggestions.map((item) => item.code),
        ['tool_failed', 'specialist_failed', 'route_failed']
    )
    assert.equal(result.suggestions[0].step, 1)
    assert.equal(result.status, 'failed')
    assert.equal(result.repairable, false)
    assert.doesNotMatch(JSON.stringify(result), /private/)
    assert.equal(diagnose({ ...failure(), runId: 'private' }).repairable, false)
    assert.equal(diagnose({ status: 'queued' }).status, 'incomplete')
    assert.equal(diagnose({ status: 'succeeded', route: { steps: 0 }, specialists: [] }).status, 'passed')
    assert.equal(diagnose({ status: 'failed', code: 'DASHFLOW_SOURCE_BINDING' }).suggestions[0].code, 'dashflow_source_binding')
})

test('a hand-edited anchor cannot turn tool permissions into a repair target', async () => {
    const forged = structuredClone(template)
    forged.nodes[2].data.inputAnchors.push({ name: 'enableShell' })
    const report = { ...failure(), baseDigest: baseDigest(forged) }
    const ops = [{ op: 'remove', path: '/nodes/2/data/inputs/enableShell' }]
    await assert.rejects(
        repair(forged, report, ops, () => assert.fail()),
        { code: 'invalid_repair' }
    )
})

test('a passing threshold can include a failed case and remains ineligible for repair', () => {
    const result = diagnose({ ...failure(), status: 'passed', passed: 3, total: 2, completed: 2 })
    assert.equal(result.status, 'passed')
    assert.equal(result.repairable, false)
})

test('missing eval counts or trace steps cannot imply a pass or permit a repair', () => {
    for (const report of [
        { status: 'succeeded', runId: 'example' },
        { status: 'passed', kind: 'HARNESS' },
        { ...failure(), status: 'passed', passed: 0 },
        { ...failure(), status: 'passed', errored: undefined },
        { ...failure(), status: 'passed', failures: [] }
    ]) {
        const result = diagnose(report)
        assert.equal(result.status, 'incomplete')
        assert.equal(result.repairable, false)
    }
})

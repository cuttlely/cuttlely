import type { FlowVersionState } from '../../database/entities/FlowVersionState'
import { readGateResult } from './gate'
import { expectedCheck, verifyReceipt } from './verifiedCheck'

const expected = {
    checkId: 'id',
    owner: 'alice',
    liveRevision: 'a'.repeat(64),
    draftHash: 'b'.repeat(64),
    dependencyHash: 'c'.repeat(64),
    total: 3
}
const inputs = {
    datasetId: 'dataset',
    evaluatorId: 'evaluator',
    contentHash: 'd'.repeat(64),
    dependencyHash: expected.dependencyHash,
    total: 3
}
const receipt = {
    portable: expected,
    checkId: expected.checkId,
    draftHash: expected.draftHash,
    passRate: 100,
    threshold: 100,
    datasetId: inputs.datasetId,
    evaluatorIds: [inputs.evaluatorId],
    contentHash: inputs.contentHash,
    postProcessHash: 'post',
    passed: 3,
    failed: 0,
    errored: 0,
    verdict: 'passed'
}
const state = (changes: object = {}) => ({ publishGateResult: JSON.stringify({ ...receipt, ...changes }) } as FlowVersionState)
test('a verified receipt cannot substitute for an ordinary Studio gate or vice versa', () => {
    expect(readGateResult(state().publishGateResult)).toBeNull()
    expect(readGateResult(state({ portable: undefined }).publishGateResult)?.verdict).toBe('passed')
    expect(verifyReceipt(state(), expected, inputs, 'post').passed).toBe(3)
    for (const changes of [
        { portable: undefined },
        { passed: '3' },
        { errored: undefined },
        { passRate: 50 },
        { evaluatorIds: ['evaluator', null] },
        { checkId: 'different' },
        { passed: 2 },
        { failed: 1 },
        { errored: 1 },
        { contentHash: 'changed' },
        { postProcessHash: 'other' },
        { evaluatorIds: [] },
        { threshold: 80 }
    ])
        expect(() => verifyReceipt(state(changes), expected, inputs, 'post')).toThrow()
    for (const changed of [
        { owner: 'bob' },
        { dependencyHash: 'changed' },
        { liveRevision: 'later' },
        { draftHash: 'different' },
        { total: 5 }
    ])
        expect(() => verifyReceipt(state(), { ...expected, ...changed }, inputs, 'post')).toThrow()
})
test('check inputs cannot supply execution or policy options', () => {
    const body = { expectedDraftHash: expected.draftHash, expectedLiveRevision: expected.liveRevision }
    expect(expectedCheck(body)).toEqual(body)
    for (const extra of [
        { threshold: 0 },
        { includeRiskySteps: true },
        { datasetId: 'other' },
        { expectedLiveRevision: '' },
        { expectedDraftHash: 'none' }
    ])
        expect(() => expectedCheck({ ...body, ...extra })).toThrow()
})

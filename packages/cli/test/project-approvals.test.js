import assert from 'node:assert/strict'
import { test } from 'node:test'
import { untrustQueries } from '../lib/project/approvals.js'

const query = {
    id: 'demo',
    name: 'pq_test',
    sql: 'SELECT $1 AS revenue',
    params: [{ name: 'amount', type: 'number' }],
    version: 2,
    rowCap: 5
}
const approved = {
    ...query,
    testedStamp: 'source-proof',
    testedBy: 'source-actor',
    testedAt: '2025-01-01',
    testedColumns: [{ name: 'revenue' }],
    columnsChanged: false,
    verificationMethod: 'manual-missing-inputs',
    verifiedHere: true,
    needsRetest: false
}
const untrusted = { ...query, needsRetest: true, importedVerification: 'untrusted' }
const node = (pinnedQueries) => ({ data: { inputs: { pinnedQueries } } })

test('strip test and manual approval metadata from both saved representations, preserving contracts and SQL', () => {
    const contracts = [{ pin: 'pq_test', hash: 'a'.repeat(64), mode: 'table-payload-csv' }]
    const source = {
        nodes: [node([approved]), node(JSON.stringify([approved])), { data: { inputs: { trustedOutputs: contracts } } }],
        edges: []
    }
    const before = structuredClone(source)
    const result = untrustQueries(source)
    assert.deepEqual(source, before)
    assert.equal(result.importVerification, 'unverified')
    assert.deepEqual(result.nodes[0], node([untrusted]))
    assert.deepEqual(JSON.parse(result.nodes[1].data.inputs.pinnedQueries), [untrusted])
    assert.deepEqual(result.nodes[2].data.inputs.trustedOutputs, contracts)
    assert.deepEqual(untrustQueries(result), result)
    assert.doesNotMatch(JSON.stringify(result), /source-proof|source-actor|manual-missing-inputs/)
})

test('leave projects with no queries alone and mark every query for destination checks', () => {
    for (const value of [{ cards: [] }, { nodes: [node(null), node(''), node([]), node('[]'), node('  ')] }])
        assert.deepEqual(untrustQueries(value), value)
    const result = untrustQueries({ nodes: [node([query, { ...approved, id: 'second' }])] })
    assert.deepEqual(result.nodes[0], node([untrusted, { ...untrusted, id: 'second' }]))
})

test('refuse malformed or ambiguous saved queries without leaking their content', () => {
    for (const raw of [
        'source-actor',
        'null',
        '[1]',
        '[[{}]]',
        [null],
        {},
        '[{"testedBy":"source-actor","tested\\u0042y":"second"}]',
        '[{"params":[{"name":"a","name":"b"}]}]'
    ])
        assert.throws(
            () => untrustQueries({ nodes: [node(raw)] }),
            (err) => err.code === 'invalid_project' && !err.message.includes('source-actor')
        )
})

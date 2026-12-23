import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewSuccessfulRead } from './native-analyst.mjs'

test('only a successful local raw read on one mapped specialist is compared', () => {
    const reviews = []
    const context = { onAnswerPins: Object.assign(() => {}, { review: (read) => reviews.push(read) }) }
    const binding = { nodeId: 'pg', credential: 'cred' }
    const check = (result, name = 'query', bindings = [binding], ctx = context) =>
        reviewSuccessfulRead(ctx, bindings, { name: 'orders' }, name, { sql: 'SELECT 1' }, result)
    for (const result of [{ error: 'denied', rows: [] }, { cuttlelyOutcome: 'expected', rows: [] }, { cuttlelyOutcome: 'transport' }, {}])
        check(result)
    check({ rows: [] }, 'pq_orders')
    check({ rows: [] }, 'query', [binding, binding])
    check({ rows: [] }, 'query', [binding], {})
    assert.equal(reviews.length, 0)
    check({ rows: [] })
    assert.deepEqual(reviews, [{ nodeId: 'pg', credentialId: 'cred', specialist: 'orders', sql: 'SELECT 1' }])
    assert.equal(JSON.stringify(context), '{}')
    context.onAnswerPins.review = () => {
        throw Error('unavailable')
    }
    assert.doesNotThrow(() => check({ rows: [] }))
})

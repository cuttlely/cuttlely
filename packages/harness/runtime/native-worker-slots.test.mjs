import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workerSlots } from './native-worker-slots.mjs'

test('waiting work preserves order, frees cancelled entries and enforces capacity', async () => {
    const slots = workerSlots(1, 2, 'busy')
    await slots.acquire()
    const controller = new AbortController()
    const cancelled = slots.acquire(controller.signal)
    const order = []
    async function run(id) {
        await slots.acquire()
        order.push(id)
        slots.release()
    }
    const first = run('first')
    await assert.rejects(slots.acquire(), { code: 'busy' })
    controller.abort()
    await assert.rejects(cancelled, { name: 'AbortError' })
    const second = run('second')
    assert.deepEqual(order, [])
    slots.release()
    await Promise.all([first, second])
    assert.deepEqual(order, ['first', 'second'])
    await assert.rejects(slots.acquire(controller.signal), { name: 'AbortError' })
    await slots.acquire()
    slots.release()
})

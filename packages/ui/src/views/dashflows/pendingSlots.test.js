import { addPendingSlot, occupied, removePendingSlot, nextSlot } from './pendingSlots'

const bar = { kind: 'bar', label: 'Bar chart' }
const apart = (a, b) => a.x >= b.x + b.width + 32 || a.x + a.width + 32 <= b.x || a.y >= b.y + b.height + 32 || a.y + a.height + 32 <= b.y
const make = (slots, item = bar, items = [], page = 'Overview', point) =>
    addPendingSlot(slots, item, items, page, point, () => 'slot-' + slots.length)

it('a second box never lands on the first', () => {
    const first = make([])
    const second = make(first.slots)
    expect(apart(first.slot, second.slot)).toBe(true)
    expect(second.slots[0]).toBe(first.slot)
})
it('a dropped box moves off a pending box', () => {
    const first = make([], bar, [], 'Overview', { x: 0, y: 0 })
    const second = make(first.slots, bar, [], 'Overview', { x: 0, y: 0 })
    expect(apart(first.slot, second.slot)).toBe(true)
})
it('a table box reserves 752 × 420', () => {
    const first = make([], { kind: 'table', label: 'Table' })
    expect(first.slot).toMatchObject({ width: 752, height: 420 })
    const second = make(first.slots)
    expect(apart(first.slot, second.slot)).toBe(true)
})
it('removing a box leaves the others where they were and clearing is explicit', () => {
    const a = make([])
    const b = make(a.slots)
    expect(removePendingSlot(b.slots, a.slot.id)).toEqual([b.slot])
    expect(removePendingSlot(b.slots, 'absent')).toEqual(b.slots)
    expect(removePendingSlot([b.slot], b.slot.id)).toEqual([])
    expect(b.slots).toHaveLength(2)
})
it('nextSlot stays on the page and occupied excludes other pages', () => {
    const a = make([], bar, [], 'First')
    const b = make(a.slots, bar, [], 'Second')
    const items = [{ id: 'card', x: 0, y: 0, width: 360, height: 448 }]
    expect(nextSlot(b.slots, 'Second')).toBe(b.slot)
    expect(nextSlot(b.slots, 'Missing')).toBeNull()
    expect(occupied(items, b.slots, 'First')).toEqual([...items, a.slot])
    expect(b.slot).toMatchObject({ x: 0, y: 0 })
})

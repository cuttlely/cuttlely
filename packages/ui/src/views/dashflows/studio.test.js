import { chooseSource, questionRequest, addVerified, displayRows } from './studio'
const draft = { harness: 'Sales', title: 'Untitled dashboard', cards: [] }
test('workspace default and sole approved source are automatic but ambiguous choices stay explicit', () => {
    expect(chooseSource([{ name: 'One' }])).toBe('One')
    expect(chooseSource([{ name: 'A' }, { name: 'B' }])).toBe('')
    expect(chooseSource([{ name: 'A' }, { name: 'B', isDefault: true }])).toBe('B')
})
test('first dropped donut uses the single-card recovery path and needs verified rows', () => {
    const slot = { kind: 'donut', x: 128, y: 160 }
    expect(questionRequest(draft, 'Revenue at risk by region', slot, 'Overview')).toMatchObject({
        mode: 'card',
        cardKind: 'donut',
        page: { cards: [] }
    })
    const result = { definition: { cards: [{ id: 'x', kind: 'donut', valueField: 'amount', labelField: 'region' }] } }
    expect(() => addVerified(draft, result, slot, 'Overview', () => 'new')).toThrow()
    result.previews = [{ cardId: 'x', count: 1, rows: [{ region: 'West', amount: 6 }] }]
    const { definition } = addVerified(draft, result, slot, 'Overview', () => 'new')
    expect(definition.cards[0]).toMatchObject({ ...slot, id: 'new' })
    expect(draft.cards).toHaveLength(0)
    expect(displayRows(definition.cards[0], result.previews[0], { field: 'region', values: ['East'] })).toEqual([])
})

test('a valid chart survives an empty sibling and exposes exactly which card was withheld', () => {
    const cards = [
        { id: 'a', title: 'Verified sales', kind: 'metric', valueField: 'amount' },
        { id: 'b', title: 'No matches', kind: 'table' }
    ]
    const previews = [
        { cardId: 'a', count: 1, rows: [{ amount: 0 }] },
        { cardId: 'b', count: 0, rows: [] }
    ]
    const result = { definition: { title: 'Sales', cards }, previews }
    const next = addVerified(draft, result, null, 'Overview', () => 'one')
    expect(next.definition.cards.map((c) => c.title)).toEqual(['Verified sales'])
    expect(next.skipped).toEqual(['No matches'])
    expect(next.samples.one.rows[0].amount).toBe(0)
    expect(() => addVerified(draft, { ...result, previews: [] }, null, 'Overview')).toThrow()
    expect(() => addVerified(draft, { ...result, definition: { cards: [cards[1]] } }, { kind: 'table' }, 'Overview')).toThrow()
})

test('computeRequiredZoom keeps compact KPI pages readable and flags dense multi-table pages', () => {
    const { computeRequiredZoom, VIEWER_MIN_READABLE_ZOOM } = require('./studio')
    const kpiPage = Array.from({ length: 12 }, (_, i) => ({
        x: (i % 4) * 300,
        y: Math.floor(i / 4) * 200,
        width: 280,
        height: 180
    }))
    expect(computeRequiredZoom(kpiPage, 1280, 720)).toBeGreaterThanOrEqual(VIEWER_MIN_READABLE_ZOOM)

    const denseTables = [
        { x: 0, y: 0, width: 960, height: 480 },
        { x: 0, y: 520, width: 960, height: 480 },
        { x: 0, y: 1040, width: 960, height: 480 }
    ]
    expect(computeRequiredZoom(denseTables, 1280, 720)).toBeLessThan(VIEWER_MIN_READABLE_ZOOM)
})

test('a generated table is placed with its 752 x 420 size, so it skips a gap narrower than the table', () => {
    const metric = { id: 'm', title: 'Revenue', kind: 'metric', x: 0, y: 0, width: 320, height: 220 }
    const table = { id: 't', title: 'Orders', kind: 'table', x: 800, y: 0, width: 752, height: 420 }
    const page = { harness: 'Sales', title: 'Sales dashboard', cards: [metric, table] }
    const result = {
        definition: { cards: [{ id: 'g', title: 'Generated orders', kind: 'table' }] },
        previews: [{ cardId: 'g', count: 1, rows: [{ region: 'West' }] }]
    }
    const { definition } = addVerified(page, result, null, 'Overview', () => 'generated')
    const added = definition.cards.find((c) => c.id === 'generated')
    expect(added).toMatchObject({ width: 752, height: 420 })
    for (const existing of [metric, table]) {
        const separated =
            added.x >= existing.x + existing.width + 32 ||
            added.x + added.width + 32 <= existing.x ||
            added.y >= existing.y + existing.height + 32 ||
            added.y + added.height + 32 <= existing.y
        expect(separated).toBe(true)
    }
    // The gap after the metric (x=352) is too narrow for a 752-wide table, so it lands below the lowest card.
    expect(added.x).not.toBe(352)
})

test('addVerified keeps unfocused cards clear of reserved pending boxes on an empty page', () => {
    const empty = { title: 'Untitled dashboard', cards: [] }
    const box = { x: 0, y: 0, width: 360, height: 448 }
    const proposal = {
        definition: {
            title: 'Sales',
            cards: [{ id: 'a', kind: 'bar', title: 'Sales', source: 's', hash: 'h', params: {}, valueField: 'v', labelField: 'l' }]
        },
        previews: [{ cardId: 'a', count: 1, rows: [{ l: 'A', v: 1 }] }]
    }
    const { definition } = addVerified(empty, proposal, null, 'Overview', () => 'one', [box])
    const card = definition.cards[0]
    expect(card.x >= box.x + box.width + 32 || card.y >= box.y + box.height + 32).toBe(true)
})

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

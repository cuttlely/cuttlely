import { publishedCardCsv } from './export'

const card = { id: 'sales', kind: 'table', filterField: 'region', columns: ['region', 'amount', 'account'] }
const rows = [
    { region: 'East', amount: '-37.01', account: '=1+1', hidden: 'private' },
    { region: 'West', amount: '24.9', account: 'Example, "West"' }
]
const publication = { definition: { cards: [card] }, snapshot: { id: 'frozen', cards: [{ cardId: 'sales', rows }] } }
it('exports filtered frozen values, with exact decimals, quoted strings and formula-safe cells', () => {
    expect(publishedCardCsv(publication, 'sales', { snapshot: 'frozen', filterValue: 'East' })).toBe(
        '"region","amount","account"\r\n"East","-37.01","\'=1+1"'
    )
    expect(publishedCardCsv(publication, 'sales', { snapshot: 'frozen' })).toContain('"Example, ""West"""')
})
it('rejects a stale publication, unknown card and unknown prepared view', () => {
    expect(() => publishedCardCsv(publication, 'sales', { snapshot: 'old' })).toThrow('publication changed')
    expect(() => publishedCardCsv(publication, 'missing', { snapshot: 'frozen' })).toThrow('Card not found')
    expect(() => publishedCardCsv(publication, 'sales', { snapshot: 'frozen', view: '__proto__' })).toThrow('Unknown prepared view')
})

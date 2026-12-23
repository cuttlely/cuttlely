import { diffChangeKind, formatDiffValue, formatIds, formatLines, formatPairs, splitIds, splitLines, splitPairs } from './contractModel'

describe('semantic contract list parsing', () => {
    it('keeps parsing helpers for blur and validation, not keystroke rewriting', () => {
        expect(splitIds('sp_1, ')).toEqual(['sp_1'])
        expect(formatIds(['sp_1'])).toBe('sp_1')
        expect(splitLines("orders.status = 'completed'\n")).toEqual(["orders.status = 'completed'"])
        expect(formatLines(["orders.status = 'completed'"])).toBe("orders.status = 'completed'")
        expect(splitPairs('customer_id:id, tenant_id:tenant_id')).toEqual([
            { left: 'customer_id', right: 'id' },
            { left: 'tenant_id', right: 'tenant_id' }
        ])
        expect(formatPairs([{ left: 'customer_id', right: 'id' }])).toBe('customer_id:id')
    })

    it('labels review changes as added, removed or changed', () => {
        expect(diffChangeKind({ before: null, after: { id: 'term-2' } })).toBe('Added')
        expect(diffChangeKind({ before: { id: 'join-old' }, after: null })).toBe('Removed')
        expect(diffChangeKind({ before: 'USD', after: 'EUR' })).toBe('Changed')
        expect(formatDiffValue('USD')).toBe('USD')
        expect(formatDiffValue(null)).toBe('—')
    })
})

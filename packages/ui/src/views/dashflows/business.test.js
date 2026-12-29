/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, fireEvent, screen, renderHook, act } from '@testing-library/react'
import {
    cardTypeValue,
    applyCardType,
    cardTypeLabel,
    views,
    cardPosition,
    cardFootprint,
    placeCards,
    keepOrMove,
    numeric,
    correlation,
    points,
    describe,
    designPage,
    reviewFlags,
    movementByGroup
} from './business'
import { chartLabels } from './GuidedCard'
import { useDraftTools } from './useDraftTools'
import BusinessView from './BusinessView'
import PrepareSource from './PrepareSource'
const client = { get: jest.fn(), post: jest.fn() }
jest.mock('./AccountReport', () => ({ accountIdentity: () => null }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: () => null }))
const card = { title: 'Orders', kind: 'bar', labelField: 'region', valueField: 'amount' }
const rows = [
    { region: 'North', amount: null },
    { region: 'East', amount: 0 },
    { region: 'South', amount: '1234567' }
]
it('keeps original row indices and missing values separate from zeros', () => {
    expect(numeric(null)).toBe(false)
    expect(numeric(' ')).toBe(false)
    expect(points(card, rows).map((p) => p.index)).toEqual([1, 2])
    expect(describe(card, { rows }, 'lowest')).toContain('East')
    expect(describe(card, { rows }, 'highest')).toContain('South')
    expect(describe(card, { rows }, 'coverage')).toContain('2 numeric values')
    expect(describe(card, { rows }, 'range')).toContain('$1.2m')
    expect(
        describe(
            { ...card, kind: 'trend' },
            {
                rows: [
                    { region: '2026-01', amount: null },
                    { region: '2026-02', amount: 1 }
                ]
            },
            'movement'
        )
    ).toContain('unavailable')
    expect(correlation([1, 2, 3].map((raw) => ({ raw, value: raw * 3 })))).toBe('1.000')
    expect(correlation([1, 2, 3].map((raw) => ({ raw, value: 0 })))).toBe('unavailable')
})
it('keeps scenarios independent of snapshots', () => {
    const data = [{ amount: '100' }]
    render(createElement(BusinessView, { card: { ...card, kind: 'metric', view: 'scenario' }, rows: data, inspect: jest.fn() }))
    fireEvent.change(screen.getByRole('slider'), { target: { value: 50 } })
    expect(screen.getByText(/Scenario only/).textContent).toContain('150')
    expect(data[0].amount).toBe('100')
})
it('limits page design to selected cards and retains the source', () => {
    const other = { ...card, page: 'Other' }
    const output = designPage([{ ...card, id: 'first', source: 'original' }, other], 'Overview', [
        { cardId: 'first', rows: [{ region: '2026-01-01' }, { region: '2026-01-02' }] }
    ])
    expect(output[0]).toMatchObject({ kind: 'trend', source: 'original' })
    expect(output[1]).toBe(other)
})
it('isolates draft recovery by team, account and revision, and discards the recovery copy', () => {
    const key = JSON.stringify(['dashflow-draft', 'team', 'owner', 'test'])
    const definition = { cards: [card] }
    const hook = renderHook((props) => useDraftTools(props), { initialProps: { key, definition, dirty: true, revision: 2 } })
    expect(hook.result.current.saved).toBe(true)
    hook.rerender({ key: key + '-other', definition, revision: 2, dirty: false })
    expect(hook.result.current.backup).toBeNull()
    expect(hook.result.current.olderCopy).toBeNull()
    hook.rerender({ key, definition, revision: 3, dirty: false })
    expect(hook.result.current.backup).toBeNull()
    expect(hook.result.current.olderCopy).toEqual(definition)
    hook.rerender({ key, definition, revision: 2, dirty: false })
    expect(hook.result.current.olderCopy).toBeNull()
    expect(hook.result.current.backup).toEqual(definition)
    act(() => hook.result.current.clear())
    expect(sessionStorage.getItem(key)).toBeNull()
})
it('requires explicit source preview and save, hiding save for a capped result', async () => {
    client.get.mockResolvedValue({ data: { connections: [{ nodeId: 'approved', relations: ['demo.sales'] }] } })
    client.post.mockResolvedValueOnce({
        data: { sql: 'SELECT amount FROM demo.sales LIMIT 10', title: 'Sales', nodeId: 'approved', relation: 'demo.sales' }
    })
    client.post.mockResolvedValueOnce({ data: { rows, count: 3, limited: true } })
    render(createElement(PrepareSource, { client, harness: 'Analyst', question: 'Sales', onClose: jest.fn(), onSaved: jest.fn() }))
    await screen.findByText(/demo.sales/)
    fireEvent.click(screen.getByText('Suggest source'))
    fireEvent.click(await screen.findByText('Test & preview'))
    await screen.findByText(/result may be incomplete/)
    expect(screen.queryByText('Test & save to team')).toBeNull()
    expect(client.post).toHaveBeenCalledTimes(2)
})
it('checks missing targets, numeric coverage, empty rows and selections with no inferred freshness', () => {
    expect(reviewFlags({ ...card, view: 'goal' }, { rows, source: { selection: {} } })).toEqual([
        'Set a valid target in card settings.',
        'Only a selection of the matching records is shown.',
        'Source date unavailable.',
        '1 missing or nonnumeric values.'
    ])
    expect(reviewFlags(card, { rows: [], source: { observation: { last: '2026-03-09' } } })).toEqual([
        'No matching records. Check the filters.'
    ])
})
it('compares month pairs by group without treating missing rows as zeros or adding duplicate groups', () => {
    const grouped = { ...card, kind: 'stacked', seriesField: 'region', labelField: 'month' }
    const pairs = [
        { month: '2026-02', region: 'South', amount: 110 },
        { month: '2026-01', region: 'South', amount: 0 },
        { month: '2026-02', region: 'North', amount: 9900 }
    ]
    expect(describe(grouped, { rows: pairs }, 'movement')).toContain('South +$110 · 1/2 groups')
    expect(movementByGroup(grouped, [...pairs, pairs[0]])).toBeNull()
    expect(movementByGroup(grouped, [pairs[0], { ...pairs[1], month: '2025-12' }])).toBeNull()
})

it('keeps large custom cards apart and within canvas bounds on a crowded page', () => {
    const tiles = Array.from({ length: 12 }, (_, i) => ({ ...card, id: String(i), width: 1200, height: 960 }))
    const grid = designPage(tiles, 'Overview')
    for (const a of grid) {
        expect(a.x).toBeLessThanOrEqual(5000)
        expect(a.y).toBeLessThanOrEqual(5000)
        for (const b of grid) if (a !== b) expect(Math.abs(a.x - b.x) >= 1200 || Math.abs(a.y - b.y) >= 960).toBe(true)
    }
})

it('explains the published SQL grant and rechecks connections without losing the question or running SQL', async () => {
    const catalog = {
        get: jest
            .fn()
            .mockResolvedValueOnce({ data: { connections: [] } })
            .mockResolvedValueOnce({ data: { connections: [{ nodeId: 'approved', relations: ['demo.sales'] }] } }),
        post: jest.fn()
    }
    render(createElement(PrepareSource, { client: catalog, harness: 'Analyst', question: 'Sales', onClose: jest.fn(), onSaved: jest.fn() }))
    fireEvent.click(await screen.findByText(/How can the harness owner/))
    expect(screen.getByText(/Allow team SQL datasets in Dashflows/)).toBeTruthy()
    expect(screen.queryByText('Suggest source')).toBeNull()
    fireEvent.change(screen.getByLabelText('Business question'), { target: { value: 'Sales by region' } })
    fireEvent.click(screen.getByText('Check connections again'))
    await screen.findByText(/demo.sales/)
    expect(screen.getByLabelText('Business question').value).toEqual('Sales by region')
    expect(catalog.post).not.toHaveBeenCalled()
})

it('cardPosition respects card sizes, places consecutive additions without overlap, and falls back below lowest card', () => {
    const cards = []
    const metricSize = { width: 320, height: 220 }
    for (let i = 0; i < 4; i++) {
        const pos = cardPosition(cards, metricSize)
        for (const existing of cards) {
            const separated =
                pos.x >= existing.x + existing.width + 32 ||
                pos.x + metricSize.width + 32 <= existing.x ||
                pos.y >= existing.y + existing.height + 32 ||
                pos.y + metricSize.height + 32 <= existing.y
            expect(separated).toBe(true)
        }
        cards.push({ ...pos, ...metricSize })
    }
    expect(cards[0]).toEqual({ x: 0, y: 0, width: 320, height: 220 })
    expect(cards[1].x).toBe(352)
    expect(cards[1].y).toBe(0)

    const tableSize = { width: 752, height: 420 }
    const tableCards = [{ x: 0, y: 0, ...tableSize }]
    const secondTable = cardPosition(tableCards, tableSize)
    expect(secondTable).toEqual({ x: 784, y: 0 })

    // Full canvas fallback places below lowest card instead of stacking at { x: 0, y: 0 }
    const crowded = [{ x: 0, y: 0, width: 5100, height: 5100 }]
    const fallback = cardPosition(crowded, { width: 360, height: 448 })
    expect(fallback).toEqual({ x: 0, y: 5132 })
})

it('cardTypeValue and applyCardType round-trip every kind and view', () => {
    for (const [kind, label] of Object.entries(chartLabels)) {
        const original = { ...card, kind, source: 'synthetic', view: undefined }
        expect(cardTypeValue(original)).toBe('kind:' + kind)
        expect(applyCardType(original, cardTypeValue(original))).toEqual(original)
        expect(cardTypeLabel(original, chartLabels)).toBe(label)
    }
    for (const [view, [kind, label]] of Object.entries(views)) {
        const original = { ...card, kind, view, target: 100 }
        expect(cardTypeValue(original)).toBe('view:' + view)
        expect(applyCardType(original, cardTypeValue(original))).toEqual(original)
        expect(cardTypeLabel(original, chartLabels)).toBe(label)
        const standard = applyCardType(original, 'kind:' + kind)
        expect(standard.view).toBeUndefined()
        expect(applyCardType(standard, 'view:' + view)).toEqual(original)
    }
    const mismatched = { ...card, kind: 'bar', view: 'goal' }
    expect(cardTypeValue(mismatched)).toBe('kind:bar')
    expect(cardTypeLabel(mismatched, chartLabels)).toBe('Bar chart')
    expect(cardTypeLabel({ kind: 'unknown' }, chartLabels)).toBe('Card')
    expect(card).toEqual({ title: 'Orders', kind: 'bar', labelField: 'region', valueField: 'amount' })
})

const clearOf = (a, b) => {
    const sizeA = cardFootprint(a)
    const sizeB = cardFootprint(b)
    return (
        a.x >= b.x + sizeB.width + 32 || a.x + sizeA.width + 32 <= b.x || a.y >= b.y + sizeB.height + 32 || a.y + sizeA.height + 32 <= b.y
    )
}
it('cardFootprint follows the drawn width', () => {
    expect(cardFootprint({ kind: 'bar' })).toEqual({ width: 360, height: 448 })
    expect(cardFootprint({ kind: 'bar', size: 'wide' }).width).toBe(580)
    expect(cardFootprint({ kind: 'bar', size: 'full' }).width).toBe(860)
    expect(cardFootprint({ kind: 'table' })).toEqual({ width: 752, height: 420 })
    expect(cardFootprint({ kind: 'table', size: 'wide' })).toEqual({ width: 580, height: 420 })
    expect(cardFootprint({ size: 'wide', width: 400, height: 300 })).toEqual({ width: 400, height: 300 })
})
it('placeCards never stacks cards', () => {
    const existing = [
        { kind: 'bar', x: 147, y: 93 },
        { kind: 'table', x: 950, y: 12 }
    ]
    const before = JSON.parse(JSON.stringify(existing))
    const added = placeCards([{ kind: 'bar' }, { kind: 'table' }, { kind: 'bar' }], existing)
    const all = [...existing, ...added]
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(clearOf(all[i], all[j])).toBe(true)
    expect(existing).toEqual(before)
})
it.each(['wide', 'full'])('a %s card is not placed in a standard-width gap', (size) => {
    const existing = [
        { kind: 'bar', x: 0, y: 0 },
        { kind: 'bar', x: 784, y: 0 }
    ]
    const [added] = placeCards([{ kind: 'bar', size }], existing)
    expect(added).toMatchObject({ x: 0, y: 480 })
    expect(existing.every((c) => clearOf(added, c))).toBe(true)
})
it('existing wide and full cards are kept clear of', () => {
    const existing = [
        { size: 'wide', x: 0, y: 0 },
        { size: 'full', x: 0, y: 480 }
    ]
    const [added] = placeCards([{ kind: 'bar' }], existing)
    expect(existing.every((c) => clearOf(added, c))).toBe(true)
})
it('keepOrMove keeps a free drop point unchanged and respects the exact gap', () => {
    expect(keepOrMove([], { x: 147, y: 93 }, cardFootprint({}))).toEqual({ x: 147, y: 93 })
    expect(keepOrMove([{ x: 0, y: 0 }], { x: 392, y: 93 }, cardFootprint({}))).toEqual({ x: 392, y: 93 })
    const moved = keepOrMove([{ x: 147, y: 93 }], { x: 148, y: 93 }, cardFootprint({}))
    expect(clearOf(moved, { x: 147, y: 93 })).toBe(true)
})
it.each(['wide', 'full'])('keepOrMove moves a %s footprint off neighbours', (size) => {
    const existing = [
        { x: 0, y: 0 },
        { x: 784, y: 0 }
    ]
    const moved = { size, ...keepOrMove(existing, { x: 392, y: 0 }, cardFootprint({ size })) }
    expect(existing.every((c) => clearOf(moved, c))).toBe(true)
})

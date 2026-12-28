import { exactParamsFromJson, reconcileCardForSource, applyStagedCard, advancedOpen } from './paramControls'

const previous = { key: 'old', hash: 'a', params: [{ name: 'limit', type: 'int8' }] }
const card = { source: 'old', hash: 'a', kind: 'metric', valueField: 'amount', params: { limit: '1' } }
it('refuses numeric JSON literals that lose their exact spelling', () => {
    for (const literal of ['9223372036854775807', '0.10000000000000000001', '1.0', '1e2', '-0']) {
        expect(() => exactParamsFromJson('{"n":' + literal + '}')).toThrow('Put large or decimal numbers in quotes to keep them exact.')
    }
    expect(exactParamsFromJson('{"n":"9223372036854775807","decimal":"0.10000000000000000001","small":1}').small).toBe(1)
    for (const text of ['[]', 'null', '1']) expect(() => exactParamsFromJson(text)).toThrow()
})
it.each(['text', 'numeric'])('resets values when the declared type changes to %s', (type) => {
    for (const value of ['1', 1]) {
        const next = { key: 'next', hash: 'b', columns: [], params: [{ name: 'limit', type, default: '2' }] }
        const result = reconcileCardForSource({ ...card, params: { limit: value } }, next, 'metric', previous)
        expect(result.card.params).toEqual({})
        expect(result.cleared).toContainEqual({ field: 'params.limit', was: value })
    }
})
it('requires previous declarations and checks new bounds and choices exactly', () => {
    const next = {
        key: 'next',
        hash: 'b',
        columns: [{ name: 'amount', type: 'numeric' }],
        params: [{ name: 'limit', type: 'int8', min: '1', max: '2', allowedValues: [1, 2] }]
    }
    expect(reconcileCardForSource(card, next, 'metric').card.params).toEqual({})
    expect(reconcileCardForSource(card, next, 'metric', previous).card.params).toEqual({ limit: '1' })
    expect(reconcileCardForSource({ ...card, params: { limit: '3' } }, next, 'metric', previous).card.params).toEqual({})
})
it('keeps compatible catalog bindings and clears every source-specific setting', () => {
    const nested = {
        ...card,
        rowsPath: 'payload.rows',
        drilldown: { cardId: 'detail' },
        columns: ['amount'],
        formats: { amount: 'number' }
    }
    const result = reconcileCardForSource(nested, { key: 'next', columns: [{ name: 'amount', type: 'numeric' }] }, 'metric')
    expect(result.card.valueField).toBeUndefined()
    for (const field of ['rowsPath', 'drilldown', 'columns', 'formats']) expect(result.card[field]).toBeUndefined()
    expect(reconcileCardForSource(card, { key: 'next', columns: [{ name: 'amount', type: 'numeric' }] }, 'metric').card.valueField).toBe(
        'amount'
    )
})
it('rebases staged data onto current style and layout without mutation', () => {
    const current = { ...card, title: 'New title', x: 40, width: 700, formats: { amount: 'count' } }
    expect(applyStagedCard(current, { source: 'next', rowsPath: undefined })).toEqual({ ...current, source: 'next' })
    expect(current.source).toBe('old')
    expect(advancedOpen({ rowsPath: 'payload.rows' }, [])).toBe(true)
    expect(advancedOpen(card, previous.params)).toBe(false)
})

it('uses exact decimal choices and bounds, and resets all values without previous declarations', () => {
    const params = [
        {
            name: 'amount',
            type: 'numeric',
            min: '0.10000000000000000001',
            max: '0.10000000000000000002',
            allowedValues: ['0.10000000000000000001']
        },
        { name: 'active', type: 'bool' }
    ]
    const next = { key: 'next', hash: 'b', params, columns: [] }
    const existing = { ...card, params: { amount: '0.10000000000000000001', active: false } }
    expect(reconcileCardForSource(existing, next, 'metric', { ...previous, params }).card.params).toEqual(existing.params)
    expect(
        reconcileCardForSource({ ...existing, params: { amount: '0.10000000000000000002' } }, next, 'metric', { ...previous, params }).card
            .params
    ).toEqual({})
    const result = reconcileCardForSource(existing, next, 'metric', null)
    expect(result.card.params).toEqual({})
    expect(result.cleared.map((item) => item.field)).toEqual(expect.arrayContaining(['params.amount', 'params.active']))
})

it('expands exponential numeric choices and bounds and retains saved decimal strings across source changes', () => {
    const params = [
        {
            name: 'rate',
            type: 'numeric',
            min: 0.0000001,
            max: 1e21,
            allowedValues: [0.0000001, 1e21]
        }
    ]
    const prev = { key: 'old', hash: 'a', params }
    const next = { key: 'next', hash: 'b', params, columns: [{ name: 'amount', type: 'numeric' }] }
    const existing = { ...card, params: { rate: '0.0000001' } }
    expect(reconcileCardForSource(existing, next, 'metric', prev).card.params).toEqual({ rate: '0.0000001' })
    const large = { ...card, params: { rate: '1000000000000000000000' } }
    expect(reconcileCardForSource(large, next, 'metric', prev).card.params).toEqual({ rate: '1000000000000000000000' })
})

it('opens Advanced for microsecond PostgreSQL timestamps while keeping millisecond timestamps closed', () => {
    const specs = [
        { name: 'local', type: 'timestamp' },
        { name: 'instant', type: 'timestamptz' }
    ]
    expect(advancedOpen({ params: { local: '2026-12-28T09:30:00.123', instant: '2026-12-28T09:30:00.123Z' } }, specs)).toBe(false)
    expect(advancedOpen({ params: { local: '2026-12-28T09:30:00.123456' } }, specs)).toBe(true)
    expect(advancedOpen({ params: { instant: '2026-12-28T09:30:00.123456Z' } }, specs)).toBe(true)
})

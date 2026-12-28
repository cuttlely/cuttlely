/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import useFilteredView from './useFilteredView'
import { cardView, resolveCardSnapshot } from './filterSelections'
const region = {
    id: 'region',
    label: 'Region',
    kind: 'value',
    type: 'text',
    scope: 'dashboard',
    affectedCardIds: ['a', 'b'],
    defaultValue: 'ALL',
    allowedValues: ['ALL', 'EMEA', 'APAC']
}
const local = { ...region, id: 'local', scope: 'card', affectedCardIds: ['a'], paramName: 'region', overrides: { value: 'region' } }
const descriptors = [region, local]
const tick = async () => act(async () => jest.advanceTimersByTime(400))
const row = (id, value, status = 'ok') => ({
    cardId: id,
    status,
    effective: [{ label: 'Region', display: value, origin: 'dashboard' }],
    result: { cardId: id, rows: [{ region: value }], source: { scope: 'Region: ' + value } },
    queriedAt: '2026-01-01T00:00:00Z'
})
function setup() {
    const waiting = []
    const client = {
        post: jest.fn((_url, body, options) => new Promise((resolve, reject) => waiting.push({ body, options, resolve, reject })))
    }
    const hook = renderHook(
        (props) => useFilteredView({ client, id: 'synthetic', publicationId: 'pub1', snapshot: 'snap1', descriptors, ...props }),
        { initialProps: {} }
    )
    const reply = async (index, value, extra = {}) =>
        act(async () =>
            waiting[index].resolve({
                data: {
                    generation: waiting[index].body.generation,
                    publication: 'pub1',
                    cards: [row('a', value), row('b', value)],
                    ...extra
                }
            })
        )
    return { ...hook, client, waiting, reply }
}
beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())
test('debounces, aborts, ignores out-of-order generations and updates cards atomically', async () => {
    const { result, waiting, reply } = setup()
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    expect(waiting[0].body).toMatchObject({
        publication: 'pub1',
        snapshot: 'snap1',
        selections: { region: 'EMEA' },
        cardOverrides: {},
        cards: ['a', 'b']
    })
    act(() => result.current.change(region, 'APAC'))
    expect(waiting[0].options.signal.aborted).toBe(true)
    await tick()
    await reply(0, 'EMEA')
    expect(result.current.state.cards).toEqual({})
    await reply(1, 'APAC')
    expect(Object.values(result.current.state.cards).map((r) => r.result.rows[0].region)).toEqual(['APAC', 'APAC'])
})
test('override presence changes generation even when choosing a shown value or a default', async () => {
    const { result, waiting, reply } = setup()
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    await reply(0, 'EMEA')
    act(() => result.current.change(local, 'ALL'))
    await tick()
    expect(waiting[1].body.cardOverrides).toEqual({ a: { region: 'ALL' } })
    expect(waiting[1].body.generation).toBeGreaterThan(waiting[0].body.generation)
    act(() => result.current.change(local, undefined, true))
    await tick()
    expect(waiting[2].body.cardOverrides).toEqual({})
    act(() => result.current.change(local, 'EMEA'))
    await tick()
    expect(waiting[3].body.cardOverrides).toEqual({ a: { region: 'EMEA' } })
    expect(waiting[3].body.generation).toBeGreaterThan(waiting[2].body.generation)
})
test('keeps prior rows with their labels while loading, after errors and after 409', async () => {
    const { result, waiting, reply } = setup()
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    await reply(0, 'EMEA')
    act(() => result.current.change(region, 'APAC'))
    await tick()
    expect(cardView({ id: 'a' }, result.current.state)).toMatchObject({
        state: 'loading',
        labels: [{ label: 'Region', display: 'EMEA', origin: 'dashboard' }],
        pendingLabels: expect.arrayContaining([expect.objectContaining({ display: 'APAC' })])
    })
    await act(async () =>
        waiting[1].reject({ response: { status: 422, data: { problems: [{ filterIds: ['region'], message: 'Check Region.' }] } } })
    )
    expect(cardView({ id: 'a' }, result.current.state).state).toBe('failed')
    expect(resolveCardSnapshot({ id: 'a' }, {}, result.current.state).rows).toEqual([{ region: 'EMEA' }])
    act(() => result.current.retry())
    await act(async () => waiting[2].reject({ response: { status: 409, data: { message: 'This dashboard was republished. Reload it.' } } }))
    expect(result.current.disabled).toBe(true)
    expect(result.current.state.cards.a.result.rows[0].region).toBe('EMEA')
    expect(result.current.state.terminal).toContain('republished')
})
test('rejects a mismatched publication, cancels on departure and resets without a request or storage write', async () => {
    const { result, client, waiting, reply, unmount } = setup()
    const storage = jest.spyOn(Storage.prototype, 'setItem')
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    await reply(0, 'EMEA', { publication: 'other' })
    expect(result.current.state.cards).toEqual({})
    act(() => result.current.reset())
    await tick()
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(result.current.state.selections).toEqual({})
    expect(result.current.state.cardOverrides).toEqual({})
    expect(storage).not.toHaveBeenCalled()
    act(() => result.current.change(region, 'APAC'))
    await tick()
    unmount()
    expect(waiting[1].options.signal.aborted).toBe(true)
    storage.mockRestore()
})
test('date ranges wait for Apply, send inclusive days unchanged, and incomplete selections send nothing', async () => {
    const range = {
        id: 'dates',
        label: 'Dates',
        scope: 'dashboard',
        affectedCardIds: ['a'],
        kind: 'date-range',
        type: 'date',
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: { start: { min: '2026-01-01' }, end: { max: '2026-12-31' } }
    }
    const list = [range]
    const client = { post: jest.fn(() => new Promise(() => {})) }
    const { result } = renderHook(() => useFilteredView({ client, id: 'synthetic', publicationId: 'p', snapshot: 's', descriptors: list }))
    act(() => result.current.change(range, { start: '2026-10-01', end: null }))
    await tick()
    act(() => result.current.apply())
    expect(client.post).not.toHaveBeenCalled()
    act(() => result.current.change(range, { start: '2026-10-01', end: '2026-12-31' }))
    await tick()
    expect(client.post).not.toHaveBeenCalled()
    act(() => result.current.apply())
    expect(client.post.mock.calls[0][1].selections.dates).toEqual({ start: '2026-10-01', end: '2026-12-31' })
})
test('refresh bypasses reuse, a failed refresh retries, and unavailable uses the published snapshot', async () => {
    const { result, waiting, reply } = setup()
    act(() => result.current.refresh())
    expect(waiting[0].body.refresh).toBe(true)
    await act(async () => waiting[0].reject(Error('Synthetic failure')))
    act(() => result.current.retry())
    expect(waiting[1].body.refresh).toBe(true)
    await reply(1, '', { cards: [{ cardId: 'a', status: 'unavailable' }] })
    const base = { rows: [{ region: 'ALL' }] }
    expect(cardView({ id: 'a' }, result.current.state).state).toBe('unavailable')
    expect(resolveCardSnapshot({ id: 'a' }, base, result.current.state)).toBe(base)
})

test('returning all controls to defaults advances the displayed generation without a query', async () => {
    const { result, client, reply } = setup()
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    await reply(0, 'EMEA')
    const previous = result.current.state.appliedGeneration
    act(() => result.current.change(region, 'ALL'))
    await tick()
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(result.current.state.cards).toEqual({})
    expect(result.current.state.appliedGeneration).toBeGreaterThan(previous)
})

test('an unapplied range stays out of a later value change and does not mark cards updating', async () => {
    const range = {
        id: 'dates',
        label: 'Dates',
        scope: 'dashboard',
        affectedCardIds: ['a'],
        kind: 'date-range',
        type: 'date',
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: { start: {}, end: {} }
    }
    const list = [region, range]
    const client = { post: jest.fn(() => new Promise(() => {})) }
    const { result } = renderHook(() => useFilteredView({ client, id: 'synthetic', publicationId: 'p', snapshot: 's', descriptors: list }))
    act(() => result.current.change(range, { start: '2026-10-01', end: '2026-12-31' }))
    await tick()
    expect(client.post).not.toHaveBeenCalled()
    expect(result.current.state.pending).toEqual([])
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.post.mock.calls[0][1].selections).toEqual({ region: 'EMEA' })
    expect(result.current.state.selections.dates).toEqual({ start: '2026-10-01', end: '2026-12-31' })
})

test('a successful retry clears the previous request error', async () => {
    const { result, waiting, reply } = setup()
    act(() => result.current.change(region, 'EMEA'))
    await tick()
    await act(async () => waiting[0].reject({ response: { status: 500, data: { message: 'Could not update these cards. Try again.' } } }))
    expect(result.current.state.error).toBe('Could not update these cards. Try again.')
    act(() => result.current.retry())
    await reply(1, 'EMEA')
    expect(result.current.state.error).toBe('')
    expect(result.current.state.failed).toEqual({})
})

test('editing a range does not drop a scheduled value request', async () => {
    const range = {
        id: 'dates',
        label: 'Dates',
        scope: 'dashboard',
        affectedCardIds: ['a'],
        kind: 'date-range',
        type: 'date',
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: { start: {}, end: {} }
    }
    const client = { post: jest.fn(() => new Promise(() => {})) }
    const descriptors = [region, range]
    const { result } = renderHook(() => useFilteredView({ client, id: 'synthetic', publicationId: 'p', snapshot: 's', descriptors }))
    act(() => result.current.change(region, 'EMEA'))
    act(() => result.current.change(range, { start: '2026-10-01', end: '2026-12-31' }))
    await tick()
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.post.mock.calls[0][1].selections).toEqual({ region: 'EMEA' })
})

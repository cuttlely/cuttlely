/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import useStudioDraft from './useStudioDraft'
const definition = {
    title: 'Synthetic',
    harness: 'synthetic',
    layout: 'canvas',
    cards: [{ id: 'card', kind: 'metric', source: 'old', hash: 'h', valueField: 'amount', params: {} }]
}
const initial = { id: 'synthetic', revision: 1, definition, snapshot: { cards: [] } }
const refusal = { response: { status: 422, data: { message: 'Complete the parameter.' } } }
const tick = async (ms) =>
    act(async () => {
        jest.advanceTimersByTime(ms)
    })
beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())
it('attempts an unchanged failed draft once, resumes on the next edit and recovers repeatedly', async () => {
    const client = { put: jest.fn().mockRejectedValue(refusal) }
    const { result } = renderHook(() => useStudioDraft({ client, initial, definition, sources: [] }))
    act(() => result.current.change({ ...result.current.draft, title: 'First edit' }))
    await tick(500)
    expect(result.current.problem).toBe('Complete the parameter.')
    await tick(5000)
    expect(client.put).toHaveBeenCalledTimes(1)
    act(() => result.current.change({ ...result.current.draft, title: 'Second edit' }))
    expect(result.current.problem).toBe('')
    await tick(500)
    expect(result.current.problem).toBe('Complete the parameter.')
    expect(client.put).toHaveBeenCalledTimes(2)
    client.put.mockImplementation(async (_url, { definition }) => ({ data: { ...initial, revision: 2, definition } }))
    act(() => result.current.change({ ...result.current.draft, title: 'Valid edit' }))
    await tick(500)
    expect(client.put).toHaveBeenCalledTimes(3)
    expect(result.current.problem).toBe('')
    expect(result.current.dirty).toBe(false)
})
it('allows an explicit retry of an unchanged failed draft', async () => {
    const client = {
        put: jest
            .fn()
            .mockRejectedValueOnce(refusal)
            .mockImplementation(async (_url, { definition }) => ({ data: { ...initial, revision: 2, definition } }))
    }
    const { result } = renderHook(() => useStudioDraft({ client, initial, definition, sources: [] }))
    act(() => result.current.change({ ...definition, title: 'Edit' }))
    await tick(500)
    act(() => result.current.retry())
    await tick(500)
    expect(client.put).toHaveBeenCalledTimes(2)
    expect(result.current.dirty).toBe(false)
})

it('adopts server-resolved defaults without losing edits made while that save was in flight', () => {
    const { result } = renderHook(() => useStudioDraft({ client: {}, initial, definition, sources: [] }))
    const finishSave = result.current.adoptSaved
    act(() => result.current.change({ ...definition, title: 'Later title', cards: [{ ...definition.cards[0], note: 'Later note' }] }))
    act(() =>
        finishSave({
            ...initial,
            revision: 2,
            snapshot: null,
            definition: { ...definition, cards: [{ ...definition.cards[0], params: { region: 'APAC' } }] }
        })
    )
    expect(result.current.record.revision).toBe(2)
    expect(result.current.draft).toMatchObject({ title: 'Later title', cards: [{ note: 'Later note', params: { region: 'APAC' } }] })
    expect(result.current.dirty).toBe(true)
    expect(result.current.history.past).toHaveLength(1)
})

it('two changes in one tick each get their own undo step', () => {
    const { result } = renderHook(() => useStudioDraft({ client: {}, initial, definition, sources: [] }))
    const a = { ...definition, title: 'First edit' }
    const b = { ...definition, title: 'Second edit' }
    act(() => {
        result.current.change(a)
        result.current.change(b)
    })
    act(() => result.current.move(true))
    expect(result.current.draft).toEqual(a)
    act(() => result.current.move(true))
    expect(result.current.draft).toEqual(definition)
})

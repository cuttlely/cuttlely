/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import useStudioDraft from './useStudioDraft'
import useStagedData from './useStagedData'
import { applyStagedCard } from './paramControls'
const card = {
    id: 'card',
    kind: 'metric',
    title: 'Synthetic amount',
    scope: 'Synthetic',
    source: 'old',
    hash: 'a',
    valueField: 'amount',
    params: {},
    x: 0,
    y: 0
}
const definition = { title: 'Synthetic', harness: 'synthetic', layout: 'canvas', cards: [card] }
const initial = { id: 'synthetic', revision: 1, definition, snapshot: { cards: [] } }
const clean = { data: { ok: true, problems: [], warnings: [] } }
const required = { data: { ok: false, problems: [{ field: 'params.region', message: 'Region is required.' }], warnings: [] } }
const tick = async (ms) =>
    act(async () => {
        jest.advanceTimersByTime(ms)
    })
function setup() {
    const client = {
        post: jest.fn(async (_url, { card }) => (card.params.region ? clean : required)),
        put: jest.fn(async (_url, { definition }) => ({ data: { ...initial, revision: 2, definition } }))
    }
    const view = renderHook(() => {
        const state = useStudioDraft({ client, initial, definition, sources: [] })
        const staging = useStagedData({
            client,
            harness: state.draft.harness,
            cards: state.draft.cards,
            commit: (card, patch) =>
                state.change({ ...state.draft, cards: state.draft.cards.map((c) => (c.id === card.id ? applyStagedCard(c, patch) : c)) })
        })
        return { state, staging }
    })
    return { ...view, client }
}
beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())
it('holds an incomplete source change outside autosave, then commits the complete card as one undo entry', async () => {
    const { result, client } = setup()
    act(() => result.current.staging.stage('card', { source: 'next', hash: 'b', params: {} }))
    await tick(400)
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(result.current.staging.checks.get('card').problems[0].field).toBe('params.region')
    await tick(2000)
    expect(client.put).not.toHaveBeenCalled()
    expect(result.current.state.dirty).toBe(false)
    expect(result.current.state.problem).toBe('')
    expect(result.current.state.draft.cards[0].source).toBe('old')
    expect(result.current.staging.card(card).source).toBe('next')
    act(() => result.current.staging.stage('card', { params: { region: 'EMEA' } }))
    await tick(400)
    expect(result.current.state.draft.cards[0]).toMatchObject({ source: 'next', hash: 'b', params: { region: 'EMEA' } })
    expect(result.current.state.history.past).toHaveLength(1)
    await tick(500)
    expect(client.put).toHaveBeenCalledTimes(1)
    expect(client.put.mock.calls[0][1].definition.cards[0].params).toEqual({ region: 'EMEA' })
    expect(result.current.state.problem).toBe('')
})
it('saves title and Style edits independently and keeps them on a later data commit', async () => {
    const { result, client } = setup()
    act(() => result.current.staging.stage('card', { source: 'next', hash: 'b' }))
    await tick(400)
    act(() =>
        result.current.state.change({
            ...definition,
            cards: [{ ...card, title: 'Edited title', width: 700, formats: { amount: 'count' } }]
        })
    )
    await tick(500)
    expect(client.put).toHaveBeenCalledTimes(1)
    expect(client.put.mock.calls[0][1].definition.cards[0].source).toBe('old')
    act(() => result.current.staging.stage('card', { params: { region: 'EMEA' } }))
    await tick(400)
    expect(result.current.state.draft.cards[0]).toMatchObject({
        source: 'next',
        title: 'Edited title',
        width: 700,
        formats: { amount: 'count' }
    })
})
it('ignores an older validation response and discards without saving', async () => {
    const { result, client } = setup()
    let resolve
    client.post.mockImplementationOnce(
        () =>
            new Promise((done) => {
                resolve = done
            })
    )
    act(() => result.current.staging.stage('card', { source: 'next', params: { region: 'EMEA' } }))
    await tick(400)
    act(() => result.current.staging.stage('card', { params: {} }))
    await act(async () => resolve(clean))
    expect(result.current.state.draft.cards[0].source).toBe('old')
    await tick(400)
    act(() => result.current.staging.discard('card'))
    await tick(2000)
    expect(result.current.staging.card(card)).toEqual(card)
    expect(client.put).not.toHaveBeenCalled()
})
it('keeps 5xx and shape failures staged, retries explicitly, and permits warnings', async () => {
    const { result, client } = setup()
    client.post.mockRejectedValueOnce({ response: { status: 500 } })
    act(() => result.current.staging.stage('card', { source: 'next', params: { region: 'EMEA' } }))
    await tick(400)
    expect(result.current.staging.checks.get('card').failed).toBe(true)
    await tick(2000)
    expect(client.put).not.toHaveBeenCalled()
    client.post.mockRejectedValueOnce({ response: { status: 400, data: { message: 'Check the nested path.' } } })
    act(() => result.current.staging.retry())
    await tick(400)
    expect(result.current.staging.checks.get('card').problems[0].message).toBe('Check the nested path.')
    client.post.mockResolvedValueOnce({ data: { problems: [], warnings: [{ code: 'source_needs_retest', message: 'Needs discovery.' }] } })
    act(() => result.current.staging.retry())
    await tick(400)
    expect(result.current.state.draft.cards[0].source).toBe('next')
    expect(result.current.staging.checks.get('card').warnings).toHaveLength(1)
})
it('rebases and validates after undo and drops a removed card or a departing editor', async () => {
    const { result, client, unmount } = setup()
    act(() => result.current.state.change({ ...definition, cards: [{ ...card, title: 'Later' }] }))
    act(() => result.current.staging.stage('card', { rowsPath: 'payload.rows', valueField: 'total', params: { region: 'EMEA' } }))
    act(() => result.current.state.move(true))
    await tick(400)
    expect(client.post.mock.calls.at(-1)[1].card).toMatchObject({ title: card.title, rowsPath: 'payload.rows', valueField: 'total' })
    act(() => result.current.staging.stage('card', { source: 'another', params: {} }))
    act(() => result.current.state.change({ ...definition, cards: [] }))
    expect(result.current.staging.stagedData.size).toBe(0)
    unmount()
    await tick(2000)
    expect(client.put).not.toHaveBeenCalled()
})
it('does not submit malformed Advanced JSON or a patch reverted to committed values', async () => {
    const { result, client } = setup()
    act(() => result.current.staging.invalid('card', 'Enter a JSON parameter object.'))
    await tick(1000)
    expect(client.post).not.toHaveBeenCalled()
    act(() => result.current.staging.discard('card'))
    act(() => result.current.staging.stage('card', { valueField: 'other' }))
    act(() => result.current.staging.stage('card', { valueField: 'amount' }))
    await tick(1000)
    expect(client.post).not.toHaveBeenCalled()
    expect(client.put).not.toHaveBeenCalled()
})

it('preserves a later Appearance edit when a staged source change originally cleared formatting', async () => {
    const { result } = setup()
    act(() => result.current.state.change({ ...definition, cards: [{ ...card, formats: { amount: 'currency' } }] }))
    act(() => result.current.staging.stage('card', { source: 'next', formats: undefined, params: {} }))
    await tick(400)
    act(() =>
        result.current.state.change({
            ...result.current.state.draft,
            cards: [{ ...result.current.state.draft.cards[0], formats: { amount: 'count' } }]
        })
    )
    act(() => result.current.staging.stage('card', { params: { region: 'EMEA' } }))
    await tick(400)
    expect(result.current.state.draft.cards[0]).toMatchObject({ source: 'next', formats: { amount: 'count' } })
})

it('does not remount Advanced after a successful staged commit, and remounts on an explicit discard', async () => {
    const { result } = setup()
    act(() => result.current.staging.stage('card', { params: { region: 'EMEA' } }))
    await tick(400)
    expect(result.current.state.draft.cards[0].params).toEqual({ region: 'EMEA' })
    expect(result.current.staging.resets.get('card') || 0).toBe(0)
    act(() => result.current.staging.stage('card', { params: { region: 'APAC' } }))
    act(() => result.current.staging.discard('card', false, true))
    expect(result.current.staging.resets.get('card')).toBe(1)
})

import { createDraft, saveExisting } from './draftSave'
const original = { title: 'Risk', cards: [{ id: 'risk', source: 'renewals', x: 0 }] }
const record = { id: 'a', revision: 1, definition: original }
const draft = { ...original, title: 'Renewals' }
const changed = { ...original, cards: [{ ...original.cards[0], x: 300 }] }
const current = (definition) => ({ ...record, definition, revision: 2 })
const conflict = { response: { status: 409 } }
const save = (client) => saveExisting(client, '/a', record, draft, new AbortController().signal)
function fixture(data) {
    return { put: jest.fn().mockRejectedValue(conflict), get: jest.fn().mockResolvedValue({ data }) }
}
it('reconciles a lost response without another write', async () => {
    const client = fixture(current(draft))
    client.put.mockRejectedValueOnce(new Error('offline'))
    expect(await save(client)).toEqual({ data: current(draft) })
    expect(client.put.mock.calls[0][2]).toEqual({ timeout: 600000, signal: expect.any(AbortSignal) })
    expect(client.get.mock.calls[0][1].timeout).toBe(15000)
    expect(client.put).toHaveBeenCalledTimes(1)
})
it('retries disjoint presentation edits with the current revision only once', async () => {
    const client = fixture(current(changed))
    client.get.mockResolvedValueOnce({ data: current(changed) }).mockResolvedValue({ data: { ...current(changed), revision: 3 } })
    expect((await save(client)).conflict.revision).toBe(3)
    expect(client.put.mock.calls[1][1]).toEqual({ definition: { ...changed, title: draft.title }, revision: 2 })
    expect(client.put).toHaveBeenCalledTimes(2)
})
it.each([{ title: 'Other' }, { audience: { field: 'region' } }, { cards: [] }, { visibility: 'personal' }, { harness: 'different' }])(
    'keeps a conflict for %j',
    async (patch) => {
        const data = current({ ...original, ...patch })
        const client = fixture(data)
        expect(await save(client)).toEqual({ conflict: data })
        expect(client.put).toHaveBeenCalledTimes(1)
    }
)
it('keeps the draft during a refresh and preserves source errors', async () => {
    const client = fixture({ ...record, refreshing: true })
    expect((await save(client)).waiting.refreshing).toBe(true)
    await expect(save(fixture(record))).rejects.toBe(conflict)
    client.put.mockRejectedValueOnce({ response: { status: 422 } })
    await expect(save(client)).rejects.toMatchObject({ response: { status: 422 } })
    expect(client.get).toHaveBeenCalledTimes(1)
})
it('finds a newly created draft after a lost response without replaying POST', async () => {
    const data = { ...record, lastEditor: 'me' }
    const client = {
        post: jest.fn().mockRejectedValue(new Error('connection reset')),
        get: jest
            .fn()
            .mockResolvedValueOnce({ data: [record] })
            .mockResolvedValueOnce({ data })
    }
    const signal = new AbortController().signal
    expect(await createDraft(client, { ...original, visibility: 'team' }, [], 'me', signal)).toEqual({ data })
    expect(client.post.mock.calls[0][2]).toEqual({ timeout: 600000, signal })
    expect(client.post).toHaveBeenCalledTimes(1)
    client.get.mockResolvedValueOnce({ data: [record] })
    await expect(createDraft(client, original, [record], 'me', signal)).rejects.toThrow('Check Dashflows')
    client.get.mockResolvedValueOnce({ data: [record] }).mockResolvedValueOnce({ data })
    await expect(createDraft(client, original, [], 'someone else', signal)).rejects.toThrow('Check Dashflows')
})

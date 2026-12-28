import { dashboardReader, resolveBindings } from './discovery'

const execute = jest.fn()
jest.mock('../harnesses', () => ({
    contextFor: async () => ({ flowOptions: { workspaceId: 'synthetic-team' } }),
    loadHarness: async () => ({ executeSpecialistTool: (...args: any[]) => execute(...args) })
}))
const record = { name: 'synthetic', specialists: [] }
const item = {
    key: 'analyst:0:pin',
    name: 'pq_example',
    specialist: 'analyst',
    bindingIndex: 0,
    hash: 'a'.repeat(64),
    params: [],
    columns: [{ name: 'amount', type: 'numeric' }]
}
beforeEach(() => jest.clearAllMocks())

it('forwards the execution-owned signal in flow options and keeps it out of bridge fences', async () => {
    const controller = new AbortController()
    execute.mockResolvedValue('typed rows')
    const result = await dashboardReader({}, record)(item, {}, { signal: controller.signal, beforeCall: 'fence' })
    expect(result).toBe('typed rows')
    expect(execute.mock.calls[0][4]).toEqual({
        harness: record,
        bindingIndex: 0,
        beforeCall: 'fence',
        flowOptions: { workspaceId: 'synthetic-team', dashflowSignal: controller.signal }
    })
    expect(execute.mock.calls[0][4]).not.toHaveProperty('signal')
    await dashboardReader({}, record)(item, {})
    expect(execute.mock.calls[1][4]).toEqual({ harness: record, bindingIndex: 0, flowOptions: { workspaceId: 'synthetic-team' } })
})

it('keeps signal and column discovery together without changing the tested pin', async () => {
    const signal = new AbortController().signal
    const mod = { sourceFor: () => ({ pin: 'synthetic-pin' }), discoverColumns: jest.fn(() => item.columns) }
    execute.mockImplementationOnce(async (...args: any[]) => {
        args[4].flowOptions.captureDashflowColumns(item.columns)
        return { rows: [] }
    })
    await dashboardReader(mod, record)({ ...item, columns: [] }, {}, { signal })
    expect(execute.mock.calls[0][4].flowOptions.dashflowSignal).toBe(signal)
    expect(mod.discoverColumns).toHaveBeenCalledWith({ rows: [] }, 'synthetic-pin', { hash: item.hash, params: {} }, item.columns)
})

it('params-only discovery checks hashes and arguments but cannot invoke the reader', async () => {
    const mod = { checkSourceArguments: jest.fn(), DashFlowError: Error },
        read = jest.fn()
    const legacy = { ...item, columns: [] }
    const definition = { cards: [{ source: item.key, hash: item.hash, params: {} }] }
    expect(await resolveBindings(mod, record, definition, [legacy], read, { skipColumnDiscovery: true })).toEqual([legacy])
    expect(mod.checkSourceArguments).toHaveBeenCalledWith(legacy, {})
    expect(read).not.toHaveBeenCalled()
    await expect(
        resolveBindings(mod, record, { cards: [{ ...definition.cards[0], hash: 'changed' }] }, [legacy], read, {
            skipColumnDiscovery: true
        })
    ).rejects.toThrow('tested source changed')
})

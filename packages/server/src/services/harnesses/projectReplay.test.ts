import service, { harnessCanvasLookup, runAdmissionHooks, setHarnessModuleLoader } from './index'
import { replayHarnessQuestion } from '../flow-check/harness'

jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ nodesPool: { componentNodes: {} }, AppDataSource: {} })
}))
jest.mock('../etl', () => ({ orgIdForWorkspace: async () => null }))
jest.mock('../usage', () => ({ recordCompletedRun: async () => undefined }))
jest.mock('../../utils/runtimeAvailability', () => ({ assertSelectedHarnessAvailable: jest.fn(), assertFlowRuntimeAvailable: jest.fn() }))
jest.mock('../../metrics/tracing', () => ({ openHarnessRunTrace: () => ({ event: jest.fn(), finish: jest.fn(), fail: jest.fn() }) }))

const flow = { id: '10000000-0000-4000-9000-000000000000', name: 'Example', workspaceId: 'synthetic' }
const flowData = '{"nodes":[{"id":"draft"}],"edges":[]}'
const caller = { via: 'api_key' as const, apiKeyId: 'checker', harnesses: [flow.name], harnessIds: { Example: flow.id } }
const draft = {
    name: flow.name,
    chatflowId: flow.id,
    workspaceId: flow.workspaceId,
    tryId: 'temporary',
    tryOwner: 'api:checker',
    chief: {},
    specialists: []
}
const run = jest.fn()
const confirm = jest.fn()
const lookup = jest.fn()
const compile = jest.fn()
const input = () => ({
    flow,
    flowData,
    question: 'Example?',
    signal: new AbortController(),
    caller,
    tryOwner: 'api:checker',
    recheckFirstDraft: confirm
})

beforeEach(() => {
    confirm.mockReset().mockResolvedValue(undefined)
    run.mockReset().mockResolvedValue({ text: 'Synthetic reply' })
    lookup.mockReset().mockReturnValue(null)
    compile.mockReset().mockReturnValue({ ...draft })
    setHarnessModuleLoader(async (file) => {
        if (file === 'store.mjs') return { getHarness: lookup, listHarnessNames: () => [], listHarnesses: () => [draft] }
        if (file === 'record-files.mjs') return { recordExists: () => false }
        if (file === 'sync-from-flow.mjs') return { rosterForCanvasRun: compile }
        if (file === 'history.mjs') return { chatBelongsToOtherCaller: () => false }
        if (file === 'run.mjs') return { runHarness: run, configureHarnessRuntime: () => undefined }
        if (file === 'profile.mjs') return { setAsideOutdatedConfigs: () => [] }
        if (file === 'gateway.mjs') return { holdGatewayHealth: () => () => undefined, startGateway: async () => null }
        if (file === 'cleanup.mjs') return { sweepOrphanHarnessProfiles: async () => null }
        throw new Error('Unexpected module: ' + file)
    })
})
afterEach(() => {
    jest.restoreAllMocks()
    setHarnessModuleLoader(null)
    runAdmissionHooks.beforeDispatch = null
})
it('uses only a verified first draft, isolated try owner and explicit replay without a prior roster', async () => {
    await expect(replayHarnessQuestion(input())).resolves.toMatchObject({ text: 'Synthetic reply' })
    expect(compile).toHaveBeenCalledWith(expect.objectContaining({ flowData, chatflowId: flow.id, workspaceId: flow.workspaceId }), {
        published: false,
        tryOwner: 'api:checker'
    })
    expect(run).toHaveBeenCalledWith(
        expect.objectContaining({
            record: draft,
            replay: true,
            flowOptions: expect.objectContaining({ expectedHarnessChatflowId: flow.id, workspaceId: flow.workspaceId })
        })
    )
    expect(confirm.mock.calls.length).toBeGreaterThanOrEqual(3)
})
it('never admits a first run via ordinary replay, request flags or a regular caller', async () => {
    await expect(replayHarnessQuestion({ ...input(), recheckFirstDraft: undefined })).rejects.toMatchObject({ statusCode: 404 })
    await expect(
        service.startRun(
            flow.name,
            { question: 'Example?', firstPublication: true, recheckFirstDraft: true },
            { caller, workspaceId: flow.workspaceId, replay: true, record: draft, expectedChatflowId: flow.id }
        )
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(replayHarnessQuestion({ ...input(), caller: { via: 'session' } })).rejects.toMatchObject({ statusCode: 404 })
    expect(run).not.toHaveBeenCalled()
    expect(compile).not.toHaveBeenCalled()
})
it('refuses prior rosters, revoked access and a changed grant before loading the graph', async () => {
    lookup.mockReturnValueOnce({ ...draft, workspaceId: 'another' })
    await expect(replayHarnessQuestion(input())).rejects.toMatchObject({ statusCode: 404 })
    confirm.mockRejectedValueOnce(new Error('revoked'))
    await expect(replayHarnessQuestion(input())).rejects.toThrow('revoked')
    await expect(replayHarnessQuestion({ ...input(), caller: { ...caller, harnessIds: { Example: 'other' } } })).rejects.toMatchObject({
        statusCode: 404
    })
    expect(compile).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
})
it('rechecks the initial authority and roster after admission, before native dispatch', async () => {
    runAdmissionHooks.beforeDispatch = async () => {
        lookup.mockReturnValue({ ...draft })
    }
    await expect(replayHarnessQuestion(input())).rejects.toThrow()
    expect(compile).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
})
it.each([{ tryOwner: 'user:other' }, { tryId: '' }, { chatflowId: 'other' }, { workspaceId: 'other' }, { name: 'other' }])(
    'rejects an unowned roster %p',
    async (change) => {
        compile.mockReturnValue({ ...draft, ...change })
        await expect(replayHarnessQuestion(input())).rejects.toMatchObject({ statusCode: 404 })
        expect(run).not.toHaveBeenCalled()
    }
)

it('keeps staged rosters hidden until the database confirms the first publication', async () => {
    const canvas = jest
        .spyOn(harnessCanvasLookup, 'find')
        .mockResolvedValue({ state: 'present', workspaceId: flow.workspaceId, type: 'HARNESS', cliUnpublished: true })
    lookup.mockReturnValue(draft)
    await expect(service.getHarness(flow.name, flow.workspaceId)).rejects.toMatchObject({ statusCode: 404 })
    await expect(service.listHarnesses(flow.workspaceId)).resolves.toEqual([])
    await expect(service.saveHarness({ ...draft }, flow.workspaceId)).rejects.toMatchObject({ statusCode: 404 })
    await expect(
        service.assertRunRequest(flow.name, { question: 'Example?' }, flow.workspaceId, caller, { expectedChatflowId: flow.id })
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(
        service.assertRunRequest(flow.name, { question: 'Example?' }, flow.workspaceId, { via: 'session' }, { canvasRecord: draft })
    ).rejects.toMatchObject({ statusCode: 404 })
    canvas.mockResolvedValue({ state: 'unknown' })
    await expect(service.getHarness(flow.name, flow.workspaceId)).rejects.toMatchObject({ statusCode: 503 })
    canvas.mockResolvedValue({ state: 'present', workspaceId: flow.workspaceId, type: 'HARNESS', cliUnpublished: false })
    await expect(service.getHarness(flow.name, flow.workspaceId)).resolves.toEqual(draft)
    expect(run).not.toHaveBeenCalled()
})

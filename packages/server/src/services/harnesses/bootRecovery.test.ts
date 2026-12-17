const mockFindOne = jest.fn()
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ AppDataSource: { getRepository: () => ({ findOne: mockFindOne }) }, nodesPool: {} })
}))

import { recompileOutdatedHarnessProfiles, setHarnessModuleLoader } from './index'

describe('bundled external queue after loss of a published profile', () => {
    const name = 'finance'
    const workspaceId = 'b0a22b20-0272-4785-9dfd-e41dbe0cefb4'
    const chatflowId = '5895486e-550b-48e7-98b9-8263815470dd'
    const createdAt = '2024-01-01T00:00:00.000Z'
    const chief = { model: { nodeName: 'chatXAI', credential: 'fixture' } }
    const specialists = [{ name: 'assistant', modules: [] }]
    const saved = { name, workspaceId, chatflowId, createdAt, updatedAt: createdAt, chief, specialists }
    const getHarness = jest.fn()
    const compile = jest.fn()
    const rosterFromFlow = jest.fn()
    let priorEngine: string | undefined
    let priorDefault: string | undefined
    let priorBundled: string | undefined

    beforeEach(() => {
        priorDefault = process.env.CUTTLELY_AGENT_ENGINE_DEFAULT
        priorBundled = process.env.CUTTLELY_BUNDLED_TEAMS
        delete process.env.CUTTLELY_AGENT_ENGINE_DEFAULT
        delete process.env.CUTTLELY_BUNDLED_TEAMS
        priorEngine = process.env.CUTTLELY_NATIVE_PRIME_TEAMS
        delete process.env.CUTTLELY_NATIVE_PRIME_TEAMS
        mockFindOne.mockReset().mockResolvedValue({ flowData: 'published' })
        getHarness.mockReset().mockReturnValue(saved)
        compile.mockReset().mockReturnValue([])
        rosterFromFlow.mockReset().mockReturnValue({ chief, specialists })
        setHarnessModuleLoader(async (file: string) => {
            if (file === 'store.mjs') return { getHarness, listHarnessNames: () => [name] }
            if (file === 'profile.mjs') return { needsPublishedProfileRecovery: () => true, recompileOutdatedProfiles: compile }
            if (file === 'sync-from-flow.mjs')
                return { harnessCanvasIsPlaceholder: (graph: string) => graph === 'placeholder', rosterFromFlow }
            throw new Error(file)
        })
    })

    afterEach(() => {
        if (priorDefault === undefined) delete process.env.CUTTLELY_AGENT_ENGINE_DEFAULT
        else process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = priorDefault
        if (priorBundled === undefined) delete process.env.CUTTLELY_BUNDLED_TEAMS
        else process.env.CUTTLELY_BUNDLED_TEAMS = priorBundled
        if (priorEngine === undefined) delete process.env.CUTTLELY_NATIVE_PRIME_TEAMS
        else process.env.CUTTLELY_NATIVE_PRIME_TEAMS = priorEngine
        setHarnessModuleLoader(null)
    })

    test('validates the exact saved published workspace, canvas, chief and specialists', async () => {
        await recompileOutdatedHarnessProfiles()
        expect(mockFindOne.mock.calls[0][0].where).toEqual({ id: chatflowId, workspaceId, name, type: 'HARNESS', cliUnpublished: false })
        expect(compile).toHaveBeenCalledWith([saved], expect.objectContaining({ recoverMissing: true }))
    })

    test('materializes a private named Live roster without using its unpublished draft', async () => {
        mockFindOne.mockResolvedValue({ deployed: false, isPublic: false, flowData: 'published', draftFlowData: 'other' })
        await recompileOutdatedHarnessProfiles()
        expect(rosterFromFlow).toHaveBeenCalledWith(expect.objectContaining({ flowData: 'published' }), { inheritSavedFields: false })
        expect(compile).toHaveBeenCalledWith([saved], expect.objectContaining({ recoverMissing: true }))
    })

    test.each(['missing', 'draft only', 'changed specialist grant', 'changed chief credential'])(
        'holds missing materialization for %s',
        async (state) => {
            if (state === 'missing') mockFindOne.mockResolvedValue(null)
            if (state === 'draft only')
                mockFindOne.mockResolvedValue({ deployed: true, flowData: 'placeholder', draftFlowData: 'published' })
            if (state === 'changed specialist grant')
                rosterFromFlow.mockReturnValue({ chief, specialists: [{ ...specialists[0], fileAccess: true }] })
            if (state === 'changed chief credential')
                rosterFromFlow.mockReturnValue({ chief: { model: { ...chief.model, credential: 'other' } }, specialists })
            await recompileOutdatedHarnessProfiles()
            expect(compile).toHaveBeenCalledWith([saved], expect.objectContaining({ recoverMissing: false }))
        }
    )

    test('does not use an earlier match after the owner generation changes', async () => {
        getHarness.mockReturnValueOnce(saved).mockReturnValue({ ...saved, createdAt: '2024-01-02T00:00:00.000Z' })
        await recompileOutdatedHarnessProfiles()
        expect(compile).not.toHaveBeenCalled()
    })

    test.each(['native canary', 'bundled canary'])('registers published profiles on the gateway during a %s rollout', async (rollout) => {
        if (rollout === 'native canary') process.env.CUTTLELY_NATIVE_PRIME_TEAMS = name
        else {
            process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = 'native'
            process.env.CUTTLELY_BUNDLED_TEAMS = 'other'
        }
        await recompileOutdatedHarnessProfiles()
        expect(compile).toHaveBeenCalledWith([saved], expect.objectContaining({ recoverMissing: true }))
    })

    test('a fully native installation uses the existing boot sweep', async () => {
        process.env.CUTTLELY_AGENT_ENGINE_DEFAULT = 'native'
        await recompileOutdatedHarnessProfiles()
        expect(mockFindOne).not.toHaveBeenCalled()
        expect(compile).toHaveBeenCalledWith([saved], { log: expect.anything() })
    })
})

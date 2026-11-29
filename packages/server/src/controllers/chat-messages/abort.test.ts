const legacyAbort = jest.fn()
const cancelOwnedPublishedTurn = jest.fn()
const findOne = jest.fn()

jest.mock('../../services/harnesses', () => ({ loadHarness: async () => ({ cancelOwnedPublishedTurn }) }))
jest.mock('../../services/harnesses/apiAccess', () => ({ callerApiKeyId: () => '' }))
jest.mock('../../services/chat-messages', () => ({
    __esModule: true,
    default: { abortChatMessage: (...args: unknown[]) => legacyAbort(...args) }
}))
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ AppDataSource: { getRepository: () => ({ findOne }) } })
}))

import controller from './index'

describe('explicit chat abort dispatch', () => {
    const previous = process.env.CUTTLELY_HARNESS_QUEUE
    beforeEach(() => {
        jest.clearAllMocks()
        process.env.CUTTLELY_HARNESS_QUEUE = 'external'
        findOne.mockResolvedValue({ id: 'canvas', name: 'sample', type: 'CHATFLOW', createdDate: new Date(1), updatedDate: new Date(8) })
    })
    afterEach(() => {
        if (previous === undefined) delete process.env.CUTTLELY_HARNESS_QUEUE
        else process.env.CUTTLELY_HARNESS_QUEUE = previous
    })
    async function abort() {
        const next = jest.fn()
        const res = { json: jest.fn() }
        await controller.abortChatMessage(
            { params: { chatflowid: 'canvas', chatid: 'chat' }, user: { id: 'owner', activeWorkspaceId: 'workspace' } } as any,
            res as any,
            next
        )
        return { next, res }
    }
    it.each([true, false])('keeps a matched or foreign native turn off the unscoped local/Redis path (%p)', async (outcome) => {
        cancelOwnedPublishedTurn.mockReturnValue(outcome)
        const { next, res } = await abort()
        expect(next).not.toHaveBeenCalled()
        expect(cancelOwnedPublishedTurn).toHaveBeenCalledWith(
            { id: 'canvas', name: 'sample', type: 'CHATFLOW', revision: '1/8' },
            'chat',
            'workspace',
            { via: 'session', tryOwner: 'user:owner' }
        )
        expect(legacyAbort).not.toHaveBeenCalled()
        expect(res.json).toHaveBeenCalledWith({ status: 200, message: 'Chat message aborted' })
    })
    it('preserves the local or Redis abort for an ordinary flow with no matching native queue job', async () => {
        cancelOwnedPublishedTurn.mockReturnValue(null)
        await abort()
        expect(legacyAbort).toHaveBeenCalledWith('chat', 'canvas')
    })
    it('keeps inline and Try cancellation independent of external queue storage', async () => {
        process.env.CUTTLELY_HARNESS_QUEUE = 'inline'
        await abort()
        expect(findOne).not.toHaveBeenCalled()
        expect(cancelOwnedPublishedTurn).not.toHaveBeenCalled()
        expect(legacyAbort).toHaveBeenCalledWith('chat', 'canvas')
    })
    it('does not resolve queue or unscoped cancellation outside the authenticated workspace', async () => {
        findOne.mockResolvedValue(null)
        const { next } = await abort()
        expect(next.mock.calls[0][0].statusCode).toBe(404)
        expect(cancelOwnedPublishedTurn).not.toHaveBeenCalled()
        expect(legacyAbort).not.toHaveBeenCalled()
    })
})

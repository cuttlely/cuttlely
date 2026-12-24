const row: any = {
    id: '11111111-1111-4111-8111-111111111111',
    workspaceId: 'workspace-1',
    type: 'HARNESS',
    chatbotConfig: JSON.stringify({ theme: 'light' }),
    updatedDate: new Date('2026-12-22T00:00:00.000Z')
}

const repo = {
    findOneBy: jest.fn(async () => row),
    save: jest.fn(async (value: any) => {
        value.updatedDate = new Date(value.updatedDate.getTime() + 1000)
        return value
    })
}

jest.mock('../flow-drafts', () => ({
    withChatflowLock: async (_id: string, fn: (manager: any) => Promise<unknown>) => fn({ getRepository: () => repo })
}))

jest.mock('../credentials', () => ({
    __esModule: true,
    default: { assertCredentialInWorkspace: jest.fn(async () => undefined) }
}))

jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({
        nodesPool: { componentNodes: {} },
        AppDataSource: { getRepository: () => repo }
    })
}))

const invokeModel = jest.fn(async () => ({ text: '{"ok":true}' }))
jest.mock('../dashflows/proposal', () => ({
    checkedModel: jest.fn(async () => ({ nodeName: 'chatModel', modelName: 'small-model', credential: 'credential-1' }))
}))
jest.mock('../harnesses', () => ({
    loadHarness: async () => ({
        dashStore: () => ({
            designerSettings: async (workspace: string) =>
                workspace === 'workspace-1'
                    ? { queryLabModel: { provider: 'chatOpenAI', model: 'small-model', credentialId: 'only-in-admin', temperature: 0 } }
                    : {}
        })
    }),
    contextFor: jest.fn(async () => ({ componentNodes: { chatModel: { category: 'Chat Models' } }, flowOptions: {} }))
}))
jest.mock('../builder/model', () => ({ ...jest.requireActual('../builder/model'), chatModelInvokeWithOptions: invokeModel }))
jest.mock('./contracts', () => ({ resetQueryLabFeatureActivation: jest.fn(async () => undefined) }))

import { disableTransferredQueryLab, preserveStoredQueryLab, updateQueryLabConfig, validateQueryLabModel } from './config'
import { parseSettings, queryLabVisible } from './validation'

describe('Query Lab configuration', () => {
    beforeEach(() => {
        row.chatbotConfig = JSON.stringify({ theme: 'light' })
        row.updatedDate = new Date('2026-12-22T00:00:00.000Z')
        jest.clearAllMocks()
    })

    it('creates disabled settings and keeps unrelated configuration', async () => {
        const result = await updateQueryLabConfig(row.id, row.workspaceId, {
            action: 'set',
            enabled: false,
            expectedConfigRevision: null,
            expectedChatflowUpdatedDate: row.updatedDate.toISOString()
        })
        expect(result.settings).toMatchObject({ version: 1, enabled: false, revision: 1 })
        expect(JSON.parse(row.chatbotConfig).theme).toBe('light')
    })

    it('disables without clearing the saved model reference', async () => {
        const llm = { provider: 'chatOpenAI', model: 'small-model', credentialId: 'credential-1', temperature: 0 }
        row.chatbotConfig = JSON.stringify({ queryLab: { version: 1, enabled: true, revision: 2, llm } })
        const result = await updateQueryLabConfig(row.id, row.workspaceId, {
            action: 'disable',
            expectedConfigRevision: 2,
            expectedChatflowUpdatedDate: row.updatedDate.toISOString()
        })
        expect(result.settings).toEqual({ version: 1, enabled: false, revision: 3, llm })
    })

    it('stores a workspace choice without credentials and refuses ambiguous modes', async () => {
        const body = {
            action: 'set',
            enabled: true,
            workspaceModel: true,
            expectedConfigRevision: null,
            expectedChatflowUpdatedDate: row.updatedDate.toISOString()
        }
        await expect(updateQueryLabConfig(row.id, row.workspaceId, { ...body, catalogOnly: true })).rejects.toMatchObject({
            statusCode: 422
        })
        await expect(updateQueryLabConfig(row.id, 'empty', body)).rejects.toMatchObject({ statusCode: 422 })
        const { settings } = await updateQueryLabConfig(row.id, row.workspaceId, body)
        expect(settings).toEqual({ version: 1, enabled: true, revision: 1, workspaceModel: true })
        expect(row.chatbotConfig).not.toContain('only-in-admin')
        expect(queryLabVisible('HARNESS', parseSettings(row.chatbotConfig))).toBe(true)
    })
    it('opts into catalog access without authorizing a model or accepting mixed settings', async () => {
        const body = {
            action: 'set',
            enabled: true,
            catalogOnly: true,
            expectedConfigRevision: null,
            expectedChatflowUpdatedDate: row.updatedDate.toISOString()
        }
        await expect(
            updateQueryLabConfig(row.id, row.workspaceId, {
                ...body,
                llm: { provider: 'chatOpenAI', model: 'small', credentialId: 'id', temperature: 0 }
            })
        ).rejects.toMatchObject({ statusCode: 422 })
        const { settings } = await updateQueryLabConfig(row.id, row.workspaceId, body)
        expect(settings).toEqual({ version: 1, revision: 1, enabled: true, catalogOnly: true })
        expect(JSON.parse(row.chatbotConfig).queryLab).toEqual(settings)
    })
    it('refuses an incomplete enable without changing stored settings', async () => {
        const before = JSON.stringify({ theme: 'dark', queryLab: { version: 1, enabled: false, revision: 4 } })
        row.chatbotConfig = before
        await expect(
            updateQueryLabConfig(row.id, row.workspaceId, {
                action: 'set',
                enabled: true,
                expectedConfigRevision: 4,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_CONFIG_INCOMPLETE' })
        expect(row.chatbotConfig).toBe(before)
        expect(repo.save).not.toHaveBeenCalled()
    })

    it('clears only the Query Lab member', async () => {
        row.chatbotConfig = JSON.stringify({ theme: 'dark', queryLab: { version: 1, enabled: false, revision: 1 } })
        const result = await updateQueryLabConfig(row.id, row.workspaceId, {
            action: 'clear',
            expectedConfigRevision: 1,
            expectedChatflowUpdatedDate: row.updatedDate.toISOString()
        })
        expect(result.settings).toBeNull()
        expect(JSON.parse(row.chatbotConfig)).toEqual({ theme: 'dark' })
    })

    it('refuses a stale configuration revision without writing', async () => {
        row.chatbotConfig = JSON.stringify({ queryLab: { version: 1, enabled: false, revision: 3 } })
        await expect(
            updateQueryLabConfig(row.id, row.workspaceId, {
                action: 'disable',
                expectedConfigRevision: 2,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CONFIG_CHANGED' })
        expect(repo.save).not.toHaveBeenCalled()
    })

    it('protects the dedicated member from whole-configuration writers', () => {
        const saved = JSON.stringify({ theme: 'light', queryLab: { version: 1, enabled: false, revision: 4 } })
        expect(JSON.parse(preserveStoredQueryLab(saved, JSON.stringify({ theme: 'dark' })) || '{}')).toEqual({
            theme: 'dark',
            queryLab: { version: 1, enabled: false, revision: 4 }
        })
        expect(() => preserveStoredQueryLab(saved, JSON.stringify({ queryLab: null }))).toThrow('Use the Query Lab settings panel')
    })

    it('keeps absent settings behavior unchanged', () => {
        expect(parseSettings(JSON.stringify({ theme: 'light' }))).toBeNull()
        expect(queryLabVisible('HARNESS', null)).toBe(false)
    })

    it('disables transferred settings and removes the model credential reference', () => {
        const text = disableTransferredQueryLab(
            JSON.stringify({
                queryLab: {
                    version: 1,
                    enabled: true,
                    revision: 8,
                    llm: { provider: 'chatOpenAI', model: 'small-model', credentialId: 'credential-private', temperature: 0 }
                }
            })
        )
        expect(JSON.parse(text).queryLab).toEqual({ version: 1, enabled: false, revision: 1 })
        expect(text).not.toContain('credential-private')
    })

    it('performs a bounded model call and reports success', async () => {
        const llm = { provider: 'chatOpenAI', model: 'small-model', credentialId: 'credential-1', temperature: 0 }
        await expect(
            validateQueryLabModel(row.id, row.workspaceId, {
                llm,
                expectedConfigRevision: null,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).resolves.toEqual({ ok: true })
        expect(invokeModel).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'chatModel', credential: 'credential-1' }),
            expect.any(Object),
            expect.any(Object),
            expect.any(Array),
            { timeoutMs: 10_000, maxOutputTokens: 32, disableRetries: true, requireBoundedCapability: true }
        )
    })

    it('rejects excluded providers in both config save and model test', async () => {
        for (const provider of ['chatTogetherAI', 'chatCohere', 'chatFireworks', 'chatMistralAI']) {
            await expect(
                updateQueryLabConfig(row.id, row.workspaceId, {
                    action: 'set',
                    enabled: true,
                    llm: { provider, model: 'test-model', credentialId: 'cred-1', temperature: 0 },
                    expectedConfigRevision: null,
                    expectedChatflowUpdatedDate: row.updatedDate.toISOString()
                })
            ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })

            await expect(
                validateQueryLabModel(row.id, row.workspaceId, {
                    llm: { provider, model: 'test-model', credentialId: 'cred-1', temperature: 0 },
                    expectedConfigRevision: null,
                    expectedChatflowUpdatedDate: row.updatedDate.toISOString()
                })
            ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
        }
    })

    it('rejects non-zero temperature for fixed-temperature models in both config save and model test', async () => {
        await expect(
            updateQueryLabConfig(row.id, row.workspaceId, {
                action: 'set',
                enabled: true,
                llm: { provider: 'chatOpenAI', model: 'gpt-5', credentialId: 'cred-1', temperature: 0.7 },
                expectedConfigRevision: null,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })

        await expect(
            validateQueryLabModel(row.id, row.workspaceId, {
                llm: { provider: 'chatOpenAI', model: 'gpt-5', credentialId: 'cred-1', temperature: 0.7 },
                expectedConfigRevision: null,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
    })

    it('rejects non-zero temperature for Claude Opus 4.7+ models without sampling params', async () => {
        await expect(
            updateQueryLabConfig(row.id, row.workspaceId, {
                action: 'set',
                enabled: true,
                llm: { provider: 'chatAnthropic', model: 'claude-opus-4-7', credentialId: 'cred-1', temperature: 1 },
                expectedConfigRevision: null,
                expectedChatflowUpdatedDate: row.updatedDate.toISOString()
            })
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_MODEL_UNSUPPORTED' })
    })
})

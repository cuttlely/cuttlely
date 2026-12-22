import { ChatFlow } from '../../database/entities/ChatFlow'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { withChatflowLock } from '../flow-drafts'
import { QueryLabError, QueryLabLlm, QueryLabSettingsV1 } from './types'
import { assertExactRequest, parseSettings, validateConfigRequest, validateLlm } from './validation'

function iso(value: Date | string): string {
    return new Date(value).toISOString()
}

function parseConfig(value: unknown): Record<string, unknown> {
    if (!value) return {}
    try {
        const parsed = typeof value === 'string' ? JSON.parse(value) : value
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...parsed } : {}
    } catch {
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'The harness configuration could not be read. Reload it and try again.')
    }
}

async function assertModelCapability(llm: QueryLabLlm, workspaceId: string): Promise<void> {
    try {
        const { checkedModel } = await import('../dashflows/proposal')
        await checkedModel({ nodeName: llm.provider, modelName: llm.model, credential: llm.credentialId }, workspaceId)
    } catch {
        throw new QueryLabError(422, 'QL_MODEL_UNSUPPORTED', 'This credential is not compatible with the selected chat model.')
    }
}

export async function updateQueryLabConfig(chatflowId: string, workspaceId: string, body: unknown) {
    const request = validateConfigRequest(body)
    if (request.action === 'set' && request.llm) await assertModelCapability(request.llm, workspaceId)
    return withChatflowLock(chatflowId, async (manager) => {
        const repo = manager.getRepository(ChatFlow)
        const flow = await repo.findOneBy({ id: chatflowId, workspaceId })
        if (!flow || flow.type !== 'HARNESS') throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.')
        const current = parseSettings(flow.chatbotConfig)
        if (
            (current?.revision || null) !== request.expectedConfigRevision ||
            iso(flow.updatedDate) !== iso(request.expectedChatflowUpdatedDate)
        ) {
            throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Query Lab settings changed in another editor. Reload them and try again.')
        }
        const config = parseConfig(flow.chatbotConfig)
        let settings: QueryLabSettingsV1 | null
        if (request.action === 'clear') {
            delete config.queryLab
            settings = null
        } else if (request.action === 'disable') {
            if (!current)
                throw new QueryLabError(
                    409,
                    'QL_CONFIG_CHANGED',
                    'Query Lab settings changed in another editor. Reload them and try again.'
                )
            settings = { ...current, enabled: false, revision: current.revision + 1 }
            config.queryLab = settings
        } else {
            const next = request as Extract<typeof request, { action: 'set' }>
            settings = {
                version: 1,
                enabled: next.enabled,
                ...(next.llm ? { llm: next.llm } : {}),
                revision: (current?.revision || 0) + 1
            }
            config.queryLab = settings
        }
        flow.chatbotConfig = JSON.stringify(config)
        const saved = await repo.save(flow)
        return { settings, chatflowUpdatedDate: iso(saved.updatedDate) }
    })
}

export async function validateQueryLabModel(chatflowId: string, workspaceId: string, body: unknown): Promise<{ ok: true }> {
    const value = assertExactRequest(body, ['llm', 'expectedConfigRevision', 'expectedChatflowUpdatedDate'])
    const llm = validateLlm(value.llm)
    const flow = await getRunningExpressApp().AppDataSource.getRepository(ChatFlow).findOneBy({ id: chatflowId, workspaceId })
    if (!flow || flow.type !== 'HARNESS') throw new QueryLabError(404, 'QL_NOT_FOUND', 'Harness not found.')
    const current = parseSettings(flow.chatbotConfig)
    if (typeof value.expectedChatflowUpdatedDate !== 'string' || !value.expectedChatflowUpdatedDate) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab flow token is required.')
    }
    if ((current?.revision || null) !== value.expectedConfigRevision || iso(flow.updatedDate) !== iso(value.expectedChatflowUpdatedDate)) {
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Query Lab settings changed. Reload and try again.')
    }
    await assertModelCapability(llm, workspaceId)
    throw new QueryLabError(501, 'QL_FEATURE_STAGE', 'Model calls are not available in this Query Lab stage.')
}

export function preserveStoredQueryLab(existingConfig: unknown, incomingConfig: unknown): string | undefined {
    if (incomingConfig === undefined) return undefined
    const existing = parseConfig(existingConfig)
    const incoming = parseConfig(incomingConfig)
    const attempted = Object.prototype.hasOwnProperty.call(incoming, 'queryLab')
    if (attempted && JSON.stringify(incoming.queryLab) !== JSON.stringify(existing.queryLab)) {
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Use the Query Lab settings panel to change Query Lab configuration.')
    }
    if (Object.prototype.hasOwnProperty.call(existing, 'queryLab')) incoming.queryLab = existing.queryLab
    else delete incoming.queryLab
    return JSON.stringify(incoming)
}

export function disableTransferredQueryLab(chatbotConfig: string): string {
    const config = parseConfig(chatbotConfig)
    if (config.queryLab && typeof config.queryLab === 'object') {
        config.queryLab = { version: 1, enabled: false, revision: 1 }
    }
    return JSON.stringify(config)
}

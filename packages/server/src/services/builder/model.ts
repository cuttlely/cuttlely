import { Ask, ChatMessage } from './core'
import { BuildingModel, PartDefinition } from './recipe'

const FLOWISE_CREDENTIAL_ID = 'FLOWISE_CREDENTIAL_ID'

export const modelCredential = (chatModel: BuildingModel): string | undefined =>
    chatModel.credential || chatModel.inputs?.[FLOWISE_CREDENTIAL_ID] || undefined

const replyText = (content: unknown): string => {
    if (typeof content === 'string') return content
    if (Array.isArray(content))
        return content.map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '')).join('')
    return ''
}

export type ChatModelOutputCapKey = 'maxTokens' | 'maxTokensToSample' | 'maxOutputTokens' | 'max_tokens_to_sample'

export interface BoundedChatModelCapability {
    maxOutputInputKey: ChatModelOutputCapKey
}

/**
 * Verified registered Chat Model adapters whose node init() enforces an output-token cap
 * and whose LangChain/provider clients support single-attempt retry suppression.
 * Adapters whose init() ignores output-token inputs (chatTogetherAI, chatCohere, chatFireworks)
 * or whose LangChain adapter does not forward AbortSignal to its SDK transport (chatMistralAI)
 * are intentionally excluded until their adapters enforce both bounds and cancellation.
 */
export const BOUNDED_CHAT_MODEL_CAPABILITIES: Readonly<Record<string, BoundedChatModelCapability>> = Object.freeze({
    chatOpenAI: { maxOutputInputKey: 'maxTokens' },
    azureChatOpenAI: { maxOutputInputKey: 'maxTokens' },
    chatOpenAICustom: { maxOutputInputKey: 'maxTokens' },
    chatXAI: { maxOutputInputKey: 'maxTokens' },
    chatDeepseek: { maxOutputInputKey: 'maxTokens' },
    chatPerplexity: { maxOutputInputKey: 'maxTokens' },
    chatGroq: { maxOutputInputKey: 'maxTokens' },
    chatAnthropic: { maxOutputInputKey: 'maxTokensToSample' },
    chatGoogleGenerativeAI: { maxOutputInputKey: 'maxOutputTokens' },
    awsChatBedrock: { maxOutputInputKey: 'max_tokens_to_sample' }
})

export function disableModelRetries(model: unknown, seen: Set<unknown> = new Set()): void {
    if (!model || typeof model !== 'object' || seen.has(model)) return
    seen.add(model)
    const obj = model as Record<string, any>

    if ('maxRetries' in obj) {
        obj.maxRetries = 0
    }
    if (obj.caller && typeof obj.caller === 'object') {
        const CallerCtor = obj.caller.constructor
        if (typeof CallerCtor === 'function' && CallerCtor !== Object) {
            try {
                obj.caller = new CallerCtor({ maxRetries: 0 })
            } catch {
                obj.caller.maxRetries = 0
            }
        } else {
            obj.caller.maxRetries = 0
        }
    }
    if (obj.clientConfig && typeof obj.clientConfig === 'object') {
        obj.clientConfig = { ...obj.clientConfig, maxRetries: 0 }
    }
    if (obj.clientOptions && typeof obj.clientOptions === 'object') {
        obj.clientOptions = { ...obj.clientOptions, maxRetries: 0 }
    }
    if (obj.client && typeof obj.client === 'object') {
        if ('maxRetries' in obj.client) obj.client.maxRetries = 0
        if (obj.client.config && typeof obj.client.config === 'object' && 'maxAttempts' in obj.client.config) {
            obj.client.config.maxAttempts = () => Promise.resolve(1)
        }
    }
    for (const sub of ['completions', 'responses']) {
        if (obj[sub] && typeof obj[sub] === 'object') {
            disableModelRetries(obj[sub], seen)
        }
    }
}

export interface ChatModelInvokeOptions {
    signal?: AbortSignal
    timeoutMs?: number
    maxOutputTokens?: number
    disableRetries?: boolean
    requireBoundedCapability?: boolean
}

export interface ChatModelUsage {
    inputTokens: number | null
    outputTokens: number | null
}

export interface ChatModelInvokeResult {
    text: string
    usage: ChatModelUsage
}

const finiteNonNegativeInt = (value: unknown): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
    return Math.floor(value)
}

const extractUsage = (response: unknown): ChatModelUsage => {
    if (!response || typeof response !== 'object') return { inputTokens: null, outputTokens: null }
    const res = response as Record<string, any>
    const um = res.usage_metadata ?? res.response_metadata?.tokenUsage ?? res.response_metadata?.usage ?? null
    if (!um || typeof um !== 'object') return { inputTokens: null, outputTokens: null }
    const inputTokens =
        finiteNonNegativeInt(um.input_tokens) ?? finiteNonNegativeInt(um.promptTokens) ?? finiteNonNegativeInt(um.prompt_tokens)
    const outputTokens =
        finiteNonNegativeInt(um.output_tokens) ?? finiteNonNegativeInt(um.completionTokens) ?? finiteNonNegativeInt(um.completion_tokens)
    return { inputTokens, outputTokens }
}

// The chat model the person picked, loaded the way a canvas loads it, as one ask(messages) call.
export async function chatModelAsk(
    chatModel: BuildingModel,
    componentNodes: Record<string, PartDefinition>,
    options: Record<string, any>
): Promise<Ask> {
    const component = componentNodes[chatModel.name]
    if (!component || component.category !== 'Chat Models') throw new Error(`"${chatModel.name}" is not a chat model.`)
    const nodeData = { ...chatModel, credential: modelCredential(chatModel), inputs: { ...(chatModel.inputs || {}) } }
    const nodeModule = await import(component.filePath as string)
    const model = await new nodeModule.nodeClass().init(nodeData, '', options)
    return async (messages: ChatMessage[]) => replyText((await model.invoke(messages))?.content)
}

/**
 * Additive invocation wrapper for callers that need AbortSignal propagation,
 * bounded timeout/output tokens, single-attempt retry suppression, and honest measured usage metadata.
 * Leaves chatModelAsk's existing signature and defaults unchanged.
 */
export async function chatModelInvokeWithOptions(
    chatModel: BuildingModel,
    componentNodes: Record<string, PartDefinition>,
    options: Record<string, any>,
    messages: ChatMessage[],
    invokeOptions: ChatModelInvokeOptions = {}
): Promise<ChatModelInvokeResult> {
    const component = componentNodes[chatModel.name]
    if (!component || component.category !== 'Chat Models') throw new Error(`"${chatModel.name}" is not a chat model.`)

    const capability = BOUNDED_CHAT_MODEL_CAPABILITIES[chatModel.name]
    if (invokeOptions.requireBoundedCapability && !capability) {
        throw new Error(`"${chatModel.name}" does not have a verified bounded output-token capability mapping.`)
    }

    const inputs: Record<string, any> = { ...(chatModel.inputs || {}) }
    if (typeof invokeOptions.maxOutputTokens === 'number' && Number.isFinite(invokeOptions.maxOutputTokens)) {
        const cap = Math.max(1, Math.floor(invokeOptions.maxOutputTokens))
        if (capability) {
            inputs[capability.maxOutputInputKey] = cap
        } else {
            inputs.maxTokens = cap
            inputs.maxOutputTokens = cap
        }
    }

    const nodeData = { ...chatModel, credential: modelCredential(chatModel), inputs }
    const nodeModule = await import(component.filePath as string)
    const model = await new nodeModule.nodeClass().init(nodeData, '', options)
    if (invokeOptions.disableRetries !== false) {
        disableModelRetries(model)
    }

    const controller = new AbortController()
    const onExternalAbort = () => controller.abort(invokeOptions.signal?.reason ?? new Error('aborted'))
    if (invokeOptions.signal) {
        if (invokeOptions.signal.aborted) {
            controller.abort(invokeOptions.signal.reason ?? new Error('aborted'))
        } else {
            invokeOptions.signal.addEventListener('abort', onExternalAbort, { once: true })
        }
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    if (typeof invokeOptions.timeoutMs === 'number' && Number.isFinite(invokeOptions.timeoutMs) && invokeOptions.timeoutMs > 0) {
        timer = setTimeout(() => {
            timedOut = true
            controller.abort(new Error('timeout'))
        }, invokeOptions.timeoutMs)
    }

    try {
        if (controller.signal.aborted) {
            const err = new Error(timedOut ? 'Model invocation timed out.' : 'Model invocation aborted.')
            err.name = timedOut ? 'TimeoutError' : 'AbortError'
            throw err
        }

        const invokePromise: Promise<any> = Promise.resolve(model.invoke(messages, { signal: controller.signal }))
        const abortPromise = new Promise<never>((_, reject) => {
            const rejectAbort = () => {
                const err = new Error(timedOut ? 'Model invocation timed out.' : 'Model invocation aborted.')
                err.name = timedOut ? 'TimeoutError' : 'AbortError'
                reject(err)
            }
            if (controller.signal.aborted) {
                rejectAbort()
                return
            }
            controller.signal.addEventListener('abort', rejectAbort, { once: true })
        })

        const response = await Promise.race([invokePromise, abortPromise])
        return {
            text: replyText(response?.content),
            usage: extractUsage(response)
        }
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        if (invokeOptions.signal) {
            invokeOptions.signal.removeEventListener('abort', onExternalAbort)
        }
    }
}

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

export interface ChatModelInvokeOptions {
    signal?: AbortSignal
    timeoutMs?: number
    maxOutputTokens?: number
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
 * bounded timeout/output tokens, and honest measured usage metadata.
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

    const inputs = { ...(chatModel.inputs || {}) }
    if (typeof invokeOptions.maxOutputTokens === 'number' && Number.isFinite(invokeOptions.maxOutputTokens)) {
        const cap = Math.max(1, Math.floor(invokeOptions.maxOutputTokens))
        inputs.maxTokens = cap
        inputs.maxOutputTokens = cap
    }

    const nodeData = { ...chatModel, credential: modelCredential(chatModel), inputs }
    const nodeModule = await import(component.filePath as string)
    const model = await new nodeModule.nodeClass().init(nodeData, '', options)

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

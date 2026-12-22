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

export async function chatModelInvokeWithOptions(
    chatModel: BuildingModel,
    componentNodes: Record<string, PartDefinition>,
    options: Record<string, any>,
    messages: ChatMessage[],
    invokeOptions: ChatModelInvokeOptions = {}
): Promise<{ text: string }> {
    const component = componentNodes[chatModel.name]
    if (!component || component.category !== 'Chat Models') throw new Error(`"${chatModel.name}" is not a chat model.`)
    const inputs = { ...(chatModel.inputs || {}) }
    if (Number.isFinite(invokeOptions.maxOutputTokens)) {
        const cap = Math.max(1, Math.floor(invokeOptions.maxOutputTokens as number))
        inputs.maxTokens = cap
        inputs.maxOutputTokens = cap
    }
    const nodeData = { ...chatModel, credential: modelCredential(chatModel), inputs }
    const nodeModule = await import(component.filePath as string)
    const model = await new nodeModule.nodeClass().init(nodeData, '', options)
    const controller = new AbortController()
    const abort = () => controller.abort()
    invokeOptions.signal?.addEventListener('abort', abort, { once: true })
    let timedOut = false
    const timer = invokeOptions.timeoutMs
        ? setTimeout(() => {
              timedOut = true
              controller.abort()
          }, invokeOptions.timeoutMs)
        : undefined
    try {
        const response = await Promise.race([
            Promise.resolve(model.invoke(messages, { signal: controller.signal })),
            new Promise<never>((_resolve, reject) => {
                controller.signal.addEventListener(
                    'abort',
                    () =>
                        reject(
                            Object.assign(new Error(timedOut ? 'Model invocation timed out.' : 'Model invocation aborted.'), {
                                name: timedOut ? 'TimeoutError' : 'AbortError'
                            })
                        ),
                    { once: true }
                )
            })
        ])
        return { text: replyText(response?.content) }
    } finally {
        if (timer) clearTimeout(timer)
        invokeOptions.signal?.removeEventListener('abort', abort)
    }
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

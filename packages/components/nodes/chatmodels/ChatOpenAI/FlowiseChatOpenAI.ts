import { AsyncLocalStorage } from 'node:async_hooks'
import type { OpenAI } from 'openai'
import { ChatOpenAI as LangchainChatOpenAI, ChatOpenAIFields, ChatOpenAIResponses } from '@langchain/openai'
import { IMultiModalOption, IVisionChatModal } from '../../../src'

// A Map, so a tool named like an object property (toString, constructor) is never mistaken for a string choice.
const STRING_TOOL_CHOICES = new Map<string, string>([
    ['required', 'required'],
    ['any', 'required'],
    ['auto', 'auto'],
    ['none', 'none']
])

const responseFrames = new AsyncLocalStorage<{ output?: unknown[] }>()
const responseOutput = Symbol.for('cuttlely.responses.output')

/**
 * Responses API client that keeps a string tool choice. The bundled LangChain Responses adapter only carries
 * object tool choices (a named function), so `required`, `auto` and `none` never reached `/responses` and a
 * forced tool call became optional. The value is per call, so it is set here on the request params rather than
 * through modelKwargs.
 */
export class ToolChoiceResponses extends ChatOpenAIResponses {
    async _generate(...args: Parameters<ChatOpenAIResponses['_generate']>) {
        return responseFrames.run({}, async () => {
            const result = await super._generate(...args)
            const output = responseFrames.getStore()?.output
            // The pinned SDK drops earlier reasoning items on nonstreamed calls.
            // Keep native replay data out of enumerable JSON and trace metadata.
            if (output) {
                for (const generation of result.generations)
                    Object.defineProperty(generation.message, responseOutput, { value: output, configurable: true })
            }
            return result
        })
    }

    completionWithRetry(
        request: OpenAI.Responses.ResponseCreateParamsStreaming,
        options?: OpenAI.RequestOptions
    ): Promise<AsyncIterable<OpenAI.Responses.ResponseStreamEvent>>
    // eslint-disable-next-line no-dupe-class-members -- TypeScript overload preserves the nonstream SDK return type.
    completionWithRetry(
        request: OpenAI.Responses.ResponseCreateParamsNonStreaming,
        options?: OpenAI.RequestOptions
    ): Promise<OpenAI.Responses.Response>
    // eslint-disable-next-line no-dupe-class-members -- This is the single implementation of the two SDK overloads.
    async completionWithRetry(
        request: OpenAI.Responses.ResponseCreateParamsStreaming | OpenAI.Responses.ResponseCreateParamsNonStreaming,
        options?: OpenAI.RequestOptions
    ) {
        if (request.stream) return super.completionWithRetry(request, options)
        const result = await super.completionWithRetry(request, options)
        const frame = responseFrames.getStore()
        if (frame && result.status === 'completed' && !result.error && Array.isArray(result.output)) frame.output = result.output
        return result
    }

    invocationParams(options?: this['ParsedCallOptions']): any {
        const params: any = super.invocationParams(options)
        const choice = (options as any)?.tool_choice
        if (typeof choice === 'string' && STRING_TOOL_CHOICES.has(choice) && params.tools?.length) {
            params.tool_choice = STRING_TOOL_CHOICES.get(choice)
        }
        return params
    }
}

export class ChatOpenAI extends LangchainChatOpenAI implements IVisionChatModal {
    configuredModel: string
    configuredMaxToken?: number
    multiModalOption: IMultiModalOption
    builtInTools: Record<string, any>[] = []
    id: string

    constructor(id: string, fields?: ChatOpenAIFields) {
        super({ ...fields, responses: (fields as any)?.responses ?? new ToolChoiceResponses(fields) } as ChatOpenAIFields)
        this.id = id
        this.configuredModel = fields?.modelName ?? ''
        this.configuredMaxToken = fields?.maxTokens
    }

    setMultiModalOption(multiModalOption: IMultiModalOption): void {
        this.multiModalOption = multiModalOption
    }

    addBuiltInTools(builtInTool: Record<string, any>): void {
        this.builtInTools.push(builtInTool)
    }
}

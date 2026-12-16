import { modelCallTimeoutMs } from './budget.mjs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages'
import { freshNodeInstance, resolveInputs } from './bridge.mjs'
import { HarnessError } from './errors.mjs'
import { stableStringify } from './flow-graph.mjs'
import { repoRoot } from './paths.mjs'
import { fallbackToolChoice, rejectsToolCalls } from './tool-fallback.mjs'

const BLOCKED_MESSAGE =
    'points at a private or loopback address. Cuttlely blocks those by default so a flow cannot reach your internal network. Use a public endpoint.'
const JSON_NOTE = 'Reply with JSON only. Do not add prose or code fences.'
const secretCache = new WeakMap()

let readCredentialData = null

function credentialReader() {
    if (readCredentialData) return readCredentialData
    try {
        const require = createRequire(path.join(repoRoot(), 'packages', 'components', 'package.json'))
        const loaded = require('./dist/src/utils.js')
        readCredentialData = loaded.getCredentialData
    } catch {
        readCredentialData = async () => ({})
    }
    return readCredentialData
}

function bindingKey(binding) {
    if (binding?.nodeId) return `id:${binding.nodeId}`
    return stableStringify({
        nodeName: binding?.nodeName,
        inputs: binding?.inputs || {},
        credential: binding?.credential || binding?.credentialId || '',
        upstream: binding?.upstream || {}
    })
}

function isBlocked(error) {
    return /denied|deny list|not allowed/i.test(String(error?.message || error || ''))
}

function blockedError(label) {
    return new HarnessError('model_blocked', `${label} ${BLOCKED_MESSAGE}`)
}

function collectSecrets(value, found) {
    if (typeof value === 'string') {
        if (value.length >= 4) found.push(value)
        return
    }
    if (Array.isArray(value)) {
        for (const item of value) collectSecrets(item, found)
        return
    }
    if (value && typeof value === 'object') {
        for (const item of Object.values(value)) collectSecrets(item, found)
    }
}

async function secretsFor(resolved) {
    if (!resolved) return []
    if (secretCache.has(resolved)) return secretCache.get(resolved)
    const id = resolved.credential
    const options = resolved.flowOptions
    let secrets = []
    if (id && options?.appDataSource) {
        try {
            const data = await credentialReader()(id, options)
            const found = []
            collectSecrets(data, found)
            secrets = [...new Set(found)].sort((a, b) => b.length - a.length)
        } catch {
            secrets = []
        }
    }
    secretCache.set(resolved, secrets)
    return secrets
}

async function maskText(text, resolved) {
    let masked = String(text ?? '')
    for (const secret of await secretsFor(resolved)) masked = masked.split(secret).join('[key]')
    return masked
}

async function toolRejectionDiagnostic(resolved, error, phase) {
    const detail = await maskText(error?.message || '', resolved)
    const payload = error?.error || error?.response?.data?.error || error
    const maskedCode = typeof payload?.code === 'string' ? await maskText(payload.code, resolved) : ''
    const maskedParameter = typeof payload?.param === 'string' ? await maskText(payload.param, resolved) : ''
    const code = /^[a-z_]{1,80}$/i.test(maskedCode) ? maskedCode : undefined
    const parameter = /^[\w.[\]-]{1,160}$/.test(maskedParameter) ? maskedParameter : undefined
    const context = /In context=(\([^\n)]{1,512}\))/.exec(detail)?.[1]
    const schemaContext = context && /^[\w\s'",().$-]+$/.test(context) ? context : undefined
    const reason = /missing items/i.test(detail)
        ? 'missing_array_items'
        : /additionalProperties/.test(detail)
        ? 'additional_properties'
        : /reasoning|tool output|call_id/i.test(detail)
        ? 'tool_history'
        : /required/i.test(detail)
        ? 'required_fields'
        : /schema|anyOf/i.test(detail)
        ? 'tool_schema'
        : 'tool_request'
    // Provider error bodies can contain request data. Retain only structural
    // diagnostics, with credential masking applied before parsing the path.
    console.info(`[harness] ${resolved.label || 'chat model'} rejected tool calls; using JSON tool choice`, {
        phase,
        reason,
        ...(code && { code }),
        ...(parameter && { parameter }),
        ...(schemaContext && { schemaContext })
    })
}

async function failModel(resolved, error) {
    if (error?.harnessError) throw error
    const label = resolved?.label || 'chat model'
    const nodeName = resolved?.nodeName || 'chat model'
    if (isBlocked(error)) throw blockedError(label)
    const masked = await maskText(error?.message || String(error), resolved)
    throw new HarnessError('model_failed', `${label} (${nodeName}) failed: ${masked}`)
}

// A chat model whose node declares a required credential must find that credential in the store.
// Without this, LangChain classes fall back to provider keys in the process env (O3, D15).
async function assertCredential(binding, ctx, label) {
    const definition =
        ctx?.componentNodes?.[binding.nodeName]?.credential || ctx?.flowOptions?.componentNodes?.[binding.nodeName]?.credential
    if (!definition || definition.optional) return
    const id = binding.credential || binding.credentialId || ''
    if (!id) {
        throw new HarnessError(
            'missing_credential',
            `The ${label} chat model needs a credential. Select one on that node and save the harness.`
        )
    }
    const options = ctx?.flowOptions
    const entity = options?.databaseEntities?.Credential
    if (!options?.appDataSource || !entity) return
    const row = await options.appDataSource.getRepository(entity).findOneBy({ id })
    if (!row) {
        throw new HarnessError(
            'missing_credential',
            `The credential selected on the ${label} chat model no longer exists. Select one on that node and save the harness.`
        )
    }
}

async function resolveModelOnce(binding, ctx) {
    const label = binding?.label || binding?.nodeName || 'chat model'
    const nodeName = binding?.nodeName
    if (!nodeName) {
        throw new HarnessError('bad_model', `${label} did not return a chat model, so a harness cannot use it.`)
    }
    const resolved = {
        chat: null,
        label,
        nodeName,
        toolCalling: false,
        credential: binding.credential || binding.credentialId || '',
        flowOptions: ctx?.flowOptions || {}
    }
    await assertCredential(binding, ctx, label)
    try {
        const instance = await freshNodeInstance(nodeName, ctx)
        const nodeData = await resolveInputs(binding, ctx, ctx?.nodeCache)
        const chat = typeof instance.init === 'function' ? await instance.init(nodeData, '', resolved.flowOptions) : undefined
        if (!chat || typeof chat.invoke !== 'function') {
            throw new HarnessError('bad_model', `${label} did not return a chat model, so a harness cannot use it.`)
        }
        resolved.chat = chat
        resolved.modelId = chat.modelName || chat.model || chat.modelId || nodeData.inputs?.modelName || nodeData.inputs?.model || 'unknown'
        resolved.toolCalling = typeof chat.bindTools === 'function'
        return resolved
    } catch (error) {
        if (error?.harnessError) throw error
        throw await failModel(resolved, error)
    }
}

// One promise per binding for the run that owns ctx.modelCache. Nothing is cached on this module.
export function resolveModel(binding, ctx = {}) {
    const cache = ctx.modelCache instanceof Map ? ctx.modelCache : null
    const key = bindingKey(binding)
    if (cache?.has(key)) return cache.get(key)
    const pending = resolveModelOnce(binding, ctx)
    if (cache) cache.set(key, pending)
    return pending
}

function messageText(content) {
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
        return content.map((part) => (typeof part === 'string' ? part : part?.text || part?.content || '')).join('')
    }
    if (content == null) return ''
    return String(content)
}

function responsesCallId(id) {
    if (id.length <= 64 || Array.from(id).length <= 64) return id
    return `call_${createHash('sha256').update(id).digest('hex').slice(0, 32)}`
}

// Responses requires distinct call IDs across the entire request. Leave the saved
// transcript intact and pair each replayed output with its assistant call in order.
function responsesReplay(messages) {
    const used = new Set()
    const counts = new Map()
    const pending = new Map()
    return messages.map((message) => {
        if (ToolMessage.isInstance(message)) {
            const original = message.tool_call_id
            const queue = pending.get(original)
            const id = queue?.shift()
            if (queue && !queue.length) pending.delete(original)
            return id && id !== original ? new ToolMessage({ ...message, tool_call_id: id }) : message
        }
        if (!AIMessage.isInstance(message) || !message.tool_calls?.length) return message
        const items = message.additional_kwargs?.__openai_function_call_ids__
        const mappedItems = []
        let changed = false
        const calls = message.tool_calls.map((call) => {
            const original = call.id
            if (typeof original !== 'string' || !original) return call
            const base = responsesCallId(original)
            let suffix = counts.get(base) || 0
            let id = base
            while (used.has(id)) id = responsesCallId(`${base}_dup${++suffix}`)
            counts.set(base, suffix)
            used.add(id)
            if (!pending.has(original)) pending.set(original, [])
            pending.get(original).push(id)
            if (items && Object.hasOwn(items, original)) mappedItems.push([id, items[original]])
            if (id === original) return call
            changed = true
            return { ...call, id }
        })
        if (!changed) return message
        const additional = items
            ? { ...message.additional_kwargs, __openai_function_call_ids__: Object.fromEntries(mappedItems) }
            : message.additional_kwargs
        let index = 0
        const output = message.response_metadata?.output?.map((item) =>
            item.type === 'function_call' ? { ...item, call_id: calls[index++].id } : item
        )
        return new AIMessage({
            ...message,
            additional_kwargs: additional,
            tool_calls: calls,
            ...(output && { response_metadata: { ...message.response_metadata, output } })
        })
    })
}

// Provider continuation state belongs to one live model instance. Keep it out
// of JSON transcripts, traces, caller responses and cross-provider fallbacks.
const modelFrames = new WeakMap()

export function modelReplyMessage(reply, message) {
    const frame = modelFrames.get(reply)
    if (frame) modelFrames.set(message, frame)
    return message
}

export function modelReplayCharacters(message) {
    return modelFrames.get(message)?.characters || 0
}

function usesResponsesApi(chat, options, resolved) {
    const sdk = typeof chat._useResponsesApi === 'function' ? chat : resolved?.chat || chat
    return sdk._useResponsesApi?.({ ...sdk.defaultOptions, ...chat.kwargs, ...options }) ?? sdk.useResponsesApi
}

function toLangChain(messages, chat, options, resolved) {
    const sdk = typeof chat._useResponsesApi === 'function' ? chat : resolved?.chat || chat
    const responses = usesResponsesApi(chat, options, resolved)
    const converted = (messages || []).flatMap((message) => {
        if (
            message instanceof SystemMessage ||
            message instanceof HumanMessage ||
            message instanceof AIMessage ||
            message instanceof ToolMessage
        ) {
            return message
        }
        const role = message?.role
        const content = messageText(message?.content)
        if (role === 'system') return new SystemMessage(content)
        if (role === 'assistant' || role === 'ai') {
            const calls = rawToolCalls(message)
            const frame = modelFrames.get(message)
            const sameProvider = Boolean(frame && frame.origin === resolved)
            const reasoning = responses && sameProvider ? frame.reasoning : undefined
            let output
            if (responses && sameProvider && frame.output) {
                let index = 0
                output = frame.output.map((item) => {
                    if (item.type !== 'function_call') return item
                    const call = toolCallOf(calls[index++], index - 1)
                    return { ...item, arguments: call.function.arguments }
                })
            }
            if (!calls.length && !reasoning && !output) return new AIMessage(content)
            // ZDR cannot replay stored output IDs. Its SDK path accepts encrypted
            // reasoning on individual assistant frames instead of raw output.
            if (output && sdk.zdrEnabled) {
                let index = 0
                return output.map((item) => {
                    if (item.type === 'reasoning') return new AIMessage({ content: [], additional_kwargs: { reasoning: item } })
                    if (item.type === 'function_call') {
                        const call = toolCallOf(calls[index++], index - 1)
                        return new AIMessage({
                            content: [],
                            tool_calls: [
                                {
                                    id: call.id,
                                    name: call.function.name,
                                    args: decodeToolArguments(call.function.arguments, {}),
                                    type: 'tool_call'
                                }
                            ]
                        })
                    }
                    if (item.type === 'message') return new AIMessage({ content: item.content })
                    return new AIMessage({ content: [], additional_kwargs: { tool_outputs: [item] } })
                })
            }
            const responseItems = calls
                .filter((call) => call.response_item_id && (!frame || sameProvider))
                .map((call) => [call.id, call.response_item_id])
            return new AIMessage({
                content,
                ...(output && { response_metadata: { output } }),
                additional_kwargs: {
                    ...(reasoning && { reasoning }),
                    ...(responseItems.length && { __openai_function_call_ids__: Object.fromEntries(responseItems) })
                },
                tool_calls: calls.map((call, index) => {
                    const shaped = toolCallOf(call, index)
                    const args = decodeToolArguments(shaped.function.arguments, {})
                    return { id: shaped.id, name: shaped.function.name, args, type: 'tool_call' }
                })
            })
        }
        if (role === 'tool') {
            return new ToolMessage({ content, tool_call_id: message.tool_call_id || message.id || 'tool' })
        }
        return new HumanMessage(userContent(content, message?.images))
    })
    // Ask the active SDK model which transport this invocation uses. A saved chat
    // can move between Responses and Chat Completions when a fallback is selected.
    return responses ? responsesReplay(converted) : converted
}

// A user message with images becomes text and image parts, the shape OpenAI-style chat models take.
export function userContent(text, images) {
    const urls = (Array.isArray(images) ? images : []).filter((url) => typeof url === 'string' && url)
    if (!urls.length) return text
    return [{ type: 'text', text }, ...urls.map((url) => ({ type: 'image_url', image_url: { url } }))]
}

function withJsonInstruction(messages) {
    const copy = (messages || []).map((message) => modelReplyMessage(message, { ...message }))
    const system = copy.find((message) => message.role === 'system')
    if (system) system.content = `${messageText(system.content)}\n${JSON_NOTE}`
    else copy.unshift({ role: 'system', content: JSON_NOTE })
    return copy
}

function firstObject(text) {
    const start = text.indexOf('{')
    if (start === -1) return null
    let depth = 0
    let inString = false
    let escape = false
    for (let i = start; i < text.length; i += 1) {
        const ch = text[i]
        if (inString) {
            if (escape) escape = false
            else if (ch === '\\') escape = true
            else if (ch === '"') inString = false
            continue
        }
        if (ch === '"') inString = true
        else if (ch === '{') depth += 1
        else if (ch === '}') {
            depth -= 1
            if (depth === 0) return text.slice(start, i + 1)
        }
    }
    return null
}

function lenientJson(content) {
    const text = String(content ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
    const slice = firstObject(text)
    if (!slice) return String(content ?? '')
    try {
        JSON.parse(slice)
        return slice
    } catch {
        return String(content ?? '')
    }
}

function rawToolCalls(result) {
    if (!result || typeof result !== 'object') return []
    if (Array.isArray(result.tool_calls) && result.tool_calls.length) return result.tool_calls
    const extra = result.additional_kwargs?.tool_calls
    return Array.isArray(extra) ? extra : []
}

function decodeToolArguments(encoded, fallback) {
    try {
        return JSON.parse(encoded)
    } catch {
        return fallback
    }
}

function toolCallOf(call, index) {
    const id = call?.id || `call_${index}`
    if (call?.function?.name) {
        const args = call.function.arguments
        return {
            id,
            function: { name: String(call.function.name), arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }
        }
    }
    const args = call?.args ?? call?.arguments
    return {
        id,
        function: { name: String(call?.name || ''), arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }
    }
}

// Normalize a fresh provider batch before any call is dispatched. The assistant history and
// the tool results must use the same pairing IDs, including when the provider reuses one.
function providerToolCalls(result) {
    const calls = rawToolCalls(result)
    if (!calls.length) return []
    const seen = new Set()
    const nextSuffix = new Map()
    const itemIds = result.additional_kwargs?.__openai_function_call_ids__
    const mappedCalls = new Map()
    const batch = calls.map((call, index) => {
        const shaped = toolCallOf(call, index)
        const raw = typeof call?.id === 'string' ? call.id.trim() : ''
        const [wireId, item] = raw.split('|')
        const explicit = typeof call?.call_id === 'string' ? call.call_id.trim() : ''
        const fn = shaped.function
        const original =
            explicit ||
            wireId.trim() ||
            `call_${createHash('sha256').update(`${fn.name}:${fn.arguments}:${index}`).digest('hex').slice(0, 12)}`
        let id = original
        if (seen.has(id)) {
            let n = nextSuffix.get(original) || 2
            do {
                id = `${original}_d${n++}`
            } while (seen.has(id))
            nextSuffix.set(original, n)
        }
        seen.add(id)
        shaped.id = id
        const explicitItem = call?.response_item_id || item?.trim() || (explicit && raw.startsWith('fc_') && raw !== explicit && raw)
        if (typeof explicitItem === 'string' && explicitItem) shaped.response_item_id = explicitItem
        if (itemIds && Object.hasOwn(itemIds, original) && typeof itemIds[original] === 'string') {
            mappedCalls.set(original, mappedCalls.has(original) ? null : shaped)
        }
        return shaped
    })
    if (mappedCalls.size) {
        // LangChain indexes response items by the incoming call ID. A reused ID makes
        // that map ambiguous; only an explicit per-call item ID can disambiguate it.
        for (const [original, call] of mappedCalls) {
            if (call && !call.response_item_id) call.response_item_id = itemIds[original]
        }
    }
    return batch
}

// Prompt tokens the provider served from its prompt cache. They are part of the prompt count and cost less.
// OpenAI sends prompt_tokens_details.cached_tokens, LangChain input_token_details.cache_read, Hermes cache_read_tokens.
export function cachedPromptTokens(usage) {
    if (!usage || typeof usage !== 'object') return null
    const value =
        usage.prompt_tokens_details?.cached_tokens ??
        usage.input_token_details?.cache_read ??
        usage.input_tokens_details?.cached_tokens ??
        usage.cache_read_tokens ??
        usage.cache_read_input_tokens
    if (value == null) return null
    const count = Number(value)
    return Number.isFinite(count) && count >= 0 ? count : null
}

// The gateway and native runs share the released provider usage formats. Missing usage stays unknown.
export function openAiUsage(usage) {
    if (!usage || typeof usage !== 'object') return null
    const prompt = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokens
    const completion = usage.completion_tokens ?? usage.output_tokens ?? usage.completionTokens
    if (prompt == null && completion == null) return null
    const prompt_tokens = Number(prompt) || 0
    const completion_tokens = Number(completion) || 0
    const cached = cachedPromptTokens(usage)
    return {
        prompt_tokens,
        completion_tokens,
        total_tokens: Number(usage.total_tokens ?? usage.totalTokens) || prompt_tokens + completion_tokens,
        ...(cached != null ? { prompt_tokens_details: { cached_tokens: cached } } : {})
    }
}

export function reportedUsage(result) {
    if (!result || typeof result !== 'object') return null
    const meta = result.usage_metadata
    if (meta && (meta.input_tokens != null || meta.output_tokens != null || meta.total_tokens != null)) {
        const prompt = meta.input_tokens ?? 0
        const completion = meta.output_tokens ?? 0
        const cached = cachedPromptTokens(meta)
        return {
            prompt_tokens: prompt,
            completion_tokens: completion,
            total_tokens: meta.total_tokens ?? prompt + completion,
            ...(cached != null ? { prompt_tokens_details: { cached_tokens: cached } } : {})
        }
    }
    const usage = result.response_metadata?.usage || result.usage
    if (usage && typeof usage === 'object' && !Array.isArray(usage)) return usage
    return null
}

function completionReason(result) {
    for (const metadata of [result?.response_metadata, result?.additional_kwargs, result?.generationInfo]) {
        const reason = metadata?.finish_reason ?? metadata?.stop_reason ?? metadata?.finishReason
        if (reason) return { finishReason: ['length', 'max_tokens', 'MAX_TOKENS'].includes(reason) ? 'length' : reason }
    }
    return {}
}

function chatResult(result, json, resolved) {
    if (typeof result === 'string') return { content: json ? lenientJson(result) : result, toolCalls: [], usage: null }
    const content = messageText(result?.content)
    const reply = {
        content: json ? lenientJson(content) : content,
        toolCalls: providerToolCalls(result),
        usage: reportedUsage(result),
        ...completionReason(result)
    }
    const reasoning = result?.additional_kwargs?.reasoning
    const outputSymbol = Symbol.for('cuttlely.responses.output')
    const nativeOutput = result?.[outputSymbol] ?? result?.response_metadata?.output
    if (result && Object.hasOwn(result, outputSymbol)) delete result[outputSymbol]
    const functions = Array.isArray(nativeOutput) && nativeOutput.filter((item) => item?.type === 'function_call')
    // The SDK's single reasoning slot loses earlier interleaved reasoning items.
    // Keep its complete ordered output privately, including streamed final metadata.
    // Normalize only protocol call IDs so every replayed output stays paired with
    // the admitted calls, including duplicate or oversized IDs.
    let output
    if (
        Array.isArray(nativeOutput) &&
        nativeOutput.length &&
        nativeOutput.every((item) => item && typeof item === 'object' && typeof item.type === 'string') &&
        functions.length === reply.toolCalls.length &&
        functions.every((item, index) => item.name === reply.toolCalls[index].function.name)
    ) {
        let index = 0
        output = nativeOutput.map((item) => {
            if (item.type !== 'function_call') return item
            // Arguments already live in the budgeted transcript and can be
            // replaced by attested saved-declaration compaction before replay.
            const metadata = { ...item }
            delete metadata.arguments
            return { ...metadata, call_id: reply.toolCalls[index++].id }
        })
    }
    if (resolved && (output || (reasoning && typeof reasoning === 'object' && reasoning.type === 'reasoning')))
        modelFrames.set(reply, {
            origin: resolved,
            ...(output ? { output } : { reasoning }),
            characters: JSON.stringify(output || reasoning).length
        })
    return reply
}

function callSignal(signal, limit) {
    const timeoutSignal = AbortSignal.timeout(limit)
    if (signal) return AbortSignal.any([signal, timeoutSignal])
    return timeoutSignal
}

function deliverText(onDelta, text) {
    if (typeof onDelta === 'function' && text) onDelta(text)
}

// Token deltas go out as the provider sends them. A chat model with no stream() still returns one reply.
async function streamChat(chat, messages, options, json, onDelta, resolved) {
    let iterable = chat.stream(toLangChain(messages, chat, options, resolved), options)
    if (iterable && typeof iterable.then === 'function') iterable = await iterable
    let content = ''
    let combined = null
    for await (const chunk of iterable) {
        if (combined && typeof combined.concat === 'function') combined = combined.concat(chunk)
        else combined = chunk
        const piece = messageText(chunk?.content)
        if (!piece) continue
        content += piece
        onDelta?.(piece)
    }
    if (!onDelta) {
        options.signal.throwIfAborted()
        if (!combined) throw new Error('Received empty response from chat model call.')
    }
    if (combined && typeof combined.concat === 'function') return chatResult(combined, json, resolved)
    const reply = chatResult(combined, json, resolved)
    reply.content = json ? lenientJson(content) : content
    return reply
}

// The bundled Chat Completions SDK estimates tokens after streamed invoke(), even with
// reported usage. Its tokenizer download can stall offline runs. Consume the same
// stream directly, keeping intermediate text and tool arguments private until complete.
async function bufferedChat(chat, messages, options, json, resolved) {
    const model = resolved.chat
    if (
        resolved.nodeName === 'chatOpenAI' &&
        model.streaming === true &&
        !model.disableStreaming &&
        !model.cache &&
        typeof model._useResponsesApi === 'function' &&
        typeof chat.stream === 'function' &&
        usesResponsesApi(chat, options, resolved) === false
    ) {
        return streamChat(chat, messages, options, json, undefined, resolved)
    }
    return chatResult(await chat.invoke(toLangChain(messages, chat, options, resolved), options), json, resolved)
}

async function bindTools(chat, tools, toolChoice) {
    const choice = toolChoice == null ? 'required' : toolChoice
    if (choice === 'none') return chat
    if (choice === 'auto') return chat.bindTools(tools)
    try {
        return await chat.bindTools(tools, { tool_choice: choice })
    } catch {
        return chat.bindTools(tools)
    }
}

// Providers using JSON choices may reject tool-role messages even when the request has no tools.
// Keep the original transcript for native providers. Encode only its call/result pairs for the text provider.
function textToolHistory(messages) {
    const history = []
    let results = []
    const flush = () => {
        if (!results.length) return
        history.push({ role: 'user', content: JSON.stringify({ tool_results: results }) })
        results = []
    }
    for (const message of messages) {
        if (message.role === 'tool') {
            results.push({ id: message.tool_call_id, result: message.content })
            continue
        }
        flush()
        const calls = message.role === 'assistant' && rawToolCalls(message)
        if (calls?.length) {
            const choices = calls.map((call, index) => {
                const { id, function: fn } = toolCallOf(call, index)
                // Replay the choice in the same JSON shape the text provider submitted.
                return { id, tool: fn.name, arguments: decodeToolArguments(fn.arguments, fn.arguments) }
            })
            history.push({ role: 'assistant', content: JSON.stringify({ text: message.content, tool_choices: choices }) })
        } else history.push(message)
    }
    flush()
    return history
}

function combineRetryUsage(first, next) {
    if (!first || !next) return first || next
    const prompt = Number(first.prompt_tokens ?? first.input_tokens ?? 0) + Number(next.prompt_tokens ?? next.input_tokens ?? 0)
    const completion =
        Number(first.completion_tokens ?? first.output_tokens ?? 0) + Number(next.completion_tokens ?? next.output_tokens ?? 0)
    const cached = [cachedPromptTokens(first), cachedPromptTokens(next)].filter((value) => value != null)
    return {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: prompt + completion,
        ...(cached.length && { prompt_tokens_details: { cached_tokens: cached.reduce((sum, n) => sum + n, 0) } })
    }
}

export async function invokeChat(
    resolved,
    { messages, tools, toolChoice, temperature, maxTokens, stop, json, signal, timeoutMs, onDelta, callbacks } = {}
) {
    const limit = Math.min(timeoutMs == null ? modelCallTimeoutMs() : timeoutMs, modelCallTimeoutMs())
    const prepared = json ? withJsonInstruction(messages) : messages || []
    try {
        const chat = resolved?.chat
        if (!chat || typeof chat.invoke !== 'function') {
            throw new HarnessError(
                'bad_model',
                `${resolved?.label || 'chat model'} did not return a chat model, so a harness cannot use it.`
            )
        }
        // A parent chat agent keeps its token counter on the async-local config. These calls are
        // route, specialist, and handoff. The tool records that payload once, so the counter must not
        // see them too. Only the tracer callbacks the Harness tool passes in (no token counter) are attached.
        const options = { signal: callSignal(signal, limit), timeout: limit, callbacks: callbacks ?? [] }
        if (temperature != null) options.temperature = temperature
        if (maxTokens != null) options.maxTokens = maxTokens
        if (stop != null) options.stop = stop
        const runFallback = async (retries) => {
            let usage = null
            const choice = await fallbackToolChoice(
                async (nextMessages) => {
                    const parsed = await bufferedChat(chat, nextMessages, options, false, resolved)
                    usage = combineRetryUsage(usage, openAiUsage(parsed.usage))
                    return parsed
                },
                textToolHistory(prepared),
                tools,
                { retries }
            )
            if (!choice.toolCalls.length) deliverText(onDelta, choice.content)
            return { ...choice, usage }
        }
        if (tools?.length && toolChoice !== 'none') {
            if (!resolved.toolCalling) return await runFallback(1)
            let bound = chat
            try {
                bound = await bindTools(chat, tools, toolChoice)
            } catch (error) {
                await toolRejectionDiagnostic(resolved, error, 'binding')
                return await runFallback(1)
            }
            try {
                const parsed = await bufferedChat(bound, prepared, options, json, resolved)
                deliverText(onDelta, parsed.content)
                return parsed
            } catch (error) {
                if (!rejectsToolCalls(error)) throw error
                await toolRejectionDiagnostic(resolved, error, 'provider')
                // The provider rejection is the one retry. Its reply is the answer when it is not a tool choice.
                return await runFallback(0)
            }
        }
        if (typeof onDelta === 'function' && typeof chat.stream === 'function') {
            return streamChat(chat, prepared, options, json, onDelta, resolved)
        }
        const parsed = await bufferedChat(chat, prepared, options, json, resolved)
        deliverText(onDelta, parsed.content)
        return parsed
    } catch (error) {
        // The caller's abort (client disconnect or the turn budget) must stay an abort.
        if (signal?.aborted) throw error
        throw await failModel(resolved, error)
    }
}

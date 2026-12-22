import { ChatMessage } from '../builder/core'
import { BOUNDED_CHAT_MODEL_CAPABILITIES, chatModelInvokeWithOptions, ChatModelUsage } from '../builder/model'
import { PartDefinition } from '../builder/recipe'
import { QueryLabError, QueryLabLlm, structurallyCompleteLlm } from './suggestionTypes'
import { MAX_OUTPUT_TOKENS } from './promptDefense'

export const DEFAULT_MODEL_TIMEOUT_MS = 20_000

/**
 * Phase 1 allowlisted registered Chat Models adapters (§3.4).
 * Never accepts a client-supplied filePath or arbitrary node names.
 */
export const ALLOWED_CHAT_MODEL_PROVIDERS: ReadonlySet<string> = new Set(Object.keys(BOUNDED_CHAT_MODEL_CAPABILITIES))

/**
 * Conservative context-window lookup (in tokens) for selected chat models so prompt
 * budgeting respects smaller-context models after reserving contract and output space.
 */
export function resolveModelContextTokens(provider: string, model: string): number {
    const m = (model || '').trim().toLowerCase()
    if (/^gpt-4(?:-\d{4})?$/.test(m)) return 8_192
    if (/^gpt-4-32k/.test(m)) return 32_768
    if (/^gpt-3\.5/.test(m)) return 16_385
    if (/^(gpt-4o|gpt-4-turbo|gpt-4\.1|gpt-5|gpt-6|o1|o3|o4)/.test(m)) return 128_000
    if (/claude-(3|4|sonnet-4|opus-4|haiku-4)/.test(m)) return 200_000
    if (/gemini-(1\.5|2|2\.5)/.test(m)) return 128_000
    if (/grok-(2|3|4)/.test(m)) return 128_000
    if (/deepseek/.test(m)) return 64_000
    if (/mistral|mixtral|codestral/.test(m)) return 32_768
    if (/llama-3\.1|llama-3\.2|llama-3\.3|llama-4/.test(m)) return 128_000
    if (/llama-3(?!\.)|llama3(?!\.)/.test(m)) return 8_192
    if (/sonar/.test(m)) return 128_000
    if (provider === 'chatAnthropic') return 200_000
    if (provider === 'chatGoogleGenerativeAI') return 128_000
    return 16_384
}

/**
 * Models known to fix/forbid non-default temperature values (§3.4).
 */
export const FIXED_TEMPERATURE_MODEL_RE = /^(o1|o3|o4|gpt-5|gpt-6)/i

const ANTHROPIC_NO_SAMPLING_PATTERNS: readonly RegExp[] = [
    /opus-4-[7-9](?:\b|-)/i,
    /(?:opus|sonnet|haiku)-(?:[5-9]|[1-9]\d)(?!\d)/i,
    /(?:fable|mythos)-\d/i
]

/**
 * Returns true for models that do not accept arbitrary sampling temperatures
 * (OpenAI reasoning/fixed-temp models and Anthropic models matching supportsSamplingParams === false).
 */
export function isFixedTemperatureModel(model: string): boolean {
    const trimmed = (model || '').trim()
    if (!trimmed) return false
    if (FIXED_TEMPERATURE_MODEL_RE.test(trimmed)) return true
    return ANTHROPIC_NO_SAMPLING_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export function assertModelTemperatureCompatible(model: string, temperature: number, requestId?: string): void {
    if (isFixedTemperatureModel(model) && temperature !== 0) {
        throw new QueryLabError(422, 'QL_MODEL_UNSUPPORTED', 'The selected model uses a fixed temperature; set temperature to 0.', {
            requestId
        })
    }
}

export interface ValidatedProviderContext {
    llm: QueryLabLlm
    componentNodes: Record<string, PartDefinition>
    flowOptions: Record<string, any>
    supportsTemperature: boolean
}

export interface ModelAdapterDeps {
    getWorkspaceContext: (workspaceId: string) => Promise<{
        componentNodes: Record<string, PartDefinition>
        flowOptions: Record<string, any>
    }>
    assertCredentialInWorkspace: (credentialId: string, workspaceId: string) => Promise<void>
    getWorkspaceCredentials: (workspaceId: string) => Promise<Array<{ id: string; credentialName: string }>>
    invokeModel: typeof chatModelInvokeWithOptions
}

const defaultDeps: ModelAdapterDeps = {
    getWorkspaceContext: async (workspaceId) => {
        const { contextFor } = await import('../harnesses')
        const ctx = await contextFor({ workspaceId })
        return {
            componentNodes: ctx.componentNodes as Record<string, PartDefinition>,
            flowOptions: ctx.flowOptions as Record<string, any>
        }
    },
    assertCredentialInWorkspace: async (credentialId, workspaceId) => {
        const { default: credentials } = await import('../credentials')
        await credentials.assertCredentialInWorkspace(credentialId, workspaceId)
    },
    getWorkspaceCredentials: async (workspaceId) => {
        const { default: credentials } = await import('../credentials')
        const list = await credentials.getAllCredentials(undefined, workspaceId)
        return Array.isArray(list) ? list : []
    },
    invokeModel: chatModelInvokeWithOptions
}

function getCredentialTypes(node: any): string[] | null {
    const direct = node?.credential?.credentialNames
    if (Array.isArray(direct) && direct.length > 0) return direct
    const inputs = Array.isArray(node?.inputs) ? node.inputs : Array.isArray(node?.inputParams) ? node.inputParams : []
    const credParam = inputs.find((i: any) => i?.type === 'credential')
    return Array.isArray(credParam?.credentialNames) && credParam.credentialNames.length > 0 ? credParam.credentialNames : null
}

function hasInputParam(node: any, name: string): boolean {
    const inputs = Array.isArray(node?.inputs) ? node.inputs : Array.isArray(node?.inputParams) ? node.inputParams : []
    return inputs.some((i: any) => i?.name === name)
}

/**
 * Validate provider/model/credential/temperature against the installed Chat Models registry
 * and workspace credentials. Never returns or logs secrets.
 */
export async function validateQueryLabLlm(
    llm: unknown,
    workspaceId: string,
    deps: Partial<ModelAdapterDeps> = {},
    requestId?: string
): Promise<ValidatedProviderContext> {
    if (!structurallyCompleteLlm(llm)) {
        throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Complete the Query Lab model configuration before running.', {
            requestId
        })
    }

    if (!ALLOWED_CHAT_MODEL_PROVIDERS.has(llm.provider)) {
        throw new QueryLabError(422, 'QL_MODEL_UNSUPPORTED', 'Selected chat model provider is not supported for Query Lab.', {
            requestId,
            fields: [{ path: 'llm.provider', code: 'unsupported_provider' }]
        })
    }

    const d: ModelAdapterDeps = { ...defaultDeps, ...deps }
    const { componentNodes, flowOptions } = await d.getWorkspaceContext(workspaceId)

    const node: any = Object.prototype.hasOwnProperty.call(componentNodes, llm.provider) ? componentNodes[llm.provider] : null
    const credentialTypes = getCredentialTypes(node)
    if (!node || node.category !== 'Chat Models' || !credentialTypes) {
        throw new QueryLabError(422, 'QL_MODEL_UNSUPPORTED', 'Selected chat model provider is not installed or incompatible.', {
            requestId,
            fields: [{ path: 'llm.provider', code: 'unsupported_provider' }]
        })
    }

    // Require modelName adapter input when inputs metadata is exposed.
    const rawInputs = Array.isArray(node.inputs) ? node.inputs : Array.isArray(node.inputParams) ? node.inputParams : null
    if (rawInputs && rawInputs.length > 0 && !hasInputParam(node, 'modelName')) {
        throw new QueryLabError(422, 'QL_MODEL_UNSUPPORTED', 'Selected chat model adapter does not support modelName selection.', {
            requestId,
            fields: [{ path: 'llm.provider', code: 'missing_model_adapter' }]
        })
    }

    const fixedTemp = isFixedTemperatureModel(llm.model)
    assertModelTemperatureCompatible(llm.model, llm.temperature, requestId)

    try {
        await d.assertCredentialInWorkspace(llm.credentialId, workspaceId)
    } catch {
        throw new QueryLabError(409, 'QL_CREDENTIAL_CHANGED', 'The configured Query Lab model credential is no longer accessible.', {
            requestId,
            retryable: false
        })
    }

    const keys = await d.getWorkspaceCredentials(workspaceId)
    if (!keys.some((k) => k.id === llm.credentialId && credentialTypes.includes(k.credentialName))) {
        throw new QueryLabError(403, 'QL_FORBIDDEN', 'Configured credential is not compatible with the selected chat model.', {
            requestId
        })
    }

    const supportsTemperature = !fixedTemp && (!rawInputs || rawInputs.length === 0 || hasInputParam(node, 'temperature'))

    return {
        llm,
        componentNodes,
        flowOptions,
        supportsTemperature
    }
}

/**
 * Classify any upstream model/transport error into a fixed, secret-free QueryLabError.
 * Never echoes raw upstream error messages, keys, URLs, or stack traces.
 */
export function classifyModelError(error: unknown, requestId?: string): QueryLabError {
    if (error instanceof QueryLabError) return error
    const err = error as { name?: string; status?: number; statusCode?: number; code?: string } | null
    const name = typeof err?.name === 'string' ? err.name : ''
    const status = typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : 0
    const code = typeof err?.code === 'string' ? err.code : ''

    if (name === 'TimeoutError' || name === 'AbortError' || code === 'ETIMEDOUT' || code === 'ABORT_ERR') {
        return new QueryLabError(504, 'QL_MODEL_TIMEOUT', 'The model request timed out before completing.', {
            requestId,
            retryable: true
        })
    }
    if (status === 429) {
        return new QueryLabError(429, 'QL_RATE_LIMIT', 'The model provider rate-limited this request. Retry shortly.', {
            requestId,
            retryable: true,
            retryAfterSeconds: 15
        })
    }
    if (status === 401 || status === 403) {
        return new QueryLabError(409, 'QL_CREDENTIAL_CHANGED', 'The model provider rejected the configured credential.', {
            requestId,
            retryable: false
        })
    }
    return new QueryLabError(502, 'QL_MODEL_UNAVAILABLE', 'The model provider could not complete the request.', {
        requestId,
        retryable: true
    })
}

export async function invokeQueryLabModel(input: {
    validated: ValidatedProviderContext
    messages: ChatMessage[]
    signal?: AbortSignal
    timeoutMs?: number
    maxOutputTokens?: number
    requestId?: string
    deps?: Partial<ModelAdapterDeps>
}): Promise<{ text: string; usage: ChatModelUsage }> {
    const d: ModelAdapterDeps = { ...defaultDeps, ...(input.deps || {}) }
    const { llm, componentNodes, flowOptions, supportsTemperature } = input.validated

    const modelInputs: Record<string, unknown> = {
        modelName: llm.model
    }
    if (supportsTemperature) {
        modelInputs.temperature = llm.temperature
    }

    try {
        return await d.invokeModel(
            {
                name: llm.provider,
                credential: llm.credentialId,
                inputs: modelInputs
            },
            componentNodes,
            flowOptions,
            input.messages,
            {
                signal: input.signal,
                timeoutMs: input.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS,
                maxOutputTokens: input.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
                disableRetries: true,
                requireBoundedCapability: true
            }
        )
    } catch (error) {
        throw classifyModelError(error, input.requestId)
    }
}

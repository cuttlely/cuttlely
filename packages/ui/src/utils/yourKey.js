// Use the person's own model key by default wherever Cuttlely needs a chat model: Build with AI, a model card's
// credential, and a harness template. A key is only ever picked by its id; nothing here reads a key.

import { normalizeNodeData } from './normalizeCanvasFlow'

const FLOWISE_CREDENTIAL_ID = 'FLOWISE_CREDENTIAL_ID'

// A small, quick model where we know one, most used providers first. Otherwise the card's own default.
export const PREFERRED_CHAT_MODELS = [
    ['chatOpenAI', 'gpt-4.1-mini'],
    ['chatAnthropic', 'claude-haiku-4-5'],
    ['chatXAI', 'grok-4.7'],
    ['chatGoogleGenerativeAI', 'gemini-2.5-flash'],
    ['chatMistralAI', undefined],
    ['groqChat', 'llama-3.3-70b-versatile'],
    ['chatDeepseek', 'deepseek-flash'],
    ['chatOpenRouter', undefined]
]

export const credentialNamesOf = (component) => {
    const own = component?.credential?.credentialNames
    if (Array.isArray(own)) return own
    const param = (component?.inputParams || []).find((item) => item?.type === 'credential')
    return Array.isArray(param?.credentialNames) ? param.credentialNames : []
}

const isChatModel = (component) => component?.category === 'Chat Models' && !/deprecat/i.test(String(component?.badge || ''))

// The keys that fit a card, by credential type.
export const keysFor = (component, credentials = []) => {
    const names = credentialNamesOf(component)
    return names.length ? credentials.filter((credential) => names.includes(credential?.credentialName)) : []
}

// The one key that fits, or '' when none or several do (then the person picks).
export const onlyFit = (keys = []) => (keys.length === 1 && keys[0]?.id ? keys[0].id : '')

const defaultModelName = (component) => {
    const input = (component?.inputs || component?.inputParams || []).find((item) => item?.name === 'modelName')
    return typeof input?.default === 'string' && input.default ? input.default : undefined
}

// Chat models the person has a key for, preferred ones first. Empty when they have no chat model key yet.
export const modelsForKeys = (components = [], credentials = []) => {
    const fits = components.filter((component) => isChatModel(component) && keysFor(component, credentials).length > 0)
    const rank = (component) => {
        const index = PREFERRED_CHAT_MODELS.findIndex(([name]) => name === component.name)
        return index === -1 ? PREFERRED_CHAT_MODELS.length : index
    }
    return [...fits].sort((a, b) => rank(a) - rank(b))
}

// The chat model to start with: the first preferred card the person has a key for, with that key when it is the
// only one that fits. Null when they have no chat model key.
export const modelForKeys = (components = [], credentials = []) => {
    const [component] = modelsForKeys(components, credentials)
    if (!component) return null
    const preferred = PREFERRED_CHAT_MODELS.find(([name]) => name === component.name)
    return {
        component,
        credential: onlyFit(keysFor(component, credentials)),
        modelName: preferred?.[1] || defaultModelName(component)
    }
}

// Models that providers have retired. A template that still names one cannot answer, so the copy starts on a current model.
const RETIRED_CHAT_MODELS = {
    chatOpenAI: /^(gpt-3\.5|gpt-4-turbo)/,
    azureChatOpenAI: /^gpt-35-turbo/,
    chatAnthropic: /^(claude-(3|instant)|claude-sonnet-4-0$)/,
    chatGoogleGenerativeAI: /^gemini-(1\.|2\.0|2\.5-flash-preview)/,
    chatMistralAI: /^mistral-tiny/,
    groqChat: /^llama-3\.2-.*preview/
}

const preferredModelName = (component) => {
    const preferred = PREFERRED_CHAT_MODELS.find(([name]) => name === component?.name)
    return preferred?.[1] || defaultModelName(component)
}

const isRetiredModel = (componentName, modelName) =>
    typeof modelName === 'string' && Boolean(RETIRED_CHAT_MODELS[componentName]?.test(modelName))

// A local chat model, such as Ollama or LocalAI, runs without a saved credential and is left as the template ships it.
// Hosted providers whose credential is optional, such as Groq, still need a key, so they are not local.
const LOCAL_CHAT_MODELS = new Set(['chatOllama', 'chatLocalAI'])
const runsWithoutCredential = (component) => LOCAL_CHAT_MODELS.has(component?.name)

const hasCredential = (data) => Boolean(data?.credential || data?.inputs?.[FLOWISE_CREDENTIAL_ID])

const uniqueId = (name, taken) => {
    let index = 0
    while (taken.has(`${name}_${index}`)) index += 1
    return `${name}_${index}`
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const rebindNodeRefs = (flow, oldId, newId) => {
    const pattern = new RegExp('(\\{\\{\\s*)' + escapeRegExp(oldId) + '(?=[.\\s}])', 'g')
    const rebind = (value) => {
        if (typeof value === 'string') return value.replace(pattern, '$1' + newId)
        if (Array.isArray(value)) return value.map(rebind)
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rebind(item)]))
        return value
    }
    for (const node of flow.nodes) {
        if (node.id !== newId && node.data?.inputs) node.data.inputs = rebind(node.data.inputs)
    }
}

// A harness template ships with a chat model card that has no key. Give it the person's key: when they have a key
// for the card as it is, fill in the key if exactly one fits; when they have none for it but have a key for
// another chat model, swap the card for that model (same place, same links). Returns the flow and what changed.
export const templateWithYourKey = (flow, specs, credentials = []) => {
    const changed = []
    if (!flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges) || !credentials.length) return { flow, changed }
    const byName = specs instanceof Map ? specs : new Map((specs || []).map((spec) => [spec.name, spec]))
    const components = [...byName.values()]
    const taken = new Set(flow.nodes.map((node) => node?.id))
    for (const node of flow.nodes) {
        const data = node?.data
        const spec = byName.get(data?.name)
        if (!data || !isChatModel(spec || data) || hasCredential(data)) continue
        const own = keysFor(spec, credentials)
        if (own.length) {
            const id = onlyFit(own)
            if (id) {
                data.credential = id
                data.inputs = { ...(data.inputs || {}), [FLOWISE_CREDENTIAL_ID]: id }
                changed.push({ from: data.label || data.name, to: data.label || data.name })
            }
            const current = preferredModelName(spec)
            if (isRetiredModel(data.name, data.inputs?.modelName) && current && current !== data.inputs.modelName) {
                data.inputs = { ...(data.inputs || {}), modelName: current }
            }
            continue
        }
        if (runsWithoutCredential(spec)) continue
        const pick = modelForKeys(components, credentials)
        if (!pick) continue
        const oldId = node.id
        const newId = uniqueId(pick.component.name, taken)
        taken.add(newId)
        const inputs = pick.modelName ? { modelName: pick.modelName } : {}
        if (pick.credential) inputs[FLOWISE_CREDENTIAL_ID] = pick.credential
        node.id = newId
        // A full card (fields and handles) from the catalog, so it shows and connects even before the canvas has its own catalog.
        node.data = normalizeNodeData(
            {
                id: newId,
                label: pick.component.label,
                name: pick.component.name,
                version: pick.component.version,
                type: pick.component.type,
                category: pick.component.category,
                inputs,
                ...(pick.credential ? { credential: pick.credential } : {})
            },
            pick.component
        )
        const output = node.data.outputAnchors?.[0]
        const sourceHandle = output?.options?.[0]?.id || output?.id
        for (const edge of flow.edges) {
            if (edge?.source === oldId) {
                edge.source = newId
                if (sourceHandle) edge.sourceHandle = sourceHandle
                else delete edge.sourceHandle
            }
            if (edge?.target === oldId) {
                edge.target = newId
                edge.targetHandle = ''
            }
            if (typeof edge?.id === 'string') edge.id = edge.id.split(oldId).join(newId)
        }
        rebindNodeRefs(flow, oldId, newId)
        changed.push({
            from: data.label || data.name,
            to: pick.component.label,
            modelName: pick.modelName,
            keyPicked: Boolean(pick.credential)
        })
    }
    return { flow, changed }
}

// One line for the person after a template changed.
export const templateKeyNote = (changed = []) => {
    const swap = changed.find((item) => item.from !== item.to)
    if (swap) {
        const model = swap.modelName ? ` (${swap.modelName})` : ''
        const key = swap.keyPicked ? 'with your key' : 'pick your key on the card'
        return `This template now uses ${swap.to}${model} instead of ${swap.from}, ${key}. Save to keep it.`
    }
    return changed.length ? 'Your key is filled in on the chat model card. Save to keep it.' : ''
}

const hasBuiltInTools = (inputs, model) => {
    const toolsKey = {
        chatOpenAI: 'agentToolsBuiltInOpenAI',
        chatAnthropic: 'agentToolsBuiltInAnthropic',
        chatGoogleGenerativeAI: 'agentToolsBuiltInGemini'
    }[model]
    let tools = inputs[toolsKey]
    if (typeof tools === 'string') {
        try {
            tools = JSON.parse(tools)
        } catch {
            return false
        }
    }
    return Array.isArray(tools) && tools.length > 0
}

export const agentflowWithYourKey = (flow, specs, credentials = []) => {
    const changed = []
    if (!Array.isArray(flow?.nodes) || !credentials.length) return { flow, changed }
    const byName = specs instanceof Map ? specs : new Map((specs || []).map((spec) => [spec.name, spec]))
    for (const node of flow.nodes) {
        const inputs = node?.data?.inputs
        if (!inputs) continue
        for (const key of Object.keys(inputs)) {
            if (!key.endsWith('Model')) continue
            const component = byName.get(inputs[key])
            if (!isChatModel(component)) continue
            const configKey = key + 'Config'
            if (inputs[configKey]?.[FLOWISE_CREDENTIAL_ID]) continue
            const own = keysFor(component, credentials)
            if (own.length) {
                const credential = onlyFit(own)
                if (credential) {
                    inputs[configKey] = { ...inputs[configKey], [FLOWISE_CREDENTIAL_ID]: credential }
                    changed.push({ from: component.label, to: component.label })
                }
                const current = preferredModelName(component)
                if (isRetiredModel(component.name, inputs[configKey]?.modelName) && current && current !== inputs[configKey].modelName) {
                    inputs[configKey] = { ...inputs[configKey], modelName: current }
                }
                continue
            }
            if (runsWithoutCredential(component)) continue
            // Built-in tools need the template's provider; leave its model and config for key selection on the card.
            if (key === 'agentModel' && hasBuiltInTools(inputs, component.name)) continue
            const pick = modelForKeys([...byName.values()], credentials)
            if (!pick) continue
            const name = pick.component.name
            const data = normalizeNodeData(
                { id: name + '_0', name, inputs: pick.modelName ? { modelName: pick.modelName } : {} },
                pick.component
            )
            inputs[key] = name
            inputs[configKey] = { ...data.inputs, [key]: name, ...(pick.credential ? { [FLOWISE_CREDENTIAL_ID]: pick.credential } : {}) }
            changed.push({
                from: component.label,
                to: pick.component.label,
                modelName: pick.modelName,
                keyPicked: Boolean(pick.credential)
            })
        }
    }
    return { flow, changed }
}

export const templateForUse = (flow, type, specs, credentials) => {
    const copy = structuredClone(flow)
    if (type === 'Harness') return { flow: copy, note: '' }
    const result = type === 'AgentflowV2' ? agentflowWithYourKey(copy, specs, credentials) : templateWithYourKey(copy, specs, credentials)
    return { flow: result.flow, note: templateKeyNote(result.changed) }
}

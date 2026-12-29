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

// Hosted chat models that shipped templates still name but that packages/components/models.json no longer lists for
// that provider, with a current model of the same provider. Only these exact names are replaced, so a custom template
// that names some other model is left alone. yourKey.test.js checks this table against models.json and the templates.
const CURRENT_MODEL_FOR_UNLISTED = {
    chatOpenAI: {
        'gpt-3.5-turbo': 'gpt-4.1-mini',
        'gpt-3.5-turbo-16k': 'gpt-4.1-mini',
        'gpt-4-turbo': 'gpt-4.1-mini'
    },
    azureChatOpenAI: { 'gpt-35-turbo': 'gpt-4.1-mini' },
    chatAnthropic: {
        'claude-3-haiku-20240307': 'claude-haiku-4-5',
        'claude-3-5-haiku-latest': 'claude-haiku-4-5',
        'claude-3-7-sonnet-latest': 'claude-haiku-4-5',
        'claude-sonnet-4-0': 'claude-haiku-4-5'
    },
    chatGoogleGenerativeAI: {
        'gemini-2.0-flash': 'gemini-2.5-flash',
        'gemini-2.0-flash-lite': 'gemini-2.5-flash',
        'gemini-2.5-flash-preview-05-20': 'gemini-2.5-flash'
    },
    chatMistralAI: { 'mistral-tiny': 'mistral-small-latest' },
    groqChat: { 'llama-3.2-3b-preview': 'llama-3.3-70b-versatile' }
}

const currentModelFor = (componentName, modelName) =>
    typeof modelName === 'string' ? CURRENT_MODEL_FOR_UNLISTED[componentName]?.[modelName] : undefined

// A local chat model, such as Ollama or LocalAI, runs without a saved credential and is left as the template ships it.
// Hosted providers whose credential is optional, such as Groq, still need a key, so they are not local.
const LOCAL_CHAT_MODELS = new Set(['chatOllama', 'chatLocalAI'])
const runsWithoutCredential = (component) => LOCAL_CHAT_MODELS.has(component?.name)

// Inputs of a catalog component, in whichever shape the nodes API returned it.
const catalogInputs = (component) => {
    if (Array.isArray(component?.inputs)) return component.inputs
    if (Array.isArray(component?.inputParams)) return component.inputParams
    return []
}

const hasValue = (value) => {
    if (value === undefined || value === null) return false
    if (typeof value === 'string') return value.trim() !== ''
    if (Array.isArray(value)) return value.length > 0
    return true
}

// The model a switched card starts on, as modelForKeys chooses it.
const switchedModelName = (component) => {
    const preferred = PREFERRED_CHAT_MODELS.find(([name]) => name === component?.name)
    return preferred?.[1] || defaultModelName(component)
}

// A provider switch builds the new card from the catalog defaults plus the chosen model name. Only switch to a
// component whose card is then fully configured: every required input that is always shown, other than the
// credential, has a value. Hugging Face, for example, needs a model name that nothing fills in.
export const switchLeavesCardConfigured = (component) => {
    const values = {}
    for (const input of catalogInputs(component)) {
        if (input?.name) values[input.name] = input.default ?? ''
    }
    const chosen = switchedModelName(component)
    if (chosen) values.modelName = chosen
    for (const input of catalogInputs(component)) {
        if (!input?.name || input.type === 'credential' || input.name === 'credential') continue
        if (input.optional === true || input.hidden === true || input.show || input.hide) continue
        if (!hasValue(values[input.name])) return false
    }
    return true
}

const configuredForSwitch = (components) =>
    components.filter((component) => !isChatModel(component) || switchLeavesCardConfigured(component))

// Chat models whose client has no bindTools, so a Tool Agent or an Agentflow agent with tools fails on them.
const NO_TOOL_CALLING_CHAT_MODELS = new Set(['chatCloudflareWorkersAI', 'chatPerplexity', 'chatAlibabaTongyi', 'chatBaiduWenxin'])

const candidatesForSwitch = (components, needsTools) =>
    configuredForSwitch(components).filter((component) => !needsTools || !NO_TOOL_CALLING_CHAT_MODELS.has(component?.name))

const hasItems = (value) => {
    let list = value
    if (typeof list === 'string') {
        try {
            list = JSON.parse(list)
        } catch {
            return false
        }
    }
    return Array.isArray(list) && list.length > 0
}

// A chat model card that a Tool Agent uses, where that agent has tools connected.
const chatflowModelNeedsTools = (flow, nodeId) =>
    (flow.edges || []).some((edge) => {
        if (edge?.source !== nodeId) return false
        const agent = flow.nodes.find((item) => item?.id === edge.target)
        if (agent?.data?.name !== 'toolAgent') return false
        return (flow.edges || []).some((item) => item?.target === agent.id && /-input-tools-/.test(String(item.targetHandle || '')))
    })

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
export const templateWithYourKey = (flow, specs, credentials = [], { keepLocalModels = false } = {}) => {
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
            continue
        }
        if (keepLocalModels && runsWithoutCredential(spec || data)) continue
        const pick = modelForKeys(
            keepLocalModels ? candidatesForSwitch(components, chatflowModelNeedsTools(flow, node.id)) : components,
            credentials
        )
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
                continue
            }
            if (runsWithoutCredential(component)) continue
            // Built-in tools need the template's provider; leave its model and config for key selection on the card.
            if (key === 'agentModel' && hasBuiltInTools(inputs, component.name)) continue
            // Knowledge (document stores or vector stores) becomes a retrieval tool at run time, which also needs bindTools.
            const needsTools =
                key === 'agentModel' &&
                (hasItems(inputs.agentTools) ||
                    hasItems(inputs.agentKnowledgeDocumentStores) ||
                    hasItems(inputs.agentKnowledgeVSEmbeddings))
            const pick = modelForKeys(candidatesForSwitch([...byName.values()], needsTools), credentials)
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

// Moves hosted chat models that the provider no longer lists to a current model of the same provider, whether or not
// the person has a key yet. Runs on the unsaved copy after the key step, so it also covers a card that kept its model.
const updateUnlistedModels = (flow) => {
    const updated = []
    if (!Array.isArray(flow?.nodes)) return updated
    const move = (holder, componentName) => {
        if (!holder || LOCAL_CHAT_MODELS.has(componentName)) return
        const current = currentModelFor(componentName, holder.modelName)
        if (!current || current === holder.modelName) return
        updated.push({ from: holder.modelName, to: current })
        holder.modelName = current
    }
    for (const node of flow.nodes) {
        const data = node?.data
        if (!data?.inputs) continue
        if (data.category === 'Chat Models' || CURRENT_MODEL_FOR_UNLISTED[data.name]) move(data.inputs, data.name)
        for (const key of Object.keys(data.inputs)) {
            if (!key.endsWith('Model') || typeof data.inputs[key] !== 'string') continue
            const config = data.inputs[key + 'Config']
            if (config && typeof config === 'object') move(config, data.inputs[key])
        }
    }
    return updated
}

const modelUpdateNote = (updated) => {
    const seen = new Set()
    const parts = []
    for (const item of updated) {
        const text = `${item.to} instead of ${item.from}`
        if (seen.has(text)) continue
        seen.add(text)
        parts.push(text)
    }
    return parts.length ? `This template now uses ${parts.join(', and ')}, a current model. Save to keep it.` : ''
}

export const templateForUse = (flow, type, specs, credentials = []) => {
    const copy = structuredClone(flow)
    if (type === 'Harness') return { flow: copy, note: '' }
    const keys = Array.isArray(credentials) ? credentials : []
    const result =
        type === 'AgentflowV2' ? agentflowWithYourKey(copy, specs, keys) : templateWithYourKey(copy, specs, keys, { keepLocalModels: true })
    const updated = updateUnlistedModels(result.flow)
    const keyNote = templateKeyNote(result.changed)
    const updateNote = modelUpdateNote(updated)
    // Say "Save to keep it." once when both notes apply.
    const note =
        keyNote && updateNote
            ? `${keyNote.replace(/ Save to keep it\.$/, '')} ${updateNote}`
            : [keyNote, updateNote].filter(Boolean).join(' ')
    return { flow: result.flow, note }
}

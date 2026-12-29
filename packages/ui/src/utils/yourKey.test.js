import fs from 'fs'
import path from 'path'

import { CREDENTIAL_INPUT } from './canvasSave'
import { normalizeCanvasFlow, specsByName } from './normalizeCanvasFlow'
import { healImportedFlow } from './edgeRefs'
import {
    agentflowWithYourKey,
    templateForUse,
    keysFor,
    modelForKeys,
    modelsForKeys,
    onlyFit,
    PREFERRED_CHAT_MODELS,
    templateKeyNote,
    templateWithYourKey
} from './yourKey'

const spec = (name, label, credentialName, modelDefault) => ({
    name,
    label,
    type: label.replace(/\s/g, ''),
    category: 'Chat Models',
    credential: { label: 'Connect Credential', name: 'credential', type: 'credential', credentialNames: [credentialName] },
    inputs: [{ name: 'modelName', default: modelDefault }]
})
const specs = [
    spec('chatXAI', 'xAI Grok', 'xaiApi'),
    spec('chatAnthropic', 'ChatAnthropic', 'anthropicApi', 'claude-haiku-4-5'),
    spec('chatOpenAI', 'ChatOpenAI', 'openAIApi', 'gpt-4o-mini'),
    spec('chatCohere', 'ChatCohere', 'cohereApi', 'command-r'),
    { ...spec('chatOld', 'Old model', 'openAIApi'), badge: 'DEPRECATING' },
    { name: 'calculator', label: 'Calculator', category: 'Tools' }
]
const openAI = { id: 'key-openai', name: 'My OpenAI key', credentialName: 'openAIApi' }
const openAI2 = { id: 'key-openai-2', name: 'Team OpenAI key', credentialName: 'openAIApi' }
const xai = { id: 'key-xai', name: 'My xAI key', credentialName: 'xaiApi' }
const github = { id: 'key-gh', name: 'GitHub', credentialName: 'githubApi' }

const template = () => {
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../samples/harnesses/calculator.canvas.json'), 'utf8'))
    return typeof file.flowData === 'string' ? JSON.parse(file.flowData) : file.flowData
}

describe('use your own key', () => {
    test('picks a key only when exactly one fits the card', () => {
        expect(onlyFit(keysFor(specs[2], [openAI, github]))).toBe('key-openai')
        expect(onlyFit(keysFor(specs[2], [openAI, openAI2]))).toBe('')
        expect(onlyFit(keysFor(specs[2], [github]))).toBe('')
    })

    test('lists the chat models you have a key for, preferred first, without deprecated cards', () => {
        expect(modelsForKeys(specs, [xai, openAI, github]).map((item) => item.name)).toEqual(['chatOpenAI', 'chatXAI'])
        expect(modelsForKeys(specs, [github])).toEqual([])
    })

    test('starts Build with AI on your model and key', () => {
        expect(modelForKeys(specs, [openAI])).toEqual({ component: specs[2], credential: 'key-openai', modelName: 'gpt-4.1-mini' })
        expect(modelForKeys(specs, [openAI, openAI2]).credential).toBe('')
        expect(modelForKeys(specs, [{ id: 'c', credentialName: 'cohereApi' }]).modelName).toBe('command-r')
        expect(modelForKeys(specs, [])).toBeNull()
    })

    test('swaps a template xAI card for a full OpenAI card, in the same place and with the same links', () => {
        const { flow, changed } = templateWithYourKey(template(), specs, [openAI])
        const card = flow.nodes.find((node) => node.data.category === 'Chat Models')
        expect(card.id).toBe('chatOpenAI_0')
        expect(card.position).toEqual({ x: 40, y: 40 })
        expect(card.data).toMatchObject({
            name: 'chatOpenAI',
            credential: 'key-openai',
            inputs: { modelName: 'gpt-4.1-mini', FLOWISE_CREDENTIAL_ID: 'key-openai' }
        })
        const edge = flow.edges.find((item) => item.target === 'chief_0' && item.targetHandle === 'chief_0-input-chatModel')
        expect(edge).toMatchObject({
            id: 'chatOpenAI_0-chief_0-chatModel',
            source: 'chatOpenAI_0',
            sourceHandle: 'chatOpenAI_0-output-chatOpenAI-ChatOpenAI'
        })
        expect(flow.edges.some((item) => item.source === 'chatXAI_0' || item.target === 'chatXAI_0')).toBe(false)
        expect(templateKeyNote(changed)).toBe(
            'This template now uses ChatOpenAI (gpt-4.1-mini) instead of xAI Grok, with your key. Save to keep it.'
        )
    })

    test('keeps the template card and fills in the key when you have a key for it', () => {
        const { flow, changed } = templateWithYourKey(template(), specs, [xai, openAI])
        const card = flow.nodes.find((node) => node.data.category === 'Chat Models')
        expect(card.id).toBe('chatXAI_0')
        expect(card.data.credential).toBe('key-xai')
        expect(card.data.inputs.modelName).toBe('grok-4.7')
        expect(templateKeyNote(changed)).toBe('Your key is filled in on the chat model card. Save to keep it.')
    })

    test('leaves the template alone without a chat model key, and asks you to pick when several fit', () => {
        expect(templateWithYourKey(template(), specs, [github]).changed).toEqual([])
        expect(templateWithYourKey(template(), specs, []).changed).toEqual([])
        const { flow, changed } = templateWithYourKey(template(), specs, [openAI, openAI2])
        expect(flow.nodes.find((node) => node.data.category === 'Chat Models').data.credential).toBeUndefined()
        expect(templateKeyNote(changed)).toContain('pick your key on the card')
    })
})

const conversation = () =>
    JSON.parse(fs.readFileSync(path.join(__dirname, '../../../server/marketplaces/chatflows/Conversation Chain.json'), 'utf8'))
const catalog = specs.map((item) =>
    item.category === 'Chat Models'
        ? { ...item, version: 1, baseClasses: [item.type, 'BaseChatModel', 'BaseLanguageModel', 'Runnable'] }
        : item
)

describe('template copies with your key', () => {
    it('keeps the consumer reference attached when a model card changes', () => {
        const { flow } = templateWithYourKey(conversation(), catalog, [xai])
        expect(flow.nodes.find((node) => node.id === 'conversationChain_0').data.inputs.model).toBe('{{chatXAI_0.data.instance}}')
    })

    it("a swapped model is still the chain's model after the normal import repair", () => {
        const { flow } = templateForUse(conversation(), 'Chatflow', catalog, [xai])
        const normalized = normalizeCanvasFlow(flow, specsByName(catalog))
        const healed = healImportedFlow(normalized.nodes, normalized.edges, catalog, { canvasType: 'CHATFLOW' })
        const chain = healed.nodes.find((node) => node.id === 'conversationChain_0')
        expect(chain.data.inputs.model).toBe('{{chatXAI_0.data.instance}}')
        const modelId = chain.data.inputs.model.match(/\{\{([^.]+)/)[1]
        expect(healed.nodes.find((node) => node.id === modelId).data.name).toBe('chatXAI')
        expect(chain.data.inputs.memory).toBe('{{bufferMemory_0.data.instance}}')
        expect(JSON.stringify(healed.nodes)).not.toContain('chatOpenAI_0')
        expect(healed.attention).toEqual([])
        expect(healed.edges.find((edge) => edge.targetHandle === 'conversationChain_0-input-model-BaseChatModel').source).toBe('chatXAI_0')
    })

    it('rebinds references in lists and nested values, and nothing else', () => {
        const flow = conversation()
        const inputs = {
            list: ['{{chatOpenAI_0.data.instance}}', { nested: '{{ chatOpenAI_0.data.instance }}' }],
            json: '{"model":"{{chatOpenAI_0.data.instance}}"}',
            other: '{{chatOpenAI_01.data.instance}}',
            text: 'chatOpenAI_0'
        }
        flow.nodes.push({ id: 'consumer', data: { name: 'consumer', inputs } })
        const { flow: result } = templateForUse(flow, 'Chatflow', catalog, [xai])
        expect(result.nodes.find((node) => node.id === 'consumer').data.inputs).toEqual({
            list: ['{{chatXAI_0.data.instance}}', { nested: '{{ chatXAI_0.data.instance }}' }],
            json: '{"model":"{{chatXAI_0.data.instance}}"}',
            other: '{{chatOpenAI_01.data.instance}}',
            text: 'chatOpenAI_0'
        })
        expect(inputs.list[0]).toBe('{{chatOpenAI_0.data.instance}}')
    })

    it("templateForUse swaps a chatflow's OpenAI card for xAI when xAI is the only key", () => {
        const input = conversation()
        const before = structuredClone(input)
        const { flow, note } = templateForUse(input, 'Chatflow', catalog, [xai])
        expect(flow.nodes.find((node) => node.id === 'chatXAI_0').data).toMatchObject({
            name: 'chatXAI',
            inputs: { modelName: 'grok-4.7', FLOWISE_CREDENTIAL_ID: xai.id }
        })
        expect(flow.edges.find((edge) => edge.source === 'chatXAI_0').target).toBe('conversationChain_0')
        expect(note).toContain('xAI Grok')
        expect(note).toContain('ChatOpenAI')
        expect(input).toEqual(before)
    })

    it('fills the key and moves a retired model to a current one when you have a key for it', () => {
        const { flow } = templateForUse(conversation(), 'Chatflow', catalog, [openAI, xai])
        const card = flow.nodes.find((node) => node.id === 'chatOpenAI_0')
        expect(card.data.credential).toBe(openAI.id)
        expect(card.data.inputs.modelName).toBe('gpt-4.1-mini')
        const several = templateForUse(conversation(), 'Chatflow', catalog, [openAI, openAI2]).flow
        expect(several.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName).toBe('gpt-4.1-mini')
    })

    it('keeps a current model when you have a key for it', () => {
        const input = conversation()
        input.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName = 'gpt-4o-mini'
        const { flow } = templateForUse(input, 'Chatflow', catalog, [openAI, xai])
        expect(flow.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName).toBe('gpt-4o-mini')
    })

    it('leaves a local model that runs without a credential as the template ships it', () => {
        const local = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../server/marketplaces/chatflows/Local QnA.json'), 'utf8'))
        const ollama = {
            ...spec('chatOllama', 'ChatOllama', 'ollamaApi'),
            credential: {
                label: 'Connect Credential',
                name: 'credential',
                type: 'credential',
                credentialNames: ['ollamaApi'],
                optional: true
            }
        }
        const { flow, note } = templateForUse(local, 'Chatflow', [...catalog, ollama], [openAI])
        expect(flow).toEqual(local)
        expect(note).toBe('')
        const iterations = JSON.parse(
            fs.readFileSync(path.join(__dirname, '../../../server/marketplaces/agentflowsv2/Iterations.json'), 'utf8')
        )
        const agentModels = (nodes) =>
            nodes.flatMap((node) =>
                Object.keys(node.data?.inputs || {})
                    .filter((key) => key.endsWith('Model'))
                    .map((key) => [node.id, key, node.data.inputs[key], node.data.inputs[key + 'Config']?.modelName])
            )
        const result = templateForUse(iterations, 'AgentflowV2', [...catalog, ollama], [openAI]).flow
        const before = agentModels(iterations.nodes).filter((row) => row[2] === 'chatOllama')
        expect(before.length).toBeGreaterThan(0)
        expect(agentModels(result.nodes).filter((row) => row[2] === 'chatOllama')).toEqual(before)
    })

    it('moves a retired Groq model to a current one and switches a hosted Groq agent when only another key exists', () => {
        const handoff = JSON.parse(
            fs.readFileSync(path.join(__dirname, '../../../server/marketplaces/agentflowsv2/Agents Handoff.json'), 'utf8')
        )
        const groq = {
            ...spec('groqChat', 'GroqChat', 'groqApi'),
            credential: {
                label: 'Connect Credential',
                name: 'credential',
                type: 'credential',
                credentialNames: ['groqApi'],
                optional: true
            }
        }
        const rows = (nodes) =>
            nodes.flatMap((node) =>
                Object.keys(node.data?.inputs || {})
                    .filter((key) => key.endsWith('Model'))
                    .map((key) => [node.id, node.data.inputs[key], node.data.inputs[key + 'Config']?.modelName])
            )
        const shipped = rows(handoff.nodes).filter((row) => row[1] === 'groqChat')
        expect(shipped.map((row) => row[2])).toContain('llama-3.2-3b-preview')
        const groqKey = { id: 'key-groq', name: 'My Groq key', credentialName: 'groqApi' }
        const withGroq = templateForUse(structuredClone(handoff), 'AgentflowV2', [...catalog, groq], [groqKey]).flow
        const kept = rows(withGroq.nodes).filter((row) => row[1] === 'groqChat')
        expect(kept.length).toBeGreaterThanOrEqual(shipped.length)
        expect(kept.map((row) => row[2])).not.toContain('llama-3.2-3b-preview')
        const withXai = templateForUse(structuredClone(handoff), 'AgentflowV2', [...catalog, groq], [xai]).flow
        expect(rows(withXai.nodes).filter((row) => row[1] === 'groqChat')).toEqual([])
    })

    it('moves a retired model to a current one with no chat model key, and says so', () => {
        const input = conversation()
        const result = templateForUse(input, 'Chatflow', catalog, [github])
        expect(result.flow.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName).toBe('gpt-4.1-mini')
        expect(result.note).toBe('This template now uses gpt-4.1-mini instead of gpt-3.5-turbo-16k, a current model. Save to keep it.')
        expect(result.flow).not.toBe(input)
        expect(input.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName).toBe('gpt-3.5-turbo-16k')
    })

    it('leaves an agent-team template to the canvas', () => {
        const input = template()
        expect(templateForUse(input, 'Harness', catalog, [openAI])).toEqual({ flow: input, note: '' })
    })

    it('agentflowWithYourKey moves llmModel and agentModel to your model', () => {
        const flow = {
            nodes: [
                {
                    id: 'llm',
                    data: {
                        inputs: {
                            llmModel: 'chatGoogleGenerativeAI',
                            llmModelConfig: { llmModel: 'chatGoogleGenerativeAI', temperature: 0.2 },
                            agentModel: 'chatOpenAI',
                            agentModelConfig: { agentModel: 'chatOpenAI' },
                            conditionAgentModel: 'chatOpenAI',
                            conditionAgentModelConfig: { FLOWISE_CREDENTIAL_ID: 'keep', temperature: 0.8 },
                            prompt: 'Translate this',
                            unrelatedModel: 'notACatalogModel'
                        }
                    }
                }
            ],
            edges: []
        }
        const models = [...catalog, spec('chatGoogleGenerativeAI', 'Google', 'googleApi')]
        const before = structuredClone(flow)
        const { flow: result, changed } = agentflowWithYourKey(flow, models, [xai])
        const inputs = result.nodes[0].data.inputs
        for (const key of ['llmModel', 'agentModel']) {
            expect(inputs[key]).toBe('chatXAI')
            expect(inputs[key + 'Config']).toMatchObject({ [key]: 'chatXAI', modelName: 'grok-4.7', FLOWISE_CREDENTIAL_ID: xai.id })
        }
        expect(inputs.conditionAgentModelConfig).toEqual(before.nodes[0].data.inputs.conditionAgentModelConfig)
        expect(Object.keys(inputs)).toEqual(Object.keys(before.nodes[0].data.inputs))
        expect(inputs.prompt).toBe('Translate this')
        expect(inputs.unrelatedModel).toBe('notACatalogModel')
        expect(changed).toHaveLength(2)
    })

    it.each([
        ['chatOpenAI', 'agentToolsBuiltInOpenAI', 'web_search_preview'],
        ['chatAnthropic', 'agentToolsBuiltInAnthropic', 'web_search_20250305'],
        ['chatGoogleGenerativeAI', 'agentToolsBuiltInGemini', 'googleSearch']
    ])('keeps an Agent model using %s built-in tools', (model, toolsKey, tool) => {
        const models = [...catalog, spec('chatGoogleGenerativeAI', 'Google', 'googleApi')]
        for (const tools of [[tool], JSON.stringify([tool])]) {
            const flow = {
                nodes: [
                    {
                        data: {
                            name: 'agentAgentflow',
                            inputs: { agentModel: model, agentModelConfig: { agentModel: model, temperature: 0.2 }, [toolsKey]: tools }
                        }
                    }
                ],
                edges: []
            }
            const before = structuredClone(flow)
            expect(agentflowWithYourKey(flow, models, [xai])).toEqual({ flow: before, changed: [] })
        }
    })

    it.each([[[]], ['[]'], [undefined], ['']])('still swaps an Agent model with an empty built-in list (%j)', (tools) => {
        const flow = {
            nodes: [
                {
                    data: {
                        name: 'agentAgentflow',
                        inputs: {
                            agentModel: 'chatOpenAI',
                            agentModelConfig: { agentModel: 'chatOpenAI' },
                            agentToolsBuiltInOpenAI: tools,
                            agentToolsBuiltInAnthropic: ['web_search_20250305']
                        }
                    }
                }
            ],
            edges: []
        }
        const { changed } = agentflowWithYourKey(flow, catalog, [xai])
        expect(flow.nodes[0].data.inputs.agentModel).toBe('chatXAI')
        expect(flow.nodes[0].data.inputs.agentModelConfig).toMatchObject({ agentModel: 'chatXAI', FLOWISE_CREDENTIAL_ID: xai.id })
        expect(changed).toHaveLength(1)
    })

    it('still swaps other model inputs when an Agent uses built-in tools', () => {
        const flow = {
            nodes: [
                {
                    data: {
                        name: 'agentAgentflow',
                        inputs: {
                            agentModel: 'chatOpenAI',
                            agentToolsBuiltInOpenAI: ['web_search_preview'],
                            llmModel: 'chatOpenAI',
                            conditionAgentModel: 'chatOpenAI'
                        }
                    }
                },
                { data: { inputs: { agentModel: 'chatOpenAI' } } }
            ],
            edges: []
        }
        const { changed } = agentflowWithYourKey(flow, catalog, [xai])
        expect(flow.nodes[0].data.inputs.agentModel).toBe('chatOpenAI')
        expect(flow.nodes[0].data.inputs.llmModel).toBe('chatXAI')
        expect(flow.nodes[0].data.inputs.conditionAgentModel).toBe('chatXAI')
        expect(flow.nodes[1].data.inputs.agentModel).toBe('chatXAI')
        expect(changed).toHaveLength(3)
    })

    it('fills a matching key on an Agent using built-in tools', () => {
        const flow = {
            nodes: [{ data: { inputs: { agentModel: 'chatOpenAI', agentToolsBuiltInOpenAI: ['web_search_preview'] } } }],
            edges: []
        }
        const { changed } = agentflowWithYourKey(flow, catalog, [openAI])
        expect(flow.nodes[0].data.inputs.agentModel).toBe('chatOpenAI')
        expect(flow.nodes[0].data.inputs.agentModelConfig).toEqual({ FLOWISE_CREDENTIAL_ID: openAI.id })
        expect(changed).toHaveLength(1)
    })

    it('Agentflow copies keep a supported model, fill one key, and leave several keys for selection', () => {
        const input = {
            nodes: [{ data: { inputs: { llmModel: 'chatOpenAI', llmModelConfig: { llmModel: 'chatOpenAI', temperature: 0.3 } } } }],
            edges: []
        }
        const before = structuredClone(input)
        const { flow, note } = templateForUse(input, 'AgentflowV2', catalog, [openAI])
        expect(flow.nodes[0].data.inputs.llmModelConfig).toEqual({
            ...input.nodes[0].data.inputs.llmModelConfig,
            FLOWISE_CREDENTIAL_ID: openAI.id
        })
        expect(note).toBeTruthy()
        expect(templateForUse(input, 'AgentflowV2', catalog, [openAI, openAI2])).toEqual({ flow: input, note: '' })
        expect(templateForUse(input, 'AgentflowV2', catalog, [])).toEqual({ flow: input, note: '' })
        expect(input).toEqual(before)
    })

    it('moves every hosted model that models.json no longer lists, for shipped chatflow and Agentflow V2 templates', () => {
        const root = path.join(__dirname, '../../../..')
        const models = JSON.parse(fs.readFileSync(path.join(root, 'packages/components/models.json'), 'utf8'))
        const listed = new Map(models.chat.map((item) => [item.name, new Set(item.models.map((model) => model.name))]))
        const local = new Set(['chatOllama', 'chatLocalAI'])
        const hostedModels = (flow) => {
            const rows = []
            for (const node of flow.nodes || []) {
                const data = node.data || {}
                const inputs = data.inputs || {}
                if (data.category === 'Chat Models' && typeof inputs.modelName === 'string') rows.push([data.name, inputs.modelName])
                for (const key of Object.keys(inputs)) {
                    if (!key.endsWith('Model') || typeof inputs[key] !== 'string') continue
                    const modelName = inputs[key + 'Config']?.modelName
                    if (typeof modelName === 'string') rows.push([inputs[key], modelName])
                }
            }
            return rows
        }
        const unlisted = (flow) =>
            hostedModels(flow).filter(
                ([component, modelName]) => listed.has(component) && !local.has(component) && !listed.get(component).has(modelName)
            )
        const groq = { id: 'key-groq', name: 'My Groq key', credentialName: 'groqApi' }
        const anthropic = { id: 'key-anthropic', name: 'My Anthropic key', credentialName: 'anthropicApi' }
        const google = { id: 'key-google', name: 'My Google key', credentialName: 'googleGenerativeAI' }
        const azure = { id: 'key-azure', name: 'My Azure key', credentialName: 'azureOpenAIApi' }
        const mistral = { id: 'key-mistral', name: 'My Mistral key', credentialName: 'mistralAIApi' }
        const cases = [[], [github], [xai], [openAI], [openAI, openAI2], [groq], [anthropic], [google], [azure], [mistral]]
        let shippedUnlisted = 0
        for (const [folder, type] of [
            ['chatflows', 'Chatflow'],
            ['agentflowsv2', 'AgentflowV2']
        ]) {
            const dir = path.join(root, 'packages/server/marketplaces', folder)
            for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
                const shipped = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
                shippedUnlisted += unlisted(shipped).length
                const localBefore = hostedModels(shipped).filter(([component]) => local.has(component))
                for (const credentials of cases) {
                    const { flow } = templateForUse(structuredClone(shipped), type, catalog, credentials)
                    expect({ file, credentials: credentials.map((item) => item.credentialName), unlisted: unlisted(flow) }).toEqual({
                        file,
                        credentials: credentials.map((item) => item.credentialName),
                        unlisted: []
                    })
                    expect(hostedModels(flow).filter(([component]) => local.has(component))).toEqual(localBefore)
                }
            }
        }
        expect(shippedUnlisted).toBeGreaterThan(0)
        // Every replacement the table makes is a model that models.json lists for that provider.
        for (const [folder, type] of [
            ['chatflows', 'Chatflow'],
            ['agentflowsv2', 'AgentflowV2']
        ]) {
            const dir = path.join(root, 'packages/server/marketplaces', folder)
            for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
                const shipped = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
                const { flow } = templateForUse(structuredClone(shipped), type, catalog, [])
                for (const [component, modelName] of hostedModels(flow)) {
                    if (listed.has(component)) expect(listed.get(component).has(modelName)).toBe(true)
                }
            }
        }
        for (const name of ['azureChatOpenAI', 'chatMistralAI']) expect(listed.get(name).size).toBeGreaterThan(0)
    })

    it('leaves a custom model name that the replacement table does not know', () => {
        const input = conversation()
        input.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName = 'my-private-deployment'
        const { flow, note } = templateForUse(input, 'Chatflow', catalog, [])
        expect(flow.nodes.find((node) => node.id === 'chatOpenAI_0').data.inputs.modelName).toBe('my-private-deployment')
        expect(note).toBe('')
    })
})

describe('template copies switch only to fully configured chat models', () => {
    const root = path.join(__dirname, '../../../..')
    // The checked-in component catalog. Its entries carry inputParams, so map each one to the shape
    // getNodesByCategory returns at runtime: inputs as a list, with the credential kept separately.
    const shipped = JSON.parse(fs.readFileSync(path.join(root, 'packages/cli/lib/project/components.json'), 'utf8'))
    const catalog = shipped
        .map((entry) => entry.data)
        .filter((data) => data?.category === 'Chat Models')
        .map((data) => {
            const params = Array.isArray(data.inputParams) ? data.inputParams : []
            const credential = params.find((param) => param?.type === 'credential')
            return {
                name: data.name,
                label: data.label,
                category: data.category,
                version: data.version,
                type: data.type,
                baseClasses: data.baseClasses,
                badge: data.badge,
                inputs: params.filter((param) => param?.type !== 'credential'),
                ...(credential ? { credential } : {})
            }
        })
    const labelOf = new Map(catalog.map((descriptor) => [descriptor.label, descriptor.name]))

    const modelRows = (flow) => {
        const rows = []
        for (const node of flow.nodes || []) {
            const data = node.data || {}
            const inputs = data.inputs || {}
            if (data.category === 'Chat Models') {
                rows.push({
                    component: data.name,
                    label: data.label || data.name,
                    inputs,
                    credential: data.credential || inputs[CREDENTIAL_INPUT]
                })
            }
            for (const key of Object.keys(inputs)) {
                if (!key.endsWith('Model')) continue
                const descriptor = catalog.find((item) => item.name === inputs[key])
                if (!descriptor) continue
                const config = inputs[key + 'Config'] || {}
                rows.push({ component: descriptor.name, label: descriptor.label, inputs: config, credential: config[CREDENTIAL_INPUT] })
            }
        }
        return rows
    }
    const emptyRequired = (component, inputs) => {
        const descriptor = catalog.find((item) => item.name === component)
        const params = Array.isArray(descriptor?.inputs) ? descriptor.inputs : descriptor?.inputParams || []
        return params
            .filter((param) => param?.name && param.type !== 'credential' && !param.optional && !param.hidden && !param.show && !param.hide)
            .filter((param) => {
                const value = inputs[param.name]
                return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
            })
            .map((param) => param.name)
    }

    it('never leaves a required input empty after a switch, and never announces a switch that did not happen', () => {
        const credentialTypes = new Map()
        for (const descriptor of catalog) {
            for (const name of descriptor.credential?.credentialNames || []) {
                if (!credentialTypes.has(name)) credentialTypes.set(name, descriptor.name)
            }
        }
        expect(credentialTypes.size).toBeGreaterThan(10)
        let switches = 0
        for (const [folder, type] of [
            ['chatflows', 'Chatflow'],
            ['agentflowsv2', 'AgentflowV2']
        ]) {
            const dir = path.join(root, 'packages/server/marketplaces', folder)
            for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
                const shipped = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
                const before = modelRows(shipped).map((row) => row.component)
                for (const credentialName of credentialTypes.keys()) {
                    const key = { id: 'key-' + credentialName, name: credentialName, credentialName }
                    const { flow, note } = templateForUse(structuredClone(shipped), type, catalog, [key])
                    const after = modelRows(flow)
                    const where = { file: folder + '/' + file, credentialName }
                    const empty = after.flatMap((row) => emptyRequired(row.component, row.inputs).map((name) => row.component + '.' + name))
                    expect({ ...where, empty }).toEqual({ ...where, empty: [] })
                    const switched = JSON.stringify(before.slice().sort()) !== JSON.stringify(after.map((row) => row.component).sort())
                    if (switched) switches += 1
                    // Only providers in PREFERRED_CHAT_MODELS are switch targets.
                    const allowed = new Set([
                        'chatOpenAI',
                        'chatAnthropic',
                        'chatXAI',
                        'chatGoogleGenerativeAI',
                        'chatMistralAI',
                        'groqChat',
                        'chatDeepseek',
                        'chatOpenRouter'
                    ])
                    const targets = after.map((row) => row.component).filter((component) => !before.includes(component))
                    expect({ ...where, outsideAllowlist: targets.filter((component) => !allowed.has(component)) }).toEqual({
                        ...where,
                        outsideAllowlist: []
                    })
                    const claim =
                        /^This template now uses (.+?)(?: \((.+?)\))? instead of (.+?), (?:with your key|pick your key on the card)\./.exec(
                            note
                        )
                    if (claim) {
                        const to = labelOf.get(claim[1]) || claim[1]
                        expect({ ...where, claimed: to, present: after.some((row) => row.component === to) }).toEqual({
                            ...where,
                            claimed: to,
                            present: true
                        })
                        expect({ ...where, switched }).toEqual({ ...where, switched: true })
                    }
                }
            }
        }
        expect(switches).toBeGreaterThan(0)
    })

    it('keeps the template provider when the only key is for a provider outside the switch list', () => {
        const credentialTypes = new Map()
        for (const descriptor of catalog) {
            for (const name of descriptor.credential?.credentialNames || []) {
                if (!credentialTypes.has(name)) credentialTypes.set(name, descriptor.name)
            }
        }
        const allowed = new Set([
            'chatOpenAI',
            'chatAnthropic',
            'chatXAI',
            'chatGoogleGenerativeAI',
            'chatMistralAI',
            'groqChat',
            'chatDeepseek',
            'chatOpenRouter'
        ])
        const outside = [...credentialTypes].filter(([, component]) => !allowed.has(component))
        expect(outside.length).toBeGreaterThan(5)
        for (const [folder, type] of [
            ['chatflows', 'Chatflow'],
            ['agentflowsv2', 'AgentflowV2']
        ]) {
            const dir = path.join(root, 'packages/server/marketplaces', folder)
            for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
                const shipped = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
                const before = modelRows(shipped).map((row) => row.component)
                for (const [credentialName, component] of outside) {
                    // A key for the template's own provider is filled in as before, so only other providers count.
                    if (before.includes(component)) continue
                    const key = { id: 'key-' + credentialName, name: credentialName, credentialName }
                    const { flow, note } = templateForUse(structuredClone(shipped), type, catalog, [key])
                    const where = { file: folder + '/' + file, credentialName }
                    expect({ ...where, components: modelRows(flow).map((row) => row.component) }).toEqual({ ...where, components: before })
                    expect({ ...where, claimsSwitch: /instead of .+, (?:with your key|pick your key on the card)/.test(note) }).toEqual({
                        ...where,
                        claimsSwitch: false
                    })
                }
            }
        }
    })

    it('lists each distinct model change for every shipped template with multiple destinations', () => {
        const supported = new Set(PREFERRED_CHAT_MODELS.map(([name]) => name))
        const credentialTypes = [
            ...new Set(catalog.filter((item) => supported.has(item.name)).flatMap((item) => item.credential?.credentialNames || []))
        ]
        expect(credentialTypes).toHaveLength(8)
        const keys = credentialTypes.map((credentialName) => ({ id: 'key-' + credentialName, credentialName }))
        const pairs = keys.flatMap((key, i) => keys.slice(i + 1).map((other) => [key, other]))
        const triples = keys.flatMap((key) =>
            keys.filter((other) => other !== key).map((other) => [key, { ...key, id: key.id + '-2' }, other])
        )
        const cases = [[], ...keys.map((key) => [key]), ...pairs, ...triples]
        const checked = { withKeys: 0, withoutKeys: 0, needsKey: 0 }
        for (const [folder, extension, type] of [
            ['packages/server/marketplaces/chatflows', '.json', 'Chatflow'],
            ['packages/server/marketplaces/agentflowsv2', '.json', 'AgentflowV2'],
            ['samples/chatflows', '.chatflow.json', 'Chatflow'],
            ['samples/harnesses', '.canvas.json', 'Harness'],
            ['samples/etl', '.pipeline.json', 'ETL']
        ]) {
            const dir = path.join(root, folder)
            for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(extension))) {
                const record = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
                const shipped = typeof record.flowData === 'string' ? JSON.parse(record.flowData) : record.flowData || record
                const before = modelRows(shipped)
                for (const credentials of cases) {
                    const { flow, note } = templateForUse(shipped, type, catalog, credentials)
                    const after = modelRows(flow)
                    const where = { file, keys: credentials.map((key) => key.credentialName) }
                    expect({ ...where, modelCount: after.length }).toEqual({ ...where, modelCount: before.length })
                    const destinations = new Set()
                    const entries = new Set()
                    const modelName = ({ inputs }) => inputs.customModel || inputs.modelName || inputs.model || ''
                    for (const [index, original] of before.entries()) {
                        const target = after[index]
                        const fromModel = modelName(original)
                        const toModel = modelName(target)
                        const switched = original.component !== target.component
                        if (!switched && fromModel === toModel) continue
                        destinations.add(JSON.stringify([target.component, toModel]))
                        const from = switched ? [original.label, fromModel].filter(Boolean).join(' ') : fromModel
                        const to = switched ? [target.label, toModel].filter(Boolean).join(' ') : toModel
                        const receivedKey = !original.credential && credentials.some(({ id }) => id === target.credential)
                        const marker = receivedKey
                            ? ' (using your key)'
                            : switched && !target.credential
                            ? ' (pick your key on the card)'
                            : ''
                        entries.add(`${from} → ${to}${marker}`)
                    }
                    if (destinations.size < 2) continue
                    checked[credentials.length ? 'withKeys' : 'withoutKeys']++
                    if ([...entries].some((entry) => entry.endsWith(' (pick your key on the card)'))) checked.needsKey++
                    const prefix = 'This template now uses updated models: '
                    const suffix = '. Save to keep it.'
                    expect({
                        ...where,
                        prefix: note.slice(0, prefix.length),
                        entries: note.slice(prefix.length, -suffix.length).split('; ').sort(),
                        suffix: note.slice(-suffix.length)
                    }).toEqual({
                        ...where,
                        prefix,
                        entries: [...entries].sort(),
                        suffix
                    })
                }
            }
        }
        expect(checked.withKeys).toBeGreaterThan(0)
        expect(checked.withoutKeys).toBeGreaterThan(0)
        expect(checked.needsKey).toBeGreaterThan(0)
    })
})

describe('template change note lists', () => {
    const agentflow = (name) =>
        JSON.parse(fs.readFileSync(path.join(__dirname, '../../../server/marketplaces/agentflowsv2', name + '.json'), 'utf8'))
    const catalog = () =>
        JSON.parse(fs.readFileSync(path.join(__dirname, '../../../cli/lib/project/components.json'), 'utf8')).map(({ data }) => ({
            ...data,
            inputs: data.inputParams
        }))

    it('lists each updated model in Agents Handoff without keys', () => {
        const { note } = templateForUse(agentflow('Agents Handoff'), 'AgentflowV2', catalog(), [])
        expect(note).toBe(
            'This template now uses updated models: gemini-2.0-flash → gemini-2.5-flash; claude-3-7-sonnet-latest → claude-haiku-4-5; llama-3.2-3b-preview → llama-3.3-70b-versatile. Save to keep it.'
        )
    })

    it('names every provider changed in Agents Handoff with one saved OpenAI key', () => {
        const { note } = templateForUse(agentflow('Agents Handoff'), 'AgentflowV2', catalog(), [openAI])
        expect(note).toBe(
            'This template now uses OpenAI (gpt-4.1-mini) instead of Google Gemini (gemini-2.0-flash), Anthropic Claude (claude-3-7-sonnet-latest) and Groq (llama-3.2-3b-preview), with your key. Save to keep it.'
        )
        expect(note.match(/Save to keep it\./g)).toHaveLength(1)
    })

    it('groups the provider switches and model update to the same destination in Agents Handoff with one Anthropic key', () => {
        const { note } = templateForUse(agentflow('Agents Handoff'), 'AgentflowV2', catalog(), [
            { id: 'key-anthropic', credentialName: 'anthropicApi' }
        ])
        expect(note).toBe(
            'This template now uses Anthropic Claude (claude-haiku-4-5) with your key instead of OpenAI (gpt-4o-mini), Google Gemini (gemini-2.0-flash), Groq (llama-3.2-3b-preview) and claude-3-7-sonnet-latest. Save to keep it.'
        )
    })

    it('lists each original model change in Agents Handoff with Anthropic and Groq keys', () => {
        const { note } = templateForUse(agentflow('Agents Handoff'), 'AgentflowV2', catalog(), [
            { id: 'key-anthropic', credentialName: 'anthropicApi' },
            { id: 'key-groq', credentialName: 'groqApi' }
        ])
        expect(note).toBe(
            'This template now uses updated models: OpenAI gpt-4o-mini → Anthropic Claude claude-haiku-4-5 (using your key); Google Gemini gemini-2.0-flash → Anthropic Claude claude-haiku-4-5 (using your key); claude-3-7-sonnet-latest → claude-haiku-4-5 (using your key); llama-3.2-3b-preview → llama-3.3-70b-versatile (using your key). Save to keep it.'
        )
    })

    it('marks the Refund and General agents for key selection when Agents Handoff has two OpenAI keys and one Anthropic key', () => {
        const anthropic = { id: 'key-anthropic', credentialName: 'anthropicApi' }
        const { flow, note } = templateForUse(agentflow('Agents Handoff'), 'AgentflowV2', catalog(), [openAI, openAI2, anthropic])
        const selections = flow.nodes
            .filter(({ data }) => data.inputs?.agentModel)
            .map(({ data }) => [data.label, data.inputs.agentModel, data.inputs.agentModelConfig[CREDENTIAL_INPUT]])
        expect(selections).toEqual([
            ['Refund Agent', 'chatOpenAI', undefined],
            ['Sales Agent', 'chatAnthropic', anthropic.id],
            ['General Agent', 'chatOpenAI', undefined]
        ])
        expect(note).toBe(
            'This template now uses updated models: Google Gemini gemini-2.0-flash → OpenAI gpt-4.1-mini (pick your key on the card); Groq llama-3.2-3b-preview → OpenAI gpt-4.1-mini (pick your key on the card); claude-3-7-sonnet-latest → claude-haiku-4-5 (using your key). Save to keep it.'
        )
    })

    it.each([
        ['with your key', [openAI]],
        ['with a key you pick on the card', [openAI, { ...openAI, id: 'another-openai-key' }]]
    ])('joins provider changes and model updates in one note (%s)', (keyText, keys) => {
        const flow = {
            nodes: [
                { id: 'a', data: { inputs: { agentModel: 'chatAnthropic', agentModelConfig: { modelName: 'claude-3-7-sonnet-latest' } } } },
                {
                    id: 'b',
                    data: { name: 'chatOpenAI', category: 'Chat Models', credential: 'existing', inputs: { modelName: 'gpt-3.5-turbo' } }
                }
            ],
            edges: []
        }
        const { note } = templateForUse(flow, 'AgentflowV2', specs, keys)
        expect(note).toBe(
            `This template now uses ChatOpenAI (gpt-4.1-mini) ${keyText} instead of ChatAnthropic (claude-3-7-sonnet-latest) and gpt-3.5-turbo. Save to keep it.`
        )
        expect(note.match(/This template now uses/g)).toHaveLength(1)
        expect(note.match(/Save to keep it\./g)).toHaveLength(1)
    })

    it('lists distinct original models when two switches have the same provider and destination', () => {
        const { note } = templateForUse(agentflow('Supervisor Worker'), 'AgentflowV2', catalog(), [
            { id: 'key-anthropic', credentialName: 'anthropicApi' }
        ])
        expect(note).toBe(
            'This template now uses Anthropic Claude (claude-haiku-4-5) instead of OpenAI (gpt-4o-mini), Google Gemini (gemini-2.5-flash-preview-05-20) and OpenAI (gpt-4.1), with your key. Save to keep it.'
        )
    })

    it('puts a provider switch and two model updates in one list', () => {
        const { note } = templateForUse(agentflow('Deep Research With Subagents'), 'AgentflowV2', catalog(), [
            { id: 'key-gemini', credentialName: 'googleGenerativeAI' }
        ])
        expect(note).toBe(
            'This template now uses Google Gemini (gemini-2.5-flash) with your key instead of Anthropic Claude (claude-sonnet-4-0), gemini-2.5-flash-preview-05-20 and gemini-2.0-flash-lite. Save to keep it.'
        )
    })
})

it('keeps the filled-in key sentence when Conversation Chain also updates its model', () => {
    const { note } = templateForUse(conversation(), 'Chatflow', catalog, [openAI])
    expect(note).toBe(
        'Your key is filled in on the chat model card. This template now uses gpt-4.1-mini instead of gpt-3.5-turbo-16k, a current model. Save to keep it.'
    )
})

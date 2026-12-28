const mockProviderConfigs: Record<string, any>[] = []

class MockProvider {
    constructor(fields: Record<string, any>) {
        mockProviderConfigs.push(fields)
    }
}

class MockResponse {
    fields: Record<string, any> | undefined

    constructor(fields?: Record<string, any>) {
        this.fields = fields
    }

    invocationParams(): Record<string, any> {
        return {}
    }
}

jest.mock('@langchain/openai', () => ({
    ChatOpenAI: MockProvider,
    AzureChatOpenAI: MockProvider,
    ChatOpenAIResponses: MockResponse,
    ChatOpenAICompletions: MockProvider
}))
jest.mock('@langchain/deepseek', () => ({ ChatDeepSeek: MockProvider }))
jest.mock('@langchain/ollama', () => ({ ChatOllama: MockProvider }))
jest.mock('@langchain/community/chat_models/togetherai', () => ({ ChatTogetherAI: MockProvider }))
jest.mock('@langchain/community/chat_models/alibaba_tongyi', () => ({ ChatAlibabaTongyi: MockProvider }))
jest.mock('@langchain/community/chat_models/ibm', () => ({ ChatWatsonx: MockProvider }))
jest.mock('@langchain/community/chat_models/perplexity', () => ({ ChatPerplexity: MockProvider }))
jest.mock('@langchain/groq', () => ({ ChatGroq: MockProvider }))
jest.mock('@langchain/anthropic', () => ({ ChatAnthropic: MockProvider }))
jest.mock('@langchain/aws', () => ({ ChatBedrockConverse: MockProvider }))
jest.mock('@langchain/baidu-qianfan', () => ({ ChatBaiduQianfan: MockProvider }))
jest.mock('@langchain/cohere', () => ({ ChatCohere: MockProvider }))
jest.mock('@langchain/google-genai', () => ({ ChatGoogleGenerativeAI: MockProvider }))
jest.mock('@langchain/google-vertexai', () => ({ ChatVertexAI: MockProvider }))
jest.mock('@langchain/mistralai', () => ({ ChatMistralAI: MockProvider }))
jest.mock('@langchain/xai', () => ({ ChatXAI: MockProvider }))
jest.mock('./ChatHuggingFace/core', () => ({ HuggingFaceInference: MockProvider }))
jest.mock('../../src/google-utils', () => ({
    buildGoogleCredentials: jest.fn().mockResolvedValue({})
}))
jest.mock('../../src/awsToolsUtils', () => ({
    getAWSCredentialConfig: jest.fn().mockResolvedValue({
        credentials: { accessKeyId: 'made-up-access-key', secretAccessKey: 'made-up-secret-key' }
    })
}))
jest.mock('../../src/anthropicUtils', () => ({
    supportsSamplingParams: jest.fn().mockReturnValue(true)
}))
jest.mock('../../src/modelLoader', () => ({
    MODEL_TYPE: { CHAT: 'chat' },
    getModels: jest.fn().mockResolvedValue([]),
    getRegions: jest.fn().mockResolvedValue([])
}))
jest.mock('./AWSBedrock/utils', () => ({
    validateEndpointHost: jest.fn().mockReturnValue({}),
    discoverInferenceProfiles: jest.fn().mockResolvedValue(new Set()),
    resolveBedrockModel: jest.fn().mockResolvedValue({ modelId: 'made-up-model' }),
    getStopSeqUnsupportedModels: jest.fn().mockResolvedValue(new Set()),
    normalizeBedrockError: jest.fn((error) => error)
}))
jest.mock('../../src/httpSecurity', () => ({
    checkDenyList: jest.fn().mockResolvedValue(undefined)
}))
jest.mock('../../src/utils', () => {
    const actual = jest.requireActual('../../src/utils')
    return {
        ...actual,
        getCredentialData: jest.fn().mockResolvedValue({
            openAIApiKey: 'made-up-key',
            azureOpenAIApiKey: 'made-up-key',
            azureOpenAIApiInstanceName: 'made-up-instance',
            azureOpenAIApiDeploymentName: 'made-up-deployment',
            azureOpenAIApiVersion: 'made-up-version',
            deepseekApiKey: 'made-up-key',
            togetherAIApiKey: 'made-up-key',
            nvidiaNIMApiKey: 'made-up-key',
            cometApiKey: 'made-up-key',
            groqApiKey: 'made-up-key',
            localAIApiKey: 'made-up-key',
            litellmApiKey: 'made-up-key',
            cerebrasApiKey: 'made-up-key',
            anthropicApiKey: 'made-up-key',
            alibabaApiKey: 'made-up-key',
            qianfanAccessKey: 'made-up-key',
            qianfanSecretKey: 'made-up-key',
            cohereApiKey: 'made-up-key',
            fireworksApiKey: 'made-up-key',
            googleGenerativeAPIKey: 'made-up-key',
            huggingFaceApiKey: 'hf_made-up-key',
            version: 'made-up-version',
            serviceUrl: 'https://made-up.example',
            projectId: 'made-up-project',
            watsonxAIAuthType: 'iam',
            watsonxAIApikey: 'made-up-key',
            watsonxAIBearerToken: 'made-up-token',
            mistralAIAPIKey: 'made-up-key',
            perplexityApiKey: 'made-up-key',
            sambanovaApiKey: 'made-up-key',
            xaiApiKey: 'made-up-key'
        })
    }
})

const nodeClasses = [
    require('./ChatOpenAI/ChatOpenAI').nodeClass,
    require('./AzureChatOpenAI/AzureChatOpenAI').nodeClass,
    require('./ChatOpenAICustom/ChatOpenAICustom').nodeClass,
    require('./ChatOpenRouter/ChatOpenRouter').nodeClass,
    require('./Deepseek/Deepseek').nodeClass,
    require('./ChatOllama/ChatOllama').nodeClass,
    require('./ChatTogetherAI/ChatTogetherAI').nodeClass,
    require('./ChatNvdiaNIM/ChatNvdiaNIM').nodeClass,
    require('./ChatCometAPI/ChatCometAPI').nodeClass,
    require('./Groq/Groq').nodeClass,
    require('./ChatLocalAI/ChatLocalAI').nodeClass,
    require('./ChatLitellm/ChatLitellm').nodeClass,
    require('./ChatCerebras/ChatCerebras').nodeClass,
    require('./ChatAnthropic/ChatAnthropic').nodeClass,
    require('./ChatGoogleVertexAI/ChatGoogleVertexAI').nodeClass,
    require('./ChatAlibabaTongyi/ChatAlibabaTongyi').nodeClass,
    require('./ChatBaiduWenxin/ChatBaiduWenxin').nodeClass,
    require('./ChatCohere/ChatCohere').nodeClass,
    require('./ChatFireworks/ChatFireworks').nodeClass,
    require('./ChatGoogleGenerativeAI/ChatGoogleGenerativeAI').nodeClass,
    require('./ChatHuggingFace/ChatHuggingFace').nodeClass,
    require('./ChatIBMWatsonx/ChatIBMWatsonx').nodeClass,
    require('./ChatMistral/ChatMistral').nodeClass,
    require('./ChatPerplexity/ChatPerplexity').nodeClass,
    require('./ChatSambanova/ChatSambanova').nodeClass,
    require('./ChatXAI/ChatXAI').nodeClass,
    require('./AWSBedrock/AWSChatBedrock').nodeClass
]

const temperatureCases: [unknown, number | undefined][] = [
    ['', undefined],
    [undefined, undefined],
    ['abc', undefined],
    ['0.7oops', undefined],
    ['0', 0],
    [0, 0],
    ['0.7', 0.7]
]

const cases = nodeClasses.flatMap((NodeClass, nodeIndex) =>
    temperatureCases.map(([temperature, expected]) => ({ NodeClass, nodeIndex, temperature, expected }))
)

test.each(cases)('node $nodeIndex passes optional temperature $temperature', async ({ NodeClass, temperature, expected }) => {
    mockProviderConfigs.length = 0
    const node = new NodeClass()

    await node.init(
        {
            id: 'made-up-node',
            credential: 'made-up-credential',
            inputs: { modelName: 'made-up-model', streaming: false, temperature }
        },
        '',
        {}
    )

    expect(mockProviderConfigs).toHaveLength(1)
    const config = mockProviderConfigs[0]
    if (expected === undefined) expect(config).not.toHaveProperty('temperature')
    else expect(config.temperature).toBe(expected)
})

test.each(['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6'])('%s offers adaptive thinking inputs', (modelName) => {
    const { nodeClass: NodeClass } = require('./ChatAnthropic/ChatAnthropic')
    const node = new NodeClass()

    for (const name of ['adaptiveThinking', 'thinkingEffort']) {
        expect(node.inputs.find((input: any) => input.name === name).show.modelName).toContain(modelName)
    }
    for (const name of ['extendedThinking', 'budgetTokens']) {
        expect(node.inputs.find((input: any) => input.name === name).hide.modelName).toContain(modelName)
    }
})

describe('Anthropic thinking configuration', () => {
    const alwaysOnModels = [
        'claude-fable-5',
        'claude-fable-5-1',
        'claude-fable-5-2',
        'claude-opus-5-5',
        'claude-opus-5-6',
        'claude-sonnet-5-5',
        'claude-sonnet-5-6'
    ]

    async function initAnthropic(modelName: string, inputs: Record<string, unknown> = {}) {
        const { nodeClass: NodeClass } = require('./ChatAnthropic/ChatAnthropic')
        mockProviderConfigs.length = 0
        await new NodeClass().init(
            {
                id: 'made-up-node',
                credential: 'made-up-credential',
                inputs: { modelName, temperature: '0.7', ...inputs }
            },
            '',
            {}
        )
        expect(mockProviderConfigs).toHaveLength(1)
        return mockProviderConfigs[0]
    }

    test.each(alwaysOnModels)('%s defaults to adaptive thinking', async (modelName) => {
        const config = await initAnthropic(modelName)
        expect(config.thinking).toEqual({ type: 'adaptive' })
        expect(config).not.toHaveProperty('temperature')
        expect(config).not.toHaveProperty('outputConfig')
    })

    test.each(alwaysOnModels)('%s uses adaptive thinking with the toggle off and saved manual settings', async (modelName) => {
        const config = await initAnthropic(modelName, {
            adaptiveThinking: false,
            extendedThinking: true,
            budgetTokens: '4096',
            thinkingEffort: 'max'
        })
        expect(config.thinking).toEqual({ type: 'adaptive' })
        expect(config).not.toHaveProperty('outputConfig')
    })

    test.each(alwaysOnModels)('%s preserves adaptive thinking effort', async (modelName) => {
        const config = await initAnthropic(modelName, {
            adaptiveThinking: true,
            thinkingEffort: 'high',
            extendedThinking: true,
            budgetTokens: '4096'
        })
        expect(config.thinking).toEqual({ type: 'adaptive' })
        expect(config.outputConfig).toEqual({ effort: 'high' })
    })

    test.each(['claude-haiku-5-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-sonnet-4-5'])(
        '%s keeps default thinking configuration unchanged',
        async (modelName) => {
            const config = await initAnthropic(modelName)
            expect(config).not.toHaveProperty('thinking')
            expect(config).not.toHaveProperty('outputConfig')
            expect(config.temperature).toBe(0.7)
        }
    )

    test('preserves manual extended thinking for models that support it', async () => {
        const config = await initAnthropic('claude-sonnet-4-5', { extendedThinking: true, budgetTokens: '4096' })
        expect(config.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 })
        expect(config).not.toHaveProperty('outputConfig')
        expect(config).not.toHaveProperty('temperature')
    })
})

describe('Vertex AI model location', () => {
    async function initVertex(inputs: Record<string, unknown>) {
        const { nodeClass: NodeClass } = require('./ChatGoogleVertexAI/ChatGoogleVertexAI')
        mockProviderConfigs.length = 0
        await new NodeClass().init({ id: 'made-up-node', inputs }, '', {})
        expect(mockProviderConfigs).toHaveLength(1)
        return mockProviderConfigs[0]
    }

    test.each([
        'claude-opus-5-6',
        'claude-sonnet-5-6',
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'claude-haiku-5-5',
        'claude-fable-5-2',
        'claude-fable-5-1',
        'claude-fable-5',
        'claude-opus-5',
        'claude-sonnet-5',
        'claude-opus-4-8',
        'claude-opus-4-7',
        'claude-opus-5-6@20261221'
    ])('%s defaults to global when Region is blank', async (modelName) => {
        const config = await initVertex({ modelName, region: '' })
        expect(config.location).toBe('global')
    })

    test.each([
        'claude-opus-4-6',
        'claude-opus-4-5',
        'claude-opus-4-5@20251101',
        'claude-opus-4-1@20250805',
        'claude-opus-4@20250514',
        'claude-sonnet-4-6',
        'claude-sonnet-4-5@20250929',
        'claude-sonnet-4@20250514',
        'claude-haiku-4-5',
        'claude-haiku-4-5@20251001',
        'gemini-3-flash-preview'
    ])('%s keeps the provider default when Region is blank', async (modelName) => {
        const config = await initVertex({ modelName, region: '' })
        expect(config).not.toHaveProperty('location')
    })

    test('defaults to global when Region is absent', async () => {
        const config = await initVertex({ modelName: 'claude-opus-5-6' })
        expect(config.location).toBe('global')
    })

    test.each(['us', 'eu', 'global', 'us-east5'])('preserves the explicit Region %s', async (region) => {
        const config = await initVertex({ modelName: 'claude-sonnet-5-6', region })
        expect(config.location).toBe(region)
    })

    test.each([
        ['gemini-3-flash-preview', 'claude-sonnet-5-6', 'global'],
        ['claude-sonnet-4-6', 'claude-fable-5-2', 'global'],
        ['claude-opus-5-6', 'claude-haiku-4-5@20251001', undefined],
        ['claude-opus-5-6', 'gemini-3-flash-preview', undefined]
    ])('uses the resolved custom model %s → %s for location', async (modelName, customModelName, location) => {
        const config = await initVertex({ modelName, customModelName, region: '' })
        expect(config.modelName).toBe(customModelName)
        if (location === undefined) expect(config).not.toHaveProperty('location')
        else expect(config.location).toBe(location)
    })

    test('preserves an explicit Region with a custom model', async () => {
        const config = await initVertex({ modelName: 'gemini-3-flash-preview', customModelName: 'claude-opus-5-6', region: 'eu' })
        expect(config.location).toBe('eu')
    })
})

// Outcome labels for the first-run chooser. Routes stay the existing canvases.
// Legacy agentflows (V1) stay off this list. The agentflows page shows a Legacy link only when one already exists.

export const HARNESS_LABEL = 'Harness · Agent Team'

export const BUILD_CHOOSER_KEY = 'cuttlely.dismissed.buildChooser'

export const BRING_YOUR_FLOWS_URL = 'https://github.com/cuttlely/cuttlely/blob/main/docs/bring-your-flows.md'

export const BUILD_CHOICES = [
    {
        id: 'harness',
        outcome: 'Agent team',
        product: 'Harness',
        label: HARNESS_LABEL,
        createPath: '/harnesscanvas',
        permission: 'chatflows:create'
    },
    {
        id: 'chatflow',
        outcome: 'Chat / simple AI app',
        product: 'Chatflow',
        label: 'Chatflow',
        createPath: '/canvas',
        permission: 'chatflows:create'
    },
    {
        id: 'agentflow',
        outcome: 'Workflow / automation',
        product: 'Agentflow',
        label: 'Agentflow',
        createPath: '/v2/agentcanvas',
        permission: 'agentflows:create'
    },
    {
        id: 'etl',
        outcome: 'Knowledge / data pipeline',
        product: 'ETL',
        label: 'ETL',
        createPath: '/etlcanvas',
        permission: 'chatflows:create'
    }
]

const CHATFLOW_STARTER_MODEL = 'A chat model credential for OpenAI, Anthropic, xAI, Google Gemini, Mistral, Groq, DeepSeek or OpenRouter.'
const CHATFLOW_STARTER_SWITCH =
    'The example starts on OpenAI and fills in your OpenAI key if you have exactly one. If you have no OpenAI key, it can switch to another listed provider you have a key for.'

export const STARTER_TEMPLATES = {
    harness: [
        {
            type: 'Harness',
            templateName: 'Calculator Harness',
            does: 'The smallest working agent team: a lead agent hands arithmetic to one calculator specialist.',
            needs: 'A chat model credential (the sample is set to xAI Grok; you can switch the model).'
        },
        {
            type: 'Harness',
            templateName: 'Research Harness',
            does: 'A researcher specialist answers questions from a small handbook that comes with the sample.',
            needs: 'A chat model credential. No database and no upload.'
        }
    ],
    chatflow: [
        {
            type: 'Chatflow',
            templateName: 'Conversation Chain',
            does: 'A basic chat assistant that remembers the conversation.',
            needs: `${CHATFLOW_STARTER_MODEL} ${CHATFLOW_STARTER_SWITCH}`
        },
        {
            type: 'Chatflow',
            templateName: 'Tool Agent',
            does: 'A chat assistant that can use a calculator and web search.',
            needs: `${CHATFLOW_STARTER_MODEL} You also need a SerpAPI credential. ${CHATFLOW_STARTER_SWITCH}`
        }
    ],
    agentflow: [
        {
            type: 'AgentflowV2',
            templateName: 'Translator',
            does: 'A two-step workflow that translates text from one language to another.',
            needs: 'A chat model credential.'
        },
        {
            type: 'AgentflowV2',
            templateName: 'Simple RAG',
            does: 'An agent that looks up your documents before it answers.',
            needs: 'A chat model credential and a document store with your files.'
        }
    ],
    etl: [
        {
            type: 'ETL',
            templateName: 'Bakery Handbook',
            does: 'Reads a sample handbook, splits it into passages and stores them for search.',
            needs: 'Nothing to set up: it uses local embeddings, so no API key.'
        },
        {
            type: 'ETL',
            templateName: 'Outdoor Catalog',
            does: 'Loads a sample product CSV and stores it for search.',
            needs: 'Nothing to set up: it uses local embeddings, so no API key.'
        }
    ]
}

export const starterUse = (starter) => starter.type + ':' + starter.templateName

export const starterTarget = (use) => {
    for (const choice of BUILD_CHOICES) {
        const starter = STARTER_TEMPLATES[choice.id].find((item) => starterUse(item) === use)
        if (starter) return { kind: choice.id, starter, createPath: choice.createPath, permission: choice.permission }
    }
    return null
}

export const GLOSSARY = [
    [
        'Harnesses',
        'an agent team your app can call. The sidebar says Harness · Agent Team: Harness Prime and specialists, called by name from a chatflow.'
    ],
    ['Chatflows', 'one chatbot or a simple flow you chat with.'],
    ['Agentflows', 'a multi-step workflow. Older legacy agentflows still run and open, but new ones always use the current canvas.'],
    [
        'Import',
        'Use Import Cuttlely JSON on Chatflows or Load Cuttlely JSON in the canvas menu. Both accept compatible Flowise exports. A simple Langflow chat (one model and an optional prompt) loads from its own button. Any other Langflow graph says it is not supported yet.'
    ],
    ['Credentials', 'stay in this app. An import does not copy API keys. Create the credential, then select it on the chat model.']
]

export const chooserIsOpen = ({ dismissed, pinned }) => Boolean(pinned) || !dismissed

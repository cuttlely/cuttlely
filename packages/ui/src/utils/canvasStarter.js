import { initNode } from '@/utils/nodePlacement'
import { withNewNodeDefaults } from './newNodeDefaults'
import { estimateNodeSize, freeSpot } from './tidyHarnessLayout'
import { compactCardHeight } from './buildWithAI'

// Agentflow cards show a title, model badges and tool rows; their settings live in a dialog in both looks.
export function newNodeSize(data, { look = 'classic', isAgentflow = false } = {}) {
    // An empty Agentflow note uses the textarea's intrinsic width plus card padding.
    if (data?.name === 'stickyNoteAgentflow') {
        return { width: 230, height: 62 }
    }
    if (data?.type === 'StickyNote' || data?.name === 'stickyNote') {
        return { width: 300, height: 42 }
    }
    if (data?.type === 'Iteration' || data?.name === 'iterationAgentflow') {
        return { width: 300, height: 250 }
    }
    if (isAgentflow) {
        const inputs = data.inputs || {}
        const models = ['llmModel', 'agentModel', 'conditionAgentModel'].filter((key) => inputs[key] && inputs[key + 'Config']).length
        const ordinaryTools = ['llmTools', 'agentTools', 'agentKnowledgeVSEmbeddings'].filter((key) => inputs[key]?.length).length
        const builtInTools = ['agentToolsBuiltInOpenAI', 'agentToolsBuiltInGemini', 'agentToolsBuiltInAnthropic'].filter((key) => {
            let tools = inputs[key]
            if (typeof tools === 'string') {
                try {
                    tools = JSON.parse(tools)
                } catch {
                    return false
                }
            }
            return Array.isArray(tools) && tools.length > 0
        }).length
        const toolRows = ordinaryTools + builtInTools
        const selectedTool = inputs.selectedTool || inputs.toolAgentflowSelectedTool ? 1 : 0
        return {
            width: 260,
            height: Math.max(80 + models * 32 + (toolRows + selectedTool) * 28, (data.outputAnchors?.length || 0) * 20 + 60)
        }
    }
    return look === 'panel' ? { width: 260, height: compactCardHeight(data) } : estimateNodeSize(data)
}

// Initialise the private catalog object before measuring the card that will be drawn.
export function placeNewNode(nodeData, newNodeId, position, existing, { isHarness, look = 'classic' } = {}) {
    const data = withNewNodeDefaults(initNode(nodeData, newNodeId), isHarness)
    return { data, position: freeSpot(position, newNodeSize(data, { look }), existing) }
}

export function starterSteps(kind, nodes = [], edges = [], saved = false) {
    if (kind === 'agentflow') {
        return [
            { label: 'Start is ready', done: true },
            { label: 'Add an Agent or LLM node: click + at the top left and drag it in', done: nodes.length > 1 },
            { label: 'Connect Start to it', done: edges.length > 0 },
            { label: 'Save, then test with the chat button', done: Boolean(saved) }
        ]
    }
    if (kind !== 'harness') return []
    const leads = new Set(nodes.filter((node) => node.data?.name === 'harnessChief').map((node) => node.id))
    const specialists = new Set(nodes.filter((node) => node.data?.name === 'harnessSpecialist').map((node) => node.id))
    return [
        { label: 'Add a team lead (Harness Prime)', done: leads.size > 0, action: 'harnessChief', actionLabel: 'Add' },
        {
            label: 'Add a specialist and connect it to the team lead',
            done: edges.some((edge) => specialists.has(edge.source) && leads.has(edge.target)),
            action: 'harnessSpecialist',
            actionLabel: 'Add specialist'
        },
        {
            label: 'Connect a chat model to the team lead',
            done: edges.some((edge) => leads.has(edge.target) && edge.targetHandle?.startsWith(`${edge.target}-input-chatModel-`))
        },
        { label: 'Save, then test in the chat', done: Boolean(saved) }
    ]
}

export const CANVAS_STARTER_EVENT = 'cuttlely-canvas-starter'
export const canvasStarterKey = (userId) => (userId ? `cuttlely.canvasStarter.${userId}` : null)
const isGuideKind = (kind) => kind === 'harness' || kind === 'agentflow'

function readDismissals(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key))
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    } catch {
        return {}
    }
}

export function isStarterDismissed(userId, kind) {
    const key = canvasStarterKey(userId)
    return Boolean(key && isGuideKind(kind) && readDismissals(key)[kind] === true)
}

// Setting false clears only this kind. Hosts listen for the event and read the preference again.
export function setStarterDismissed(userId, kind, dismissed = true) {
    const key = canvasStarterKey(userId)
    if (!key || !isGuideKind(kind)) return
    const value = readDismissals(key)
    if (dismissed) value[kind] = true
    else delete value[kind]
    try {
        localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Storage can be unavailable in a restricted browser session.
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CANVAS_STARTER_EVENT))
}

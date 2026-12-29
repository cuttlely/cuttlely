/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import {
    canvasStarterKey,
    CANVAS_STARTER_EVENT,
    isStarterDismissed,
    placeNewNode,
    newNodeSize,
    setStarterDismissed,
    starterSteps
} from './canvasStarter'
import { estimateNodeSize, freeSpot } from './tidyHarnessLayout'

const catalogEntry = () => ({
    name: 'postgreSQLMCP',
    label: 'PostgreSQL MCP',
    type: 'PostgreSQL MCP Tool',
    baseClasses: ['Tool'],
    inputs: [
        { name: 'notes', label: 'Notes', type: 'string', rows: 8 },
        { name: 'rules', label: 'Rules', type: 'string', rows: 8 },
        { name: 'mcpActions', type: 'asyncMultiOptions', default: '' },
        { name: 'allowDashflowDatasets', type: 'boolean', default: false },
        { name: 'attached', label: 'Attached', type: 'Tool' }
    ]
})

const intersects = (a, b) =>
    a.position.x < b.position.x + b.size.width &&
    a.position.x + a.size.width > b.position.x &&
    a.position.y < b.position.y + b.size.height &&
    a.position.y + a.size.height > b.position.y

it('sizes the initialised card, not the catalog entry', () => {
    const origin = { x: 147, y: 93 }
    const first = placeNewNode(catalogEntry(), 'pg_0', origin, [], { isHarness: true, look: 'classic' })
    expect(first.position).toBe(origin)
    expect(first.data.inputParams).toHaveLength(4)
    expect(first.data.inputAnchors).toHaveLength(1)
    expect(first.data.inputs.mcpActions).toBe('["query"]')
    expect(first.data.inputs.allowDashflowDatasets).toBe(false)
    expect(first.data.id).toBe('pg_0')
    expect(first.data.name).toBe('postgreSQLMCP')
    const size = estimateNodeSize(first.data)
    // Side columns leave room above the short catalog estimate, inside the actual tall card.
    const obstacles = [
        { id: 'pg_0', ...first },
        { id: 'right', position: { x: origin.x + size.width + 24, y: origin.y - 10000 }, width: 10000, height: 20000 },
        { id: 'left', position: { x: origin.x - size.width - 10024, y: origin.y - 10000 }, width: 10000, height: 20000 }
    ]
    const second = placeNewNode(catalogEntry(), 'pg_1', origin, obstacles, { isHarness: true, look: 'classic' })
    const candidate = { position: second.position, size: estimateNodeSize(second.data) }
    expect(intersects(candidate, { position: first.position, size })).toBe(false)
    expect(estimateNodeSize(catalogEntry()).height).toBeLessThan(size.height)
    const oldPosition = freeSpot(origin, estimateNodeSize(catalogEntry()), obstacles)
    expect(intersects({ position: oldPosition, size }, { position: first.position, size })).toBe(true)
    expect(second.data.inputs.allowDashflowDatasets).toBe(false)
    expect(second.data.inputAnchors[0].id).toBe('pg_1-input-attached-Tool')
})

describe('starter guide steps', () => {
    const lead = { id: 'lead', data: { name: 'harnessChief' } }
    const specialist = { id: 'specialist', data: { name: 'harnessSpecialist' } }
    const model = { id: 'model', data: { name: 'chatOpenAI' } }

    it('steps per kind', () => {
        const harness = starterSteps('harness')
        expect(harness.map((step) => step.label)).toEqual([
            'Add a team lead (Harness Prime)',
            'Add a specialist and connect it to the team lead',
            'Connect a chat model to the team lead',
            'Save, then test in the chat'
        ])
        expect(harness.map((step) => step.done)).toEqual([false, false, false, false])
        expect(harness[0]).toMatchObject({ action: 'harnessChief', actionLabel: 'Add' })
        expect(harness[1]).toMatchObject({ action: 'harnessSpecialist', actionLabel: 'Add specialist' })
        const agentflow = starterSteps('agentflow', [{ id: 'start' }])
        expect(agentflow.map((step) => step.label)).toEqual([
            'Start is ready',
            'Add an Agent or LLM node: click + at the top left and drag it in',
            'Connect Start to it',
            'Save, then test with the chat button'
        ])
        expect(agentflow.map((step) => step.done)).toEqual([true, false, false, false])
        expect(
            starterSteps('agentflow', [{ id: 'start' }, { id: 'agent' }], [{ source: 'start', target: 'agent' }], true).every((s) => s.done)
        ).toBe(true)
        expect(starterSteps('chatflow')).toEqual([])
    })

    it('requires specialist wiring and a model input on a real team lead', () => {
        const nodes = [lead, specialist, model]
        const before = JSON.stringify(nodes)
        expect(starterSteps('harness', nodes).map((step) => step.done)).toEqual([true, false, false, false])
        const specialistEdge = { source: specialist.id, target: lead.id }
        const modelEdge = { source: model.id, target: lead.id, targetHandle: `${lead.id}-input-chatModel-BaseChatModel` }
        const edges = [specialistEdge, modelEdge]
        expect(starterSteps('harness', nodes, edges, true).map((step) => step.done)).toEqual([true, true, true, true])
        expect(starterSteps('harness', nodes, [{ source: lead.id, target: specialist.id }])[1].done).toBe(false)
        expect(starterSteps('harness', nodes, [{ ...modelEdge, targetHandle: 'lead-input-other-BaseChatModel' }])[2].done).toBe(false)
        expect(starterSteps('harness', nodes, [{ ...modelEdge, target: 'absent' }])[2].done).toBe(false)
        expect(JSON.stringify(nodes)).toBe(before)
        expect(edges).toEqual([specialistEdge, modelEdge])
    })
})

describe('starter guide preferences', () => {
    beforeEach(() => localStorage.clear())

    it('dismissal per user and kind', () => {
        expect(canvasStarterKey('demo-a')).toBe('cuttlely.canvasStarter.demo-a')
        expect(isStarterDismissed('demo-a', 'harness')).toBe(false)
        setStarterDismissed('demo-a', 'harness')
        expect(JSON.parse(localStorage.getItem(canvasStarterKey('demo-a')))).toEqual({ harness: true })
        expect(isStarterDismissed('demo-a', 'harness')).toBe(true)
        expect(isStarterDismissed('demo-a', 'agentflow')).toBe(false)
        expect(isStarterDismissed('demo-b', 'harness')).toBe(false)
        setStarterDismissed('demo-a', 'agentflow')
        setStarterDismissed('demo-a', 'harness', false)
        expect(isStarterDismissed('demo-a', 'harness')).toBe(false)
        expect(isStarterDismissed('demo-a', 'agentflow')).toBe(true)
        expect(JSON.parse(localStorage.getItem(canvasStarterKey('demo-a')))).toEqual({ agentflow: true })
    })

    it('dispatches the reset event and preserves the other guide preference', () => {
        const listener = jest.fn()
        window.addEventListener(CANVAS_STARTER_EVENT, listener)
        try {
            expect(CANVAS_STARTER_EVENT).toBe('cuttlely-canvas-starter')
            setStarterDismissed('demo', 'agentflow')
            setStarterDismissed('demo', 'harness')
            listener.mockClear()
            setStarterDismissed('demo', 'harness', false)
            expect(listener).toHaveBeenCalledTimes(1)
            expect(isStarterDismissed('demo', 'agentflow')).toBe(true)
        } finally {
            window.removeEventListener(CANVAS_STARTER_EVENT, listener)
        }
    })

    it.each(['broken json', 'null', '[]', 'true', '{"harness":"true"}'])('tolerates malformed preferences: %s', (value) => {
        localStorage.setItem(canvasStarterKey('demo'), value)
        expect(isStarterDismissed('demo', 'harness')).toBe(false)
        expect(() => setStarterDismissed('demo', 'harness')).not.toThrow()
        expect(isStarterDismissed('demo', 'harness')).toBe(true)
    })

    it('does not persist anonymous or unsupported kinds and tolerates unavailable storage', () => {
        setStarterDismissed(undefined, 'harness')
        setStarterDismissed('demo', 'chatflow')
        expect(localStorage.length).toBe(0)
        expect(isStarterDismissed(undefined, 'harness')).toBe(false)
        const read = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage unavailable')
        })
        const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable')
        })
        try {
            expect(isStarterDismissed('demo', 'harness')).toBe(false)
            expect(() => setStarterDismissed('demo', 'harness')).not.toThrow()
        } finally {
            read.mockRestore()
            write.mockRestore()
        }
    })
})

it('keeps free compact drops above another card, while classic cards still avoid tall overlaps', () => {
    const origin = { x: 100, y: 100 }
    const existing = [{ id: 'below', position: { x: 100, y: 450 }, width: 260, height: 200 }]
    const panel = placeNewNode(catalogEntry(), 'pg-panel', origin, existing, { look: 'panel' })
    expect(panel.position).toBe(origin)
    const classic = placeNewNode(catalogEntry(), 'pg-classic', origin, existing, { look: 'classic' })
    expect(classic.position).not.toEqual(origin)
    const another = placeNewNode(
        catalogEntry(),
        'pg-next',
        origin,
        [{ id: 'first', ...panel, ...newNodeSize(panel.data, { look: 'panel' }) }],
        { look: 'panel' }
    )
    expect(another.position).not.toEqual(origin)
})

it.each(['panel', 'classic'])('Agentflow drops use the small summary card in the %s look', (look) => {
    const data = {
        name: 'agentAgentflow',
        inputParams: [{ name: 'instructions', type: 'string', rows: 8 }],
        inputs: { agentModel: 'chatOpenAI', agentModelConfig: { modelName: 'gpt-4.1-mini' } },
        outputAnchors: [{ id: 'next' }]
    }
    const origin = { x: 100, y: 100 }
    const existing = [{ id: 'below', position: { x: 100, y: 350 }, width: 260, height: 140 }]
    const size = newNodeSize(data, { look, isAgentflow: true })
    expect(freeSpot(origin, size, existing)).toBe(origin)
    expect(freeSpot({ x: 100, y: 320 }, size, existing)).not.toEqual({ x: 100, y: 320 })
})

it('Agentflow sizing ignores empty built-in tool lists and allows space for visible badge rows', () => {
    const data = { inputs: { agentToolsBuiltInOpenAI: '[]', agentToolsBuiltInGemini: 'invalid', agentToolsBuiltInAnthropic: [] } }
    expect(newNodeSize(data, { isAgentflow: true }).height).toBe(80)
    const configured = {
        ...data,
        inputs: { ...data.inputs, agentToolsBuiltInOpenAI: '["web_search_preview"]', agentTools: [{ agentSelectedTool: 'calculator' }] }
    }
    expect(newNodeSize(configured, { isAgentflow: true }).height).toBe(136)
})

it.each([{ name: 'stickyNote' }, { type: 'StickyNote' }, { type: 'StickyNote', name: 'stickyNote' }])(
    'sizes empty classic sticky notes at their drawn size: %j',
    (data) => {
        expect(newNodeSize(data)).toEqual({ width: 300, height: 42 })
        expect(newNodeSize(data, { look: 'panel' })).toEqual({ width: 300, height: 42 })
    }
)

it.each(['classic', 'panel'])('uses the drawn size of an empty Agentflow sticky note in the %s look', (look) => {
    const size = newNodeSize({ type: 'StickyNote', name: 'stickyNoteAgentflow' }, { look })
    const existing = { id: 'right', position: { x: 315, y: 120 }, width: 260, height: 80 }
    const left = { x: 100, y: 120 }
    const above = { x: 315, y: 30 }
    const drawnSize = { width: 230, height: 62 }

    expect(size).toEqual(drawnSize)
    expect(freeSpot(above, size, [existing])).toBe(above)
    const position = freeSpot(left, size, [existing])
    expect(position).not.toEqual(left)
    expect(intersects({ position, size: drawnSize }, { position: existing.position, size: { width: 260, height: 80 } })).toBe(false)
})

it.each(['classic', 'panel'])('moves a classic sticky note dropped to the left of an overlapping card in the %s look', (look) => {
    const origin = { x: 100, y: 100 }
    const existing = { id: 'right', position: { x: 350, y: 100 }, width: 300, height: 200 }
    const note = {
        name: 'stickyNote',
        type: 'StickyNote',
        baseClasses: ['StickyNote'],
        inputs: [{ name: 'note', type: 'string', rows: 1, optional: true }]
    }
    const drawnSize = { width: 300, height: 42 }
    const obstacle = { position: existing.position, size: { width: existing.width, height: existing.height } }
    expect(intersects({ position: origin, size: drawnSize }, obstacle)).toBe(true)

    const placed = placeNewNode(note, 'note_0', origin, [existing], { look })
    expect(placed.position).not.toEqual(origin)
    expect(intersects({ position: placed.position, size: drawnSize }, obstacle)).toBe(false)
})

it('sizes Iteration cards for the shapes they are drawn in', () => {
    expect(newNodeSize({ type: 'Iteration', name: 'iterationAgentflow' }, { isAgentflow: true })).toEqual({ width: 300, height: 250 })
    const origin = { x: 100, y: 100 }
    const existing = [{ id: 'below', position: { x: 100, y: 420 }, width: 260, height: 140 }]
    expect(freeSpot(origin, newNodeSize({ type: 'StickyNote' }), existing)).toBe(origin)
    expect(freeSpot(origin, newNodeSize({ type: 'Iteration' }, { isAgentflow: true }), existing)).toBe(origin)
})

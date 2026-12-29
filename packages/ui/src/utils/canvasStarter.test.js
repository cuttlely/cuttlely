/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import {
    canvasStarterKey,
    CANVAS_STARTER_EVENT,
    fixedNodeSize,
    isStarterDismissed,
    placeCanvasNode,
    placeMeasuredDrops,
    placeNewNode,
    setStarterDismissed,
    starterSteps
} from './canvasStarter'
import { freeSpot } from './tidyHarnessLayout'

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

it('initializes harness inputs before measuring a new card', () => {
    const origin = { x: 147, y: 93 }
    const pendingPositions = new WeakSet()
    const { data, position, style } = placeNewNode(catalogEntry(), 'pg_0', origin, [], { isHarness: true, pendingPositions })
    expect(position).toBe(origin)
    expect(pendingPositions.has(position)).toBe(true)
    expect(style).toEqual({ visibility: 'hidden' })
    expect(data.inputParams).toHaveLength(4)
    expect(data.inputAnchors).toHaveLength(1)
    expect(data.inputAnchors[0].id).toBe('pg_0-input-attached-Tool')
    expect(data.inputs.mcpActions).toBe('["query"]')
    expect(data.inputs.allowDashflowDatasets).toBe(false)
    expect(data.id).toBe('pg_0')
    expect(data.name).toBe('postgreSQLMCP')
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

it.each([
    ['Classic Calculator', { name: 'calculator', type: 'Calculator', baseClasses: ['Tool'], inputs: [] }, { width: 300, height: 164 }, 320],
    ['compact Postgres (MCP)', catalogEntry(), { width: 260, height: 138 }, 190]
])('keeps a free %s drop based on its rendered card dimensions', (_label, entry, size, distance) => {
    const origin = { x: 100, y: 100 }
    const pendingPositions = new WeakSet()
    const below = { id: 'below', position: { x: origin.x, y: origin.y + distance }, width: 260, height: 200 }
    const drop = placeNewNode(entry, 'new', origin, [below], { pendingPositions })
    const [settled] = placeMeasuredDrops([{ id: 'new', ...drop, ...size }, below], pendingPositions)

    expect(settled.position).toEqual(origin)
    expect(settled.style).toBeUndefined()
})

it('settles simultaneous drops against fixed cards and earlier measured drops', () => {
    const origin = { x: 100, y: 100 }
    const pending = new WeakSet()
    const first = { id: 'first', ...placeCanvasNode({}, origin, [], pending), width: 260, height: 140 }
    const second = { id: 'second', ...placeCanvasNode({}, { ...origin }, [first], pending), width: 260, height: 140 }
    const note = { id: 'note', ...placeCanvasNode({ type: 'StickyNote' }, { ...origin }, [first, second], pending), width: 300, height: 42 }
    const [placedFirst, placedSecond] = placeMeasuredDrops([first, second, note], pending)

    expect(note.position).toEqual(origin)
    expect(freeSpot(placedFirst.position, placedFirst, [note])).toBe(placedFirst.position)
    expect(freeSpot(placedSecond.position, placedSecond, [note, placedFirst])).toBe(placedSecond.position)
})

it.each([
    [94, 60, true],
    [160, 60, false],
    [94, 180, false]
])('settles an Agentflow drop after measuring its %sx%s card (fits: %s)', (width, height, fits) => {
    const position = { x: 100, y: 100 }
    const drop = { id: 'new', position, style: { visibility: 'hidden' } }
    const right = { id: 'right', position: { x: 250, y: 100 }, width: 95, height: 60 }
    const below = { id: 'below', position: { x: 100, y: 215 }, width: 95, height: 60 }
    const pending = new WeakSet([position])
    const beforeMeasure = [right, below, drop]
    expect(placeMeasuredDrops(beforeMeasure, pending)).toBe(beforeMeasure)

    const settled = placeMeasuredDrops([right, below, { ...drop, width, height }], pending)
    const placed = settled[2]
    expect(settled.slice(0, 2)).toEqual([right, below])
    expect(placed.style).toBeUndefined()
    if (fits) expect(placed.position).toEqual(position)
    else expect(placed.position).not.toEqual(position)
    expect(freeSpot(placed.position, placed, [right, below])).toBe(placed.position)
    expect(placeMeasuredDrops(settled, pending)).toBe(settled)
})

it.each([{ name: 'stickyNote' }, { type: 'StickyNote' }, { type: 'StickyNote', name: 'stickyNote' }])(
    'sizes empty classic sticky notes at their drawn size: %j',
    (data) => {
        expect(fixedNodeSize(data)).toEqual({ width: 300, height: 42 })
    }
)

it('uses the drawn size of an empty Agentflow sticky note', () => {
    const size = fixedNodeSize({ type: 'StickyNote', name: 'stickyNoteAgentflow' })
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

it('moves a Chatflow sticky note dropped to the left of an overlapping card', () => {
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

    const placed = placeNewNode(note, 'note_0', origin, [existing], { pendingPositions: new WeakSet() })
    expect(placed.position).not.toEqual(origin)
    expect(intersects({ position: placed.position, size: drawnSize }, obstacle)).toBe(false)
})

it('sizes Iteration cards for the shapes they are drawn in', () => {
    expect(fixedNodeSize({ type: 'Iteration', name: 'iterationAgentflow' })).toEqual({ width: 300, height: 250 })
    const origin = { x: 100, y: 100 }
    const existing = [{ id: 'below', position: { x: 100, y: 420 }, width: 260, height: 140 }]
    expect(freeSpot(origin, fixedNodeSize({ type: 'StickyNote' }), existing)).toBe(origin)
    expect(freeSpot(origin, fixedNodeSize({ type: 'Iteration' }), existing)).toBe(origin)
})

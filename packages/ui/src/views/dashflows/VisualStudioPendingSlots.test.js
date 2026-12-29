/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import VisualStudio from './VisualStudio'

jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
let mockDraftState
let mockCanvas
jest.mock('./useStudioDraft', () => {
    const actual = jest.requireActual('./useStudioDraft')
    return {
        ...actual,
        __esModule: true,
        default: (...args) => {
            mockDraftState = actual.default(...args)
            return mockDraftState
        }
    }
})
jest.mock('reactflow', () => ({
    __esModule: true,
    default: function Canvas(props) {
        const React = require('react')
        mockCanvas = props
        React.useEffect(() => {
            props.onInit({ screenToFlowPosition: () => ({ x: 0, y: 0 }), fitView: jest.fn() })
        }, [props.onInit])
        return React.createElement(
            'div',
            null,
            ...(props.nodes || []).map((node) =>
                React.createElement(
                    'div',
                    { key: node.id, 'data-testid': node.id },
                    React.createElement(props.nodeTypes[node.type], { data: node.data })
                )
            )
        )
    },
    Background: () => null,
    Controls: () => null
}))

const apart = (a, b) => a.x >= b.x + b.width + 32 || a.x + a.width + 32 <= b.x || a.y >= b.y + b.height + 32 || a.y + a.height + 32 <= b.y
const pending = () => mockCanvas.nodes.filter((n) => n.data.pending).map((n) => n.data.pending)
function setup(definition = { title: 'Untitled dashboard', harness: 'synthetic', cards: [] }) {
    const waiting = []
    const client = Object.assign(jest.fn(), {
        get: jest.fn(async () => ({ data: { queries: [] } })),
        post: jest.fn((url, body, options) => new Promise((resolve, reject) => waiting.push({ url, body, options, resolve, reject }))),
        put: jest.fn(() => new Promise(() => {}))
    })
    const view = render(
        <MemoryRouter>
            <VisualStudio
                client={client}
                definition={definition}
                sources={[{ name: 'synthetic', label: 'Synthetic' }]}
                Card={({ data }) => <article>{data.card.title}</article>}
                user='synthetic-author'
                workspaceId='synthetic-workspace'
                dashboards={[]}
            />
        </MemoryRouter>
    )
    const click = (name) => fireEvent.click(screen.getByRole('button', { name, exact: true }))
    const drop = (kind) =>
        fireEvent.drop(document.querySelector('.vs-work'), {
            dataTransfer: { getData: (type) => (type === 'application/x-grasp' ? kind : '') }
        })
    const respond = (index, data) => act(async () => waiting[index].resolve({ data }))
    return { ...view, client, waiting, click, drop, respond }
}
const verified = {
    definition: {
        title: 'Synthetic report',
        cards: [
            {
                id: 'answer',
                kind: 'bar',
                title: 'Verified sales',
                source: 'synthetic:0:sales',
                hash: 'hash',
                params: {},
                valueField: 'amount',
                labelField: 'region'
            }
        ]
    },
    previews: [{ cardId: 'answer', count: 1, rows: [{ region: 'North', amount: 12 }] }]
}
beforeEach(() => {
    jest.useFakeTimers()
    window.localStorage.clear()
    window.sessionStorage.clear()
    let id = 0
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'synthetic-' + ++id })
})
afterEach(() => jest.useRealTimers())

describe.each(['classic', 'new'])('persistent chart boxes (%s navigation)', (navigation) => {
    beforeEach(() => {
        if (navigation === 'new') window.localStorage.setItem('cuttlely.workspace-ui.synthetic-author', 'new')
    })
    test.each(['click', 'drop', 'mixed'])('adding two chart components by %s keeps both boxes apart', (method) => {
        const { click, drop, client } = setup()
        if (method === 'drop') drop('bar')
        else click('Bar chart')
        if (method === 'click') click('Donut chart')
        else drop('donut')
        expect(screen.getAllByRole('button', { name: /^Chart box:/ })).toHaveLength(2)
        expect(apart(...pending())).toBe(true)
        expect(screen.getByRole('button', { name: 'Chart box: Donut chart' }).getAttribute('aria-pressed')).toBe('true')
        expect(screen.getByRole('button', { name: 'Chart box: Bar chart' }).getAttribute('aria-pressed')).toBe('false')
        expect(mockDraftState.draft.cards).toEqual([])
        expect(mockDraftState.dirty).toBe(false)
        expect(client.post).not.toHaveBeenCalled()
    })
})

test('Escape and Undo keep unfilled boxes', () => {
    const { click } = setup()
    click('Bar chart')
    click('Donut chart')
    const before = pending()
    fireEvent.change(screen.getByLabelText('Dashboard title'), { target: { value: 'Edited title' } })
    fireEvent.keyDown(window, { key: 'Escape' })
    click('Undo')
    expect(pending()).toEqual(before)
    expect(mockDraftState.draft.title).toBe('Untitled dashboard')
})
test('the × on a box removes only that box and the prompt chip removes the active box', () => {
    const { click } = setup()
    click('Bar chart')
    click('Donut chart')
    const donut = pending()[1]
    click('Remove Bar chart box')
    expect(pending()).toEqual([donut])
    click('Remove chart choice')
    expect(pending()).toEqual([])
    expect(mockDraftState.draft.cards).toEqual([])
})
test('Delete on a focused box removes it and activates the next box', () => {
    const { click } = setup()
    click('Bar chart')
    click('Donut chart')
    const box = screen.getByRole('button', { name: 'Chart box: Donut chart' })
    box.focus()
    fireEvent.keyDown(box, { key: 'Delete' })
    expect(screen.queryByRole('button', { name: 'Chart box: Donut chart' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Chart box: Bar chart' }).getAttribute('aria-pressed')).toBe('true')
})
test('clicking or using the keyboard on an inactive box makes it the one the prompt fills', () => {
    const { click } = setup()
    click('Bar chart')
    click('Donut chart')
    click('Chart box: Bar chart')
    expect(screen.getByRole('button', { name: 'Chart box: Bar chart' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(screen.getByRole('button', { name: 'Chart box: Donut chart' }), { key: ' ' })
    expect(screen.getByRole('button', { name: 'Chart box: Donut chart' }).getAttribute('aria-pressed')).toBe('true')
})
test('filling one box keeps the others and activates the next box', async () => {
    const { click, respond, waiting } = setup()
    click('Bar chart')
    click('Donut chart')
    const donut = pending()[1]
    click('Chart box: Bar chart')
    fireEvent.change(screen.getByLabelText('Ask Grasp'), { target: { value: 'Sales by region' } })
    click('Build')
    expect(waiting).toHaveLength(1)
    click('Chart box: Donut chart')
    click('Remove Donut chart box')
    expect(pending()).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Chart box: Bar chart' }).getAttribute('aria-pressed')).toBe('true')
    await respond(0, verified)
    expect(screen.getByText('Verified sales')).toBeTruthy()
    expect(pending()).toEqual([donut])
    expect(screen.getByRole('button', { name: 'Chart box: Donut chart' }).getAttribute('aria-pressed')).toBe('true')
    expect(mockDraftState.draft.cards).toHaveLength(1)
})
test('a failed question keeps both boxes with their identities and positions', async () => {
    const { click, waiting } = setup()
    click('Bar chart')
    click('Donut chart')
    const before = pending()
    fireEvent.change(screen.getByLabelText('Ask Grasp'), { target: { value: 'Sales by region' } })
    click('Build')
    await act(async () => waiting[0].reject({ response: { status: 422, data: { message: 'Synthetic refusal' } } }))
    expect(pending()).toEqual(before)
    expect(mockDraftState.draft.cards).toEqual([])
})
test('two layout elements added back to back are both kept and have separate undo steps', () => {
    const { click } = setup()
    act(() => {
        click('Heading')
        click('Text')
    })
    expect(mockDraftState.draft.blocks).toHaveLength(2)
    expect(mockDraftState.draft.blocks.map((b) => b.kind)).toEqual(['heading', 'text'])
    click('Undo')
    expect(mockDraftState.draft.blocks.map((b) => b.kind)).toEqual(['heading'])
})
test('edits during a question request survive its response', async () => {
    const { click, respond } = setup()
    click('Bar chart')
    fireEvent.change(screen.getByLabelText('Ask Grasp'), { target: { value: 'Sales by region' } })
    click('Build')
    // Exercise a writer captured before the request, while the title control is disabled.
    act(() => mockDraftState.change({ ...mockDraftState.draft, title: 'Later title' }))
    await respond(0, verified)
    expect(mockDraftState.draft.title).toBe('Later title')
    expect(mockDraftState.draft.cards).toHaveLength(1)
})
test('pages holding only boxes stay in the picker and do not fill another page', () => {
    const { click } = setup()
    click('Bar chart')
    const first = pending()[0]
    click('+ Page')
    expect(pending()).toEqual([])
    click('Donut chart')
    click('Pages · 2/2')
    fireEvent.click(within(screen.getByRole('menu', { name: 'Dashboard pages' })).getByRole('menuitem', { name: /Overview/ }))
    expect(pending()).toEqual([first])
    expect(screen.queryByRole('button', { name: 'Chart box: Donut chart' })).toBeNull()
    expect(mockDraftState.draft.cards).toEqual([])
})

test('two chart boxes added in one tick both reserve space', () => {
    const { click } = setup()
    act(() => {
        click('Bar chart')
        click('Bar chart')
    })
    expect(pending()).toHaveLength(2)
    expect(new Set(pending().map((s) => s.id)).size).toBe(2)
    expect(apart(...pending())).toBe(true)
})

test('layout blocks keep clear of pending boxes', () => {
    const { click } = setup()
    click('Bar chart')
    click('Heading')
    expect(apart(pending()[0], mockDraftState.draft.blocks[0])).toBe(true)
})

test('Tidy layout keeps pending boxes clear of layout blocks and Undo/Redo keeps boxes clear of cards', () => {
    // Case 1: layout block at (0, 0) + pending box; Tidy layout must not move box onto the block
    const v1 = setup({
        title: 'With heading',
        harness: 'synthetic',
        cards: [],
        blocks: [{ id: 'h1', kind: 'heading', text: 'Overview', page: 'Overview', x: 0, y: 0, width: 360, height: 80 }]
    })
    v1.click('Bar chart')
    v1.click('Tidy layout')
    expect(pending()).toHaveLength(1)
    expect(apart(mockDraftState.draft.blocks[0], pending()[0])).toBe(true)
    v1.unmount()

    // Case 2: card at (392, 0) + pending box at (0, 0); Tidy swaps them, Undo restores card -> box stays clear of card
    const v2 = setup({
        title: 'With card',
        harness: 'synthetic',
        cards: [
            {
                id: 'c1',
                title: 'Revenue',
                kind: 'metric',
                source: 'synthetic:0:sales',
                hash: 'h',
                params: {},
                valueField: 'amount',
                x: 392,
                y: 0,
                width: 360,
                height: 448
            }
        ],
        blocks: []
    })
    v2.click('Bar chart')
    v2.click('Tidy layout')
    expect(apart(mockDraftState.draft.cards[0], pending()[0])).toBe(true)

    v2.click('Undo')
    expect(mockDraftState.draft.cards[0].x).toBe(392)
    expect(apart(mockDraftState.draft.cards[0], pending()[0])).toBe(true)

    v2.click('Redo')
    expect(apart(mockDraftState.draft.cards[0], pending()[0])).toBe(true)
    v2.unmount()
})

test('submitting a question on a page with an inactive pending box keeps the card clear of the box', async () => {
    const { click, respond } = setup()
    click('Bar chart')
    const overviewBox = pending()[0]
    click('+ Page')
    click('Donut chart')
    click('Pages · 2/2')
    fireEvent.click(within(screen.getByRole('menu', { name: 'Dashboard pages' })).getByRole('menuitem', { name: /Overview/ }))
    expect(pending()).toEqual([overviewBox])
    expect(screen.getByRole('button', { name: 'Chart box: Bar chart' }).getAttribute('aria-pressed')).toBe('false')

    fireEvent.change(screen.getByLabelText('Ask Grasp'), { target: { value: 'Sales by region' } })
    click('Build')
    await respond(0, verified)

    expect(mockDraftState.draft.cards).toHaveLength(1)
    expect(pending()).toEqual([overviewBox])
    expect(apart(mockDraftState.draft.cards[0], overviewBox)).toBe(true)
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'

import { DashFlowsEnabled } from './index'

jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        post: (...args) => mockPost(...args),
        get: async (url) => {
            if (mockGetOverride) {
                const override = await mockGetOverride(url)
                if (override) return override
            }
            if (url === '/dashflows/renewals/template') return { data: mockLayout }
            if (url === '/dashflows/imported') return { data: mockImported }
            if (url === '/dashflows/sources/Destination') {
                return {
                    data: {
                        sources: [
                            {
                                key: 'dest-pin',
                                displayName: 'Destination sales',
                                params: [{ name: 'deal_id', type: 'int8', required: true }],
                                columns: [
                                    { name: 'region', type: 'text' },
                                    { name: 'amount', type: 'numeric' }
                                ]
                            }
                        ]
                    }
                }
            }
            if (url === '/dashflows/sources/Analyst')
                return { data: { sources: [{ key: 'pin', hash: 'hash', name: 'Sales', params: [], columns: [] }] } }
            if (url === '/dashflows/empty')
                return {
                    data: { ...mockDashboard, id: 'empty', definition: { ...mockDashboard.definition, harness: 'Analyst', cards: [] } }
                }
            if (url === '/dashflows') return { data: [mockDashboard] }
            if (url === '/dashflows/sources') return { data: [{ name: 'Analyst' }, { name: 'Destination' }] }
            return { data: mockDashboard }
        }
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
const mockPost = jest.fn()
let mockGetOverride = null
const mockFlow = jest.fn(() => null)
jest.mock('reactflow', () => ({
    __esModule: true,
    default: function MockReactFlow(props) {
        const { onInit } = props
        const React = require('react')
        React.useEffect(() => {
            onInit({ screenToFlowPosition: () => ({ x: 147, y: 93 }) })
        }, [onInit])
        return mockFlow(props)
    },
    Background: () => null,
    Controls: () => null
}))

const mockDashboard = {
    id: 'renewals',
    definition: {
        title: 'Renewal dashboard',
        harness: '',
        intervalSeconds: 0,
        cards: [{ id: 'total', title: 'Renewals', kind: 'metric', source: 'test:renewals' }]
    }
}
const mockLayout = {
    format: 'cuttlely.dashflow-layout.v1',
    title: 'Portable sales',
    theme: 'dark',
    cards: [{ id: 'sales', kind: 'bar', title: 'Sales by region', x: 140, y: 90, size: 'wide' }]
}
const mockImported = {
    id: 'imported',
    definition: {
        title: mockLayout.title,
        harness: 'Destination',
        theme: 'dark',
        visibility: 'personal',
        intervalSeconds: 0,
        cards: [{ ...mockLayout.cards[0], source: 'dest-pin', valueField: 'amount', labelField: 'region' }]
    }
}

function openDashboard(path) {
    const store = createStore(() => ({ auth: { isAuthenticated: true, user: { id: 'designer', activeWorkspaceId: 'team' } } }))
    return render(
        createElement(
            Provider,
            { store },
            createElement(
                MemoryRouter,
                { initialEntries: [path] },
                createElement(
                    Routes,
                    null,
                    createElement(Route, { path: '/dashflows', element: createElement(DashFlowsEnabled) }),
                    createElement(Route, { path: '/dashflows/:id', element: createElement(DashFlowsEnabled) }),
                    createElement(Route, { path: '/dashboards/:id', element: createElement(DashFlowsEnabled, { published: true }) }),
                    createElement(Route, {
                        path: '/public/dashboards/:token',
                        element: createElement(DashFlowsEnabled, { published: true, publicLink: true })
                    }),
                    createElement(Route, { path: '/workspace/grasp', element: createElement('h1', null, 'GRASP workspace') })
                )
            )
        )
    )
}

beforeEach(() => {
    mockPost.mockReset()
    window.sessionStorage.clear()
    window.localStorage.setItem('cuttlely.workspace-ui.designer', 'new')
})

it('imports a layout into a new draft with the destination fields and an exact parameter value', async () => {
    mockPost.mockResolvedValueOnce({ data: mockImported })
    openDashboard('/dashflows')
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import layout' }))
    const file = {
        name: 'dashboard.json',
        size: 1000,
        text: async () =>
            JSON.stringify({
                ...mockLayout,
                snapshot: { rows: ['private'] },
                cards: [{ ...mockLayout.cards[0], source: 'original-team-source', params: { deal_id: 'private' } }]
            })
    }
    fireEvent.change(screen.getByLabelText('Layout JSON file'), { target: { files: [file] } })
    await screen.findByText('Portable sales')
    fireEvent.change(screen.getByRole('combobox', { name: /Destination harness/ }), { target: { value: 'Destination' } })
    await screen.findByRole('option', { name: 'Destination sales' })
    fireEvent.change(screen.getByRole('combobox', { name: /Tested dataset/ }), { target: { value: 'dest-pin' } })
    fireEvent.change(screen.getByLabelText(/Business scope/), { target: { value: 'Approved deal records' } })
    fireEvent.change(screen.getByRole('combobox', { name: /Value field/ }), { target: { value: 'amount' } })
    fireEvent.change(screen.getByRole('combobox', { name: /Label field/ }), { target: { value: 'region' } })
    const create = screen.getByRole('button', { name: 'Create personal draft' })
    expect(create.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/deal id/), { target: { value: '9223372036854775807' } })
    fireEvent.click(create)
    expect(await screen.findByRole('heading', { name: 'Portable sales' })).toBeTruthy()
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockPost).toHaveBeenCalledWith('/dashflows/from-template', {
        template: mockLayout,
        harness: 'Destination',
        bindings: [
            {
                id: 'sales',
                source: 'dest-pin',
                params: { deal_id: '9223372036854775807' },
                scope: 'Approved deal records',
                valueField: 'amount',
                labelField: 'region'
            }
        ]
    })
})

it('rejects a malformed layout before creating a dashboard', async () => {
    openDashboard('/dashflows')
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import layout' }))
    const file = { size: 25, text: async () => '{invalid json' }
    fireEvent.change(screen.getByLabelText('Layout JSON file'), { target: { files: [file] } })
    expect(await screen.findByText('This file is not valid JSON.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create personal draft' }).disabled).toBe(true)
    expect(mockPost).not.toHaveBeenCalled()
})

it('downloads only the server-provided portable layout', async () => {
    const createUrl = jest.fn(() => 'blob:layout')
    const restoreCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const restoreRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperties(URL, {
        createObjectURL: { configurable: true, value: createUrl },
        revokeObjectURL: { configurable: true, value: jest.fn() }
    })
    try {
        const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        openDashboard('/dashflows/renewals')
        await screen.findByRole('heading', { name: 'Renewal dashboard' })
        fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Export layout (JSON)' }))
        await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
        expect(click.mock.instances[0].download).toBe('Portable sales.dashflow.json')
        const contents = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.onerror = reject
            reader.readAsText(createUrl.mock.calls[0][0])
        })
        expect(JSON.parse(contents)).toEqual(mockLayout)
    } finally {
        if (restoreCreate) Object.defineProperty(URL, 'createObjectURL', restoreCreate)
        else delete URL.createObjectURL
        if (restoreRevoke) Object.defineProperty(URL, 'revokeObjectURL', restoreRevoke)
        else delete URL.revokeObjectURL
    }
})

afterEach(() => {
    window.localStorage.removeItem('cuttlely.workspace-ui.designer')
    jest.restoreAllMocks()
    delete window.crypto.randomUUID
})

it('leaves a directly opened canvas, returns to Dashflows, and then returns to GRASP', async () => {
    openDashboard('/dashflows/renewals')
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    fireEvent.click(screen.getByRole('button', { name: 'View dashboard' }))
    expect(screen.getByRole('button', { name: 'Edit canvas' })).toBeTruthy()

    fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
    await screen.findByRole('heading', { name: 'My dashboards' })
    expect(screen.queryByRole('heading', { name: 'Untitled dashboard' })).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: '+ New dashboard' }))
    await screen.findByRole('heading', { name: 'Untitled dashboard' })
    fireEvent.click(screen.getByRole('link', { name: 'Back to GRASP' }))
    expect(await screen.findByRole('heading', { name: 'GRASP workspace' })).toBeTruthy()
})

it('keeps unsaved edits in the dashboard view and asks before leaving them behind', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    openDashboard('/dashflows/renewals')
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard settings' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Unfinished dashboard' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hide settings' }))
    expect(screen.getByRole('heading', { name: 'Unfinished dashboard' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View dashboard' }))
    expect(confirm).not.toHaveBeenCalled()

    const back = screen.getByRole('link', { name: 'Back to Dashflows' })
    fireEvent.click(back)
    expect(confirm).toHaveBeenCalledWith('Discard unsaved dashboard changes?')
    expect(screen.getByRole('heading', { name: 'Unfinished dashboard' })).toBeTruthy()
    fireEvent.click(back)
    expect(await screen.findByRole('heading', { name: 'My dashboards' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Untitled dashboard' })).toBeNull()
})

it.each([
    ['/dashboards/renewals', true],
    ['/public/dashboards/shared-renewals', false]
])('shows the team return link only on signed-in dashboards at %s', async (path, showReturn) => {
    openDashboard(path)
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    expect(Boolean(screen.queryByRole('link', { name: 'Back to Dashflows' }))).toBe(showReturn)
})

it('drops a chart, previews one card from a prompt and keeps the canvas position without saving', async () => {
    Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'draft-donut', configurable: true })
    const { container } = openDashboard('/dashflows/empty')
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    const card = { id: 'temp', title: 'Sales by region', kind: 'donut', source: 'pin', labelField: 'region', valueField: 'amount' }
    mockPost.mockResolvedValueOnce({
        data: {
            definition: { harness: 'Analyst', title: 'Suggested', cards: [card] },
            schemas: [],
            previews: [{ cardId: 'temp', count: 1, rows: [{ region: 'North', amount: 20000 }] }]
        }
    })
    fireEvent.drop(container.querySelector('.df-canvas'), { dataTransfer: { getData: () => 'donut' } })
    fireEvent.change(await screen.findByLabelText('What should this card show?'), { target: { value: 'Sales by region' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview card' }))
    const add = await within(screen.getByRole('dialog')).findByRole('button', { name: 'Add to canvas' }, { timeout: 5000 })
    expect(mockPost).toHaveBeenCalledWith('/dashflows/proposal', {
        maxCards: 1,
        cardKind: 'donut',
        question: 'Sales by region',
        harness: 'Analyst',
        sources: [],
        discover: true
    })
    expect(screen.getByRole('group', { name: 'Sales by region' })).toBeTruthy()
    expect(screen.getByText('$20k')).toBeTruthy()
    fireEvent.click(add)
    expect(mockFlow.mock.calls.at(-1)[0].nodes).toMatchObject([
        { position: { x: 147, y: 93 }, data: { card: { kind: 'donut', title: 'Sales by region' } } }
    ])
    expect(mockPost).toHaveBeenCalledTimes(1)
})

it.each(['Add card', 'Edit with AI'])(
    'previews a single requested risk donut through %s and keeps it visible on the draft',
    async (action) => {
        Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'draft-risk', configurable: true })
        const saved = mockDashboard.definition
        mockDashboard.definition = {
            ...saved,
            harness: 'Analyst',
            cards: [{ ...saved.cards[0], source: 'pin', hash: 'hash', params: {}, x: 0, y: 0 }]
        }
        try {
            openDashboard('/dashflows/renewals')
            await screen.findByRole('heading', { name: 'Renewal dashboard' })
            const question = 'Add a donut graph of revenue at risk by region'
            const card = {
                id: 'proposed',
                title: 'At-risk ACV by region',
                kind: 'donut',
                source: 'pin',
                labelField: 'region',
                valueField: 'sum_acv',
                aggregateSql: 'SELECT region, SUM(acv) AS sum_acv FROM source GROUP BY region'
            }
            mockPost.mockResolvedValueOnce({
                data: {
                    definition: { harness: 'Analyst', title: 'Different', theme: 'office', cards: [card] },
                    schemas: [],
                    previews: [
                        {
                            cardId: 'proposed',
                            count: 2,
                            rows: [
                                { region: 'North', sum_acv: '30000' },
                                { region: 'South', sum_acv: '20000' }
                            ]
                        }
                    ]
                }
            })
            const start = await screen.findByRole('button', { name: action })
            await waitFor(() => expect(start.disabled).toBe(false))
            fireEvent.click(start)
            fireEvent.change(
                await screen.findByLabelText(action === 'Add card' ? 'What should this card show?' : 'What would you like to change?'),
                { target: { value: question } }
            )
            fireEvent.click(screen.getByRole('button', { name: action === 'Add card' ? 'Preview card' : 'Preview edits' }))
            expect(await screen.findByRole('group', { name: card.title })).toBeTruthy()
            expect(mockPost.mock.calls[0][1]).toMatchObject({
                question,
                mode: action === 'Add card' ? 'card' : 'edit',
                page: { title: saved.title, cards: [{ title: 'Renewals' }] }
            })
            fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
            expect(await screen.findByText(/Draft preview · Save/)).toBeTruthy()
            expect(screen.getByRole('group', { name: card.title })).toBeTruthy()
            expect(screen.getByText('$50k')).toBeTruthy()
            expect(screen.getByRole('heading', { name: 'Renewals' })).toBeTruthy()
            expect(screen.getByRole('heading', { name: saved.title })).toBeTruthy()
            expect(mockPost).toHaveBeenCalledTimes(1)
        } finally {
            mockDashboard.definition = saved
        }
    }
)

it('asks for the missing window inline and preserves the original request when answered', async () => {
    openDashboard('/dashflows/empty')
    const start = await screen.findByRole('button', { name: 'Add card' })
    await waitFor(() => expect(start.disabled).toBe(false))
    fireEvent.click(start)
    mockPost
        .mockResolvedValueOnce({ data: { clarification: 'Which window?' } })
        .mockResolvedValueOnce({ data: { clarification: 'Which measure?' } })
    fireEvent.click(screen.getByText('Risk by region'))
    fireEvent.click(screen.getByRole('button', { name: 'Preview card' }))
    expect(await screen.findByText('Which window?')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Next 30 days' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview card' }))
    await screen.findByText('Which measure?')
    expect(mockPost.mock.calls[1][1].question).toMatch(/revenue at risk by region.*donut.*\nAdditional detail: Next 30 days/)
    expect(mockPost).toHaveBeenCalledTimes(2)
})

it('checks a bound JSON file against this workspace and stages it only on explicit confirmation, with Undo', async () => {
    const binding = {
        id: 'sales',
        source: 'dest-pin',
        params: { deal_id: '9223372036854775807' },
        scope: 'Approved deal records',
        valueField: 'amount',
        labelField: 'region'
    }
    const bound = { template: mockLayout, harness: 'Destination', bindings: [binding] }
    const definition = { ...mockImported.definition, cards: [{ ...mockLayout.cards[0], ...binding, hash: 'ab'.repeat(32) }] }
    mockPost.mockResolvedValueOnce({ data: { definition } })
    openDashboard('/dashflows/renewals')
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit dashboard JSON' }))
    const file = { size: 500, text: async () => JSON.stringify(bound) }
    fireEvent.change(screen.getByLabelText('Dashboard JSON file'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByLabelText('Dashboard JSON').value).toBe(JSON.stringify(bound)))
    expect(mockPost).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
    const confirm = await screen.findByRole('button', { name: 'Apply to draft' })
    expect(mockPost).toHaveBeenCalledWith('/dashflows/validate-json', bound)
    fireEvent.click(confirm)
    expect(await screen.findByRole('heading', { name: 'Portable sales' })).toBeTruthy()
    expect(screen.getByText(/JSON applied to this tab/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('heading', { name: 'Renewal dashboard' })).toBeTruthy()
    expect(mockPost).toHaveBeenCalledTimes(1)
})

it('opens the JSON editor directly, refuses unauthorized sources and invalidates checks on edit', async () => {
    window.history.replaceState(null, '', '/dashflows?advanced=1&json=1')
    try {
        openDashboard('/dashflows')
        const editor = await screen.findByLabelText('Dashboard JSON')
        const definition = {
            ...mockImported.definition,
            cards: [{ ...mockImported.definition.cards[0], params: {}, scope: 'Sales', hash: 'ab'.repeat(32) }]
        }
        const paste = (obj) => fireEvent.change(editor, { target: { value: JSON.stringify(obj) } })
        const check = () => fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
        paste({ ...definition, harness: 'Different team' })
        check()
        expect(await screen.findByText(/Choose a harness available/)).toBeTruthy()
        expect(mockPost).not.toHaveBeenCalled()
        mockPost.mockRejectedValueOnce({ response: { status: 403 } }).mockResolvedValueOnce({ data: { definition } })
        paste(definition)
        check()
        expect(await screen.findByText(/Could not check this design/)).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull()
        check()
        await screen.findByRole('button', { name: 'Apply to draft' })
        paste({ ...definition, title: 'Edited after validation' })
        expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(mockPost).toHaveBeenCalledTimes(2)
        expect(mockPost).toHaveBeenCalledWith('/dashflows/validate-json', definition)
    } finally {
        window.history.replaceState(null, '', '/')
    }
})

it('downloads a native definition or bound template, keeping the scheduled destination out of both files', async () => {
    const prior = mockImported.definition
    const definition = {
        ...prior,
        intervalSeconds: 604800,
        refreshOnOpenSeconds: 86400,
        delivery: 'weekly',
        cards: [
            {
                ...prior.cards[0],
                params: {},
                scope: 'Sales',
                hash: 'ab'.repeat(32),
                review: { messages: ['private text'], resolved: false }
            }
        ]
    }
    mockImported.definition = definition
    const createUrl = jest.fn(() => 'blob:definition')
    const restoreCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const restoreRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperties(URL, {
        createObjectURL: { configurable: true, value: createUrl },
        revokeObjectURL: { configurable: true, value: jest.fn() }
    })
    window.history.replaceState(null, '', '/dashflows/imported?advanced=1&json=1')
    try {
        const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        const { unmount } = openDashboard('/dashflows/imported')
        fireEvent.click(await screen.findByText('Export current definition'))
        fireEvent.click(screen.getByRole('button', { name: 'Export bound template' }))
        expect(click.mock.instances.map((a) => a.download)).toEqual(['dashboard.definition.json', 'dashboard.bound.json'])
        unmount()
        const [native, bound] = await Promise.all(
            createUrl.mock.calls.map(
                ([blob]) =>
                    new Promise((resolve, reject) => {
                        const reader = new FileReader()
                        reader.onload = () => resolve(JSON.parse(reader.result))
                        reader.onerror = reject
                        reader.readAsText(blob)
                    })
            )
        )
        expect(native).toEqual({ ...prior, cards: [{ ...prior.cards[0], scope: 'Sales', params: {}, hash: 'ab'.repeat(32) }] })
        expect(bound).toEqual({
            template: mockLayout,
            harness: 'Destination',
            bindings: [{ id: 'sales', source: 'dest-pin', params: {}, scope: 'Sales', valueField: 'amount', labelField: 'region' }]
        })
        expect(mockPost).not.toHaveBeenCalled()
    } finally {
        mockImported.definition = prior
        window.history.replaceState(null, '', '/')
        if (restoreCreate) Object.defineProperty(URL, 'createObjectURL', restoreCreate)
        else delete URL.createObjectURL
        if (restoreRevoke) Object.defineProperty(URL, 'revokeObjectURL', restoreRevoke)
        else delete URL.revokeObjectURL
    }
})

it.each(['source', 'valueField'])('moving a card keeps its preview and changing %s drops it', async (field) => {
    const { act } = require('@testing-library/react')
    mockGetOverride = async (url) =>
        url === '/dashflows/sources/Analyst'
            ? {
                  data: {
                      sources: ['pin', 'other-pin'].map((key) => ({
                          key,
                          hash: 'hash',
                          displayName: key,
                          params: [],
                          columns: [
                              { name: 'region', type: 'text' },
                              { name: 'amount', type: 'numeric' },
                              { name: 'total', type: 'numeric' }
                          ]
                      }))
                  }
              }
            : null
    let nextId = 0
    Object.defineProperty(window.crypto, 'randomUUID', { value: () => 'preview-' + ++nextId, configurable: true })
    mockFlow.mockImplementation((props) =>
        createElement(
            'div',
            null,
            props.nodes.map((node) => createElement(props.nodeTypes[node.type], { key: node.id, data: node.data }))
        )
    )
    try {
        openDashboard('/dashflows/empty')
        const add = await screen.findByRole('button', { name: 'Add card' })
        await waitFor(() => expect(add.disabled).toBe(false))
        fireEvent.click(add)
        fireEvent.change(await screen.findByLabelText('What should this card show?'), { target: { value: 'Sales by region' } })
        const card = {
            id: 'proposed',
            title: 'Preview sales',
            kind: 'donut',
            source: 'pin',
            hash: 'hash',
            params: {},
            scope: 'Synthetic sales',
            labelField: 'region',
            valueField: 'amount'
        }
        mockPost.mockResolvedValueOnce({
            data: {
                definition: { harness: 'Analyst', title: 'Sales', cards: [card] },
                schemas: [],
                previews: [{ cardId: card.id, count: 1, rows: [{ region: 'North', amount: 12, total: 15 }] }]
            }
        })
        fireEvent.click(screen.getByRole('button', { name: 'Preview card' }))
        await screen.findByRole('group', { name: card.title })
        fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
        await screen.findByText(/Draft preview · Save/)
        fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
        let props = mockFlow.mock.calls.at(-1)[0]
        const added = props.nodes[0]
        const sample = added.data.sample
        expect(sample.rows[0].amount).toBe(12)
        act(() => props.onNodeDragStop(null, { id: added.id, position: { x: 147, y: 93 } }))
        props = mockFlow.mock.calls.at(-1)[0]
        expect(props.nodes[0].position).toEqual({ x: 147, y: 93 })
        expect(props.nodes[0].data.sample).toBe(sample)
        expect(screen.getByRole('group', { name: card.title })).toBeTruthy()
        const changed = { ...props.nodes[0].data.card, [field]: field === 'source' ? 'other-pin' : 'total' }
        await act(async () => props.nodes[0].data.edit(changed))
        mockPost.mockResolvedValue({ data: { problems: [], warnings: [] } })
        const apply = screen.getByRole('button', { name: 'Apply filters & settings' })
        await waitFor(() => expect(apply.disabled).toBe(false))
        fireEvent.click(apply)
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        props = mockFlow.mock.calls.at(-1)[0]
        expect(props.nodes[0].data.card[field]).toBe(changed[field])
        expect(props.nodes[0].data.sample).toBeUndefined()
        expect(screen.queryByText(/Draft preview · Save/)).toBeNull()
    } finally {
        mockGetOverride = null
        mockFlow.mockImplementation(() => null)
    }
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'

import { DashFlowsEnabled } from './index'

jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        post: (...args) => mockPost(...args),
        get: async (url) => {
            if (url === '/dashflows/sources/Analyst')
                return { data: { sources: [{ key: 'pin', hash: 'hash', name: 'Sales', params: [], columns: [] }] } }
            if (url === '/dashflows/empty')
                return {
                    data: { ...mockDashboard, id: 'empty', definition: { ...mockDashboard.definition, harness: 'Analyst', cards: [] } }
                }
            if (url === '/dashflows') return { data: [mockDashboard] }
            if (url === '/dashflows/sources') return { data: [{ name: 'Analyst' }] }
            return { data: mockDashboard }
        }
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
const mockPost = jest.fn()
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
    window.localStorage.setItem('cuttlely.workspace-ui.designer', 'new')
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
    await screen.findByRole('heading', { name: 'Untitled dashboard' })
    fireEvent.click(screen.getByRole('link', { name: 'Back to GRASP' }))
    expect(await screen.findByRole('heading', { name: 'GRASP workspace' })).toBeTruthy()
})

it('keeps unsaved edits in the dashboard view and asks before leaving them behind', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    openDashboard('/dashflows/renewals')
    await screen.findByRole('heading', { name: 'Renewal dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Unfinished dashboard' } })
    fireEvent.click(screen.getByRole('button', { name: 'View dashboard' }))
    expect(confirm).not.toHaveBeenCalled()

    const back = screen.getByRole('link', { name: 'Back to Dashflows' })
    fireEvent.click(back)
    expect(confirm).toHaveBeenCalledWith('Discard unsaved dashboard changes?')
    expect(screen.getByRole('heading', { name: 'Unfinished dashboard' })).toBeTruthy()
    fireEvent.click(back)
    expect(await screen.findByRole('heading', { name: 'Untitled dashboard' })).toBeTruthy()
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
    const add = await screen.findByRole('button', { name: 'Add to canvas' })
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

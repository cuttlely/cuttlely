/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'

const mockGet = jest.fn()
jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        get: (...args) => mockGet(...args),
        post: jest.fn(() => new Promise(() => {})),
        put: jest.fn(),
        delete: jest.fn()
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: () => null,
    Background: () => null,
    Controls: () => null
}))
import { DashFlowsEnabled } from './index'
import VisualStudio from './VisualStudio'

const record = {
    id: 'dash-1',
    revision: 1,
    definition: {
        title: 'ZZ-TEST sample dashboard',
        harness: 'test-harness',
        intervalSeconds: 0,
        layout: 'canvas',
        cards: [{ id: 'c1', title: 'Metric', kind: 'metric', source: 'test:src', valueField: 'amount', x: 0, y: 0 }]
    },
    snapshot: { refreshedAt: '2026-03-03T00:00:00Z', cards: [{ cardId: 'c1', rows: [{ amount: 1 }], source: {} }] }
}
const archived = {
    id: 'dash-2',
    revision: 4,
    definition: {
        title: 'ZZ-TEST other dashboard',
        harness: 'test-harness',
        intervalSeconds: 0,
        layout: 'canvas',
        cards: [],
        archived: true
    },
    snapshot: null
}
const dashboards = [record, archived]
const baseProps = {
    client: { get: jest.fn(() => new Promise(() => {})), post: jest.fn(), put: jest.fn() },
    sources: [{ name: 'test-harness', label: 'Test' }],
    Card: () => null,
    user: 'tester',
    workspaceId: 'ws-1',
    dashboards
}

const mockListGet = async (url) => {
    if (url === '/dashflows') return { data: dashboards }
    if (url === '/dashflows/sources') return { data: [{ name: 'test-harness' }] }
    if (url.startsWith('/dashflows/sources/')) return { data: { sources: [] } }
    if (url === '/dashflows/dash-1' || url.startsWith('/dashflows/dash-1')) return { data: record }
    if (url === '/dashflows/dash-2' || url.startsWith('/dashflows/dash-2')) return { data: archived }
    return { data: record }
}

function mount(path, visual = true) {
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
                    createElement(Route, { path: '/dashflows', element: createElement(DashFlowsEnabled, { visual }) }),
                    createElement(Route, { path: '/dashflows/:id', element: createElement(DashFlowsEnabled, { visual }) }),
                    createElement(Route, { path: '/workspace/grasp', element: createElement('h1', null, 'GRASP workspace') })
                )
            )
        )
    )
}

describe('Dashflow editor Back to Dashflows (issue #830)', () => {
    beforeEach(() => {
        mockGet.mockReset()
        mockGet.mockImplementation(mockListGet)
        window.sessionStorage.clear()
        window.localStorage.setItem('cuttlely.workspace-ui.designer', 'new')
    })
    afterEach(() => {
        window.history.replaceState(null, '', '/')
    })

    it('links visual editor Back to Dashflows to the dashboard list', () => {
        render(createElement(VisualStudio, { ...baseProps, initial: record }))
        const back = screen.getByRole('link', { name: 'Back to Dashflows' })
        expect(back.getAttribute('href')).toBe('/dashflows?dashboards=1')
    })

    it('renders the dashboard list as the page for /dashflows?dashboards=1', async () => {
        mount('/dashflows?dashboards=1')
        expect(await screen.findByRole('heading', { name: 'My dashboards' })).toBeTruthy()
        expect(screen.queryByRole('heading', { name: 'What do you want to see?' })).toBeNull()
        expect(screen.queryByDisplayValue('Untitled dashboard')).toBeNull()
        expect(screen.queryByRole('heading', { name: 'Untitled dashboard' })).toBeNull()
        expect((await screen.findByRole('link', { name: 'ZZ-TEST sample dashboard' })).getAttribute('href')).toBe('/dashflows/dash-1')
        expect(screen.getByRole('link', { name: 'ZZ-TEST other dashboard (archived)' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Archive ZZ-TEST sample dashboard' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Restore ZZ-TEST other dashboard' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Delete ZZ-TEST other dashboard' })).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Close panel' })).toBeNull()
    })

    it('cancels a library delete and confirms a permanent delete', async () => {
        const client = jest.requireMock('@/api/client').default
        client.post.mockResolvedValue({ data: { ...record, definition: { ...record.definition, archived: true }, revision: 2 } })
        client.delete.mockResolvedValue({ data: { id: 'dash-2', deleted: true } })
        mount('/dashflows?dashboards=1')
        fireEvent.click(await screen.findByRole('button', { name: 'Delete ZZ-TEST other dashboard' }))
        expect(screen.getByRole('heading', { name: 'Delete ZZ-TEST other dashboard?' })).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(client.delete).not.toHaveBeenCalled()
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Delete ZZ-TEST other dashboard' }))
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
        expect(client.delete).toHaveBeenCalledWith('/dashflows/dash-2', { data: { revision: 4 } })
        expect(await screen.findByRole('link', { name: 'ZZ-TEST sample dashboard' })).toBeTruthy()
        expect(screen.queryByRole('link', { name: 'ZZ-TEST other dashboard (archived)' })).toBeNull()
    })

    it('shows the server message when a library delete is refused', async () => {
        const client = jest.requireMock('@/api/client').default
        client.delete.mockRejectedValue({ response: { data: { message: 'Archive this dashboard before deleting it.' } } })
        mount('/dashflows?dashboards=1')
        fireEvent.click(await screen.findByRole('button', { name: 'Delete ZZ-TEST other dashboard' }))
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
        expect(await screen.findByText('Archive this dashboard before deleting it.')).toBeTruthy()
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        expect(screen.getByRole('link', { name: 'ZZ-TEST other dashboard (archived)' })).toBeTruthy()
    })

    it('offers Delete dashboard in the open menu only after archive', async () => {
        const client = jest.requireMock('@/api/client').default
        client.delete.mockResolvedValue({ data: { id: 'dash-2', deleted: true } })
        const active = mount('/dashflows/dash-1?advanced=1', false)
        fireEvent.click(await screen.findByRole('button', { name: 'More dashboard actions' }))
        expect(await screen.findByRole('menuitem', { name: 'Archive dashboard' })).toBeTruthy()
        expect(screen.queryByRole('menuitem', { name: 'Delete dashboard' })).toBeNull()
        active.unmount()
        mount('/dashflows/dash-2?advanced=1', false)
        fireEvent.click(await screen.findByRole('button', { name: 'More dashboard actions' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete dashboard' }))
        expect(screen.getByRole('heading', { name: 'Delete ZZ-TEST other dashboard?' })).toBeTruthy()
        client.delete.mockClear()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(client.delete).not.toHaveBeenCalled()
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete dashboard' }))
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
        expect(client.delete).toHaveBeenCalledWith('/dashflows/dash-2', { data: { revision: 4 } })
        expect(await screen.findByRole('heading', { name: 'My dashboards' })).toBeTruthy()
    })

    it('keeps the open dashboard delete dialog open and shows a refused delete', async () => {
        const client = jest.requireMock('@/api/client').default
        client.delete.mockRejectedValue({ response: { data: { message: 'Reload this dashboard before deleting it.' } } })
        mount('/dashflows/dash-2?advanced=1', false)
        fireEvent.click(await screen.findByRole('button', { name: 'More dashboard actions' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete dashboard' }))
        const dialog = await screen.findByRole('dialog')
        fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
        const alert = await screen.findByRole('alert')
        expect(alert.textContent).toContain('Reload this dashboard before deleting it.')
        expect(dialog.contains(alert)).toBe(true)
        expect(screen.getByRole('heading', { name: 'Delete ZZ-TEST other dashboard?' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Cancel' }).disabled).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete dashboard' }))
        expect(screen.getByRole('heading', { name: 'Delete ZZ-TEST other dashboard?' })).toBeTruthy()
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('keeps plain /dashflows as the new-dashboard start screen', async () => {
        mount('/dashflows')
        expect(await screen.findByRole('heading', { name: 'What do you want to see?' })).toBeTruthy()
        expect(screen.queryByRole('heading', { name: 'My dashboards' })).toBeNull()
        expect(screen.queryByRole('link', { name: 'ZZ-TEST other dashboard' })).toBeNull()
    })

    it('lands visual editor Back to Dashflows on the dashboard list', async () => {
        const view = mount('/dashflows/dash-1')
        const back = await screen.findByRole('link', { name: 'Back to Dashflows' })
        expect(back.getAttribute('href')).toBe('/dashflows?dashboards=1')
        view.unmount()
        mount(back.getAttribute('href'))
        expect(await screen.findByRole('heading', { name: 'My dashboards' })).toBeTruthy()
        expect(screen.queryByRole('heading', { name: 'What do you want to see?' })).toBeNull()
        expect(screen.queryByDisplayValue('Untitled dashboard')).toBeNull()
    })

    it('lands advanced editor Back to Dashflows on the dashboard list', async () => {
        mount('/dashflows/dash-1?advanced=1', false)
        fireEvent.click(await screen.findByRole('link', { name: 'Back to Dashflows' }))
        expect(await screen.findByRole('heading', { name: 'My dashboards' })).toBeTruthy()
        expect(screen.queryByRole('heading', { name: 'Untitled dashboard' })).toBeNull()
        expect(screen.queryByRole('heading', { name: 'What do you want to see?' })).toBeNull()
        expect(await screen.findByRole('link', { name: 'ZZ-TEST sample dashboard' })).toBeTruthy()
    })
})

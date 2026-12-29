/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import DashFlows from './index'

jest.mock('@/api/client', () => ({
    __esModule: true,
    default: Object.assign(jest.fn(), { get: jest.fn(), post: jest.fn(), put: jest.fn() })
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ config: { DASH_FLOWS: true }, loading: false }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({ __esModule: true, default: () => null, Background: () => null, Controls: () => null }))

const client = jest.requireMock('@/api/client').default
if (typeof globalThis.Request === 'undefined') {
    globalThis.Request = class {
        constructor(input, init = {}) {
            this.url = typeof input === 'string' ? input : input.url
            this.method = init.method || 'GET'
            this.signal = init.signal
        }
    }
}

beforeEach(() => {
    window.history.replaceState({ idx: 0 }, '', '/workspace/grasp')
    window.history.pushState({ idx: 1 }, '', '/dashflows')
    window.localStorage.clear()
    window.sessionStorage.clear()
    jest.clearAllMocks()
    const dashboards = []
    client.get.mockImplementation(async (url) => {
        if (url === '/dashflows') return { data: dashboards }
        if (url === '/dashflows/created') return { data: dashboards[0] }
        if (url === '/dashflows/sources')
            return {
                data: [
                    { name: 'test-a', label: 'Test A' },
                    { name: 'test-b', label: 'Test B' }
                ]
            }
        if (url.endsWith('/queries')) return { data: { queries: [] } }
        return { data: { sources: [] } }
    })
    client.post.mockImplementation(async (_url, { definition }) => {
        const record = { id: 'created', revision: 1, definition: { ...definition, title: 'Saved test dashboard' }, snapshot: null }
        dashboards.push(record)
        return { data: record }
    })
})
afterEach(() => {
    jest.restoreAllMocks()
    window.history.replaceState(null, '', '/')
})

it.each([
    ['Back', false],
    ['+ New dashboard', false],
    ['Back', true],
    ['+ New dashboard', true]
])('after first autosave, %s stays client-side (pending edits: %s)', async (exit, dirty) => {
    const store = createStore(() => ({ auth: { isAuthenticated: true, user: { id: 'designer', activeWorkspaceId: 'team' } } }))
    const router = createBrowserRouter([
        { path: '/workspace/grasp', element: <div>Grasp</div> },
        { path: '/dashflows', element: <DashFlows /> },
        { path: '/dashflows/:id', element: <DashFlows /> }
    ])
    const view = render(
        <Provider store={store}>
            <RouterProvider router={router} />
        </Provider>
    )
    try {
        await screen.findByRole('region', { name: 'Step 1: choose data' })
        fireEvent.click(screen.getByRole('button', { name: 'Choose a data source' }))
        fireEvent.click(screen.getByRole('button', { name: 'Test A' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledWith('/dashflows', expect.anything(), expect.anything()), { timeout: 3000 })
        await waitFor(() => expect(window.location.pathname).toBe('/dashflows/created'))
        expect(router.state.location.pathname).toBe('/dashflows')
        expect(screen.getByRole('textbox', { name: 'Dashboard title' })).toBeTruthy()
        const savedHistoryLength = window.history.length

        if (dirty) fireEvent.change(screen.getByLabelText('Dashboard title'), { target: { value: 'Pending edits' } })
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        if (exit !== 'Back') fireEvent.click(screen.getByRole('button', { name: 'My dashboards' }))
        const link = screen.getByRole('link', { name: exit === 'Back' ? 'Back to Dashflows' : exit })
        const event = createEvent.click(link, { button: 0 })
        fireEvent(link, event)
        expect(event.defaultPrevented).toBe(true)
        if (dirty) {
            await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
            expect(screen.getByLabelText('Dashboard title').value).toBe('Pending edits')
            expect(window.location.pathname).toBe('/dashflows/created')
            confirm.mockReturnValue(true)
            fireEvent.click(link)
        }
        if (exit === 'Back') {
            await screen.findByRole('heading', { name: 'My dashboards' })
            expect(router.state.location.search).toBe('?dashboards=1')
        } else {
            await screen.findByRole('region', { name: 'Step 1: choose data' })
            expect(screen.getByLabelText('Dashboard title').value).toBe('Untitled dashboard')
            expect(screen.queryByRole('link', { name: '+ New dashboard' })).toBeNull()
        }
        expect(window.location.pathname).toBe('/dashflows')
        expect(confirm).toHaveBeenCalledTimes(dirty ? 2 : 0)
        expect(client.post).toHaveBeenCalledTimes(1)
        if (exit === '+ New dashboard') {
            expect(window.history.length).toBe(savedHistoryLength + 1)
            await router.navigate(-1)
            await waitFor(() => expect(router.state.location.pathname).toBe('/dashflows/created'))
            expect((await screen.findByRole('textbox', { name: 'Dashboard title' })).value).toBe('Saved test dashboard')
        }
    } finally {
        view.unmount()
        router.dispose()
    }
})

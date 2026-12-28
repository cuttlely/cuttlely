/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
// jsdom has no fetch Request, which the router builds for each route change.
if (typeof globalThis.Request === 'undefined') {
    globalThis.Request = class {
        constructor(input, init = {}) {
            this.url = typeof input === 'string' ? input : input.url
            this.method = init.method || 'GET'
            this.signal = init.signal
        }
    }
}
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { createStore } from 'redux'

const mockGet = jest.fn()
const mockPut = jest.fn()
jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        get: (...args) => mockGet(...args),
        post: jest.fn(() => new Promise(() => {})),
        put: (...args) => mockPut(...args)
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({ __esModule: true, default: () => null, Background: () => null, Controls: () => null }))

import { DashFlowsEnabled } from './index'
import VisualStudio from './VisualStudio'

const dashboard = {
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

const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })

// Opens the dashboard from the list inside the app, as the Open dashboard selector does, so browser Back is a
// same-document router navigation.
function mount(path, advanced = false) {
    const store = createStore(() => ({ auth: { isAuthenticated: true, user: { id: 'designer', activeWorkspaceId: 'team' } } }))
    const element = advanced
        ? createElement(DashFlowsEnabled, { visual: false })
        : createElement(VisualStudio, {
              client: { get: (...a) => mockGet(...a), post: jest.fn(() => new Promise(() => {})), put: (...a) => mockPut(...a) },
              initial: dashboard,
              definition: dashboard.definition,
              sources: [{ name: 'test-harness', label: 'Test' }],
              Card: () => null,
              user: 'tester',
              workspaceId: 'ws-1',
              dashboards: [dashboard]
          })
    const router = createMemoryRouter(
        [
            {
                element: createElement(Outlet),
                children: [
                    { path: '/dashflows', element: createElement('h1', null, 'Dashboard list') },
                    { path: '/dashflows/:id', element }
                ]
            }
        ],
        { initialEntries: ['/dashflows', path], initialIndex: 1 }
    )
    render(createElement(Provider, { store }, createElement(RouterProvider, { router })))
    return router
}

const browserBack = async (router) => {
    await act(async () => {
        await router.navigate(-1)
    })
    await flush()
}

describe('Dashflow browser Back with unsaved edits (issue #830)', () => {
    beforeEach(() => {
        mockGet.mockReset()
        mockPut.mockReset()
        window.sessionStorage.clear()
        window.localStorage.setItem('cuttlely.workspace-ui.designer', 'new')
        window.history.replaceState(null, '', '/dashflows/dash-1')
    })
    afterEach(() => {
        jest.restoreAllMocks()
        window.history.replaceState(null, '', '/')
    })

    it('visual editor: a failed autosave keeps browser Back from dropping the edit until the user chooses to leave', async () => {
        mockPut.mockRejectedValue(new Error('offline'))
        mockGet.mockImplementation(() => new Promise(() => {}))
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mount('/dashflows/dash-1')
        const title = await screen.findByLabelText('Dashboard title')
        fireEvent.change(title, { target: { value: 'ZZ-TEST edited title' } })
        await waitFor(() => expect(mockPut).toHaveBeenCalled(), { timeout: 3000 })
        await flush()

        await browserBack(router)
        expect(confirm).toHaveBeenCalledTimes(1)
        expect(router.state.location.pathname).toBe('/dashflows/dash-1')
        expect(screen.getByLabelText('Dashboard title').value).toBe('ZZ-TEST edited title')

        confirm.mockReturnValue(true)
        await browserBack(router)
        await waitFor(() => expect(router.state.location.pathname).toBe('/dashflows'))
    })

    it('visual editor: browser Back right after an edit, before autosave finishes, asks first', async () => {
        mockPut.mockImplementation(() => new Promise(() => {}))
        mockGet.mockImplementation(() => new Promise(() => {}))
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mount('/dashflows/dash-1')
        const title = await screen.findByLabelText('Dashboard title')
        fireEvent.change(title, { target: { value: 'ZZ-TEST edited title' } })
        await browserBack(router)
        expect(confirm).toHaveBeenCalledTimes(1)
        expect(router.state.location.pathname).toBe('/dashflows/dash-1')
    })

    it('visual editor: browser Back without unsaved edits leaves without a question', async () => {
        mockGet.mockImplementation(() => new Promise(() => {}))
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mount('/dashflows/dash-1')
        await screen.findByLabelText('Dashboard title')
        await browserBack(router)
        expect(confirm).not.toHaveBeenCalled()
        expect(router.state.location.pathname).toBe('/dashflows')
    })

    it('advanced editor: browser Back with unsaved changes asks before leaving', async () => {
        window.history.replaceState(null, '', '/dashflows/dash-1?advanced=1')
        mockGet.mockImplementation(async (url) => {
            if (url === '/dashflows') return { data: [dashboard] }
            if (url.startsWith('/dashflows/sources')) return { data: { sources: [] } }
            return { data: dashboard }
        })
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mount('/dashflows/dash-1?advanced=1', true)
        await screen.findByRole('heading', { name: 'ZZ-TEST sample dashboard' })
        fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
        fireEvent.click(screen.getByRole('button', { name: 'Dashboard settings' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'ZZ-TEST unfinished' } })

        await browserBack(router)
        expect(confirm).toHaveBeenCalledWith('Discard unsaved dashboard changes?')
        expect(router.state.location.pathname).toBe('/dashflows/dash-1')

        confirm.mockReturnValue(true)
        await browserBack(router)
        await waitFor(() => expect(router.state.location.pathname).toBe('/dashflows'))
    })
})

const draftKey = JSON.stringify(['dashflow-draft', 'team', 'designer', 'dash-1'])

const advancedGet = async (url) => {
    if (url === '/dashflows') return { data: [dashboard] }
    if (url.startsWith('/dashflows/sources')) return { data: { sources: [] } }
    return { data: dashboard }
}

async function editAdvancedTitle() {
    await screen.findByRole('heading', { name: 'ZZ-TEST sample dashboard' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard settings' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'ZZ-TEST unfinished' } })
    await waitFor(() => expect(window.sessionStorage.getItem(draftKey)).not.toBeNull())
}

function advancedSetup() {
    mockGet.mockReset()
    mockPut.mockReset()
    window.sessionStorage.clear()
    window.localStorage.setItem('cuttlely.workspace-ui.designer', 'new')
}

describe('Advanced editor Back to Dashflows with unsaved changes (issue #830)', () => {
    beforeEach(() => {
        advancedSetup()
        window.history.replaceState(null, '', '/dashflows/dash-1?advanced=1')
        mockGet.mockImplementation(advancedGet)
    })
    afterEach(() => {
        jest.restoreAllMocks()
        window.history.replaceState(null, '', '/')
    })

    it('asks once, and cancelling keeps the edits and the recovery copy', async () => {
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mount('/dashflows/dash-1?advanced=1', true)
        await editAdvancedTitle()

        fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
        await flush()
        expect(confirm).toHaveBeenCalledTimes(1)
        expect(confirm).toHaveBeenCalledWith('Discard unsaved dashboard changes?')
        expect(router.state.location.pathname).toBe('/dashflows/dash-1')
        expect(screen.getByRole('textbox', { name: 'Title' }).value).toBe('ZZ-TEST unfinished')
        expect(window.sessionStorage.getItem(draftKey)).not.toBeNull()
    })

    it('asks once, and accepting leaves and clears the recovery copy', async () => {
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
        const router = mount('/dashflows/dash-1?advanced=1', true)
        await editAdvancedTitle()

        fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
        await waitFor(() => expect(router.state.location.pathname).toBe('/dashflows'))
        expect(confirm).toHaveBeenCalledTimes(1)
        expect(window.sessionStorage.getItem(draftKey)).toBeNull()
    })
})

// The creation page is /dashflows itself, so here /dashflows renders the editor and the list sits elsewhere.
function mountCreate() {
    const store = createStore(() => ({ auth: { isAuthenticated: true, user: { id: 'designer', activeWorkspaceId: 'team' } } }))
    const router = createMemoryRouter(
        [
            {
                element: createElement(Outlet),
                children: [
                    { path: '/workspace/grasp', element: createElement('h1', null, 'GRASP home') },
                    { path: '/dashflows', element: createElement(DashFlowsEnabled, { visual: false }) },
                    { path: '/dashflows/:id', element: createElement(DashFlowsEnabled, { visual: false }) }
                ]
            }
        ],
        { initialEntries: ['/dashflows?advanced=1'] }
    )
    render(createElement(Provider, { store }, createElement(RouterProvider, { router })))
    return router
}

describe('Advanced editor create redirect (issue #830)', () => {
    beforeEach(() => {
        advancedSetup()
        window.history.replaceState(null, '', '/dashflows?advanced=1')
    })
    afterEach(() => {
        jest.restoreAllMocks()
        window.history.replaceState(null, '', '/')
    })

    it('opens the saved dashboard after Save draft without asking to discard changes', async () => {
        const created = { ...dashboard, id: 'dash-new', definition: { ...dashboard.definition, title: 'ZZ-TEST new dashboard' } }
        mockGet.mockImplementation(async (url) => {
            if (url === '/dashflows') return { data: [] }
            if (url === '/dashflows/sources') return { data: [{ name: 'test-harness' }] }
            if (url.startsWith('/dashflows/sources/')) return { data: { sources: [] } }
            return { data: created }
        })
        const api = jest.requireMock('@/api/client').default
        api.post.mockReset()
        api.post.mockImplementation(async (url) => {
            if (url === '/dashflows') return { data: created }
            return new Promise(() => {})
        })
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
        const router = mountCreate()
        await flush()
        await flush()
        fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
        const title = screen.getByRole('textbox', { name: 'Title' })
        fireEvent.change(title, { target: { value: 'ZZ-TEST new dashboard' } })
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Harness' }))
        fireEvent.click(await screen.findByRole('option', { name: 'test-harness' }))
        const save = screen.getByRole('button', { name: 'Save draft' })
        fireEvent.click(save)
        await waitFor(() => expect(api.post).toHaveBeenCalled())
        await flush()
        await flush()
        await waitFor(() => expect(router.state.location.pathname).toBe('/dashflows/dash-new'))
        expect(confirm).not.toHaveBeenCalled()
        expect(api.post.mock.calls.filter((c) => c[0] === '/dashflows')).toHaveLength(1)
        await screen.findByRole('heading', { name: 'ZZ-TEST new dashboard' })
    })
})

it('browser Back cancels unapplied filter definitions without saving or reloading', async () => {
    mockGet.mockReset()
    mockPut.mockReset()
    mockGet.mockResolvedValue({ data: { sources: [] } })
    const router = mount('/dashflows/dash-1')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard filters' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }))
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Unapplied synthetic filter' } })
    await browserBack(router)
    expect(router.state.location.pathname).toBe('/dashflows')
    expect(mockPut).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Dashboard list' })).toBeTruthy()
})

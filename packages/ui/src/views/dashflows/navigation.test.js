/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'

import client from '@/api/client'
import { DashFlowsEnabled } from './index'

jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn() } }))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({ __esModule: true, default: () => null, Background: () => null, Controls: () => null }))

const dashboard = {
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
    client.get.mockImplementation(async (url) => {
        if (url === '/dashflows') return { data: [dashboard] }
        if (url === '/dashflows/sources') return { data: [] }
        return { data: dashboard }
    })
})

afterEach(() => {
    window.localStorage.removeItem('cuttlely.workspace-ui.designer')
    jest.restoreAllMocks()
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

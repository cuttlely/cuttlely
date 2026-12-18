/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'

import DashFlows, { DashFlowsEnabled } from './index'

let mockGrants = ['dashflows:view']
jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        get: (url) => mockGet(url),
        post: (...args) => mockPost(...args)
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        hasPermission: (value) =>
            String(value)
                .split(',')
                .some((key) => mockGrants.includes(key.trim()))
    })
}))
jest.mock('@/store/context/ConfigContext', () => ({
    useConfig: () => ({ config: { DASH_FLOWS: true }, loading: false })
}))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: () => null,
    Background: () => null,
    Controls: () => null
}))

const mockGet = jest.fn()
const mockPost = jest.fn()
const personalCan = { view: true, edit: true, refresh: true, publish: false, manageAccess: true }
const personal = {
    id: 'mine',
    revision: 1,
    definition: {
        title: 'My dashboard',
        visibility: 'personal',
        harness: 'Analyst',
        intervalSeconds: 0,
        cards: [{ id: 'total', title: 'Total', kind: 'metric', source: 'pin' }]
    },
    can: personalCan
}
const team = {
    id: 'team-board',
    revision: 1,
    definition: {
        title: 'Team dashboard',
        visibility: 'team',
        harness: 'Analyst',
        intervalSeconds: 0,
        cards: [{ id: 'total', title: 'Total', kind: 'metric', source: 'pin' }]
    },
    can: { view: true, edit: false, refresh: false, publish: false, manageAccess: false }
}

function open(path, view = DashFlowsEnabled) {
    const store = createStore(() => ({ auth: { isAuthenticated: true, user: { id: 'reader', activeWorkspaceId: 'team' } } }))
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
                    createElement(Route, { path: '/dashflows', element: createElement(view) }),
                    createElement(Route, { path: '/dashflows/:id', element: createElement(view) })
                )
            )
        )
    )
}

beforeEach(() => {
    mockGrants = ['dashflows:view']
    window.matchMedia =
        window.matchMedia ||
        ((query) => ({
            matches: false,
            media: query,
            addListener() {},
            removeListener() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() {
                return false
            }
        }))
    mockPost.mockReset()
    mockGet.mockReset()
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/mine') return { data: personal }
        if (url === '/dashflows/team-board') return { data: team }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [{ name: 'Analyst' }] }
        if (url === '/dashflows') return { data: [personal] }
        if (url === '/dashflows/publications') return { data: [] }
        const error = new Error('Dashboard not found.')
        error.response = { status: 404, data: { message: 'Dashboard not found.' } }
        throw error
    })
})

it('lets a view-only owner edit, refresh, archive and transfer their personal dashboard', async () => {
    open('/dashflows/mine')
    expect(await screen.findByRole('heading', { name: 'My dashboard' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    expect(screen.getByRole('menuitem', { name: 'Transfer ownership' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Archive dashboard' })).toBeTruthy()
})

it('shows a view-only member no edit controls on a team dashboard', async () => {
    open('/dashflows/team-board')
    expect(await screen.findByRole('heading', { name: 'Team dashboard' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    expect(screen.queryByRole('menuitem', { name: 'Transfer ownership' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Archive dashboard' })).toBeNull()
})

it('follows can for team transfer and publish even when the role grants differ', async () => {
    mockGrants = ['dashflows:view', 'dashflows:publish', 'dashflows:manage', 'dashflows:share-public', 'chatflows:update']
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/team-board')
            return { data: { ...team, can: { view: true, edit: false, refresh: false, publish: false, manageAccess: false } } }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [] }
        if (url === '/dashflows') return { data: [] }
        return { data: team }
    })
    open('/dashflows/team-board')
    expect(await screen.findByRole('heading', { name: 'Team dashboard' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Publish/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    expect(screen.queryByRole('menuitem', { name: 'Transfer ownership' })).toBeNull()
})

it('shows team transfer and publish when can allows them', async () => {
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/team-board')
            return {
                data: {
                    ...team,
                    snapshot: { id: 'stored', cards: [] },
                    can: { view: true, edit: true, refresh: true, publish: true, publicShare: true, manageAccess: true }
                }
            }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [] }
        if (url === '/dashflows') return { data: [] }
        return { data: team }
    })
    open('/dashflows/team-board')
    const publish = await screen.findByRole('button', { name: /Publish/ })
    expect(publish).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    expect(screen.getByRole('menuitem', { name: 'Transfer ownership' })).toBeTruthy()
    fireEvent.click(publish)
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Audience' }))
    expect(await screen.findByRole('option', { name: 'Anyone with the public link' })).toBeTruthy()
})

it('closes the transfer dialog and reloads the dashboard after ownership moves', async () => {
    const owner = '00000000-0000-4000-8000-000000000002'
    const board = {
        ...team,
        snapshot: { id: 'stored', cards: [] },
        can: { view: true, edit: true, refresh: true, publish: true, publicShare: true, manageAccess: true }
    }
    let moved = false
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/team-board')
            return { data: moved ? { ...board, revision: 4, snapshot: null, published: false, publicToken: null } : board }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [] }
        if (url === '/dashflows') return { data: [] }
        return { data: board }
    })
    mockPost.mockImplementation(async (url) => {
        if (String(url).endsWith('/owner')) {
            moved = true
            return { data: { id: 'team-board', revision: 4, owner } }
        }
        return { data: {} }
    })
    open('/dashflows/team-board')
    expect(await screen.findByRole('heading', { name: 'Team dashboard' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Transfer ownership' }))
    fireEvent.change(screen.getByLabelText('New owner’s team member ID'), { target: { value: owner } })
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Transfer team dashboard' })).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Team dashboard' })).toBeTruthy()
    expect(mockPost).toHaveBeenCalledWith('/dashflows/team-board/owner', { owner, revision: 1 })
})

it('returns to the dashboard list when a transferred dashboard is no longer visible', async () => {
    const owner = '00000000-0000-4000-8000-000000000002'
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/team-board') {
            if (mockPost.mock.calls.some((call) => String(call[0]).endsWith('/owner'))) {
                const error = new Error('Dashboard not found.')
                error.response = { status: 404, data: { message: 'Dashboard not found.' } }
                throw error
            }
            return {
                data: {
                    ...team,
                    snapshot: { id: 'stored', cards: [] },
                    can: { view: true, edit: true, refresh: true, publish: true, publicShare: false, manageAccess: true }
                }
            }
        }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [] }
        if (url === '/dashflows') return { data: [] }
        return { data: team }
    })
    mockPost.mockImplementation(async (url) => {
        if (String(url).endsWith('/owner')) return { data: { id: 'team-board', revision: 4, owner } }
        return { data: {} }
    })
    open('/dashflows/team-board')
    expect(await screen.findByRole('heading', { name: 'Team dashboard' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'More dashboard actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Transfer ownership' }))
    fireEvent.change(screen.getByLabelText('New owner’s team member ID'), { target: { value: owner } })
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Transfer team dashboard' })).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Team dashboard' })).toBeNull()
})

it('hides the public link when publish is allowed and public share is not', async () => {
    mockGrants = ['dashflows:view', 'dashflows:publish', 'dashflows:share-public', 'chatflows:update']
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/team-board')
            return {
                data: {
                    ...team,
                    snapshot: { id: 'stored', cards: [] },
                    can: { view: true, edit: true, refresh: true, publish: true, publicShare: false, manageAccess: false }
                }
            }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        if (url === '/dashflows/sources') return { data: [] }
        if (url === '/dashflows') return { data: [] }
        return { data: team }
    })
    open('/dashflows/team-board')
    fireEvent.click(await screen.findByRole('button', { name: /Publish/ }))
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Audience' }))
    expect(screen.getByRole('option', { name: 'Signed-in team only' })).toBeTruthy()
    expect(screen.queryByRole('option', { name: 'Anyone with the public link' })).toBeNull()
})

function libraryRows() {
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows/publications')
            return { data: [{ id: 'renewal', title: 'Renewal review', publishedAt: '2026-12-01T00:00:00.000Z' }] }
        if (url === '/dashflows') return { data: [personal, { ...team, can: { view: false } }] }
        if (url === '/dashflows/sources') return { data: [] }
        return { data: [] }
    })
}

it('keeps team publications for a view-only user and links their personal dashboards', async () => {
    mockGrants = ['dashflows:view']
    libraryRows()
    open('/dashflows', DashFlows)
    expect(await screen.findByRole('heading', { name: 'Team dashboards' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Renewal review/ }).getAttribute('href')).toBe('/dashboards/renewal')
    expect(mockGet).toHaveBeenCalledWith('/dashflows/publications')
    expect(screen.getByRole('link', { name: /My dashboard/ }).getAttribute('href')).toBe('/dashflows/mine')
    expect(screen.queryByRole('link', { name: /Team dashboard/ })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
})

it('lists a personal-only member’s dashboards without asking for team publications', async () => {
    mockGrants = ['dashflows:personal']
    libraryRows()
    open('/dashflows', DashFlows)
    expect(await screen.findByRole('link', { name: /My dashboard/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /My dashboard/ }).getAttribute('href')).toBe('/dashflows/mine')
    expect(mockGet).toHaveBeenCalledWith('/dashflows')
    expect(mockGet).not.toHaveBeenCalledWith('/dashflows/publications')
    expect(screen.queryByRole('link', { name: /Renewal review/ })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('Could not load team dashboards.')).toBeNull()
})

it('shows team publications and personal dashboards together for a personal and view member', async () => {
    mockGrants = ['dashflows:personal', 'dashflows:view']
    libraryRows()
    open('/dashflows', DashFlows)
    expect(await screen.findByRole('heading', { name: 'Team dashboards' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Renewal review/ }).getAttribute('href')).toBe('/dashboards/renewal')
    expect(screen.getByRole('link', { name: /My dashboard/ }).getAttribute('href')).toBe('/dashflows/mine')
    expect(mockGet).toHaveBeenCalledWith('/dashflows/publications')
    expect(mockGet).toHaveBeenCalledWith('/dashflows')
    expect(screen.queryByRole('alert')).toBeNull()
})

it('lets an admin transfer and archive someone else’s personal dashboard from the list', async () => {
    const owner = '00000000-0000-4000-8000-000000000002'
    const foreign = {
        id: 'theirs',
        revision: 3,
        definition: {
            title: 'Their dashboard',
            visibility: 'personal',
            harness: 'Analyst',
            intervalSeconds: 0,
            cards: [{ id: 'secret', title: 'Hidden' }]
        },
        can: { view: false, edit: false, refresh: false, publish: false, publicShare: false, manageAccess: true }
    }
    mockGrants = ['dashflows:manage']
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows') return { data: [foreign] }
        if (url === '/dashflows/sources') return { data: [] }
        const error = new Error('Dashboard not found.')
        error.response = { status: 404, data: { message: 'Dashboard not found.' } }
        throw error
    })
    mockPost.mockImplementation(async (url) => {
        if (String(url).endsWith('/archive')) return { data: { id: 'theirs', revision: 4, archived: true } }
        if (String(url).endsWith('/owner')) return { data: { id: 'theirs', revision: 5, owner } }
        return { data: {} }
    })
    open('/dashflows', DashFlows)
    expect(await screen.findByText('Their dashboard')).toBeTruthy()
    expect(screen.queryByText('Hidden')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Archive dashboard' }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/dashflows/theirs/archive', { revision: 3, archived: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    fireEvent.change(screen.getByLabelText('New owner’s team member ID'), { target: { value: owner } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Transfer ownership' }).at(-1))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/dashflows/theirs/owner', { owner, revision: 4 }))
    expect(mockGet).not.toHaveBeenCalledWith('/dashflows/theirs')
})

it('lets a designer with manage transfer and archive someone else’s personal dashboard from My dashboards', async () => {
    const owner = '00000000-0000-4000-8000-000000000002'
    const foreign = {
        id: 'theirs',
        revision: 3,
        definition: {
            title: 'Their dashboard',
            visibility: 'personal',
            harness: 'Analyst',
            intervalSeconds: 0,
            cards: [{ id: 'secret', title: 'Hidden' }]
        },
        can: { view: false, edit: false, refresh: false, publish: false, publicShare: false, manageAccess: true }
    }
    mockGrants = ['dashflows:design', 'dashflows:manage']
    mockGet.mockImplementation(async (url) => {
        if (url === '/dashflows') return { data: [personal, foreign] }
        if (url === '/dashflows/sources') return { data: [{ name: 'Analyst' }] }
        if (url === '/dashflows/sources/Analyst') return { data: { sources: [] } }
        const error = new Error('Dashboard not found.')
        error.response = { status: 404, data: { message: 'Dashboard not found.' } }
        throw error
    })
    mockPost.mockImplementation(async (url) => {
        if (String(url).endsWith('/archive')) return { data: { id: 'theirs', revision: 4, archived: true } }
        if (String(url).endsWith('/owner')) return { data: { id: 'theirs', revision: 5, owner } }
        return { data: {} }
    })
    open('/dashflows', DashFlows)
    fireEvent.click(await screen.findByRole('button', { name: 'My dashboards' }))
    expect(screen.getByRole('link', { name: /My dashboard/ }).getAttribute('href')).toBe('/dashflows/mine')
    expect(screen.queryByRole('link', { name: /Their dashboard/ })).toBeNull()
    expect(screen.getByText('Their dashboard')).toBeTruthy()
    expect(screen.queryByText('Hidden')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Archive dashboard' }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/dashflows/theirs/archive', { revision: 3, archived: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    fireEvent.change(screen.getByLabelText('New owner’s team member ID'), { target: { value: owner } })
    fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/dashflows/theirs/owner', { owner, revision: 4 }))
    expect(mockGet).not.toHaveBeenCalledWith('/dashflows/theirs')
})

it('hides dashboard JSON from a personal-only owner and shows it to a designer', async () => {
    mockGrants = ['dashflows:personal']
    const personalOnly = open('/dashflows/mine')
    fireEvent.click(await screen.findByRole('button', { name: 'More dashboard actions' }))
    expect(screen.queryByRole('menuitem', { name: 'Edit dashboard JSON' })).toBeNull()
    personalOnly.unmount()
    mockGrants = ['dashflows:design']
    open('/dashflows/mine')
    fireEvent.click(await screen.findByRole('button', { name: 'More dashboard actions' }))
    expect(screen.getByRole('menuitem', { name: 'Edit dashboard JSON' })).toBeTruthy()
})

it('shows the server denial when a dashboard cannot be opened', async () => {
    open('/dashflows/missing')
    expect(await screen.findByText('Dashboard not found.')).toBeTruthy()
})

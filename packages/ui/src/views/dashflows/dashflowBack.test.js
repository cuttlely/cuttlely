/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, screen } from '@testing-library/react'
jest.mock('@/api/client', () => ({
    __esModule: true,
    default: { get: jest.fn(() => new Promise(() => {})), post: jest.fn(), put: jest.fn() }
}))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: () => null,
    Background: () => null,
    Controls: () => null
}))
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
const dashboards = [record, { id: 'dash-2', definition: { title: 'ZZ-TEST other dashboard', cards: [] } }]
const baseProps = {
    client: { get: jest.fn(() => new Promise(() => {})), post: jest.fn(), put: jest.fn() },
    sources: [{ name: 'test-harness', label: 'Test' }],
    Card: () => null,
    user: 'tester',
    workspaceId: 'ws-1',
    dashboards
}

const setSearch = (search) => window.history.replaceState(null, '', '/dashflows' + search)

describe('Dashflow editor Back to Dashflows (issue #830)', () => {
    afterEach(() => setSearch(''))

    it('links Back to Dashflows to the dashboard list', () => {
        setSearch('')
        render(createElement(VisualStudio, { ...baseProps, initial: record }))
        const back = screen.getByRole('link', { name: 'Back to Dashflows' })
        expect(back.getAttribute('href')).toBe('/dashflows?dashboards=1')
    })

    it('opens the dashboard list when the page is loaded with ?dashboards=1', () => {
        setSearch('?dashboards=1')
        render(createElement(VisualStudio, { ...baseProps, definition: { title: 'Untitled dashboard', cards: [] } }))
        expect(screen.getByRole('button', { name: 'Close panel' })).toBeTruthy()
        expect(screen.getAllByText('My dashboards').length).toBeGreaterThan(1)
        expect(screen.getByRole('link', { name: 'ZZ-TEST sample dashboard' }).getAttribute('href')).toBe('/dashflows/dash-1')
        expect(screen.getByRole('link', { name: 'ZZ-TEST other dashboard' })).toBeTruthy()
    })

    it('does not open the dashboard list on a plain /dashflows load', () => {
        setSearch('')
        render(createElement(VisualStudio, { ...baseProps, definition: { title: 'Untitled dashboard', cards: [] } }))
        expect(screen.queryByRole('link', { name: 'ZZ-TEST other dashboard' })).toBeNull()
    })
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createStore } from 'redux'
import { DashFlowsEnabled } from './index'

const mockGet = jest.fn()
jest.mock('@/api/client', () => ({
    __esModule: true,
    default: {
        get: (...args) => mockGet(...args),
        post: jest.fn(),
        put: jest.fn(),
        delete: jest.fn()
    }
}))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({ __esModule: true, default: () => null, Background: () => null, Controls: () => null }))

beforeEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
    mockGet.mockReset().mockImplementation(async (url) => {
        if (url === '/dashflows' || url === '/dashflows/sources' || url === '/dashflows/uploads') return { data: [] }
        return { data: {} }
    })
})

it('a layout chosen with no data ends in the Shape dialog with that layout', async () => {
    const store = createStore(() => ({
        auth: { isAuthenticated: true, user: { id: 'synthetic-author', activeWorkspaceId: 'synthetic-workspace' } }
    }))
    render(
        <Provider store={store}>
            <MemoryRouter initialEntries={['/dashflows']}>
                <Routes>
                    <Route path='/dashflows' element={<DashFlowsEnabled visual />} />
                </Routes>
            </MemoryRouter>
        </Provider>
    )
    const starter = await screen.findByRole('button', { name: 'Start Executive KPI overview' })
    await waitFor(() => expect(starter.disabled).toBe(false))
    fireEvent.click(starter)
    expect(await screen.findByRole('button', { name: 'Close import' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Chart box:/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try sample sales data' }))
    expect((await screen.findByTestId('df-file-layout-note')).textContent.trim()).toMatch(/^Template: Executive KPI overview\./)
    expect(screen.getByRole('heading', { name: /Shape your dashboard/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preview charts' }).disabled).toBe(false)
})

// jsdom's File lacks Blob.text; use its reader so the real CSV parser runs.
beforeAll(() => {
    if (!File.prototype.text)
        Object.defineProperty(File.prototype, 'text', {
            configurable: true,
            value() {
                return new Promise((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(reader.result)
                    reader.onerror = () => reject(reader.error)
                    reader.readAsText(this)
                })
            }
        })
})

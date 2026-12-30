/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
const nodeObservers = new Map()
globalThis.ResizeObserver = class {
    constructor(onResize) {
        this.onResize = onResize
        this.targets = new Set()
    }
    observe(target) {
        if (!target.matches('.react-flow__node')) return
        this.targets.add(target)
        nodeObservers.set(target, this.onResize)
    }
    unobserve(target) {
        this.targets.delete(target)
        nodeObservers.delete(target)
    }
    disconnect() {
        for (const target of this.targets) nodeObservers.delete(target)
        this.targets.clear()
    }
}
globalThis.DOMMatrixReadOnly =
    globalThis.DOMMatrixReadOnly ||
    class {
        constructor() {
            this.m22 = 1
        }
    }
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true, hasAssignedWorkspace: () => true }) }))
jest.mock('./CanvasNode', () => () => null)
jest.mock('@/ui-component/dialog/SaveChatflowDialog', () => () => null)
jest.mock('@/ui-component/input/RichInput', () => () => null)
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('./AddNodes', () => () => null)
jest.mock('./NodeInputHandler', () => () => null)
jest.mock('./NodeSidePanel', () => () => null)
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
const nodesFixture = [
    {
        id: 'pg_1',
        position: { x: 0, y: 0 },
        data: { id: 'pg_1', name: 'postgreSQLMCP', label: 'Analytics DB', credential: 'cred-pg-1', inputs: { analystRelations: [] } }
    },
    {
        id: 'sp_1',
        position: { x: 300, y: 0 },
        data: { id: 'sp_1', name: 'harnessSpecialist', label: 'Summary', inputs: { specialistName: 'ZZ-TEST-summary' } }
    }
]
const mockFlowFixture = {
    id: 'h-1',
    name: 'ZZ-TEST-harness',
    type: 'HARNESS',
    updatedDate: '2026-12-22T01:00:00Z',
    flowData: JSON.stringify({
        nodes: nodesFixture,
        edges: [{ id: 'e1', source: 'pg_1', target: 'sp_1' }],
        viewport: { x: 0, y: 0, zoom: 1 }
    }),
    chatbotConfig: JSON.stringify({
        queryLab: {
            version: 1,
            enabled: true,
            revision: 1,
            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'c1', temperature: 0 }
        }
    })
}
const mockCalls = []
jest.mock('@/api/client', () => {
    const reply = (method, url, body) => {
        mockCalls.push(method + ' ' + url)
        if (/\/chatflows\/h-1$/.test(url)) return Promise.resolve({ data: mockFlowFixture })
        if (/\/flow-drafts\/h-1$/.test(url)) return Promise.resolve({ data: { mode: 'draft', draft: null } })
        if (/\/query-lab\/.*\/catalog$/.test(url))
            return Promise.resolve({
                data: {
                    catalogId: 'cat-1',
                    catalogFingerprint: 'fp-1',
                    fetchedAt: '2026-12-22T01:00:00Z',
                    expiresAt: '2026-12-22T01:15:00Z',
                    schemas: [{ name: 'analytics', relationCount: 1 }],
                    relations: [
                        { name: '"analytics"."fact_orders"', schema: 'analytics', relation: 'fact_orders', kind: 'table', columnCount: 2 }
                    ],
                    nextCursor: null,
                    complete: true
                }
            })
        if (/\/preview-sync$/.test(url))
            return Promise.resolve({
                data: {
                    plan: {
                        inputRevision: 'srv-1',
                        blockers: [],
                        splits: [],
                        changes: [
                            {
                                nodeId: 'pg_1',
                                sourceNodeId: 'pg_1',
                                ownerBindings: [{ specialistNodeId: 'sp_1', bindingId: 'b1' }],
                                before: { relations: [], denyAll: false },
                                after: { relations: ['"analytics"."fact_orders"'], denyAll: false },
                                invalidatePinIds: []
                            }
                        ]
                    },
                    verifiedRelations: 1,
                    affectedPins: 0
                }
            })
        if (/\/flow-drafts\/h-1$/.test(url) && method === 'PUT')
            return Promise.resolve({ data: { mode: 'draft', draft: { flowData: body } } })
        if (/\/nodes/.test(url)) return Promise.resolve({ data: [] })
        return Promise.resolve({ data: {} })
    }
    const client = {
        get: (url) => reply('GET', url),
        post: (url) => reply('POST', url),
        put: (url, body) => reply('PUT', url, body),
        delete: (url) => reply('DELETE', url),
        patch: (url) => reply('PATCH', url)
    }
    return { __esModule: true, default: client }
})
import { fireEvent, render, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { store } from '@/store'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { SnackbarProvider } from 'notistack'
import ConfirmContextProvider from '@/store/context/ConfirmContextProvider'
import { ConfigProvider } from '@/store/context/ConfigContext'
import { ErrorProvider } from '@/store/context/ErrorContext'
import { ConnectionProvider } from '@/store/context/ConnectionContext'
import { ReactFlowContext } from '@/store/context/ReactFlowContext'
import Canvas from './index'

const Providers = () =>
    createElement(
        SnackbarProvider,
        null,
        createElement(
            ConfigProvider,
            null,
            createElement(
                ErrorProvider,
                null,
                createElement(
                    ConnectionProvider,
                    null,
                    createElement(
                        ConfirmContextProvider,
                        null,
                        createElement(ThemeProvider, { theme }, createElement(ReactFlowContext, null, createElement(Canvas)))
                    )
                )
            )
        )
    )

const theme = createTheme({ palette: { orange: { main: '#f90' }, canvasHeader: { saveLight: '#eee', saveDark: '#333' } } })

const tick = (ms = 50) =>
    act(async () => {
        await new Promise((r) => setTimeout(r, ms))
    })
let router
const q = (id) => document.querySelector('[data-testid="' + id + '"]')

function openCanvas() {
    window.history.replaceState({ idx: 1 }, '', '/harnesscanvas/h-1')
    document.body.insertAdjacentHTML('beforeend', '<div id="portal"></div>')
    router = createMemoryRouter(
        [
            { path: '/harnesses', element: createElement('h1', null, 'Harness page') },
            { path: '/unauthorized', element: createElement('h1', null, 'Unauthorized') },
            { path: '/harnesscanvas/:id', element: createElement(Providers) }
        ],
        { initialEntries: ['/harnesses', '/harnesscanvas/h-1'], initialIndex: 1 }
    )
    render(createElement(Provider, { store }, createElement(RouterProvider, { router })))
}

async function openWithPendingSelection() {
    openCanvas()
    await tick(300)
    await act(async () => q('mode-tab-query-lab').click())
    await tick(300)
    const checkbox = Array.from(document.querySelectorAll('[data-testid^="ql-relation-checkbox-"] input')).find((el) =>
        el.closest('[data-testid]').getAttribute('data-testid').includes('fact_orders')
    )
    expect(checkbox).toBeTruthy()
    await act(async () => checkbox.click())
    await tick(200)
}

describe('canvas node drops', () => {
    async function dropCalculator() {
        openCanvas()
        await waitFor(() => expect(document.querySelector('.react-flow__node[data-id="pg_1"]')).not.toBeNull())
        const entry = { name: 'calculator', label: 'Calculator', type: 'Calculator', baseClasses: ['Tool'], inputs: [] }
        const drop = new MouseEvent('drop', { bubbles: true, clientX: 100, clientY: 50 })
        drop.dataTransfer = { getData: () => JSON.stringify(entry) }
        fireEvent(document.querySelector('.react-flow__pane'), drop)
        const node = document.querySelector('.react-flow__node[data-id="calculator_0"]')
        expect(node).not.toBeNull()
        expect(node.style.visibility).toBe('hidden')
        return node
    }

    it('reveals a dropped card on its first dimensions change', async () => {
        const node = await dropCalculator()
        Object.defineProperties(node, { offsetWidth: { value: 260 }, offsetHeight: { value: 138 } })
        act(() => nodeObservers.get(node)([{ target: node }]))
        expect(node.style.visibility).toBe('visible')
    })

    it('reveals a dropped card when React Flow sends no dimensions change', async () => {
        const node = await dropCalculator()
        await waitFor(() => expect(node.style.visibility).toBe('visible'))
    })
})

describe('Query Lab Save and leave uses the real save acknowledgement (issue #830)', () => {
    afterEach(() => {
        jest.restoreAllMocks()
    })

    it('saves the applied selection with the current revision and leaves', async () => {
        await openWithPendingSelection()
        const revBefore = store.getState().canvas.editRev
        await act(async () => document.querySelector('button[title="Back"] .MuiAvatar-root').click())
        await tick(100)
        expect(q('ql-unsaved-selection-dialog')).not.toBeNull()
        expect(router.state.location.pathname).toBe('/harnesscanvas/h-1')

        await act(async () => q('ql-unsaved-selection-save').click())
        for (let i = 0; i < 40 && router.state.location.pathname === '/harnesscanvas/h-1'; i++) await tick(150)
        const saves = mockCalls.filter((c) => c.startsWith('PUT /flow-drafts/h-1'))
        expect(saves.length).toBeGreaterThan(0)
        expect(store.getState().canvas.editRev).toBeGreaterThan(revBefore)
        expect(q('ql-unsaved-selection-error')).toBeNull()
        expect(store.getState().canvas.isDirty).toBe(false)
        expect(router.state.location.pathname).toBe('/harnesses')
    }, 30000)
})

/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
// Narrow viewport: the suggestion assistant is a drawer (issue #830 item 2).
jest.mock('@mui/material/useMediaQuery', () => () => true)
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
        fetchCatalog: jest.fn(),
        fetchRelationDetail: jest.fn(),
        requestSuggestions: jest.fn(),
        previewSync: jest.fn(),
        saveConfig: jest.fn(),
        testConfig: jest.fn(),
        getFeatures: jest.fn(async () => ({ data: { revision: 0, contractEnabled: false, contractsEffective: false } })),
        saveFeatures: jest.fn(),
        getContract: jest.fn(),
        validateContract: jest.fn(),
        saveContractDraft: jest.fn(),
        proposeContract: jest.fn(),
        approveContract: jest.fn(),
        deactivateContract: jest.fn()
    },
    normalizeQueryLabError: (e) => ({
        status: e?.response?.status ?? null,
        code: e?.response?.data?.code || 'QL_REQUEST_FAILED',
        message: e?.response?.data?.message || 'Request failed'
    })
}))

import { createElement, createRef } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import queryLabApi from '@/api/queryLab'
import QueryLabWorkbench from './QueryLabWorkbench'

const theme = createTheme()
const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })

const catalog = {
    catalogId: 'cat-1',
    catalogFingerprint: 'fp-1',
    fetchedAt: '2026-12-22T01:00:00Z',
    expiresAt: '2026-12-22T01:15:00Z',
    schemas: [{ name: 'analytics', relationCount: 1 }],
    relations: [
        {
            name: '"analytics"."fact_orders"',
            schema: 'analytics',
            relation: 'fact_orders',
            kind: 'table',
            columnCount: 2
        }
    ],
    nextCursor: null,
    complete: true
}

const nodes = [
    {
        id: 'pg_1',
        position: { x: 0, y: 0 },
        data: { id: 'pg_1', name: 'postgreSQLMCP', label: 'Analytics DB', credential: 'cred-pg-1', inputs: { analystRelations: [] } }
    },
    {
        id: 'sp_1',
        position: { x: 300, y: 0 },
        data: { id: 'sp_1', name: 'harnessSpecialist', label: 'Summary', inputs: { specialistName: 'ZZ-TEST-summary-metrics' } }
    }
]
const edges = [{ id: 'e1', source: 'pg_1', target: 'sp_1' }]

const settings = {
    version: 1,
    enabled: true,
    revision: 1,
    llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'c1', temperature: 0 }
}

describe('Query Lab narrow suggestion drawer and pending selection edits (issue #830)', () => {
    let container
    let root

    beforeEach(() => {
        jest.clearAllMocks()
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        queryLabApi.fetchCatalog.mockResolvedValue({ data: catalog })
        queryLabApi.previewSync.mockResolvedValue({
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
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
    })

    const renderWorkbench = (props = {}) =>
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(QueryLabWorkbench, {
                        chatflow: { id: 'cf-1', name: 'ZZ-TEST-harness', updatedDate: '2026-12-22T01:00:00Z' },
                        queryLabSettings: settings,
                        nodes,
                        edges,
                        ...props
                    })
                )
            )
        })

    const drawerPaper = () => document.body.querySelector('.MuiDrawer-paper')
    const closeButton = () => document.body.querySelector('[data-testid="ql-close-assistant-drawer"]')
    const openDrawer = async () => {
        act(() => container.querySelector('[data-testid="ql-open-assistant-drawer"]').click())
        await flush()
        expect(drawerPaper()).not.toBeNull()
    }

    test('the narrow suggestion drawer has its own visible close button that closes it', async () => {
        renderWorkbench()
        await flush()
        await openDrawer()
        const button = closeButton()
        expect(button).not.toBeNull()
        expect(button.getAttribute('aria-label')).toBe('Close suggestion assistant')
        act(() => button.click())
        await flush()
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 500))
        })
        expect(drawerPaper()).toBeNull()
    })

    test('Escape and an outside click still close the narrow suggestion drawer', async () => {
        renderWorkbench()
        await flush()
        await openDrawer()
        act(() => {
            drawerPaper().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        })
        await flush()
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 500))
        })
        expect(drawerPaper()).toBeNull()

        await openDrawer()
        const backdrop = document.body.querySelector('.MuiBackdrop-root')
        expect(backdrop).not.toBeNull()
        act(() => backdrop.click())
        await flush()
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 500))
        })
        expect(drawerPaper()).toBeNull()
    })

    test('reports pending selection edits and applies or discards them through the handle', async () => {
        const ref = createRef()
        const onPending = jest.fn()
        const onApplyGraphUpdate = jest.fn()
        renderWorkbench({ ref, onPendingSelectionEditsChange: onPending, onApplyGraphUpdate })
        await flush()
        expect(onPending).toHaveBeenLastCalledWith(false)

        const checkbox = Array.from(container.querySelectorAll('[data-testid^="ql-relation-checkbox-"] input')).find((el) =>
            el.closest('[data-testid]').getAttribute('data-testid').includes('fact_orders')
        )
        expect(checkbox).not.toBeNull()
        act(() => checkbox.click())
        await flush()
        expect(onPending).toHaveBeenLastCalledWith(true)

        act(() => ref.current.discardSelectionEdits())
        await flush()
        expect(onPending).toHaveBeenLastCalledWith(false)
        expect(checkbox.checked).toBe(false)

        act(() => checkbox.click())
        await flush()
        expect(onPending).toHaveBeenLastCalledWith(true)
        let result
        await act(async () => {
            result = await ref.current.applyPendingSelectionEdits()
        })
        await flush()
        expect(result).toEqual({ ok: true })
        expect(queryLabApi.previewSync).toHaveBeenCalledTimes(1)
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(onPending).toHaveBeenLastCalledWith(false)
    })

    test('reports unsaved contract-only edits through the workbench handle', async () => {
        const ref = createRef()
        const onContract = jest.fn()
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 1, contractEnabled: true, contractsEffective: true } })
        queryLabApi.getContract.mockResolvedValue({
            data: {
                draftRevision: 0,
                draft: { schemaVersion: 1, ownerId: 'owner-1', terms: [], metrics: [], joins: [] },
                draftContentIdentity: null,
                draftProposed: false,
                diff: [],
                graphRevision: 'g1'
            }
        })
        queryLabApi.saveContractDraft.mockResolvedValue({ data: { draftRevision: 1, contentIdentity: 'b'.repeat(64) } })
        renderWorkbench({ ref, onPendingContractEditsChange: onContract, currentUserId: 'owner-1' })
        await flush()
        const addTerm = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add term')
        expect(addTerm).toBeTruthy()
        act(() => addTerm.click())
        await flush()
        expect(onContract).toHaveBeenLastCalledWith(true)
        act(() => ref.current.discardContractDraft())
        await flush()
        expect(onContract).toHaveBeenLastCalledWith(false)
    })
})

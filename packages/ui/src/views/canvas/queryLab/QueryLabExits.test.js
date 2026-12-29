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
    let previewResponse

    beforeEach(() => {
        jest.clearAllMocks()
        queryLabApi.getFeatures.mockResolvedValue({ data: { revision: 0, contractEnabled: false, contractsEffective: false } })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        queryLabApi.fetchCatalog.mockResolvedValue({ data: catalog })
        previewResponse = {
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
        }
        queryLabApi.previewSync.mockResolvedValue(previewResponse)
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

    const byId = (id) => document.body.querySelector(`[data-testid="${id}"]`)
    const click = async (element) => {
        expect(element).not.toBeNull()
        act(() => element.click())
        await flush()
    }
    const tickTable = () => click(byId('ql-select-filtered'))
    const confirmExit = () => click(byId('ql-cancel-confirm'))
    const beginApplied = async (imperative = false) => {
        const initialNodes = nodes.map((node) =>
            node.id === 'pg_1'
                ? {
                      ...node,
                      data: {
                          ...node.data,
                          inputs: {
                              ...node.data.inputs,
                              pinnedQueries: JSON.stringify([
                                  { id: 'pin-1', sql: 'SELECT 1', testedStamp: { revision: 1 }, testedAt: '2026-12-22', testedBy: 'tester' }
                              ])
                          }
                      }
                  }
                : node
        )
        previewResponse.data.plan.changes[0].invalidatePinIds = ['pin-1']
        const onExit = jest.fn()
        const onPending = jest.fn()
        const ref = createRef()
        const props = { ref, nodes: initialNodes, onExit, onPendingSelectionEditsChange: onPending }
        const onApplyGraphUpdate = jest.fn((graph) => {
            props.nodes = graph.nodes
            props.edges = graph.edges
            renderWorkbench(props)
        })
        props.onApplyGraphUpdate = onApplyGraphUpdate
        renderWorkbench(props)
        await flush()
        await tickTable()
        if (imperative) {
            await act(async () => expect(await ref.current.applyPendingSelectionEdits()).toEqual({ ok: true }))
            await flush()
        } else {
            await click(byId('ql-preview-sync'))
            await click(byId('ql-apply-mapping-changes'))
        }
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(byId('ql-applied-needs-save')).not.toBeNull()
        return { initialNodes, props, onApplyGraphUpdate, onExit, onPending }
    }

    test('Cancel with no edits exits', async () => {
        const onExit = jest.fn()
        renderWorkbench({ onExit })
        await flush()
        await click(byId('ql-cancel'))
        expect(onExit).toHaveBeenCalledTimes(1)
        expect(byId('ql-cancel-dialog')).toBeNull()
        renderWorkbench()
        expect(byId('ql-cancel')).toBeNull()
    })

    test('Cancel with pending edits confirms, discards, exits', async () => {
        const onPending = jest.fn()
        const onExit = jest.fn(() => expect(onPending).toHaveBeenLastCalledWith(false))
        renderWorkbench({ onExit, onPendingSelectionEditsChange: onPending })
        await flush()
        await tickTable()
        await click(byId('ql-cancel'))
        expect(byId('ql-cancel-dialog').textContent).toContain('Table choices you have not applied will be lost.')
        expect(onExit).not.toHaveBeenCalled()
        await click(Array.from(byId('ql-cancel-dialog').querySelectorAll('button')).find((button) => button.textContent === 'Keep editing'))
        expect(onPending).toHaveBeenLastCalledWith(true)
        expect(onExit).not.toHaveBeenCalled()
        for (const dismiss of [
            () => byId('ql-cancel-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
            () => byId('ql-cancel-dialog').querySelector('.MuiBackdrop-root').click()
        ]) {
            await click(byId('ql-cancel'))
            act(dismiss)
            await flush()
            expect(onPending).toHaveBeenLastCalledWith(true)
            expect(onExit).not.toHaveBeenCalled()
        }
        await click(byId('ql-cancel'))
        await confirmExit()
        expect(onPending).toHaveBeenLastCalledWith(false)
        expect(onExit).toHaveBeenCalledTimes(1)

        // Contract-only edits take the same exit path and clear their guard before leaving.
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
        const onContract = jest.fn()
        const contractExit = jest.fn(() => expect(onContract).toHaveBeenLastCalledWith(false))
        renderWorkbench({
            chatflow: { id: 'cf-contract' },
            onExit: contractExit,
            onPendingContractEditsChange: onContract,
            currentUserId: 'owner-1'
        })
        await flush()
        await click(Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Add term'))
        expect(onContract).toHaveBeenLastCalledWith(true)
        await click(byId('ql-cancel'))
        expect(byId('ql-cancel-dialog').textContent).toContain('Unsaved semantic contract edits will be lost.')
        await confirmExit()
        expect(contractExit).toHaveBeenCalledTimes(1)
        expect(queryLabApi.saveContractDraft).not.toHaveBeenCalled()
    })

    test('Apply then Cancel undoes the applied tables', async () => {
        const { initialNodes, props, onApplyGraphUpdate, onExit, onPending } = await beginApplied()
        // Canvas edits made after Apply must survive the rollback.
        props.nodes = props.nodes.map((node) =>
            node.id === 'pg_1'
                ? {
                      ...node,
                      position: { x: 700, y: 500 },
                      data: { ...node.data, inputs: { ...node.data.inputs, analystMaxRows: 99 } }
                  }
                : node
        )
        renderWorkbench(props)
        await flush()
        await click(byId('ql-cancel'))
        expect(byId('ql-cancel-dialog').textContent).toContain('Your other Canvas edits are kept.')
        await confirmExit()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(2)
        const reverted = onApplyGraphUpdate.mock.calls[1][0].nodes
        for (let i = 0; i < initialNodes.length; i++) {
            for (const field of ['queryLabManaged', 'queryLab']) expect(reverted[i].data[field]).toEqual(initialNodes[i].data[field])
            for (const field of ['analystRelations', 'analystDenyAll', 'pinnedQueries']) {
                expect(reverted[i].data.inputs[field]).toEqual(initialNodes[i].data.inputs[field])
            }
        }
        expect(reverted[0].position).toEqual({ x: 700, y: 500 })
        expect(reverted[0].data.inputs.analystMaxRows).toBe(99)
        expect(byId('ql-applied-needs-save')).toBeNull()
        expect(onPending).toHaveBeenLastCalledWith(false)
        expect(onExit).toHaveBeenCalledTimes(1)
        // Hook state is clean even if the host keeps the workbench mounted.
        await click(byId('ql-cancel'))
        expect(onExit).toHaveBeenCalledTimes(2)
        const imperative = await beginApplied(true)
        await click(byId('ql-cancel'))
        await confirmExit()
        expect(imperative.onApplyGraphUpdate.mock.calls[1][0].nodes).toEqual(imperative.initialNodes)
        expect(imperative.onExit).toHaveBeenCalledTimes(1)
    })

    test('after Save, Cancel exits without a rollback', async () => {
        const { props, onApplyGraphUpdate, onExit } = await beginApplied()
        renderWorkbench({ ...props, isDirty: true })
        await flush()
        renderWorkbench({ ...props, isDirty: false })
        await flush()
        expect(byId('ql-applied-needs-save')).toBeNull()
        await click(byId('ql-cancel'))
        expect(onExit).toHaveBeenCalledTimes(1)
        expect(byId('ql-cancel-dialog')).toBeNull()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
    })
})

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

import PropTypes from 'prop-types'
import { createElement, createRef, useEffect, useState } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { Provider, useDispatch, useSelector } from 'react-redux'
import { combineReducers, createStore } from 'redux'
import { createMemoryRouter, RouterProvider, useNavigate } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import queryLabApi from '@/api/queryLab'
import QueryLabWorkbench from './QueryLabWorkbench'

// Keep the real Redux and router guard behavior for the exit regressions.
jest.mock('@/store/reducers/canvasReducer', () => jest.requireActual('@/store/reducers/canvasReducer'))
jest.mock('@/store/actions', () => jest.requireActual('@/store/actions'))
jest.mock('@/utils/usePrompt', () => jest.requireActual('@/utils/usePrompt'))
const { default: canvasReducer, initialState } = jest.requireMock('@/store/reducers/canvasReducer')
const { REMOVE_DIRTY, SET_DIRTY } = jest.requireMock('@/store/actions')
const { usePrompt } = jest.requireMock('@/utils/usePrompt')

// The memory router only needs these Request fields for routes without loaders.
if (typeof globalThis.Request === 'undefined') {
    globalThis.Request = class {
        constructor(input, init = {}) {
            this.url = typeof input === 'string' ? input : input.url
            this.method = init.method || 'GET'
            this.signal = init.signal
        }
    }
}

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

// Mirror the Canvas host's Redux subscription, effect-backed canvasDataStore,
// pending edit flags and real router guard, rather than checking mutable props.
function GuardedCanvas({ editJsonDirty = false }) {
    const dispatch = useDispatch()
    const canvas = useSelector((state) => state.canvas)
    const [canvasDataStore, setCanvasDataStore] = useState(canvas)
    const [graph, setGraph] = useState({ nodes, edges })
    const [selectionDirty, setSelectionDirty] = useState(false)
    const [contractDirty, setContractDirty] = useState(false)
    const navigate = useNavigate()
    useEffect(() => setCanvasDataStore(canvas), [canvas])
    usePrompt(
        'You have unsaved changes! Do you want to navigate away?',
        canvasDataStore.isDirty || selectionDirty || contractDirty || editJsonDirty
    )
    return createElement(QueryLabWorkbench, {
        chatflow: { id: 'cf-1' },
        queryLabSettings: settings,
        ...graph,
        isDirty: canvasDataStore.isDirty,
        editorRevision: canvas.editRev,
        onApplyGraphUpdate: (updated) => {
            setGraph(updated)
            dispatch({ type: SET_DIRTY })
        },
        onRestoreClean: () => dispatch({ type: REMOVE_DIRTY }),
        onPendingSelectionEditsChange: setSelectionDirty,
        onPendingContractEditsChange: setContractDirty,
        onExit: () => navigate(-1)
    })
}
GuardedCanvas.propTypes = { editJsonDirty: PropTypes.bool }

describe('Query Lab narrow suggestion drawer and pending selection edits (issue #830)', () => {
    let container
    let root
    let previewResponse
    let router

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
        router?.dispose()
        router = null
        container.remove()
        jest.useRealTimers()
        jest.restoreAllMocks()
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
    const confirmExit = async () => {
        await click(byId('ql-cancel-confirm'))
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0))
        })
    }
    const beginApplied = async (imperative = false, { isDirty = false, editorRevision = 17 } = {}) => {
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
        const props = { ref, nodes: initialNodes, onExit, onPendingSelectionEditsChange: onPending, isDirty, editorRevision }
        const onApplyGraphUpdate = jest.fn((graph) => {
            props.nodes = graph.nodes
            props.edges = graph.edges
            props.isDirty = true
            props.editorRevision += 1
            renderWorkbench(props)
        })
        const onRestoreClean = jest.fn(() => {
            props.isDirty = false
            renderWorkbench(props)
        })
        props.onApplyGraphUpdate = onApplyGraphUpdate
        props.onRestoreClean = onRestoreClean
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
        return { initialNodes, props, onApplyGraphUpdate, onRestoreClean, onExit, onPending }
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

    test.each([
        ['a clean Canvas', false, false, false, false, false],
        ['a clean Canvas with pending selections', false, false, false, true, false],
        ['a Canvas already dirty before Apply', true, false, false, false, true],
        ['a Canvas edited after Apply', false, true, false, false, true],
        ['unrelated JSON edits', false, false, true, false, true]
    ])(
        'list entry: Discard and exit with %s uses the committed leave guard',
        async (_label, initiallyDirty, editAfterApply, editJsonDirty, pendingSelection, shouldPrompt) => {
            jest.useFakeTimers()
            const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
            const store = createStore(combineReducers({ canvas: canvasReducer }), { canvas: { ...initialState, isDirty: initiallyDirty } })
            router = createMemoryRouter(
                [
                    { path: '/harnesses', element: createElement('div', null, 'Agent teams') },
                    { path: '/harnesscanvas/:id', element: createElement(GuardedCanvas, { editJsonDirty }) }
                ],
                { initialEntries: ['/harnesses', '/harnesscanvas/cf-1?studio=queryLab'], initialIndex: 1 }
            )
            act(() => {
                root.render(
                    createElement(Provider, { store }, createElement(ThemeProvider, { theme }, createElement(RouterProvider, { router })))
                )
            })
            await flush()
            await tickTable()
            await click(byId('ql-preview-sync'))
            await click(byId('ql-apply-mapping-changes'))
            expect(store.getState().canvas.isDirty).toBe(true)
            if (editAfterApply) act(() => store.dispatch({ type: SET_DIRTY }))
            // Also exercise the effects which copy unapplied selections to the host.
            if (pendingSelection) await click(byId('ql-clear-filtered'))
            await click(byId('ql-cancel'))
            await click(byId('ql-cancel-confirm'))
            act(() => jest.advanceTimersByTime(0))
            await flush()
            expect(store.getState().canvas.isDirty).toBe(initiallyDirty || editAfterApply)
            expect(confirm).toHaveBeenCalledTimes(shouldPrompt ? 1 : 0)
            expect(router.state.location.pathname).toBe(shouldPrompt ? '/harnesscanvas/cf-1' : '/harnesses')
        }
    )

    test('unmount cancels a pending discard exit', async () => {
        jest.useFakeTimers()
        const { onExit } = await beginApplied()
        await click(byId('ql-cancel'))
        await click(byId('ql-cancel-confirm'))
        expect(onExit).not.toHaveBeenCalled()
        act(() => root.render(null))
        act(() => jest.advanceTimersByTime(0))
        expect(onExit).not.toHaveBeenCalled()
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
        props.editorRevision += 1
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

    test.each([false, true])('adding a specialist preserves rollback until Save (saved: %s)', async (saved) => {
        const { initialNodes, props, onApplyGraphUpdate, onRestoreClean, onExit } = await beginApplied()
        expect(JSON.parse(props.nodes[0].data.inputs.pinnedQueries)[0].testedStamp).toBeUndefined()
        props.visible = false
        renderWorkbench(props)
        await flush()
        const specialist = {
            id: 'sp_2',
            position: { x: 300, y: 200 },
            data: { id: 'sp_2', name: 'harnessSpecialist', inputs: { specialistName: 'ZZ-TEST-new-specialist' } }
        }
        props.nodes = [...props.nodes, specialist]
        props.editorRevision += 1
        renderWorkbench(props)
        await flush()
        props.visible = true
        renderWorkbench(props)
        await flush()
        expect(byId('ql-applied-needs-save')).not.toBeNull()
        expect(props.isDirty).toBe(true)
        if (saved) {
            props.isDirty = false
            renderWorkbench(props)
            await flush()
        }
        const appliedNodes = props.nodes
        await click(byId('ql-cancel'))
        if (saved) {
            expect(byId('ql-cancel-dialog')).toBeNull()
            expect(props.nodes).toEqual(appliedNodes)
            expect(props.isDirty).toBe(false)
            expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        } else {
            expect(byId('ql-cancel-dialog').textContent).toContain('Your other Canvas edits are kept.')
            expect(onExit).not.toHaveBeenCalled()
            await confirmExit()
            expect(props.nodes).toEqual([...initialNodes, specialist])
            expect(props.edges).toEqual(edges)
            expect(props.isDirty).toBe(true)
            expect(onApplyGraphUpdate).toHaveBeenCalledTimes(2)
            expect(byId('ql-applied-needs-save')).toBeNull()
        }
        expect(onRestoreClean).not.toHaveBeenCalled()
        expect(onExit).toHaveBeenCalledTimes(1)
    })

    describe.each([
        ['Apply changes', false],
        ['the leave dialog apply', true]
    ])('Canvas dirty state after %s then Discard and exit', (_label, imperative) => {
        test.each([
            ['a clean Canvas', false, false, false],
            ['a Canvas already dirty before Apply', true, false, true],
            ['a Canvas edited after Apply', false, true, true]
        ])('%s', async (_scenario, initiallyDirty, editAfterApply, expectedDirty) => {
            const { initialNodes, props, onApplyGraphUpdate, onRestoreClean, onExit } = await beginApplied(imperative, {
                isDirty: initiallyDirty
            })
            expect(props.isDirty).toBe(true)
            expect(onRestoreClean).not.toHaveBeenCalled()
            if (editAfterApply) {
                // SET_DIRTY increments the revision even when the Canvas is already dirty.
                props.editorRevision += 1
                renderWorkbench(props)
                await flush()
            }
            onExit.mockImplementation(() => expect(props.isDirty).toBe(expectedDirty))
            await click(byId('ql-cancel'))
            await confirmExit()
            expect(onApplyGraphUpdate).toHaveBeenCalledTimes(2)
            expect(props.nodes).toEqual(initialNodes)
            expect(props.isDirty).toBe(expectedDirty)
            expect(onRestoreClean).toHaveBeenCalledTimes(expectedDirty ? 0 : 1)
            if (!expectedDirty) {
                expect(onApplyGraphUpdate.mock.invocationCallOrder[1]).toBeLessThan(onRestoreClean.mock.invocationCallOrder[0])
                expect(onRestoreClean.mock.invocationCallOrder[0]).toBeLessThan(onExit.mock.invocationCallOrder[0])
            }
            expect(onExit).toHaveBeenCalledTimes(1)
        })
    })

    test.each([false, true])('multiple applies preserve the first baseline (unrelated edit: %s)', async (unrelatedEdit) => {
        const { initialNodes, props, onApplyGraphUpdate, onRestoreClean, onExit } = await beginApplied()
        if (unrelatedEdit) {
            props.editorRevision += 1
            renderWorkbench(props)
            await flush()
        }
        await click(byId('ql-clear-filtered'))
        previewResponse.data.plan.changes[0].after = { relations: [], denyAll: true }
        // Exercise both entry points in the same rollback session.
        await act(async () => expect(await props.ref.current.applyPendingSelectionEdits()).toEqual({ ok: true }))
        await flush()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(2)
        await click(byId('ql-cancel'))
        await confirmExit()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(3)
        expect(props.nodes).toEqual(initialNodes)
        expect(props.isDirty).toBe(unrelatedEdit)
        expect(onRestoreClean).toHaveBeenCalledTimes(unrelatedEdit ? 0 : 1)
        expect(onExit).toHaveBeenCalledTimes(1)
    })

    test('a new Apply after Save starts a fresh clean rollback session', async () => {
        const { props, onApplyGraphUpdate, onRestoreClean, onExit } = await beginApplied(false, { isDirty: true })
        const savedNodes = props.nodes
        props.isDirty = false
        renderWorkbench(props)
        await flush()
        expect(byId('ql-applied-needs-save')).toBeNull()
        await click(byId('ql-clear-filtered'))
        previewResponse.data.plan.changes[0].after = { relations: [], denyAll: true }
        await click(byId('ql-preview-sync'))
        await click(byId('ql-apply-mapping-changes'))
        expect(props.isDirty).toBe(true)
        await click(byId('ql-cancel'))
        await confirmExit()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(3)
        expect(props.nodes).toEqual(savedNodes)
        expect(props.isDirty).toBe(false)
        expect(onRestoreClean).toHaveBeenCalledTimes(1)
        expect(onExit).toHaveBeenCalledTimes(1)
    })

    test('after Save, Cancel exits without a rollback', async () => {
        const { props, onApplyGraphUpdate, onRestoreClean, onExit } = await beginApplied()
        renderWorkbench({ ...props, isDirty: true })
        await flush()
        renderWorkbench({ ...props, isDirty: false })
        await flush()
        expect(byId('ql-applied-needs-save')).toBeNull()
        await click(byId('ql-cancel'))
        expect(onExit).toHaveBeenCalledTimes(1)
        expect(byId('ql-cancel-dialog')).toBeNull()
        expect(onApplyGraphUpdate).toHaveBeenCalledTimes(1)
        expect(onRestoreClean).not.toHaveBeenCalled()
    })
})

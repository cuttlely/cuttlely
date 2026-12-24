/** @jest-environment jsdom */
import { render, fireEvent, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { applyBulkResultsToNodes, collectHarnessPins, isPinUntested, previewUniqueCount } from './model'
import BulkPinnedQueryTest, { _clearActiveBulkJobsForTest } from './BulkPinnedQueryTest'
import { settingsForCanvas } from '@/menu-items/settings'
import { flowContext } from '@/store/context/ReactFlowContext'
import pinnedQueriesApi from '@/api/pinnedQueries'

jest.mock('@/api/pinnedQueries', () => ({
    __esModule: true,
    default: {
        testPinnedQuery: jest.fn(),
        suggestPinnedTypes: jest.fn(),
        planBulkPinnedTest: jest.fn(),
        startBulkPinnedTest: jest.fn(),
        getBulkPinnedTestStatus: jest.fn(),
        cancelBulkPinnedTest: jest.fn()
    }
}))

function makePgNode(id, pins, credential = 'cred-1') {
    return {
        id,
        data: {
            id,
            name: 'postgreSQLMCP',
            credential,
            inputs: {
                analystRelations: 'orders',
                pinnedQueries: JSON.stringify(pins)
            }
        }
    }
}

function makeSpecialist(id, label) {
    return {
        id,
        data: {
            id,
            name: 'harnessSpecialist',
            label,
            inputs: { name: label }
        }
    }
}

describe('Bulk pinned-query model helpers', () => {
    it('classifies untested pins accurately', () => {
        expect(isPinUntested({ id: '1', name: 'pq_a' })).toBe(true)
        expect(isPinUntested({ id: '1', name: 'pq_a', testedStamp: 'abc', testedColumns: [] })).toBe(true)
        expect(
            isPinUntested({ id: '1', name: 'pq_a', testedStamp: 'abc', testedColumns: [{ name: 'c', type: 'text' }], needsRetest: true })
        ).toBe(true)
        expect(
            isPinUntested({ id: '1', name: 'pq_a', testedStamp: 'abc', testedColumns: [{ name: 'c', type: 'text' }], columnsChanged: true })
        ).toBe(true)
        expect(
            isPinUntested({
                id: '1',
                name: 'pq_a',
                testedStamp: 'abc',
                testedColumns: [{ name: 'c', type: 'text' }],
                importedVerification: 'untrusted'
            })
        ).toBe(true)
        expect(
            isPinUntested({ id: '1', name: 'pq_a', testedStamp: 'abc', testedColumns: [{ name: 'c', type: 'text' }], needsRetest: false })
        ).toBe(false)
    })

    it('collects harness pin inventory, specialist labels, and deduplicated preview count', () => {
        const pinA = { id: 'p1', name: 'pq_orders', purpose: 'Orders', sql: 'SELECT count(*) FROM orders', params: [], version: 1 }
        const pinB = {
            id: 'p2',
            name: 'pq_orders_copy',
            purpose: 'Orders copy',
            sql: 'SELECT  count(*)  FROM orders',
            params: [],
            version: 1
        }
        const pinTested = {
            id: 'p3',
            name: 'pq_ready',
            purpose: 'Ready',
            sql: 'SELECT 1 AS ok',
            params: [],
            version: 1,
            testedStamp: 'stamp-1',
            testedColumns: [{ name: 'ok', type: 'int8' }],
            needsRetest: false
        }
        const nodes = [makePgNode('pg-1', [pinA, pinTested]), makePgNode('pg-2', [pinB]), makeSpecialist('spec-1', 'Sales')]
        const edges = [{ source: 'pg-1', target: 'spec-1' }]

        const inv = collectHarnessPins(nodes, edges)
        expect(inv.totalPins).toBe(3)
        expect(inv.untestedPins).toBe(2)
        expect(inv.specialistCount).toBe(1)
        expect(inv.items.find((i) => i.pinId === 'p1').specialistLabel).toBe('Sales')
        expect(inv.items.find((i) => i.pinId === 'p2').specialistLabel).toBe('Not connected to a specialist')
        // pinA and pinB share credential + normalized SQL -> 1 unique untested query
        expect(previewUniqueCount(inv.items.filter((i) => i.untested))).toBe(1)
    })

    it('includes deny-all in the overlay and discards a result when managed scope changes', () => {
        const pin = { id: 'p1', name: 'pq_a', purpose: 'A', sql: 'SELECT 1', params: [], version: 1 }
        const node = makePgNode('pg-1', [pin])
        node.data.inputs.analystDenyAll = false
        node.data.queryLabManaged = { version: 1, credentialUpdatedDate: '2026-12-22T00:00:00.000Z' }
        const inventory = collectHarnessPins([node], [])
        expect(inventory.nodesPayload[0].inputs.analystDenyAll).toBe(false)
        const snapshotMap = new Map([['pg-1:p1', inventory.items[0].snapshot]])
        const changed = makePgNode('pg-1', [pin])
        changed.data.inputs.analystDenyAll = true
        changed.data.queryLabManaged = node.data.queryLabManaged
        const result = {
            nodeId: 'pg-1',
            pinId: 'p1',
            outcome: 'passed',
            entry: { ...pin, testedStamp: 'new', testedColumns: [{ name: 'x', type: 'int4' }] }
        }
        const applied = applyBulkResultsToNodes([changed], [result], snapshotMap)
        expect(applied.appliedCount).toBe(0)
        expect(applied.skippedEdited).toHaveLength(1)
    })

    it('applies passed bulk results incrementally and skips removed or mid-run edited pins', () => {
        const p1 = {
            id: 'p1',
            name: 'pq_a',
            purpose: 'A',
            sql: 'SELECT 1',
            params: [],
            version: 1,
            needsRetest: true,
            columnsChanged: true
        }
        const p2 = { id: 'p2', name: 'pq_b', purpose: 'B', sql: 'SELECT 2 -- edited', params: [], version: 1 }
        const nodes = [makePgNode('pg-1', [p1, p2])]

        const snapshotMap = new Map([
            ['pg-1:p1', { sql: 'SELECT 1', params: '[]', version: 1 }],
            ['pg-1:p2', { sql: 'SELECT 2', params: '[]', version: 1 }],
            ['pg-1:p3', { sql: 'SELECT 3', params: '[]', version: 1 }]
        ])

        const results = [
            {
                nodeId: 'pg-1',
                pinId: 'p1',
                pinName: 'pq_a',
                purpose: 'A',
                outcome: 'passed',
                entry: { ...p1, testedStamp: 'new-stamp', testedColumns: [{ name: 'x', type: 'int8' }], needsRetest: false }
            },
            {
                nodeId: 'pg-1',
                pinId: 'p2',
                pinName: 'pq_b',
                purpose: 'B',
                outcome: 'passed',
                entry: { ...p2, sql: 'SELECT 2', testedStamp: 'stale-stamp', needsRetest: false }
            },
            {
                nodeId: 'pg-1',
                pinId: 'p3',
                pinName: 'pq_removed',
                purpose: 'Removed',
                outcome: 'passed',
                entry: { id: 'p3', name: 'pq_removed', testedStamp: 's' }
            }
        ]

        const applied = applyBulkResultsToNodes(nodes, results, snapshotMap)
        expect(applied.appliedCount).toBe(1)
        expect(applied.skippedEdited).toHaveLength(1)
        expect(applied.skippedEdited[0].pinId).toBe('p2')
        expect(applied.skippedRemoved).toHaveLength(1)
        expect(applied.skippedRemoved[0].pinId).toBe('p3')

        const updatedPins = JSON.parse(applied.nextNodes[0].data.inputs.pinnedQueries)
        expect(updatedPins.find((p) => p.id === 'p1').testedStamp).toBe('new-stamp')
        expect(updatedPins.find((p) => p.id === 'p1').columnsChanged).toBeUndefined()
        // p2 kept its mid-run edit and was NOT overwritten
        expect(updatedPins.find((p) => p.id === 'p2').sql).toBe('SELECT 2 -- edited')
        expect(updatedPins.find((p) => p.id === 'p2').testedStamp).toBeUndefined()
    })

    it('applies a fresh Re-test all result to an unchanged pin once, then ignores repeat deliveries', () => {
        const tested = {
            id: 'p1',
            name: 'pq_a',
            purpose: 'A',
            description: 'A. Returns x.',
            sql: 'SELECT 1 AS x',
            params: [],
            version: 1,
            testedStamp: 'same-stamp',
            testedAt: '2026-12-21T10:00:00.000Z',
            testedBy: 'user-1',
            testedColumns: [{ name: 'x', type: 'int4' }],
            needsRetest: false
        }
        const nodes = [makePgNode('pg-1', [tested])]
        const snapshotMap = new Map([['pg-1:p1', { sql: 'SELECT 1 AS x', params: '[]', version: 1 }]])
        // Re-test all on an unchanged pin: same stamp, new verification time and a regenerated description.
        const fresh = {
            nodeId: 'pg-1',
            pinId: 'p1',
            pinName: 'pq_a',
            purpose: 'A',
            outcome: 'passed',
            entry: {
                ...tested,
                description: 'A. Returns x (int4).',
                testedAt: '2026-12-22T06:00:00.000Z',
                testedBy: 'user-2'
            }
        }

        const applied = applyBulkResultsToNodes(nodes, [fresh], snapshotMap)
        expect(applied.appliedCount).toBe(1)
        const pins = JSON.parse(applied.nextNodes[0].data.inputs.pinnedQueries)
        expect(pins[0].testedAt).toBe('2026-12-22T06:00:00.000Z')
        expect(pins[0].testedBy).toBe('user-2')
        expect(pins[0].description).toBe('A. Returns x (int4).')

        // A later poll or reload reconciliation delivers the same result again: nothing changes.
        const again = applyBulkResultsToNodes(applied.nextNodes, [fresh], snapshotMap)
        expect(again.appliedCount).toBe(0)
        expect(again.nextNodes[0]).toBe(applied.nextNodes[0])

        // A repeat delivery never overwrites a description the user edited after the result was applied.
        const edited = [makePgNode('pg-1', [{ ...pins[0], description: 'My own words' }])]
        const afterEdit = applyBulkResultsToNodes(edited, [fresh], snapshotMap)
        expect(JSON.parse(afterEdit.nextNodes[0].data.inputs.pinnedQueries)[0].description).toBe('My own words')
    })
})

describe('settingsForCanvas', () => {
    it('adds Test pinned queries right after Configuration only on harness canvases', () => {
        const harnessMenu = settingsForCanvas(true).children
        const cfgIdx = harnessMenu.findIndex((i) => i.id === 'chatflowConfiguration')
        expect(cfgIdx).toBeGreaterThanOrEqual(0)
        expect(harnessMenu[cfgIdx + 1]).toMatchObject({ id: 'testPinnedQueries', title: 'Test pinned queries' })
        expect(harnessMenu[cfgIdx + 2]).toMatchObject({ id: 'harnessSchedule', title: 'Schedule' })

        const regularMenu = settingsForCanvas(false).children
        expect(regularMenu.find((i) => i.id === 'testPinnedQueries')).toBeUndefined()
        expect(regularMenu.find((i) => i.id === 'harnessSchedule')).toBeUndefined()
        const featureOffMenu = settingsForCanvas(true, false).children
        expect(featureOffMenu.find((i) => i.id === 'testPinnedQueries')).toBeUndefined()
        expect(featureOffMenu.find((i) => i.id === 'harnessSchedule')).toMatchObject({ id: 'harnessSchedule', title: 'Schedule' })
    })
})

describe('BulkPinnedQueryTest component', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        _clearActiveBulkJobsForTest()
    })

    function renderBulk({ chatflowId = 'flow-1', nodes, edges = [], onOpenPin = jest.fn(), onClose = jest.fn() }) {
        let currentNodes = nodes
        const setNodes = jest.fn((next) => {
            currentNodes = typeof next === 'function' ? next(currentNodes) : next
        })
        const dispatchSpy = jest.fn()
        const store = createStore((state = { canvas: { chatflow: chatflowId ? { id: chatflowId, type: 'HARNESS' } : null } }, action) => {
            dispatchSpy(action)
            return state
        })
        const rf = {
            getNodes: () => currentNodes,
            getEdges: () => edges,
            setNodes
        }
        const ui = render(
            <Provider store={store}>
                <ThemeProvider theme={createTheme()}>
                    <flowContext.Provider value={{ reactFlowInstance: rf }}>
                        <BulkPinnedQueryTest
                            dialogProps={{ chatflow: chatflowId ? { id: chatflowId, type: 'HARNESS' } : null, onOpenPin }}
                            onClose={onClose}
                        />
                    </flowContext.Provider>
                </ThemeProvider>
            </Provider>
        )
        return { ...ui, setNodes, dispatchSpy, getNodes: () => currentNodes, onOpenPin, onClose }
    }

    it('shows summary, deduplicated plan, runs bulk job, applies passed pins to canvas, and triggers Open pin', async () => {
        const p1 = { id: 'p1', name: 'pq_ok', purpose: 'Orders count', sql: 'SELECT count(*) FROM orders', params: [], version: 1 }
        const p2 = {
            id: 'p2',
            name: 'pq_need_param',
            purpose: 'Orders by customer',
            sql: 'SELECT * FROM orders WHERE customer = :customer',
            params: [{ name: 'customer', type: 'text', required: true }],
            version: 1
        }
        const p3 = { id: 'p3', name: 'pq_fail', purpose: 'Broken query', sql: 'SELECT bad', params: [], version: 1 }

        const nodes = [makePgNode('pg-1', [p1, p2, p3]), makeSpecialist('spec-1', 'Revenue')]
        const edges = [{ source: 'pg-1', target: 'spec-1' }]

        pinnedQueriesApi.planBulkPinnedTest.mockResolvedValue({
            data: {
                mode: 'untested',
                totalPins: 3,
                untestedPins: 3,
                selectedPins: 3,
                runnablePins: 2,
                uniqueQueries: 2,
                needsSampleCount: 1,
                needsSample: []
            }
        })
        pinnedQueriesApi.startBulkPinnedTest.mockResolvedValue({
            data: {
                jobId: 'job-1',
                status: 'completed',
                mode: 'untested',
                totalPins: 3,
                totalGroups: 2,
                completedGroups: 2,
                completedPins: 3,
                counts: { passed: 1, needsSampleInputs: 1, failed: 1, cancelled: 0 },
                results: [
                    {
                        nodeId: 'pg-1',
                        pinId: 'p1',
                        pinName: 'pq_ok',
                        purpose: 'Orders count',
                        outcome: 'passed',
                        entry: { ...p1, testedStamp: 'stamp-ok', testedColumns: [{ name: 'count', type: 'int8' }], needsRetest: false }
                    },
                    {
                        nodeId: 'pg-1',
                        pinId: 'p2',
                        pinName: 'pq_need_param',
                        purpose: 'Orders by customer',
                        outcome: 'needs-sample-inputs',
                        missingParams: ['customer']
                    },
                    {
                        nodeId: 'pg-1',
                        pinId: 'p3',
                        pinName: 'pq_fail',
                        purpose: 'Broken query',
                        outcome: 'failed',
                        error: 'Column bad does not exist on ' + ['postgres://', 'u', ':', 'p@host/db'].join('')
                    }
                ]
            }
        })

        const { setNodes, dispatchSpy, onOpenPin, onClose } = renderBulk({ nodes, edges })
        expect(screen.getByText(/3 pinned queries across 1 specialist · 3 untested/i)).toBeTruthy()
        await waitFor(() => expect(screen.getByText('2 untested pins (2 unique queries) · 1 need sample inputs')).toBeTruthy())

        fireEvent.click(screen.getByRole('button', { name: /Test pinned queries/i }))
        await waitFor(() => expect(screen.getByText(/1 passed · 1 need sample inputs · 1 failed/i)).toBeTruthy())
        expect(screen.getByText(/Save harness: results are on the canvas/i)).toBeTruthy()
        // URL redacted in failed error
        expect(screen.getByText(/Column bad does not exist/i).textContent).not.toContain('postgres://')
        expect(setNodes).toHaveBeenCalledTimes(1)
        expect(dispatchSpy).toHaveBeenCalledWith({ type: '@canvas/SET_DIRTY' })

        // Open pin closes dialog and invokes callback with nodeId + pinId
        const openButtons = screen.getAllByRole('button', { name: 'Open pin' })
        fireEvent.click(openButtons[0])
        expect(onClose).toHaveBeenCalledTimes(1)
        expect(onOpenPin).toHaveBeenCalledWith({ nodeId: 'pg-1', pinId: 'p2' })
    })

    it('disables start button with save reminder when harness has no chatflowId', () => {
        const nodes = [makePgNode('pg-1', [{ id: 'p1', name: 'pq_a', purpose: 'A', sql: 'SELECT 1', params: [] }])]
        renderBulk({ chatflowId: '', nodes })
        expect(screen.getByText(/Save the harness first so the test can use this canvas/i)).toBeTruthy()
        expect(screen.getByRole('button', { name: /Test pinned queries/i }).disabled).toBe(true)
    })

    it('keeps tracking a running job after a lost connection, resumes polling, and reattaches on reopen', async () => {
        const p1 = { id: 'p1', name: 'pq_a', purpose: 'A', sql: 'SELECT 1 AS x LIMIT 1', params: [], version: 1 }
        const nodes = [makePgNode('pg-1', [p1]), makeSpecialist('spec-1', 'Revenue')]
        const edges = [{ source: 'pg-1', target: 'spec-1' }]
        const counts = { passed: 0, needsSampleInputs: 0, failed: 0, cancelled: 0 }
        const running = {
            jobId: 'job-net',
            status: 'running',
            mode: 'untested',
            totalPins: 1,
            totalGroups: 1,
            completedGroups: 0,
            completedPins: 0,
            counts,
            results: []
        }
        const done = {
            ...running,
            status: 'completed',
            completedGroups: 1,
            completedPins: 1,
            counts: { ...counts, passed: 1 },
            results: [
                {
                    nodeId: 'pg-1',
                    pinId: 'p1',
                    pinName: 'pq_a',
                    purpose: 'A',
                    outcome: 'passed',
                    entry: { ...p1, testedStamp: 'stamp-a', testedAt: '2026-12-22T06:00:00.000Z', testedBy: 'user-1', needsRetest: false }
                }
            ]
        }
        pinnedQueriesApi.planBulkPinnedTest.mockResolvedValue({
            data: {
                mode: 'untested',
                totalPins: 1,
                untestedPins: 1,
                selectedPins: 1,
                runnablePins: 1,
                uniqueQueries: 1,
                needsSampleCount: 0,
                needsSample: []
            }
        })
        pinnedQueriesApi.startBulkPinnedTest.mockResolvedValue({ data: running })
        const offline = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
        pinnedQueriesApi.getBulkPinnedTestStatus
            .mockRejectedValueOnce(offline)
            .mockRejectedValueOnce(offline)
            .mockResolvedValue({ data: running })

        const first = renderBulk({ nodes, edges })
        await waitFor(() => expect(screen.getByRole('button', { name: /Test pinned queries/i }).disabled).toBe(false))
        fireEvent.click(screen.getByRole('button', { name: /Test pinned queries/i }))
        await waitFor(() => expect(pinnedQueriesApi.getBulkPinnedTestStatus).toHaveBeenCalledTimes(1), { timeout: 4000 })
        await waitFor(() => expect(screen.getByText('Network Error')).toBeTruthy())
        expect(window.sessionStorage.getItem('cuttlely:bulk-pin-job:flow-1')).toContain('job-net')

        // Closing the dialog while offline keeps the job; reopening reattaches to it.
        first.unmount()
        const callsBeforeReopen = pinnedQueriesApi.getBulkPinnedTestStatus.mock.calls.length
        const second = renderBulk({ nodes, edges })
        await waitFor(() => expect(pinnedQueriesApi.getBulkPinnedTestStatus.mock.calls.length).toBeGreaterThan(callsBeforeReopen))
        expect(pinnedQueriesApi.getBulkPinnedTestStatus).toHaveBeenLastCalledWith('flow-1', 'job-net')

        // Once the connection is back, polling continues and the finished result lands on the canvas.
        pinnedQueriesApi.getBulkPinnedTestStatus.mockResolvedValue({ data: done })
        await waitFor(() => expect(second.setNodes).toHaveBeenCalled(), { timeout: 8000 })
        const pins = JSON.parse(second.getNodes()[0].data.inputs.pinnedQueries)
        expect(pins[0].testedStamp).toBe('stamp-a')
        await waitFor(() => expect(window.sessionStorage.getItem('cuttlely:bulk-pin-job:flow-1')).toBeNull())
    }, 15000)
})

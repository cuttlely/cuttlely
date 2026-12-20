/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
import VisualStudio from './VisualStudio'

jest.mock('reactflow', () => ({
    __esModule: true,
    default: function MockReactFlow(props) {
        const React = require('react')
        const nodes = (props.nodes || []).map((n) =>
            React.createElement('div', {
                key: n.id,
                'data-testid': `rf-node-${n.id}`,
                'data-columns': JSON.stringify(n.data?.card?.columns || null),
                'data-priority-columns': JSON.stringify(n.data?.card?.priorityColumns || null),
                onClick: (e) => props.onNodeClick?.(e, n)
            })
        )
        return React.createElement('div', { 'data-testid': 'reactflow-canvas', 'data-min-zoom': String(props.minZoom) }, ...nodes)
    },
    Background: () => null,
    Controls: () => null
}))

function StubCard({ data }) {
    return createElement('div', { 'data-testid': 'stub-card' }, data?.card?.title || '')
}
StubCard.propTypes = { data: require('prop-types').shape({ card: require('prop-types').shape({ title: require('prop-types').string }) }) }

function makeRecord(pageCount, cardsPerPage = 1, refreshedAt = '2026-03-03T00:00:00Z', cardOverrides = {}) {
    const cards = []
    const snapCards = []
    for (let p = 1; p <= pageCount; p++) {
        for (let c = 1; c <= cardsPerPage; c++) {
            const id = `p${p}-c${c}`
            cards.push({
                id,
                title: `Metric ${p}-${c}`,
                page: `Page ${p}`,
                kind: 'metric',
                source: 'test:src',
                valueField: 'amount',
                x: 0,
                y: (c - 1) * 520,
                width: 960,
                height: 480,
                ...cardOverrides
            })
            snapCards.push({ cardId: id, rows: [{ amount: p * 100 }], source: {} })
        }
    }
    return {
        id: 'dash-1',
        definition: {
            title: 'Executive overview',
            harness: 'test-harness',
            intervalSeconds: 0,
            cards
        },
        snapshot: refreshedAt ? { refreshedAt, cards: snapCards } : { cards: [] }
    }
}

const baseProps = {
    client: jest.fn(),
    sources: [{ name: 'test-harness', label: 'Test' }],
    Card: StubCard,
    user: 'tester',
    workspaceId: 'ws-1'
}

describe('VisualStudio PR 1 upgrades (Meeting brief visibility, Pages menu, Auto-Reading)', () => {
    it('shows Meeting brief on published and public views when snapshot exists, and hides when absent', () => {
        const record = makeRecord(2, 1, '2026-03-03T00:00:00Z')
        const first = render(createElement(VisualStudio, { ...baseProps, initial: record, published: true }))
        expect(screen.getByRole('button', { name: /Meeting brief/i })).toBeTruthy()

        first.rerender(createElement(VisualStudio, { ...baseProps, initial: record, published: true, publicLink: true }))
        expect(screen.getByRole('button', { name: /Meeting brief/i })).toBeTruthy()
        first.unmount()

        const noSnap = makeRecord(2, 1, null)
        render(createElement(VisualStudio, { ...baseProps, initial: noSnap, published: true, publicLink: true }))
        expect(screen.queryByRole('button', { name: /Meeting brief/i })).toBeNull()
    })

    it('renders Pages overview menu with card counts, filter input for >10 pages, page selection, and Escape close', () => {
        for (const pageCount of [12, 24]) {
            const record = makeRecord(pageCount, 2, '2026-03-03T00:00:00Z', { width: 280, height: 180, y: 0 })
            const { unmount } = render(createElement(VisualStudio, { ...baseProps, initial: record, published: true }))
            const trigger = screen.getByRole('button', { name: new RegExp(`Pages · 1/${pageCount}`) })
            fireEvent.click(trigger)
            const menu = screen.getByRole('menu', { name: 'Dashboard pages' })
            expect(menu).toBeTruthy()
            expect(screen.getByLabelText('Filter pages')).toBeTruthy()
            expect(screen.getByRole('menuitem', { name: /Page 12.*2 cards/i })).toBeTruthy()

            fireEvent.change(screen.getByLabelText('Filter pages'), { target: { value: `Page ${pageCount}` } })
            const targetItem = screen.getByRole('menuitem', { name: new RegExp(`Page ${pageCount}`, 'i') })
            fireEvent.click(targetItem)
            expect(screen.queryByRole('menu', { name: 'Dashboard pages' })).toBeNull()
            expect(screen.getByRole('button', { name: new RegExp(`Pages · ${pageCount}/${pageCount}`) })).toBeTruthy()

            // Reopen and close via Escape
            fireEvent.click(screen.getByRole('button', { name: new RegExp(`Pages · ${pageCount}/${pageCount}`) }))
            expect(screen.getByRole('menu', { name: 'Dashboard pages' })).toBeTruthy()
            fireEvent.keyDown(document, { key: 'Escape' })
            expect(screen.queryByRole('menu', { name: 'Dashboard pages' })).toBeNull()
            unmount()
        }
    })

    it('auto-switches dense pages to Reading layout in viewer mode, stays Canvas in edit mode, and resets manual override on page change', () => {
        // 3 stacked large cards -> required zoom < 0.65
        const denseRecord = makeRecord(2, 3, '2026-03-03T00:00:00Z')
        const { container, rerender } = render(createElement(VisualStudio, { ...baseProps, initial: denseRecord, published: true }))
        expect(container.querySelector('.vs-reading')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Canvas view (auto-fit: Reading)' })).toBeTruthy()

        // Manual override switches to Canvas view with readable minZoom 0.65
        fireEvent.click(screen.getByRole('button', { name: 'Canvas view (auto-fit: Reading)' }))
        const canvas = screen.getByTestId('reactflow-canvas')
        expect(canvas.getAttribute('data-min-zoom')).toBe('0.65')

        // Changing page resets manual override back to auto-Reading
        fireEvent.click(screen.getByRole('button', { name: 'Next dashboard page' }))
        expect(container.querySelector('.vs-reading')).toBeTruthy()

        // Edit mode stays on Canvas with EDITOR_MIN_ZOOM (0.25)
        rerender(createElement(VisualStudio, { ...baseProps, initial: denseRecord, published: false }))
        const editCanvas = screen.getByTestId('reactflow-canvas')
        expect(editCanvas.getAttribute('data-min-zoom')).toBe('0.25')
    })

    it('summarizes filterable cards in Meeting brief All pages mode without dropping rows', () => {
        const filterRecord = {
            id: 'dash-filter',
            definition: {
                title: 'Regional overview',
                harness: 'test-harness',
                intervalSeconds: 0,
                cards: [
                    {
                        id: 'p1-bar',
                        title: 'Page 1 Revenue',
                        page: 'Overview',
                        kind: 'bar',
                        source: 'test:src',
                        labelField: 'region',
                        valueField: 'amount',
                        filterField: 'region',
                        x: 0,
                        y: 0,
                        width: 420,
                        height: 300
                    },
                    {
                        id: 'p2-bar',
                        title: 'Page 2 Pipeline',
                        page: 'Pipeline',
                        kind: 'bar',
                        source: 'test:src',
                        labelField: 'region',
                        valueField: 'amount',
                        filterField: 'region',
                        x: 0,
                        y: 0,
                        width: 420,
                        height: 300
                    }
                ]
            },
            snapshot: {
                refreshedAt: '2026-03-03T00:00:00Z',
                cards: [
                    {
                        cardId: 'p1-bar',
                        rows: [
                            { region: 'West', amount: 3000 },
                            { region: 'East', amount: 1500 }
                        ],
                        source: {}
                    },
                    {
                        cardId: 'p2-bar',
                        rows: [
                            { region: 'North', amount: 4200 },
                            { region: 'South', amount: 1100 }
                        ],
                        source: {}
                    }
                ]
            }
        }
        render(createElement(VisualStudio, { ...baseProps, initial: filterRecord, published: true }))
        fireEvent.click(screen.getByRole('button', { name: /Meeting brief/i }))
        expect(screen.getByText(/1 of 1 charts summarized/)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'All pages' }))
        expect(screen.getByText(/2 of 2 charts summarized across 2 pages/)).toBeTruthy()
        expect(screen.getByText(/Page 1 Revenue/)).toBeTruthy()
        expect(screen.getByText(/Page 2 Pipeline/)).toBeTruthy()
    })

    it('toggles Preview and Edit dashboard without throwing', () => {
        const record = makeRecord(2, 1, '2026-03-03T00:00:00Z')
        render(createElement(VisualStudio, { ...baseProps, initial: record, published: false }))
        const previewBtn = screen.getByRole('button', { name: /^Preview$/i })
        fireEvent.click(previewBtn)
        expect(screen.getByRole('button', { name: /^Edit dashboard$/i })).toBeTruthy()
    })

    it('prunes priorityColumns when unchecking a visible table column in the Data tab', () => {
        const record = {
            id: 'dash-prio',
            definition: {
                title: 'Priority Columns Test',
                harness: 'test-harness',
                intervalSeconds: 0,
                cards: [
                    {
                        id: 'tbl-1',
                        page: 'Page 1',
                        title: 'Meetings',
                        kind: 'table',
                        source: 'test:src',
                        width: 960,
                        height: 480,
                        x: 0,
                        y: 0,
                        columns: ['account_name', 'status', 'notes'],
                        priorityColumns: ['status', 'account_name'],
                        scope: 'All meetings'
                    }
                ]
            },
            snapshot: {
                refreshedAt: '2026-03-03T00:00:00Z',
                cards: [
                    {
                        cardId: 'tbl-1',
                        rows: [{ account_name: 'Synthetic Corp', status: 'Open', notes: 'Follow up' }],
                        source: {}
                    }
                ]
            }
        }
        render(createElement(VisualStudio, { ...baseProps, initial: record, published: false }))
        fireEvent.click(screen.getByTestId('rf-node-tbl-1'))
        fireEvent.click(screen.getByRole('button', { name: /^Data$/i }))
        const statusCheckbox = screen.getByLabelText('Status')
        expect(statusCheckbox.checked).toBe(true)
        fireEvent.click(statusCheckbox)
        const nodeEl = screen.getByTestId('rf-node-tbl-1')
        expect(JSON.parse(nodeEl.getAttribute('data-columns'))).toEqual(['account_name', 'notes'])
        expect(JSON.parse(nodeEl.getAttribute('data-priority-columns'))).toEqual(['account_name'])
    })
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render } from '@testing-library/react'
jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
import VisualStudio from './VisualStudio'
import { DashboardCard } from './index'

jest.mock('reactflow', () => ({
    __esModule: true,
    default: function MockReactFlow(props) {
        const React = require('react')
        const nodes = (props.nodes || []).map((n) =>
            React.createElement(
                'div',
                { key: n.id, 'data-testid': `rf-node-${n.id}` },
                props.nodeTypes?.[n.type] ? React.createElement(props.nodeTypes[n.type], { data: n.data }) : null
            )
        )
        return React.createElement('div', { 'data-testid': 'reactflow-canvas' }, ...nodes)
    },
    Background: () => null,
    Controls: () => null
}))

const record = {
    id: 'dash-agg',
    definition: {
        title: 'Deals overview',
        harness: 'test-harness',
        intervalSeconds: 0,
        cards: [
            {
                id: 'bar-1',
                title: 'Deals by region',
                page: 'Page 1',
                kind: 'bar',
                source: 'test:src',
                labelField: 'region',
                valueField: 'deals',
                filterField: 'region',
                aggregateSql: 'SELECT region, stage, COUNT(*) AS deals FROM t GROUP BY region, stage',
                x: 0,
                y: 0,
                width: 480,
                height: 360
            },
            {
                id: 'table-1',
                title: 'Deals table',
                page: 'Page 1',
                kind: 'table',
                source: 'test:src',
                filterField: 'region',
                columns: ['region', 'stage', 'deals'],
                x: 520,
                y: 0,
                width: 480,
                height: 360
            }
        ]
    },
    snapshot: {
        refreshedAt: '2026-03-03T00:00:00Z',
        cards: [
            {
                cardId: 'bar-1',
                rows: [
                    { region: 'West', stage: 'Won', deals: 2 },
                    { region: 'East', stage: 'Won', deals: 4 },
                    { region: 'West', stage: 'Open', deals: 3 }
                ],
                source: {}
            },
            {
                cardId: 'table-1',
                rows: [
                    { region: 'West', stage: 'Won', deals: 2 },
                    { region: 'East', stage: 'Won', deals: 4 },
                    { region: 'West', stage: 'Open', deals: 3 }
                ],
                source: {}
            }
        ]
    }
}

const props = {
    client: jest.fn(),
    sources: [{ name: 'test-harness', label: 'Test' }],
    Card: DashboardCard,
    user: 'tester',
    workspaceId: 'ws-1'
}

describe('Visual Studio aggregated bar inspection', () => {
    it('opens evidence for the selected category with every contributing row and the summed value', () => {
        const view = render(createElement(VisualStudio, { ...props, initial: record, published: false }))
        try {
            const bars = [...view.container.querySelectorAll('button.df-bar-row')]
            expect(bars.length).toBe(2)
            const west = bars.find((b) => b.getAttribute('aria-label').startsWith('West'))
            expect(west.getAttribute('aria-label')).toContain('5')
            fireEvent.click(west)
            const combined = document.querySelector('[data-testid="df-aggregated-rows"]')
            expect(combined).toBeTruthy()
            expect(combined.textContent).toContain('Won')
            expect(combined.textContent).toContain('Open')
            expect(combined.textContent).not.toContain('East')
            const insight = [...document.querySelectorAll('section.df-evidence-section')].find(
                (s) => s.querySelector('h3')?.textContent === 'Selected insight'
            )
            expect(insight).toBeTruthy()
            const cells = [...insight.querySelectorAll('td')].map((td) => td.textContent.trim())
            expect(cells).toContain('5')
            expect(cells).not.toContain('2')
        } finally {
            view.unmount()
        }
    })

    it('still opens a single-row bar inspection on its own row', () => {
        const view = render(createElement(VisualStudio, { ...props, initial: record, published: false }))
        try {
            const east = [...view.container.querySelectorAll('button.df-bar-row')].find((b) =>
                b.getAttribute('aria-label').startsWith('East')
            )
            fireEvent.click(east)
            expect(document.querySelector('[data-testid="df-aggregated-rows"]')).toBeNull()
            const insight = [...document.querySelectorAll('section.df-evidence-section')].find(
                (s) => s.querySelector('h3')?.textContent === 'Selected insight'
            )
            expect(insight).toBeTruthy()
            expect(insight.textContent).toContain('East')
        } finally {
            view.unmount()
        }
    })
})

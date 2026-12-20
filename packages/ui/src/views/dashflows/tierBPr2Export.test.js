/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react'
jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
import VisualStudio from './VisualStudio'
import { DashboardCard } from './index'

jest.mock('reactflow', () => ({
    __esModule: true,
    default: function MockReactFlow({ nodes }) {
        const React = require('react')
        return React.createElement(
            'div',
            { 'data-testid': 'reactflow-canvas' },
            (nodes || []).map((node) =>
                React.createElement(
                    'div',
                    { key: node.id },
                    node.data && node.data.Card ? React.createElement(node.data.Card, { data: node.data }) : null
                )
            )
        )
    },
    Background: () => null,
    Controls: () => null
}))

const card = {
    id: 'c1',
    title: 'Accounts',
    page: 'Page 1',
    kind: 'table',
    source: 'test:src',
    x: 0,
    y: 0,
    width: 960,
    height: 480
}

const record = {
    id: 'dash-1',
    definition: { title: 'Executive overview', harness: 'test-harness', intervalSeconds: 0, cards: [card] },
    snapshot: {
        id: 'snap-1',
        refreshedAt: '2026-03-03T00:00:00Z',
        cards: [{ cardId: 'c1', rows: [{ account_name: 'Alpha' }], source: {} }]
    }
}

describe('Tier B PR 2 seal-final-r36 regression (viewer CSV export errors)', () => {
    it('shows the CSV export error to published viewers', async () => {
        const client = {
            put: jest.fn(),
            post: jest.fn(),
            get: jest.fn(async (url) => {
                if (String(url).includes('/export')) {
                    const error = new Error('conflict')
                    error.response = {
                        status: 409,
                        data: { message: 'The dashboard was refreshed. Reload to export the latest snapshot.' }
                    }
                    throw error
                }
                return { data: [] }
            })
        }
        const { container } = render(
            createElement(VisualStudio, {
                client,
                sources: [{ name: 'test-harness', label: 'Test' }],
                Card: DashboardCard,
                user: 'tester',
                workspaceId: 'ws-1',
                published: true,
                canExport: true,
                initial: record
            })
        )
        const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Export card CSV')
        expect(button).toBeTruthy()
        await fireEvent.click(button)
        await waitFor(() => {
            const alert = container.querySelector('[role="alert"]')
            expect(alert).toBeTruthy()
            expect(alert.textContent).toMatch(/refresh|Reload|conflict/i)
        })
        expect(container.querySelector('[aria-label="Dismiss"]')).toBeTruthy()
    })
})

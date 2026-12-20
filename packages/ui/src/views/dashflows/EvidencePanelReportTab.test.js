/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import client from '@/api/client'
import EvidencePanel from './EvidencePanel'

jest.mock('@/api/client', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))

let container, root
beforeEach(() => {
    jest.clearAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

it('keeps a started health report status and result when switching tabs and back', async () => {
    const acctId = '001000000000000AAA'
    const dashboard = {
        definition: {
            cards: [
                { id: 'c-acct', kind: 'table', title: 'Accounts' },
                { id: 'c-notes', kind: 'table', title: 'Meeting notes' }
            ]
        },
        snapshot: {
            cards: [
                { cardId: 'c-acct', rows: [{ account_id: acctId, account_name: 'Northwind' }] },
                { cardId: 'c-notes', rows: [{ account_id: acctId, account_name: 'Northwind', meeting_notes: 'Reviewed renewal plan.' }] }
            ]
        }
    }
    const evidence = {
        card: dashboard.definition.cards[0],
        snapshot: { rows: [{ account_id: acctId, account_name: 'Northwind' }], source: { params: {}, pin: 'accounts' } },
        row: 0
    }
    client.post.mockResolvedValue({ data: { runId: 'run-1' } })
    client.get.mockResolvedValue({ data: { finished: true, status: 'succeeded', result: { text: 'Synthetic health report' } } })
    await act(async () => {
        root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, dashboard, onClose: () => {} }))
    })
    const tabs = Array.from(container.querySelectorAll('[role="tab"]'))
    const reportTab = tabs.find((t) => t.textContent === 'Health report')
    const detailsTab = tabs.find((t) => t.textContent.startsWith('Details'))
    expect(reportTab).toBeTruthy()
    expect(container.textContent).not.toContain('Synthetic health report')

    await act(async () => reportTab.click())
    const runButton = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Run full health report')
    expect(runButton).toBeTruthy()
    await act(async () => runButton.click())
    expect(container.textContent).toContain('Synthetic health report')

    await act(async () => detailsTab.click())
    await act(async () => reportTab.click())
    expect(container.textContent).toContain('Synthetic health report')
    expect(client.post).toHaveBeenCalledTimes(1)
})

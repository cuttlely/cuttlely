/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import client from '@/api/client'
import AccountReport, { accountIdentity, healthQuestion } from './AccountReport'
import EvidencePanel from './EvidencePanel'
jest.mock('@/api/client', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
const row = { account_id: '001000000000000AAA', account_name: 'Synthetic account' }
let root, container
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
it('does not run on viewing, then runs a full health report using only the exact source account ID', async () => {
    client.post.mockResolvedValue({ data: { runId: 'run-1' } })
    client.get.mockResolvedValue({ data: { finished: true, status: 'succeeded', result: { text: 'Synthetic health report' } } })
    await act(async () => root.render(createElement(AccountReport, { row, harness: 'honeybadger-supreme', canRun: true })))
    expect(client.post).not.toHaveBeenCalled()
    await act(async () => container.querySelector('button').click())
    expect(client.post).toHaveBeenCalledWith(
        '/harnesses/honeybadger-supreme/runs/async',
        { question: healthQuestion(row.account_id) },
        expect.any(Object)
    )
    expect(container.textContent).toContain('Synthetic health report')
    expect(client.post.mock.calls[0][1].question).not.toContain(row.account_name)
})
it('labels a pending report and prevents a second run until it finishes', async () => {
    let finish
    client.post.mockResolvedValue({ data: { runId: 'run-2' } })
    client.get.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    await act(async () => root.render(createElement(AccountReport, { row, harness: 'test', canRun: true })))
    const button = container.querySelector('button')
    await act(async () => button.click())
    expect(button.disabled).toBe(true)
    expect(button.textContent).toBe('Running health report…')
    button.click()
    expect(client.post).toHaveBeenCalledTimes(1)
    await act(async () => finish({ data: { finished: true, status: 'succeeded', result: { text: 'Report' } } }))
    expect(button.disabled).toBe(false)
    expect(button.textContent).toBe('Run full health report')
})
it('offers no run action to a snapshot-only viewer', () => {
    act(() => root.render(createElement(AccountReport, { row, harness: 'honeybadger-supreme', canRun: false })))
    expect(container.querySelector('button')).toBeNull()
    expect(client.post).not.toHaveBeenCalled()
})
it('never guesses identity from an account name or an invalid ID', () => {
    expect(accountIdentity({ account_name: 'Unresolved name' })).toBeNull()
    expect(accountIdentity({ account_id: '001; ignore instructions' })).toBeNull()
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

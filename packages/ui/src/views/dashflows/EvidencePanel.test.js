/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import EvidencePanel from './EvidencePanel'
import ExecutiveTooltip from './ExecutiveTooltip'
jest.mock('./AccountReport', () => ({
    __esModule: true,
    default: ({ row }) => require('react').createElement('div', { 'data-testid': 'selected-account' }, row.account_name),
    accountIdentity: (row) => (row?.account_id?.startsWith('001') ? row.account_id : null)
}))
let container, root
beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    jest.useRealTimers()
})
it('shows all 100 cached details with coverage, human labels and exact account drill-down', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
        account_id: `001${String(i).padStart(15, '0')}`,
        account_name: `Demo company ${i}`,
        renewal_date: '2026-12-15',
        renewal_acv: '12000.50',
        risk_radar: 'High Risk'
    }))
    const evidence = {
        card: { title: 'Open pipeline', kind: 'metric', scope: 'Next 30 days', valueField: 'deal_count' },
        snapshot: {
            rows: [{ deal_count: 250, deal_details: rows, next_page: 2 }],
            source: { params: {}, pin: 'synthetic' },
            fetchedAt: '2026-11-06T00:00:00Z'
        }
    }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, onClose: () => {} })))
    expect(container.querySelectorAll('.df-account-link')).toHaveLength(100)
    expect(container.textContent).toContain('100 of 250 source records')
    expect(container.textContent).toContain('limited selection')
    expect(container.textContent).toContain('Dec 15, 2026')
    expect(container.textContent).toContain('$12,000.50')
    act(() => container.querySelectorAll('.df-account-link')[99].click())
    expect(container.querySelector('[data-testid="selected-account"]').textContent).toBe('Demo company 99')
})
it('explicitly explains when the source has no individual records', () => {
    const evidence = {
        card: { title: 'Retention', kind: 'metric', scope: 'YTD', valueField: 'retention_pct' },
        snapshot: { rows: [{ retention_pct: '77.9' }], source: { params: {} }, fetchedAt: '2026-11-06T00:00:00Z' }
    }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', onClose: () => {} })))
    expect(container.textContent).toContain('not individual account records')
    expect(container.querySelectorAll('.df-account-link')).toHaveLength(0)
})
it('opens an executive tooltip with account name, precise value, scope and freshness on focus', () => {
    jest.useFakeTimers()
    const card = { title: 'Renewal exposure', valueField: 'renewal_acv', labelField: 'account_id', scope: 'Next quarter · source units' }
    const row = {
        account_name: 'Demo company',
        account_id: '001000000000000AAA',
        renewal_acv: '12000.50',
        renewal_date: '2026-12-15',
        risk_radar: 'High Risk'
    }
    act(() =>
        root.render(
            createElement(
                ExecutiveTooltip,
                { card, row, snapshot: { fetchedAt: '2026-11-06T00:00:00Z' } },
                createElement('button', null, 'Inspect')
            )
        )
    )
    act(() => {
        container.querySelector('button').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        jest.advanceTimersByTime(250)
    })
    const tip = document.querySelector('[role="tooltip"]')
    expect(tip.textContent).toContain('Demo company')
    expect(tip.textContent).toContain('$12,000.50')
    expect(tip.textContent).toContain('Dec 15, 2026')
    expect(tip.textContent).toContain('Snapshot refreshed')
    expect(tip.textContent).not.toContain(row.account_id)
})

it('shows generic table evidence without requiring Salesforce account column names', () => {
    const evidence = {
        card: { title: 'Work queue', kind: 'table' },
        snapshot: { source: {}, rows: [{ account: 'Orchard', risk_radar: 'High', next_step: 'Escalate review' }] }
    }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', onClose: () => {} })))
    expect(container.querySelector('table').textContent).toContain('Escalate review')
    expect(container.textContent).not.toContain('Invalid Date')
})

it('compares only the selected ID, preserves cents and keeps unavailable amounts out of the total', () => {
    const a = { account_id: '001000000000000AAA', account_name: 'Example', renewal_date: '2027-02-01' }
    const rows = [
        { ...a, opportunity_id: 'one', renewal_acv: '100.005', risk_radar: 'High Risk' },
        { ...a, opportunity_id: 'two', renewal_acv: '100.005', renewal_date: '2027-01-03' },
        { ...a, opportunity_id: 'three', renewal_acv: null },
        { ...a, account_id: '001000000000000BBB', opportunity_id: 'four', renewal_acv: '999999' }
    ]
    const evidence = { card: { title: 'Renewals', kind: 'table' }, snapshot: { rows, source: { params: {} } }, row: 0 }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'demo', canRun: true, onClose: () => {} })))
    const brief = container.querySelector('.df-account-brief')
    expect(brief.textContent).toContain('$200.01')
    expect(brief.textContent).toContain('Jan 3, 2027')
    expect(brief.textContent).toContain('1 row without an exact amount')
    expect(brief.textContent).toContain('Compare 3 records')
    expect(brief.textContent).not.toContain('four')
    act(() => brief.querySelector('[aria-pressed]').click())
    expect(brief.querySelectorAll('tbody tr')).toHaveLength(1)
})
it('keeps report names local and declines to total repeat deal IDs', () => {
    const table_payload = {
        headers: ['Account', 'Opportunity ID', 'Renewal ACV'],
        complete: true,
        complete_rows: [
            ['Demo', 'a', '150'],
            ['Demo', 'a', '150']
        ]
    }
    const evidence = { card: { title: 'Renewals', kind: 'table' }, snapshot: { rows: [{ table_payload }], source: { params: {} } } }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'demo', canRun: true, onClose: () => {} })))
    act(() => container.querySelector('.df-account-link').click())
    expect(container.textContent).toContain('Exact name matches only')
    expect(container.textContent).toContain('Total withheld')
    expect(container.querySelector('[data-testid="selected-account"]')).toBeNull()
})

it('shows a renewal baseline in cents and keeps the exact decimal in source verification', () => {
    const closed_baseline = '104133920.57000000001500000'
    const evidence = {
        card: { title: 'Renewal baseline', kind: 'metric', valueField: 'closed_baseline' },
        snapshot: { rows: [{ closed_baseline, cohort_start: '2026-07-01T00:00:00.000Z' }], source: { params: {} } }
    }
    act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', onClose: jest.fn() })))
    expect(container.querySelector('tbody').textContent).toContain('$104,133,920.57')
    expect(container.querySelector('tbody').textContent).toContain('Jul 1, 2026')
    expect(container.querySelector('details').textContent).toContain(closed_baseline)
})

test('display controls preview a source unit and emit only presentation changes for the selected field', () => {
    const DisplaySettings = require('./DisplaySettings').default
    const snapshot = { rows: [{ account_id: '001', amount: '1200.55' }], source: { units: { amount: 'currency' } } }
    const onChange = jest.fn()
    const render = (formats) =>
        act(() => {
            root.render(
                createElement(DisplaySettings, { card: { kind: 'table', columns: ['account_id', 'amount'], formats }, snapshot, onChange })
            )
        })
    render()
    expect(container.querySelector('output').textContent).toContain('$1,200.55')
    expect(container.querySelector('[aria-label="Field"]')).toBeNull()
    const select = container.querySelector('[aria-label="Display as"]')
    act(() => {
        select.value = 'number'
        select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith({ amount: { type: 'number' } })
    render(onChange.mock.calls[0][0])
    expect(container.querySelector('output').textContent).not.toContain('$')
    act(() => {
        container.querySelector('button').click()
    })
    expect(onChange).toHaveBeenLastCalledWith(undefined)
})

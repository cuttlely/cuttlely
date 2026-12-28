/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import EvidencePanel from './EvidencePanel'
import { CardSample } from './AssistedDashboard'
import { filterCardSnapshot } from './cachedViews'
import { act } from 'react-dom/test-utils'
import { assignParamValue, DashboardCard, DashFlowsOff, pollDashboard, REFRESH_OPTIONS } from './index'

jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))

jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
const card = { id: 'card', title: 'Synthetic metric', kind: 'metric', scope: 'October / sample', valueField: 'amount' }
let container, root
beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
})
it('retains decimal source bytes and opens the evidence for the exact snapshot', () => {
    const inspect = jest.fn()
    const snapshot = { rows: [{ amount: '123456789.0123456789' }] }
    act(() => root.render(createElement(DashboardCard, { data: { card, snapshot, inspect } })))
    expect(container.querySelector('.df-value span').dataset.exactValue).toBe('123456789.0123456789')
    expect(container.textContent).toContain('$123.5m')
    act(() => container.querySelector('button.df-evidence').click())
    expect(inspect).toHaveBeenCalledWith(card, snapshot)
})
it('shows unavailable and empty as different states, never fabricated zeroes', () => {
    act(() => root.render(createElement(DashboardCard, { data: { card } })))
    expect(container.textContent).toContain('Ready for its first refresh')
    expect(container.querySelector('button.df-evidence').disabled).toBe(true)
    act(() => root.render(createElement(DashboardCard, { data: { card, snapshot: { rows: [] } } })))
    expect(container.textContent).toContain('No rows in this scope')
})
it('bar hover labels show exact values and drill into the selected source row', () => {
    const inspect = jest.fn()
    const bar = { ...card, kind: 'bar', labelField: 'region' }
    const snapshot = {
        rows: [
            { region: 'North', amount: '18.25' },
            { region: 'South', amount: '7' }
        ]
    }
    act(() => root.render(createElement(DashboardCard, { data: { card: bar, snapshot, inspect } })))
    const buttons = container.querySelectorAll('button.df-bar-row')
    expect(buttons[1].getAttribute('aria-label')).toContain('South: $7')
    act(() => buttons[1].click())
    expect(inspect).toHaveBeenCalledWith(bar, snapshot, 1)
})
it('renders source text as text, not HTML', () => {
    const table = { ...card, kind: 'table' }
    act(() =>
        root.render(createElement(DashboardCard, { data: { card: table, snapshot: { rows: [{ note: '<img src=x onerror=alert(1)>' }] } } }))
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>')
})

it('clicking an account in a sorted source table retains the original evidence row', () => {
    const inspect = jest.fn()
    const table = { ...card, kind: 'table', columns: ['account_name'] }
    const snapshot = {
        rows: [
            { account_id: '001000000000000AAA', account_name: 'Zeta demo' },
            { account_id: '001000000000000AAB', account_name: 'Alpha demo' }
        ]
    }
    act(() => root.render(createElement(DashboardCard, { data: { card: table, snapshot, inspect } })))
    act(() => container.querySelector('.df-sort-header').click())
    act(() => container.querySelector('.df-account-link').click())
    expect(inspect).toHaveBeenCalledWith(table, snapshot, 1)
})

it('offers only on-demand or weekly refresh', () => {
    expect(REFRESH_OPTIONS).toEqual([
        { value: 0, label: 'On demand' },
        { value: 604800, label: 'Every week' }
    ])
})

it('shows how to turn on Dashflows when a deep link is off', () => {
    act(() => root.render(createElement(DashFlowsOff)))
    expect(container.textContent).toContain('Dashflows is off')
    expect(container.textContent).toContain('Server Settings > Advanced')
    expect(container.textContent).not.toContain('BETA')
})

it('polls an accepted refresh until the stored result is ready', async () => {
    const fetchRecord = jest
        .fn()
        .mockResolvedValueOnce({ data: { id: 'demo', refreshing: true } })
        .mockResolvedValueOnce({ data: { id: 'demo', refreshing: false, snapshot: { id: 'new' } } })
    const pause = jest.fn(async () => {})
    await expect(pollDashboard(fetchRecord, pause)).resolves.toMatchObject({ refreshing: false, snapshot: { id: 'new' } })
    expect(fetchRecord).toHaveBeenCalledTimes(2)
    expect(pause).toHaveBeenCalledTimes(2)
})

it('keeps int8 and numeric parameter edits as exact digit strings', () => {
    const big = '9007199254740993'
    const next = assignParamValue({ account: '1' }, 'amount', big, 'numeric')
    expect(next.amount).toBe(big)
    expect(typeof next.amount).toBe('string')
    expect(assignParamValue(next, 'amount', '', 'numeric')).toEqual({ account: '1' })
})

it('aborts refresh polling when the signal is aborted', async () => {
    const controller = new AbortController()
    const fetchRecord = jest.fn().mockResolvedValue({ data: { refreshing: true } })
    const pause = jest.fn(async () => {
        controller.abort()
    })
    await expect(pollDashboard(fetchRecord, pause, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
})
it('shows ACV cents while retaining the exact source value for evidence', () => {
    const snapshot = { rows: [{ renewal_acv: '12345.6789' }] }
    act(() =>
        root.render(createElement(DashboardCard, { data: { card: { ...card, valueField: 'renewal_acv' }, snapshot, inspect: jest.fn() } }))
    )
    const value = container.querySelector('.df-value span')
    expect(value.textContent).toBe('$12.3k')
    expect(value.dataset.exactValue).toBe('12345.6789')
})

it('drills into the original pivot cell and distinguishes a missing combination from zero', () => {
    const pivot = { ...card, kind: 'pivot', labelField: 'region', seriesField: 'year' }
    const snapshot = {
        rows: [
            { region: 'East', year: '2025', amount: 0 },
            { region: 'West', year: '2026', amount: 12000 }
        ]
    }
    const inspect = jest.fn()
    act(() => root.render(createElement(DashboardCard, { data: { card: pivot, snapshot, inspect } })))
    expect(container.querySelector('tbody').textContent).toContain('East$0—')
    act(() => container.querySelectorAll('tbody button')[1].click())
    expect(inspect).toHaveBeenCalledWith(pivot, snapshot, 1)
})

it('drills from a ranked regional bar to the matching input deals and exact evidence', () => {
    const bar = {
        ...card,
        kind: 'bar',
        labelField: 'region',
        sort: 'value-desc',
        filterField: 'amount',
        aggregateSql: 'SELECT region, SUM(net_acv) AS amount FROM source GROUP BY region'
    }
    const snapshot = {
        rows: [
            { region: 'North', amount: '4.00' },
            { region: 'South', amount: '9.25' }
        ],
        evidenceRows: [
            { region: 'North', opportunity_name: 'Outside group', net_acv: '4.00' },
            { region: 'South', opportunity_name: 'First contributor', net_acv: '5' },
            { region: 'South', opportunity_name: 'Second contributor', net_acv: '4.25' }
        ],
        source: { groupBy: 'region', params: {} },
        fetchedAt: '2026-11-06T00:00:00Z'
    }
    const inspect = (card, snapshot, row) =>
        root.render(
            createElement(EvidencePanel, {
                evidence: { card, snapshot, row },
                harness: 'example',
                onClose: () => {}
            })
        )
    act(() => root.render(createElement(DashboardCard, { data: { card: bar, snapshot, inspect } })))
    act(() => container.querySelector('.df-bar-row').click())
    expect(container.textContent).toContain('2 of 2 source records')
    expect(container.textContent).toContain('First contributor')
    expect(container.textContent).toContain('Second contributor')
    expect(container.textContent).not.toContain('Outside group')
    expect(filterCardSnapshot(bar, snapshot, '9.25').evidenceRows).toEqual(snapshot.evidenceRows.slice(1))
})

test('a first-column critical risk stays visible and opens evidence', () => {
    const inspect = jest.fn()
    const data = {
        card: { ...card, kind: 'table', columns: ['risk_radar'] },
        snapshot: { rows: [{ risk_radar: 'Critical' }], source: {} },
        inspect
    }
    act(() => root.render(createElement(DashboardCard, { data })))
    expect(container.querySelector('.df-account-link .df-risk-high')?.textContent).toBe('Critical')
    act(() => container.querySelector('.df-account-link').click())
    expect(inspect).toHaveBeenCalledWith(data.card, data.snapshot, 0)
})

it('opens a stored report as sortable rows and searches beyond the first hundred without querying', () => {
    const table = { ...card, kind: 'table' }
    const inspect = jest.fn()
    const rows = Array.from({ length: 265 }, (_, i) => [
        'OP-' + i,
        'Synthetic account ' + i,
        '2027-01-02',
        i === 264 ? '2000000' : '950000'
    ])
    const packet = {
        headers: ['Opportunity ID', 'Account', 'Renewal date', 'Renewal ACV'],
        complete_rows: rows,
        total_rows: 265,
        cohort_total_rows: 265,
        complete: true,
        truncated: false
    }
    const snapshot = { rows: [{ ready_csv_report: '| Opportunity ID | Account |', table_payload: packet }], source: { selection: null } }
    act(() => root.render(createElement(DashboardCard, { data: { card: table, snapshot, inspect } })))
    expect(container.textContent).not.toMatch(/ready csv report/i)
    expect(container.querySelectorAll('tbody tr')).toHaveLength(100)
    expect(container.textContent).toContain('Showing 1–100 of 265')
    const sort = Array.from(container.querySelectorAll('.df-sort-header')).find((el) => el.textContent.includes('Renewal ACV'))
    act(() => sort.click())
    act(() => sort.click())
    expect(container.querySelector('tbody tr').textContent).toContain('$2m')
    act(() => container.querySelector('.df-account-link').click())
    expect(inspect).toHaveBeenCalledWith(table, snapshot, 264)
    const drawer = (row) =>
        act(() =>
            root.render(
                createElement(EvidencePanel, { evidence: { card: table, snapshot, row }, harness: 'synthetic', onClose: jest.fn() })
            )
        )
    drawer(264)
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(container.textContent).toContain('Synthetic account 264')
    drawer()
    expect(container.textContent).toContain('265 matching records')
    expect(container.querySelectorAll('tbody tr')).toHaveLength(100)
    act(() => container.querySelector('button[aria-label="Next page"]').click())
    expect(container.textContent).toContain('Synthetic account 155')
    const input = container.querySelector('input')
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'account 264')
        input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(container.textContent).toContain('Synthetic account 264')
    expect(snapshot.rows).toHaveLength(1)
    act(() => root.render(createElement(CardSample, { card: table, preview: { count: 1, rows: snapshot.rows } })))
    expect(container.textContent).toContain('3 of 265 rows')
    expect(container.textContent).toContain('$950k')
})

it('uses only matching source keys or aliases with the saved hash for parameter reconciliation', () => {
    const { previousCatalogSource } = require('./paramControls')
    const item = { key: 'canonical', aliasKeys: ['saved-copy'], hash: 'tested', params: [{ name: 'region', type: 'text' }] }
    expect(previousCatalogSource([item], { source: 'saved-copy', hash: 'tested' })).toBe(item)
    expect(previousCatalogSource([item], { source: 'canonical', hash: 'older' })).toBeNull()
    expect(previousCatalogSource([item], { source: 'unavailable', hash: 'tested' })).toBeNull()
})

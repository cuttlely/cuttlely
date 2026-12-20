/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import MeetingBrief, { briefingItem } from './MeetingBrief'
const metric = { id: 'm', title: 'Renewal ACV', kind: 'metric', valueField: 'renewal_acv' }
const bar = { kind: 'bar', labelField: 'region', valueField: 'renewal_acv' }
const rows = [
    { region: 'West', renewal_acv: 3500 },
    { region: 'East', renewal_acv: 2200 }
]
it('keeps unknowns, limited selections, ties and narrative containers out of conclusions', () => {
    expect(briefingItem(metric, { rows: [{ renewal_acv: 0 }] }).detail).toBe('$0.00')
    expect(briefingItem(metric, { rows: [{ renewal_acv: null }] })).toBeNull()
    expect(briefingItem(bar, { rows }).detail).toBe('West · $3,500.00')
    expect(briefingItem(bar, { rows, source: { selection: { total: 8 } } })).toBeNull()
    for (const row of [
        { region: 'East', renewal_acv: 3500 },
        { region: 'East', renewal_acv: null },
        { region: 'West', renewal_acv: 8800 }
    ]) {
        expect(briefingItem(bar, { rows: [rows[0], row] })).toBeNull()
    }
    expect(briefingItem({ kind: 'table' }, { rows: [{ ready_csv_report: 'Company | Amount' }] })).toBeNull()
    expect(briefingItem({ kind: 'table', columns: ['region'] }, { rows: [{ region: 'East', risk_radar: 'High' }] }).label).toBe('Records')
})
it('copies the scoped figures and opens the stored evidence, excluding hidden data, raw inputs and draft samples', async () => {
    const writeText = jest.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const onInspect = jest.fn()
    const card = { ...metric, filterField: 'region', scope: 'This quarter' }
    const snapshot = { rows: [rows[1]], source: { observation: { last: '2026-03-01' } }, evidenceRows: [{ private: 'confidential' }] }
    const props = {
        nodes: [{ data: { card, snapshot } }, { data: { card: { ...metric, id: 'q' }, sample: { rows } } }],
        title: 'Pipeline',
        page: 'Overview',
        refreshedAt: '2026-03-03T00:00:00Z',
        filters: { region: 'East' },
        onInspect,
        onClose: jest.fn()
    }
    render(createElement(MeetingBrief, props))
    fireEvent.click(screen.getByRole('button', { name: 'Copy meeting brief' }))
    await screen.findByText('Copied')
    const notes = writeText.mock.calls[0][0]
    expect(notes).toMatch(/1 of 2 charts/)
    expect(notes).toContain('$2,200.00')
    expect(notes).toContain('East · Source through 2026-03-01')
    expect(notes).not.toMatch(/confidential|West/)
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Renewal ACV' }))
    expect(onInspect).toHaveBeenCalledWith({ card, snapshot })
    delete navigator.clipboard
})

it('supports All pages mode, cross-page navigation, displayOnly cards, and dark theme', async () => {
    const writeText = jest.fn().mockResolvedValue()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const onInspect = jest.fn()
    const onSelectPage = jest.fn()
    const card1 = { ...metric, id: 'm1', title: 'Page 1 ACV', scope: 'Q1' }
    const card2 = { ...metric, id: 'm2', title: 'Page 2 ARR', scope: 'Q2' }
    const snap1 = { rows: [{ renewal_acv: 1200 }], source: { observation: { last: '2026-03-01' } } }
    const snap2 = { rows: [{ renewal_acv: 4500 }], source: { observation: { last: '2026-03-02' } } }
    const allPages = [
        { page: 'Overview', nodes: [{ data: { card: card1, snapshot: snap1 } }] },
        { page: 'Page 2', nodes: [{ data: { card: card2, snapshot: snap2 } }] }
    ]

    const { container, rerender } = render(
        createElement(MeetingBrief, {
            nodes: allPages[0].nodes,
            allPages,
            title: 'Executive',
            page: 'Overview',
            refreshedAt: '2026-03-03T00:00:00Z',
            filters: {},
            theme: 'dark',
            onInspect,
            onSelectPage,
            onClose: jest.fn()
        })
    )

    expect(container.querySelector('.vs-brief.vs-brief-dark')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'All pages' }))
    expect(screen.getByText(/2 of 2 charts summarized across 2 pages/)).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: 'Overview' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3, name: 'Page 2' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Copy meeting brief' }))
    await screen.findByText('Copied')
    const copied = writeText.mock.calls[0][0]
    expect(copied).toContain('=== Overview ===')
    expect(copied).toContain('=== Page 2 ===')

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Page 2 ARR' }))
    expect(onSelectPage).toHaveBeenCalledWith('Page 2')
    expect(onInspect).toHaveBeenCalledWith({ card: card2, snapshot: snap2 })

    // displayOnly mode (onInspect omitted)
    rerender(
        createElement(MeetingBrief, {
            nodes: allPages[0].nodes,
            allPages,
            title: 'Executive',
            page: 'Overview',
            refreshedAt: '2026-03-03T00:00:00Z',
            filters: {},
            theme: 'light',
            onClose: jest.fn()
        })
    )
    expect(container.querySelector('.vs-brief.vs-brief-light')).toBeTruthy()
    expect(screen.queryByText('Inspect evidence')).toBeNull()
    expect(screen.queryByRole('button', { name: /Inspect / })).toBeNull()
    delete navigator.clipboard
})

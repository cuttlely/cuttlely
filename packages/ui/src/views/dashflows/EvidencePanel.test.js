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

describe('Item 5B: selected record full-field and prose detail in EvidencePanel', () => {
    const longNotes =
        'Paragraph one covers the quarterly executive review and adoption metrics across all regional teams, highlighting strong usage in core workflows and pending onboarding milestones.\n\nParagraph two details the upcoming renewal timeline, procurement checkpoints, and technical enablement sessions requested by the customer engineering lead for next month.'
    const nextAction = 'Confirm executive sponsor attendance and send updated commercial timeline by Friday.'

    const baseRow = {
        account_id: '001000000000000AAA',
        account_name: 'Synthetic Holdings',
        status: 'In Progress',
        meeting_date: '2026-11-10',
        account_owner: 'Jordan Lee',
        pri: 'P1',
        refund_sla: '14 days',
        notes: longNotes,
        next_action: nextAction
    }

    it('renders every short field and full untruncated prose for a meeting-notes row with account_id', () => {
        const evidence = {
            card: { title: 'Meeting notes', kind: 'table', scope: 'All meetings' },
            snapshot: { rows: [baseRow], source: { params: {}, pin: 'meetings' }, fetchedAt: '2026-11-12T00:00:00Z' },
            row: 0
        }
        act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, onClose: () => {} })))
        const selected = container.querySelector('.df-selected-account')
        expect(selected).toBeTruthy()
        expect(selected.textContent).toContain('Synthetic Holdings')
        expect(selected.textContent).toContain('In Progress')
        expect(selected.textContent).toContain('Jordan Lee')
        expect(selected.textContent).toContain('P1')
        expect(selected.textContent).toContain('14 days')
        const proseTexts = Array.from(selected.querySelectorAll('.df-record-prose')).map((el) => el.textContent)
        expect(proseTexts).toContain(longNotes)
        expect(proseTexts).toContain(nextAction)
        expect(selected.querySelector('[data-testid="selected-account"]')).toBeTruthy()
    })

    it('renders Selected record with full prose for a generic row without account_id or account_name', () => {
        const { account_id: _a, account_name: _n, ...genericRow } = baseRow
        const evidence = {
            card: { title: 'Meeting notes', kind: 'table', scope: 'All meetings' },
            snapshot: { rows: [genericRow], source: { params: {}, pin: 'meetings' }, fetchedAt: '2026-11-12T00:00:00Z' },
            row: 0
        }
        act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, onClose: () => {} })))
        const selected = container.querySelector('.df-selected-account')
        expect(selected).toBeTruthy()
        expect(selected.querySelector('h3').textContent).toBe('Selected record')
        const proseTexts = Array.from(selected.querySelectorAll('.df-record-prose')).map((el) => el.textContent)
        expect(proseTexts).toContain(longNotes)
        expect(proseTexts).toContain(nextAction)
        expect(selected.querySelector('[data-testid="selected-account"]')).toBeNull()
    })

    it('renders full prose when clicking a reportTable row with no account columns and supports in-drawer generic selection', () => {
        const table_payload = {
            headers: ['Status', 'Meeting date', 'Notes', 'Next action'],
            complete: true,
            complete_rows: [
                ['Open', '2026-11-10', longNotes, nextAction],
                ['Closed', '2026-11-11', 'Follow-up completed cleanly.', 'Archive note.']
            ]
        }
        const snapshot = {
            rows: [{ table_payload }],
            source: { params: {}, pin: 'report_meetings' },
            fetchedAt: '2026-11-12T00:00:00Z'
        }
        // Open without row first, then click in-drawer row 0 via selectAnyRow
        const evidence = { card: { title: 'Meeting report', kind: 'table', scope: 'Report' }, snapshot }
        act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, onClose: () => {} })))
        expect(container.querySelector('.df-selected-account')).toBeNull()
        const links = container.querySelectorAll('.df-account-link')
        expect(links.length).toBeGreaterThanOrEqual(2)
        act(() => links[0].click())
        const selected = container.querySelector('.df-selected-account')
        expect(selected).toBeTruthy()
        expect(selected.querySelector('h3').textContent).toBe('Selected record')
        expect(selected.textContent).toContain(longNotes)
    })

    it('shows identical prose on publicToken views while keeping AccountBrief absent', () => {
        for (const row of [baseRow, { status: 'Open', notes: longNotes, next_action: nextAction }]) {
            const evidence = {
                card: { title: 'Meeting notes', kind: 'table', scope: 'All meetings' },
                snapshot: { rows: [row], source: { params: {}, pin: 'meetings' }, fetchedAt: '2026-11-12T00:00:00Z' },
                row: 0
            }
            act(() =>
                root.render(
                    createElement(EvidencePanel, { evidence, harness: 'example', canRun: false, publicToken: 'tok-1', onClose: () => {} })
                )
            )
            const selected = container.querySelector('.df-selected-account')
            expect(selected).toBeTruthy()
            expect(selected.textContent).toContain(longNotes)
            expect(selected.textContent).toContain(nextAction)
            expect(selected.textContent).not.toContain('Account brief')
        }
    })

    it('guards AccountBrief on authenticated views so unrelated unnamed rows do not aggregate', () => {
        const unnamedRows = [
            { status: 'Open', deal_acv: 100, notes: 'First row note.' },
            { status: 'Open', deal_acv: 900, notes: 'Second row note.' }
        ]
        const evidence = {
            card: { title: 'Generic records', kind: 'table', scope: 'All' },
            snapshot: { rows: unnamedRows, source: { params: {}, pin: 'generic' }, fetchedAt: '2026-11-12T00:00:00Z' },
            row: 0
        }
        act(() => root.render(createElement(EvidencePanel, { evidence, harness: 'example', canRun: true, onClose: () => {} })))
        const selected = container.querySelector('.df-selected-account')
        expect(selected).toBeTruthy()
        expect(selected.textContent).toContain('First row note.')
        expect(selected.textContent).not.toContain('$1,000')
        expect(selected.textContent).not.toContain('Account brief')
    })

    it('renders accessible cross-card account tabs with counts, readable prose cards, and publicToken parity', () => {
        const acctId = '001123456789012AAA'
        const dashboard = {
            definition: {
                title: 'Executive Overview',
                cards: [
                    { id: 'c-acct', kind: 'table', title: 'Accounts' },
                    { id: 'c-notes', kind: 'table', title: 'Briefings' },
                    { id: 'c-tickets', kind: 'table', title: 'Support' },
                    { id: 'c-renewals', kind: 'table', title: 'Renewals' }
                ]
            },
            snapshot: {
                id: 'snap-tabs-1',
                cards: [
                    {
                        cardId: 'c-acct',
                        rows: [{ account_id: acctId, account_name: 'Northwind', acv: 120000, risk_tier: 'High' }]
                    },
                    {
                        cardId: 'c-notes',
                        rows: [
                            {
                                account_id: acctId,
                                account_name: 'Northwind',
                                meeting_date: '2026-11-10',
                                meeting_notes: 'Executive review completed with full expansion alignment.',
                                next_action: 'Deliver security addendum by Friday.'
                            }
                        ]
                    },
                    {
                        cardId: 'c-tickets',
                        rows: [
                            {
                                account_id: acctId,
                                ticket_id: 'INC-404',
                                ticket_priority: 'P1',
                                help_needed: 'SSO redirect loop on custom domain.'
                            }
                        ]
                    },
                    {
                        cardId: 'c-renewals',
                        rows: [
                            {
                                account_id: acctId,
                                opportunity_name: 'FY27 Enterprise Renewal',
                                renewal_date: '2027-01-31',
                                stage: 'Negotiation'
                            }
                        ]
                    }
                ]
            }
        }
        const evidence = {
            card: { id: 'c-acct', title: 'Accounts', kind: 'table', scope: 'All accounts' },
            snapshot: {
                rows: [{ account_id: acctId, account_name: 'Northwind', acv: 120000, risk_tier: 'High' }],
                source: { params: {}, pin: 'accounts' },
                fetchedAt: '2026-11-12T00:00:00Z'
            },
            row: 0
        }

        for (const publicToken of [undefined, 'pub-tok-99']) {
            act(() =>
                root.render(
                    createElement(EvidencePanel, {
                        evidence,
                        harness: 'example',
                        canRun: true,
                        publicToken,
                        dashboard,
                        onClose: () => {}
                    })
                )
            )
            const tablist = container.querySelector('[role="tablist"]')
            expect(tablist).toBeTruthy()
            const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'))
            expect(tabs.map((t) => t.textContent)).toEqual(['Details', 'Meeting notes1', 'Tickets1', 'Renewals & opps1', 'Health report'])

            // Click Meeting notes tab
            act(() => tabs[1].click())
            expect(tabs[1].getAttribute('aria-selected')).toBe('true')
            expect(container.querySelector('.df-note-prose').textContent).toContain('Executive review completed')

            // Click Tickets tab
            act(() => tabs[2].click())
            expect(container.textContent).toContain('INC-404')

            // Click Renewals tab
            act(() => tabs[3].click())
            expect(container.textContent).toContain('FY27 Enterprise Renewal')

            // Click Health report tab
            act(() => tabs[4].click())
            expect(tabs[4].getAttribute('aria-selected')).toBe('true')

            // Keyboard ArrowRight moves focus and selection sequentially from Details -> Meeting notes -> Tickets
            act(() => {
                tabs[0].focus()
                tabs[0].click()
            })
            expect(document.activeElement).toBe(tabs[0])
            act(() => {
                document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
            })
            expect(tabs[1].getAttribute('aria-selected')).toBe('true')
            expect(document.activeElement).toBe(tabs[1])
            act(() => {
                document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
            })
            expect(tabs[2].getAttribute('aria-selected')).toBe('true')
            expect(document.activeElement).toBe(tabs[2])
        }
    })
})

describe('EvidencePanel safe clickable external URL links (Item 9B)', () => {
    it('renders safe URLs in Details facts/prose and tab cards while keeping unsafe or embedded URLs plain text', () => {
        const shortFactUrl = ' HTTPS://Example.COM/x?token=abc '
        const longProseUrl = 'https://docs.example.com/accounts/001000000000001AAA/briefing/q4-review?secret=123'
        const noteUrl = 'https://notes.example.com/call/99?sig=hidden'
        const noteLongUrl = 'https://recordings.example.com/meetings/2026/12/executive-review-recording?key=secret'
        const accountRow = {
            account_id: '001000000000009BBB',
            account_name: 'Orbit Labs',
            crm_link: shortFactUrl,
            brief_url: longProseUrl,
            unsafe_link: 'javascript:alert(1)',
            summary: 'See https://embedded.example.com inside prose sentence for context.'
        }
        const evidence = {
            card: { id: 'card-url', title: 'Accounts', kind: 'table' },
            snapshot: {
                rows: [accountRow],
                source: { params: {} },
                fetchedAt: '2026-12-19T12:00:00Z'
            },
            row: 0
        }
        const dashboard = {
            definition: {
                cards: [
                    { id: 'card-url', title: 'Accounts', kind: 'table' },
                    { id: 'card-notes', title: 'Meeting notes', kind: 'table', source: { action: 'list_meeting_notes' } }
                ]
            },
            snapshot: {
                id: 'snap-9b',
                cards: [
                    {
                        cardId: 'card-url',
                        rows: [accountRow]
                    },
                    {
                        cardId: 'card-notes',
                        rows: [
                            {
                                account_id: '001000000000009BBB',
                                account_name: 'Orbit Labs',
                                call_link: noteUrl,
                                meeting_notes: noteLongUrl,
                                bad_ref: 'data:text/html,<b>bad</b>'
                            }
                        ]
                    }
                ]
            }
        }

        act(() =>
            root.render(
                createElement(EvidencePanel, {
                    evidence,
                    dashboard,
                    publicToken: 'pub-tok-9b',
                    harness: 'example',
                    canRun: true,
                    onClose: () => {}
                })
            )
        )

        const factAnchor = container.querySelector('.df-account-facts strong a.df-ext-link')
        expect(factAnchor).not.toBeNull()
        expect(factAnchor.getAttribute('href')).toBe('https://example.com/x?token=abc')
        expect(factAnchor.textContent).toBe('example.com/x')

        const proseAnchor = container.querySelector('.df-record-prose a.df-ext-link')
        expect(proseAnchor).not.toBeNull()
        expect(proseAnchor.getAttribute('href')).toBe(longProseUrl)
        expect(proseAnchor.textContent).not.toContain('secret=123')

        expect(container.textContent).toContain('javascript:alert(1)')
        expect(container.textContent).toContain('See https://embedded.example.com inside prose sentence for context.')
        const allDetailsAnchors = Array.from(container.querySelectorAll('a.df-ext-link')).map((a) => a.getAttribute('href'))
        expect(allDetailsAnchors).not.toContain('https://embedded.example.com/')

        const notesTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) => el.textContent.includes('Meeting notes'))
        expect(notesTab).toBeTruthy()
        act(() => {
            notesTab.click()
        })
        const tabFactAnchor = container.querySelector('.df-account-facts strong a.df-ext-link')
        expect(tabFactAnchor).not.toBeNull()
        expect(tabFactAnchor.getAttribute('href')).toBe(noteUrl)
        const tabProseAnchor = container.querySelector('.df-note-prose a.df-ext-link')
        expect(tabProseAnchor).not.toBeNull()
        expect(tabProseAnchor.getAttribute('href')).toBe(noteLongUrl)
        expect(container.textContent).toContain('data:text/html,<b>bad</b>')
    })
})

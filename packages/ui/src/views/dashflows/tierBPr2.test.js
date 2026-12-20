/** @jest-environment jsdom */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { collectAccountTabs, extractAuthorizedRows, isSafeDashboardLinkUrl } from './presentation'
import { applyGlobalFilter, detectGlobalFacets } from './globalFilter'
import { csvCell, rowsToCsv } from './csvExport'
import { portableDefinition, parseDashboard } from './dashboardTransfer'
import { addVerified, MAX_BLOCKS, MAX_CARDS, MAX_PAGES } from './studio'
import StudioShare from './StudioShare'
import useStudioDraft from './useStudioDraft'

describe('Dashflow Tier B PR 2 unit coverage', () => {
    it('extractAuthorizedRows & collectAccountTabs handle 250-row flat, aggregate evidenceRows, envelopes, and account_id precedence', () => {
        const flatRows = Array.from({ length: 250 }, (_, i) => ({
            account_id: i === 199 ? '001000000000000200' : '001000000000100' + String(i).padStart(3, '0'),
            account_name: 'Account ' + (i + 1),
            meeting_notes: 'Notes for account ' + (i + 1)
        }))
        const aggRows = Array.from({ length: 250 }, (_, i) => ({
            account_id: i === 199 ? '001000000000000200' : '001000000000100' + String(i).padStart(3, '0'),
            account_name: 'Account ' + (i + 1),
            ticket_id: 'TKT-' + (i + 1)
        }))
        const envelopeRows = Array.from({ length: 130 }, (_, i) => ({
            account_id: i === 120 ? '001000000000000200' : '001000000000999' + String(i).padStart(3, '0'),
            account_name: i === 120 ? 'Account 200' : 'Other ' + i,
            opportunity_name: 'Renewal ' + i
        }))
        const reportPayload = {
            headers: ['Account', 'Renewal Date', 'Stage'],
            complete: true,
            truncated: false,
            total_rows: 125,
            complete_rows: Array.from({ length: 125 }, (_, i) => [i === 120 ? 'Account 200' : 'Other ' + i, '2027-02-01', 'Commit'])
        }
        const sameNameDifferentId = {
            account_id: '001000000000000999',
            account_name: 'Account 200',
            meeting_notes: 'WRONG ACCOUNT MUST NOT CROSS-MATCH'
        }

        const dashboard = {
            definition: {
                cards: [
                    { id: 'flat', kind: 'table', title: 'Flat notes' },
                    { id: 'agg', kind: 'bar', title: 'Agg tickets', aggregateSql: 'SELECT COUNT(*) AS n FROM source' },
                    { id: 'env', kind: 'table', title: 'Envelope opps' },
                    { id: 'rep', kind: 'table', title: 'Report renewals' }
                ]
            },
            snapshot: {
                cards: [
                    { cardId: 'flat', rows: [...flatRows, sameNameDifferentId] },
                    { cardId: 'agg', rows: [{ n: 250 }], evidenceRows: aggRows },
                    { cardId: 'env', rows: [{ deal_details: envelopeRows }] },
                    { cardId: 'rep', rows: [{ table_payload: reportPayload }] }
                ]
            }
        }

        expect(extractAuthorizedRows(dashboard.definition.cards[0], dashboard.snapshot.cards[0]).rows).toHaveLength(251)
        expect(extractAuthorizedRows(dashboard.definition.cards[1], dashboard.snapshot.cards[1]).rows).toHaveLength(250)
        expect(extractAuthorizedRows(dashboard.definition.cards[2], dashboard.snapshot.cards[2]).rows).toHaveLength(130)
        expect(extractAuthorizedRows(dashboard.definition.cards[3], dashboard.snapshot.cards[3]).rows).toHaveLength(125)

        const selected = { account_id: '001000000000000200', account_name: 'Account 200' }
        const tabs = collectAccountTabs(selected, dashboard)
        expect(tabs.notes).toHaveLength(1)
        expect(tabs.notes[0].row.meeting_notes).toBe('Notes for account 200')
        expect(tabs.tickets).toHaveLength(1)
        expect(tabs.tickets[0].row.ticket_id).toBe('TKT-200')
        expect(tabs.renewals).toHaveLength(2)

        // Built-in churn report with rowsPath + unrecognized/events envelope preserves displayed rows
        const churnCard = {
            id: 'churn',
            kind: 'table',
            title: 'Largest loss events',
            rowsPath: 'realized_churn_date_range_ranking_payload.events'
        }
        const churnSnap = {
            cardId: 'churn',
            rows: [{ account_id: '001000000000000200', account_name: 'Account 200', renewal_date: '2026-09-01', churn_amount: 40000 }],
            evidenceRows: [
                {
                    realized_churn_date_range_ranking_payload: {
                        events: [
                            {
                                account_id: '001000000000000200',
                                account_name: 'Account 200',
                                renewal_date: '2026-09-01',
                                churn_amount: 40000
                            }
                        ]
                    }
                }
            ]
        }
        expect(extractAuthorizedRows(churnCard, churnSnap).rows).toHaveLength(1)
        const churnFiltered = applyGlobalFilter(churnCard, churnSnap, { query: 'Account 200', facets: {} })
        expect(churnFiltered.rows).toHaveLength(1)
        // Unrecognized envelope without rowsPath still falls back to displayed snapshot.rows
        const customCard = { id: 'custom', kind: 'table', title: 'Custom' }
        const customSnap = {
            cardId: 'custom',
            rows: [{ account_name: 'Account 200', renewal_date: '2026-10-01' }],
            evidenceRows: [{ custom_envelope: { nested: true } }]
        }
        expect(extractAuthorizedRows(customCard, customSnap).rows).toEqual(customSnap.rows)
    })

    it('globalFilter discovers facets and matches beyond row 100 while leaving metric KPIs untouched', () => {
        const rows250 = Array.from({ length: 250 }, (_, i) => ({
            account_name: 'Account ' + (i + 1),
            risk_tier: i === 199 ? 'Critical' : 'Low',
            theater: i % 2 === 0 ? 'AMER' : 'EMEA',
            amount: 1000 + i
        }))
        const tableCard = { id: 't1', kind: 'table', title: 'Accounts' }
        const kpiCard = { id: 'k1', kind: 'metric', title: 'Total ACV', valueField: 'total' }
        const reportCard = { id: 'r1', kind: 'table', title: 'Report' }
        const reportSnap = {
            cardId: 'r1',
            rows: [
                {
                    table_payload: {
                        headers: ['Account', 'Theater'],
                        complete: true,
                        truncated: false,
                        total_rows: 2,
                        complete_rows: [
                            ['Account 200', 'EMEA'],
                            ['Account 1', 'AMER']
                        ]
                    }
                }
            ]
        }
        const snapshot = {
            cards: [{ cardId: 't1', rows: rows250 }, { cardId: 'k1', rows: [{ total: 999999 }] }, reportSnap]
        }
        const facets = detectGlobalFacets([tableCard, kpiCard, reportCard], snapshot)
        expect(facets.map((f) => f.key)).toEqual(['tier', 'theater'])

        const filteredTable = applyGlobalFilter(tableCard, snapshot.cards[0], { query: 'Account 200', facets: { tier: 'Critical' } })
        expect(filteredTable.rows).toHaveLength(1)
        expect(filteredTable.rows[0].account_name).toBe('Account 200')

        const filteredReport = applyGlobalFilter(reportCard, reportSnap, { query: 'Account 200', facets: { theater: 'EMEA' } })
        expect(filteredReport.rows[0].table_payload.complete_rows).toEqual([['Account 200', 'EMEA']])
        expect(filteredReport.rows[0].table_payload.total_rows).toBe(1)

        // Aggregate table preserves calculated schema (rows) instead of replacing with raw evidenceRows
        const aggTableCard = {
            id: 'agg-t',
            kind: 'table',
            title: 'Regional totals',
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM source GROUP BY region'
        }
        const aggTableSnap = {
            cardId: 'agg-t',
            rows: [
                { region: 'North', total: 300 },
                { region: 'South', total: 500 }
            ],
            evidenceRows: [
                { region: 'North', amount: 100 },
                { region: 'North', amount: 200 },
                { region: 'South', amount: 500 }
            ]
        }
        const filteredAgg = applyGlobalFilter(aggTableCard, aggTableSnap, { query: 'North', facets: {} })
        expect(filteredAgg.rows).toEqual([{ region: 'North', total: 300 }])
        expect(filteredAgg.evidenceRows).toHaveLength(2)

        // KPI metric card is never mutated
        const kpiResult = applyGlobalFilter(kpiCard, snapshot.cards[1], { query: 'Account 200', facets: { tier: 'Critical' } })
        expect(kpiResult).toBe(snapshot.cards[1])
    })

    it('csvExport neutralizes formula prefixes and quotes RFC 4180 cells over visible columns', () => {
        expect(csvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"')
        expect(csvCell('+cmd|calc')).toBe('"\'+cmd|calc"')
        expect(csvCell('@HYPERLINK("x")')).toBe('"\'@HYPERLINK(""x"")"')
        expect(csvCell('-42.5')).toBe('"-42.5"')
        expect(csvCell('-formula')).toBe('"\'-formula"')
        const csv = rowsToCsv([{ account_name: 'Northwind, Inc.', amount: 500, hidden: 'SECRET' }], ['account_name', 'amount'])
        expect(csv).toBe('"account_name","amount"\r\n"Northwind, Inc.","500"')
        expect(csv).not.toContain('SECRET')
    })

    it('isSafeDashboardLinkUrl and dashboardTransfer preserve valid links and strip/reject allowPublicCsvExport', () => {
        expect(isSafeDashboardLinkUrl('/dashboards/abcdef123456')).toBe(true)
        expect(isSafeDashboardLinkUrl('/public/dashboards/abcdef123456')).toBe(true)
        expect(isSafeDashboardLinkUrl('https://example.com/exec')).toBe(true)
        expect(isSafeDashboardLinkUrl('javascript:alert(1)')).toBe(false)
        expect(isSafeDashboardLinkUrl('data:text/html,hi')).toBe(false)
        expect(isSafeDashboardLinkUrl('http://example.com')).toBe(false)
        expect(isSafeDashboardLinkUrl('https://user:pass@example.com')).toBe(false)

        const def = {
            title: 'Exec Board',
            harness: 'sales',
            intervalSeconds: 0,
            allowPublicCsvExport: true,
            links: [{ label: 'Q4 Detail', url: '/dashboards/abcdef123456', description: 'Deep dive' }],
            cards: [
                {
                    id: 'c1',
                    kind: 'metric',
                    title: 'ACV',
                    source: 's1',
                    scope: 'All',
                    params: {},
                    hash: 'a'.repeat(64),
                    valueField: 'acv',
                    x: 0,
                    y: 0
                }
            ]
        }
        const exported = portableDefinition(def)
        expect(exported.allowPublicCsvExport).toBeUndefined()
        expect(exported.links).toEqual(def.links)
        expect(() => parseDashboard(JSON.stringify({ ...exported, allowPublicCsvExport: true }))).toThrow()
        expect(parseDashboard(JSON.stringify(exported)).links).toEqual(def.links)
    })

    it('studio limits allow 72 cards / 24 pages / 48 blocks and reject 73 cards', () => {
        expect(MAX_CARDS).toBe(72)
        expect(MAX_PAGES).toBe(24)
        expect(MAX_BLOCKS).toBe(48)
        const baseCard = { id: 'c0', kind: 'metric', title: 'M', x: 0, y: 0, page: 'Page 1' }
        const draft71 = {
            title: 'Mega',
            harness: 'sales',
            cards: Array.from({ length: 71 }, (_, i) => ({ ...baseCard, id: 'c' + i, page: 'Page ' + ((i % 24) + 1) }))
        }
        const resultOne = {
            definition: { cards: [{ ...baseCard, id: 'new1', title: 'New' }] },
            previews: [{ cardId: 'new1', count: 1, rows: [{ v: 1 }] }]
        }
        const added72 = addVerified(draft71, resultOne, null, 'Page 24', () => 'id-72')
        expect(added72.definition.cards).toHaveLength(72)
        expect(() => addVerified(added72.definition, resultOne, null, 'Page 24', () => 'id-73')).toThrow()
    })

    it('StudioShare + useStudioDraft.adoptPublished preserves allowPublicCsvExport across reopen, edit/save, and republish', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        let hookRef
        const initialRecord = {
            id: 'dash-1',
            revision: 3,
            published: false,
            publicToken: null,
            definition: {
                title: 'Board',
                harness: 'sales',
                intervalSeconds: 0,
                layout: 'canvas',
                cards: [{ id: 'c1', kind: 'table', title: 'Accounts', columns: ['account_name'] }]
            },
            snapshot: { id: 'snap-1', refreshedAt: '2026-04-01T00:00:00Z', cards: [{ cardId: 'c1', rows: [{ account_name: 'Acme' }] }] }
        }
        const client = {
            post: jest.fn(async (_url, payload) => ({
                data: {
                    published: true,
                    publicMode: 'display',
                    publicToken: 'tok-pub-1',
                    passwordProtected: false,
                    revision: 3,
                    definition: { ...initialRecord.definition, allowPublicCsvExport: payload.allowPublicCsvExport }
                }
            })),
            get: jest.fn(async () => ({ data: [] }))
        }
        // eslint-disable-next-line react/prop-types
        function Harness({ openShare }) {
            const state = useStudioDraft({
                client,
                initial: initialRecord,
                definition: initialRecord.definition,
                sources: [{ name: 'sales' }],
                published: false
            })
            hookRef = state
            return openShare
                ? createElement(StudioShare, {
                      client,
                      record: state.record,
                      setRecord: state.setRecord,
                      adoptPublished: state.adoptPublished,
                      canShare: true,
                      ready: true,
                      onClose: () => {}
                  })
                : null
        }

        act(() => root.render(createElement(Harness, { openShare: true })))
        const select = container.querySelector('select')
        act(() => {
            select.value = 'public'
            select.dispatchEvent(new Event('change', { bubbles: true }))
        })
        const checkbox = Array.from(container.querySelectorAll('input[type="checkbox"]')).find((el) =>
            el.parentElement.textContent.includes('Allow CSV export')
        )
        expect(checkbox.checked).toBe(false)
        act(() => checkbox.click())
        expect(checkbox.checked).toBe(true)

        const publishBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('Publish'))
        await act(async () => publishBtn.click())
        expect(client.post).toHaveBeenCalledWith(
            '/dashflows/dash-1/publish',
            expect.objectContaining({ public: true, allowPublicCsvExport: true })
        )
        expect(hookRef.record.definition.allowPublicCsvExport).toBe(true)
        expect(hookRef.draft.allowPublicCsvExport).toBe(true)
        expect(hookRef.dirty).toBe(false)
        expect(hookRef.record.snapshot.id).toBe('snap-1')

        // Reopen sharing: checkbox remains checked
        act(() => root.render(createElement(Harness, { openShare: false })))
        act(() => root.render(createElement(Harness, { openShare: true })))
        const reopenedCheckbox = Array.from(container.querySelectorAll('input[type="checkbox"]')).find((el) =>
            el.parentElement.textContent.includes('Allow CSV export')
        )
        expect(reopenedCheckbox.checked).toBe(true)

        // Subsequent title edit preserves allowPublicCsvExport in draft
        act(() => hookRef.change({ ...hookRef.draft, title: 'Renamed Board' }))
        expect(hookRef.draft.allowPublicCsvExport).toBe(true)

        // Publishing to selected people (All rows, no field) must not contaminate draft.audience
        act(() =>
            hookRef.adoptPublished(
                {
                    published: true,
                    publicToken: null,
                    revision: 3,
                    definition: {
                        ...initialRecord.definition,
                        audience: { readers: [{ userId: 'u-1' }] }
                    }
                },
                { readers: [{ userId: 'u-1' }] }
            )
        )
        expect(hookRef.draft.audience).toBeUndefined()
        expect(hookRef.record.definition.audience).toBeUndefined()
        expect(hookRef.record.publicationAudience).toEqual({ readers: [{ userId: 'u-1' }] })

        act(() => root.unmount())
        container.remove()
    })
})

describe('Item 9B CSV export preserves raw URLs', () => {
    it('exports full raw URL with query string rather than truncated label', () => {
        const longUrl = 'https://x.lightning.force.com/lightning/r/Account/001Ab0000012345ABCdef/view?query=1&tab=details'
        const csv = rowsToCsv([{ account_name: 'Orbit', crm_url: longUrl }], ['account_name', 'crm_url'])
        expect(csv).toContain(longUrl)
        expect(csv).not.toContain('…')
    })
})

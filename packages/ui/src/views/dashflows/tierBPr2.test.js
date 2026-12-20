/** @jest-environment jsdom */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { collectAccountTabs, extractAuthorizedRows, humanColumns, isSafeDashboardLinkUrl, sourceRecords } from './presentation'
import { applyGlobalFilter, countGlobalTableMatches, detectGlobalFacets } from './globalFilter'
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
            source: { groupBy: 'region' },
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

    it('isSafeDashboardLinkUrl and dashboardTransfer preserve valid links and remove/reject allowPublicCsvExport', () => {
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
        let serverRevision = 3
        let serverPublished = false
        let serverPublicToken = null
        let serverPublicMode = null
        let serverDefinition = { ...initialRecord.definition }
        const client = {
            put: jest.fn(async (_url, payload) => {
                serverRevision += 1
                serverDefinition = { ...payload.definition }
                return {
                    data: {
                        ...initialRecord,
                        published: serverPublished,
                        publicToken: serverPublicToken,
                        publicMode: serverPublicMode,
                        revision: serverRevision,
                        definition: serverDefinition
                    }
                }
            }),
            post: jest.fn(async (_url, payload) => {
                serverPublished = true
                serverPublicToken = 'tok-pub-1'
                serverPublicMode = 'display'
                serverDefinition = {
                    ...serverDefinition,
                    ...(Object.hasOwn(payload, 'allowPublicCsvExport') ? { allowPublicCsvExport: payload.allowPublicCsvExport } : {})
                }
                return {
                    data: {
                        published: serverPublished,
                        publicMode: serverPublicMode,
                        publicToken: serverPublicToken,
                        passwordProtected: false,
                        revision: serverRevision,
                        definition: { ...serverDefinition }
                    }
                }
            }),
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
                      ready: Boolean(state.record.snapshot),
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

        // Subsequent title edit -> save -> republish preserves allowPublicCsvExport and snapshot.id
        act(() => hookRef.change({ ...hookRef.draft, title: 'Updated Board' }))
        expect(hookRef.draft.allowPublicCsvExport).toBe(true)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 650))
        })
        expect(client.put).toHaveBeenCalledWith(
            '/dashflows/dash-1',
            expect.objectContaining({ definition: expect.objectContaining({ title: 'Updated Board', allowPublicCsvExport: true }) }),
            expect.anything()
        )
        expect(hookRef.record.definition.allowPublicCsvExport).toBe(true)
        expect(hookRef.record.snapshot.id).toBe('snap-1')

        // Republish after save keeps allowPublicCsvExport and snapshot.id intact
        act(() => root.render(createElement(Harness, { openShare: false })))
        act(() => root.render(createElement(Harness, { openShare: true })))
        const republishCheckbox = Array.from(container.querySelectorAll('input[type="checkbox"]')).find((el) =>
            el.parentElement.textContent.includes('Allow CSV export')
        )
        expect(republishCheckbox.checked).toBe(true)
        const republishBtn =
            Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('Update')) ||
            Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('Publish'))
        await act(async () => republishBtn.click())
        expect(hookRef.record.definition.allowPublicCsvExport).toBe(true)
        expect(hookRef.record.snapshot.id).toBe('snap-1')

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

describe('Tier B PR 2 P2 regressions (rowsPath envelopes, visible-column search, multi-page counts)', () => {
    it('extractAuthorizedRows inspects deal_details envelopes even when card.rowsPath is set, enabling facets and account tabs', () => {
        const dealDetails = Array.from({ length: 250 }, (_, i) => ({
            account_id: i === 249 ? '001000000000009ZZZ' : '001000000000100' + String(i).padStart(3, '0'),
            account_name: i === 249 ? 'Zenith Corp' : 'Prospect ' + i,
            account_owner: i % 2 === 0 ? 'Alice' : 'Bob',
            renewal_date: '2026-12-31',
            opportunity_name: 'Renewal ' + i
        }))
        const card = { id: 'c-pipe', kind: 'table', title: 'Pipeline composition', rowsPath: 'summary_rows' }
        const cardSnapshot = {
            rows: [{ total_pipeline: 5000000, deal_details: dealDetails }]
        }
        const extracted = extractAuthorizedRows(card, cardSnapshot)
        expect(extracted.kind).toBe('envelope')
        expect(extracted.rows).toHaveLength(250)

        const facets = detectGlobalFacets([card], { cards: [{ cardId: 'c-pipe', ...cardSnapshot }] })
        const ownerFacet = facets.find((f) => f.key === 'owner')
        expect(ownerFacet).toBeDefined()
        expect(ownerFacet.options).toEqual(['Alice', 'Bob'])

        const tabs = collectAccountTabs(
            { account_id: '001000000000009ZZZ', account_name: 'Zenith Corp' },
            { definition: { cards: [card] }, snapshot: { cards: [{ cardId: 'c-pipe', ...cardSnapshot }] } }
        )
        expect(tabs.renewals).toHaveLength(1)
        expect(tabs.renewals[0].row.opportunity_name).toBe('Renewal 249')
    })

    it('applyGlobalFilter restricts text search to visible columns and ignores hidden scalar fields', () => {
        const card = { id: 'c-vis', kind: 'table', title: 'Accounts', columns: ['account_name', 'region'] }
        const snap = {
            rows: [
                { account_name: 'Northwind', region: 'EMEA', private_note: 'secret-token-xyz' },
                { account_name: 'Contoso', region: 'NA', private_note: 'public-ok' }
            ]
        }
        const hiddenMatch = applyGlobalFilter(card, snap, { query: 'secret-token-xyz', facets: {} })
        expect(hiddenMatch.rows).toHaveLength(0)
        const visibleMatch = applyGlobalFilter(card, snap, { query: 'northwind', facets: {} })
        expect(visibleMatch.rows).toHaveLength(1)
        expect(visibleMatch.rows[0].account_name).toBe('Northwind')
    })

    it('countGlobalTableMatches counts matching rows across all pages, not just the active page', () => {
        const cards = [
            { id: 'c-p1', kind: 'table', title: 'Page 1 Table', page: 'Overview', columns: ['account_name'] },
            { id: 'c-p2', kind: 'table', title: 'Page 2 Table', page: 'Renewals', columns: ['account_name'] }
        ]
        const snaps = {
            'c-p1': { rows: [{ account_name: 'Alpha' }, { account_name: 'Beta' }] },
            'c-p2': { rows: [{ account_name: 'Gamma Target' }, { account_name: 'Delta' }] }
        }
        const counts = countGlobalTableMatches(cards, (c) => snaps[c.id], { query: 'gamma', facets: {} })
        expect(counts).toEqual({ matchedRows: 1, totalRows: 4 })
    })
})

describe('Tier B PR 2 P1/P2 final regressions (envelope facet filter & VisualStudio draft.cards)', () => {
    it('applyGlobalFilter filters deal_details envelope records consistently with detectGlobalFacets', () => {
        const card = { id: 'c-env', kind: 'table', title: 'Pipeline', rowsPath: 'summary_rows' }
        const cardSnapshot = {
            rows: [
                {
                    total_pipeline: 900000,
                    deal_details: [
                        { account_name: 'Alpha Corp', account_owner: 'Owner A', amount: 500000 },
                        { account_name: 'Beta Corp', account_owner: 'Owner B', amount: 400000 }
                    ]
                }
            ]
        }
        const facets = detectGlobalFacets([card], { cards: [{ cardId: 'c-env', ...cardSnapshot }] })
        expect(facets.find((f) => f.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])

        const filtered = applyGlobalFilter(card, cardSnapshot, { query: '', facets: { owner: 'Owner A' } })
        const extracted = extractAuthorizedRows(card, filtered)
        expect(extracted.rows).toHaveLength(1)
        expect(extracted.rows[0].account_name).toBe('Alpha Corp')
        expect(extracted.rows[0].account_owner).toBe('Owner A')
    })

    it('VisualStudio passes draft.cards (never an undefined definition symbol) to countGlobalTableMatches', () => {
        const fs = require('fs')
        const path = require('path')
        const source = fs.readFileSync(path.join(__dirname, 'VisualStudio.jsx'), 'utf8')
        expect(source).toContain('countGlobalTableMatches(')
        expect(source).not.toMatch(/countGlobalTableMatches\(\s*definition\.cards/)
        expect(source).toMatch(/countGlobalTableMatches\(\s*draft\.cards/)
    })
    it('applyGlobalFilter preserves supporting evidenceRows via measureInputRows when searching calculated aggregate totals', () => {
        const card = {
            id: 'c-agg-total',
            kind: 'table',
            title: 'Regional totals',
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM t GROUP BY region',
            columns: ['region', 'total']
        }
        const cardSnapshot = {
            source: { groupBy: 'region' },
            rows: [
                { region: 'EMEA', total: 300 },
                { region: 'NA', total: 50 }
            ],
            evidenceRows: [
                { region: 'EMEA', account_name: 'Alpha', amount: 100 },
                { region: 'EMEA', account_name: 'Beta', amount: 200 },
                { region: 'NA', account_name: 'Gamma', amount: 50 }
            ]
        }
        const filtered = applyGlobalFilter(card, cardSnapshot, { query: '300', facets: {} })
        expect(filtered.rows).toEqual([{ region: 'EMEA', total: 300 }])
        expect(filtered.evidenceRows).toEqual([
            { region: 'EMEA', account_name: 'Alpha', amount: 100 },
            { region: 'EMEA', account_name: 'Beta', amount: 200 }
        ])
    })
})

describe('Tier B PR 2 seal-final-r4 regressions (rowsPath summary + nested deal_details, memoized counts)', () => {
    const card = { id: 'c-sum', kind: 'table', title: 'Cohort summary', rowsPath: 'full_cohort_type_summary' }
    const summary = [
        { cohort_type: 'Renewal', deals: 2 },
        { cohort_type: 'New', deals: 1 }
    ]
    const cardSnapshot = {
        rows: summary,
        evidenceRows: [
            {
                input_state: 'valid',
                full_cohort_type_summary: summary,
                deal_details: [
                    { account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
                    { account_name: 'Beta', account_owner: 'Owner B', amount: 200 },
                    { account_name: 'Gamma', account_owner: 'Owner A', amount: 300 }
                ]
            }
        ]
    }
    const snapshot = { cards: [{ cardId: 'c-sum', ...cardSnapshot }] }

    it('owner facets from nested deal_details keep displayed rows, evidence, CSV rows and counts consistent', () => {
        const facets = detectGlobalFacets([card], snapshot)
        expect(facets.find((f) => f.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])

        const filterState = { query: '', facets: { owner: 'Owner A' } }
        const filtered = applyGlobalFilter(card, cardSnapshot, filterState)
        // The summary table keeps its displayed rows and column schema (never emptied, never swapped for detail records).
        expect(filtered.rows).toEqual(summary)
        expect(humanColumns(filtered.rows, card.columns)).toEqual(['cohort_type', 'deals'])
        expect(filtered.evidenceRows[0].deal_details).toEqual([
            { account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
            { account_name: 'Gamma', account_owner: 'Owner A', amount: 300 }
        ])
        expect(rowsToCsv(filtered.rows, ['cohort_type', 'deals'])).toContain(`"Renewal","2"`)
        const counts = countGlobalTableMatches([card], () => cardSnapshot, filterState)
        expect(counts).toEqual({ matchedRows: 2, totalRows: 2 })
        expect(counts.matchedRows).toBe(filtered.rows.length)
    })

    it('text search on nested deal_details keeps the summary rows while nested records match and empties everything on no match', () => {
        const search = applyGlobalFilter(card, cardSnapshot, { query: 'beta', facets: {} })
        expect(search.rows).toEqual(summary)
        expect(search.evidenceRows[0].deal_details).toEqual([{ account_name: 'Beta', account_owner: 'Owner B', amount: 200 }])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: 'beta', facets: {} })).toEqual({
            matchedRows: 2,
            totalRows: 2
        })

        const none = applyGlobalFilter(card, cardSnapshot, { query: 'zzz-no-match', facets: {} })
        expect(none.rows).toEqual([])
        expect(none.evidenceRows).toEqual([])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: 'zzz-no-match', facets: {} })).toEqual({
            matchedRows: 0,
            totalRows: 2
        })
    })

    it('owner facets discovered from aggregate input rows keep the aggregate groups that still have matching inputs', () => {
        const agg = {
            id: 'c-agg-owner',
            kind: 'table',
            title: 'Regional totals',
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM t GROUP BY region',
            columns: ['region', 'total']
        }
        const aggSnapshot = {
            source: { groupBy: 'region' },
            rows: [
                { region: 'EMEA', total: 300 },
                { region: 'NA', total: 200 }
            ],
            evidenceRows: [
                { region: 'EMEA', account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
                { region: 'EMEA', account_name: 'Beta', account_owner: 'Owner B', amount: 200 },
                { region: 'NA', account_name: 'Gamma', account_owner: 'Owner B', amount: 200 }
            ]
        }
        const facets = detectGlobalFacets([agg], { cards: [{ cardId: agg.id, ...aggSnapshot }] })
        expect(facets.find((f) => f.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])
        const filtered = applyGlobalFilter(agg, aggSnapshot, { query: '', facets: { owner: 'Owner A' } })
        expect(filtered.rows).toEqual([{ region: 'EMEA', total: 300 }])
        // Supporting inputs stay in the same scope as the retained aggregate value (all EMEA inputs behind 300).
        expect(filtered.evidenceRows).toEqual([
            { region: 'EMEA', account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
            { region: 'EMEA', account_name: 'Beta', account_owner: 'Owner B', amount: 200 }
        ])
        expect(countGlobalTableMatches([agg], () => aggSnapshot, { query: '', facets: { owner: 'Owner A' } })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
        const byInput = applyGlobalFilter(agg, aggSnapshot, { query: 'gamma', facets: {} })
        expect(byInput.rows).toEqual([{ region: 'NA', total: 200 }])
    })

    it('rowsPath tables whose displayed rows are the nested events keep filtering displayed rows directly', () => {
        const churnCard = { id: 'churn', kind: 'table', rowsPath: 'realized_churn_date_range_ranking_payload.events' }
        const events = [
            { account_name: 'Account 200', churn_amount: 40000 },
            { account_name: 'Other', churn_amount: 5 }
        ]
        const churnSnap = {
            rows: events,
            evidenceRows: [{ realized_churn_date_range_ranking_payload: { events } }]
        }
        const filtered = applyGlobalFilter(churnCard, churnSnap, { query: 'Account 200', facets: {} })
        expect(filtered.rows).toEqual([events[0]])
        expect(countGlobalTableMatches([churnCard], () => churnSnap, { query: 'Account 200', facets: {} })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
    })

    it('VisualStudio memoizes countGlobalTableMatches and only computes it while a viewer global filter is active', () => {
        const fs = require('fs')
        const path = require('path')
        const source = fs.readFileSync(path.join(__dirname, 'VisualStudio.jsx'), 'utf8')
        const start = source.indexOf('const { matchedRows: globalMatchedRows')
        expect(start).toBeGreaterThan(-1)
        const block = source.slice(start, source.indexOf('const nodes = items.map', start))
        expect(block).toContain('useMemo(')
        expect(block).toMatch(/globalFilterActive\s*\?\s*countGlobalTableMatches\(/)
        expect(block).toContain('draft.cards')
        expect(block).toContain('globalFilterState')
    })
})

describe('Tier B PR 2 seal-final-r6 regressions (facet exclusion and combined aggregate search)', () => {
    it('rowsPath summary tables are excluded when an active facet matches none of their nested records', () => {
        const card = { id: 'c-sum', kind: 'table', rowsPath: 'full_cohort_type_summary', columns: ['cohort_type', 'deals'] }
        const summary = [{ cohort_type: 'Renewal', deals: 2 }]
        const snap = {
            rows: summary,
            evidenceRows: [{ full_cohort_type_summary: summary, deal_details: [{ account_name: 'Alpha', account_owner: 'Owner A' }] }]
        }
        const excluded = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner Z' } })
        expect(excluded.rows).toEqual([])
        expect(excluded.evidenceRows).toEqual([])
        expect(countGlobalTableMatches([card], () => snap, { query: '', facets: { owner: 'Owner Z' } })).toEqual({
            matchedRows: 0,
            totalRows: 1
        })
        expect(applyGlobalFilter(card, snap, { query: 'renewal', facets: { owner: 'Owner Z' } }).rows).toEqual([])
    })

    it('aggregate tables keep groups selected by a total search when an owner facet narrows their inputs', () => {
        const agg = { id: 'c-agg', kind: 'table', aggregateSql: 'SELECT region, SUM(amount) AS total FROM t GROUP BY region' }
        const snap = {
            source: { groupBy: 'region' },
            rows: [
                { region: 'EMEA', total: 300 },
                { region: 'NA', total: 200 }
            ],
            evidenceRows: [
                { region: 'EMEA', account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
                { region: 'EMEA', account_name: 'Beta', account_owner: 'Owner B', amount: 200 },
                { region: 'NA', account_name: 'Gamma', account_owner: 'Owner B', amount: 200 }
            ]
        }
        const filtered = applyGlobalFilter(agg, snap, { query: '300', facets: { owner: 'Owner A' } })
        expect(filtered.rows).toEqual([{ region: 'EMEA', total: 300 }])
        // Supporting inputs stay in the same scope as the retained aggregate value (all EMEA inputs behind 300).
        expect(filtered.evidenceRows).toEqual([
            { region: 'EMEA', account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
            { region: 'EMEA', account_name: 'Beta', account_owner: 'Owner B', amount: 200 }
        ])
        expect(applyGlobalFilter(agg, snap, { query: '200', facets: { owner: 'Owner A' } }).rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r7 regression (global filter toolbar themes)', () => {
    it('styles the global search toolbar and its inputs with Dashflow theme variables', () => {
        const fs = require('fs')
        const path = require('path')
        const css = fs.readFileSync(path.join(__dirname, 'dashflows.css'), 'utf8')
        const block = css.slice(css.indexOf('.vs-global-filter {'), css.indexOf('.vs-global-filter-count'))
        expect(block).not.toMatch(/--vs-/)
        expect(block).toContain('background: var(--df-surface')
        expect(block).toContain('color: var(--df-ink')
        for (const theme of ['light', 'dark', 'high-visibility', 'office']) {
            const start = css.indexOf(`[data-df-theme='${theme}'] {`)
            expect(start).toBeGreaterThan(-1)
            const vars = css.slice(start, css.indexOf('}', start))
            for (const name of ['--df-surface', '--df-ink', '--df-edge', '--df-bg']) expect(vars).toContain(name + ':')
        }
    })
})

describe('Tier B PR 2 seal-final-r9 regressions (aggregate evidence scope and all-pages brief)', () => {
    it('all-pages meeting brief applies the active global filter like the canvas nodes', () => {
        const fs = require('fs')
        const path = require('path')
        const source = fs.readFileSync(path.join(__dirname, 'VisualStudio.jsx'), 'utf8')
        const start = source.indexOf('const allPages = useMemo(')
        expect(start).toBeGreaterThan(-1)
        const block = source.slice(start, source.indexOf('const pageCardCounts', start))
        expect(block).toContain('globalFilterActive ? applyGlobalFilter(card, base, globalFilterState) : base')
        expect(block).toContain('globalFilterActive, globalFilterState')
    })
})

describe('Tier B PR 2 seal-final-r10 regression (ungrouped aggregate evidence-only search)', () => {
    it('keeps an ungrouped aggregate total when the search only matches its supporting inputs', () => {
        const agg = { id: 'c-total', kind: 'table', aggregateSql: 'SELECT SUM(amount) AS total FROM t' }
        const snap = {
            source: { groupBy: null },
            rows: [{ total: 300 }],
            evidenceRows: [
                { account_name: 'Alpha', account_owner: 'Owner A', amount: 100 },
                { account_name: 'Beta', account_owner: 'Owner B', amount: 200 }
            ]
        }
        const searched = applyGlobalFilter(agg, snap, { query: 'Alpha', facets: {} })
        expect(searched.rows).toEqual([{ total: 300 }])
        expect(searched.evidenceRows).toEqual(snap.evidenceRows)
        expect(countGlobalTableMatches([agg], () => snap, { query: 'Alpha', facets: {} })).toEqual({ matchedRows: 1, totalRows: 1 })
        const combined = applyGlobalFilter(agg, snap, { query: 'Alpha', facets: { owner: 'Owner A' } })
        expect(combined.rows).toEqual([{ total: 300 }])
        expect(combined.evidenceRows).toEqual(snap.evidenceRows)
        const missed = applyGlobalFilter(agg, snap, { query: 'Zeta', facets: {} })
        expect(missed.rows).toEqual([])
        expect(missed.evidenceRows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r12 regression (evidence tab themes)', () => {
    it('styles evidence tab cards, counts and note prose with Dashflow theme variables', () => {
        const fs = require('fs')
        const path = require('path')
        const css = fs.readFileSync(path.join(__dirname, 'dashflows.css'), 'utf8')
        const rule = (selector) => {
            const start = css.indexOf(selector + ' {')
            expect(start).toBeGreaterThan(-1)
            return css.slice(start, css.indexOf('}', start))
        }
        expect(rule('.df-tab-card')).toContain('background: var(--df-bg')
        expect(rule('.df-tab-card')).toContain('color: var(--df-ink')
        expect(rule('.df-tab-card-source')).toContain('color: var(--df-muted')
        expect(rule('.df-tab-count')).toContain('color: var(--df-accent')
        expect(rule('.df-note-prose')).toContain('background: var(--df-surface')
        expect(rule('.df-note-prose')).toContain('color: var(--df-ink')
        for (const selector of ['.df-tab-card', '.df-tab-card-source', '.df-tab-count', '.df-note-prose']) {
            expect(rule(selector)).not.toMatch(/(background|color|border(-color)?):\s*#[0-9a-f]{3,6}/i)
        }
    })
})

describe('Tier B PR 2 seal-final-r13 regression (chart search by displayed label)', () => {
    it('matches charts by the account or opportunity name they display for id label fields', () => {
        const accounts = {
            rows: [
                { account_id: 'a1', account_name: 'Example Company', amount: 10 },
                { account_id: 'a2', account_name: 'Other Co', amount: 5 }
            ]
        }
        const bar = { id: 'c-bar', kind: 'bar', labelField: 'account_id', valueField: 'amount' }
        expect(applyGlobalFilter(bar, accounts, { query: 'example company', facets: {} }).rows).toEqual([accounts.rows[0]])
        const opps = {
            rows: [
                { opportunity_id: 'o1', opportunity_name: 'Renewal Deal', amount: 10 },
                { opportunity_id: 'o2', opportunity_name: 'Expansion', amount: 5 }
            ]
        }
        const oppBar = { id: 'c-opp', kind: 'bar', labelField: 'opportunity_id', valueField: 'amount' }
        expect(applyGlobalFilter(oppBar, opps, { query: 'renewal deal', facets: {} }).rows).toEqual([opps.rows[0]])
        expect(applyGlobalFilter(bar, accounts, { query: 'nothing here', facets: {} }).rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r15 regression (outer rows carrying nested evidence)', () => {
    const card = { id: 'c-outer', kind: 'table', title: 'Regional deals', columns: ['region', 'amount'] }
    const emeaDetails = [
        { account_name: 'Alpha', account_owner: 'Owner A', amount: 60 },
        { account_name: 'Beta', account_owner: 'Owner B', amount: 40 }
    ]
    const cardSnapshot = {
        rows: [
            { region: 'EMEA', amount: 100, deal_details: emeaDetails },
            { region: 'NA', amount: 50, deal_details: [{ account_name: 'Gamma', account_owner: 'Owner A', amount: 50 }] }
        ]
    }

    it('keeps a row whose visible columns match the search even when its nested records do not', () => {
        const filtered = applyGlobalFilter(card, cardSnapshot, { query: 'EMEA', facets: {} })
        expect(filtered.rows).toEqual([{ region: 'EMEA', amount: 100, deal_details: emeaDetails }])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: 'EMEA', facets: {} })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
        expect(applyGlobalFilter(card, cardSnapshot, { query: 'zzz-no-match', facets: {} }).rows).toEqual([])
    })

    it('keeps the matching outer row evidence in step and still narrows nested records for nested searches and facets', () => {
        const withEvidence = { ...cardSnapshot, evidenceRows: cardSnapshot.rows }
        const outer = applyGlobalFilter(card, withEvidence, { query: 'emea', facets: {} })
        expect(outer.evidenceRows).toEqual([{ region: 'EMEA', amount: 100, deal_details: emeaDetails }])

        const nested = applyGlobalFilter(card, cardSnapshot, { query: 'beta', facets: {} })
        expect(nested.rows).toEqual([{ region: 'EMEA', amount: 100, deal_details: [emeaDetails[1]] }])

        const facet = applyGlobalFilter(card, cardSnapshot, { query: '', facets: { owner: 'Owner B' } })
        expect(facet.rows).toEqual([{ region: 'EMEA', amount: 100, deal_details: [emeaDetails[1]] }])

        const combined = applyGlobalFilter(card, cardSnapshot, { query: 'NA', facets: { owner: 'Owner B' } })
        expect(combined.rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r16 regressions (displayed identifiers and mixed envelope tables)', () => {
    it('searches displayed identifier columns such as ticket_id while hidden account_id stays unsearchable', () => {
        const card = { id: 'c-tickets', kind: 'table', title: 'Tickets', columns: ['ticket_id', 'subject'] }
        const cardSnapshot = {
            rows: [
                { ticket_id: 'INC-404', subject: 'Login issue' },
                { ticket_id: 'INC-405', subject: 'Billing question' }
            ]
        }
        expect(applyGlobalFilter(card, cardSnapshot, { query: 'inc-404', facets: {} }).rows).toEqual([
            { ticket_id: 'INC-404', subject: 'Login issue' }
        ])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: 'INC-404', facets: {} })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })

        const accounts = { id: 'c-acc', kind: 'table', title: 'Accounts' }
        const accountSnapshot = {
            rows: [
                { account_id: '001HIDDEN', account_name: 'Alpha' },
                { account_id: '002OTHER', account_name: 'Beta' }
            ]
        }
        expect(applyGlobalFilter(accounts, accountSnapshot, { query: '001HIDDEN', facets: {} }).rows).toEqual([])
    })

    it('keeps matching rows without nested records in tables that mix envelope and plain rows', () => {
        const card = { id: 'c-mixed', kind: 'table', title: 'Accounts' }
        const cardSnapshot = {
            rows: [
                { account_name: 'Alpha', deal_details: [{ account_owner: 'Owner A', amount: 10 }] },
                { account_name: 'Beta', deal_details: null }
            ]
        }
        const filtered = applyGlobalFilter(card, cardSnapshot, { query: 'beta', facets: {} })
        expect(filtered.rows).toEqual([{ account_name: 'Beta', deal_details: null }])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: 'beta', facets: {} })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
        expect(applyGlobalFilter(card, cardSnapshot, { query: 'alpha', facets: {} }).rows).toEqual([cardSnapshot.rows[0]])
        expect(applyGlobalFilter(card, cardSnapshot, { query: 'zzz-no-match', facets: {} }).rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r17 regression (undo/redo keeps the published public CSV setting)', () => {
    const baseDefinition = {
        title: 'Board',
        harness: 'sales',
        intervalSeconds: 0,
        layout: 'canvas',
        cards: [{ id: 'c1', kind: 'table', title: 'Accounts', columns: ['account_name'] }]
    }
    function mount(definition) {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        const initial = {
            id: 'dash-undo',
            revision: 1,
            published: true,
            definition,
            snapshot: { id: 'snap-1', refreshedAt: '2026-04-01T00:00:00Z', cards: [] }
        }
        const client = { put: jest.fn(), post: jest.fn(), get: jest.fn(async () => ({ data: [] })) }
        let hookRef
        function Harness() {
            hookRef = useStudioDraft({ client, initial, definition, sources: [{ name: 'sales' }], published: false })
            return null
        }
        act(() => root.render(createElement(Harness)))
        return {
            get hook() {
                return hookRef
            },
            close() {
                act(() => root.unmount())
                container.remove()
            }
        }
    }

    it('undo and redo do not re-enable public CSV export after publishing with it disabled', () => {
        const view = mount({ ...baseDefinition, allowPublicCsvExport: true })
        act(() => view.hook.change({ ...view.hook.draft, title: 'Edited Board' }))
        act(() =>
            view.hook.adoptPublished({
                published: true,
                publicToken: 'tok',
                revision: 2,
                definition: { ...baseDefinition, title: 'Edited Board' }
            })
        )
        expect(view.hook.draft.allowPublicCsvExport).toBeUndefined()
        act(() => view.hook.move(true))
        expect(view.hook.draft.title).toBe('Board')
        expect(view.hook.draft.allowPublicCsvExport).toBeUndefined()
        act(() => view.hook.move(false))
        expect(view.hook.draft.title).toBe('Edited Board')
        expect(view.hook.draft.allowPublicCsvExport).toBeUndefined()
        view.close()
    })

    it('undo and redo do not drop public CSV export after publishing with it enabled', () => {
        const view = mount(baseDefinition)
        act(() => view.hook.change({ ...view.hook.draft, title: 'Edited Board' }))
        act(() =>
            view.hook.adoptPublished({
                published: true,
                publicToken: 'tok',
                revision: 2,
                definition: { ...baseDefinition, title: 'Edited Board', allowPublicCsvExport: true }
            })
        )
        expect(view.hook.draft.allowPublicCsvExport).toBe(true)
        act(() => view.hook.move(true))
        expect(view.hook.draft.title).toBe('Board')
        expect(view.hook.draft.allowPublicCsvExport).toBe(true)
        act(() => view.hook.move(false))
        expect(view.hook.draft.title).toBe('Edited Board')
        expect(view.hook.draft.allowPublicCsvExport).toBe(true)
        view.close()
    })
})

describe('Tier B PR 2 seal-final-r18 regression (outer facet values on rows carrying nested evidence)', () => {
    const card = { id: 'c-region', kind: 'table', title: 'Regional deals', columns: ['region', 'amount'] }
    const emeaDetails = [
        { account_name: 'Alpha', account_owner: 'Owner A', amount: 60 },
        { account_name: 'Beta', account_owner: 'Owner B', amount: 40 }
    ]
    const cardSnapshot = {
        rows: [
            { region: 'EMEA', amount: 100, deal_details: emeaDetails },
            { region: 'NA', amount: 50, deal_details: [{ account_name: 'Gamma', account_owner: 'Owner A', amount: 50 }] }
        ],
        evidenceRows: [
            { region: 'EMEA', amount: 100, deal_details: emeaDetails },
            { region: 'NA', amount: 50, deal_details: [{ account_name: 'Gamma', account_owner: 'Owner A', amount: 50 }] }
        ]
    }

    it('keeps rows whose own region matches the Theater facet when nested records carry no region', () => {
        const filterState = { query: '', facets: { theater: 'EMEA' } }
        const filtered = applyGlobalFilter(card, cardSnapshot, filterState)
        expect(filtered.rows).toEqual([{ region: 'EMEA', amount: 100, deal_details: emeaDetails }])
        expect(filtered.evidenceRows).toEqual([{ region: 'EMEA', amount: 100, deal_details: emeaDetails }])
        expect(countGlobalTableMatches([card], () => cardSnapshot, filterState)).toEqual({ matchedRows: 1, totalRows: 2 })
    })

    it('still applies nested-only owner facets alongside an outer region facet', () => {
        const kept = applyGlobalFilter(card, cardSnapshot, { query: '', facets: { theater: 'EMEA', owner: 'Owner B' } })
        expect(kept.rows).toEqual([{ region: 'EMEA', amount: 100, deal_details: [emeaDetails[1]] }])
        const dropped = applyGlobalFilter(card, cardSnapshot, { query: '', facets: { theater: 'NA', owner: 'Owner B' } })
        expect(dropped.rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r19 regression (search combined with an outer-only facet)', () => {
    it('keeps nested search matches when the Theater facet is satisfied by the enclosing row region', () => {
        const card = { id: 'c-combo', kind: 'table', title: 'Regional deals', columns: ['region', 'amount'] }
        const rows = [
            {
                region: 'EMEA',
                amount: 100,
                deal_details: [
                    { account_name: 'Alpha', account_owner: 'Owner A' },
                    { account_name: 'Beta', account_owner: 'Owner B' }
                ]
            },
            { region: 'NA', amount: 50, deal_details: [{ account_name: 'Beta', account_owner: 'Owner A' }] }
        ]
        const cardSnapshot = { rows, evidenceRows: rows }
        const filterState = { query: 'beta', facets: { theater: 'EMEA' } }
        const expected = [{ region: 'EMEA', amount: 100, deal_details: [{ account_name: 'Beta', account_owner: 'Owner B' }] }]
        const filtered = applyGlobalFilter(card, cardSnapshot, filterState)
        expect(filtered.rows).toEqual(expected)
        expect(filtered.evidenceRows).toEqual(expected)
        expect(countGlobalTableMatches([card], () => cardSnapshot, filterState)).toEqual({ matchedRows: 1, totalRows: 2 })
    })
})

describe('Tier B PR 2 seal-final-r20 regression (facet discovery on envelope-backed displayed rows)', () => {
    it('offers Theater values carried by displayed rows that contain nested deal_details', () => {
        const card = { id: 'c-disc', kind: 'table', title: 'Regional deals', columns: ['region', 'amount'] }
        const cardSnapshot = {
            rows: [
                { region: 'EMEA', amount: 100, deal_details: [{ account_name: 'Alpha', account_owner: 'Owner A' }] },
                { region: 'NA', amount: 50, deal_details: [{ account_name: 'Beta', account_owner: 'Owner B' }] }
            ]
        }
        const facets = detectGlobalFacets([card], { cards: [{ cardId: 'c-disc', ...cardSnapshot }] })
        expect(facets.find((f) => f.key === 'theater')?.options).toEqual(['EMEA', 'NA'])
        expect(facets.find((f) => f.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])
        const filtered = applyGlobalFilter(card, cardSnapshot, { query: '', facets: { theater: 'NA' } })
        expect(filtered.rows).toEqual([cardSnapshot.rows[1]])
    })
})

describe('Tier B PR 2 seal-final-r23 regressions (displayed-only facets and envelope chart labels)', () => {
    it('rowsPath summary tables keep summary rows matched by a facet that only the displayed rows carry', () => {
        const card = { id: 'c-sum-region', kind: 'table', rowsPath: 'summary' }
        const snap = {
            rows: [
                { region: 'EMEA', total: 10 },
                { region: 'AMER', total: 5 }
            ],
            evidenceRows: [
                { account: 'X', deal_details: [{ deal: 'A', amount: 1 }] },
                { account: 'Y', deal_details: [{ deal: 'B', amount: 2 }] }
            ]
        }
        const facets = detectGlobalFacets([card], { cards: [{ cardId: card.id, ...snap }] })
        expect(facets.find((f) => f.key === 'theater')?.options).toEqual(['AMER', 'EMEA'])
        const filtered = applyGlobalFilter(card, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(filtered.rows).toEqual([{ region: 'EMEA', total: 10 }])
        expect(countGlobalTableMatches([card], () => snap, { query: '', facets: { theater: 'EMEA' } })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
        // A facet carried only by nested records still excludes the summary when no nested record matches.
        const owned = {
            ...snap,
            evidenceRows: [{ deal_details: [{ deal: 'A', account_owner: 'Owner A' }] }]
        }
        expect(applyGlobalFilter(card, owned, { query: '', facets: { theater: 'EMEA', owner: 'Owner Z' } }).rows).toEqual([])
    })

    it('envelope-backed charts keep bars whose displayed label matches the search', () => {
        const card = { id: 'c-bar', kind: 'bar', labelField: 'region', valueField: 'total' }
        const snap = {
            rows: [
                { region: 'EMEA', total: 10, deal_details: [{ deal: 'A', amount: 1 }] },
                { region: 'AMER', total: 5, deal_details: [{ deal: 'B', amount: 2 }] }
            ]
        }
        expect(applyGlobalFilter(card, snap, { query: 'EMEA', facets: {} }).rows).toEqual([snap.rows[0]])
        const accounts = { id: 'c-acct', kind: 'bar', labelField: 'account_id', valueField: 'total' }
        const accountSnap = {
            rows: [
                { account_id: '1', account_name: 'EMEA Holdings', total: 10, deal_details: [{ deal: 'A' }] },
                { account_id: '2', account_name: 'Other Co', total: 5, deal_details: [{ deal: 'B' }] }
            ]
        }
        expect(applyGlobalFilter(accounts, accountSnap, { query: 'emea', facets: {} }).rows).toEqual([accountSnap.rows[0]])
        // Nested-only search matches still narrow the chart to the matching bar.
        const nested = {
            rows: [
                { region: 'EMEA', total: 10, deal_details: [{ deal: 'Renewal A' }] },
                { region: 'AMER', total: 5, deal_details: [{ deal: 'B' }] }
            ]
        }
        const nestedOut = applyGlobalFilter(card, nested, { query: 'renewal', facets: {} })
        expect(nestedOut.rows.map((row) => row.region)).toEqual(['EMEA'])
    })
})

describe('Tier B PR 2 Architect r24 regressions (mixed-table plain rows and combined summary facets)', () => {
    it('mixed tables drop plain rows that lack the value of an active facet the table carries', () => {
        const card = { id: 'c-mixed', kind: 'table', title: 'Accounts' }
        const cardSnapshot = {
            rows: [
                { account_name: 'Alpha', deal_details: [{ account_owner: 'Owner A', amount: 10 }] },
                { account_name: 'Beta', deal_details: [{ account_owner: 'Owner B', amount: 5 }] },
                { account_name: 'Gamma', deal_details: null }
            ]
        }
        expect(applyGlobalFilter(card, cardSnapshot, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual([cardSnapshot.rows[0]])
        expect(countGlobalTableMatches([card], () => cardSnapshot, { query: '', facets: { owner: 'Owner A' } })).toEqual({
            matchedRows: 1,
            totalRows: 3
        })
        // A plain row that carries the matching facet value itself is kept.
        const own = {
            rows: [
                { account_name: 'Alpha', account_owner: 'Owner A', deal_details: [{ amount: 10 }] },
                { account_name: 'Beta', account_owner: 'Owner B', deal_details: null },
                { account_name: 'Delta', account_owner: 'Owner A', deal_details: null }
            ]
        }
        expect(applyGlobalFilter(card, own, { query: '', facets: { owner: 'Owner A' } }).rows.map((row) => row.account_name)).toEqual([
            'Alpha',
            'Delta'
        ])
        // Plain rows still match a search on their own visible columns.
        expect(applyGlobalFilter(card, cardSnapshot, { query: 'gamma', facets: {} }).rows).toEqual([cardSnapshot.rows[2]])
    })

    it('rowsPath summary tables combine a displayed-only facet with a nested-record facet', () => {
        const card = { id: 'c-sum-region', kind: 'table', rowsPath: 'summary' }
        const snap = {
            rows: [
                { region: 'EMEA', total: 10 },
                { region: 'AMER', total: 5 }
            ],
            evidenceRows: [
                { account: 'X', deal_details: [{ deal: 'A', account_owner: 'Owner A', amount: 1 }] },
                { account: 'Y', deal_details: [{ deal: 'B', account_owner: 'Owner B', amount: 2 }] }
            ]
        }
        expect(applyGlobalFilter(card, snap, { query: '', facets: { theater: 'EMEA' } }).rows).toEqual([snap.rows[0]])
        expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual(snap.rows)
        const both = applyGlobalFilter(card, snap, { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } })
        expect(both.rows).toEqual([snap.rows[0]])
        expect(both.evidenceRows).toEqual([snap.evidenceRows[0]])
        expect(countGlobalTableMatches([card], () => snap, { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } })).toEqual({
            matchedRows: 1,
            totalRows: 2
        })
        // Non-matching combinations: a displayed region that no summary row carries.
        expect(applyGlobalFilter(card, snap, { query: '', facets: { theater: 'APAC', owner: 'Owner A' } }).rows).toEqual([])
        // A nested owner that no supporting record carries still excludes the summary.
        const single = { ...snap, evidenceRows: [snap.evidenceRows[1]] }
        expect(applyGlobalFilter(card, single, { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } }).rows).toEqual([])
    })
})

describe('Tier B PR 2 Architect r26 regressions (search with owner facet, mixed-table plain evidence rows)', () => {
    it('search does not bring back an envelope row whose nested records fail the active owner facet', () => {
        const card = { id: 'c-own', kind: 'table', title: 'Accounts', columns: ['account_name'] }
        const snap = {
            rows: [
                { account_name: 'Alpha', deal_details: [{ account_owner: 'Owner A', amount: 10 }] },
                { account_name: 'Unassigned', deal_details: [{ account_owner: null, amount: 5 }] }
            ]
        }
        expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } }).rows.map((row) => row.account_name)).toEqual([
            'Alpha'
        ])
        expect(
            applyGlobalFilter(card, snap, { query: 'unassigned', facets: { owner: 'Owner A' } }).rows.map((row) => row.account_name)
        ).toEqual([])
        expect(countGlobalTableMatches([card], () => snap, { query: 'unassigned', facets: { owner: 'Owner A' } })).toEqual({
            matchedRows: 0,
            totalRows: 2
        })
        const missing = {
            rows: [
                { account_name: 'Alpha', deal_details: [{ account_owner: 'Owner A', amount: 10 }] },
                { account_name: 'Unassigned', deal_details: [{ amount: 5 }] }
            ]
        }
        expect(
            applyGlobalFilter(card, missing, { query: 'unassigned', facets: { owner: 'Owner A' } }).rows.map((row) => row.account_name)
        ).toEqual([])
        // An envelope row whose nested records do carry the matching owner is still kept by its own name search.
        const owned = {
            rows: [
                { account_name: 'Alpha', deal_details: [{ account_owner: 'Owner A', amount: 10 }] },
                { account_name: 'Alpine', deal_details: [{ account_owner: 'Owner A', amount: 5 }] }
            ]
        }
        expect(
            applyGlobalFilter(card, owned, { query: 'alpine', facets: { owner: 'Owner A' } }).rows.map((row) => row.account_name)
        ).toEqual(['Alpine'])
    })

    it('mixed notes tables keep plain rows in account evidence tabs when an envelope row is present', () => {
        const notesCard = { id: 'c-notes', kind: 'table', title: 'Meeting notes' }
        const mixed = {
            rows: [
                {
                    account_id: '001000000000001AAA',
                    account_name: 'Alpha',
                    deal_details: [{ account_id: '001000000000001AAA', account_name: 'Alpha', meeting_notes: 'Alpha note' }]
                },
                { account_id: '001000000000002AAA', account_name: 'Beta', meeting_notes: 'Beta note', deal_details: null }
            ]
        }
        const extracted = extractAuthorizedRows(notesCard, mixed)
        expect(extracted.kind).toBe('envelope')
        expect(extracted.rows.map((row) => row.account_name)).toEqual(['Alpha', 'Beta'])
        const dashboard = { definition: { cards: [notesCard] }, snapshot: { cards: [{ cardId: 'c-notes', ...mixed }] } }
        const betaTabs = collectAccountTabs({ account_id: '001000000000002AAA', account_name: 'Beta' }, dashboard)
        expect(betaTabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Beta note'])
        const alphaTabs = collectAccountTabs({ account_id: '001000000000001AAA', account_name: 'Alpha' }, dashboard)
        expect(alphaTabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Alpha note'])
    })
})

describe('Tier B PR 2 Architect r27 regressions (empty nested lists, chart search facet narrowing)', () => {
    it('mixed notes tables keep plain rows whose nested list is empty ([] or "[]") in account evidence tabs', () => {
        const notesCard = { id: 'c-notes', kind: 'table', title: 'Meeting notes' }
        const alpha = {
            account_id: '001000000000001AAA',
            account_name: 'Alpha',
            deal_details: [{ account_id: '001000000000001AAA', account_name: 'Alpha', meeting_notes: 'Alpha note' }]
        }
        for (const empty of [[], '[]']) {
            const mixed = {
                rows: [alpha, { account_id: '001000000000002AAA', account_name: 'Beta', meeting_notes: 'Beta note', deal_details: empty }]
            }
            const extracted = extractAuthorizedRows(notesCard, mixed)
            expect(extracted.rows.map((row) => row.account_name)).toEqual(['Alpha', 'Beta'])
            const dashboard = { definition: { cards: [notesCard] }, snapshot: { cards: [{ cardId: 'c-notes', ...mixed }] } }
            const betaTabs = collectAccountTabs({ account_id: '001000000000002AAA', account_name: 'Beta' }, dashboard)
            expect(betaTabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Beta note'])
        }
    })

    it('envelope-backed charts keep only facet-matching nested records when a label search keeps the bar', () => {
        const chart = { id: 'c-bar', kind: 'bar', labelField: 'account_name', valueField: 'total' }
        const snap = {
            rows: [
                {
                    account_name: 'Alpha',
                    total: 10,
                    deal_details: [
                        { deal: 'A1', account_owner: 'Owner A' },
                        { deal: 'A2', account_owner: 'Owner B' }
                    ]
                },
                { account_name: 'Beta', total: 5, deal_details: [{ deal: 'B1', account_owner: 'Owner B' }] }
            ]
        }
        const ownerOnly = applyGlobalFilter(chart, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(ownerOnly.rows).toEqual([{ ...snap.rows[0], deal_details: [{ deal: 'A1', account_owner: 'Owner A' }] }])
        const searched = applyGlobalFilter(chart, snap, { query: 'alpha', facets: { owner: 'Owner A' } })
        expect(searched.rows).toEqual([{ ...snap.rows[0], deal_details: [{ deal: 'A1', account_owner: 'Owner A' }] }])
        // A bar whose nested records all fail the active facet stays hidden even when its label matches.
        expect(applyGlobalFilter(chart, snap, { query: 'beta', facets: { owner: 'Owner A' } }).rows).toEqual([])
    })
})

describe('Tier B PR 2 Architect r28 regression (rowsPath chart evidence)', () => {
    it('filtered rowsPath charts narrow their supporting evidenceRows with the visible bars', () => {
        const inline = [
            { account_name: 'Alpha', account_owner: 'Owner A', amount: 6 },
            { account_name: 'Beta', account_owner: 'Owner B', amount: 4 }
        ]
        const card = {
            id: 'bar',
            kind: 'bar',
            rowsPath: 'risk_quarter_payload.inline_rows',
            valueField: 'amount',
            labelField: 'account_name'
        }
        const snap = { rows: inline, evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: inline } }] }
        for (const filterState of [
            { query: '', facets: { owner: 'Owner A' } },
            { query: 'alpha', facets: { owner: 'Owner A' } },
            { query: 'alpha', facets: {} }
        ]) {
            const filtered = applyGlobalFilter(card, snap, filterState)
            expect(filtered.rows.map((row) => row.account_name)).toEqual(['Alpha'])
            expect(filtered.evidenceRows[0].risk_quarter_payload.inline_rows.map((row) => row.account_name)).toEqual(['Alpha'])
            expect(sourceRecords(filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
            expect(extractAuthorizedRows(card, filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
        }
        const excluded = applyGlobalFilter(card, snap, { query: 'beta', facets: { owner: 'Owner A' } })
        expect(excluded.rows).toEqual([])
        expect(sourceRecords(excluded).rows).toEqual([])
    })
})

describe('Tier B PR 2 seal-final-r29 regression (calculated chart evidence)', () => {
    it('calculated charts keep the complete inputs behind each retained group when searched by the displayed total', () => {
        const card = {
            id: 'agg',
            kind: 'bar',
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM t GROUP BY region',
            labelField: 'region',
            valueField: 'total'
        }
        const snap = {
            source: { groupBy: 'region' },
            rows: [
                { region: 'EMEA', total: 300 },
                { region: 'AMER', total: 50 }
            ],
            evidenceRows: [
                { region: 'EMEA', amount: 100 },
                { region: 'EMEA', amount: 200 },
                { region: 'AMER', amount: 50 }
            ]
        }
        const filtered = applyGlobalFilter(card, snap, { query: '300', facets: {} })
        expect(filtered.rows).toEqual([{ region: 'EMEA', total: 300 }])
        expect(filtered.evidenceRows).toEqual([
            { region: 'EMEA', amount: 100 },
            { region: 'EMEA', amount: 200 }
        ])
    })
})

describe('Tier B PR 2 Architect r30 regression (chart value past the 12th column)', () => {
    it('rowsPath charts narrow evidence when the search matches a displayed value beyond the first 12 columns', () => {
        const mk = (name, amount) => ({
            f01: 'a',
            f02: 'b',
            f03: 'c',
            f04: 'd',
            f05: 'e',
            f06: 'f',
            f07: 'g',
            f08: 'h',
            f09: 'i',
            f10: 'j',
            f11: 'k',
            account_name: name,
            amount
        })
        const inline = [mk('Alpha', 6000), mk('Beta', 4000)]
        expect(Object.keys(inline[0]).indexOf('amount')).toBe(12)
        const card = {
            id: 'bar',
            kind: 'bar',
            rowsPath: 'risk_quarter_payload.inline_rows',
            valueField: 'amount',
            labelField: 'account_name'
        }
        const snap = { rows: inline, evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: inline } }] }
        const filtered = applyGlobalFilter(card, snap, { query: '6000', facets: {} })
        expect(filtered.rows.map((row) => row.account_name)).toEqual(['Alpha'])
        expect(filtered.evidenceRows[0].risk_quarter_payload.inline_rows.map((row) => row.account_name)).toEqual(['Alpha'])
        expect(sourceRecords(filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
        expect(extractAuthorizedRows(card, filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
        const labelled = applyGlobalFilter(card, snap, { query: 'alpha', facets: {} })
        expect(sourceRecords(labelled).rows.map((row) => row.account_name)).toEqual(['Alpha'])
    })
})

describe('Tier B PR 2 Architect r31 regressions (unrelated facets and empty chart evidence)', () => {
    it('envelope-backed charts ignore an active facet that neither the enclosing rows nor nested records carry', () => {
        const deals = [
            { account_name: 'Alpha', region: 'EMEA', amount: 6 },
            { account_name: 'Beta', region: 'APAC', amount: 4 }
        ]
        const card = { id: 'bar2', kind: 'bar', labelField: 'region', valueField: 'total' }
        const snap = {
            rows: [{ region: 'EMEA', total: 10, deal_details: deals }],
            evidenceRows: [{ region: 'EMEA', total: 10, deal_details: deals }]
        }
        const filtered = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(filtered.rows).toEqual(snap.rows)
        expect(filtered.evidenceRows).toEqual(snap.evidenceRows)
        const flat = {
            rows: [
                { region: 'EMEA', total: 10 },
                { region: 'APAC', total: 4 }
            ]
        }
        expect(applyGlobalFilter(card, flat, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual(flat.rows)
        // A mixed chart keeps its envelope rows alongside plain rows under the unrelated facet.
        const mixed = {
            rows: [
                { region: 'EMEA', total: 10, deal_details: deals },
                { region: 'APAC', total: 4 }
            ]
        }
        expect(applyGlobalFilter(card, mixed, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual(mixed.rows)
        // Facets the nested records do carry still narrow the chart.
        const owned = {
            rows: [
                {
                    region: 'EMEA',
                    total: 10,
                    deal_details: [
                        { account_name: 'Alpha', account_owner: 'Owner A' },
                        { account_name: 'Beta', account_owner: 'Owner B' }
                    ]
                },
                { region: 'APAC', total: 4, deal_details: [{ account_name: 'Gamma', account_owner: 'Owner B' }] }
            ]
        }
        expect(applyGlobalFilter(card, owned, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual([
            { ...owned.rows[0], deal_details: [{ account_name: 'Alpha', account_owner: 'Owner A' }] }
        ])
    })

    it('an empty filtered rowsPath chart keeps no inspectable evidence', () => {
        const inline = [
            { account_name: 'Alpha', account_owner: 'Owner A', amount: 6 },
            { account_name: 'Beta', account_owner: 'Owner B', amount: 4 }
        ]
        const card = {
            id: 'bar',
            kind: 'bar',
            rowsPath: 'risk_quarter_payload.inline_rows',
            valueField: 'amount',
            labelField: 'account_name'
        }
        const snap = { rows: inline, evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: inline } }] }
        const searched = applyGlobalFilter(card, snap, { query: 'Owner A', facets: {} })
        expect(searched.rows).toEqual([])
        expect(searched.evidenceRows).toEqual([])
        expect(sourceRecords(searched).rows).toEqual([])
        expect(extractAuthorizedRows(card, searched).rows).toEqual([])
        // Matching searches and owner facets still keep the bar with its evidence.
        const alpha = applyGlobalFilter(card, snap, { query: 'alpha', facets: {} })
        expect(alpha.rows.map((row) => row.account_name)).toEqual(['Alpha'])
        expect(sourceRecords(alpha).rows.map((row) => row.account_name)).toEqual(['Alpha'])
        // A non-rowsPath envelope chart emptied by the filter also keeps no evidence.
        const region = { id: 'bar2', kind: 'bar', labelField: 'region', valueField: 'total' }
        const regionSnap = {
            rows: [{ region: 'EMEA', total: 10, deal_details: [{ account_name: 'Alpha', amount: 6 }] }],
            evidenceRows: [{ account_owner: 'Owner A', x: 1 }]
        }
        const emptied = applyGlobalFilter(region, regionSnap, { query: 'zzz-no-match', facets: {} })
        expect(emptied.rows).toEqual([])
        expect(emptied.evidenceRows).toEqual([])
    })
})

describe('Tier B PR 2 Architect r32 regressions (empty nested lists under unrelated facets, empty summary table evidence)', () => {
    it('envelope-backed charts keep rows whose nested list is empty under a facet the chart does not carry', () => {
        const card = { id: 'bar2', kind: 'bar', labelField: 'region', valueField: 'total' }
        const ownerA = { query: '', facets: { owner: 'Owner A' } }
        for (const empty of [[], '[]']) {
            const snap = {
                rows: [{ region: 'EMEA', total: 0, deal_details: empty }],
                evidenceRows: [{ region: 'EMEA', total: 0, deal_details: empty }]
            }
            const filtered = applyGlobalFilter(card, snap, ownerA)
            expect(filtered.rows).toEqual(snap.rows)
            expect(filtered.evidenceRows).toEqual(snap.evidenceRows)
            // A matching search alongside the unrelated facet keeps the row as well.
            expect(applyGlobalFilter(card, snap, { query: 'emea', facets: { owner: 'Owner A' } }).rows).toEqual(snap.rows)
            // A facet the row carries still decides the match.
            expect(applyGlobalFilter(card, snap, { query: '', facets: { theater: 'APAC' } }).rows).toEqual([])
            expect(applyGlobalFilter(card, snap, { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } }).rows).toEqual(snap.rows)
        }
        // Other empty nested shapes and mixed charts behave the same.
        for (const row of [
            { region: 'EMEA', total: 0, inline_rows: [] },
            { region: 'EMEA', total: 0, risk_quarter_payload: { inline_rows: [] } }
        ]) {
            expect(applyGlobalFilter(card, { rows: [row] }, ownerA).rows).toEqual([row])
        }
        const mixed = {
            rows: [
                { region: 'EMEA', total: 0, deal_details: [] },
                { region: 'APAC', total: 10, deal_details: [{ account_name: 'Alpha', amount: 10 }] }
            ]
        }
        expect(applyGlobalFilter(card, mixed, ownerA).rows).toEqual(mixed.rows)
    })

    it('an empty filtered rowsPath summary table keeps no inspectable evidence', () => {
        const card = { id: 'c-sum-region', kind: 'table', rowsPath: 'summary' }
        const snap = {
            rows: [
                { region: 'EMEA', total: 10 },
                { region: 'AMER', total: 5 }
            ],
            evidenceRows: [
                { account: 'X', deal_details: [{ deal: 'A', account_name: 'Alpha', account_owner: 'Owner A', amount: 1 }] },
                { account: 'Y', deal_details: [{ deal: 'B', account_name: 'Beta', account_owner: 'Owner B', amount: 2 }] }
            ]
        }
        const emptied = applyGlobalFilter(card, snap, { query: '', facets: { theater: 'APAC' } })
        expect(emptied.rows).toEqual([])
        expect(emptied.evidenceRows).toEqual([])
        expect(sourceRecords(emptied).rows).toEqual([])
        expect(extractAuthorizedRows(card, emptied).rows).toEqual([])
        // A facet that keeps a summary row keeps its supporting evidence.
        const kept = applyGlobalFilter(card, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(kept.rows).toEqual([{ region: 'EMEA', total: 10 }])
        expect(kept.evidenceRows).toEqual(snap.evidenceRows)
    })

    it('a chart with no displayed rows keeps no inspectable evidence while a filter is active', () => {
        const card = { id: 'c', kind: 'bar', labelField: 'account_name', valueField: 'amount' }
        const snap = { rows: [], evidenceRows: [{ account_name: 'Alpha', account_owner: 'Owner A', amount: 6 }] }
        const filtered = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(filtered.rows).toEqual([])
        expect(filtered.evidenceRows).toEqual([])
        expect(extractAuthorizedRows(card, filtered).rows).toEqual([])
    })
})
describe('Tier B PR 2 Architect r33 regression (displayed-only facets on rowsPath summary charts)', () => {
    const summary = [
        { region: 'EMEA', total: 10 },
        { region: 'AMER', total: 5 }
    ]
    const chart = { id: 'c', kind: 'bar', rowsPath: 'summary', completePath: 'complete', labelField: 'region', valueField: 'total' }
    const envelope = (deals) => [{ complete: true, summary, deal_details: deals }]
    const names = (rows) => rows.map((row) => row.account_name)

    it('a Theater facet carried only by the displayed summary rows keeps the supporting evidence of the kept bar', () => {
        const evidenceRows = envelope([
            { account_name: 'Alpha', amount: 10 },
            { account_name: 'Beta', amount: 5 }
        ])
        const snap = { rows: summary, evidenceRows }
        const kept = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(kept.rows).toEqual([{ region: 'EMEA', total: 10 }])
        expect(kept.evidenceRows).toEqual(evidenceRows)
        expect(names(sourceRecords(kept).rows)).toEqual(['Alpha', 'Beta'])
        expect(names(extractAuthorizedRows(chart, kept).rows)).toEqual(['Alpha', 'Beta'])
        // The equivalent summary table keeps the same evidence.
        const table = applyGlobalFilter({ ...chart, kind: 'table' }, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(table.evidenceRows).toEqual(kept.evidenceRows)

        // A displayed-only facet that matches no summary row empties the chart and its evidence.
        const emptied = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'APAC' } })
        expect(emptied.rows).toEqual([])
        expect(emptied.evidenceRows).toEqual([])
        expect(sourceRecords(emptied).rows).toEqual([])

        // A facet carried nowhere on this chart does not remove the evidence of the kept bar.
        for (const facets of [{ theater: 'EMEA', owner: 'Owner A' }, { owner: 'Owner A' }]) {
            const unrelated = applyGlobalFilter(chart, snap, { query: '', facets })
            expect(unrelated.rows.length).toBeGreaterThan(0)
            expect(unrelated.evidenceRows).toEqual(evidenceRows)
        }

        // Search combined with the displayed-only facet narrows without restoring excluded evidence.
        const searched = applyGlobalFilter(chart, snap, { query: 'emea', facets: { theater: 'EMEA' } })
        expect(searched.rows).toEqual([{ region: 'EMEA', total: 10 }])
        expect(names(sourceRecords(searched).rows)).toEqual(['Alpha', 'Beta'])
        for (const query of ['amer', 'zzz']) {
            const none = applyGlobalFilter(chart, snap, { query, facets: { theater: 'EMEA' } })
            expect(none.rows).toEqual([])
            expect(none.evidenceRows).toEqual([])
        }
    })

    it('a nested Owner facet combined with a displayed-only Theater facet narrows the evidence to that owner', () => {
        const evidenceRows = envelope([
            { account_name: 'Alpha', account_owner: 'Owner A', amount: 10 },
            { account_name: 'Beta', account_owner: 'Owner B', amount: 5 }
        ])
        const snap = { rows: summary, evidenceRows }
        const combined = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } })
        expect(combined.rows).toEqual([{ region: 'EMEA', total: 10 }])
        expect(names(sourceRecords(combined).rows)).toEqual(['Alpha'])
        expect(names(extractAuthorizedRows(chart, combined).rows)).toEqual(['Alpha'])
        const theaterOnly = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(names(sourceRecords(theaterOnly).rows)).toEqual(['Alpha', 'Beta'])
        const excludedOwner = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'APAC', owner: 'Owner A' } })
        expect(excludedOwner.rows).toEqual([])
        expect(excludedOwner.evidenceRows).toEqual([])
    })

    it('a Theater facet carried by the enclosing evidence rows still narrows rowsPath chart evidence', () => {
        const evidenceRows = [
            { region: 'EMEA', complete: true, summary: [summary[0]], deal_details: [{ account_name: 'Alpha', amount: 10 }] },
            { region: 'AMER', complete: true, summary: [summary[1]], deal_details: [{ account_name: 'Beta', amount: 5 }] }
        ]
        const snap = { rows: summary, evidenceRows }
        const emea = applyGlobalFilter(chart, snap, { query: '', facets: { theater: 'EMEA' } })
        expect(emea.rows).toEqual([summary[0]])
        expect(emea.evidenceRows).toEqual([evidenceRows[0]])
        expect(names(extractAuthorizedRows(chart, emea).rows)).toEqual(['Alpha'])
    })
})

describe('Tier B PR 2 Architect r34 matrix (table | chart) x shape x filter state', () => {
    const label = (row) => row.account_name ?? row.region ?? JSON.stringify(row)
    const summary = [
        { region: 'EMEA', total: 100 },
        { region: 'AMER', total: 10 }
    ]
    const deals = (withRegion, withOwner) => [
        {
            account_name: 'Alpha',
            ...(withRegion ? { region: 'EMEA' } : {}),
            ...(withOwner ? { account_owner: 'Owner A' } : {}),
            amount: 60
        },
        { account_name: 'Beta', ...(withRegion ? { region: 'EMEA' } : {}), ...(withOwner ? { account_owner: 'Owner B' } : {}), amount: 40 },
        {
            account_name: 'Gamma',
            ...(withRegion ? { region: 'AMER' } : {}),
            ...(withOwner ? { account_owner: 'Owner A' } : {}),
            amount: 5
        },
        { account_name: 'Delta', ...(withRegion ? { region: 'AMER' } : {}), ...(withOwner ? { account_owner: 'Owner B' } : {}), amount: 5 }
    ]
    const inline = [
        { account_name: 'Alpha', account_owner: 'Owner A', region: 'EMEA', amount: 60 },
        { account_name: 'Beta', account_owner: 'Owner B', region: 'AMER', amount: 40 }
    ]
    const shapes = {
        flat: { card: {}, snap: { rows: inline } },
        envelope: {
            card: {},
            snap: {
                rows: [
                    { account_name: 'Acct X', region: 'EMEA', total: 100, deal_details: deals(false, true).slice(0, 2) },
                    { account_name: 'Acct Y', region: 'AMER', total: 10, deal_details: deals(false, true).slice(2) }
                ]
            }
        },
        mixed: {
            card: {},
            snap: {
                rows: [
                    { account_name: 'Acct X', region: 'EMEA', total: 100, deal_details: deals(false, true).slice(0, 2) },
                    { account_name: 'Acct Z', region: 'AMER', total: 10, account_owner: 'Owner B', deal_details: null }
                ]
            }
        },
        // rowsPath summary: region on nested records too / only on displayed rows / on enclosing evidence rows
        summaryBoth: {
            card: { rowsPath: 'summary', completePath: 'complete' },
            snap: { rows: summary, evidenceRows: [{ complete: true, summary, deal_details: deals(true, true) }] }
        },
        summaryNestedOwner: {
            card: { rowsPath: 'summary', completePath: 'complete' },
            snap: { rows: summary, evidenceRows: [{ complete: true, summary, deal_details: deals(false, true) }] }
        },
        summaryEnclosing: {
            card: { rowsPath: 'summary', completePath: 'complete' },
            snap: {
                rows: summary,
                evidenceRows: [
                    { region: 'EMEA', deal_details: deals(false, true).slice(0, 2) },
                    { region: 'AMER', deal_details: deals(false, true).slice(2) }
                ]
            }
        },
        directNested: {
            card: { rowsPath: 'risk_quarter_payload.inline_rows' },
            snap: { rows: inline, evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: inline } }] }
        },
        envelopeEmptyList: {
            card: {},
            snap: {
                rows: [
                    { account_name: 'Acct X', region: 'EMEA', total: 0, deal_details: [] },
                    { account_name: 'Acct Y', region: 'AMER', total: 10, deal_details: deals(false, true).slice(2) }
                ]
            }
        }
    }
    const states = {
        'facet-on-outer': { query: '', facets: { theater: 'EMEA' } },
        'facet-on-nested': { query: '', facets: { owner: 'Owner A' } },
        'facet-on-both': { query: '', facets: { theater: 'EMEA', owner: 'Owner A' } },
        'unrelated-facet': { query: '', facets: { segment: 'X' } },
        'search-on-outer': { query: 'emea', facets: {} },
        'search-on-nested': { query: 'beta', facets: {} },
        'facet+search': { query: 'beta', facets: { owner: 'Owner A' } },
        'empty-nested-list': { query: '', facets: { owner: 'Owner B' } }
    }
    // [displayed rows, supporting evidence records, extractAuthorizedRows, sourceRecords]
    const expected = {
        flat: {
            'facet-on-outer': { table: [['Alpha'], null, ['Alpha'], ['Alpha']], chart: [['Alpha'], null, ['Alpha'], ['Alpha']] },
            'facet-on-nested': { table: [['Alpha'], null, ['Alpha'], ['Alpha']], chart: [['Alpha'], null, ['Alpha'], ['Alpha']] },
            'facet-on-both': { table: [['Alpha'], null, ['Alpha'], ['Alpha']], chart: [['Alpha'], null, ['Alpha'], ['Alpha']] },
            'unrelated-facet': { table: [[], null, [], []], chart: [['Alpha', 'Beta'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']] },
            'search-on-outer': { table: [['Alpha'], null, ['Alpha'], ['Alpha']], chart: [[], null, [], []] },
            'search-on-nested': { table: [['Beta'], null, ['Beta'], ['Beta']], chart: [['Beta'], null, ['Beta'], ['Beta']] },
            'facet+search': { table: [[], null, [], []], chart: [[], null, [], []] },
            'empty-nested-list': { table: [['Beta'], null, ['Beta'], ['Beta']], chart: [['Beta'], null, ['Beta'], ['Beta']] }
        },
        envelope: {
            'facet-on-outer': {
                table: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']],
                chart: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']]
            },
            'facet-on-nested': {
                table: [['Acct X', 'Acct Y'], null, ['Alpha', 'Gamma'], ['Alpha']],
                chart: [['Acct X', 'Acct Y'], null, ['Alpha', 'Gamma'], ['Alpha']]
            },
            'facet-on-both': { table: [['Acct X'], null, ['Alpha'], ['Alpha']], chart: [['Acct X'], null, ['Alpha'], ['Alpha']] },
            'unrelated-facet': {
                table: [[], null, [], []],
                chart: [['Acct X', 'Acct Y'], null, ['Alpha', 'Beta', 'Gamma', 'Delta'], ['Alpha', 'Beta']]
            },
            'search-on-outer': { table: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']], chart: [[], null, [], []] },
            'search-on-nested': { table: [['Acct X'], null, ['Beta'], ['Beta']], chart: [['Acct X'], null, ['Beta'], ['Beta']] },
            'facet+search': { table: [[], null, [], []], chart: [[], null, [], []] },
            'empty-nested-list': {
                table: [['Acct X', 'Acct Y'], null, ['Beta', 'Delta'], ['Beta']],
                chart: [['Acct X', 'Acct Y'], null, ['Beta', 'Delta'], ['Beta']]
            }
        },
        mixed: {
            'facet-on-outer': {
                table: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']],
                chart: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']]
            },
            'facet-on-nested': { table: [['Acct X'], null, ['Alpha'], ['Alpha']], chart: [['Acct X'], null, ['Alpha'], ['Alpha']] },
            'facet-on-both': { table: [['Acct X'], null, ['Alpha'], ['Alpha']], chart: [['Acct X'], null, ['Alpha'], ['Alpha']] },
            'unrelated-facet': {
                table: [[], null, [], []],
                chart: [['Acct X', 'Acct Z'], null, ['Alpha', 'Beta', 'Acct Z'], ['Alpha', 'Beta']]
            },
            'search-on-outer': { table: [['Acct X'], null, ['Alpha', 'Beta'], ['Alpha', 'Beta']], chart: [[], null, [], []] },
            'search-on-nested': { table: [['Acct X'], null, ['Beta'], ['Beta']], chart: [['Acct X'], null, ['Beta'], ['Beta']] },
            'facet+search': { table: [[], null, [], []], chart: [[], null, [], []] },
            'empty-nested-list': {
                table: [['Acct X', 'Acct Z'], null, ['Beta', 'Acct Z'], ['Beta']],
                chart: [['Acct X', 'Acct Z'], null, ['Beta', 'Acct Z'], ['Beta']]
            }
        },
        summaryBoth: {
            'facet-on-outer': {
                table: [['EMEA'], ['Alpha', 'Beta'], ['Alpha', 'Beta'], ['Alpha', 'Beta']],
                chart: [['EMEA'], ['Alpha', 'Beta'], ['Alpha', 'Beta'], ['Alpha', 'Beta']]
            },
            'facet-on-nested': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma']
                ]
            },
            'facet-on-both': { table: [['EMEA'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [['EMEA'], ['Alpha'], ['Alpha'], ['Alpha']] },
            'unrelated-facet': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ]
            },
            'search-on-outer': {
                table: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ],
                chart: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ]
            },
            'search-on-nested': {
                table: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']],
                chart: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']]
            },
            'facet+search': { table: [[], [], [], []], chart: [[], [], [], []] },
            'empty-nested-list': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta']
                ]
            }
        },
        summaryNestedOwner: {
            'facet-on-outer': {
                table: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ],
                chart: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ]
            },
            'facet-on-nested': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma'],
                    ['Alpha', 'Gamma']
                ]
            },
            'facet-on-both': {
                table: [['EMEA'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma']],
                chart: [['EMEA'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma']]
            },
            'unrelated-facet': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ]
            },
            'search-on-outer': {
                table: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ],
                chart: [
                    ['EMEA'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta']
                ]
            },
            'search-on-nested': {
                table: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']],
                chart: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']]
            },
            'facet+search': { table: [[], [], [], []], chart: [[], [], [], []] },
            'empty-nested-list': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta'],
                    ['Beta', 'Delta']
                ]
            }
        },
        summaryEnclosing: {
            'facet-on-outer': {
                table: [['EMEA'], ['Alpha', 'Beta'], ['Alpha', 'Beta'], ['Alpha', 'Beta']],
                chart: [['EMEA'], ['Alpha', 'Beta'], ['Alpha', 'Beta'], ['Alpha', 'Beta']]
            },
            'facet-on-nested': {
                table: [['EMEA', 'AMER'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma'], ['Alpha']],
                chart: [['EMEA', 'AMER'], ['Alpha', 'Gamma'], ['Alpha', 'Gamma'], ['Alpha']]
            },
            'facet-on-both': { table: [['EMEA'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [['EMEA'], ['Alpha'], ['Alpha'], ['Alpha']] },
            'unrelated-facet': {
                table: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta']
                ],
                chart: [
                    ['EMEA', 'AMER'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta', 'Gamma', 'Delta'],
                    ['Alpha', 'Beta']
                ]
            },
            'search-on-outer': {
                table: [['EMEA'], ['Alpha', 'Beta', 'Gamma', 'Delta'], ['Alpha', 'Beta', 'Gamma', 'Delta'], ['Alpha', 'Beta']],
                chart: [['EMEA'], ['Alpha', 'Beta', 'Gamma', 'Delta'], ['Alpha', 'Beta', 'Gamma', 'Delta'], ['Alpha', 'Beta']]
            },
            'search-on-nested': {
                table: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']],
                chart: [['EMEA', 'AMER'], ['Beta'], ['Beta'], ['Beta']]
            },
            'facet+search': { table: [[], [], [], []], chart: [[], [], [], []] },
            'empty-nested-list': {
                table: [['EMEA', 'AMER'], ['Beta', 'Delta'], ['Beta', 'Delta'], ['Beta']],
                chart: [['EMEA', 'AMER'], ['Beta', 'Delta'], ['Beta', 'Delta'], ['Beta']]
            }
        },
        directNested: {
            'facet-on-outer': { table: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']] },
            'facet-on-nested': { table: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']] },
            'facet-on-both': { table: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']] },
            'unrelated-facet': {
                table: [[], [], [], []],
                chart: [
                    ['Alpha', 'Beta'],
                    ['Alpha', 'Beta'],
                    ['Alpha', 'Beta'],
                    ['Alpha', 'Beta']
                ]
            },
            'search-on-outer': { table: [['Alpha'], ['Alpha'], ['Alpha'], ['Alpha']], chart: [[], [], [], []] },
            'search-on-nested': { table: [['Beta'], ['Beta'], ['Beta'], ['Beta']], chart: [['Beta'], ['Beta'], ['Beta'], ['Beta']] },
            'facet+search': { table: [[], [], [], []], chart: [[], [], [], []] },
            'empty-nested-list': { table: [['Beta'], ['Beta'], ['Beta'], ['Beta']], chart: [['Beta'], ['Beta'], ['Beta'], ['Beta']] }
        },
        envelopeEmptyList: {
            'facet-on-outer': { table: [['Acct X'], null, ['Acct X'], []], chart: [['Acct X'], null, ['Acct X'], []] },
            'facet-on-nested': { table: [['Acct Y'], null, ['Gamma'], ['Gamma']], chart: [['Acct Y'], null, ['Gamma'], ['Gamma']] },
            'facet-on-both': { table: [[], null, [], []], chart: [[], null, [], []] },
            'unrelated-facet': { table: [[], null, [], []], chart: [['Acct X', 'Acct Y'], null, ['Acct X', 'Gamma', 'Delta'], []] },
            'search-on-outer': { table: [['Acct X'], null, ['Acct X'], []], chart: [[], null, [], []] },
            'search-on-nested': { table: [[], null, [], []], chart: [[], null, [], []] },
            'facet+search': { table: [[], null, [], []], chart: [[], null, [], []] },
            'empty-nested-list': { table: [['Acct Y'], null, ['Delta'], ['Delta']], chart: [['Acct Y'], null, ['Delta'], ['Delta']] }
        }
    }
    const observe = (card, filtered) => [
        (filtered.rows || []).map(label),
        Array.isArray(filtered.evidenceRows) ? extractAuthorizedRows(card, { ...filtered, rows: [] }).rows.map(label) : null,
        extractAuthorizedRows(card, filtered).rows.map(label),
        sourceRecords(filtered).rows.map(label)
    ]
    for (const [shapeName, shape] of Object.entries(shapes)) {
        for (const [stateName, state] of Object.entries(states)) {
            for (const [view, kind] of [
                ['table', 'table'],
                ['chart', 'bar']
            ]) {
                it(`${view} / ${shapeName} / ${stateName}`, () => {
                    const isSummary = shapeName.startsWith('summary')
                    const card = {
                        id: 'c',
                        kind,
                        labelField: isSummary ? 'region' : 'account_name',
                        valueField: isSummary || shapeName === 'envelope' || shapeName === 'mixed' ? 'total' : 'amount',
                        ...shape.card
                    }
                    const snap = JSON.parse(JSON.stringify(shape.snap))
                    const filtered = applyGlobalFilter(card, snap, state)
                    expect(observe(card, filtered)).toEqual(expected[shapeName][stateName][view])
                    // Invariant B: an empty filtered card never keeps inspectable evidence.
                    if ((filtered.rows || []).length === 0 && Array.isArray(filtered.evidenceRows))
                        expect(filtered.evidenceRows).toEqual([])
                    // rowsPath summary tables and charts share one rule set.
                    if (isSummary) expect(expected[shapeName][stateName].table).toEqual(expected[shapeName][stateName].chart)
                })
            }
        }
    }
})

describe('Tier B PR 2 Architect r34 regressions (nested-only facets and summary searches on rowsPath summary cards)', () => {
    const names = (rows) => rows.map((row) => row.account_name)
    const disp = [
        { region: 'EMEA', total: 10 },
        { region: 'AMER', total: 5 }
    ]
    const ownerEvidence = [
        { account: 'Y', deal_details: [{ account_name: 'Beta', account_owner: 'Owner B', amount: 2 }] },
        { account: 'X', deal_details: [{ account_name: 'Alpha', account_owner: 'Owner A', amount: 1 }] }
    ]
    const totals = [
        { region: 'EMEA', total: 100 },
        { region: 'AMER', total: 200 }
    ]
    const enclosing = [
        {
            region: 'EMEA',
            deal_details: [
                { account_name: 'Alpha', amount: 60 },
                { account_name: 'Beta', amount: 40 }
            ]
        },
        {
            region: 'AMER',
            deal_details: [
                { account_name: 'Gamma', amount: 100 },
                { account_name: 'Delta', amount: 100 }
            ]
        }
    ]
    const nestedRegion = [
        {
            deal_details: [
                { account_name: 'Alpha', region: 'EMEA', amount: 60 },
                { account_name: 'Beta', region: 'EMEA', amount: 40 },
                { account_name: 'Gamma', region: 'AMER', amount: 100 },
                { account_name: 'Delta', region: 'AMER', amount: 100 }
            ]
        }
    ]
    for (const kind of ['table', 'bar']) {
        const card = { id: 'c', kind, rowsPath: 'summary', completePath: 'complete', labelField: 'region', valueField: 'total' }

        it(`${kind}: an Owner facet carried only by nested evidence narrows rowsPath summary evidence`, () => {
            for (const facets of [{ owner: 'Owner A' }, { theater: 'EMEA', owner: 'Owner A' }]) {
                const filtered = applyGlobalFilter(card, { rows: disp, evidenceRows: ownerEvidence }, { query: '', facets })
                expect(filtered.rows.map((row) => row.region)).toEqual(facets.theater ? ['EMEA'] : ['EMEA', 'AMER'])
                expect(filtered.evidenceRows).toEqual([ownerEvidence[1]])
                expect(names(sourceRecords(filtered).rows)).toEqual(['Alpha'])
                expect(names(extractAuthorizedRows(card, filtered).rows)).toEqual(['Alpha'])
            }
        })

        it(`${kind}: searching a displayed summary total keeps the supporting evidence of the kept row`, () => {
            for (const evidenceRows of [enclosing, nestedRegion]) {
                const filtered = applyGlobalFilter(card, { rows: totals, evidenceRows }, { query: '100', facets: {} })
                expect(filtered.rows).toEqual([totals[0]])
                // The search selected the displayed EMEA total, so evidence is not narrowed by incidental
                // nested matches (AMER's inputs are 100 + 100) and never shows only an excluded row's inputs.
                expect(names(extractAuthorizedRows(card, filtered).rows)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
                expect(names(extractAuthorizedRows(card, filtered).rows)).toEqual(expect.arrayContaining(['Alpha', 'Beta']))
            }
            const searched = applyGlobalFilter(card, { rows: totals, evidenceRows: nestedRegion }, { query: 'emea', facets: {} })
            expect(searched.rows).toEqual([totals[0]])
            expect(names(extractAuthorizedRows(card, searched).rows)).toContain('Alpha')
        })
    }
})

describe('Tier B PR 2 seal-final-r35 regression (mixed-table plain rows under facets the table does not carry)', () => {
    it('mixed tables drop plain rows that do not match an active facet, even when no row of the table carries it', () => {
        const card = { id: 'c-mixed', kind: 'table', title: 'Accounts' }
        const snap = {
            rows: [
                { account_name: 'Acct X', deal_details: [{ account_name: 'Alpha', amount: 1 }] },
                { account_name: 'Unassigned', deal_details: null },
                { account_name: 'Owned', account_owner: 'Owner A', deal_details: null }
            ]
        }
        const state = { query: '', facets: { owner: 'Owner A' } }
        expect(applyGlobalFilter(card, snap, state).rows.map((row) => row.account_name)).toEqual(['Owned'])
        expect(countGlobalTableMatches([card], () => snap, state)).toEqual({ matchedRows: 1, totalRows: 3 })
        // Flat tables behave the same way.
        const flat = {
            rows: [{ account_name: 'Alpha' }, { account_name: 'Unassigned' }, { account_name: 'Owned', account_owner: 'Owner A' }]
        }
        expect(applyGlobalFilter(card, flat, state).rows.map((row) => row.account_name)).toEqual(['Owned'])
    })
})

describe('Tier B PR 2 seal-final-r36 regressions (rowsPath account evidence fallback, viewer CSV export errors)', () => {
    it('rowsPath projections without account identity fall back to the enclosing evidence rows for facets and account tabs', () => {
        const card = {
            id: 'daily',
            title: 'Account daily usage',
            kind: 'bar',
            rowsPath: 'daily_rows',
            completePath: 'complete',
            labelField: 'day',
            valueField: 'amount'
        }
        const evidenceRows = [
            {
                complete: true,
                account_id: '001000000000001AAA',
                account_name: 'Example',
                account_owner: 'Owner A',
                meeting_notes: 'Review renewal next week',
                daily_rows: [{ day: '2026-12-01', amount: 4 }]
            }
        ]
        const snap = { rows: evidenceRows[0].daily_rows, evidenceRows }
        const extracted = extractAuthorizedRows(card, snap)
        expect(extracted.rows).toEqual(evidenceRows)
        expect(extracted.rows.map((row) => row.account_owner)).toEqual(['Owner A'])
        const tabs = collectAccountTabs(
            { account_id: '001000000000001AAA', account_name: 'Example' },
            { definition: { cards: [card] }, snapshot: { cards: [{ cardId: 'daily', ...snap }] } }
        )
        expect(tabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Review renewal next week'])
        // Displayed rows that carry the account identity but omit enclosing fields (owner, notes) also
        // fall back to the enclosing evidence rows, so those authorized fields stay available.
        const own = { rows: [{ day: '2026-12-01', amount: 4, account_name: 'Example' }], evidenceRows }
        expect(extractAuthorizedRows(card, own).rows).toEqual(evidenceRows)
        // Displayed rows that are the enclosing rows themselves stay the extracted rows.
        const same = { rows: evidenceRows, evidenceRows }
        expect(extractAuthorizedRows({ ...card, rowsPath: undefined }, same).rows).toEqual(evidenceRows)
    })
})

describe('Tier B PR 2 r36 daily-usage rowsPath projection under owner facets', () => {
    const chart = {
        id: 'daily',
        title: 'Account daily usage',
        kind: 'bar',
        rowsPath: 'daily_rows',
        completePath: 'complete',
        labelField: 'day',
        valueField: 'amount'
    }
    const evidenceRows = [
        {
            complete: true,
            account_id: '001000000000001AAA',
            account_name: 'Example',
            account_owner: 'Owner A',
            meeting_notes: 'Review renewal next week',
            daily_rows: [
                { day: '2026-12-01', amount: 4 },
                { day: '2026-12-02', amount: 7 }
            ]
        }
    ]
    const snap = { rows: evidenceRows[0].daily_rows, evidenceRows }
    const table = { ...chart, kind: 'table' }

    it.each([
        ['chart', chart],
        ['table', table]
    ])('%s keeps the projection and its enclosing evidence for the enclosing owner and empties both otherwise', (_, card) => {
        const kept = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(kept.rows).toEqual(snap.rows)
        expect(kept.evidenceRows).toEqual(evidenceRows)
        expect(extractAuthorizedRows(card, kept).rows).toEqual(evidenceRows)

        const emptied = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
        expect(emptied.rows).toEqual([])
        expect(emptied.evidenceRows).toEqual([])
        expect(extractAuthorizedRows(card, emptied).rows).toEqual([])
    })

    it.each([
        ['chart', chart],
        ['table', table]
    ])('%s still applies search to the projected rows and clears evidence when nothing is shown', (_, card) => {
        const day = applyGlobalFilter(card, snap, { query: '2026-12-02', facets: {} })
        expect(day.rows).toEqual([{ day: '2026-12-02', amount: 7 }])
        expect(day.evidenceRows).toEqual(evidenceRows)
        const none = applyGlobalFilter(card, snap, { query: 'zzz', facets: {} })
        expect(none.rows).toEqual([])
        expect(none.evidenceRows).toEqual([])
        const ownerSearch = applyGlobalFilter(card, snap, { query: '2026-12-02', facets: { owner: 'Owner B' } })
        expect(ownerSearch.rows).toEqual([])
        expect(ownerSearch.evidenceRows).toEqual([])
    })
})

describe('Tier B PR 2 r41 regressions (rowsPath projection visible-column search and identity-bearing projections)', () => {
    const chart = {
        id: 'daily',
        title: 'Account daily usage',
        kind: 'bar',
        rowsPath: 'daily_rows',
        completePath: 'complete',
        labelField: 'day',
        valueField: 'amount'
    }
    const table = { ...chart, kind: 'table' }
    const enclosing = {
        complete: true,
        account_id: '001000000000001AAA',
        account_name: 'Example',
        account_owner: 'Owner A',
        private_note: 'secret'
    }

    describe.each([
        ['chart', chart],
        ['table', table]
    ])('%s', (_, card) => {
        it('does not keep projected rows when the search only matches hidden fields on the enclosing evidence row', () => {
            const daily = [{ day: '2026-12-01', amount: 4 }]
            const evidenceRows = [{ ...enclosing, daily_rows: daily }]
            const snap = { rows: daily, evidenceRows }
            for (const query of ['owner a', 'secret', 'Example']) {
                const filtered = applyGlobalFilter(card, snap, { query, facets: {} })
                expect(filtered.rows).toEqual([])
                expect(filtered.evidenceRows).toEqual([])
            }
            const visible = applyGlobalFilter(card, snap, { query: '2026-12-01', facets: {} })
            expect(visible.rows).toEqual(daily)
            expect(visible.evidenceRows).toEqual(evidenceRows)
        })

        it('filters projected rows that carry account_name by the owner on the plain enclosing evidence row', () => {
            const daily = [{ account_name: 'Example', day: '2026-12-01', amount: 4 }]
            const evidenceRows = [{ ...enclosing, daily_rows: daily }]
            const snap = { rows: daily, evidenceRows }

            const kept = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
            expect(kept.rows).toEqual(daily)
            expect(kept.evidenceRows).toEqual(evidenceRows)

            const emptied = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
            expect(emptied.rows).toEqual([])
            expect(emptied.evidenceRows).toEqual([])

            for (const query of ['owner a', 'secret']) {
                const hidden = applyGlobalFilter(card, snap, { query, facets: {} })
                expect(hidden.rows).toEqual([])
                expect(hidden.evidenceRows).toEqual([])
            }
            // A table displays account_name on these projected rows, so searching it keeps them; a bar
            // chart shows only day and amount, so the same search finds nothing there.
            const shown = applyGlobalFilter(card, snap, { query: 'example', facets: {} })
            expect(shown.rows).toEqual(card.kind === 'table' ? daily : [])
        })
    })
})

describe('Tier B PR 2 r42 regressions (serialized nested lists and explicit columns in nested evidence search)', () => {
    const inline = [
        { account_name: 'Alpha', account_owner: 'Owner A', amount: 6 },
        { account_name: 'Beta', account_owner: 'Owner B', amount: 4 }
    ]

    it.each([
        ['table', 'table'],
        ['chart', 'bar']
    ])('%s rowsPath card backed by a serialized JSON nested list narrows its evidence like the array form', (_, kind) => {
        const card = {
            id: 'c',
            kind,
            rowsPath: 'risk_quarter_payload.inline_rows',
            completePath: 'complete',
            valueField: 'amount',
            labelField: 'account_name'
        }
        for (const serialized of [false, true]) {
            const snap = {
                rows: inline,
                evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: serialized ? JSON.stringify(inline) : inline } }]
            }
            for (const state of [
                { query: 'alpha', facets: {} },
                { query: '', facets: { owner: 'Owner A' } }
            ]) {
                const filtered = applyGlobalFilter(card, snap, state)
                expect(filtered.rows.map((row) => row.account_name)).toEqual(['Alpha'])
                const kept = filtered.evidenceRows[0].risk_quarter_payload.inline_rows
                const list = typeof kept === 'string' ? JSON.parse(kept) : kept
                expect(list.map((row) => row.account_name)).toEqual(['Alpha'])
                expect(typeof kept).toBe(serialized ? 'string' : 'object')
                expect(sourceRecords(filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
                expect(extractAuthorizedRows(card, filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
            }
        }
    })

    it.each([false, true])(
        'rowsPath table with explicit columns searches nested evidence on those columns (serialized=%s)',
        (serialized) => {
            const nested = [
                { account_name: 'Alpha', description: 'Routine review', status: 'Open' },
                { account_name: 'Beta', description: 'Open support question', status: 'Closed' }
            ]
            const card = {
                id: 't',
                kind: 'table',
                rowsPath: 'risk_quarter_payload.inline_rows',
                completePath: 'complete',
                columns: ['account_name', 'status']
            }
            const snap = {
                rows: nested,
                evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: serialized ? JSON.stringify(nested) : nested } }]
            }
            const filtered = applyGlobalFilter(card, snap, { query: 'open', facets: {} })
            expect(filtered.rows.map((row) => row.account_name)).toEqual(['Alpha'])
            expect(sourceRecords(filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
            expect(extractAuthorizedRows(card, filtered).rows.map((row) => row.account_name)).toEqual(['Alpha'])
        }
    )
})

describe('Tier B PR 2 r42 account evidence for rowsPath projections that keep account_name', () => {
    const chart = {
        id: 'daily',
        title: 'Account daily usage',
        kind: 'bar',
        rowsPath: 'daily_rows',
        completePath: 'complete',
        labelField: 'day',
        valueField: 'amount'
    }
    const enclosing = (name, id, owner, note) => ({
        complete: true,
        account_id: id,
        account_name: name,
        account_owner: owner,
        meeting_notes: note,
        daily_rows: [{ account_name: name, day: '2026-12-01', amount: 4 }]
    })
    const first = enclosing('Example', '001000000000001AAA', 'Owner A', 'Review renewal next week')
    const second = enclosing('Other', '001000000000002AAA', 'Owner B', 'Quarterly check-in')

    it.each([
        ['chart', chart],
        ['table', { ...chart, kind: 'table' }]
    ])('%s keeps enclosing owner facets and meeting notes available', (_, card) => {
        const snap = { rows: first.daily_rows, evidenceRows: [first] }
        expect(extractAuthorizedRows(card, snap).rows).toEqual([first])
        const tabs = collectAccountTabs(
            { account_id: '001000000000001AAA', account_name: 'Example' },
            { definition: { cards: [card] }, snapshot: { cards: [{ cardId: 'daily', ...snap }] } }
        )
        expect(tabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Review renewal next week'])
        const facets = detectGlobalFacets([card, { ...card, id: 'daily2' }], {
            cards: [
                { cardId: 'daily', rows: first.daily_rows, evidenceRows: [first] },
                { cardId: 'daily2', rows: second.daily_rows, evidenceRows: [second] }
            ]
        })
        expect(facets.find((facet) => facet.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])
    })
})

describe('Tier B PR 2 r44 regressions (projected meeting notes, direct-nested chart search, enclosing owner on deal_details)', () => {
    it('keeps meeting notes carried by projected meeting_rows alongside the enclosing account evidence', () => {
        const meetings = [
            { account_name: 'Example', meeting_date: '2026-12-01', meeting_notes: 'Discuss renewal' },
            { account_name: 'Example', meeting_date: '2026-12-05', meeting_notes: 'Support follow-up' }
        ]
        const evidenceRows = [
            {
                complete: true,
                account_id: '001000000000001AAA',
                account_name: 'Example',
                account_owner: 'Owner A',
                meeting_rows: meetings
            }
        ]
        const card = { id: 'meet', title: 'Meetings', kind: 'table', rowsPath: 'meeting_rows', completePath: 'complete' }
        const snap = { cardId: 'meet', rows: meetings, evidenceRows }
        const extracted = extractAuthorizedRows(card, snap).rows
        expect(extracted).toEqual(expect.arrayContaining(meetings))
        expect(extracted.map((row) => row.account_owner).filter(Boolean)).toEqual(['Owner A'])
        const tabs = collectAccountTabs(
            { account_id: '001000000000001AAA', account_name: 'Example' },
            { definition: { cards: [card] }, snapshot: { cards: [snap] } }
        )
        expect(tabs.notes.map((entry) => entry.row.meeting_notes)).toEqual(['Discuss renewal', 'Support follow-up'])
    })

    it.each([false, true])(
        'rowsPath chart showing nested records searches evidence only on displayed chart fields (serialized=%s)',
        (serialized) => {
            const recs = [
                { opportunity_name: 'Open renewal', description: 'Routine review', amount: 5 },
                { opportunity_name: 'Closed renewal', description: 'Open support question', amount: 7 }
            ]
            const card = {
                id: 'bar',
                kind: 'bar',
                rowsPath: 'risk_quarter_payload.inline_rows',
                completePath: 'complete',
                labelField: 'opportunity_name',
                valueField: 'amount'
            }
            const snap = {
                rows: recs,
                evidenceRows: [{ complete: true, risk_quarter_payload: { inline_rows: serialized ? JSON.stringify(recs) : recs } }]
            }
            const filtered = applyGlobalFilter(card, snap, { query: 'open', facets: {} })
            expect(filtered.rows.map((row) => row.opportunity_name)).toEqual(['Open renewal'])
            expect(sourceRecords(filtered).rows.map((row) => row.opportunity_name)).toEqual(['Open renewal'])
            expect(extractAuthorizedRows(card, filtered).rows.map((row) => row.opportunity_name)).toEqual(['Open renewal'])
        }
    )

    it.each([
        ['table', 'table'],
        ['chart', 'bar']
    ])('%s rowsPath deal_details card decides an owner facet on the enclosing row when nested records carry none', (_, kind) => {
        const opps = [
            { opportunity_name: 'Opp 1', amount: 5 },
            { opportunity_name: 'Opp 2', amount: 7 }
        ]
        const evidenceRows = [{ account_id: '001000000000001AAA', account_name: 'Example', account_owner: 'Owner A', deal_details: opps }]
        const card = { id: 'd', kind, rowsPath: 'deal_details', labelField: 'opportunity_name', valueField: 'amount' }
        const snap = { rows: opps, evidenceRows }
        const kept = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(kept.rows).toEqual(opps)
        expect(kept.evidenceRows).toEqual(evidenceRows)
        const emptied = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
        expect(emptied.rows).toEqual([])
        expect(emptied.evidenceRows).toEqual([])
    })
})

describe('Tier B PR 2 r44 matrix (serialized x columns x enclosing shape x kind)', () => {
    const storages = [
        ['array', false],
        ['serialized', true]
    ]
    const columnModes = [
        ['default columns', false],
        ['explicit columns', true]
    ]
    const enclosingShapes = ['plain', 'envelope']
    const kinds = [
        ['table', 'table'],
        ['chart', 'bar']
    ]
    const store = (list, serialized) => (serialized ? JSON.stringify(list) : list)
    const nestedOf = (evidenceRows) => {
        const row = evidenceRows[0]
        const list = row.deal_details ?? row.daily_rows
        return typeof list === 'string' ? JSON.parse(list) : list
    }

    for (const [storageName, serialized] of storages) {
        for (const [columnName, explicit] of columnModes) {
            for (const shape of enclosingShapes) {
                for (const [kindName, kind] of kinds) {
                    it(`${kindName}, ${shape} enclosing, ${storageName}, ${columnName}`, () => {
                        let card
                        let snap
                        let records
                        if (shape === 'plain') {
                            records = [
                                { account_name: 'Example', day: '2026-12-01', amount: 4 },
                                { account_name: 'Example', day: '2026-12-02', amount: 7 }
                            ]
                            const enclosing = {
                                complete: true,
                                account_id: '001000000000001AAA',
                                account_name: 'Example',
                                account_owner: 'Owner A',
                                private_note: 'secret',
                                daily_rows: store(records, serialized)
                            }
                            card = {
                                id: 'daily',
                                kind,
                                rowsPath: 'daily_rows',
                                completePath: 'complete',
                                labelField: 'day',
                                valueField: 'amount',
                                ...(explicit ? { columns: ['day', 'amount'] } : {})
                            }
                            snap = { rows: records, evidenceRows: [enclosing] }
                        } else {
                            records = [
                                { opportunity_name: 'Open renewal', description: 'Routine review', amount: 5 },
                                { opportunity_name: 'Closed renewal', description: 'Open support question', amount: 7 }
                            ]
                            const enclosing = {
                                account_id: '001000000000001AAA',
                                account_name: 'Example',
                                account_owner: 'Owner A',
                                deal_details: store(records, serialized)
                            }
                            card = {
                                id: 'deals',
                                kind,
                                rowsPath: 'deal_details',
                                labelField: 'opportunity_name',
                                valueField: 'amount',
                                ...(explicit ? { columns: ['opportunity_name', 'amount'] } : {})
                            }
                            snap = { rows: records, evidenceRows: [enclosing] }
                        }

                        // Matching enclosing owner keeps the card and its evidence.
                        const ownerA = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
                        expect(ownerA.rows).toEqual(records)
                        expect(ownerA.evidenceRows).toHaveLength(1)
                        expect(nestedOf(ownerA.evidenceRows)).toEqual(records)

                        // Non-matching enclosing owner empties the card and its evidence.
                        const ownerB = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
                        expect(ownerB.rows).toEqual([])
                        expect(ownerB.evidenceRows).toEqual([])

                        // Unrelated facet: tables empty like flat tables, charts ignore it.
                        const unrelated = applyGlobalFilter(card, snap, { query: '', facets: { segment: 'Enterprise' } })
                        if (kind === 'table') {
                            expect(unrelated.rows).toEqual([])
                            expect(unrelated.evidenceRows).toEqual([])
                        } else {
                            expect(unrelated.rows).toEqual(records)
                        }

                        // Hidden fields never match the search.
                        // Plain enclosing rows hide private_note and account_owner. Nested envelope records
                        // show description unless explicit columns leave it out.
                        if (shape === 'plain') {
                            for (const query of ['secret', 'owner a']) {
                                const hidden = applyGlobalFilter(card, snap, { query, facets: {} })
                                expect(hidden.rows).toEqual([])
                                expect(hidden.evidenceRows ?? []).toEqual([])
                            }
                        } else {
                            const described = applyGlobalFilter(card, snap, { query: 'routine', facets: {} })
                            if (explicit && kind === 'table') {
                                expect(described.rows).toEqual([])
                                expect(described.evidenceRows ?? []).toEqual([])
                            } else if (!explicit && kind === 'table') {
                                // A default table shows description, so the text is visible there.
                                expect(described.rows).toEqual([records[0]])
                            } else {
                                // A chart shows only opportunity_name and amount.
                                expect(described.rows).toEqual([])
                                expect(described.evidenceRows ?? []).toEqual([])
                            }
                        }

                        // Visible search narrows displayed rows, and drawer evidence follows the shown records
                        // when the card displays nested envelope records.
                        if (shape === 'plain') {
                            const visible = applyGlobalFilter(card, snap, { query: '2026-12-02', facets: {} })
                            expect(visible.rows).toEqual([records[1]])
                            expect(visible.evidenceRows).toEqual(snap.evidenceRows)
                        } else {
                            // 'open' also appears in the Closed renewal description, which only a default table shows.
                            const descriptionShown = !explicit && kind === 'table'
                            const expectedShown = descriptionShown ? records : [records[0]]
                            const visible = applyGlobalFilter(card, snap, { query: 'open', facets: {} })
                            expect(visible.rows).toEqual(expectedShown)
                            expect(nestedOf(visible.evidenceRows)).toEqual(expectedShown)
                            expect(typeof visible.evidenceRows[0].deal_details).toBe(serialized ? 'string' : 'object')
                            expect(sourceRecords(visible).rows.map((row) => row.opportunity_name)).toEqual(
                                expectedShown.map((row) => row.opportunity_name)
                            )
                        }
                    })
                }
            }
        }
    }
})

describe('Tier B PR 2 r45 regression (Owner facet from enclosing rows of direct-nested envelope rowsPath cards)', () => {
    const opps = [{ opportunity_name: 'Renewal', amount: 5 }]
    const other = { id: 'card-1', kind: 'table', columns: ['account_name', 'account_owner'] }
    const otherSnap = { cardId: 'card-1', rows: [{ account_name: 'Beta', account_owner: 'Owner B' }] }
    const cases = []
    for (const [kindName, kind] of [
        ['table', 'table'],
        ['chart', 'bar']
    ]) {
        for (const path of ['deal_details', 'risk_quarter_payload.inline_rows']) {
            for (const serialized of [false, true]) cases.push([kindName, kind, path, serialized])
        }
    }

    it.each(cases)(
        '%s rowsPath %s (serialized=%s) offers the owner carried only by its enclosing evidence row',
        (_, kind, path, serialized) => {
            const list = serialized ? JSON.stringify(opps) : opps
            const enclosing =
                path === 'deal_details'
                    ? { complete: true, account_name: 'Acme', account_owner: 'Owner A', deal_details: list }
                    : { complete: true, account_name: 'Acme', account_owner: 'Owner A', risk_quarter_payload: { inline_rows: list } }
            const card = { id: 'card-0', kind, rowsPath: path, completePath: 'complete', columns: ['opportunity_name', 'amount'] }
            const facets = detectGlobalFacets([card, other], {
                cards: [{ cardId: 'card-0', rows: opps, evidenceRows: [enclosing] }, otherSnap]
            })
            expect(facets.find((facet) => facet.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])
        }
    )
})

describe('Tier B PR 2 r46 regressions (facet detection follows enclosing-row fallback rules)', () => {
    const other = { id: 'card-1', kind: 'table', columns: ['account_name', 'account_owner'] }
    const otherSnap = { cardId: 'card-1', rows: [{ account_name: 'Beta', account_owner: 'Owner B' }] }
    const kinds = [
        ['table', 'table'],
        ['chart', 'bar']
    ]
    const ownerOptions = (facets) => facets.find((facet) => facet.key === 'owner')?.options ?? []
    const store = (list, serialized) => (serialized ? JSON.stringify(list) : list)

    it.each(kinds.flatMap(([kindName, kind]) => [false, true].map((serialized) => [kindName, kind, serialized])))(
        '%s direct-nested deal_details card (serialized=%s) does not offer an enclosing owner when nested deals carry owner',
        (_, kind, serialized) => {
            const deals = [{ opportunity_name: 'Renewal', owner: 'Deal rep B', amount: 5 }]
            const card = { id: 'card-0', kind, rowsPath: 'deal_details', labelField: 'opportunity_name', valueField: 'amount' }
            const snap = {
                cardId: 'card-0',
                rows: deals,
                evidenceRows: [{ account_name: 'Acme', account_owner: 'Account manager A', deal_details: store(deals, serialized) }]
            }
            const facets = detectGlobalFacets([card, other], { cards: [snap, otherSnap] })
            expect(ownerOptions(facets)).toEqual(['Deal rep B', 'Owner B'])
            expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Deal rep B' } }).rows).toEqual(deals)
        }
    )

    it.each(kinds.flatMap(([kindName, kind]) => [false, true].map((serialized) => [kindName, kind, serialized])))(
        '%s rowsPath summary card (serialized=%s) offers the owner carried only by its enclosing evidence row',
        (_, kind, serialized) => {
            const summary = [{ region: 'EMEA', total: 10 }]
            const card = {
                id: 'card-0',
                kind,
                rowsPath: 'summary_rows',
                completePath: 'complete',
                labelField: 'region',
                valueField: 'total'
            }
            const snap = {
                cardId: 'card-0',
                rows: summary,
                evidenceRows: [
                    {
                        complete: true,
                        account_name: 'Acme',
                        account_owner: 'Owner A',
                        summary_rows: store(summary, serialized),
                        deal_details: store([{ opportunity_name: 'Renewal', amount: 5 }], serialized)
                    }
                ]
            }
            const facets = detectGlobalFacets([card, other], { cards: [snap, otherSnap] })
            expect(ownerOptions(facets)).toEqual(['Owner A', 'Owner B'])
            expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } }).rows).toEqual(summary)
            expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } }).rows).toEqual([])
        }
    )

    it.each(kinds)('%s rowsPath summary card does not offer an enclosing owner when nested records carry owner', (_, kind) => {
        const summary = [{ region: 'EMEA', total: 10 }]
        const card = { id: 'card-0', kind, rowsPath: 'summary_rows', completePath: 'complete', labelField: 'region', valueField: 'total' }
        const snap = {
            cardId: 'card-0',
            rows: summary,
            evidenceRows: [
                {
                    complete: true,
                    account_name: 'Acme',
                    account_owner: 'Account manager A',
                    summary_rows: summary,
                    deal_details: [{ opportunity_name: 'Renewal', amount: 5, owner: 'Deal rep B' }]
                }
            ]
        }
        expect(ownerOptions(detectGlobalFacets([card, other], { cards: [snap, otherSnap] }))).toEqual(['Deal rep B', 'Owner B'])
    })

    it.each(kinds)('%s rowsPath projection does not offer an enclosing owner when projected rows carry owner', (_, kind) => {
        const daily = [{ day: '2026-12-01', amount: 4, owner: 'Deal rep B' }]
        const card = { id: 'card-0', kind, rowsPath: 'daily_rows', completePath: 'complete', labelField: 'day', valueField: 'amount' }
        const snap = {
            cardId: 'card-0',
            rows: daily,
            evidenceRows: [{ complete: true, account_name: 'Acme', account_owner: 'Account manager A', daily_rows: daily }]
        }
        expect(ownerOptions(detectGlobalFacets([card, other], { cards: [snap, otherSnap] }))).toEqual(['Deal rep B', 'Owner B'])
        expect(applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Deal rep B' } }).rows).toEqual(daily)
    })
})

describe('Tier B PR 2 r47 regressions (summary enclosing region ALL, aggregate chart input-only facets)', () => {
    const kinds = [
        ['table', 'table'],
        ['chart', 'bar']
    ]
    const store = (list, serialized) => (serialized ? JSON.stringify(list) : list)

    it.each(kinds.flatMap(([kindName, kind]) => [false, true].map((serialized) => [kindName, kind, serialized])))(
        '%s rowsPath summary (serialized=%s) lets the summary rows decide a Theater the enclosing row carries as ALL',
        (_, kind, serialized) => {
            const summary = [
                { region: 'EMEA', total: 10 },
                { region: 'AMER', total: 5 }
            ]
            const evidenceRows = [
                {
                    complete: true,
                    region: 'ALL',
                    summary_rows: store(summary, serialized),
                    deal_details: store(
                        [
                            { opportunity_name: 'R1', amount: 5 },
                            { opportunity_name: 'R2', amount: 7 }
                        ],
                        serialized
                    )
                }
            ]
            const card = {
                id: 's',
                kind,
                rowsPath: 'summary_rows',
                completePath: 'complete',
                labelField: 'region',
                valueField: 'total'
            }
            const snap = { cardId: 's', rows: summary, evidenceRows }
            expect(detectGlobalFacets([card], { cards: [snap] }).find((facet) => facet.key === 'theater')?.options).toEqual([
                'AMER',
                'EMEA'
            ])
            for (const [theater, kept] of [
                ['EMEA', summary[0]],
                ['AMER', summary[1]]
            ]) {
                const filtered = applyGlobalFilter(card, snap, { query: '', facets: { theater } })
                expect(filtered.rows).toEqual([kept])
                expect(filtered.evidenceRows).toEqual(evidenceRows)
            }
        }
    )

    const inputs = [
        { region: 'EMEA', amount: 100, account_owner: 'Owner A' },
        { region: 'EMEA', amount: 200, account_owner: 'Owner B' },
        { region: 'AMER', amount: 50, account_owner: 'Owner B' }
    ]
    const grouped = [
        { region: 'EMEA', total: 300 },
        { region: 'AMER', total: 50 }
    ]

    it.each(kinds)('%s grouped aggregate keeps only groups with inputs matching an input-only Owner facet', (_, kind) => {
        const card = {
            id: 'a',
            kind,
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM source GROUP BY region',
            columns: ['region', 'total'],
            labelField: 'region',
            valueField: 'total'
        }
        const snap = { rows: grouped, evidenceRows: inputs, source: { groupBy: 'region' } }
        const ownerA = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(ownerA.rows).toEqual([grouped[0]])
        expect(ownerA.evidenceRows).toEqual(inputs.slice(0, 2))
        const ownerB = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
        expect(ownerB.rows).toEqual(grouped)
        expect(ownerB.evidenceRows).toEqual(inputs)
    })

    it.each(kinds)('%s aggregate filters agree between table and chart for facets, search and empty results', (_, kind) => {
        const card = {
            id: 'a',
            kind,
            aggregateSql: 'SELECT region, SUM(amount) AS total FROM source GROUP BY region',
            columns: ['region', 'total'],
            labelField: 'region',
            valueField: 'total'
        }
        const table = { ...card, kind: 'table' }
        const snap = { rows: grouped, evidenceRows: inputs, source: { groupBy: 'region' } }
        for (const state of [
            { query: '', facets: { owner: 'Owner A' } },
            { query: '', facets: { theater: 'AMER' } },
            { query: '', facets: { segment: 'X' } },
            { query: 'amer', facets: {} },
            { query: 'zzz', facets: {} },
            { query: 'owner a', facets: {} },
            { query: 'amer', facets: { owner: 'Owner A' } },
            { query: '', facets: { owner: 'Owner A', theater: 'AMER' } }
        ]) {
            const actual = applyGlobalFilter(card, snap, state)
            const expected = applyGlobalFilter(table, snap, state)
            expect(actual.rows).toEqual(expected.rows)
            expect(actual.evidenceRows).toEqual(expected.evidenceRows)
        }
    })
})

describe('Tier B PR 2 r48 regression (daily-usage projection with an empty deal_details list)', () => {
    const kinds = [
        ['table', 'table'],
        ['chart', 'bar']
    ]
    const daily = [{ day: '2026-12-01', amount: 4 }]
    const enclosing = (owner, account, dealDetails) => {
        const row = {
            complete: true,
            account_id: account,
            account_name: 'Example ' + owner,
            account_owner: owner,
            daily_rows: daily
        }
        if (dealDetails !== undefined) row.deal_details = dealDetails
        return row
    }

    it.each(
        kinds.flatMap(([kindName, kind]) =>
            [undefined, [], '[]'].map((dealDetails) => [kindName, kind, JSON.stringify(dealDetails) ?? 'absent', dealDetails])
        )
    )('%s daily-usage projection (deal_details=%s) follows the enclosing owner', (_, kind, _label, dealDetails) => {
        const card = { id: 'daily', kind, rowsPath: 'daily_rows', completePath: 'complete', labelField: 'day', valueField: 'amount' }
        const env = enclosing('Owner A', '001000000000001AAA', dealDetails)
        const snap = { cardId: 'daily', rows: daily, evidenceRows: [env] }
        const ownerA = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
        expect(ownerA.rows).toEqual(daily)
        expect(ownerA.evidenceRows).toEqual([env])
        const ownerB = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner B' } })
        expect(ownerB.rows).toEqual([])
        expect(ownerB.evidenceRows).toEqual([])

        const other = enclosing('Owner B', '001000000000002AAA', dealDetails)
        const facets = detectGlobalFacets([card], { cards: [{ ...snap, evidenceRows: [env, other] }] })
        expect(facets.find((facet) => facet.key === 'owner')?.options).toEqual(['Owner A', 'Owner B'])
    })

    it('envelope chart whose own nested list is empty still keeps its row under an unrelated facet', () => {
        const card = { id: 'bar2', kind: 'bar', labelField: 'region', valueField: 'total' }
        for (const empty of [[], '[]']) {
            const snap = {
                rows: [{ region: 'EMEA', total: 0, deal_details: empty }],
                evidenceRows: [{ region: 'EMEA', total: 0, deal_details: empty }]
            }
            const filtered = applyGlobalFilter(card, snap, { query: '', facets: { owner: 'Owner A' } })
            expect(filtered.rows).toEqual(snap.rows)
        }
    })
})

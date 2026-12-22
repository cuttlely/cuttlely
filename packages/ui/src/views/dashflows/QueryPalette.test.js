/** @jest-environment jsdom */
/* eslint-disable react/prop-types */
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import QueryPalette, { clearQueryPaletteClientCache } from './QueryPalette'
import StudioLibrary from './StudioLibrary'

jest.mock('./AssistedDashboard', () => ({
    CardSample: ({ card, preview }) => (
        <div data-testid='card-sample'>
            {card.kind}:{preview.count}
        </div>
    )
}))

function makeCatalogItem(overrides = {}) {
    return {
        key: 'analyst:0:pq_revenue_by_region',
        name: 'pq_revenue_by_region',
        title: 'Revenue by region',
        purpose: 'Revenue by region breakdown',
        specialist: 'analyst',
        version: '1',
        hash: 'a'.repeat(64),
        params: [],
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ],
        dataset: false,
        ready: true,
        copies: 1,
        aliasKeys: [],
        ...overrides
    }
}

function makePreviewItem(overrides = {}) {
    return {
        key: 'analyst:0:pq_revenue_by_region',
        name: 'pq_revenue_by_region',
        title: 'Revenue by region',
        purpose: 'Revenue by region breakdown',
        version: '1',
        hash: 'a'.repeat(64),
        params: [],
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ],
        dataset: false,
        status: 'ready',
        preview: {
            count: 4,
            rows: [
                { region: 'North', amount: '120' },
                { region: 'South', amount: '80' }
            ],
            truncated: false,
            observation: '2026-12-20T10:00:00Z'
        },
        ...overrides
    }
}

describe('QueryPalette', () => {
    beforeEach(() => {
        clearQueryPaletteClientCache()
    })

    it('loads catalog from GET .../queries, shows ready first, hides untested behind collapsed disclosure, and checks tile DOM', async () => {
        const readyA = makeCatalogItem({
            key: 'analyst:0:pq_revenue_by_region',
            name: 'pq_revenue_by_region',
            title: 'Revenue by region',
            copies: 2,
            aliasKeys: ['ops:0:pq_revenue_by_region']
        })
        const readyB = makeCatalogItem({
            key: 'analyst:0:pq_active_accounts',
            name: 'pq_active_accounts',
            title: 'Active accounts',
            purpose: 'Active accounts list',
            hash: 'b'.repeat(64),
            columns: [{ name: 'account_name', type: 'text' }]
        })
        const untestedA = makeCatalogItem({
            key: 'analyst:0:pq_untested_one',
            name: 'pq_untested_one',
            title: 'Untested query one',
            purpose: 'Untested query one',
            hash: 'c'.repeat(64),
            columns: [],
            ready: false
        })

        const client = {
            get: jest.fn().mockResolvedValue({
                data: {
                    harness: 'sales-pipeline',
                    total: 3,
                    readyCount: 2,
                    untestedCount: 1,
                    duplicatesRemoved: 1,
                    queries: [readyB, readyA, untestedA]
                }
            }),
            post: jest.fn().mockResolvedValue({
                data: {
                    harness: 'sales-pipeline',
                    total: 3,
                    nextKeys: [],
                    queries: [
                        makePreviewItem({ key: readyA.key }),
                        makePreviewItem({
                            key: readyB.key,
                            name: readyB.name,
                            title: readyB.title,
                            columns: readyB.columns,
                            status: 'failed',
                            preview: undefined,
                            message: 'Timeout'
                        })
                    ]
                }
            })
        }
        const onPlace = jest.fn()
        const onQueriesLoaded = jest.fn()

        const { container } = render(
            <QueryPalette
                client={client}
                harness='sales-pipeline'
                harnesses={[{ name: 'sales-pipeline' }, { name: 'ops' }]}
                locked={true}
                onPlace={onPlace}
                onQueriesLoaded={onQueriesLoaded}
            />
        )

        expect(await screen.findByText('Revenue by region')).toBeTruthy()
        expect(screen.getByText('Active accounts')).toBeTruthy()
        expect(screen.getByText('2 ready · 1 untested')).toBeTruthy()
        expect(screen.getByLabelText('Harness').disabled).toBe(true)

        // GET .../queries called once
        expect(client.get).toHaveBeenCalledWith('/dashflows/sources/sales-pipeline/queries', expect.any(Object))

        // POST .../query-previews called only with ready keys (never untested)
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
        expect(client.post.mock.calls[0][1].keys).toEqual([readyB.key, readyA.key])
        expect(client.post.mock.calls[0][1].keys).not.toContain(untestedA.key)

        // onQueriesLoaded received the full catalog including untested
        expect(onQueriesLoaded).toHaveBeenCalledWith(
            'sales-pipeline',
            expect.arrayContaining([
                expect.objectContaining({ key: readyA.key }),
                expect.objectContaining({ key: readyB.key }),
                expect.objectContaining({ key: untestedA.key })
            ])
        )

        // Live preview rendered for readyA, failed note for readyB
        expect(await screen.findByTestId('card-sample')).toBeTruthy()
        expect(screen.getByText('Preview unavailable')).toBeTruthy()

        // Untested query is hidden behind collapsed disclosure
        expect(screen.queryByText('Untested query one')).toBeNull()
        const toggle = screen.getByRole('button', { name: /^Show untested \(1\)$/i })
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        fireEvent.click(toggle)
        expect(toggle.getAttribute('aria-expanded')).toBe('true')
        expect(screen.getByText('Untested query one')).toBeTruthy()
        expect(screen.getByText(/Test these in Harness configuration → Test pinned queries/i)).toBeTruthy()
        expect(document.body.textContent).not.toMatch(/Query Lab/i)

        // Tile DOM check: no .vs-qp-tile-head flex row; badge inside .vs-qp-tile-meta; title tooltip present
        expect(container.querySelector('.vs-qp-tile-head')).toBeNull()
        const tileMain = screen.getByRole('button', { name: /Add saved query Revenue by region/i })
        expect(tileMain.getAttribute('title')).toContain('Revenue by region')
        expect(tileMain.getAttribute('title')).toContain('Also saved on 1 other specialist')
        const meta = tileMain.querySelector('.vs-qp-tile-meta')
        expect(meta).not.toBeNull()
        expect(meta.querySelector('.vs-qp-badge')).not.toBeNull()
    })

    it('searches deep in a large catalog (>8 items), caps preview batch to 8 keys, and allows drag & click on search match', async () => {
        const items = Array.from({ length: 30 }, (_, idx) =>
            makeCatalogItem({
                key: `analyst:0:pq_item_${String(idx).padStart(2, '0')}`,
                name: `pq_item_${String(idx).padStart(2, '0')}`,
                title: idx === 28 ? 'Deep catalog unicorn metric' : `Metric ${String(idx).padStart(2, '0')}`,
                purpose: idx === 28 ? 'Deep catalog unicorn metric' : `Metric ${String(idx).padStart(2, '0')}`,
                hash: String(idx).padStart(64, '0')
            })
        )

        const client = {
            get: jest.fn().mockResolvedValue({
                data: {
                    harness: 'big-harness',
                    total: items.length,
                    readyCount: items.length,
                    untestedCount: 0,
                    duplicatesRemoved: 0,
                    queries: items
                }
            }),
            post: jest.fn().mockImplementation((_url, body) =>
                Promise.resolve({
                    data: {
                        harness: 'big-harness',
                        total: items.length,
                        nextKeys: [],
                        queries: body.keys.map((k) => makePreviewItem({ key: k }))
                    }
                })
            )
        }
        const onPlace = jest.fn()

        render(<QueryPalette client={client} harness='big-harness' harnesses={[{ name: 'big-harness' }]} onPlace={onPlace} />)

        await screen.findByText('Metric 00')
        // Each preview request carries at most 8 keys
        await waitFor(() => expect(client.post).toHaveBeenCalled())
        for (const call of client.post.mock.calls) {
            expect(call[1].keys.length).toBeLessThanOrEqual(8)
        }

        // Search for item #12 (beyond first 8)
        fireEvent.change(screen.getByLabelText('Find a saved query'), { target: { value: 'unicorn' } })
        expect(await screen.findByText('Deep catalog unicorn metric')).toBeTruthy()
        expect(await screen.findByText('1 of 30 ready')).toBeTruthy()

        // Drag and click placement work on the search result
        const tile = screen.getByRole('button', { name: /Add saved query Deep catalog unicorn metric/i })
        const setData = jest.fn()
        fireEvent.dragStart(tile, { dataTransfer: { setData, effectAllowed: '' } })
        expect(setData).toHaveBeenCalledWith(
            'application/x-dashflow-query',
            JSON.stringify({ harness: 'big-harness', key: 'analyst:0:pq_item_28' })
        )
        fireEvent.click(tile)
        expect(onPlace).toHaveBeenCalledWith(expect.objectContaining({ key: 'analyst:0:pq_item_28' }), expect.anything(), undefined)
    })

    it('falls back to GET .../sources/:name on 404 from GET .../queries', async () => {
        const client = {
            get: jest
                .fn()
                .mockRejectedValueOnce({ response: { status: 404 } })
                .mockResolvedValueOnce({
                    data: {
                        harness: 'legacy-harness',
                        sources: [
                            makeCatalogItem({
                                key: 's1:0:pq_legacy',
                                name: 'pq_legacy',
                                title: 'Legacy query',
                                purpose: 'Legacy query'
                            })
                        ]
                    }
                }),
            post: jest.fn().mockResolvedValue({
                data: {
                    harness: 'legacy-harness',
                    total: 1,
                    nextKeys: [],
                    queries: [makePreviewItem({ key: 's1:0:pq_legacy', title: 'Legacy query' })]
                }
            })
        }

        render(<QueryPalette client={client} harness='legacy-harness' harnesses={[{ name: 'legacy-harness' }]} />)
        expect(await screen.findByText('Legacy query')).toBeTruthy()
        expect(client.get).toHaveBeenCalledWith('/dashflows/sources/legacy-harness/queries', expect.any(Object))
        expect(client.get).toHaveBeenCalledWith('/dashflows/sources/legacy-harness', expect.any(Object))
    })

    it('prompts for missing required params and places after submitting values', async () => {
        const paramItem = makeCatalogItem({
            key: 'analyst:0:pq_region_filter',
            name: 'pq_region_filter',
            title: 'Orders by region',
            purpose: 'Orders by region',
            params: [{ name: 'region', type: 'text', required: true }]
        })
        const client = {
            get: jest.fn().mockResolvedValue({
                data: {
                    harness: 'sales-pipeline',
                    total: 1,
                    readyCount: 1,
                    untestedCount: 0,
                    duplicatesRemoved: 0,
                    queries: [paramItem]
                }
            }),
            post: jest.fn().mockResolvedValueOnce({
                data: {
                    harness: 'sales-pipeline',
                    total: 1,
                    nextKeys: [],
                    queries: [makePreviewItem({ key: paramItem.key, status: 'ready' })]
                }
            })
        }
        const onPlace = jest.fn()

        render(<QueryPalette client={client} harness='sales-pipeline' harnesses={[{ name: 'sales-pipeline' }]} onPlace={onPlace} />)

        expect(await screen.findByText('Needs inputs: region')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: /Add saved query Orders by region/i }))

        const input = await screen.findByLabelText('region')
        fireEvent.change(input, { target: { value: 'EMEA' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        await waitFor(() => expect(onPlace).toHaveBeenCalledTimes(1))
        expect(onPlace.mock.calls[0][2]).toEqual({ region: 'EMEA' })
    })

    it('renders Saved queries palette and Expand toggle inside StudioLibrary when props are provided', async () => {
        const client = {
            get: jest.fn().mockResolvedValue({
                data: { harness: 'ops', total: 0, readyCount: 0, untestedCount: 0, duplicatesRemoved: 0, queries: [] }
            }),
            post: jest.fn()
        }
        const onToggleWide = jest.fn()
        render(
            <StudioLibrary
                onAdd={jest.fn()}
                storageKey='test-favs'
                rail={{ width: 260, wide: false, canExpand: true, onToggleWide }}
                queryPalette={{
                    client,
                    harness: 'ops',
                    harnesses: [{ name: 'ops' }],
                    onPlace: jest.fn()
                }}
            />
        )
        expect(screen.getByRole('region', { name: 'Saved queries' })).toBeTruthy()
        const expandBtn = screen.getByRole('button', { name: 'Expand components panel' })
        expect(expandBtn.getAttribute('aria-pressed')).toBe('false')
        fireEvent.click(expandBtn)
        expect(onToggleWide).toHaveBeenCalledTimes(1)
        await waitFor(() => expect(client.get).toHaveBeenCalledTimes(1))
    })
    it('previews only ready tiles intersecting the scrolling list and fetches off-screen tiles once they scroll into view', async () => {
        const observers = []
        class MockIntersectionObserver {
            constructor(callback, options) {
                this.callback = callback
                this.options = options
                this.targets = []
                observers.push(this)
            }
            observe(el) {
                this.targets.push(el)
            }
            unobserve() {}
            disconnect() {}
            emit(keys, isIntersecting) {
                const entries = this.targets
                    .filter((el) => keys.includes(el.getAttribute('data-qp-key')))
                    .map((el) => ({ target: el, isIntersecting }))
                if (entries.length) this.callback(entries, this)
            }
        }
        const originalIO = window.IntersectionObserver
        window.IntersectionObserver = MockIntersectionObserver
        global.IntersectionObserver = MockIntersectionObserver
        try {
            const items = Array.from({ length: 12 }, (_, idx) =>
                makeCatalogItem({
                    key: `analyst:0:pq_vis_${String(idx).padStart(2, '0')}`,
                    name: `pq_vis_${String(idx).padStart(2, '0')}`,
                    title: `Visible metric ${String(idx).padStart(2, '0')}`,
                    purpose: `Visible metric ${String(idx).padStart(2, '0')}`,
                    hash: String(idx + 1).padStart(64, 'a')
                })
            )
            const client = {
                get: jest.fn().mockResolvedValue({
                    data: { harness: 'vis-harness', total: 12, readyCount: 12, untestedCount: 0, duplicatesRemoved: 0, queries: items }
                }),
                post: jest.fn().mockImplementation((_url, body) =>
                    Promise.resolve({
                        data: {
                            harness: 'vis-harness',
                            total: 12,
                            nextKeys: [],
                            queries: body.keys.map((k) => makePreviewItem({ key: k }))
                        }
                    })
                )
            }

            render(<QueryPalette client={client} harness='vis-harness' harnesses={[{ name: 'vis-harness' }]} onPlace={jest.fn()} />)
            await screen.findByText('Visible metric 00')
            await waitFor(() => expect(observers.some((o) => o.targets.length === 12)).toBe(true))
            const tileObserver = observers.find((o) => o.targets.length === 12)
            expect(tileObserver.options.rootMargin).toBe('0px')
            expect(tileObserver.options.root.classList.contains('vs-qp-list')).toBe(true)

            // Nothing is fetched before visibility is known.
            expect(client.post).not.toHaveBeenCalled()

            const onScreen = items.slice(0, 3).map((i) => i.key)
            await act(async () => {
                tileObserver.emit(onScreen, true)
                tileObserver.emit(
                    items.slice(3).map((i) => i.key),
                    false
                )
            })
            await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
            expect(client.post.mock.calls[0][1].keys).toEqual(onScreen)

            // Give any follow-up batch a chance to run; off-screen keys must stay unfetched.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 50))
            })
            expect(client.post).toHaveBeenCalledTimes(1)

            // Scrolling an off-screen tile into view fetches just that tile.
            await act(async () => {
                tileObserver.emit([items[5].key], true)
            })
            await waitFor(() => expect(client.post).toHaveBeenCalledTimes(2))
            expect(client.post.mock.calls[1][1].keys).toEqual([items[5].key])
        } finally {
            window.IntersectionObserver = originalIO
            global.IntersectionObserver = originalIO
        }
    })
})

it('shows Harness configuration empty state (never Query Lab) and differentiates colliding titles', async () => {
    const dupeA = makeCatalogItem({
        key: 'spec_a:0:pq_orders_a',
        name: 'pq_orders_a',
        title: 'Monthly orders',
        specialist: 'Revenue',
        hash: 'aaaa1111',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'orders', type: 'int8' }
        ]
    })
    const dupeB = makeCatalogItem({
        key: 'spec_b:0:pq_orders_b',
        name: 'pq_orders_b',
        title: 'Monthly orders',
        specialist: 'Support',
        hash: 'bbbb2222',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'orders', type: 'int8' }
        ]
    })
    const client = {
        get: jest.fn().mockResolvedValue({ data: { queries: [dupeA, dupeB], readyCount: 2, untestedCount: 0 } }),
        post: jest.fn().mockResolvedValue({ data: { queries: [] } })
    }
    render(
        <QueryPalette
            harness='sales-pipeline'
            harnesses={[{ name: 'sales-pipeline', label: 'Sales pipeline' }]}
            client={client}
            editing
            onPlace={jest.fn()}
        />
    )
    await waitFor(() => expect(client.get).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: /Add saved query Monthly orders \(Revenue\)/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Add saved query Monthly orders \(Support\)/i })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Query Lab/i)

    // Empty ready + untested state points to Harness configuration
    const clientUntested = {
        get: jest.fn().mockResolvedValue({
            data: {
                queries: [makeCatalogItem({ key: 'spec:0:pq_u', name: 'pq_u', title: 'Pending pin', ready: false, columns: [] })],
                readyCount: 0,
                untestedCount: 1
            }
        }),
        post: jest.fn()
    }
    render(
        <QueryPalette
            harness='untested-only'
            harnesses={[{ name: 'untested-only', label: 'Untested only' }]}
            client={clientUntested}
            editing
            onPlace={jest.fn()}
        />
    )
    expect(await screen.findByText(/Test pinned queries in Harness configuration to use them here/i)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Query Lab/i)
})

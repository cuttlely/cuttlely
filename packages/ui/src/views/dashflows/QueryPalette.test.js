/** @jest-environment jsdom */
/* eslint-disable react/prop-types */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import QueryPalette, { clearQueryPaletteClientCache } from './QueryPalette'
import StudioLibrary from './StudioLibrary'

jest.mock('./AssistedDashboard', () => ({
    CardSample: ({ card, preview }) => (
        <div data-testid='card-sample'>
            {card.kind}:{preview.count}
        </div>
    )
}))

function makeQuery(overrides = {}) {
    return {
        key: 'analyst:0:pq_revenue_by_region',
        name: 'pq_revenue_by_region',
        title: 'Revenue by region',
        purpose: 'Revenue by region',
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

    it('renders tiles with titles and thumbnails, filters via search, and locks harness when cards exist', async () => {
        const client = {
            post: jest.fn().mockResolvedValue({
                data: {
                    harness: 'sales-pipeline',
                    total: 2,
                    nextKeys: [],
                    queries: [
                        makeQuery(),
                        makeQuery({
                            key: 'analyst:0:pq_active_accounts',
                            name: 'pq_active_accounts',
                            title: 'Active accounts',
                            purpose: 'Active accounts',
                            columns: [{ name: 'account_name', type: 'text' }],
                            status: 'failed',
                            preview: undefined
                        })
                    ]
                }
            })
        }
        const onPlace = jest.fn()

        render(
            <QueryPalette
                client={client}
                harness='sales-pipeline'
                harnesses={[{ name: 'sales-pipeline' }, { name: 'ops' }]}
                locked={true}
                onPlace={onPlace}
            />
        )

        expect(await screen.findByText('Revenue by region')).toBeTruthy()
        expect(screen.getByText('Active accounts')).toBeTruthy()
        expect(screen.getByTestId('card-sample').textContent).toBe('donut:4')
        expect(screen.getByText('Preview unavailable')).toBeTruthy()
        expect(screen.getByLabelText('Harness').disabled).toBe(true)

        // Search filters tiles.
        fireEvent.change(screen.getByLabelText('Find a saved query'), { target: { value: 'accounts' } })
        expect(screen.queryByText('Revenue by region')).toBeNull()
        expect(screen.getByText('Active accounts')).toBeTruthy()

        // Clear search and click / Enter places the card.
        fireEvent.change(screen.getByLabelText('Find a saved query'), { target: { value: '' } })
        const tile = screen.getByRole('button', { name: /Add saved query Revenue by region/i })
        fireEvent.keyDown(tile, { key: 'Enter' })
        expect(onPlace).toHaveBeenCalledTimes(1)
        expect(onPlace.mock.calls[0][0].key).toBe('analyst:0:pq_revenue_by_region')

        // Drag start sets application/x-dashflow-query payload.
        const setData = jest.fn()
        fireEvent.dragStart(tile, { dataTransfer: { setData, effectAllowed: '' } })
        expect(setData).toHaveBeenCalledWith(
            'application/x-dashflow-query',
            JSON.stringify({ harness: 'sales-pipeline', key: 'analyst:0:pq_revenue_by_region' })
        )
    })

    it('opens Inputs popover for needs_params queries and submits params before placing', async () => {
        const needsQuery = makeQuery({
            key: 'analyst:0:pq_monthly',
            title: 'Monthly revenue',
            params: [{ name: 'month', type: 'date', required: true }],
            status: 'needs_params',
            missingParams: ['month'],
            preview: undefined
        })
        const readyQuery = {
            ...needsQuery,
            status: 'ready',
            missingParams: undefined,
            preview: { count: 2, rows: [{ region: 'North', amount: '50' }], truncated: false, observation: '2026-12-20T10:00:00Z' }
        }
        const client = {
            post: jest
                .fn()
                .mockResolvedValueOnce({
                    data: { harness: 'sales-pipeline', total: 1, nextKeys: [], queries: [needsQuery] }
                })
                .mockResolvedValueOnce({
                    data: { harness: 'sales-pipeline', total: 1, nextKeys: [], queries: [readyQuery] }
                })
        }
        const onPlace = jest.fn()

        render(<QueryPalette client={client} harness='sales-pipeline' harnesses={[{ name: 'sales-pipeline' }]} onPlace={onPlace} />)

        expect(await screen.findByText('Needs inputs: month')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: /Add saved query Monthly revenue/i }))
        expect(onPlace).not.toHaveBeenCalled()

        const input = screen.getByLabelText('month')
        fireEvent.change(input, { target: { value: '2026-01-01' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))

        await waitFor(() => expect(onPlace).toHaveBeenCalledTimes(1))
        expect(client.post).toHaveBeenLastCalledWith('/dashflows/sources/sales-pipeline/query-previews', {
            keys: ['analyst:0:pq_monthly'],
            params: { 'analyst:0:pq_monthly': { month: '2026-01-01' } }
        })
        expect(onPlace.mock.calls[0][2]).toEqual({ month: '2026-01-01' })

        // Subsequent click on the now-ready tile preserves submitted params.
        fireEvent.click(screen.getByRole('button', { name: /Add saved query Monthly revenue/i }))
        expect(onPlace).toHaveBeenCalledTimes(2)
        expect(onPlace.mock.calls[1][2]).toEqual({ month: '2026-01-01' })
    })

    it('shows empty state when harness has no saved queries and loads more only on demand', async () => {
        const emptyClient = {
            post: jest.fn().mockResolvedValue({
                data: { harness: 'empty-h', total: 0, nextKeys: [], queries: [] }
            })
        }
        const { unmount } = render(<QueryPalette client={emptyClient} harness='empty-h' harnesses={[{ name: 'empty-h' }]} />)
        expect(
            await screen.findByText('No saved queries in this harness yet. Test and publish a PostgreSQL query in this harness first.')
        ).toBeTruthy()
        unmount()

        const pagedClient = {
            post: jest
                .fn()
                .mockResolvedValueOnce({
                    data: {
                        harness: 'big-h',
                        total: 10,
                        nextKeys: ['analyst:0:pq_9', 'analyst:0:pq_10'],
                        queries: [makeQuery({ key: 'analyst:0:pq_1', title: 'Query 1' })]
                    }
                })
                .mockResolvedValueOnce({
                    data: {
                        harness: 'big-h',
                        total: 10,
                        nextKeys: [],
                        queries: [makeQuery({ key: 'analyst:0:pq_9', title: 'Query 9' })]
                    }
                })
        }

        render(<QueryPalette client={pagedClient} harness='big-h' harnesses={[{ name: 'big-h' }]} />)
        expect(await screen.findByText('Query 1')).toBeTruthy()
        expect(pagedClient.post).toHaveBeenCalledTimes(1)

        fireEvent.click(screen.getByRole('button', { name: /Load more/i }))
        expect(await screen.findByText('Query 9')).toBeTruthy()
        expect(pagedClient.post).toHaveBeenCalledTimes(2)
    })

    it('hides Saved queries section in StudioLibrary when queryPalette prop is omitted', () => {
        render(<StudioLibrary onAdd={jest.fn()} storageKey='test-key' disabled={false} />)
        expect(screen.queryByRole('region', { name: 'Saved queries' })).toBeNull()
    })
})

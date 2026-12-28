/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import client from '@/api/client'
import { DashFlowsEnabled } from './index'
import { EXPORT_SNAPSHOT_HELP } from './filterSelections'
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: function Canvas(props) {
        const React = require('react')
        return React.createElement(
            'div',
            null,
            ...(props.nodes || []).map((node) => React.createElement(props.nodeTypes[node.type], { key: node.id, data: node.data }))
        )
    },
    Background: () => null,
    Controls: () => null
}))
const descriptor = {
    id: 'region',
    label: 'Region',
    scope: 'dashboard',
    kind: 'value',
    type: 'text',
    defaultValue: 'EMEA',
    allowedValues: ['EMEA', 'APAC', 'ALL'],
    affectedCardIds: ['a']
}
const card = (id) => ({
    id,
    title: 'Synthetic ' + id.toUpperCase(),
    scope: 'Saved query · Synthetic · region = EMEA, month = 2026-01-01',
    kind: 'table',
    source: 'synthetic',
    hash: 'synthetic-hash',
    columns: ['region', 'total'],
    x: 0,
    y: 0,
    params: {}
})
const snapshotCard = (id, region = 'EMEA') => ({
    cardId: id,
    rows: [{ region, total: '12' }],
    fetchedAt: '2026-12-20T00:00:00Z',
    source: { scope: region === 'EMEA' ? card(id).scope : 'Saved query · Synthetic · Region: ' + region, params: {} }
})
function setup(visual) {
    const record = {
        id: 'synthetic',
        publicationId: 'publication',
        published: true,
        filterDescriptors: [descriptor],
        definition: {
            title: 'Synthetic dashboard',
            harness: 'synthetic',
            intervalSeconds: 0,
            ...(visual ? { layout: 'canvas' } : {}),
            cards: [card('a'), card('b')]
        },
        snapshot: { id: 'snapshot', cards: [snapshotCard('a'), snapshotCard('b')] }
    }
    const waiting = []
    client.get = jest.fn(async (url) => ({ data: url.endsWith('/export') ? new Blob(['region,total\nEMEA,12']) : record }))
    client.post = jest.fn((url, body) => new Promise((resolve, reject) => waiting.push({ url, body, resolve, reject })))
    const store = createStore(() => ({ auth: { user: { id: 'synthetic-reader', activeWorkspaceId: 'synthetic-team' } } }))
    render(
        <Provider store={store}>
            <MemoryRouter initialEntries={['/dashboards/synthetic']}>
                <Routes>
                    <Route path='/dashboards/:id' element={<DashFlowsEnabled published visual={visual} />} />
                </Routes>
            </MemoryRouter>
        </Provider>
    )
    const article = (id) =>
        [...document.querySelectorAll('article')].find((el) => el.querySelector('h3')?.textContent === 'Synthetic ' + id.toUpperCase())
    const reply = async (index, region, status = 'ok', cached = false) =>
        act(async () =>
            waiting[index].resolve({
                data: {
                    publication: 'publication',
                    generation: waiting[index].body.generation,
                    cards: [
                        {
                            cardId: 'a',
                            status,
                            cached,
                            queriedAt: '2026-12-21T12:00:00Z',
                            effective: [{ filterId: 'region', label: 'Region', display: region, origin: 'dashboard' }],
                            ...(status === 'ok' || status === 'empty'
                                ? { result: { ...snapshotCard('a', region), ...(status === 'empty' ? { rows: [] } : {}) } }
                                : {})
                        }
                    ]
                }
            })
        )
    return { waiting, article, reply }
}
beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:synthetic')
    URL.revokeObjectURL = jest.fn()
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())
describe.each([false, true])('displayed card actions (visual=%s)', (visual) => {
    test('export, filtered evidence, prior labels, reset and publication replacement follow the displayed generation', async () => {
        const { waiting, article, reply } = setup(visual)
        await screen.findByRole('heading', { name: 'Synthetic A' })
        const exportButton = () => within(article('a')).getByRole('button', { name: 'Export card CSV' })
        await waitFor(() => expect(exportButton().disabled).toBe(false))
        fireEvent.click(exportButton())
        await waitFor(() =>
            expect(client.get).toHaveBeenCalledWith(
                '/dashflows/synthetic/cards/a/export',
                expect.objectContaining({ params: expect.objectContaining({ snapshot: 'snapshot' }) })
            )
        )
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        expect(exportButton().disabled).toBe(true)
        expect(exportButton().title).toBe(EXPORT_SNAPSHOT_HELP)
        expect(document.getElementById(exportButton().getAttribute('aria-describedby')).textContent).toBe(EXPORT_SNAPSHOT_HELP)
        expect(article('a').textContent).toContain('Showing previous selection: Region: EMEA')
        expect(within(article('b')).getByRole('button', { name: 'Export card CSV' }).disabled).toBe(false)
        await waitFor(() => expect(waiting).toHaveLength(1))
        await reply(0, 'APAC')
        expect(article('a').textContent).toContain('APAC')
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        expect(await screen.findByText('Filtered view · not saved')).toBeTruthy()
        const evidence = document.querySelector('.df-evidence-panel')
        expect(evidence.textContent).toContain('Saved query · Synthetic · Region: APAC')
        expect(evidence.textContent).not.toContain('EMEA')
        expect(evidence.textContent).not.toContain('month')
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '2' } })
        await waitFor(() => expect(waiting).toHaveLength(2))
        expect(article('a').textContent).toContain('Showing previous selection: Region: APAC')
        await reply(1, 'ALL', 'ok', true)
        await waitFor(() => expect(document.querySelector('.df-evidence-panel')).toBeNull())
        expect(article('a').textContent).toContain('Cached · queried')
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Reset filters', hidden: true }))
        await waitFor(() => expect(document.querySelector('.df-evidence-panel')).toBeNull())
        expect(exportButton().disabled).toBe(false)
        expect(waiting).toHaveLength(2)
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        await waitFor(() => expect(waiting).toHaveLength(3))
        await reply(2, 'APAC')
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Refresh data', hidden: true }))
        await waitFor(() => expect(waiting).toHaveLength(4))
        await act(async () =>
            waiting[3].reject({ response: { status: 409, data: { message: 'This dashboard was republished. Reload it.' } } })
        )
        await waitFor(() => expect(document.querySelector('.df-evidence-panel')).toBeNull())
        expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
        expect(article('a').textContent).toContain('APAC')
    })
    test('empty, failed and unavailable states never offer a snapshot export beside filtered rows', async () => {
        const { waiting, article, reply } = setup(visual)
        await screen.findByRole('heading', { name: 'Synthetic A' })
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        await waitFor(() => expect(waiting).toHaveLength(1))
        await reply(0, 'APAC', 'empty')
        expect(article('a').textContent).toContain('No rows for Region: APAC')
        expect(within(article('a')).getByRole('button', { name: 'Export card CSV' }).disabled).toBe(true)
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '2' } })
        await waitFor(() => expect(waiting).toHaveLength(2))
        await reply(1, 'ALL', 'failed')
        expect(article('a').textContent).toContain('Previous selection: Region: APAC')
        expect(article('a').textContent).toContain('Could not update for Region: ALL')
        expect(within(article('a')).getByRole('button', { name: 'Export card CSV' }).disabled).toBe(true)
        fireEvent.click(within(article('a')).getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(waiting).toHaveLength(3))
        await reply(2, 'ALL', 'unavailable')
        expect(article('a').textContent).toContain('This card cannot be filtered right now.')
        expect(article('a').textContent).toContain('Published default')
        expect(within(article('a')).getByRole('button', { name: 'Export card CSV' }).disabled).toBe(true)
    })
})

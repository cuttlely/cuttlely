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
const range = {
    id: 'dates',
    label: 'Dates',
    scope: 'dashboard',
    affectedCardIds: ['a'],
    kind: 'date-range',
    type: 'date',
    defaultValue: { start: '2026-01-01', end: '2026-12-31' },
    range: { start: {}, end: {} }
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
function setup(visual, descriptors = [descriptor]) {
    const record = {
        id: 'synthetic',
        publicationId: 'publication',
        published: true,
        filterDescriptors: descriptors,
        definition: {
            title: 'Synthetic dashboard',
            harness: 'synthetic',
            intervalSeconds: 0,
            ...(visual ? { layout: 'canvas' } : {}),
            cards: [card('a'), card('b')]
        },
        snapshot: {
            id: 'snapshot',
            cards: [snapshotCard('a', String(descriptors.find((d) => d.id === 'region')?.defaultValue || 'EMEA')), snapshotCard('b')]
        }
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
afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
})
describe.each([false, true])('displayed card actions (visual=%s)', (visual) => {
    test('unavailable then loading and failed keeps published labels on cards and evidence', async () => {
        const { waiting, article, reply } = setup(visual)
        await screen.findByRole('heading', { name: 'Synthetic A' })
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '2' } })
        await waitFor(() => expect(waiting).toHaveLength(1))
        await reply(0, 'ALL', 'unavailable')
        expect(within(article('a')).getByRole('cell', { name: 'EMEA' })).toBeTruthy()
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        const assertDisplayed = (prefix) => {
            for (const element of [article('a'), document.querySelector('.df-evidence-panel')]) {
                expect(element.textContent).toContain(prefix + 'Region: EMEA')
                expect(element.textContent).not.toContain(prefix + 'Region: ALL')
                expect(within(element).getByRole('cell', { name: 'EMEA', hidden: true })).toBeTruthy()
            }
        }
        assertDisplayed('Showing previous selection: ')
        await waitFor(() => expect(waiting).toHaveLength(2))
        await act(async () => waiting[1].reject(Error('Synthetic failure')))
        assertDisplayed('Previous selection: ')
        expect(article('a').textContent).toContain('Could not update for Region: APAC')
    })
    test('a first selection rejected by republish keeps only published default chips', async () => {
        const { waiting, article } = setup(visual)
        await screen.findByRole('heading', { name: 'Synthetic A' })
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        await waitFor(() => expect(waiting).toHaveLength(1))
        await act(async () =>
            waiting[0].reject({ response: { status: 409, data: { message: 'This dashboard was republished. Reload it.' } } })
        )
        expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
        expect(article('a').textContent).toContain('Region: EMEA · default')
        expect(article('a').textContent).not.toContain('Region: APAC')
        expect(article('a').textContent).toContain('Published ')
        expect(within(article('a')).getByRole('cell', { name: 'EMEA' })).toBeTruthy()
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        const evidence = document.querySelector('.df-evidence-panel')
        expect(evidence.textContent).not.toContain('APAC')
        expect(within(evidence).getByRole('cell', { name: 'EMEA', hidden: true })).toBeTruthy()
    })
    test.each(['text', 'numeric'].flatMap((type) => [false, true].map((sent) => [type, sent])))(
        'clearing a free %s input preserves its submitted request (sent=%s)',
        async (type, sent) => {
            const free = { ...descriptor, type, allowedValues: undefined, defaultValue: type === 'text' ? 'EMEA' : '12' }
            const submitted = type === 'text' ? 'APAC' : '24'
            const { waiting, article, reply } = setup(visual, [free, range])
            await screen.findByRole('heading', { name: 'Synthetic A' })
            jest.useFakeTimers()
            const input = screen.getByLabelText(new RegExp('Region \\(' + type + '\\)'))
            fireEvent.change(input, { target: { value: submitted } })
            if (sent) await act(async () => jest.advanceTimersByTime(400))
            fireEvent.change(input, { target: { value: '' } })
            expect(screen.getByRole('button', { name: 'Apply' }).disabled).toBe(true)
            expect(screen.getByText('Choose a value.')).toBeTruthy()
            expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
            expect(article('a').textContent).toContain('Showing previous selection: Region: ' + free.defaultValue)
            expect(article('a').textContent).toContain('Updating for Region: ' + submitted)
            if (!sent) await act(async () => jest.advanceTimersByTime(400))
            expect(waiting).toHaveLength(1)
            expect(waiting[0].body.selections).toEqual({ region: submitted })
            expect(client.post.mock.calls[0][2].signal.aborted).toBe(false)
            await reply(0, submitted)
            expect(article('a').textContent).toContain('Region: ' + submitted + ' · dashboard')
            expect(within(article('a')).getByRole('cell', { name: submitted })).toBeTruthy()
            expect(input.value).toBe('')
            fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
            const evidence = document.querySelector('.df-evidence-panel')
            expect(evidence.textContent).toContain('Region: ' + submitted + ' · dashboard')
            expect(within(evidence).getByRole('cell', { name: submitted, hidden: true })).toBeTruthy()
            fireEvent.click(screen.getByRole('button', { name: 'Cancel', hidden: true }))
            expect(input.value).toBe(submitted)
            expect(client.post).toHaveBeenCalledTimes(1)
        }
    )
    test('an unapplied range and Cancel preserve previous labels, dimming and disabled export during a value request', async () => {
        const { waiting, article, reply } = setup(visual, [descriptor, range])
        await screen.findByRole('heading', { name: 'Synthetic A' })
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        await waitFor(() => expect(waiting).toHaveLength(1))
        fireEvent.change(screen.getByLabelText(/From \(date\)/), { target: { value: '' } })
        const assertUpdating = () => {
            expect(article('a').textContent).toContain('Showing previous selection: Region: EMEA')
            expect(article('a').textContent).toContain('Updating for Region: APAC')
            expect(article('a').textContent).not.toContain('Not set')
            expect(article('a').classList.contains('df-filter-loading')).toBe(true)
            expect(within(article('a')).getByRole('button', { name: 'Export card CSV' }).disabled).toBe(true)
        }
        assertUpdating()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        assertUpdating()
        expect(screen.getByLabelText(/From \(date\)/).value).toBe('2026-01-01')
        expect(screen.getByLabelText(/Region \(text\)/).value).toBe('1')
        expect(client.post).toHaveBeenCalledTimes(1)
        expect(client.post.mock.calls[0][2].signal.aborted).toBe(false)
        await reply(0, 'APAC')
        expect(article('a').textContent).not.toContain('Showing previous selection')
        expect(article('a').textContent).toContain('Region: APAC')
        expect(article('a').classList.contains('df-filter-loading')).toBe(false)
    })
    test('a second manual Apply closes the evidence panel for the previous result', async () => {
        const { waiting, article, reply } = setup(visual, [range])
        await screen.findByRole('heading', { name: 'Synthetic A' })
        fireEvent.change(screen.getByLabelText(/From \(date\)/), { target: { value: '2026-10-01' } })
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
        await waitFor(() => expect(waiting).toHaveLength(1))
        await reply(0, 'first')
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        expect(document.querySelector('.df-evidence-panel')).toBeTruthy()
        fireEvent.change(screen.getByLabelText(/From \(date\)/), { target: { value: '2026-11-01' } })
        fireEvent.click(screen.getByRole('button', { name: 'Apply', hidden: true }))
        await waitFor(() => expect(waiting).toHaveLength(2))
        await reply(1, 'second')
        await waitFor(() => expect(document.querySelector('.df-evidence-panel')).toBeNull())
        expect(waiting[1].body.generation).toBeGreaterThan(waiting[0].body.generation)
        fireEvent.click(within(article('a')).getByRole('button', { name: /Inspect evidence/ }))
        expect(document.querySelector('.df-evidence-panel').textContent).toContain('Region: second')
        expect(document.querySelector('.df-evidence-panel').textContent).not.toContain('Region: first')
    })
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

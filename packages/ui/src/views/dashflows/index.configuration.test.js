/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen, waitFor, within, act } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { MemoryRouter, Routes, Route, useParams, useLocation } from 'react-router-dom'
import client from '@/api/client'
import { DashFlowsEnabled } from './index'
import VisualStudio from './VisualStudio'
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
const mockHasPermission = jest.fn(() => true)
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: (...args) => mockHasPermission(...args) }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: (props) => (
        <div>
            {(props.nodes || []).map((node) => (
                <div key={node.id}>
                    <button onClick={(e) => (node.data.edit ? node.data.edit(node.data.card) : props.onNodeClick?.(e, node))}>
                        Inspect {node.id}
                    </button>
                    {node.data.unapplied && <span>Unapplied changes</span>}
                </div>
            ))}
        </div>
    ),
    Background: () => null,
    Controls: () => null
}))
const source = {
    key: 'synthetic:0:query',
    hash: 'a',
    name: 'pq_synthetic',
    displayName: 'Synthetic source',
    specialist: 'Synthetic analyst',
    columns: [
        { name: 'region', type: 'text' },
        { name: 'amount', type: 'numeric' },
        { name: 'total', type: 'numeric' }
    ],
    params: [
        { name: 'region', type: 'text', allowedValues: ['EMEA', 'APAC'] },
        { name: 'limit', type: 'int8' },
        { name: 'amount', type: 'numeric' },
        { name: 'active', type: 'bool' }
    ]
}
const savedCard = {
    id: 'summary',
    kind: 'bar',
    title: 'Synthetic summary',
    scope: 'Synthetic scope',
    source: source.key,
    hash: 'a',
    valueField: 'amount',
    labelField: 'region',
    params: { region: 'EMEA', limit: '9223372036854775807', amount: '0.10000000000000000001', active: false },
    drilldown: { cardId: 'detail', matchField: 'region', detailField: 'region' },
    x: 0,
    y: 0
}
const makeRecord = (card) => ({
    id: 'synthetic',
    revision: 1,
    definition: {
        title: 'Synthetic dashboard',
        harness: 'synthetic',
        intervalSeconds: 0,
        cards: [card, { ...card, id: 'detail', kind: 'table', drilldown: undefined }]
    },
    snapshot: { refreshedAt: '2026-01-01', cards: [] }
})
function setup(card = savedCard, metadata = [source]) {
    const record = makeRecord(card)
    client.get = jest.fn(async (url) => ({
        data:
            url === '/dashflows'
                ? [record]
                : url === '/dashflows/sources'
                ? [{ name: 'synthetic' }]
                : url.endsWith('/queries')
                ? { queries: metadata }
                : url.startsWith('/dashflows/sources/')
                ? { sources: metadata }
                : record
    }))
    client.post = jest.fn(async (url) => ({
        data: url === '/dashflows/validate-card' ? { problems: [], warnings: [], outputColumns: metadata[0].columns } : {}
    }))
    client.put = jest.fn(async (_url, { definition }) => ({ data: { ...record, revision: 2, definition } }))
    return record
}
function ClassicRoute() {
    const { id } = useParams()
    return <DashFlowsEnabled key={id || 'new'} />
}
function RouteLocation() {
    const location = useLocation()
    return <output data-testid='route-location'>{JSON.stringify(location)}</output>
}
function classic(initial = '/dashflows/synthetic') {
    const store = createStore(() => ({
        auth: { isAuthenticated: true, user: { id: 'synthetic-author', activeWorkspaceId: 'synthetic-workspace' } }
    }))
    return render(
        <Provider store={store}>
            <MemoryRouter initialEntries={[initial]}>
                <RouteLocation />
                <Routes>
                    <Route path='/dashflows' element={<ClassicRoute />} />
                    <Route path='/dashflows/:id' element={<ClassicRoute />} />
                </Routes>
            </MemoryRouter>
        </Provider>
    )
}
beforeEach(() => {
    mockHasPermission.mockImplementation(() => true)
    window.localStorage.clear()
    window.sessionStorage.clear()
})
it('configures and reopens a Classic bar without JSON, retaining exact parameters and drilldown', async () => {
    setup()
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit canvas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect summary' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Advanced').closest('details').open).toBe(false)
    fireEvent.change(dialog.getByLabelText('Value field'), { target: { value: 'total' } })
    fireEvent.change(dialog.getByLabelText(/active \(bool\)/), { target: { value: '0' } })
    const apply = dialog.getByRole('button', { name: 'Apply filters & settings' })
    await waitFor(() => expect(apply.disabled).toBe(false))
    fireEvent.click(apply)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(client.put).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    const reopened = within(screen.getByRole('dialog'))
    expect(reopened.getByLabelText('Value field').value).toBe('total')
    expect(reopened.getByLabelText(/limit \(int8\)/).value).toBe('9223372036854775807')
    const checked = client.post.mock.calls.filter(([url]) => url.endsWith('validate-card')).at(-1)[1].card
    expect(checked).toMatchObject({ ...savedCard, valueField: 'total', params: { ...savedCard.params, active: true } })
    expect(checked.drilldown).toEqual(savedCard.drilldown)
    fireEvent.click(reopened.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
    expect(client.put.mock.calls[0][1].definition.cards[0]).toMatchObject({
        ...savedCard,
        valueField: 'total',
        params: { ...savedCard.params, active: true }
    })
})
it('keeps Classic nested fields editable with Advanced open and cancels cleanly', async () => {
    const card = { ...savedCard, rowsPath: 'payload.rows', completePath: 'payload.complete' }
    setup(card, [{ ...source, columns: [{ name: 'payload', type: 'jsonb' }] }])
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit canvas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect summary' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('Advanced').closest('details').open).toBe(true)
    fireEvent.change(dialog.getByLabelText('Field inside nested rows · Value field'), { target: { value: 'total' } })
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Apply filters & settings' }).disabled).toBe(false))
    fireEvent.click(dialog.getByRole('button', { name: 'Apply filters & settings' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    expect(screen.getByLabelText('Field inside nested rows · Value field').value).toBe('total')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(client.put).not.toHaveBeenCalled()
})
it('shows staged inspector problems, discards locally, and clears pending data on Escape', async () => {
    const record = setup()
    client.post.mockResolvedValue({ data: { problems: [{ field: 'params.region', message: 'Region is required.' }], warnings: [] } })
    render(
        <VisualStudio
            client={client}
            initial={record}
            definition={record.definition}
            sources={[{ name: 'synthetic' }]}
            Card={() => null}
            user='synthetic-author'
            workspaceId='synthetic-workspace'
            dashboards={[record]}
        />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    fireEvent.click(screen.getByRole('button', { name: 'Data' }))
    fireEvent.change(screen.getByLabelText('Value field'), { target: { value: 'total' } })
    await screen.findByText('Not applied yet. Complete the marked fields.')
    expect(screen.getByText('Unapplied changes')).toBeTruthy()
    expect(screen.getAllByText('Region is required.').length).toBeGreaterThan(0)
    expect(client.put).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(screen.getByLabelText('Value field').value).toBe('amount')
    fireEvent.change(screen.getByLabelText('Value field'), { target: { value: 'total' } })
    fireEvent.keyDown(screen.getByLabelText('Value field'), { key: 'Escape' })
    expect(screen.queryByText('Unapplied changes')).toBeNull()
    await act(async () => {})
    expect(client.put).not.toHaveBeenCalled()
})

it('stages a required source parameter in the rendered inspector before a single autosave', async () => {
    jest.useFakeTimers()
    try {
        const next = {
            ...source,
            key: 'synthetic:0:next',
            hash: 'b',
            displayName: 'Next synthetic source',
            params: [{ name: 'region', type: 'text', required: true }]
        }
        const record = setup({ ...savedCard, params: {} }, [source, next])
        client.post.mockImplementation(async (_url, { card }) => ({
            data: { problems: card.params.region ? [] : [{ field: 'params.region', message: 'Region is required.' }], warnings: [] }
        }))
        render(
            <VisualStudio
                client={client}
                initial={record}
                definition={record.definition}
                sources={[{ name: 'synthetic' }]}
                Card={() => null}
                user='synthetic-author'
                workspaceId='synthetic-workspace'
                dashboards={[record]}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
        fireEvent.click(screen.getByRole('button', { name: 'Data' }))
        await act(async () => {})
        fireEvent.focus(screen.getByRole('combobox', { name: 'Dataset' }))
        fireEvent.click(screen.getByRole('option', { name: /Next synthetic source/ }))
        await act(async () => {
            jest.advanceTimersByTime(400)
        })
        expect(client.post).toHaveBeenCalledTimes(1)
        expect(screen.getByText('Not applied yet. Complete the marked fields.')).toBeTruthy()
        expect(screen.getByText('Unapplied changes')).toBeTruthy()
        expect(screen.getByText(/Cleared because the new source/)).toBeTruthy()
        await act(async () => {
            jest.advanceTimersByTime(2000)
        })
        expect(client.put).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'Inspect detail' }))
        fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
        fireEvent.click(screen.getByRole('button', { name: 'Data' }))
        expect(screen.getByLabelText(/region \(text\)/).value).toBe('')
        fireEvent.change(screen.getByLabelText(/region \(text\)/), { target: { value: 'EMEA' } })
        await act(async () => {
            jest.advanceTimersByTime(400)
        })
        expect(screen.queryByText('Unapplied changes')).toBeNull()
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(client.put).toHaveBeenCalledTimes(1)
        expect(client.put.mock.calls[0][1].definition.cards[0]).toMatchObject({ source: next.key, hash: 'b', params: { region: 'EMEA' } })
        expect(client.put.mock.calls[0][1].definition.cards[0].drilldown).toBeUndefined()
    } finally {
        jest.useRealTimers()
    }
})

it('keeps Escape inside non-inspector inputs from resetting the studio or wiping a typed question', async () => {
    const record = setup()
    render(
        <VisualStudio
            client={client}
            initial={record}
            definition={record.definition}
            sources={[{ name: 'synthetic' }]}
            Card={() => null}
            user='synthetic-author'
            workspaceId='synthetic-workspace'
            dashboards={[record]}
        />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    const promptInput = screen.getByLabelText('Ask Grasp')
    fireEvent.change(promptInput, { target: { value: 'Show revenue by quarter' } })
    fireEvent.keyDown(promptInput, { key: 'Escape' })
    expect(promptInput.value).toBe('Show revenue by quarter')
    expect(screen.getByText('Edit element')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('Edit element')).toBeNull()
})

it('loads private-upload metadata in Visual Studio so SourcePicker and FieldSelect show upload columns', async () => {
    const uploadSource = {
        key: 'upload:synthetic',
        hash: 'u1',
        name: 'Quarterly upload',
        displayName: 'Quarterly upload',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' },
            { name: 'margin', type: 'numeric' }
        ],
        params: []
    }
    const uploadCard = {
        ...savedCard,
        source: 'upload:synthetic',
        hash: 'u1',
        params: {},
        drilldown: undefined
    }
    const uploadRecord = {
        id: 'upload-dash',
        revision: 1,
        definition: {
            title: 'Uploaded dashboard',
            harness: 'upload:synthetic',
            intervalSeconds: 0,
            cards: [uploadCard]
        },
        snapshot: { refreshedAt: '2026-01-01', cards: [] }
    }
    client.get = jest.fn(async (url) => ({
        data: url === '/dashflows/sources/upload%3Asynthetic' ? { harness: 'upload:synthetic', sources: [uploadSource] } : {}
    }))
    client.post = jest.fn(async () => ({ data: { problems: [], warnings: [], outputColumns: uploadSource.columns } }))
    client.put = jest.fn(async (_url, { definition }) => ({ data: { ...uploadRecord, revision: 2, definition } }))
    render(
        <VisualStudio
            client={client}
            initial={uploadRecord}
            definition={uploadRecord.definition}
            sources={[]}
            Card={() => null}
            user='synthetic-author'
            workspaceId='synthetic-workspace'
            dashboards={[uploadRecord]}
        />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    fireEvent.click(screen.getByRole('button', { name: 'Data' }))
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/dashflows/sources/upload%3Asynthetic'))
    await waitFor(() => expect(within(screen.getByLabelText('Value field')).getByRole('option', { name: /margin/i })).toBeTruthy())
    expect(screen.queryByText('Current source is no longer available')).toBeNull()
})
it('names the missing title in the Classic Add card dialog instead of the generic shape error', async () => {
    const uploadSource = {
        key: 'upload:synthetic',
        hash: 'u1',
        name: 'Quarterly upload',
        displayName: 'Quarterly upload',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ],
        params: []
    }
    const uploadRecord = {
        id: 'upload-dash',
        revision: 1,
        definition: {
            title: 'Uploaded dashboard',
            harness: 'upload:synthetic',
            intervalSeconds: 0,
            cards: [{ ...savedCard, source: 'upload:synthetic', hash: 'u1', params: {}, drilldown: undefined }]
        },
        snapshot: { refreshedAt: '2026-01-01', cards: [] }
    }
    client.get = jest.fn(async (url) => ({
        data:
            url === '/dashflows'
                ? [uploadRecord]
                : url === '/dashflows/sources'
                ? []
                : url.startsWith('/dashflows/sources/')
                ? { harness: 'upload:synthetic', sources: [uploadSource] }
                : uploadRecord
    }))
    // Mirror the server: an empty title fails the shape check with a message that never mentions the title.
    client.post = jest.fn(async (url, body) => {
        if (url !== '/dashflows/validate-card') return { data: {} }
        if (!String(body.card.title || '').trim()) {
            const failure = new Error('Request failed')
            failure.response = { data: { message: 'Each card needs a tested source, scope and valid canvas position.' } }
            throw failure
        }
        return { data: { problems: [], warnings: [], outputColumns: uploadSource.columns } }
    })
    client.put = jest.fn()
    render(
        <Provider
            store={createStore(() => ({
                auth: { isAuthenticated: true, user: { id: 'synthetic-author', activeWorkspaceId: 'synthetic-workspace' } }
            }))}
        >
            <MemoryRouter initialEntries={['/dashflows/upload-dash']}>
                <Routes>
                    <Route path='/dashflows/:id' element={<DashFlowsEnabled />} />
                </Routes>
            </MemoryRouter>
        </Provider>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Edit canvas' }))
    const bar = await screen.findByRole('button', { name: /Bar chart/ })
    await waitFor(() => expect(bar.disabled).toBe(false))
    fireEvent.click(bar)
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByLabelText('Card title').value).toBe('')
    await dialog.findByText('Enter a card title.')
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600))
    })
    expect(dialog.queryByText('Each card needs a tested source, scope and valid canvas position.')).toBeNull()
    expect(dialog.getByRole('button', { name: 'Add to canvas' }).disabled).toBe(true)
    expect(client.post.mock.calls.filter(([url]) => url === '/dashflows/validate-card')).toHaveLength(0)
    fireEvent.change(dialog.getByLabelText('Card title'), { target: { value: 'Quarterly totals' } })
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Add to canvas' }).disabled).toBe(false))
    expect(dialog.queryByText('Enter a card title.')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('Classic sharing sends opted-in filters and freshness and supports cancelling without a write', async () => {
    const record = setup()
    record.definition.filters = [
        { id: 'region', label: 'Region', scope: 'dashboard', control: 'value', targets: [{ cardId: 'summary', param: 'region' }] }
    ]
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish & share' }))
    fireEvent.click(screen.getByLabelText('Let readers change filters'))
    fireEvent.change(screen.getByLabelText('Reuse queried data for'), { target: { value: '21600' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(client.post).not.toHaveBeenCalledWith('/dashflows/synthetic/publish', expect.anything())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Publish & share' }))
    fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot & copy link' }))
    await waitFor(() =>
        expect(client.post).toHaveBeenCalledWith(
            '/dashflows/synthetic/publish',
            expect.objectContaining({ interactive: { filters: ['region'], freshnessSeconds: 21600 } })
        )
    )
})

it('Classic sharing removes deleted filter IDs from the checklist and the publication request', async () => {
    const record = setup()
    record.published = true
    record.definition.filters = [
        { id: 'region', label: 'Region', scope: 'dashboard', control: 'value', targets: [{ cardId: 'summary', param: 'region' }] }
    ]
    record.publicationInteractive = { filters: ['region', 'deleted-filter'], freshnessSeconds: 3600 }
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish & share' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByLabelText('Let readers change filters').checked).toBe(true)
    expect(dialog.getByLabelText('Region').checked).toBe(true)
    expect(dialog.queryByLabelText('deleted-filter')).toBeNull()
    expect(dialog.getAllByRole('checkbox')).toHaveLength(2)
    fireEvent.click(dialog.getByRole('button', { name: 'Publish snapshot & copy link' }))
    await waitFor(() =>
        expect(client.post).toHaveBeenCalledWith(
            '/dashflows/synthetic/publish',
            expect.objectContaining({ interactive: { filters: ['region'], freshnessSeconds: 3600 } })
        )
    )
})

it('Classic sharing can opt out after every selected filter is deleted without reloading', async () => {
    const record = setup()
    record.published = true
    record.definition.filters = []
    record.publicationInteractive = { filters: ['deleted-filter'], freshnessSeconds: 300 }
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Publish & share' }))
    const dialog = within(screen.getByRole('dialog'))
    const optIn = dialog.getByLabelText('Let readers change filters')
    const publish = dialog.getByRole('button', { name: 'Publish snapshot & copy link' })
    expect(optIn.checked).toBe(true)
    expect(optIn.disabled).toBe(false)
    expect(publish.disabled).toBe(true)
    expect(dialog.queryByLabelText('deleted-filter')).toBeNull()
    const reads = client.get.mock.calls.length
    fireEvent.click(optIn)
    expect(optIn.checked).toBe(false)
    expect(publish.disabled).toBe(false)
    fireEvent.click(publish)
    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/dashflows/synthetic/publish', { revision: 1, public: false }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(client.get).toHaveBeenCalledTimes(reads)
})

async function openClassicCard() {
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit canvas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Inspect summary' }))
    return within(screen.getByRole('dialog', { name: 'Card settings' }))
}

it('titles the Classic card dialog Card settings', async () => {
    setup()
    const dialog = await openClassicCard()
    expect(dialog.getByRole('heading', { name: 'Card settings' }).id).toBe('df-card-settings-title')
    expect(dialog.getByText('Bar chart · Synthetic summary')).toBeTruthy()
    expect(dialog.getByLabelText('Note for readers (optional)')).toBeTruthy()
    expect(dialog.getByLabelText('What this card covers').value).toBe(savedCard.scope)
    expect(dialog.getByText('How this card is drawn.')).toBeTruthy()
    expect(dialog.queryByLabelText('Visualization')).toBeNull()
    expect(dialog.queryByLabelText('Business view')).toBeNull()
})

it('adding a Goal gauge shows Chart type Goal gauge', async () => {
    setup()
    classic()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit canvas' }))
    const goal = await screen.findByRole('button', { name: 'Goal gauge' })
    await waitFor(() => expect(goal.disabled).toBe(false))
    fireEvent.click(goal)
    fireEvent.click(screen.getByRole('button', { name: 'Set up manually' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Card settings' }))
    const type = dialog.getByRole('combobox', { name: 'Chart type' })
    expect(type.textContent).toBe('Goal gauge')
    expect(dialog.getByLabelText('Target or baseline')).toBeTruthy()
    expect(dialog.getByText('Goal gauge · New card')).toBeTruthy()
    fireEvent.mouseDown(type)
    fireEvent.click(screen.getByRole('option', { name: 'Key metric' }))
    expect(type.textContent).toBe('Key metric')
    expect(dialog.queryByLabelText('Target or baseline')).toBeNull()
    fireEvent.mouseDown(type)
    fireEvent.click(screen.getByRole('option', { name: 'Goal gauge' }))
    expect(type.textContent).toBe('Goal gauge')
    expect(dialog.getByLabelText('Target or baseline')).toBeTruthy()
    expect(client.put).not.toHaveBeenCalled()
})

it.each([
    {},
    { filterField: 'region' },
    { lookup: { source: source.key, leftKey: 'region', rightKey: 'region', field: 'total', alias: 'extra' } }
])('keeps lookup and filter field under Advanced (%j)', async (extra) => {
    setup({ ...savedCard, ...extra })
    const dialog = await openClassicCard()
    const advanced = dialog.getByText('Advanced').closest('details')
    expect(advanced.open).toBe(!!extra.lookup || !!extra.filterField)
    expect(dialog.getByText('Add columns from another dataset').closest('.df-advanced')).toBe(advanced)
    expect(dialog.getByLabelText('Dashboard filter field (optional)').closest('.df-advanced')).toBe(advanced)
})

it.each(['Cancel', 'Escape'])('Cancel and Escape after a failed apply clear the error and write nothing (%s)', async (exit) => {
    setup()
    const dialog = await openClassicCard()
    const apply = dialog.getByRole('button', { name: 'Apply filters & settings' })
    await waitFor(() => expect(apply.disabled).toBe(false))
    client.post.mockRejectedValueOnce(new Error('Synthetic apply failure.'))
    fireEvent.click(apply)
    await dialog.findByText('Synthetic apply failure.')
    if (exit === 'Cancel') fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    else fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText('Synthetic apply failure.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Inspect summary' }))
    expect(screen.queryByText('Synthetic apply failure.')).toBeNull()
    expect(screen.getByLabelText('Card title').value).toBe(savedCard.title)
    expect(client.put).not.toHaveBeenCalled()
    expect(client.post.mock.calls.every(([url]) => url === '/dashflows/validate-card')).toBe(true)
})

it.each(['cuttlely', 'paper', 'brand'])('card dialog paper carries the dashboard theme (%s)', async (theme) => {
    const record = setup()
    record.definition.theme = theme
    record.definition.accent = 'var(--synthetic-accent)'
    await openClassicCard()
    const paper = screen.getByRole('dialog')
    expect(paper.getAttribute('data-df-theme')).toBe(theme)
    expect(paper.classList.contains('df-dialog')).toBe(true)
    expect(paper.style.getPropertyValue('--df-accent')).toBe(theme === 'brand' ? record.definition.accent : '')
})

it.each(['cuttlely', 'paper', 'brand'])('the card wizard paper carries the dashboard theme (%s)', async (theme) => {
    const record = setup(savedCard, [])
    record.definition.theme = theme
    record.definition.accent = 'var(--synthetic-accent)'
    classic()
    const add = await screen.findByRole('button', { name: 'Add card' })
    await waitFor(() => expect(add.disabled).toBe(false))
    fireEvent.click(add)
    const paper = screen.getByRole('dialog', { name: 'Choose a dataset' })
    expect(paper.getAttribute('data-df-theme')).toBe(theme)
    expect(paper.style.getPropertyValue('--df-accent')).toBe(theme === 'brand' ? record.definition.accent : '')
    expect(within(paper).getByRole('link', { name: 'Create a SQL dataset' }).getAttribute('href')).toBe('/dashflows-sql?harness=synthetic')
})

it('Upload a spreadsheet from the empty wizard navigates and opens FileDashboard', async () => {
    setup(savedCard, [])
    mockHasPermission.mockImplementation((permission) => permission !== 'dashflows:author-sql')
    classic()
    const add = await screen.findByRole('button', { name: 'Add card' })
    await waitFor(() => expect(add.disabled).toBe(false))
    fireEvent.click(add)
    fireEvent.click(screen.getByRole('button', { name: 'Upload a spreadsheet' }))
    await screen.findByRole('dialog', { name: /Start with your data/ })
    const location = JSON.parse(screen.getByTestId('route-location').textContent)
    expect(location.pathname + location.search).toBe('/dashflows?advanced=1')
    expect(location.state).toBeNull()
    expect(screen.queryByTestId('df-wizard-empty')).toBeNull()
    expect(client.put).not.toHaveBeenCalled()
    expect(client.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('keeps Add card disabled until empty datasets finish loading', async () => {
    const record = setup()
    const get = client.get
    let resolveSources
    client.get = jest.fn((url, ...args) =>
        url === '/dashflows/sources/synthetic'
            ? new Promise((resolve) => {
                  resolveSources = resolve
              })
            : get(url, ...args)
    )
    classic()
    const add = await screen.findByRole('button', { name: 'Add card' })
    expect(add.disabled).toBe(true)
    await act(async () => resolveSources({ data: { sources: [] } }))
    await waitFor(() => expect(add.disabled).toBe(false))
    fireEvent.click(add)
    expect(screen.getByTestId('df-wizard-empty')).toBeTruthy()
    expect(record.definition.cards[0]).toEqual(savedCard)
})

it('adds Classic toolbar and card tooltips and explains the saved-data footer', async () => {
    setup()
    classic()
    expect(await screen.findByText('Showing saved data from the last refresh')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Duplicate Synthetic summary' })[0].title).toBe('Duplicate card')
    expect(screen.getAllByRole('button', { name: 'Filters and settings for Synthetic summary' })[0].title).toBe('Card settings')
    expect(screen.getAllByRole('button', { name: 'Remove Synthetic summary' })[0].title).toBe('Remove card')
    expect(screen.getByRole('button', { name: 'Polish page' }).title).toBe(
        'Tidy this page: group cards, resize tables and arrange the layout. Undo to revert.'
    )
    expect(screen.getByRole('button', { name: 'Reuse cards' }).title).toBe('Copy cards from another dashboard in this workspace')
    expect(screen.getByRole('button', { name: 'Review insights' }).title).toBe('Open a meeting brief with highlights and data checks')
})

function backedUpNewDashboard() {
    const record = setup(savedCard, [])
    mockHasPermission.mockImplementation((permission) => permission !== 'dashflows:author-sql')
    sessionStorage.setItem(
        JSON.stringify(['dashflow-question', 'synthetic-workspace', 'synthetic-author']),
        JSON.stringify({ at: Date.now(), question: '', harness: 'synthetic' })
    )
    sessionStorage.setItem(
        JSON.stringify(['dashflow-draft', 'synthetic-workspace', 'synthetic-author', 'new']),
        JSON.stringify({ at: Date.now(), definition: record.definition })
    )
    classic('/dashflows')
}

it('keeps the empty wizard open and explains a backed-up draft before an upload', async () => {
    backedUpNewDashboard()
    await screen.findByRole('button', { name: 'Recover draft' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    const add = screen.getByRole('button', { name: 'Add card' })
    await waitFor(() => expect(add.disabled).toBe(false))
    fireEvent.click(add)
    fireEvent.click(screen.getByRole('button', { name: 'Upload a spreadsheet' }))
    const wizard = screen.getByRole('dialog', { name: 'Choose a dataset' })
    expect(within(wizard).getByRole('alert').textContent).toBe('Recover or discard your backed-up draft before starting a file import.')
    expect(screen.queryByRole('dialog', { name: /Start with your data/ })).toBeNull()
    fireEvent.click(within(wizard).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(add)
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull()
    expect(client.put).not.toHaveBeenCalled()
})

it('declining the unsaved-changes prompt keeps the empty wizard and draft untouched', async () => {
    backedUpNewDashboard()
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
    try {
        fireEvent.click(await screen.findByRole('button', { name: 'Recover draft' }))
        const add = screen.getByRole('button', { name: 'Add card' })
        await waitFor(() => expect(add.disabled).toBe(false))
        fireEvent.click(add)
        fireEvent.click(screen.getByRole('button', { name: 'Upload a spreadsheet' }))
        expect(confirm).toHaveBeenCalledWith('Discard unsaved dashboard changes?')
        expect(screen.getByTestId('df-wizard-empty')).toBeTruthy()
        expect(screen.queryByRole('dialog', { name: /Start with your data/ })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        expect(screen.getByLabelText('Title').value).toBe('Synthetic dashboard')
        expect(screen.getAllByRole('button', { name: 'Remove Synthetic summary' })).toHaveLength(2)
        expect(client.put).not.toHaveBeenCalled()
        expect(client.post).not.toHaveBeenCalled()
    } finally {
        confirm.mockRestore()
    }
})

describe('Classic concurrent card writes', () => {
    function proposal(title) {
        return {
            harness: 'synthetic',
            title: 'Synthetic report',
            cards: [
                {
                    ...savedCard,
                    id: title,
                    title,
                    params: {},
                    x: undefined,
                    y: undefined
                }
            ]
        }
    }
    async function openProposal() {
        const record = setup()
        let useProposal
        jest.spyOn(require('./AssistedDashboard'), 'default').mockImplementation(({ onUse }) => {
            useProposal = onUse
            return null
        })
        let count = 0
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'addition-' + ++count })
        classic()
        const add = await screen.findByRole('button', { name: 'Add card' })
        await waitFor(() => expect(add.disabled).toBe(false))
        const remove = screen.getAllByRole('button', { name: 'Remove Synthetic summary' })[0]
        fireEvent.click(add)
        return { record, remove, useProposal }
    }
    afterEach(() => jest.restoreAllMocks())
    test('two cards applied back to back are both kept', async () => {
        const { useProposal } = await openProposal()
        act(() => {
            useProposal(proposal('First'))
            useProposal(proposal('Second'))
        })
        fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
        await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
        expect(client.put.mock.calls[0][1].definition.cards.map((c) => c.title)).toEqual([
            'Synthetic summary',
            'Synthetic summary',
            'First',
            'Second'
        ])
    })
    test('removing a card right after adding one keeps the new card', async () => {
        const { useProposal, remove } = await openProposal()
        act(() => {
            useProposal(proposal('Added'))
            fireEvent.click(remove)
        })
        fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
        await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
        expect(client.put.mock.calls[0][1].definition.cards.map((c) => c.id)).toEqual(['detail', 'addition-1'])
    })
})

it.each([
    ['wide', 'Wide', 580],
    ['full', 'Full width', 860]
])('a card made %s in the dialog is committed clear of its neighbours', async (size, label, width) => {
    const record = setup(savedCard, [{ ...source, params: [] }])
    record.definition.harness = 'upload:synthetic'
    record.definition.cards = [savedCard, { ...savedCard, id: 'neighbour', x: 784, drilldown: undefined }]
    const get = client.get
    client.get = jest.fn(async (url) =>
        url.startsWith('/dashflows/sources/upload') ? { data: { sources: [{ ...source, params: [] }] } } : get(url)
    )
    classic()
    await screen.findByRole('button', { name: 'Edit canvas' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit canvas' }))
    const add = screen.getByRole('button', { name: 'Bar chart' })
    await waitFor(() => expect(add.disabled).toBe(false))
    fireEvent.click(add)
    fireEvent.change(screen.getByLabelText('Card title'), { target: { value: 'New sales' } })
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Card width' }))
    fireEvent.click(screen.getByRole('option', { name: label, exact: true }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Value field' }), { target: { value: 'amount' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Label field' }), { target: { value: 'region' } })
    const apply = screen.getByRole('button', { name: 'Add to canvas' })
    await waitFor(() => expect(apply.disabled).toBe(false))
    fireEvent.click(apply)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1))
    const cards = client.put.mock.calls[0][1].definition.cards
    expect(cards.slice(0, 2).map(({ x, y }) => ({ x, y }))).toEqual([
        { x: 0, y: 0 },
        { x: 784, y: 0 }
    ])
    const added = cards[2]
    expect(added.size).toBe(size)
    for (const existing of cards.slice(0, 2))
        expect(
            added.x >= existing.x + 392 ||
                added.x + width + 32 <= existing.x ||
                added.y >= existing.y + 480 ||
                added.y + 448 + 32 <= existing.y
        ).toBe(true)
})

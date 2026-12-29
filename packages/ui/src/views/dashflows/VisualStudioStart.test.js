/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router-dom'
import VisualStudio from './VisualStudio'
import StudioLibrary from './StudioLibrary'
import { clearQueryPaletteClientCache } from './QueryPalette'

jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/harnesses', () => ({ __esModule: true, default: {} }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('reactflow', () => ({
    __esModule: true,
    default: ({ nodes }) => (
        <div>
            {nodes.map((node) => (
                <div key={node.id}>
                    <button onClick={() => node.data.edit(node.data.card)}>Inspect {node.id}</button>
                    <output data-testid={'card-' + node.id}>{JSON.stringify(node.data.card)}</output>
                </div>
            ))}
        </div>
    ),
    Background: () => null,
    Controls: () => null
}))

if (typeof globalThis.Request === 'undefined') {
    globalThis.Request = class {
        constructor(input, init = {}) {
            this.url = typeof input === 'string' ? input : input.url
            this.method = init.method || 'GET'
            this.signal = init.signal
        }
    }
}
const sources = [
    { name: 'synthetic-a', label: 'Synthetic A' },
    { name: 'synthetic-b', label: 'Synthetic B' }
]
const dataset = {
    key: 'synthetic:query',
    hash: 'synthetic-hash',
    name: 'Synthetic dataset',
    columns: [{ name: 'amount', type: 'numeric' }],
    params: []
}
const goal = {
    id: 'goal',
    kind: 'metric',
    view: 'goal',
    title: 'Sales goal',
    scope: 'Synthetic scope',
    source: dataset.key,
    hash: dataset.hash,
    valueField: 'amount',
    target: 100,
    params: {},
    x: 0,
    y: 0
}
const definition = { title: 'Synthetic dashboard', harness: '', theme: 'cuttlely', intervalSeconds: 0, cards: [] }
const saved = {
    id: 'synthetic',
    revision: 1,
    definition: { ...definition, harness: 'synthetic-a', cards: [goal] },
    snapshot: { refreshedAt: '2026-01-01', cards: [] }
}
let client
beforeEach(() => {
    window.localStorage.clear()
    clearQueryPaletteClientCache()
    client = Object.assign(jest.fn(), {
        get: jest.fn(async (url) => ({ data: url.endsWith('/queries') ? { queries: [dataset] } : { sources: [dataset] } })),
        post: jest.fn(),
        put: jest.fn()
    })
})
afterEach(() => jest.restoreAllMocks())

function props(extra = {}) {
    return {
        client,
        sources,
        definition,
        user: 'synthetic-author',
        workspaceId: 'synthetic-workspace',
        dashboards: [],
        Card: () => null,
        ...extra
    }
}
function Location() {
    const location = useLocation()
    return <output data-testid='location'>{location.pathname + location.search}</output>
}
function routed(extra = {}) {
    return render(
        <MemoryRouter initialEntries={['/dashflows/synthetic']}>
            <Location />
            <Routes>
                <Route path='/dashflows/synthetic' element={<VisualStudio {...props(extra)} />} />
                <Route path='/workspace/grasp' element={<h1>Workspace destination</h1>} />
                <Route path='/dashflows' element={<h1>Dashflows destination</h1>} />
                <Route path='/dashflows/other' element={<h1>Recent destination</h1>} />
                <Route path='/dashflows-sql' element={<h1>SQL destination</h1>} />
            </Routes>
        </MemoryRouter>
    )
}

it('starts with Choose data and Step 1 guidance instead of the component groups', () => {
    const onFile = jest.fn()
    render(<VisualStudio {...props({ onFile })} />)
    expect(screen.getByRole('button', { name: /Choose data/ }).title).toBe('Choose which data this dashboard uses')
    expect(screen.getByText('Step 1 of 3 · Choose data')).toBeTruthy()
    const step = within(screen.getByRole('region', { name: 'Step 1: choose data' }))
    expect(step.getByRole('heading', { name: 'Step 1 · Choose your data' })).toBeTruthy()
    expect(
        step.getByText('Pick a data source, or start with a spreadsheet or our sample sales data. Charts appear here once data is chosen.')
    ).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: 'Find a component' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Saved queries' })).toBeTruthy()
    fireEvent.click(step.getByRole('button', { name: 'Use a spreadsheet or sample data' }))
    expect(onFile).toHaveBeenCalledWith('')
    fireEvent.click(step.getByRole('button', { name: 'Choose a data source' }))
    expect(screen.getByText('Choose which workspace data to ask about.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Synthetic A/ }))
    expect(screen.queryByRole('region', { name: 'Step 1: choose data' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Find a component' })).toBeTruthy()
})

it('leaves the source status blank when no workspace sources exist', () => {
    const { container } = render(<VisualStudio {...props({ sources: [] })} />)
    expect(container.querySelector('.vs-save').textContent).toBe('')
    expect(screen.queryByRole('button', { name: 'Use a spreadsheet or sample data' })).toBeNull()
})

it('StudioLibrary needsData keeps QueryPalette and invokes the Step 1 actions', () => {
    const onChooseData = jest.fn()
    const onStartFile = jest.fn()
    const libraryProps = {
        onAdd: jest.fn(),
        storageKey: 'synthetic-library',
        queryPalette: { client, harnesses: [], harness: '' },
        onChooseData,
        onStartFile
    }
    const view = render(<StudioLibrary {...libraryProps} needsData />)
    expect(screen.getByRole('region', { name: 'Saved queries' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Choose a data source' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use a spreadsheet or sample data' }))
    expect(onChooseData).toHaveBeenCalledTimes(1)
    expect(onStartFile).toHaveBeenCalledTimes(1)
    view.rerender(<StudioLibrary {...libraryProps} needsData={false} />)
    expect(screen.getByRole('textbox', { name: 'Find a component' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Charts' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Step 1: choose data' })).toBeNull()
})

it('shows Goal gauge in the Visual Studio Chart type and round-trips the stored view', async () => {
    render(<VisualStudio {...props({ initial: saved })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Inspect goal' }))
    const select = screen.getByRole('combobox', { name: 'Chart type' })
    expect(select.value).toBe('view:goal')
    expect(select.selectedOptions[0].textContent.trim()).toBe('Goal gauge')
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/dashflows/sources/synthetic-a'))
    expect(within(select).getByRole('option', { name: 'Evidence table' })).toBeTruthy()
    expect(within(select).queryByRole('option', { name: 'Bar chart' })).toBeNull()
    fireEvent.change(select, { target: { value: 'kind:metric' } })
    expect(select.value).toBe('kind:metric')
    expect(JSON.parse(screen.getByTestId('card-goal').textContent).view).toBeUndefined()
    fireEvent.change(select, { target: { value: 'view:goal' } })
    expect(select.value).toBe('view:goal')
    expect(JSON.parse(screen.getByTestId('card-goal').textContent)).toMatchObject(goal)
})

it('adds titles to Visual Studio Back, Refresh data and Settings', () => {
    render(<VisualStudio {...props({ initial: saved })} />)
    expect(screen.getByRole('link', { name: 'Back to Dashflows' }).title).toBe('Back to Dashflows')
    for (const name of ['Refresh data', 'Settings']) expect(screen.getByRole('button', { name }).title).toBe(name)
})

it.each([
    ['new', '/workspace/grasp'],
    ['saved', '/dashflows?dashboards=1']
])('Back uses SPA navigation for a %s dashboard', (kind, target) => {
    const documentPath = window.location.href
    routed(kind === 'saved' ? { initial: saved } : {})
    const back = screen.getByRole('link', { name: 'Back to Dashflows' })
    expect(back.getAttribute('href')).toBe(target)
    fireEvent.click(back)
    expect(screen.getByTestId('location').textContent).toBe(target)
    expect(window.location.href).toBe(documentPath)
})

it.each(['new', 'recent', 'sql'])('uses SPA navigation for the %s panel exit', (exit) => {
    const documentPath = window.location.href
    routed({
        initial: saved,
        authorSql: true,
        dashboards: [{ ...saved, id: 'other', definition: { ...saved.definition, title: 'Other dashboard' } }]
    })
    fireEvent.click(screen.getByRole('button', { name: exit === 'sql' ? 'Settings' : 'My dashboards' }))
    fireEvent.click(screen.getByRole('link', { name: { new: '+ New dashboard', recent: 'Other dashboard', sql: 'SQL datasets' }[exit] }))
    expect(screen.getByTestId('location').textContent).toBe(
        { new: '/dashflows', recent: '/dashflows/other', sql: '/dashflows-sql?harness=synthetic-a' }[exit]
    )
    expect(window.location.href).toBe(documentPath)
})

it('keeps unsaved edits when a MemoryRouter exit is declined and leaves when accepted', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
    routed()
    fireEvent.change(screen.getByLabelText('Dashboard title'), { target: { value: 'Unsaved title' } })
    fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
    expect(confirm).toHaveBeenCalledWith('You have unsaved dashboard changes that are not saved yet. Leave without them?')
    expect(screen.getByLabelText('Dashboard title').value).toBe('Unsaved title')
    expect(screen.getByTestId('location').textContent).toBe('/dashflows/synthetic')
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
    expect(screen.getByRole('heading', { name: 'Workspace destination' })).toBeTruthy()
    expect(client.put).not.toHaveBeenCalled()
})

it('lets the data router guard ask once before an unsaved exit', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false)
    const router = createMemoryRouter(
        [
            { path: '/dashflows', element: <VisualStudio {...props()} /> },
            { path: '/workspace/grasp', element: <h1>Workspace destination</h1> }
        ],
        { initialEntries: ['/dashflows'] }
    )
    render(<RouterProvider router={router} />)
    fireEvent.change(screen.getByLabelText('Dashboard title'), { target: { value: 'Unsaved title' } })
    fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(router.state.location.pathname).toBe('/dashflows')
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('link', { name: 'Back to Dashflows' }))
    await screen.findByRole('heading', { name: 'Workspace destination' })
    expect(confirm).toHaveBeenCalledTimes(2)
})

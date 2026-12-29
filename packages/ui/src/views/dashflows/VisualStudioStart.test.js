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

// Keep the existing start-screen regressions unchanged; template tests render the
// real chart-box tile and observe the draft through the same production hook.
describe('dashboard templates and Fill this dashboard', () => {
    const { act } = require('@testing-library/react')
    const { layoutStarters } = require('./reportStarters')
    const draftModule = require('./useStudioDraft')
    const useDraft = draftModule.default
    const flowModule = require('reactflow')
    const React = require('react')
    let currentDraft, canvas, documentUrl
    const ready = {
        ...dataset,
        columns: [
            { name: 'amount', type: 'numeric' },
            { name: 'date', type: 'date' },
            { name: 'region', type: 'text' }
        ]
    }
    const boxes = () => screen.queryAllByRole('button', { name: /^Chart box:/ })
    const slots = () => canvas.nodes.filter((n) => n.data.pending).map((n) => n.data.pending)
    const click = (name) => fireEvent.click(screen.getByRole('button', { name, exact: true }))
    const flush = () => act(async () => {})
    beforeEach(() => {
        jest.useFakeTimers()
        window.sessionStorage.clear()
        documentUrl = window.location.href
        let id = 0
        jest.spyOn(crypto, 'randomUUID').mockImplementation(() => 'template-' + ++id)
        jest.spyOn(draftModule, 'default').mockImplementation((...args) => {
            currentDraft = useDraft(...args)
            return currentDraft
        })
        jest.spyOn(flowModule, 'default').mockImplementation(function TemplateCanvas(props) {
            canvas = props
            React.useEffect(() => {
                props.onInit({ fitView: jest.fn(), screenToFlowPosition: () => ({ x: 0, y: 0 }) })
            }, [])
            return (
                <div>
                    {props.nodes.map((node) => (
                        <div key={node.id}>{React.createElement(props.nodeTypes[node.type], { data: node.data })}</div>
                    ))}
                </div>
            )
        })
    })
    afterEach(() => {
        window.history.replaceState({}, '', documentUrl)
        jest.useRealTimers()
    })
    function setup(extra = {}, queries = [ready], listError) {
        const waiting = []
        client.get.mockImplementation(async (url) => {
            if (url.endsWith('/queries')) {
                if (listError) throw listError
                return { data: { queries } }
            }
            return { data: { sources: queries } }
        })
        client.post.mockImplementation((url, body, options) => {
            if (url.endsWith('/query-previews'))
                return Promise.resolve({
                    data: {
                        queries: body.keys.map((key) => ({ key, status: 'ready', count: 1, rows: [{ amount: 12 }] }))
                    }
                })
            if (url !== '/dashflows/proposal') return Promise.resolve({ data: [] })
            return new Promise((resolve, reject) => {
                waiting.push({ body, options, resolve, reject })
                options.signal.addEventListener('abort', () => reject({ code: 'ERR_CANCELED' }), { once: true })
            })
        })
        const view = render(
            <VisualStudio
                {...props({
                    definition: { ...definition, title: 'Untitled dashboard', harness: 'synthetic-a' },
                    ...extra
                })}
            />
        )
        return {
            ...view,
            waiting,
            respond: (i, data) => act(async () => waiting[i].resolve({ data })),
            reject: (i, status) => act(async () => waiting[i].reject({ response: { status } }))
        }
    }
    function good(i, kind = layoutStarters[0].slots[i].kind, source = dataset.key) {
        return {
            definition: {
                title: 'Verified report',
                cards: [
                    {
                        id: 'answer-' + i,
                        kind,
                        title: 'Verified card ' + i,
                        source,
                        hash: dataset.hash,
                        valueField: 'amount',
                        labelField: kind === 'trend' ? 'date' : 'region',
                        params: {},
                        ...(i === 2 ? { size: 'wide', width: 580, height: 700 } : {})
                    }
                ]
            },
            previews: [{ cardId: 'answer-' + i, count: 1, rows: [{ amount: 12, date: '2026-01-01', region: 'North' }] }]
        }
    }
    async function start(extra, queries, error) {
        const view = setup(extra, queries, error)
        await flush()
        click('Start Executive KPI overview')
        await flush()
        return view
    }

    it('a layout starter places every box at once', async () => {
        setup({ definition })
        click('Start Executive KPI overview')
        expect(boxes()).toHaveLength(5)
        expect(boxes()[0].getAttribute('aria-pressed')).toBe('true')
        expect(screen.getByLabelText('Ask Grasp').value).toBe(layoutStarters[0].slots[0].question)
        expect(screen.queryByRole('heading', { name: 'What do you want to see?' })).toBeNull()
        expect(currentDraft.draft.cards).toEqual([])
        expect(currentDraft.dirty).toBe(false)
        expect(client.post).not.toHaveBeenCalled()
        expect(screen.getByText('Choose which workspace data to ask about.')).toBeTruthy()
        await flush()
    })

    it('opens a layout from ?layout=sales', async () => {
        window.history.replaceState({}, '', '/dashflows?layout=sales')
        setup()
        await flush()
        expect(boxes()).toHaveLength(4)
        expect(screen.getByRole('button', { name: 'Fill this dashboard' })).toBeTruthy()
        expect(slots().every((s) => s.starter === 'sales')).toBe(true)
        // A rerender after data loading must not run the deep link twice.
        expect(currentDraft.dirty).toBe(false)
    })

    it('the start screen says template', async () => {
        setup()
        expect(screen.getByRole('heading', { name: 'Start from a template' })).toBeTruthy()
        expect(screen.getByRole('heading', { name: 'Sales report templates' })).toBeTruthy()
        expect(screen.queryByText('Start from a layout')).toBeNull()
        expect(screen.queryByText('Sales report starters')).toBeNull()
        const launch = require('fs').readFileSync(require('path').join(__dirname, 'DashboardLaunch.jsx'), 'utf8')
        expect(launch).toContain("aria-label='Dashboard templates'")
        expect(launch).toContain("'/dashflows?layout='")
        expect(launch).not.toContain('Layout starters')
        await flush()
    })

    it('with no data source a layout goes to the file step and carries the layout', async () => {
        const onFile = jest.fn()
        const view = setup({ sources: [], onFile, definition })
        click('Start Executive KPI overview')
        expect(onFile).toHaveBeenCalledTimes(1)
        expect(onFile).toHaveBeenCalledWith('', 'executive')
        expect(boxes()).toHaveLength(0)
        expect(currentDraft.dirty).toBe(false)
        view.rerender(<VisualStudio {...props({ sources: [], definition })} />)
        for (const starter of layoutStarters) expect(screen.getByRole('button', { name: 'Start ' + starter.name }).disabled).toBe(true)
        await flush()
    })

    it('the data panel offers the file step without a reload', async () => {
        const onFile = jest.fn()
        setup({ definition, onFile })
        click('Start Executive KPI overview')
        const panel = document.querySelector('.vs-panel')
        expect(within(panel).queryByRole('link', { name: /Use a spreadsheet/ })).toBeNull()
        fireEvent.click(within(panel).getByRole('button', { name: 'Use a spreadsheet or sample data' }))
        expect(onFile).toHaveBeenCalledTimes(1)
        expect(onFile.mock.calls[0][1]).toBe('executive')
        expect(currentDraft.dirty).toBe(false)
        await flush()
    })

    it('boxes on one page survive a layout on another', async () => {
        setup()
        click('Bar chart')
        const first = slots()[0]
        click('+ Page')
        click('Start Sales and revenue breakdown')
        expect(boxes()).toHaveLength(4)
        click('Previous dashboard page')
        expect(boxes()).toHaveLength(1)
        expect(screen.getByRole('button', { name: 'Chart box: Bar chart' })).toBeTruthy()
        expect(slots()[0]).toEqual(first)
        await flush()
    })

    it('Fill this dashboard fills every box from one dataset in one undo step', async () => {
        const { waiting, respond } = await start()
        const original = slots()
        click('Fill this dashboard')
        for (let i = 0; i < 5; i++) {
            expect(waiting).toHaveLength(i + 1)
            expect(waiting[i].body).toMatchObject({
                mode: 'card',
                preferred: dataset.key,
                cardKind: original[i].kind,
                question: original[i].question
            })
            expect(waiting[i].body.page.cards).toHaveLength(i)
            if (i === 1) expect(waiting[i].body.page.cards[0]).toMatchObject({ title: 'Verified card 0', source: dataset.key })
            expect(currentDraft.draft.cards).toHaveLength(0)
            await respond(i, good(i))
        }
        expect(currentDraft.draft.cards).toHaveLength(5)
        currentDraft.draft.cards.forEach((card, i) => {
            const { x, y, width, height } = original[i]
            expect(card).toMatchObject({ x, y, width, height, kind: original[i].kind, source: dataset.key })
            expect(card).not.toHaveProperty('size')
        })
        expect(boxes()).toHaveLength(0)
        expect(screen.queryByTestId('vs-fill')).toBeNull()
        expect(screen.getByText('Filled 5 of 5 boxes.')).toBeTruthy()
        expect(currentDraft.draft.title).toBe('Executive KPI overview')
        expect(currentDraft.history.past).toHaveLength(1)
        const summary = screen.getByText('Filled 5 of 5 boxes.')
        fireEvent.click(within(summary).getByRole('button', { name: 'Undo' }))
        expect(currentDraft.draft.cards).toEqual([])
        expect(boxes()).toHaveLength(0)
    })

    it('a box whose result is unverified or bound to another dataset stays pending', async () => {
        const { respond } = await start()
        const original = slots()
        click('Fill this dashboard')
        await respond(0, good(0))
        await respond(1, good(1, 'metric', 'another:dataset'))
        const unverified = good(2)
        unverified.previews[0].count = 0
        await respond(2, unverified)
        await respond(3, { clarification: 'Which date?' })
        await respond(4, good(4))
        expect(currentDraft.draft.cards).toHaveLength(2)
        expect(currentDraft.draft.cards.every((c) => c.source === dataset.key)).toBe(true)
        expect(slots()).toEqual(original.slice(1, 4))
        expect(boxes()).toHaveLength(3)
        expect(screen.getByRole('button', { name: 'Chart box: Headline number 2' }).getAttribute('aria-pressed')).toBe('true')
        expect(screen.getByLabelText('Ask Grasp').value).toBe(original[1].question)
        expect(screen.getByText('Filled 2 of 5 boxes. 3 boxes need your input.')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Fill this dashboard' })).toBeTruthy()
    })

    it('a 422 answer leaves its box pending and a 429 stops after keeping earlier fills', async () => {
        const { waiting, respond, reject } = await start()
        click('Fill this dashboard')
        await reject(0, 422)
        await respond(1, good(1))
        await reject(2, 429)
        expect(waiting).toHaveLength(3)
        expect(currentDraft.draft.cards).toHaveLength(1)
        expect(boxes()).toHaveLength(4)
        expect(screen.getByText(/Filled 1 of 5 boxes\. 4 boxes need your input\./).textContent).toContain('preview limit was reached')
        expect(boxes()[0].getAttribute('aria-pressed')).toBe('true')
    })

    it('an entirely unverified fill reports an error without adding an undo step', async () => {
        const { respond } = await start()
        click('Fill this dashboard')
        for (let i = 0; i < 5; i++) await respond(i, { clarification: 'Which measure?' })
        expect(currentDraft.draft.cards).toEqual([])
        expect(currentDraft.history.past).toHaveLength(0)
        expect(boxes()).toHaveLength(5)
        expect(screen.getByRole('alert').textContent).toContain('Filled 0 of 5 boxes. 5 boxes need your input.')
    })

    it('Cancel during a fill adds nothing', async () => {
        const { waiting, respond } = await start()
        const original = slots()
        click('Fill this dashboard')
        await respond(0, good(0))
        expect(waiting).toHaveLength(2)
        click('Cancel')
        await flush()
        expect(waiting[1].options.signal.aborted).toBe(true)
        expect(currentDraft.draft.cards).toEqual([])
        expect(slots()).toEqual(original)
        expect(currentDraft.history.past).toHaveLength(0)
        expect(screen.queryByText(/^Filled /)).toBeNull()
        expect(screen.getByRole('button', { name: 'Fill this dashboard' }).disabled).toBe(false)
    })

    it('edits are blocked while a fill runs', async () => {
        const { waiting } = await start()
        const original = slots()
        const question = screen.getByLabelText('Ask Grasp').value
        click('Fill this dashboard')
        expect(waiting).toHaveLength(1)
        expect(screen.getByRole('combobox', { name: 'Dataset' }).disabled).toBe(true)
        expect(screen.getByRole('button', { name: 'Fill this dashboard' }).disabled).toBe(true)
        expect(screen.getByRole('button', { name: 'Undo' }).disabled).toBe(true)
        expect(screen.getByRole('button', { name: '+ Page' }).disabled).toBe(true)
        click('Remove Headline number 1 box')
        click('Chart box: Headline number 2')
        expect(slots()).toEqual(original)
        expect(boxes()[0].getAttribute('aria-pressed')).toBe('true')
        expect(screen.getByLabelText('Ask Grasp').value).toBe(question)
        click('Cancel')
        await flush()
    })

    it('the dataset picker lists only ready datasets and preselects the best fit', async () => {
        const text = { key: 'text', name: 'Text only', columns: [{ name: 'region', type: 'text' }] }
        const queries = [
            { ...dataset, key: 'params', hash: 'requires-input', params: [{ name: 'start', required: true }] },
            { ...dataset, key: 'no-columns', hash: 'untested', columns: [] },
            text,
            ready
        ]
        const { waiting } = await start({}, queries)
        const picker = screen.getByRole('combobox', { name: 'Dataset' })
        expect(within(picker).getAllByRole('option')).toHaveLength(2)
        expect(picker.value).toBe(ready.key)
        fireEvent.change(picker, { target: { value: text.key } })
        click('Fill this dashboard')
        expect(waiting[0].body.preferred).toBe(text.key)
        click('Cancel')
        await flush()
    })

    it.each([false, true])('with no ready dataset the bar points to a question or sample data (request fails: %s)', async (failed) => {
        const onFile = jest.fn()
        await start({ onFile }, [], failed ? { response: { status: 503 } } : undefined)
        expect(screen.queryByRole('button', { name: 'Fill this dashboard' })).toBeNull()
        expect(screen.getByText(/No ready dataset in this source yet\./)).toBeTruthy()
        click('use sample data')
        expect(onFile.mock.calls[0][1]).toBe('executive')
    })

    it('the bar is tied to template boxes', async () => {
        setup()
        await flush()
        expect(screen.queryByTestId('vs-fill')).toBeNull()
        click('Bar chart')
        expect(screen.queryByTestId('vs-fill')).toBeNull()
        click('Remove Bar chart box')
        click('Start Executive KPI overview')
        expect(screen.getByTestId('vs-fill')).toBeTruthy()
        for (const slot of [...slots()]) click('Remove ' + slot.label + ' box')
        expect(screen.queryByTestId('vs-fill')).toBeNull()
    })

    it('loads the dataset list when the library is closed', async () => {
        setup({ definition })
        click('Components')
        expect(client.get).not.toHaveBeenCalled()
        click('Start Executive KPI overview')
        click('Synthetic A')
        await flush()
        const reads = client.get.mock.calls.filter(([url]) => url.endsWith('/queries'))
        expect(reads).toHaveLength(1)
        expect(reads[0][0]).toBe('/dashflows/sources/synthetic-a/queries')
        expect(screen.getByRole('button', { name: 'Fill this dashboard' })).toBeTruthy()
    })

    it('uses the list already reported by the Saved queries tile without another read', async () => {
        setup()
        await flush()
        const reads = () => client.get.mock.calls.filter(([url]) => url.endsWith('/queries')).length
        expect(reads()).toBe(1)
        click('Start Executive KPI overview')
        await flush()
        expect(reads()).toBe(1)
    })

    it('Back link reloads only when a saved draft is still mounted at /dashflows, not on published or routed views', async () => {
        const saved = { id: 'saved-1', definition: { ...definition, title: 'Saved' } }
        const renderAt = (path, props) =>
            render(
                <MemoryRouter initialEntries={[path]}>
                    <VisualStudio
                        initial={saved}
                        definition={saved.definition}
                        sources={sources}
                        dashboards={[saved]}
                        client={client}
                        onSave={jest.fn()}
                        onOpen={jest.fn()}
                        {...props}
                    />
                </MemoryRouter>
            )

        const viewA = renderAt('/dashflows', { editable: true })
        await flush()
        const backA = viewA.getByRole('link', { name: 'Back to Dashflows' })
        expect(backA.getAttribute('href')).toBe('/dashflows?dashboards=1')
        const evA = new MouseEvent('click', { bubbles: true, cancelable: true })
        backA.dispatchEvent(evA)
        expect(evA.defaultPrevented).toBe(false)
        viewA.unmount()

        const viewB = renderAt('/dashboards/saved-1', { editable: false, published: true })
        await flush()
        const backB = viewB.getByRole('link', { name: 'Back to Dashflows' })
        const evB = new MouseEvent('click', { bubbles: true, cancelable: true })
        backB.dispatchEvent(evB)
        expect(evB.defaultPrevented).toBe(true)
        viewB.unmount()

        const viewC = renderAt('/dashflows/saved-1', { editable: true })
        await flush()
        const backC = viewC.getByRole('link', { name: 'Back to Dashflows' })
        const evC = new MouseEvent('click', { bubbles: true, cancelable: true })
        backC.dispatchEvent(evC)
        expect(evC.defaultPrevented).toBe(true)
        viewC.unmount()
    })

    it('switching template boxes swaps an untouched suggestion and preserves user-typed prompt text', async () => {
        setup()
        await flush()
        click('Start Executive KPI overview')
        const input = screen.getByLabelText('Ask Grasp')
        expect(input.value).toBe('Show the total for the main measure.')

        fireEvent.click(screen.getByRole('button', { name: 'Chart box: Trend over time' }))
        expect(input.value).toBe('Show the main measure by month.')

        fireEvent.change(input, { target: { value: 'My custom question' } })
        fireEvent.click(screen.getByRole('button', { name: 'Chart box: Top contributors' }))
        expect(input.value).toBe('My custom question')
    })
})

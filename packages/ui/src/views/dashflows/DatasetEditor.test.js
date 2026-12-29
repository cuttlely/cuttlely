/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import DatasetEditor from './DatasetEditor'

jest.mock('@/api/client', () => ({ get: jest.fn(), post: jest.fn() }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: jest.fn() }))
const client = jest.requireMock('@/api/client')
const { useConfig } = jest.requireMock('@/store/context/ConfigContext')
jest.mock('./AccountReport', () => ({ accountIdentity: () => null }))

const store = {
    getState: () => ({ auth: { user: { activeWorkspaceId: 'synthetic-workspace' } } }),
    subscribe: () => () => {},
    dispatch: jest.fn()
}
const team = 'Revenue / West'
const path = '/dashflows/datasets/' + encodeURIComponent(team)
const connection = { nodeId: 'sales_pg', label: 'Sales database', relations: ['public.orders'] }
const versions = [
    {
        datasetId: 'orders',
        version: 2,
        nodeId: connection.nodeId,
        title: 'Recent orders',
        sql: 'SELECT id FROM public.orders LIMIT 10',
        params: [],
        metadata: { grain: 'orders' }
    },
    {
        datasetId: 'orders',
        version: 1,
        nodeId: connection.nodeId,
        title: 'Order totals',
        sql: 'SELECT amount FROM public.orders LIMIT 5',
        params: [],
        metadata: {}
    }
]
const show = () =>
    render(
        createElement(
            Provider,
            { store },
            createElement(MemoryRouter, { future: { v7_startTransition: true, v7_relativeSplatPath: true } }, createElement(DatasetEditor))
        )
    )
const catalog = (data = { connections: [connection], versions: [] }) => {
    client.get.mockImplementation((url) => Promise.resolve({ data: url === '/dashflows/datasets' ? [team] : data }))
}
const choose = async (label, option) => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: label }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }))
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
}
const fillQuery = async () => {
    fireEvent.change(await screen.findByLabelText('Dataset title'), { target: { value: 'Orders' } })
    fireEvent.change(screen.getByLabelText('Read-only SQL'), { target: { value: 'SELECT id FROM public.orders LIMIT 10' } })
}
const expectBack = () => expect(screen.getByTestId('df-sql-back').getAttribute('href')).toBe('/dashflows')
const offError = { response: { status: 404, data: { message: 'Pinned queries are off on this server.' } } }

beforeEach(() => {
    jest.clearAllMocks()
    useConfig.mockReturnValue({ config: { DASH_FLOWS: true, PINNED_QUERIES: true }, loading: false })
    catalog()
})

it('labels the team picker', async () => {
    show()
    expect(await screen.findByLabelText('Agent team')).toBeTruthy()
    expect(screen.queryByLabelText('Harness')).toBeNull()
    expect(screen.getByText('SQL datasets are saved per agent team. Pick the team whose database you want to query.')).toBeTruthy()
})

it('explains SQL datasets with no teams', async () => {
    let resolve
    client.get.mockReturnValue(
        new Promise((done) => {
            resolve = done
        })
    )
    show()
    expectBack()
    expect(screen.getByTestId('df-sql-intro').textContent).toContain('saved, tested, read-only query')
    expect(screen.queryByTestId('df-sql-empty-teams')).toBeNull()
    await act(async () => resolve({ data: [] }))
    expect(screen.getByTestId('df-sql-empty-teams').textContent).toContain('No SQL datasets yet')
    expect(screen.queryByLabelText('Agent team')).toBeNull()
    expect(screen.getByRole('link', { name: 'Dashflows' }).getAttribute('href')).toBe('/dashflows')
    expect(screen.getByRole('link', { name: 'Datasets' }).getAttribute('href')).toBe('/datasets')
})

it('hints at the first dataset', async () => {
    show()
    expect((await screen.findByTestId('df-sql-empty-versions')).textContent).toContain(
        'Name it, write a query, select Preview SQL, then Test and save version.'
    )
    expect(screen.queryByLabelText('Dataset version')).toBeNull()
})

it('links out and back', async () => {
    client.get.mockResolvedValue({ data: [] })
    const empty = show()
    await screen.findByTestId('df-sql-empty-teams')
    expectBack()
    for (const [name, href] of [
        ['Create an agent team', '/harnesscanvas'],
        ['Open agent teams', '/harnesses'],
        ['Add a database credential', '/credentials']
    ]) {
        expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href)
    }
    empty.unmount()
    client.get.mockRejectedValue(new Error('Could not load teams'))
    const error = show()
    await screen.findByText('Could not load teams')
    expectBack()
    error.unmount()
    catalog({ connections: [], versions: [] })
    show()
    expect((await screen.findByRole('link', { name: `Open ${team} to connect a database` })).getAttribute('href')).toBe(
        '/harnesses/' + encodeURIComponent(team)
    )
    expect(screen.getByRole('button', { name: 'Check connections again' })).toBeTruthy()
    expectBack()
})

it('says how to turn pinned queries on and locks the form', async () => {
    useConfig.mockReturnValue({ config: { DASH_FLOWS: true, PINNED_QUERIES: false } })
    show()
    const notice = screen.getByTestId('df-sql-pinned-off')
    expect(notice.textContent).toContain('CUTTLELY_PINNED_QUERIES')
    expect(notice.textContent).toContain('Server Settings')
    expect(notice.textContent).toContain('Not a server owner?')
    await screen.findByLabelText('Dataset title')
    expect(screen.getByLabelText('Dataset title').readOnly).toBe(true)
    expect(screen.getByLabelText('Read-only SQL').readOnly).toBe(true)
    expect(screen.getByLabelText('Approved connection').getAttribute('aria-disabled')).toBe('true')
    for (const name of ['Preview SQL', 'Test and save version', 'public.orders']) {
        const button = screen.getByRole('button', { name, hidden: true })
        expect(button.disabled).toBe(true)
        fireEvent.click(button)
    }
    expect(screen.queryByTestId('df-sql-empty-versions')).toBeNull()
    expect(client.post).not.toHaveBeenCalled()
    expect(client.get.mock.calls.map(([url]) => url)).toEqual(['/dashflows/datasets', path])
})

it.each([true, false])('saved versions can be read while pinned queries are off (connection: %s)', async (connected) => {
    useConfig.mockReturnValue({ config: { DASH_FLOWS: true, PINNED_QUERIES: false } })
    catalog({ connections: connected ? [connection] : [], versions })
    show()
    const picker = await screen.findByLabelText('Dataset version')
    expect(picker.getAttribute('aria-disabled')).not.toBe('true')
    for (const version of [versions[1], versions[0]]) {
        await choose('Dataset version', `${version.title} · v${version.version}`)
        for (const [label, value] of [
            ['Dataset title', version.title],
            ['Read-only SQL', version.sql]
        ]) {
            expect(screen.getByLabelText(label).value).toBe(value)
            expect(screen.getByLabelText(label).readOnly).toBe(true)
            expect(screen.getByLabelText(label).disabled).toBe(false)
        }
        for (const label of ['Typed parameters (JSON)', 'Preview values (JSON)', 'Dataset metadata (JSON)']) {
            expect(screen.getByLabelText(label).readOnly).toBe(true)
        }
    }
    expect(client.get.mock.calls.map(([url]) => url)).toEqual(['/dashflows/datasets', path])
    expect(client.post).not.toHaveBeenCalled()
})

it('shows the form when pinned queries are on', async () => {
    client.post.mockResolvedValue({ data: { columns: [{ name: 'id', type: 'number' }], rows: [{ id: 1 }], count: 1 } })
    show()
    await fillQuery()
    expect(screen.queryByTestId('df-sql-pinned-off')).toBeNull()
    expect(screen.getByLabelText('Read-only SQL').readOnly).toBe(false)
    const preview = screen.getByRole('button', { name: 'Preview SQL' })
    expect(preview.disabled).toBe(false)
    fireEvent.click(preview)
    await screen.findByRole('heading', { name: 'Preview' })
    expect(client.post).toHaveBeenCalledWith(
        path + '/preview',
        {
            nodeId: connection.nodeId,
            title: 'Orders',
            sql: 'SELECT id FROM public.orders LIMIT 10',
            metadata: {},
            params: [],
            sampleValues: {}
        },
        expect.any(Object)
    )
    expect(screen.getByRole('button', { name: 'Test and save version' }).disabled).toBe(false)
})

it.each(['preview', 'schema', 'save'])('turns a late 404 into the same callout (%s)', async (request) => {
    client.post.mockRejectedValue(offError)
    if (request === 'save') client.post.mockResolvedValueOnce({ data: { columns: [], rows: [], count: 0 } })
    client.get.mockImplementation((url) => {
        if (url.endsWith('/schema')) return Promise.reject(offError)
        return Promise.resolve({ data: url === '/dashflows/datasets' ? [team] : { connections: [connection], versions: [] } })
    })
    show()
    await fillQuery()
    if (request !== 'schema') {
        fireEvent.click(screen.getByRole('button', { name: 'Preview SQL' }))
        if (request === 'save') {
            await screen.findByRole('heading', { name: 'Preview' })
            fireEvent.click(screen.getByRole('button', { name: 'Test and save version' }))
        }
    } else {
        fireEvent.click(screen.getByText('Approved tables and views'))
        fireEvent.click(screen.getByRole('button', { name: 'public.orders' }))
    }
    await screen.findByTestId('df-sql-pinned-off')
    expect(screen.queryByText('Pinned queries are off on this server.')).toBeNull()
    expect(screen.queryByRole('alert')?.textContent).not.toContain('Pinned queries are off on this server.')
    expect(screen.getByLabelText('Read-only SQL').readOnly).toBe(true)
    expect(screen.getByRole('button', { name: 'Preview SQL' }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Test and save version' }).disabled).toBe(true)
})

it.each([false, true])('shows connection ids only for matching display names (duplicates: %s)', async (duplicates) => {
    const other = { ...connection, nodeId: 'other_pg', label: duplicates ? connection.label : 'Other database' }
    catalog({ connections: [connection, other], versions: [] })
    show()
    fireEvent.mouseDown(await screen.findByLabelText('Approved connection'))
    const options = within(screen.getByRole('listbox'))
    expect(options.getByRole('option', { name: duplicates ? 'Sales database · sales_pg' : 'Sales database' })).toBeTruthy()
    expect(options.getByRole('option', { name: duplicates ? 'Sales database · other_pg' : 'Other database' })).toBeTruthy()
})

it('keeps other 404 errors visible without locking the form', async () => {
    client.post.mockRejectedValue({ response: { status: 404, data: { message: 'Dataset connection not found.' } } })
    show()
    await fillQuery()
    fireEvent.click(screen.getByRole('button', { name: 'Preview SQL' }))
    await screen.findByText('Dataset connection not found.')
    expect(screen.queryByTestId('df-sql-pinned-off')).toBeNull()
    expect(screen.getByLabelText('Read-only SQL').readOnly).toBe(false)
    expect(screen.getByRole('button', { name: 'Preview SQL' }).disabled).toBe(false)
})

it('offers a way back while settings load and when Dashflows is disabled', () => {
    useConfig.mockReturnValue({ loading: true })
    const loading = show()
    expectBack()
    expect(client.get).not.toHaveBeenCalled()
    loading.unmount()
    useConfig.mockReturnValue({ config: { DASH_FLOWS: false } })
    show()
    expectBack()
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/')
    expect(screen.getByText('Dashflows is disabled in Server Settings → Advanced.')).toBeTruthy()
})

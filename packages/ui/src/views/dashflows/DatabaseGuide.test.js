/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import DatabaseGuide from './DatabaseGuide'
import { postgresUrl } from './guidedSummary'
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
const fields = [
    { name: 'net', role: 'amount' },
    { name: 'region', role: 'category' }
]
const relation = 'fixture.orders'
const preview = {
    count: 2,
    rows: [
        { category: 'B', result_value: '24' },
        { category: 'A', result_value: '11' }
    ]
}
const sources = [{ name: 'sales' }]
function start(overrides = {}) {
    const client = { get: jest.fn().mockResolvedValue({ data: [] }), post: jest.fn() }
    const onSave = jest.fn()
    if (overrides.initial) client.get.mockResolvedValueOnce({ data: { connections: [{ nodeId: 'node', relations: [relation] }] } })
    render(
        createElement(DatabaseGuide, {
            client,
            owner: true,
            workspaceId: 'team',
            pinnedOn: true,
            sources: [],
            onSave,
            onClose: jest.fn(),
            ...overrides
        })
    )
    return { client, onSave }
}
const click = async (name) => {
    const button = await screen.findByRole('button', { name })
    await waitFor(() => expect(button.disabled).toBe(false))
    await act(async () => {
        fireEvent.click(button)
    })
}
const type = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
async function amount() {
    await click('Choose fields')
    expect(await screen.findByText('Count records')).toBeTruthy()
    fireEvent.mouseDown(screen.getAllByRole('combobox')[0])
    fireEvent.click(await screen.findByRole('option', { name: 'Sum of Net' }))
    await click('Preview dashboard')
}
it('shows the server prerequisite before requesting credentials', () => {
    const { client } = start({ pinnedOn: false })
    expect(screen.getByText(/CUTTLELY_PINNED_QUERIES/)).toBeTruthy()
    expect(client.get).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Password')).toBeNull()
})
it('escapes database login details and requests verified TLS', () => {
    const parsed = new URL(postgresUrl({ host: 'db.example', port: '5432', username: 'read@team', password: 'p?#', database: 'my db' }))
    expect(parsed.protocol).toBe('postgresql:')
    expect(parsed.host).toBe('db.example:5432')
    expect(decodeURIComponent(parsed.username)).toBe('read@team')
    expect(decodeURIComponent(parsed.password)).toBe('p?#')
    expect(decodeURIComponent(parsed.pathname)).toBe('/my db')
    expect(parsed.searchParams.get('sslmode')).toBe('verify-full')
    expect(() => postgresUrl({ host: 'db/other', port: '5432' })).toThrow()
})
it('creates a private summary without a harness and recovers a save failure without duplicating the upload', async () => {
    const { client, onSave } = start()
    client.post
        .mockResolvedValueOnce({ data: { id: 'id' } })
        .mockResolvedValueOnce({ data: { revision: 'revision', tables: [{ name: relation, fields }] } })
        .mockResolvedValueOnce({ data: preview })
        .mockResolvedValueOnce({ data: { key: 'upload:1', hash: 'signed' } })
    await click('Paste a connection URL instead')
    type('Connection name', 'Sales')
    type(
        'PostgreSQL connection URL',
        postgresUrl({ host: 'db.example', port: '5432', username: 'reader', password: 'fictional', database: 'test' })
    )
    await click('Save connection and load tables')
    await amount()
    await click('Donut')
    expect(client.post.mock.calls[0][1].plainDataObj.allowDashboardSummaries).toBe(true)
    expect(client.post.mock.calls[2][1]).toEqual({
        credentialId: 'id',
        schema: '',
        relation,
        group: 'region',
        measure: 'net',
        revision: 'revision'
    })
    onSave.mockRejectedValueOnce(Error('Try again.'))
    await click('Create private draft')
    await click('Retry save')
    expect(client.post).toHaveBeenCalledTimes(4)
    expect(client.post.mock.calls[3][1].rows).toEqual([
        ['B', '24'],
        ['A', '11']
    ])
    expect(JSON.stringify(client.post.mock.calls.slice(1))).not.toContain('fictional')
    expect(onSave).toHaveBeenCalledTimes(2)
    const draft = onSave.mock.calls[1][0]
    expect(draft.visibility).toBe('personal')
    expect(draft.cards.map((c) => c.kind)).toEqual(['metric', 'donut', 'table'])
    expect(draft.cards.every((c) => c.source === 'upload:1' && c.hash === 'signed')).toBe(true)
})
it('does not silently replace an unavailable Query Lab harness', async () => {
    const { client } = start({ sources, fromLab: true, owner: false })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(screen.getByText(/no available published source/)).toBeTruthy()
    expect(client.get).not.toHaveBeenCalled()
})
it('uses a published source, previews generated SQL and binds only the saved version', async () => {
    const { client, onSave } = start({ sources, owner: false, fromLab: true, initial: sources[0] })
    const source = { key: 'dataset_ds_123_v1:0:ds_123_v1', hash: 'verified' }
    client.post
        .mockResolvedValueOnce({ data: { fields } })
        .mockResolvedValueOnce({ data: { ...preview, sql: 'SELECT summary' } })
        .mockResolvedValueOnce({ data: { datasetId: '123', version: 1 } })
    client.get.mockResolvedValueOnce({ data: { sources: [source] } })
    fireEvent.change(await screen.findByLabelText('Find a table or view'), { target: { value: 'orders' } })
    fireEvent.click(await screen.findByRole('option', { name: relation }))
    await amount()
    await click('Create private draft')
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(client.post.mock.calls[2][1].sql).toBe('SELECT summary')
    const draft = onSave.mock.calls[0][0]
    expect(draft.harness).toBe('sales')
    expect(draft.cards.every((c) => c.source === source.key && c.hash === source.hash)).toBe(true)
})

it('requires a new catalog after drift without re-saving the connection or showing a stale chart', async () => {
    const { client, onSave } = start()
    client.post
        .mockResolvedValueOnce({ data: { id: 'id' } })
        .mockResolvedValueOnce({ data: { revision: 'old', tables: [{ name: relation, fields }] } })
        .mockRejectedValueOnce({ response: { status: 409, data: { message: 'The columns changed. Load the tables again.' } } })
        .mockResolvedValueOnce({ data: { revision: 'new', tables: [{ name: relation, fields }] } })
    await click('Paste a connection URL instead')
    type('Connection name', 'Sample')
    type('PostgreSQL connection URL', 'postgresql://db.example/report')
    await click('Save connection and load tables')
    await amount()
    expect(await screen.findByText(/columns changed/)).toBeTruthy()
    expect(screen.queryByText('Create private draft')).toBeNull()
    await click('Load tables')
    await click('Choose fields')
    expect(client.post.mock.calls.map(([url]) => url)).toEqual([
        '/credentials',
        '/dashflows/database/catalog',
        '/dashflows/database/preview',
        '/dashflows/database/catalog'
    ])
    expect(onSave).not.toHaveBeenCalled()
})

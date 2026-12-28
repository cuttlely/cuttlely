/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import FilterEditor from './FilterEditor'
const filter = {
    id: 'dates',
    label: 'Dates',
    scope: 'dashboard',
    control: 'date-range',
    targets: [
        { cardId: 'x', param: 'start_date', endParam: 'end_date' },
        { cardId: 'i', param: 'start_date', endParam: 'end_date' }
    ]
}
const d = {
    id: 'dates',
    label: 'Dates',
    scope: 'dashboard',
    kind: 'date-range',
    type: 'date',
    affectedCardIds: ['x', 'i'],
    defaultValue: { start: '2026-10-01', end: '2026-12-31' },
    range: { start: { required: true }, end: { required: true } }
}
const card = (id) => ({
    id,
    title: 'Synthetic ' + id,
    source: id,
    hash: 'hash',
    params: {},
    kind: 'metric',
    valueField: 'total',
    scope: 'Synthetic',
    x: 0,
    y: 0
})
const definition = { title: 'Synthetic', harness: 'synthetic', cards: ['x', 'i'].map(card), filters: [filter] }
const record = { id: 'synthetic', revision: 3, definition, snapshot: { id: 'snapshot', cards: [] } }
const source = (key, bound) => ({
    key,
    params: [
        { name: 'start_date', type: 'date', comparison: { bound: 'lower-inclusive', operandType: 'date', dayOperand: true } },
        { name: 'end_date', type: 'date', comparison: { bound, operandType: 'date', dayOperand: true } }
    ]
})
function setup(extra = {}) {
    const client = {
        get: jest.fn(async () => ({ data: { sources: [source('x', 'upper-exclusive'), source('i', 'upper-inclusive')] } })),
        post: jest.fn(async (url) => ({ data: url.endsWith('/save-defaults') ? record : { filterDescriptors: [d] } })),
        put: jest.fn(async () => ({ data: record }))
    }
    const props = {
        client,
        record,
        definition,
        dirty: false,
        saving: false,
        onChange: jest.fn(),
        onSaved: jest.fn(),
        onClose: jest.fn(),
        ...extra
    }
    return { ...render(<FilterEditor {...props} />), client, props }
}
test('shows tested target semantics and posts displayed days to the atomic defaults endpoint only', async () => {
    const { client, props } = setup()
    expect(await screen.findByText('Ends before :end_date — the day after your end date is sent')).toBeTruthy()
    expect(screen.getByText('Includes :end_date — your end date is sent as it is')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Test filters' }))
    await screen.findByRole('heading', { name: 'Filters · updates data' })
    expect(client.post).toHaveBeenCalledWith('/dashflows/synthetic/draft-view', { revision: 3, snapshot: 'snapshot', describe: true })
    fireEvent.click(screen.getByRole('button', { name: 'Save as default · Dates' }))
    await waitFor(() =>
        expect(client.post).toHaveBeenCalledWith('/dashflows/synthetic/filters/save-defaults', {
            revision: 3,
            selections: { dates: { start: '2026-10-01', end: '2026-12-31' } }
        })
    )
    expect(client.put).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
    expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 3 }))
})
test('unsaved edits and a save in flight disable testing and defaults, and Cancel discards local definitions', async () => {
    const { props } = setup({ dirty: true })
    await screen.findByText(/Ends before/)
    expect(screen.getByRole('button', { name: 'Test filters' }).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Different label' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props.onChange).not.toHaveBeenCalled()
})
test('Escape from a filter editor input closes only the filter editor', async () => {
    const { props } = setup()
    await screen.findByText(/Ends before/)
    const parent = jest.fn()
    window.addEventListener('keydown', parent)
    fireEvent.keyDown(screen.getByLabelText('Label'), { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(parent).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
    window.removeEventListener('keydown', parent)
})
test('server validation refuses a filter definition in place without staging it', async () => {
    const { client, props } = setup()
    await screen.findByText(/Ends before/)
    client.put.mockRejectedValue({
        response: {
            status: 422,
            data: { message: 'Check the filters.', problems: [{ filterIds: ['dates'], message: 'This source cannot support a range.' }] }
        }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Apply filter definitions' }))
    expect(await screen.findByText('This source cannot support a range.')).toBeTruthy()
    expect(props.onSaved).not.toHaveBeenCalled()
    expect(props.onChange).not.toHaveBeenCalled()
})
test('a defaults conflict shows the server message and reloads the saved revision', async () => {
    const { client, props } = setup()
    await screen.findByText(/Ends before/)
    fireEvent.click(screen.getByRole('button', { name: 'Test filters' }))
    await screen.findByRole('heading', { name: 'Filters · updates data' })
    client.post.mockRejectedValueOnce({
        response: { status: 409, data: { message: 'The dashboard changed. Check the latest draft before saving.' } }
    })
    client.get.mockResolvedValueOnce({ data: { ...record, revision: 4 } })
    fireEvent.click(screen.getByRole('button', { name: 'Save as default · Dates' }))
    expect(await screen.findByText('The dashboard changed. Check the latest draft before saving.')).toBeTruthy()
    await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 })))
    expect(client.put).not.toHaveBeenCalled()
})

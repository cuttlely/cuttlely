/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import DashboardJson from './DashboardJson'
const filters = [
    {
        id: 'region',
        label: 'Region',
        scope: 'dashboard',
        control: 'value',
        targets: [{ cardId: 'card', param: 'region' }],
        options: ['ALL', 'EMEA']
    }
]
const definition = {
    title: 'Synthetic',
    harness: 'synthetic',
    visibility: 'personal',
    intervalSeconds: 0,
    filters,
    cards: [
        {
            id: 'card',
            title: 'Synthetic card',
            kind: 'metric',
            source: 'synthetic:0:total',
            hash: 'synthetic-hash',
            params: {},
            valueField: 'total',
            scope: 'Synthetic',
            x: 0,
            y: 0
        }
    ]
}
function setup() {
    const client = { post: jest.fn(async (_url, body) => ({ data: { definition: body } })) }
    const onApply = jest.fn(),
        onClose = jest.fn()
    render(
        <DashboardJson
            definition={definition}
            existing
            harnesses={[{ name: 'synthetic' }]}
            client={client}
            download={jest.fn()}
            onApply={onApply}
            onClose={onClose}
        />
    )
    return { client, onApply, onClose }
}
test('editing a card title checks, stages and reopens with filters intact', async () => {
    const { client, onApply } = setup()
    const json = screen.getByLabelText('Dashboard JSON')
    expect(JSON.parse(json.value).filters).toEqual(filters)
    const edited = JSON.parse(json.value)
    edited.cards[0].title = 'Edited synthetic card'
    fireEvent.change(json, { target: { value: JSON.stringify(edited) } })
    fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Apply to draft' }))
    expect(client.post).toHaveBeenCalledWith('/dashflows/validate-json', expect.objectContaining({ filters }))
    expect(onApply).toHaveBeenCalledWith(
        expect.objectContaining({ filters, cards: [expect.objectContaining({ title: 'Edited synthetic card' })] })
    )
})
test('unknown filter fields fail before a request and a server binding problem stages nothing', async () => {
    const { client, onApply } = setup()
    const json = screen.getByLabelText('Dashboard JSON')
    fireEvent.change(json, { target: { value: JSON.stringify({ ...definition, filters: [{ ...filters[0], endBoundary: 'exclusive' }] }) } })
    fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
    expect(client.post).not.toHaveBeenCalled()
    client.post.mockRejectedValueOnce({
        response: { status: 422, data: { message: 'Region: Choose parameters declared on every target source.' } }
    })
    fireEvent.change(json, { target: { value: JSON.stringify(definition) } })
    fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
    expect(await screen.findByText('Region: Choose parameters declared on every target source.')).toBeTruthy()
    expect(onApply).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull()
})
test('deleting filters is honored, and Cancel leaves the current definition untouched', async () => {
    const { client, onApply, onClose } = setup()
    const { filters: _filters, ...without } = definition
    fireEvent.change(screen.getByLabelText('Dashboard JSON'), { target: { value: JSON.stringify(without) } })
    fireEvent.click(screen.getByRole('button', { name: 'Check JSON' }))
    await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole('button', { name: 'Apply to draft' }))
    expect(onApply.mock.calls[0][0]).not.toHaveProperty('filters')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(definition.filters).toEqual(filters)
})

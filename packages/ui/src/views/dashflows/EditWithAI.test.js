/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import EditWithAI from './EditWithAI'
import client from '@/api/client'
jest.mock('@/api/client', () => ({ __esModule: true, default: { post: jest.fn() } }))
const definition = {
    harness: 'Regional',
    title: 'Sales',
    theme: 'dark',
    cards: [
        { id: 'a', title: 'Sales by region', kind: 'bar', params: { region: 'private' }, aggregateSql: 'SQL', size: 'wide', x: 100, y: 50 },
        { id: 'b', title: 'Volume', kind: 'metric' },
        { id: 'c', title: 'Discounts', kind: 'table' }
    ]
}
const edits = [
    { target: 0, field: 'size', value: 'standard' },
    { target: 1, field: 'remove', value: true },
    { target: 'dashboard', field: 'theme', value: 'office' }
]
async function preview() {
    fireEvent.change(screen.getByLabelText('What would you like to change?'), {
        target: { value: 'Resize sales, remove Volume and use Office.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Preview edits' }))
    return screen.findByRole('button', { name: 'Apply to draft' })
}
beforeEach(() => {
    jest.clearAllMocks()
    client.post.mockResolvedValue({ data: { edits } })
})
it('shows a diff and applies a local patch while preserving bindings, coordinates, and other cards', async () => {
    const onUse = jest.fn()
    render(createElement(EditWithAI, { definition, onClose: jest.fn(), onUse }))
    const apply = await preview()
    expect(onUse).not.toHaveBeenCalled()
    expect(screen.getByText('Width from “wide” to “standard”', { exact: false })).toBeTruthy()
    expect(JSON.stringify(client.post.mock.calls)).not.toMatch(/private|SQL/)
    fireEvent.click(apply)
    const patch = onUse.mock.calls[0][0]
    const { size: _previousSize, ...resized } = definition.cards[0]
    expect(patch).toEqual({ theme: 'office', cards: [resized, definition.cards[2]] })
    expect(patch.cards[1]).toBe(definition.cards[2])
    expect(definition.cards[0].size).toBe('wide')
    expect(client.post).toHaveBeenCalledTimes(1)
})
it('requires another preview if the draft changes, and Cancel discards the proposal', async () => {
    const onUse = jest.fn(),
        onClose = jest.fn()
    const view = render(createElement(EditWithAI, { definition, onUse, onClose }))
    await preview()
    view.rerender(createElement(EditWithAI, { definition: { ...definition, title: 'Updated' }, onUse, onClose }))
    expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onUse).not.toHaveBeenCalled()
})

it('shows progress while preparing edits and lets the author retry after a failure', async () => {
    let fail
    client.post.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    render(createElement(EditWithAI, { definition, onClose: jest.fn(), onUse: jest.fn() }))
    fireEvent.change(screen.getByLabelText('What would you like to change?'), { target: { value: 'Make it light' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview edits' }))
    expect(screen.getByRole('progressbar', { name: 'Preparing your edits' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preparing preview…' }).disabled).toBe(true)

    await act(async () => fail(new Error('Provider unavailable')))
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByRole('alert').textContent).toMatch(/Could not prepare edits/)
    expect(screen.getByRole('button', { name: 'Preview edits' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Preview edits' }))
    expect(await screen.findByRole('button', { name: 'Apply to draft' })).toBeTruthy()
})

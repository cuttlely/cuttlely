/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, fireEvent, screen } from '@testing-library/react'
import AssistedDashboard from './AssistedDashboard'
import client from '@/api/client'
jest.mock('@/api/client', () => ({ __esModule: true, default: { post: jest.fn() } }))

const sources = [{ key: 'pin', hash: 'test-hash', displayName: 'Test deals', columns: [{ name: 'acv', type: 'numeric' }], params: [] }]
const definition = {
    title: 'Proposed totals',
    cards: [{ id: 'card-1', source: 'pin', title: 'Deal value', scope: 'SUM(acv) across returned deals' }]
}
const onClose = jest.fn(),
    onUse = jest.fn()
beforeEach(() => {
    jest.clearAllMocks()
    client.post.mockResolvedValue({ data: { definition } })
    render(createElement(AssistedDashboard, { harness: 'Local', sources, maxCards: 3, onClose, onUse }))
})
async function propose() {
    fireEvent.change(screen.getByLabelText('Describe your dashboard'), { target: { value: 'Total deal value' } })
    fireEvent.mouseDown(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: 'Test deals' }))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest dashboard' }))
    await screen.findByRole('heading', { name: 'Proposed totals' })
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.post).toHaveBeenCalledWith('/dashflows/proposal', {
        harness: 'Local',
        maxCards: 3,
        question: 'Total deal value',
        sources: [{ source: 'pin', hash: 'test-hash', params: {} }]
    })
    expect(onUse).not.toHaveBeenCalled()
}
it('discards a proposal when the designer cancels', async () => {
    await propose()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onUse).not.toHaveBeenCalled()
    expect(client.post).toHaveBeenCalledTimes(1)
})
it('applies the proposed layout only to the local editor', async () => {
    await propose()
    fireEvent.click(screen.getByRole('button', { name: 'Use editable draft' }))
    expect(onUse).toHaveBeenCalledWith(definition)
    expect(client.post).toHaveBeenCalledTimes(1)
})

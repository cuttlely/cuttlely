/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act, render, fireEvent, screen } from '@testing-library/react'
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
    fireEvent.click(screen.getByRole('button', { name: 'Choose datasets' }))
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

it('can suggest an editable dashboard with just the harness and a question', async () => {
    fireEvent.change(screen.getByLabelText('Describe your dashboard'), { target: { value: 'Upcoming renewals, risks and actions' } })
    const submit = screen.getByRole('button', { name: 'Suggest dashboard' })
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    await screen.findByRole('heading', { name: 'Proposed totals' })
    expect(client.post).toHaveBeenCalledWith('/dashflows/proposal', {
        harness: 'Local',
        question: 'Upcoming renewals, risks and actions',
        maxCards: 3,
        sources: [],
        discover: true
    })
    expect(onUse).not.toHaveBeenCalled()
})

it('keeps progress visible in the dialog actions until the dashboard preview is ready', async () => {
    jest.useFakeTimers()
    try {
        let finish
        client.post.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
        fireEvent.click(screen.getByText('GTM overview'))
        const suggest = screen.getByRole('button', { name: 'Suggest dashboard' })
        fireEvent.click(suggest)

        const progress = screen.getByRole('progressbar', { name: 'Preparing your dashboard preview' })
        expect(suggest.parentElement.contains(progress)).toBe(true)
        expect(progress.hasAttribute('aria-valuenow')).toBe(false)
        expect(suggest.disabled).toBe(true)
        act(() => jest.advanceTimersByTime(2500))
        expect(screen.getByText('2s elapsed')).toBeTruthy()

        await act(async () => finish({ data: { definition } }))
        expect(screen.queryByRole('progressbar')).toBeNull()
        expect(screen.getByRole('button', { name: 'Use editable draft' })).toBeTruthy()
    } finally {
        jest.useRealTimers()
    }
})

it('shows verified zero and missing results separately and invalidates edited previews', async () => {
    const cards = [
        { ...definition.cards[0], kind: 'metric', valueField: 'acv' },
        { ...definition.cards[0], id: 'second', title: 'Other deals', kind: 'table' }
    ]
    client.post.mockResolvedValueOnce({
        data: {
            definition: { ...definition, cards },
            previews: [
                { cardId: 'card-1', count: 1, rows: [{ acv: 0 }] },
                { cardId: 'second', count: 0, rows: [] }
            ],
            unavailable: ['Lost coverage']
        }
    })
    fireEvent.click(screen.getByText('GTM overview'))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest dashboard' }))
    await screen.findByText('No matching rows')
    expect(screen.getByText(/^\$0/)).toBeTruthy()
    expect(screen.getByText(/Lost coverage/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Describe your dashboard'), { target: { value: 'Other request' } })
    expect(screen.queryByRole('button', { name: 'Use editable draft' })).toBeNull()
})

it('lets a beginner keep just the desired cards without a second model call', async () => {
    const cards = [definition.cards[0], { ...definition.cards[0], id: 'other', title: 'Actions' }]
    client.post.mockResolvedValueOnce({ data: { definition: { ...definition, cards } } })
    fireEvent.click(screen.getByText('GTM overview'))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest dashboard' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear selection' }))
    const apply = screen.getByRole('button', { name: 'Use editable draft' })
    expect(apply.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Actions' }))
    fireEvent.click(apply)
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(onUse).toHaveBeenCalledWith({ ...definition, cards: [cards[1]] })
})

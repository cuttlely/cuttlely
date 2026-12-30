/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import FileDashboard from './FileDashboard'

jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))

function setup(extra = {}) {
    const client = {
        get: jest.fn(async () => ({ data: [] })),
        post: jest.fn(async (url, body) => {
            if (url === '/dashflows/uploads/preview')
                return {
                    data: body.cards.map((card) => ({
                        cardId: card.id,
                        count: 1,
                        rows: [{ result_Sales: 9231, record_count: 6, Region: 'Europe', Date: '2026-01-01' }]
                    }))
                }
            if (url === '/dashflows/uploads') return { data: { key: 'upload:1', hash: 'h' } }
            throw Error('Unexpected request: ' + url)
        })
    }
    const onSave = jest.fn()
    render(<FileDashboard client={client} harnesses={[]} onClose={jest.fn()} onSave={onSave} {...extra} />)
    return { client, onSave }
}

it('sample data with a layout saves a populated dashboard', async () => {
    const { client, onSave } = setup({ layout: 'executive' })
    fireEvent.click(screen.getByRole('button', { name: 'Try sample sales data' }))
    const note = await screen.findByTestId('df-file-layout-note')
    expect(note.textContent.trim()).toMatch(/^Template: Executive KPI overview\./)
    const picker = screen.getByRole('group', { name: 'Choose your cards' })
    expect(within(picker).getAllByRole('combobox', { name: 'Measure' })).toHaveLength(5)
    fireEvent.click(screen.getByRole('button', { name: 'Preview charts' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Save personal dashboard' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = onSave.mock.calls[0][0]
    expect(saved.harness).toBe('upload:1')
    expect(saved.cards.map((c) => c.kind)).toEqual(['metric', 'metric', 'metric', 'trend', 'bar', 'table'])
    expect(saved.cards.every((c) => c.source === 'upload:1' && c.hash === 'h')).toBe(true)
    expect(client.post.mock.calls.map(([url]) => url)).toEqual(['/dashflows/uploads/preview', '/dashflows/uploads'])
})

it('without a layout the dialog suggests what it does today', async () => {
    const { client } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Try sample sales data' }))
    await screen.findByTestId('df-file-layout')
    expect(screen.queryByTestId('df-file-layout-note')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add another card' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Choose your cards' })).toBeNull()
    expect(client.post).not.toHaveBeenCalled()
})

// jsdom's File lacks Blob.text; use its reader so the real CSV parser runs.
beforeAll(() => {
    if (!File.prototype.text)
        Object.defineProperty(File.prototype, 'text', {
            configurable: true,
            value() {
                return new Promise((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(reader.result)
                    reader.onerror = () => reject(reader.error)
                    reader.readAsText(this)
                })
            }
        })
})

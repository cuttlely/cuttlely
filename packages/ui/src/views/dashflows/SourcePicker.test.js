/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react'
import SourcePicker from './SourcePicker'
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
const rows = [
    {
        key: 'z',
        hash: 'h',
        displayName: 'Zulu',
        specialist: 'Synthetic sales',
        purpose: 'Revenue by region',
        columns: [{ name: 'amount', type: 'numeric' }]
    },
    {
        key: 'a',
        hash: 'h',
        displayName: 'Alpha',
        specialist: 'Synthetic sales',
        purpose: 'Annual totals',
        columns: [{ name: 'revenue', type: 'numeric' }]
    },
    {
        key: 'b',
        hash: 'h',
        displayName: 'Alpha',
        specialist: 'Synthetic support',
        purpose: 'Ticket labels',
        columns: [{ name: 'label', type: 'text' }]
    }
]
async function mount(props = {}) {
    const client = { get: jest.fn().mockResolvedValue({ data: { items: rows } }) }
    const choose = jest.fn()
    const view = render(<SourcePicker harness='synthetic' kind='metric' client={client} onChange={choose} {...props} />)
    await act(async () => {})
    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    return { ...view, client, choose, input }
}
it('loads once per harness and kind, searches metadata locally and orders by current and compatibility', async () => {
    const { client, input } = await mount({ card: { source: 'z', hash: 'h' } })
    expect(client.get).toHaveBeenCalledWith('/dashflows/sources/synthetic/queries', {
        params: { readyOnly: true, kind: 'metric', current: 'z' }
    })
    expect(screen.getAllByRole('option')[0].textContent).toContain('Zulu')
    for (const term of ['Annual', 'revenue', 'Synthetic support', 'Ticket']) {
        fireEvent.change(input, { target: { value: term } })
        expect(screen.getAllByRole('option').length).toBeGreaterThan(1)
        expect(screen.getByText('Current')).toBeTruthy()
    }
    expect(client.get).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Matching field types does not confirm the business meaning.')).toBeTruthy()
})
it('has no active default, Enter only chooses an active option, and supports keyboard and ARIA', async () => {
    const { input, choose } = await mount()
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(choose).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(document.getElementById(input.getAttribute('aria-activedescendant')).textContent).toContain('Alpha')
    fireEvent.keyDown(input, { key: 'End' })
    expect(document.getElementById(input.getAttribute('aria-activedescendant')).textContent).toContain('No numeric column')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Home' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(choose.mock.calls[0][0].key).toBe('a')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'Tab' })
    expect(choose).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[aria-live="polite"]').textContent).toContain('3 results')
})
it('differentiates duplicate titles and shows missing or changed current sources', async () => {
    const { input, choose } = await mount({ card: { source: 'z', hash: 'old' } })
    expect(screen.getByText('Changed since this card was saved')).toBeTruthy()
    expect(screen.getByText('Alpha · Synthetic sales')).toBeTruthy()
    expect(screen.getByText('Alpha · Synthetic support')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('option')[1])
    expect(choose.mock.calls[0][1]).toBeNull()
    fireEvent.focus(input)
})
it('offers both empty states and restores search focus on Clear search', async () => {
    const { input, rerender, client, choose } = await mount()
    fireEvent.change(input, { target: { value: 'no-such-synthetic-term' } })
    expect(screen.getByText(/No matching sources/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(document.activeElement).toBe(input)
    expect(screen.getAllByRole('option')).toHaveLength(3)
    client.get.mockResolvedValue({ data: { items: [], currentMissing: true } })
    rerender(<SourcePicker harness='other' kind='metric' card={{ source: 'gone' }} client={client} onChange={choose} />)
    await act(async () => {})
    expect(screen.getByText(/No eligible sources/)).toBeTruthy()
    expect(screen.getByText('Current source is no longer available').getAttribute('aria-disabled')).toBe('true')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(choose).not.toHaveBeenCalled()
})
it('uses upload metadata without calling the catalog and passes the matching alias and hash as previous source', async () => {
    const source = { ...rows[0], aliasKeys: ['saved-copy'] }
    const { client, choose } = await mount({ harness: 'upload:synthetic', sources: [source], card: { source: 'saved-copy', hash: 'h' } })
    expect(client.get).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('option'))
    expect(choose.mock.calls[0][1].key).toBe('z')
})

it('lets Escape reach the surrounding editor once the picker is closed', async () => {
    const { input } = await mount()
    const exit = jest.fn()
    window.addEventListener('keydown', exit)
    try {
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(exit).not.toHaveBeenCalled()
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(exit).toHaveBeenCalledTimes(1)
    } finally {
        window.removeEventListener('keydown', exit)
    }
})
it('shows No matching sources and Clear search when an existing card source stays visible under a non-matching search', async () => {
    const { input, choose } = await mount({ card: { source: 'z', hash: 'h' } })
    fireEvent.change(input, { target: { value: 'no-such-synthetic-term' } })
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0].textContent).toContain('Zulu')
    expect(options[0].textContent).toContain('Current')
    expect(screen.getByText(/No matching sources/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(screen.queryByText(/No matching sources/)).toBeNull()
    expect(choose).not.toHaveBeenCalled()
})

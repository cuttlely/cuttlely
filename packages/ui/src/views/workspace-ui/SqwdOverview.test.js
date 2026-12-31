/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, fireEvent, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SqwdOverview, { statusOf } from './SqwdOverview'

it('reserves green checks for reported health, keeping runtimes and unknown states neutral', () => {
    expect(statusOf('Native')).toBe('info')
    expect(statusOf('Unknown')).toBe('info')
    expect(statusOf('Ready')).toBe('success')
    expect(statusOf('up')).toBe('success')
    expect(statusOf('Unavailable')).toBe('error')
})
it('renders only authorized shortcuts and allows a fresh status check', () => {
    const check = jest.fn()
    render(
        <MemoryRouter>
            <SqwdOverview
                installation='Self-hosted'
                onCheck={check}
                operator={{ active: 0 }}
                tools={[{ id: 'promote', title: 'Promote', url: '/promote' }]}
                health={[['Service readiness', 'Unavailable']]}
            />
        </MemoryRouter>
    )
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.queryByText('Server Settings')).toBeNull()
    expect(screen.getByRole('link', { name: 'Promote' }).getAttribute('href')).toBe('/promote')
    fireEvent.click(screen.getByText('Check again'))
    expect(check).toHaveBeenCalledTimes(1)
})

it.each(['unknown', undefined, 'missing', 'ready'])('words the analyst row as a last report, not a guarantee (%s)', (value) => {
    render(
        <MemoryRouter>
            <SqwdOverview
                installation='Self-hosted'
                onCheck={jest.fn()}
                operator={{}}
                tools={[]}
                health={[
                    ['Service readiness', 'Ready'],
                    ['Chromata runtime', 'Native'],
                    ['Application database', 'up'],
                    ['Analyst service', value]
                ]}
            />
        </MemoryRouter>
    )
    const row = within(screen.getByText('Analyst service').parentElement)
    expect(row.queryByText(/^(Ready|Not ready|Unknown)$/)).toBeNull()
    if (value === 'ready') {
        expect(row.getByText('Tool seen')).toBeTruthy()
        expect(row.getByText(/previously reported/).textContent).toContain('not a live test')
        expect(row.queryByText(/since the server started/)).toBeNull()
        expect(row.queryByRole('link')).toBeNull()
    } else {
        expect(row.getByText(value === 'missing' ? 'No tool seen' : 'No signal yet')).toBeTruthy()
        expect(row.getByRole('link', { name: 'Open agent teams' }).getAttribute('href')).toBe('/harnesses')
        if (value !== 'missing') expect(row.getByText(/It does not mean something is broken/)).toBeTruthy()
    }
    expect(screen.getByText('Ready')).toBeTruthy()
    expect(screen.getByText('Native')).toBeTruthy()
    expect(screen.getByText('up')).toBeTruthy()
})

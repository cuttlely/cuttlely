/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, fireEvent, screen } from '@testing-library/react'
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

/** @jest-environment jsdom */
import { useState } from 'react'
import PropTypes from 'prop-types'
import { fireEvent, render, screen } from '@testing-library/react'
import ParamControls from './ParamControls'
import AdvancedCardData from './AdvancedCardData'
function Form({ specs, initial = {} }) {
    const [params, setParams] = useState(initial)
    return (
        <>
            <ParamControls specs={specs} params={params} onChange={setParams} />
            <output>{JSON.stringify(params)}</output>
        </>
    )
}
Form.propTypes = { specs: PropTypes.array, initial: PropTypes.object }
it('renders booleans as native JSON values, dates, readable labels and help', () => {
    render(
        <Form
            specs={[
                { name: 'is_active', type: 'bool', allowedValues: [true, false], help: 'Include active rows.' },
                { name: 'start', label: 'Start day', type: 'date' }
            ]}
        />
    )
    fireEvent.change(screen.getByLabelText(/is active/), { target: { value: '1' } })
    expect(screen.getByRole('status').textContent).toContain('"is_active":false')
    fireEvent.change(screen.getByLabelText(/is active/), { target: { value: '0' } })
    expect(screen.getByRole('status').textContent).toContain('"is_active":true')
    expect(screen.getByLabelText(/Start day/).type).toBe('date')
    expect(screen.getByText('Include active rows.')).toBeTruthy()
})
it('round-trips exact numbers through editing and reopening and matches numeric choices as strings', () => {
    const specs = [
        { name: 'identifier', type: 'int8' },
        { name: 'amount', type: 'numeric' },
        { name: 'count', type: 'int8', allowedValues: [1, 2] }
    ]
    const { unmount } = render(<Form specs={specs} initial={{ count: '1' }} />)
    fireEvent.change(screen.getByLabelText(/identifier/), { target: { value: '9223372036854775807' } })
    fireEvent.change(screen.getByLabelText(/amount/), { target: { value: '0.10000000000000000001' } })
    expect(screen.getByLabelText(/identifier/).type).toBe('text')
    expect(screen.getByLabelText(/identifier/).inputMode).toBe('numeric')
    expect(screen.getByLabelText(/amount/).inputMode).toBe('decimal')
    expect(screen.getByLabelText(/count/).value).toBe('0')
    const saved = JSON.parse(screen.getByRole('status').textContent)
    unmount()
    render(<Form specs={specs} initial={saved} />)
    expect(screen.getByLabelText(/identifier/).value).toBe('9223372036854775807')
    expect(screen.getByLabelText(/amount/).value).toBe('0.10000000000000000001')
})
it('searches declared choices and displays defaults, required errors and bounds', () => {
    render(
        <Form
            specs={[
                { name: 'region', type: 'text', required: true, allowedValues: Array.from({ length: 10 }, (_, i) => 'Area ' + i) },
                { name: 'limit', type: 'int8', min: '1', max: '3', default: '2' }
            ]}
        />
    )
    expect(screen.getByText('This parameter is required.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search region choices'), { target: { value: 'Area 9' } })
    expect(screen.queryByRole('option', { name: 'Area 1' })).toBeNull()
    fireEvent.change(screen.getByLabelText(/limit/), { target: { value: '4' } })
    expect(screen.getByText('Value is outside the allowed bounds.')).toBeTruthy()
})
it('keeps Advanced closed for typed cards and opens it for nested or unrepresentable values', () => {
    const { container, rerender } = render(
        <AdvancedCardData card={{ params: { active: false } }} specs={[{ name: 'active', type: 'bool' }]} onChange={() => {}} />
    )
    expect(container.querySelector('details').open).toBe(false)
    rerender(<AdvancedCardData card={{ rowsPath: 'payload.rows', params: {} }} onChange={() => {}} />)
    expect(container.querySelector('details').open).toBe(true)
    const invalid = jest.fn()
    rerender(<AdvancedCardData card={{ params: { custom: {} } }} onChange={() => {}} onInvalid={invalid} />)
    expect(container.querySelector('details').open).toBe(true)
    fireEvent.change(screen.getByLabelText('Exact parameters (JSON)'), { target: { value: '{"n":9223372036854775807}' } })
    expect(invalid).toHaveBeenCalledWith('Put large or decimal numbers in quotes to keep them exact.')
})

it('lets a decimal be typed through negative zero without losing its sign', () => {
    render(<Form specs={[{ name: 'amount', type: 'numeric' }]} />)
    const input = screen.getByLabelText(/amount/)
    for (const value of ['-', '-0', '-0.', '-0.1']) fireEvent.change(input, { target: { value } })
    expect(input.value).toBe('-0.1')
    expect(screen.getByRole('status').textContent).toBe('{"amount":"-0.1"}')
})

it('edits date-times with explicit time zones and retains their offset on reopening', () => {
    render(
        <Form
            specs={[
                { name: 'instant', type: 'timestamptz' },
                { name: 'local', type: 'timestamp' }
            ]}
            initial={{ instant: '2026-12-28T09:30:00-06:00' }}
        />
    )
    expect(screen.getByLabelText(/instant \(timestamptz\)/).type).toBe('datetime-local')
    expect(screen.getByLabelText('instant time zone').value).toBe('-06:00')
    fireEvent.change(screen.getByLabelText('instant time zone'), { target: { value: 'Z' } })
    expect(JSON.parse(screen.getByRole('status').textContent).instant).toBe('2026-12-28T09:30:00Z')
    expect(screen.getByLabelText(/local \(timestamp\)/).type).toBe('datetime-local')
})

it('shows a saved space-separated timestamp in the date-time control', () => {
    render(
        <Form
            specs={[
                { name: 'instant', type: 'timestamptz' },
                { name: 'local', type: 'timestamp' }
            ]}
            initial={{ instant: '2026-01-01 00:00:00Z', local: '2026-01-01 09:30:00' }}
        />
    )
    expect(screen.getByLabelText(/instant \(timestamptz\)/).value).toMatch(/^2026-01-01T00:00/)
    expect(screen.getByLabelText(/local \(timestamp\)/).value).toMatch(/^2026-01-01T09:30/)
})

it('keeps Advanced open after the last nested path is cleared', () => {
    const { container, rerender } = render(<AdvancedCardData card={{ rowsPath: 'payload.rows', params: {} }} onChange={() => {}} />)
    expect(container.querySelector('details').open).toBe(true)
    rerender(<AdvancedCardData card={{ params: {} }} onChange={() => {}} />)
    expect(container.querySelector('details').open).toBe(true)
})

it('expands exponential numeric choices to plain decimal strings accepted by the server and matches them on reopen', () => {
    const specs = [{ name: 'rate', type: 'numeric', allowedValues: [0.0000001, 1e21] }]
    const { unmount } = render(<Form specs={specs} />)
    const select = screen.getByLabelText(/rate \(numeric\)/)
    expect(screen.getByRole('option', { name: '0.0000001' })).toBeTruthy()
    expect(screen.getByRole('option', { name: '1000000000000000000000' })).toBeTruthy()
    fireEvent.change(select, { target: { value: '0' } })
    const saved = JSON.parse(screen.getByRole('status').textContent)
    expect(saved.rate).toBe('0.0000001')
    expect(saved.rate).toMatch(/^-?\d+(\.\d+)?$/)
    unmount()
    render(<Form specs={specs} initial={saved} />)
    expect(screen.getByLabelText(/rate \(numeric\)/).value).toBe('0')
})

it('preserves microsecond PostgreSQL timestamp and timestamptz values visibly and opens Advanced', () => {
    const specs = [
        { name: 'local', type: 'timestamp' },
        { name: 'instant', type: 'timestamptz' }
    ]
    const initial = { local: '2026-12-28T09:30:00.123456', instant: '2026-12-28T09:30:00.123456Z' }
    const { container } = render(
        <>
            <Form specs={specs} initial={initial} />
            <AdvancedCardData card={{ params: initial }} specs={specs} onChange={() => {}} />
        </>
    )
    expect(screen.getByLabelText(/local \(timestamp\)/).value).toBe('2026-12-28T09:30:00.123456')
    expect(screen.getByLabelText(/instant \(timestamptz\)/).value).toBe('2026-12-28T09:30:00.123456')
    expect(screen.getByLabelText('instant time zone').value).toBe('Z')
    expect(container.querySelector('details').open).toBe(true)
})

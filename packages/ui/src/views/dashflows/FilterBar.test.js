/** @jest-environment jsdom */
import { fireEvent, render, screen, within, act } from '@testing-library/react'
import PropTypes from 'prop-types'
import FilterBar from './FilterBar'
import useFilteredView from './useFilteredView'
const region = {
    id: 'region',
    label: 'Region',
    scope: 'dashboard',
    kind: 'value',
    type: 'text',
    allowedValues: ['ALL', 'EMEA', 'APAC'],
    defaultValue: 'ALL',
    affectedCardIds: ['a', 'b']
}
const local = { ...region, id: 'local', scope: 'card', affectedCardIds: ['a'], paramName: 'area', overrides: { value: 'region' } }
function Viewer({ descriptors, client }) {
    const controller = useFilteredView({ client, id: 'synthetic', publicationId: 'publication', snapshot: 'snapshot', descriptors })
    return (
        <>
            <FilterBar controller={controller} cards={[{ id: 'a', title: 'Synthetic card' }]} />
            <FilterBar controller={controller} cardId='a' />
            <output>{JSON.stringify(controller.state.cardOverrides)}</output>
        </>
    )
}
Viewer.propTypes = { descriptors: PropTypes.array, client: PropTypes.object }
const client = () => ({
    get: jest.fn(() => {
        throw Error('No catalog allowed')
    }),
    post: jest.fn(() => new Promise(() => {}))
})
test('default chips, native booleans, precise numbers, descriptor-only controls and frozen absence', () => {
    const c = client()
    const { rerender } = render(
        <Viewer
            client={c}
            descriptors={[
                { ...region, id: 'active', label: 'Active', type: 'bool', defaultValue: false, allowedValues: [true, false] },
                {
                    ...region,
                    id: 'amount',
                    label: 'Amount',
                    type: 'numeric',
                    defaultValue: '0.10000000000000000001',
                    allowedValues: undefined
                }
            ]}
        />
    )
    expect(screen.getByText('Active: No')).toBeTruthy()
    expect(screen.getByLabelText(/Active \(bool\)/).value).toBe('1')
    expect(screen.getByLabelText(/Amount/).value).toBe('0.10000000000000000001')
    expect(c.get).not.toHaveBeenCalled()
    rerender(<Viewer client={c} descriptors={[]} />)
    expect(screen.queryByText('Filters · updates data')).toBeNull()
})
test('card controls follow dashboard values and keep an explicit default override', () => {
    render(<Viewer client={client()} descriptors={[region, local]} />)
    fireEvent.change(screen.getAllByLabelText(/Region \(text\)/)[0], { target: { value: '1' } })
    const card = screen.getByRole('region', { name: 'Card filters' })
    expect(within(card).getByText('Following Region')).toBeTruthy()
    expect(within(card).getByLabelText(/Region \(text\)/).value).toBe('1')
    fireEvent.change(within(card).getByLabelText(/Region \(text\)/), { target: { value: '0' } })
    expect(within(card).getByText('Overrides Region')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('"area":"ALL"')
    fireEvent.click(screen.getByRole('button', { name: 'Use dashboard value' }))
    expect(screen.getByRole('status').textContent).toBe('{}')
    expect(within(card).getByText('Following Region')).toBeTruthy()
})
test('range controls use separate displayed-day constraints and Apply refuses an invalid pair', () => {
    const d = {
        id: 'dates',
        label: 'Dates',
        scope: 'dashboard',
        kind: 'date-range',
        type: 'date',
        affectedCardIds: ['a'],
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: {
            start: { required: true, min: '2026-01-01', max: '2026-10-01' },
            end: { required: false, allowedValues: ['2026-10-31', '2026-12-31'] }
        }
    }
    const c = client()
    render(<Viewer client={c} descriptors={[d]} />)
    const start = screen.getByLabelText(/From \(date\)/),
        end = screen.getByLabelText(/Through \(date\)/)
    expect(start.type).toBe('date')
    expect(start.min).toBe('2026-01-01')
    expect(start.max).toBe('2026-10-01')
    expect(start.required).toBe(true)
    expect(end.tagName).toBe('SELECT')
    expect(end.required).toBe(false)
    expect(
        within(end)
            .getAllByRole('option')
            .map((o) => o.textContent)
    ).toEqual(['Choose…', '2026-10-31', '2026-12-31'])
    fireEvent.change(start, { target: { value: '2026-11-01' } })
    expect(screen.getByRole('button', { name: 'Apply' }).disabled).toBe(true)
    expect(c.post).not.toHaveBeenCalled()
})
test('per-slot mixed shapes and time zones show following labels without invented values', () => {
    const d = {
        ...local,
        id: 'range',
        label: 'Local range',
        kind: 'date-range',
        type: 'date',
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: { start: {}, end: {} },
        overrides: { start: 'region', end: 'ending' }
    }
    render(<Viewer client={client()} descriptors={[region, { ...region, id: 'ending', label: 'End day' }, d]} />)
    const card = screen.getByRole('region', { name: 'Card filters' })
    expect(within(card).getByText('From: following Region')).toBeTruthy()
    expect(within(card).getByText('Through: following End day')).toBeTruthy()
    expect(within(card).getByLabelText(/From \(date\)/).value).toBe('')
    expect(within(card).getByLabelText(/Through \(date\)/).value).toBe('')
})
test('dependent options honor per-card parent overrides, clear invalid children and require Apply', () => {
    jest.useFakeTimers()
    const child = {
        ...region,
        id: 'city',
        label: 'City',
        dependsOn: 'region',
        allowedValues: ['Paris', 'Tokyo'],
        defaultValue: 'Paris',
        choicesByParent: { ALL: ['Paris', 'Tokyo'], EMEA: ['Paris'], APAC: ['Tokyo'] }
    }
    const c = client()
    render(<Viewer client={c} descriptors={[region, local, child]} />)
    fireEvent.change(screen.getAllByLabelText(/Region \(text\)/)[0], { target: { value: '2' } })
    expect(screen.getByText(/Cleared: not available for APAC/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Apply' }).every((b) => b.disabled)).toBe(true)
    const city = screen.getByLabelText(/City \(text\)/)
    expect(within(city).queryByRole('option', { name: 'Paris' })).toBeNull()
    fireEvent.change(city, { target: { value: '0' } })
    act(() => jest.advanceTimersByTime(1000))
    expect(c.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Apply' })[0])
    expect(c.post).toHaveBeenCalledTimes(1)
    jest.useRealTimers()
})
test('Escape inside a filter input does not reach studio keyboard handlers', () => {
    const parent = jest.fn()
    window.addEventListener('keydown', parent)
    const { container } = render(<Viewer client={client()} descriptors={[region]} />)
    fireEvent.keyDown(container.querySelector('select'), { key: 'Escape' })
    expect(parent).not.toHaveBeenCalled()
    window.removeEventListener('keydown', parent)
})

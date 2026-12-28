/** @jest-environment jsdom */
import { fireEvent, render, screen, within, act } from '@testing-library/react'
import PropTypes from 'prop-types'
import FilterBar from './FilterBar'
import useFilteredView from './useFilteredView'
import dependentDescriptors from './__fixtures__/dependent-descriptors.json'
import splitRangeDescriptors from './__fixtures__/split-range-descriptors.json'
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
const range = {
    id: 'dates',
    label: 'Dates',
    scope: 'dashboard',
    affectedCardIds: ['a'],
    kind: 'date-range',
    type: 'date',
    defaultValue: { start: '2026-01-01', end: '2026-12-31' },
    range: { start: {}, end: {} }
}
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

test('split-range serialized descriptors follow each slot, submit overrides and restore dashboard values', async () => {
    jest.useFakeTimers()
    try {
        const c = client()
        render(<Viewer client={c} descriptors={splitRangeDescriptors} />)
        const card = screen.getByRole('region', { name: 'Card filters' })
        const assertFollowing = () => {
            expect(within(card).getByText('From: following Start')).toBeTruthy()
            expect(within(card).getByText('Through: following End')).toBeTruthy()
            expect(within(card).getByLabelText(/From \(date\)/).value).toBe('')
            expect(within(card).getByLabelText(/Through \(date\)/).value).toBe('')
        }
        assertFollowing()
        expect(screen.getByText('Start: 2026-01-01')).toBeTruthy()
        expect(screen.getByText('End: 2026-12-31')).toBeTruthy()
        fireEvent.change(screen.getByLabelText(/Start \(date\)/), { target: { value: '2026-10-01' } })
        await act(async () => jest.advanceTimersByTime(400))
        expect(c.post).toHaveBeenCalledTimes(1)
        expect(c.post.mock.calls[0][1]).toMatchObject({ selections: { s: '2026-10-01' }, cardOverrides: {}, cards: ['a', 'b'] })
        fireEvent.change(within(card).getByLabelText(/From \(date\)/), { target: { value: '2026-11-01' } })
        fireEvent.change(within(card).getByLabelText(/Through \(date\)/), { target: { value: '2026-11-30' } })
        fireEvent.click(within(card).getByRole('button', { name: 'Apply' }))
        expect(c.post).toHaveBeenCalledTimes(2)
        expect(c.post.mock.calls[1][1]).toMatchObject({
            selections: { s: '2026-10-01' },
            cardOverrides: { a: { start_date: { start: '2026-11-01', end: '2026-11-30' } } }
        })
        expect(within(card).getByText('Overrides Start and End')).toBeTruthy()
        fireEvent.click(within(card).getByRole('button', { name: 'Use dashboard value' }))
        fireEvent.click(within(card).getByRole('button', { name: 'Apply' }))
        expect(c.post).toHaveBeenCalledTimes(3)
        expect(c.post.mock.calls[2][1].cardOverrides).toEqual({})
        expect(c.post.mock.calls[2][1].selections).toEqual({ s: '2026-10-01' })
        expect(c.post.mock.calls[2][1].generation).toBeGreaterThan(c.post.mock.calls[1][1].generation)
        assertFollowing()
        expect(c.get).not.toHaveBeenCalled()
    } finally {
        jest.useRealTimers()
    }
})
test('dependent serialized descriptors clear invalid choices and submit only the declared pair on Apply', () => {
    jest.useFakeTimers()
    try {
        const c = client()
        render(<Viewer client={c} descriptors={dependentDescriptors} />)
        const country = screen.getByLabelText(/Country \(text\)/)
        expect(within(country).getByRole('option', { name: 'France' })).toBeTruthy()
        expect(within(country).queryByRole('option', { name: 'Canada' })).toBeNull()
        fireEvent.change(screen.getByLabelText(/Region \(text\)/), { target: { value: '1' } })
        expect(screen.getByText(/Cleared: not available for AMER/)).toBeTruthy()
        expect(screen.getAllByRole('button', { name: 'Apply' }).every((b) => b.disabled)).toBe(true)
        expect(within(country).queryByRole('option', { name: 'France' })).toBeNull()
        expect(within(country).getByRole('option', { name: 'Canada' })).toBeTruthy()
        act(() => jest.advanceTimersByTime(1000))
        expect(c.post).not.toHaveBeenCalled()
        fireEvent.change(country, { target: { value: '0' } })
        expect(screen.getAllByRole('button', { name: 'Apply' }).every((b) => !b.disabled)).toBe(true)
        fireEvent.click(screen.getAllByRole('button', { name: 'Apply' })[0])
        expect(c.post).toHaveBeenCalledTimes(1)
        expect(c.post.mock.calls[0][1].selections).toEqual({ region: 'AMER', country: 'Canada' })
        expect(c.get).not.toHaveBeenCalled()
    } finally {
        jest.useRealTimers()
    }
})
test('Escape inside a filter input does not reach studio keyboard handlers', () => {
    const parent = jest.fn()
    window.addEventListener('keydown', parent)
    const { container } = render(<Viewer client={client()} descriptors={[region]} />)
    fireEvent.keyDown(container.querySelector('select'), { key: 'Escape' })
    expect(parent).not.toHaveBeenCalled()
    window.removeEventListener('keydown', parent)
})

test.each([
    ['Cancel', '2026-10-01'],
    ['Cancel', ''],
    ['Escape', '2026-10-01'],
    ['Escape', '']
])('%s discards a range edit (%s) and retains the last applied EMEA selection without a request', async (action, startValue) => {
    jest.useFakeTimers()
    const parent = jest.fn()
    window.addEventListener('keydown', parent)
    try {
        const c = client()
        c.post.mockImplementation(async (_url, body) => ({ data: { generation: body.generation, publication: 'publication', cards: [] } }))
        render(<Viewer client={c} descriptors={[region, range]} />)
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
        const selection = screen.getByLabelText(/Region \(text\)/)
        fireEvent.change(selection, { target: { value: '1' } })
        await act(async () => jest.advanceTimersByTime(400))
        expect(c.post).toHaveBeenCalledTimes(1)
        expect(c.post.mock.calls[0][1].selections).toEqual({ region: 'EMEA' })
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
        const start = screen.getByLabelText(/From \(date\)/)
        fireEvent.change(start, { target: { value: startValue } })
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
        if (!startValue) expect(screen.getByRole('button', { name: 'Apply' }).disabled).toBe(true)
        if (action === 'Cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        else fireEvent.keyDown(start, { key: 'Escape' })
        expect(start.value).toBe('2026-01-01')
        expect(selection.value).toBe('1')
        expect(screen.getByText('Region: EMEA')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
        await act(async () => jest.advanceTimersByTime(1000))
        expect(c.post).toHaveBeenCalledTimes(1)
        expect(c.get).not.toHaveBeenCalled()
        expect(parent).not.toHaveBeenCalled()
    } finally {
        window.removeEventListener('keydown', parent)
        jest.useRealTimers()
    }
})

test('Escape in a dependent select discards an unapplied selection', () => {
    const child = {
        ...region,
        id: 'city',
        label: 'City',
        dependsOn: 'region',
        defaultValue: 'Paris',
        allowedValues: ['Paris', 'Tokyo'],
        choicesByParent: { ALL: ['Paris', 'Tokyo'], EMEA: ['Paris'], APAC: ['Tokyo'] }
    }
    const c = client()
    render(<Viewer client={c} descriptors={[region, child]} />)
    const city = screen.getByLabelText(/City \(text\)/)
    fireEvent.change(city, { target: { value: '1' } })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    fireEvent.keyDown(city, { key: 'Escape' })
    expect(city.value).toBe('0')
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(c.post).not.toHaveBeenCalled()
})

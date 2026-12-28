/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import FieldSelect, { TableFields } from './FieldSelect'
const source = {
    columns: [
        { name: 'category', type: 'text' },
        { name: 'date', type: 'date' },
        { name: 'amount', type: 'numeric' },
        { name: 'count', type: 'int8' }
    ]
}
it('lists compatible fields, prefers a trend time axis and requires numeric scatter axes', () => {
    const { rerender } = render(<FieldSelect card={{ kind: 'trend' }} slot='labelField' source={source} onChange={() => {}} />)
    expect(screen.getAllByRole('option')[1].value).toBe('date')
    rerender(<FieldSelect card={{ kind: 'scatter' }} slot='labelField' source={source} onChange={() => {}} />)
    expect(screen.getAllByRole('option').map((o) => o.value)).toEqual(['', 'amount', 'count'])
    expect(screen.getByRole('combobox').tagName).toBe('SELECT')
})
it('explains absent numeric columns and preserves an uncatalogued saved binding beside the server problem', () => {
    render(
        <FieldSelect
            card={{ kind: 'metric', valueField: 'saved' }}
            slot='valueField'
            source={{ columns: [{ name: 'payload', type: 'jsonb' }] }}
            problems={[{ field: 'valueField', message: 'Select a tested numeric field.' }]}
            onChange={() => {}}
        />
    )
    expect(screen.getByRole('combobox').value).toBe('saved')
    expect(screen.getByText(/Not a tested column/)).toBeTruthy()
    expect(screen.getByText('Select a tested numeric field.')).toBeTruthy()
    expect(screen.getByText('This source has no numeric column. Choose another source or a table card.')).toBeTruthy()
})
it('preserves nested bindings across mode switches and accepts safe manual fields without role restrictions', () => {
    const change = jest.fn()
    const card = { kind: 'bar', rowsPath: 'payload.rows', valueField: 'amount' }
    const { rerender } = render(
        <FieldSelect
            card={card}
            slot='valueField'
            source={{ columns: [{ name: 'payload', type: 'jsonb' }] }}
            suggestions={['preview_key']}
            onChange={change}
        />
    )
    expect(screen.getByLabelText('Field inside nested rows · Value field').value).toBe('amount')
    fireEvent.change(screen.getByLabelText('Field inside nested rows · Value field'), { target: { value: 'total' } })
    expect(change).toHaveBeenCalledWith('total')
    expect(screen.getByText('Nested fields are checked when the dashboard is refreshed.')).toBeTruthy()
    rerender(
        <FieldSelect
            card={{ ...card, rowsPath: '', valueField: 'total' }}
            slot='valueField'
            source={{ columns: [{ name: 'payload', type: 'jsonb' }] }}
            onChange={change}
        />
    )
    expect(screen.getByRole('combobox').value).toBe('total')
    expect(screen.getByText(/Not a tested column/)).toBeTruthy()
})
it('uses derived output columns and excludes the chosen label from series', () => {
    const { rerender } = render(
        <FieldSelect
            card={{ kind: 'metric', aggregateSql: 'SELECT COUNT(*) AS total FROM source' }}
            slot='valueField'
            source={source}
            outputColumns={[{ name: 'total', type: 'int8' }]}
            onChange={() => {}}
        />
    )
    expect(screen.getAllByRole('option').map((o) => o.value)).toEqual(['', 'total'])
    rerender(<FieldSelect card={{ kind: 'stacked', labelField: 'category' }} slot='seriesField' source={source} onChange={() => {}} />)
    expect(screen.queryByRole('option', { name: /category/ })).toBeNull()
})

it('keeps every saved table column visible and prunes priority bindings on explicit removal', () => {
    const onChange = jest.fn()
    render(
        <TableFields
            card={{ kind: 'table', columns: ['amount', 'saved_column'], priorityColumns: ['saved_column'] }}
            source={source}
            onChange={onChange}
        />
    )
    expect(screen.getByRole('option', { name: 'saved_column · Not a tested column' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove column saved_column' }))
    expect(onChange).toHaveBeenCalledWith({ columns: ['amount'], priorityColumns: undefined })
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import SourceTable from './SourceTable'
jest.mock('./AccountReport', () => ({ accountIdentity: () => null }))

const makeRows = (count) =>
    Array.from({ length: count }, (_, i) => ({
        name: `Item ${String(i + 1).padStart(3, '0')}`,
        amount: (count - i) * 10
    }))

describe('SourceTable pagination', () => {
    it('paginates with default pageSize 100, navigates pages, changes page size, and resets on sort/filter', () => {
        const rows = makeRows(135)
        const { rerender } = render(createElement(SourceTable, { rows, paginate: true, pageSize: 100 }))

        expect(screen.getByText('Showing 1–100 of 135')).toBeTruthy()
        expect(screen.getByText('Item 001')).toBeTruthy()
        expect(screen.getByText('Item 100')).toBeTruthy()
        expect(screen.queryByText('Item 101')).toBeNull()
        expect(screen.getByRole('button', { name: 'Previous page' }).disabled).toBe(true)
        expect(screen.getByRole('button', { name: 'Next page' }).disabled).toBe(false)

        // Next page
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
        expect(screen.getByText('Showing 101–135 of 135')).toBeTruthy()
        expect(screen.getByText('Item 101')).toBeTruthy()
        expect(screen.getByText('Item 135')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Next page' }).disabled).toBe(true)
        expect(screen.getByRole('button', { name: 'Previous page' }).disabled).toBe(false)

        // Sorting resets to page 1
        fireEvent.click(screen.getByRole('button', { name: /Amount/i }))
        expect(screen.getByText('Showing 1–100 of 135')).toBeTruthy()

        // Navigate to page 2, then filter (new rows prop) resets to page 1
        fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
        expect(screen.getByText('Showing 101–135 of 135')).toBeTruthy()
        rerender(createElement(SourceTable, { rows: makeRows(110), paginate: true, pageSize: 100 }))
        expect(screen.getByText('Showing 1–100 of 110')).toBeTruthy()

        // Changing page size to 25 resets to page 1
        fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '25' } })
        expect(screen.getByText('Showing 1–25 of 110')).toBeTruthy()
    })

    it('hides pager footer when rows fit on one default page', () => {
        render(createElement(SourceTable, { rows: makeRows(10), paginate: true, pageSize: 100 }))
        expect(screen.queryByRole('navigation', { name: 'Table pages' })).toBeNull()
        expect(screen.getByText('Item 010')).toBeTruthy()
    })
})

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

describe('SourceTable readability, grain, banners, and compact columns', () => {
    it('toggles aria-expanded on prose cells when clicked', () => {
        const longNote = 'Detailed quarterly review note describing onboarding milestones and renewal follow-up steps for this account.'
        render(
            createElement(SourceTable, {
                rows: [{ account_name: 'Synthetic Corp', meeting_notes: longNote }],
                paginate: true
            })
        )
        const proseBtn = screen.getByRole('button', { name: longNote })
        expect(proseBtn.getAttribute('aria-expanded')).toBe('false')
        fireEvent.click(proseBtn)
        expect(proseBtn.getAttribute('aria-expanded')).toBe('true')
        fireEvent.click(proseBtn)
        expect(proseBtn.getAttribute('aria-expanded')).toBe('false')
    })

    it('infers row grain from explicit card.grain or row keys', () => {
        const { inferRowGrain } = require('./presentation')
        expect(inferRowGrain({ grain: 'renewals' }, [{ account_id: '001' }])).toBe('renewals')
        expect(inferRowGrain({}, [{ opportunity_id: '006' }])).toBe('opportunities')
        expect(inferRowGrain({}, [{ ticket_id: 'T-1' }])).toBe('tickets')
        expect(inferRowGrain({}, [{ account_name: 'Synthetic Corp' }])).toBe('accounts')
        expect(inferRowGrain({}, [{ code: 'X' }])).toBe('records')
    })

    it('updates selection and report banners immediately when changing Rows per page', () => {
        const rows = Array.from({ length: 120 }, (_, i) => ({
            account_name: `Account ${i + 1}`,
            amount: (i + 1) * 100
        }))
        render(
            createElement(SourceTable, {
                rows,
                paginate: true,
                pageSize: 100,
                isReport: true,
                selection: { shown: 120, total: 350 }
            })
        )
        expect(screen.getByText(/Showing 100 of 120 report accounts per page/)).toBeTruthy()
        expect(screen.getByText(/Showing up to 100 per page · 120 of 350 stored accounts in scope/)).toBeTruthy()

        fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '25' } })
        expect(screen.getByText(/Showing 25 of 120 report accounts per page/)).toBeTruthy()
        expect(screen.getByText(/Showing up to 25 per page · 120 of 350 stored accounts in scope/)).toBeTruthy()
    })

    it('toggles between All and Compact columns when table has more than 6 columns', () => {
        const wideRow = {
            account_name: 'Synthetic Corp',
            risk_tier: 'High',
            acv: 50000,
            renewal_date: '2026-09-01',
            account_owner: 'Alex',
            next_action: 'Schedule QBR',
            theater: 'NA',
            segment: 'Enterprise'
        }
        render(
            createElement(SourceTable, {
                rows: [wideRow],
                card: { priorityColumns: ['account_name', 'risk_tier', 'acv'] }
            })
        )
        expect(screen.getAllByRole('columnheader')).toHaveLength(8)
        fireEvent.click(screen.getByRole('button', { name: 'Compact (3 cols)' }))
        expect(screen.getAllByRole('columnheader')).toHaveLength(3)
        fireEvent.click(screen.getByRole('button', { name: 'All (8 cols)' }))
        expect(screen.getAllByRole('columnheader')).toHaveLength(8)
    })
})

describe('SourceTable Item 5B click separation and selectAnyRow', () => {
    it('keeps prose expand separate from onAccount inspect links and passes original row index', () => {
        const onAccount = jest.fn()
        const longNote = 'Detailed quarterly review note describing onboarding milestones and renewal follow-up steps for this account.'
        render(
            createElement(SourceTable, {
                rows: [{ account_name: 'Synthetic Corp', meeting_notes: longNote }],
                card: { kind: 'table', title: 'Notes' },
                onAccount
            })
        )
        const proseBtn = screen.getByRole('button', { name: longNote })
        fireEvent.click(proseBtn)
        expect(proseBtn.getAttribute('aria-expanded')).toBe('true')
        expect(onAccount).not.toHaveBeenCalled()

        fireEvent.click(screen.getByRole('button', { name: /Inspect Account Synthetic Corp/i }))
        expect(onAccount).toHaveBeenCalledWith({ account_name: 'Synthetic Corp', meeting_notes: longNote }, 0)
    })

    it('makes generic detail rows selectable only when selectAnyRow is true', () => {
        const onAccount = jest.fn()
        const rows = [{ status: 'Open', notes: 'Full meeting note text' }]
        const { rerender } = render(createElement(SourceTable, { rows, detail: true, onAccount }))
        expect(screen.queryByRole('button', { name: /Open/i })).toBeNull()

        rerender(createElement(SourceTable, { rows, detail: true, selectAnyRow: true, onAccount }))
        fireEvent.click(screen.getByRole('button', { name: /Open/i }))
        expect(onAccount).toHaveBeenCalledWith(rows[0], 0)
    })
})

describe('SourceTable safe clickable external URL links (Item 9B)', () => {
    it('renders safe URLs in non-first card columns as external anchors, even when > 80 chars, while keeping first column and account_name as buttons', () => {
        const longUrl = 'https://crm.example.com/lightning/r/Account/001000000000001AAA/view?session=secret_tok_999'
        const onAccount = jest.fn()
        const { container } = render(
            createElement(SourceTable, {
                card: { id: 'card-1', title: 'Accounts', type: 'table' },
                selectedColumns: ['primary_url', 'account_name', 'crm_url'],
                onAccount,
                allowName: true,
                rows: [
                    {
                        primary_url: 'https://primary.example.com/item/1',
                        account_name: 'https://acct.example.com/org',
                        crm_url: longUrl
                    }
                ]
            })
        )
        const anchors = container.querySelectorAll('a.df-ext-link')
        expect(anchors).toHaveLength(1)
        const link = anchors[0]
        expect(link.getAttribute('href')).toBe(longUrl)
        expect(link.getAttribute('target')).toBe('_blank')
        expect(link.getAttribute('rel')).toBe('noopener noreferrer')
        expect(link.getAttribute('referrerpolicy')).toBe('no-referrer')
        expect(link.getAttribute('title')).toBe(longUrl)
        expect(link.textContent).not.toContain('secret_tok_999')
        expect(container.querySelectorAll('button.df-cell-prose')).toHaveLength(0)
        expect(container.querySelectorAll('button.df-account-link')).toHaveLength(2)
    })

    it('renders a URL in the first column as an anchor when onAccount is omitted (Studio preview)', () => {
        const { container } = render(
            createElement(SourceTable, {
                rows: [{ link_url: 'https://example.com/preview', name: 'Row 1' }]
            })
        )
        const link = container.querySelector('a.df-ext-link')
        expect(link).not.toBeNull()
        expect(link.getAttribute('href')).toBe('https://example.com/preview')
    })

    it('stops click propagation on external links in detail selectAnyRow tables without firing onAccount or wrapper clicks', () => {
        const onAccount = jest.fn()
        const wrapperClick = jest.fn()
        const { container } = render(
            createElement(
                'div',
                { onClick: wrapperClick },
                createElement(SourceTable, {
                    detail: true,
                    selectAnyRow: true,
                    onAccount,
                    rows: [
                        {
                            title: 'Renewal Call',
                            recording_url: 'https://meetings.example.com/rec/42?auth=xyz'
                        }
                    ]
                })
            )
        )
        const link = container.querySelector('a.df-ext-link')
        expect(link).not.toBeNull()
        fireEvent.click(link)
        expect(onAccount).not.toHaveBeenCalled()
        expect(wrapperClick).not.toHaveBeenCalled()
    })

    it('renders unsafe URLs as inert plain text with zero anchor elements', () => {
        const { container } = render(
            createElement(SourceTable, {
                rows: [
                    {
                        a: 'javascript:alert(1)',
                        b: 'data:text/html,<b>x</b>',
                        c: '//evil.com/phish',
                        d: 'https://user:pass@evil.com/x'
                    }
                ]
            })
        )
        expect(container.querySelectorAll('a')).toHaveLength(0)
        expect(container.textContent).toContain('javascript:alert(1)')
    })
})

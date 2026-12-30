/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import GuidedCard from './GuidedCard'

const definition =
    'A tested dataset is data that has already been checked and saved for dashboards — an uploaded spreadsheet or a saved SQL dataset.'
const props = { sources: [], onClose: jest.fn(), onChoose: jest.fn() }

it('explains empty datasets, disables Next and links to dataset creation within the app', () => {
    render(
        <MemoryRouter initialEntries={['/wizard']}>
            <Routes>
                <Route
                    path='/wizard'
                    element={<GuidedCard {...props} createHref='/dashflows-sql?harness=synthetic' createLabel='Create a SQL dataset' />}
                />
                <Route path='/dashflows-sql' element={<h1>Create dataset destination</h1>} />
            </Routes>
        </MemoryRouter>
    )
    const empty = within(screen.getByTestId('df-wizard-empty'))
    expect(empty.getByText('No tested datasets yet.')).toBeTruthy()
    expect(empty.getByText(definition)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true)
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(empty.getByRole('link', { name: 'Create a SQL dataset' }))
    expect(screen.getByRole('heading', { name: 'Create dataset destination' })).toBeTruthy()
})

it('runs the upload action and displays a creation error without closing the wizard', () => {
    const onCreate = jest.fn()
    render(
        <GuidedCard {...props} onCreate={onCreate} createLabel='Upload a spreadsheet' createError='Recover the backed-up draft first.' />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Upload a spreadsheet' }))
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent).toBe('Recover the backed-up draft first.')
    expect(screen.getByRole('dialog')).toBeTruthy()
})

it('keeps dataset help visible when searching a populated list', () => {
    render(<GuidedCard {...props} sources={[{ key: 'synthetic', name: 'Synthetic', specialist: 'Analyst' }]} />)
    expect(screen.getByRole('combobox', { name: 'Search datasets' })).toBeTruthy()
    expect(screen.getByText(definition)).toBeTruthy()
    expect(screen.queryByTestId('df-wizard-empty')).toBeNull()
})

it.each(['cuttlely', 'paper', 'brand', undefined])('carries the optional %s theme and brand accent on its paper', (theme) => {
    render(<GuidedCard {...props} theme={theme} accent='var(--synthetic-accent)' />)
    const paper = screen.getByRole('dialog')
    expect(paper.getAttribute('data-df-theme')).toBe(theme || null)
    expect(paper.classList.contains('df-dialog')).toBe(true)
    expect(paper.style.getPropertyValue('--df-accent')).toBe(theme === 'brand' ? 'var(--synthetic-accent)' : '')
})

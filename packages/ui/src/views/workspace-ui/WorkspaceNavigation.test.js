/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen, within } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { MemoryRouter } from 'react-router-dom'
import WorkspaceNavigation from './WorkspaceNavigation'
import { areas, areaSubtitles, home } from './navigation'

jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true, hasDisplay: () => true }) }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ config: { DASH_FLOWS: true } }) }))
jest.mock('./WorkspaceTools', () => ({ toolIcon: () => () => null }))

function show(mode) {
    return render(
        <ThemeProvider theme={createTheme({ palette: { mode } })}>
            <MemoryRouter initialEntries={['/workspace/home']}>
                <WorkspaceNavigation />
            </MemoryRouter>
        </ThemeProvider>
    )
}

it.each(['light', 'dark'])('shows a subtitle and tooltip for each area in %s', (mode) => {
    show(mode)
    for (const area of [home, ...areas]) {
        const row = screen.getByRole('link', { name: new RegExp(area.title) })
        expect(within(row).getByText(areaSubtitles[area.slug])).toBeTruthy()
        expect(row.getAttribute('title')).toEqual(expect.any(String))
        expect(row.getAttribute('title').length).toBeGreaterThan(20)
        expect(row.getAttribute('href')).toBe(area.path)
        expect(within(row).getByText(area.action)).toBeTruthy()
    }
    expect(screen.getByRole('link', { name: /Cuttlely/ }).getAttribute('title')).toBe(
        'Your home page: pick up recent work or start something new.'
    )
})

it('links Docs and the guide walkthroughs in a new tab', () => {
    show('light')
    const help = screen.getByRole('navigation', { name: 'Help' })
    expect(within(help).getByRole('heading', { name: 'Help' })).toBeTruthy()
    for (const [title, href] of [
        ['Docs', 'https://cuttlely.com/docs/'],
        ['Tutorials', 'https://cuttlely.com/docs/how-to/#video-walkthroughs']
    ]) {
        const link = within(help).getByRole('link', { name: `${title} (opens in a new tab)` })
        expect(link.getAttribute('href')).toBe(href)
        expect(link.getAttribute('target')).toBe('_blank')
        expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
})

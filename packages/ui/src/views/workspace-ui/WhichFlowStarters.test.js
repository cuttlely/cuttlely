/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import fs from 'fs'
import path from 'path'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { MemoryRouter, useLocation } from 'react-router-dom'
import WhichFlow from '@/ui-component/flow/WhichFlow'

let mockPermissions
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        hasPermission: (keys) => keys.split(',').some((key) => mockPermissions.includes(key)),
        hasDisplay: () => true
    })
}))
jest.mock('@/ui-component/flow/AppHero', () => () => null)
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ config: {} }) }))

function Address() {
    const location = useLocation()
    return <output data-testid='address'>{location.pathname + location.search}</output>
}

function show(kind, mode = 'light') {
    return render(
        <ThemeProvider theme={createTheme({ palette: { mode } })}>
            <MemoryRouter>
                <WhichFlow pinned kind={kind} />
                <Address />
            </MemoryRouter>
        </ThemeProvider>
    )
}

beforeEach(() => {
    localStorage.clear()
    mockPermissions = ['chatflows:create', 'agentflows:create', 'templates:marketplace']
})

it.each(['light', 'dark'])("shows working examples for the page's kind in %s", (mode) => {
    show('harness', mode)
    const starters = screen.getByTestId('starter-templates')
    expect(within(starters).getAllByRole('button', { name: /^Use the .* example$/ })).toHaveLength(2)
    expect(within(starters).getAllByText(/You'll need:/)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Use the Calculator Harness example' }))
    expect(screen.getByTestId('address').textContent).toBe('/marketplaces?use=Harness%3ACalculator%20Harness')
})

it.each([
    ['chatflow', 'Conversation Chain', 'Chatflow'],
    ['agentflow', 'Translator', 'AgentflowV2'],
    ['etl', 'Bakery Handbook', 'ETL']
])('shows the %s examples and browse link', (kind, name, type) => {
    show(kind)
    expect(screen.getByRole('button', { name: `Use the ${name} example` })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Browse all .* templates$/ }))
    expect(screen.getByTestId('address').textContent).toBe(`/marketplaces?type=${type}`)
})

it('hides examples without templates:marketplace', () => {
    mockPermissions = ['chatflows:create', 'templates:custom']
    show('harness')
    expect(screen.queryByTestId('starter-templates')).toBeNull()
    expect(screen.queryByText('Or start from a working example')).toBeNull()
    expect(screen.queryByRole('button', { name: /Use the .* example/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Browse all Harness templates' }))
    expect(screen.getByTestId('address').textContent).toBe('/marketplaces?type=Harness')
})

it('renders no examples without kind', () => {
    show()
    expect(screen.queryByTestId('starter-templates')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Browse all .* templates$/ })).toBeNull()
    expect(screen.getByText('What are you building?')).toBeTruthy()
})

it('each landing page passes its kind and the Templates page handles a use link', () => {
    for (const [folder, kind] of [
        ['harnesses', 'harness'],
        ['chatflows', 'chatflow'],
        ['agentflows', 'agentflow'],
        ['etl', 'etl']
    ]) {
        const source = fs.readFileSync(path.join(__dirname, '..', folder, 'index.jsx'), 'utf8')
        expect(source).toMatch(new RegExp('<WhichFlow[^>]*kind=[\'"]' + kind + '[\'"]'))
    }
    const source = fs.readFileSync(path.join(__dirname, '../marketplaces/index.jsx'), 'utf8')
    expect(source).toContain('starterTarget(')
    expect(source).toContain('replace: true')
})

it('Agentflows offers Start from a template', () => {
    const source = fs.readFileSync(path.join(__dirname, '../agentflows/index.jsx'), 'utf8')
    expect(source).toContain('Start from a template')
    expect(source).toContain('/marketplaces?type=AgentflowV2')
})

it.each([
    ['chatflow', true],
    ['harness', true],
    ['agentflow', false],
    ['etl', false]
])('puts the %s examples up front when the page shows the hero (%s)', (kind, hero) => {
    render(
        <ThemeProvider theme={createTheme()}>
            <MemoryRouter>
                <WhichFlow pinned kind={kind} hero={hero} />
            </MemoryRouter>
        </ThemeProvider>
    )
    const starters = screen.getByTestId('starter-templates')
    const chooser = screen.getByText('What are you building?')
    const before = Boolean(starters.compareDocumentPosition(chooser) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before).toBe(hero)
    expect(within(starters).getByText(hero ? 'Start from a working example' : 'Or start from a working example')).toBeTruthy()
    expect(screen.getAllByTestId('starter-templates')).toHaveLength(1)
})

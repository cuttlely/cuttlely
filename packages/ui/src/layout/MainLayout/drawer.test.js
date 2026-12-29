/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { MemoryRouter } from 'react-router-dom'
import { SET_MENU } from '@/store/actions'
import MainLayout from './index'

jest.mock('@/store/constant', () => ({ drawerWidth: 260, headerHeight: 80 }))
jest.mock('@/views/authentication/RecoveryWarningBanner', () => () => null)
jest.mock('@/views/workspace-ui/navigation', () => ({
    ...jest.requireActual('@/views/workspace-ui/navigation'),
    activeArea: () => undefined
}))
jest.mock(
    './Sidebar',
    () =>
        ({ drawerOpen }) =>
            drawerOpen ? 'Workspace navigation' : null
)
jest.mock('./Header', () => {
    const { createElement } = require('react')
    const PropTypes = require('prop-types')
    const { WorkspaceUiPreference } = require('@/views/workspace-ui/preference')

    function Header({ handleLeftDrawerToggle }) {
        return createElement(
            'div',
            null,
            createElement('button', { onClick: handleLeftDrawerToggle }, 'Toggle navigation'),
            createElement(WorkspaceUiPreference)
        )
    }
    Header.propTypes = { handleLeftDrawerToggle: PropTypes.func.isRequired }
    return Header
})

function renderLayout(width, newUi) {
    window.matchMedia = (query) => ({
        matches: width >= Number(query.match(/min-width:([\d.]+)px/)[1]),
        addListener: jest.fn(),
        removeListener: jest.fn()
    })
    localStorage.setItem('cuttlely.workspace-ui.test-user', newUi ? 'new' : 'classic')
    const initialState = {
        auth: { isAuthenticated: true, user: { id: 'test-user' } },
        customization: { opened: true }
    }
    const store = createStore((state = initialState, action) =>
        action.type === SET_MENU ? { ...state, customization: { opened: action.opened } } : state
    )
    render(
        createElement(
            Provider,
            { store },
            createElement(ThemeProvider, { theme: createTheme() }, createElement(MemoryRouter, null, createElement(MainLayout)))
        )
    )
}

test.each([
    [899, true, false],
    [900, true, true],
    [1024, false, false],
    [1200, false, true]
])('at %i px (new UI: %s), navigation defaults to open: %s', (width, newUi, open) => {
    renderLayout(width, newUi)
    expect(Boolean(screen.queryByText('Workspace navigation'))).toBe(open)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation' }))
    expect(Boolean(screen.queryByText('Workspace navigation'))).toBe(!open)
})

test('switching to the new UI opens the menu at laptop widths', () => {
    renderLayout(1024, false)
    fireEvent.click(screen.getByRole('switch', { name: 'Use the New UI' }))
    expect(screen.getByText('Workspace navigation')).toBeTruthy()
})

test('the switch says what it changes', () => {
    renderLayout(1024, false)
    const toggle = screen.getByRole('switch', { name: 'Use the New UI' })
    expect(toggle.textContent).toContain('Off. You are using the Classic sidebar.')
    expect(toggle.textContent).toContain('Your flows and data stay the same.')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(toggle.textContent).toContain('Studio, Chromata, Anchor, Grasp, SQWD')
    expect(toggle.textContent).toContain('Turn off to return to the Classic sidebar.')
})

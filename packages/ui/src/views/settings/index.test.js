/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('react-redux', () => ({
    useSelector: (selector) => selector({ customization: { isOpen: [], borderRadius: 8 } })
}))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ config: { PINNED_QUERIES: true } }) }))
jest.mock('react-perfect-scrollbar', () => ({
    __esModule: true,
    default: ({ children }) => children
}))

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import Settings from './index'

const theme = createTheme()

const renderSettings = async (props) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const anchorEl = document.createElement('button')
    document.body.appendChild(anchorEl)
    await act(async () => {
        root.render(
            createElement(
                ThemeProvider,
                { theme },
                createElement(Settings, {
                    isSettingsOpen: true,
                    anchorEl,
                    onSettingsItemClick: jest.fn(),
                    onUploadFile: jest.fn(),
                    onClose: jest.fn(),
                    ...props
                })
            )
        )
    })
    return { root, container }
}

const menuText = () => document.body.textContent || ''

describe('canvas Settings Schedule item', () => {
    afterEach(() => {
        document.body.innerHTML = ''
    })

    test('a saved harness canvas shows Schedule', async () => {
        const view = await renderSettings({
            chatflow: { id: 'canvas-1', name: 'bakery-team', type: 'HARNESS' },
            isHarnessCanvas: true
        })
        expect(menuText()).toContain('Schedule')
        act(() => view.root.unmount())
    })

    test('an unsaved harness canvas does not show Schedule', async () => {
        const view = await renderSettings({
            chatflow: { name: 'bakery-team', type: 'HARNESS' },
            isHarnessCanvas: true
        })
        expect(menuText()).not.toContain('Schedule')
        act(() => view.root.unmount())
    })

    test.each([
        ['CHATFLOW', { isHarnessCanvas: false, isAgentCanvas: false }],
        ['AGENTFLOW', { isHarnessCanvas: false, isAgentCanvas: true }],
        ['ETL', { isHarnessCanvas: false, isAgentCanvas: false }]
    ])('a saved %s canvas does not show Schedule', async (type, flags) => {
        const view = await renderSettings({
            chatflow: { id: 'canvas-1', name: 'sample', type },
            ...flags
        })
        expect(menuText()).not.toContain('Schedule')
        act(() => view.root.unmount())
    })
})

/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
/* eslint-disable react/prop-types */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
jest.mock('@/hooks/useApi', () => () => ({ data: null, error: null, loading: false, request: jest.fn() }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/hooks/useConfirm', () => {
    const confirm = jest.fn()
    return { __esModule: true, default: () => ({ confirm }) }
})
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: (selector) => selector({ canvas: { isDirty: false, componentNodes: [] }, customization: { isDarkMode: false } })
}))
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }))
jest.mock('@mui/material/useMediaQuery', () => () => false)
jest.mock('@/api/chatflows', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/flowVersions', () => ({
    __esModule: true,
    default: {
        getStatus: jest.fn(() => Promise.resolve({ data: { enabled: false } })),
        listVersions: jest.fn(() => Promise.resolve({ data: { versions: [] } }))
    }
}))
jest.mock('@/api/flowDrafts', () => ({
    __esModule: true,
    default: { discardDraft: jest.fn(), publish: jest.fn() }
}))
jest.mock('@/views/settings', () => {
    const React = require('react')
    return function MockSettings({ onSettingsItemClick, isHarnessCanvas, chatflow }) {
        if (!isHarnessCanvas || !chatflow?.id) return null
        return React.createElement(
            'button',
            {
                type: 'button',
                'data-testid': 'open-harness-schedule',
                onClick: () => onSettingsItemClick('harnessSchedule')
            },
            'Schedule'
        )
    }
})
jest.mock('@/ui-component/flow/FlowiseMigrationWizard', () => () => null)
jest.mock('@/views/canvas/ImportVerifyDialog', () => () => null)
jest.mock('@/ui-component/dialog/SaveChatflowDialog', () => () => null)
jest.mock('@/views/chatflows/APICodeDialog', () => () => null)
jest.mock('@/ui-component/dialog/ViewMessagesDialog', () => () => null)
jest.mock('@/ui-component/dialog/ViewLeadsDialog', () => () => null)
jest.mock('@/ui-component/dialog/ExportAsTemplateDialog', () => () => null)
jest.mock('@/views/vectorstore/UpsertHistoryDialog', () => () => null)
jest.mock('@/ui-component/dialog/ChatflowConfigurationDialog', () => () => null)
jest.mock('@/views/canvas/VersionHistoryDrawer', () => () => null)
jest.mock('@/views/canvas/PublishDialog', () => () => null)
jest.mock('@/views/harnesses/HarnessScheduleDialog', () => {
    const React = require('react')
    return function MockDialog({ open, name, onClose }) {
        if (!open) return null
        return React.createElement(
            'div',
            { 'data-testid': 'harness-schedule-dialog' },
            React.createElement('span', { 'data-testid': 'harness-schedule-name' }, name),
            React.createElement('button', { type: 'button', onClick: onClose }, 'Close')
        )
    }
})

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import CanvasHeader from './CanvasHeader'

const theme = createTheme({
    palette: {
        canvasHeader: {
            deployLight: '#eee',
            deployDark: '#111',
            saveLight: '#eee',
            saveDark: '#111',
            settingsLight: '#eee',
            settingsDark: '#111'
        }
    }
})

const openHeader = async (props) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    await act(async () => {
        root.render(
            createElement(
                ThemeProvider,
                { theme },
                createElement(CanvasHeader, {
                    handleSaveFlow: jest.fn(),
                    handleDeleteFlow: () => {},
                    handleLoadFlow: () => {},
                    ...props
                })
            )
        )
    })
    return { root }
}

describe('Canvas header harness Schedule', () => {
    afterEach(() => {
        document.body.innerHTML = ''
    })

    test('choosing Schedule opens the dialog with the saved harness name', async () => {
        const view = await openHeader({
            chatflow: { id: 'canvas-1', name: 'bakery-team', type: 'HARNESS', flowData: '{"nodes":[],"edges":[]}' },
            isHarnessCanvas: true
        })
        await act(async () =>
            document.body.querySelector('[data-testid="open-harness-schedule"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        expect(document.body.querySelector('[data-testid="harness-schedule-dialog"]')).toBeTruthy()
        expect(document.body.querySelector('[data-testid="harness-schedule-name"]').textContent).toBe('bakery-team')
        await act(async () =>
            [...document.body.querySelectorAll('button')]
                .find((button) => button.textContent === 'Close')
                .dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        expect(document.body.querySelector('[data-testid="harness-schedule-dialog"]')).toBeNull()
        act(() => view.root.unmount())
    })

    test('an unsaved harness canvas does not mount the Schedule dialog', async () => {
        const view = await openHeader({
            chatflow: { name: 'bakery-team', type: 'HARNESS', flowData: '{"nodes":[],"edges":[]}' },
            isHarnessCanvas: true
        })
        expect(document.body.querySelector('[data-testid="open-harness-schedule"]')).toBeNull()
        expect(document.body.querySelector('[data-testid="harness-schedule-dialog"]')).toBeNull()
        act(() => view.root.unmount())
    })

    test('a chatflow canvas does not offer Schedule', async () => {
        const view = await openHeader({
            chatflow: { id: 'canvas-1', name: 'sample', type: 'CHATFLOW', flowData: '{"nodes":[],"edges":[]}' },
            isHarnessCanvas: false
        })
        expect(document.body.querySelector('[data-testid="open-harness-schedule"]')).toBeNull()
        act(() => view.root.unmount())
    })
})

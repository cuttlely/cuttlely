/** @jest-environment jsdom */
/* eslint-disable react/prop-types */
/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { Provider } from 'react-redux'
import { createStore } from 'redux'

const mockUpdateChatflow = jest.fn()

jest.mock('@/store/constant', () => ({
    baseURL: 'http://localhost'
}))

jest.mock('@/ui-component/button/RBACButtons', () => ({
    StyledPermissionButton: ({ children, ...props }) => <button {...props}>{children}</button>
}))

jest.mock('@/api/chatflows', () => ({
    __esModule: true,
    default: {
        updateChatflow: (...args) => mockUpdateChatflow(...args)
    }
}))

jest.mock('@/ui-component/rbac/available', () => ({
    Available: ({ children }) => <>{children}</>
}))

jest.mock('@/ui-component/tooltip/TooltipWithParser', () => ({
    TooltipWithParser: () => null
}))

jest.mock('@/utils/useNotifier', () => () => {})

import ShareChatbot from './ShareChatbot'
import { SET_CHATFLOW } from '@/store/actions'

function renderWithChatflow(chatflow) {
    const dispatched = []
    const store = createStore((state = { canvas: { chatflow }, notifier: { notifications: [] } }, action) => {
        dispatched.push(action)
        if (action.type === SET_CHATFLOW) {
            return { ...state, canvas: { ...state.canvas, chatflow: action.chatflow } }
        }
        return state
    })
    const theme = createTheme()
    return {
        dispatched,
        ...render(
            <Provider store={store}>
                <ThemeProvider theme={theme}>
                    <ShareChatbot isSessionMemory={false} isAgentCanvas={false} />
                </ThemeProvider>
            </Provider>
        )
    }
}

describe('ShareChatbot password controls', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    test('hides password controls when flow is not public', () => {
        renderWithChatflow({ id: 'flow-1', isPublic: false, passwordProtected: false, chatbotConfig: '{}' })
        expect(screen.queryByText('Require password to view')).toBeNull()
    })

    test('validates password length, saves a new password, and removes a password', async () => {
        mockUpdateChatflow
            .mockResolvedValueOnce({ data: { id: 'flow-1', isPublic: true, passwordProtected: true, chatbotConfig: '{}' } })
            .mockResolvedValueOnce({ data: { id: 'flow-1', isPublic: true, passwordProtected: false, chatbotConfig: '{}' } })

        const { dispatched } = renderWithChatflow({ id: 'flow-1', isPublic: true, passwordProtected: false, chatbotConfig: '{}' })
        const input = screen.getByLabelText('Require password to view')
        const saveBtn = screen.getByRole('button', { name: 'Save password' })

        // Too short -> inline validation error
        fireEvent.change(input, { target: { value: '123' } })
        fireEvent.click(saveBtn)
        expect(screen.getByRole('alert').textContent).toContain('6 to 128 characters')
        expect(mockUpdateChatflow).not.toHaveBeenCalled()

        // Valid password -> sends publicPassword string & updates SET_CHATFLOW
        fireEvent.change(input, { target: { value: 'bakery-secret' } })
        fireEvent.click(saveBtn)
        await waitFor(() => expect(mockUpdateChatflow).toHaveBeenCalledWith('flow-1', { publicPassword: 'bakery-secret' }))
        await waitFor(() => expect(screen.getByText('Password protected')).toBeTruthy())
        expect(dispatched.some((a) => a.type === SET_CHATFLOW && a.chatflow?.passwordProtected === true)).toBe(true)

        // Remove password checkbox -> sends publicPassword: null
        const removeCb = screen.getByLabelText('Remove password')
        fireEvent.click(removeCb)
        fireEvent.click(screen.getByRole('button', { name: 'Save password' }))
        await waitFor(() => expect(mockUpdateChatflow).toHaveBeenCalledWith('flow-1', { publicPassword: null }))
    })
})

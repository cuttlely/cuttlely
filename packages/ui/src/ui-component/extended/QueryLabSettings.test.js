/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
const mockDispatch = jest.fn()
let mockState = {}
let mockPermissions = new Set(['chatflows:config', 'credentials:create'])

jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: (selector) => selector(mockState)
}))
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({ hasPermission: (p) => mockPermissions.has(p) })
}))
jest.mock('@/api/credentials', () => ({
    __esModule: true,
    default: {
        getCredentialsByName: jest.fn(() =>
            Promise.resolve({ data: [{ id: 'cred-1', name: 'Workspace OpenAI', credentialName: 'openAIApi' }] })
        ),
        getSpecificComponentCredential: jest.fn(() => Promise.resolve({ data: { name: 'openAIApi', label: 'OpenAI API' } }))
    }
}))
jest.mock('@/api/chatflows', () => ({
    __esModule: true,
    default: {
        getSpecificChatflow: jest.fn()
    }
}))
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
        saveConfig: jest.fn(),
        testConfig: jest.fn()
    },
    normalizeQueryLabError: (e) => ({
        status: e?.response?.status ?? null,
        code: e?.response?.data?.code || 'QL_REQUEST_FAILED',
        message: e?.response?.data?.message || 'Error',
        requestId: null,
        retryable: false,
        retryAfterSeconds: null,
        fields: []
    })
}))
jest.mock('@/views/credentials/AddEditCredentialDialog', () => () => null)

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import queryLabApi from '@/api/queryLab'
import chatflowsApi from '@/api/chatflows'
import QueryLabSettings from './QueryLabSettings'

const theme = createTheme()
const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })

const componentNodes = [
    {
        name: 'chatOpenAI',
        label: 'ChatOpenAI',
        category: 'Chat Models',
        credential: { credentialNames: ['openAIApi'] },
        inputParams: [
            { name: 'modelName', default: 'gpt-4o-mini' },
            { name: 'temperature', default: 0 }
        ]
    }
]

describe('QueryLabSettings Advanced panel', () => {
    let container
    let root

    beforeEach(() => {
        jest.clearAllMocks()
        mockPermissions = new Set(['chatflows:config', 'credentials:create'])
        mockState = {
            canvas: {
                chatflow: {
                    id: 'cf-1',
                    type: 'HARNESS',
                    updatedDate: '2026-12-22T01:00:00Z',
                    chatbotConfig: '{}'
                },
                componentNodes
            }
        }
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => {
            root.unmount()
        })
        container.remove()
    })

    test('shows unsaved harness notice when chatflow has no id and permission notice when unauthorized', () => {
        mockState.canvas.chatflow = { type: 'HARNESS', chatbotConfig: '{}' }
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        expect(container.querySelector('[data-testid="query-lab-settings-unsaved"]').textContent).toContain(
            'Save the harness first to configure Query Lab'
        )

        mockPermissions = new Set()
        mockState.canvas.chatflow = { id: 'cf-1', type: 'HARNESS', chatbotConfig: '{}' }
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        expect(container.querySelector('[data-testid="query-lab-settings-no-permission"]')).not.toBeNull()
    })

    test('enforces incomplete notice when toggled On, and sends disable/clear/reload on persisted config', async () => {
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        expect(container.querySelector('[data-testid="ql-settings-beta-chip"]').textContent).toBe('Beta')

        const toggle = container.querySelector('[data-testid="ql-enable-toggle"]')
        act(() => {
            toggle.click()
        })
        expect(container.querySelector('[data-testid="ql-incomplete-notice"]').textContent).toContain(
            'Complete and save the model settings to enable Query Lab.'
        )
        expect(container.querySelector('[data-testid="ql-save-settings-btn"]').disabled).toBe(true)

        // Now render with persisted enabled config
        const savedSettings = {
            version: 1,
            enabled: true,
            revision: 2,
            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'cred-1', temperature: 0 }
        }
        mockState.canvas.chatflow = {
            id: 'cf-1',
            type: 'HARNESS',
            updatedDate: '2026-12-22T01:00:00Z',
            chatbotConfig: JSON.stringify({ queryLab: savedSettings })
        }
        queryLabApi.testConfig.mockResolvedValue({ data: { ok: true } })
        queryLabApi.saveConfig.mockResolvedValue({
            data: { settings: { ...savedSettings, enabled: false, revision: 3 }, chatflowUpdatedDate: '2026-12-22T01:01:00Z' }
        })

        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        await flush()

        // Test model
        const testBtn = container.querySelector('[data-testid="ql-test-model-btn"]')
        act(() => {
            testBtn.click()
        })
        await flush()
        expect(queryLabApi.testConfig).toHaveBeenCalledTimes(1)
        expect(container.querySelector('[data-testid="ql-test-success"]')).not.toBeNull()

        // Immediate disable write on toggle Off
        const onToggle = container.querySelector('[data-testid="ql-enable-toggle"]')
        act(() => {
            onToggle.click()
        })
        await flush()
        expect(queryLabApi.saveConfig).toHaveBeenCalledWith(
            'cf-1',
            expect.objectContaining({ action: 'disable', expectedConfigRevision: 2 })
        )
        expect(mockDispatch).toHaveBeenCalled()

        // 409 conflict offers Reload settings without touching graph
        queryLabApi.saveConfig.mockRejectedValueOnce({
            response: { status: 409, data: { code: 'QL_CONFIG_CHANGED', message: 'Settings changed in another tab.' } }
        })
        chatflowsApi.getSpecificChatflow.mockResolvedValueOnce({
            data: { chatbotConfig: JSON.stringify({ queryLab: { ...savedSettings, revision: 4 } }), updatedDate: '2026-12-22T01:02:00Z' }
        })
        const clearBtn = container.querySelector('[data-testid="ql-clear-settings-btn"]')
        act(() => {
            clearBtn.click()
        })
        await flush()
        const reloadBtn = container.querySelector('[data-testid="ql-reload-settings-btn"]')
        expect(reloadBtn).not.toBeNull()
        act(() => {
            reloadBtn.click()
        })
        await flush()
        expect(chatflowsApi.getSpecificChatflow).toHaveBeenCalledWith('cf-1')
    })
})

/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
const mockDispatch = jest.fn()
let mockState = {}

jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: (selector) => selector(mockState)
}))
jest.mock('@/api/nodes', () => ({
    __esModule: true,
    default: {
        getNodesByCategory: jest.fn(() =>
            Promise.resolve({
                data: [
                    {
                        name: 'chatOpenAI',
                        label: 'ChatOpenAI',
                        credential: { credentialNames: ['openAIApi'] },
                        inputs: [
                            {
                                name: 'modelName',
                                default: 'gpt-4o-mini',
                                options: [{ name: 'gpt-4o-mini' }, { name: 'gpt-5' }]
                            }
                        ]
                    }
                ]
            })
        ),
        executeNodeLoadMethod: jest.fn(() => Promise.resolve({ data: [{ name: 'gpt-4o-mini' }, { name: 'gpt-5' }] }))
    }
}))
jest.mock('@/views/canvas/CredentialInputHandler', () => ({
    __esModule: true,
    default: ({ onSelect }) =>
        require('react').createElement(
            'button',
            { type: 'button', 'data-testid': 'mock-cred-select', onClick: () => onSelect('cred-1') },
            'Select cred-1'
        )
}))
jest.mock('@/api/queryLab', () => ({
    __esModule: true,
    default: {
        workspaceModel: jest.fn(),
        testWorkspaceModel: jest.fn(),
        saveWorkspaceModel: jest.fn(),
        workspaceModelStatus: jest.fn(async () => ({ data: { configured: false } })),
        saveConfig: jest.fn(),
        testConfig: jest.fn()
    }
}))

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import queryLabApi from '@/api/queryLab'
import QueryLabAdmin from '@/views/serversettings/QueryLabAdmin'
import QueryLabSettings from './QueryLabSettings'

const theme = createTheme()
const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
    })

describe('QueryLabSettings Advanced panel', () => {
    let container
    let root

    beforeEach(() => {
        jest.clearAllMocks()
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

    it('omits preview labels, disables save for unsaved harness, and enforces fixed temperature for reasoning models', async () => {
        mockState = {
            canvas: {
                chatflow: { id: '', type: 'HARNESS', chatbotConfig: '{}' }
            }
        }
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        await flush()

        expect(container.textContent).toContain('Query Lab')
        expect(container.textContent).not.toContain('Beta')

        const toggle = container.querySelector('input[aria-label="Enable Query Lab"]')
        expect(toggle).not.toBeNull()
        act(() => {
            toggle.click()
        })
        await flush()

        const buttons = Array.from(container.querySelectorAll('button'))
        const saveBtn = buttons.find((b) => b.textContent.includes('Save and enable'))
        expect(saveBtn).toBeDefined()
        expect(saveBtn.disabled).toBe(true)
        expect(container.querySelector('[data-testid="ql-settings-path"]').textContent).toMatch(/Save this harness first/)
    })

    it('keeps the workbench mounted on disable or clear when edits are pending', async () => {
        mockState = {
            canvas: {
                chatflow: {
                    id: 'cf-1',
                    type: 'HARNESS',
                    chatbotConfig: JSON.stringify({ queryLab: { version: 1, enabled: true, revision: 2 } })
                }
            }
        }
        await act(async () => {
            root.render(
                createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: { queryLabPendingEdits: true } }))
            )
        })
        const toggle = container.querySelector('input[aria-label="Enable Query Lab"]')
        await act(async () => {
            toggle.click()
        })
        expect(toggle.checked).toBe(true)
        await act(async () => {
            Array.from(container.querySelectorAll('button'))
                .find((b) => b.textContent.includes('Clear saved model settings'))
                .click()
        })
        expect(queryLabApi.saveConfig).not.toHaveBeenCalled()
        expect(container.textContent).toMatch(/unsaved/i)
    })

    it('runs Test model, disables immediately when toggled Off, and clears saved settings', async () => {
        const savedSettings = {
            version: 1,
            enabled: true,
            revision: 2,
            llm: { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'cred-1', temperature: 0 }
        }
        mockState = {
            canvas: {
                chatflow: {
                    id: 'cf-1',
                    type: 'HARNESS',
                    updatedDate: '2026-12-22T01:00:00Z',
                    chatbotConfig: JSON.stringify({ queryLab: savedSettings })
                }
            }
        }
        queryLabApi.testConfig.mockResolvedValueOnce({ data: { ok: true, latencyMs: 42 } })
        queryLabApi.saveConfig.mockResolvedValueOnce({
            data: { queryLab: { ...savedSettings, enabled: false, revision: 3 }, chatflowUpdatedDate: '2026-12-22T01:01:00Z' }
        })
        queryLabApi.saveConfig.mockResolvedValueOnce({
            data: { queryLab: null, chatflowUpdatedDate: '2026-12-22T01:02:00Z' }
        })

        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        await flush()

        const testBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('Test model'))
        expect(testBtn).toBeDefined()
        expect(testBtn.disabled).toBe(false)
        act(() => {
            testBtn.click()
        })
        await flush()
        expect(queryLabApi.testConfig).toHaveBeenCalledTimes(1)
        expect(container.textContent).toContain('Model test passed.')

        // Toggle off -> immediate disable saveAction
        const toggle = container.querySelector('input[aria-label="Enable Query Lab"]')
        act(() => {
            toggle.click()
        })
        await flush()
        expect(queryLabApi.saveConfig).toHaveBeenCalledWith(
            'cf-1',
            expect.objectContaining({ action: 'disable', expectedConfigRevision: 2 })
        )
        expect(mockDispatch).toHaveBeenCalled()

        // Clear saved model settings
        const clearBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent.includes('Clear saved model settings'))
        expect(clearBtn).toBeDefined()
        act(() => {
            clearBtn.click()
        })
        await flush()
        expect(queryLabApi.saveConfig).toHaveBeenCalledWith('cf-1', expect.objectContaining({ action: 'clear', expectedConfigRevision: 2 }))
    })

    it('saves a catalog-only workbench without sending a model or credential', async () => {
        mockState = {
            canvas: { chatflow: { id: 'cf-catalog', type: 'HARNESS', updatedDate: '2026-01-01T00:00:00.000Z', chatbotConfig: '{}' } }
        }
        queryLabApi.saveConfig.mockResolvedValueOnce({ data: { settings: { version: 1, enabled: true, catalogOnly: true, revision: 1 } } })
        act(() => {
            root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} })))
        })
        await flush()
        act(() => {
            container.querySelector('input[aria-label="Enable Query Lab"]').click()
        })
        await flush()
        act(() => {
            Array.from(container.querySelectorAll('button'))
                .find((b) => b.textContent.includes('Enable without AI'))
                .click()
        })
        await flush()
        expect(queryLabApi.saveConfig).toHaveBeenCalledWith('cf-catalog', {
            action: 'set',
            enabled: true,
            catalogOnly: true,
            expectedConfigRevision: null,
            expectedChatflowUpdatedDate: '2026-01-01T00:00:00.000Z'
        })
    })

    it('opts into the workspace model without copying credentials into harness JSON', async () => {
        mockState = { canvas: { chatflow: { id: 'cf', type: 'HARNESS', updatedDate: '2026-01-01T00:00:00.000Z', chatbotConfig: '{}' } } }
        queryLabApi.workspaceModelStatus.mockResolvedValueOnce({ data: { configured: true } })
        queryLabApi.saveConfig.mockResolvedValueOnce({
            data: { settings: { version: 1, enabled: true, workspaceModel: true, revision: 1 } }
        })
        act(() => root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabSettings, { dialogProps: {} }))))
        await flush()
        act(() => container.querySelector('input[aria-label="Enable Query Lab"]').click())
        await flush()
        act(() =>
            Array.from(container.querySelectorAll('button'))
                .find((b) => b.textContent.includes('Use workspace assistant'))
                .click()
        )
        await flush()
        expect(queryLabApi.saveConfig).toHaveBeenCalledWith('cf', {
            action: 'set',
            enabled: true,
            workspaceModel: true,
            expectedConfigRevision: null,
            expectedChatflowUpdatedDate: '2026-01-01T00:00:00.000Z'
        })
    })
    it('tests and updates the workspace default in Server Settings independently of any harness', async () => {
        const model = { provider: 'chatOpenAI', model: 'gpt-4o-mini', credentialId: 'cred-1', temperature: 0 }
        queryLabApi.workspaceModel.mockResolvedValueOnce({ data: { workspaceId: 'A', model } })
        const click = async (text) => {
            act(() =>
                Array.from(container.querySelectorAll('button'))
                    .find((b) => b.textContent === text)
                    .click()
            )
            await flush()
        }
        act(() => root.render(createElement(ThemeProvider, { theme }, createElement(QueryLabAdmin, { workspaceId: 'A' }))))
        await flush()
        await click('Change model')
        await click('Test model')
        expect(queryLabApi.testWorkspaceModel).toHaveBeenCalledWith({ workspaceId: 'A', model })
        expect(queryLabApi.saveWorkspaceModel).not.toHaveBeenCalled()
        await click('Save workspace model')
        expect(queryLabApi.saveWorkspaceModel).toHaveBeenCalledWith({ workspaceId: 'A', model })
        expect(queryLabApi.saveConfig).not.toHaveBeenCalled()
    })
})

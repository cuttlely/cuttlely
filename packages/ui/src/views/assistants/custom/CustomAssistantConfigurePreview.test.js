/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import assistantsApi from '@/api/assistants'
import CustomAssistantConfigurePreview from './CustomAssistantConfigurePreview'

jest.mock('@cuttlely/chat', () => ({ mount: jest.fn() }))
jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/store/context/ErrorContext', () => ({ useError: () => ({ setError: jest.fn(), handleError: jest.fn() }) }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: ({ children }) => children }))
jest.mock('@/ui-component/dialog/ViewMessagesDialog', () => () => null)
jest.mock('@/ui-component/dialog/ConfirmDialog', () => () => null)
jest.mock('@/api/assistants', () => ({
    __esModule: true,
    default: { getSpecificAssistant: jest.fn(), getChatModels: jest.fn(), getDocStores: jest.fn(), getTools: jest.fn() }
}))
jest.mock('@/utils/useNotifier', () => () => {})
jest.mock('@/hooks/useConfirm', () => () => ({}))
jest.mock('@/ui-component/rbac/available', () => ({ Available: () => null }))
jest.mock('@/views/docstore/DocStoreInputHandler', () => ({
    __esModule: true,
    default: ({ inputParam, data, onNodeDataChange }) => (
        <label>
            {inputParam.label}
            <input
                type='checkbox'
                name={inputParam.name}
                checked={Boolean(data.inputs[inputParam.name])}
                onChange={(event) => onNodeDataChange({ inputParam, newValue: event.target.checked })}
            />
        </label>
    )
}))

beforeEach(() => {
    const portal = document.createElement('div')
    portal.id = 'portal'
    document.body.appendChild(portal)
})

afterEach(() => {
    cleanup()
    document.getElementById('portal').remove()
})

it('shows Block all tables for a saved Postgres tool and edits the stored analystDenyAll value', async () => {
    const tool = {
        name: 'postgreSQLMCP',
        label: 'Postgres (MCP)',
        inputs: { analystDenyAll: false },
        inputParams: [{ name: 'analystDenyAll', label: 'Block all relations', type: 'boolean' }]
    }
    assistantsApi.getChatModels.mockResolvedValue({ data: [] })
    assistantsApi.getDocStores.mockResolvedValue({ data: [] })
    assistantsApi.getTools.mockResolvedValue({ data: [tool] })
    assistantsApi.getSpecificAssistant.mockResolvedValue({ data: { details: JSON.stringify({ tools: [tool] }) } })
    const store = createStore(() => ({ canvas: {}, customization: {} }))
    render(
        <Provider store={store}>
            <ThemeProvider theme={createTheme({ palette: { card: { main: '#fff' }, canvasHeader: {} } })}>
                <MemoryRouter initialEntries={['/assistants/custom/test-assistant']}>
                    <Routes>
                        <Route path='/assistants/custom/:id' element={<CustomAssistantConfigurePreview />} />
                    </Routes>
                </MemoryRouter>
            </ThemeProvider>
        </Provider>
    )

    const checkbox = await screen.findByRole('checkbox', { name: 'Block all tables' })
    expect(checkbox.name).toBe('analystDenyAll')
    expect(checkbox.checked).toBe(false)
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(true)
    expect(tool.inputParams[0].label).toBe('Block all relations')
})

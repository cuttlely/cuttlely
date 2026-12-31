/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import configApi from '@/api/config'
import variablesApi from '@/api/variables'
import OverrideConfig from './OverrideConfig'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/config', () => ({ __esModule: true, default: { getConfig: jest.fn() } }))
jest.mock('@/api/variables', () => ({ __esModule: true, default: { getAllVariables: jest.fn() } }))
jest.mock('@/store/context/ErrorContext', () => ({ useError: () => ({ setError: jest.fn(), handleError: jest.fn() }) }))
jest.mock('@/utils/useNotifier', () => jest.fn())

it('shows Block all tables in the editable override table', async () => {
    const row = { node: 'Postgres (MCP)', nodeId: 'postgres_0', label: 'Block all relations', name: 'analystDenyAll', type: 'boolean' }
    configApi.getConfig.mockResolvedValue({ data: [row] })
    variablesApi.getAllVariables.mockResolvedValue({ data: [] })
    const chatflow = { id: 'test-flow', apiConfig: JSON.stringify({ overrideConfig: { status: true } }) }
    const store = createStore(() => ({ canvas: { chatflow }, customization: { isDarkMode: false } }))

    render(
        <Provider store={store}>
            <OverrideConfig dialogProps={{ chatflow }} />
        </Provider>
    )
    fireEvent.click(await screen.findByRole('button', { name: /Postgres \(MCP\)/ }))
    expect(screen.getByRole('cell', { name: 'Block all tables' })).toBeTruthy()
    expect(screen.queryByText('Block all relations')).toBeNull()
    expect(row.label).toBe('Block all relations')
})

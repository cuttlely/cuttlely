/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))

import { render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createStore } from 'redux'
import { TableViewOnly } from './Table'

it('shows Block all tables for the saved analystDenyAll override label', () => {
    const rows = [{ label: 'Block all relations', name: 'analystDenyAll', type: 'boolean', enabled: false }]
    const store = createStore(() => ({ customization: { isDarkMode: false } }))
    render(
        <Provider store={store}>
            <TableViewOnly rows={rows} columns={['label', 'name', 'type', 'enabled']} />
        </Provider>
    )
    expect(screen.getByText('Block all tables')).toBeTruthy()
    expect(screen.queryByText('Block all relations')).toBeNull()
    expect(rows[0].label).toBe('Block all relations')
})

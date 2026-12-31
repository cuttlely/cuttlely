/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen } from '@testing-library/react'
import AdditionalParamsDialog from './AdditionalParamsDialog'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/nodes', () => ({ __esModule: true, default: {} }))
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn() }))
jest.mock(
    '@/views/canvas/NodeInputHandler',
    () =>
        ({ inputParam, disabled }) =>
            require('react').createElement('input', { 'aria-label': inputParam.label, disabled })
)

it.each([false, true])('displays Block all tables in editable and template dialogs (disabled: %s)', (disabled) => {
    const portal = document.createElement('div')
    portal.id = 'portal'
    document.body.appendChild(portal)
    const field = { name: 'analystDenyAll', label: 'Block all relations', type: 'boolean', additionalParams: true }
    const data = { name: 'postgreSQLMCP', inputParams: [field], inputs: { analystDenyAll: false } }
    const before = JSON.stringify(data)
    const view = render(<AdditionalParamsDialog show dialogProps={{ data, inputParams: data.inputParams, disabled }} onCancel={() => {}} />)
    expect(screen.getByLabelText('Block all tables').disabled).toBe(disabled)
    expect(screen.queryByLabelText('Block all relations')).toBeNull()
    expect(JSON.stringify(data)).toBe(before)
    expect(data.inputParams[0]).toBe(field)
    view.unmount()
    portal.remove()
})

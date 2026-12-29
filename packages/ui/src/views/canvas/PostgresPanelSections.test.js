/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { actionText } from '@/utils/postgresPanel'
import { modeDetail } from '@/utils/analystStatus'
import PostgresPanelSections from './PostgresPanelSections'

jest.mock('@/api/nodes', () => ({ __esModule: true, default: { executeNodeLoadMethod: jest.fn() } }))
jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/utils/analystStatus', () => ({
    ...jest.requireActual('@/utils/analystStatus'),
    useAnalystMode: jest.fn(() => ({ mode: 'sandbox', loading: false, retry: jest.fn() }))
}))
jest.mock('react-redux', () => ({ useSelector: (select) => select({ canvas: { componentNodes: [], chatflow: {} } }) }))
jest.mock(
    './NodeInputHandler',
    () =>
        ({ inputParam, disabled }) =>
            require('react').createElement('input', {
                'data-testid': inputParam.name,
                'aria-label': inputParam.label,
                disabled,
                'data-option-text': inputParam.optionText?.({ name: 'query', label: 'QUERY', description: 'RAW' }).description
            })
)

const nodesApi = jest.requireMock('@/api/nodes').default

const nodeFor = (inputs = {}, extra = {}) => ({
    id: 'pg-1',
    data: {
        id: 'pg-1',
        name: 'postgreSQLMCP',
        inputs,
        inputParams: [
            { name: 'credential', type: 'credential' },
            { name: 'allowDashflowDatasets', type: 'boolean' },
            { name: 'mcpActions', type: 'asyncMultiOptions', loadMethod: 'listActions' },
            { name: 'analystRowCap', type: 'number' }
        ],
        ...extra
    }
})
const view = (node, props = {}) =>
    createElement(ThemeProvider, { theme: createTheme() }, createElement(PostgresPanelSections, { node, ...props }))

beforeEach(() => {
    nodesApi.executeNodeLoadMethod.mockReset()
    nodesApi.executeNodeLoadMethod.mockResolvedValue({ data: [{ name: 'query', label: 'QUERY', description: 'RAW model instructions' }] })
})

test('dataset switch disabled when off and not ready, enabled when on', () => {
    const { rerender } = render(view(nodeFor()))
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(true)
    expect(screen.getByTestId('pg-dataset-gate').textContent).toBe(
        'Off until this tool has a saved database connection and at least one selected table or view.'
    )
    rerender(view(nodeFor({ allowDashflowDatasets: true })))
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(false)
    expect(screen.getByTestId('pg-dataset-gate').textContent).toContain('On, but not in effect:')
    expect(screen.getByTestId('pg-dataset-gate').textContent).toContain('You can turn it off, or finish the setup.')
    rerender(view(nodeFor({ analystRelations: ['public.orders', 'public.items'] }, { credential: 'saved-connection' })))
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(false)
    expect(screen.getByTestId('pg-dataset-gate').textContent).toContain('After publication, team SQL authors')
    rerender(view(nodeFor({ allowDashflowDatasets: true }), { readOnly: true }))
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(true)
})

test('a blocked scope shows the warning, not the ready hint', () => {
    const { rerender } = render(
        view(nodeFor({ analystDenyAll: true, analystRelations: ['public.orders'] }, { credential: 'saved-connection' }))
    )
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(true)
    expect(screen.getByTestId('pg-dataset-gate').textContent).toContain('Block all tables is on')
    expect(screen.getByTestId('pg-dataset-gate').textContent).not.toContain('After publication')
    rerender(view(nodeFor({ analystDenyAll: true, allowDashflowDatasets: true }, { credential: 'saved-connection' })))
    expect(screen.getByTestId('allowDashflowDatasets').disabled).toBe(false)
    expect(screen.getByTestId('pg-dataset-gate').getAttribute('role')).toBe('status')
    expect(screen.getByTestId('pg-dataset-gate').textContent).toContain('On, but not in effect:')
})

test('Advanced holds the model instructions', async () => {
    render(view(nodeFor({ mcpActions: '["query"]' })))
    const advanced = screen.getByRole('region', { name: 'Advanced' })
    const details = within(advanced).getByTestId('pg-tool-instructions')
    expect(details.tagName).toBe('DETAILS')
    expect(details.open).toBe(false)
    expect(screen.queryByText('RAW model instructions')).toBeNull()
    expect(nodesApi.executeNodeLoadMethod).not.toHaveBeenCalled()
    const toggle = within(advanced).getByRole('button', { name: /Advanced/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(nodesApi.executeNodeLoadMethod).not.toHaveBeenCalled()
    fireEvent.click(within(details).getByText('Instructions sent to the AI model'))
    await waitFor(() => expect(screen.getByText('RAW model instructions')).toBeTruthy())
    expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(1)
    expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledWith(
        'postgreSQLMCP',
        expect.objectContaining({ loadMethod: 'listActions' }),
        expect.objectContaining({ signal: expect.anything() })
    )
    fireEvent.click(within(details).getByText('Instructions sent to the AI model'))
    await waitFor(() => expect(details.open).toBe(false))
    await waitFor(() => expect(screen.queryByText('RAW model instructions')).toBeNull())
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
})

test('the panel uses the mode detail and plain tool text', () => {
    const node = nodeFor()
    const before = JSON.stringify(node)
    render(view(node))
    expect(screen.getByTestId('analyst-mode').textContent).toContain(modeDetail('sandbox', node.data))
    expect(screen.getByTestId('mcpActions').getAttribute('data-option-text')).toBe(actionText('sandbox')({ name: 'query' }).description)
    expect(JSON.stringify(node)).toBe(before)
})

test('Advanced displays Block all tables without changing the saved field', () => {
    const field = { name: 'analystDenyAll', type: 'boolean', label: 'Block all relations', additionalParams: true }
    const node = nodeFor({}, { inputParams: [field] })
    const before = JSON.stringify(node)
    render(view(node))
    fireEvent.click(within(screen.getByRole('region', { name: 'Advanced' })).getByRole('button', { name: /Advanced/ }))
    expect(screen.getByLabelText('Block all tables')).toBeTruthy()
    expect(screen.queryByLabelText('Block all relations')).toBeNull()
    expect(JSON.stringify(node)).toBe(before)
})

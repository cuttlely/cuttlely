/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: (select) => select({ customization: { isDarkMode: false }, notifier: { notifications: [] } })
}))
jest.mock('@/utils/useNotifier', () => () => {})
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true, hasDisplay: () => true }) }))
jest.mock('@/store/context/ErrorContext', () => ({ useError: () => ({ setError: () => {}, handleError: () => {} }) }))
jest.mock('@/ui-component/dialog/ConfirmDialog', () => () => null)
jest.mock('@/views/canvas/CredentialInputHandler', () => () => null)
jest.mock('@/api/chatflows', () => ({
    getAllChatflows: jest.fn(async () => ({ data: [{ id: 'flow-1', name: 'Support' }] })),
    getAllAgentflows: jest.fn(async () => ({ data: [] }))
}))
jest.mock('@/api/dataset', () => ({
    getAllDatasets: jest.fn(async () => ({ data: [{ id: 'ds-1', name: 'Questions' }] }))
}))
jest.mock('@/api/evaluators', () => ({
    getAllEvaluators: jest.fn(async () => ({
        data: [
            { id: 'ev-1', name: 'Exact', type: 'text' },
            { id: 'ev-llm', name: 'Judge', type: 'llm' }
        ]
    }))
}))
jest.mock('@/api/nodes', () => ({
    getNodesByCategory: jest.fn(async () => ({ data: [{ label: 'Test model', name: 'testModel' }] })),
    executeNodeLoadMethod: jest.fn(async () => ({ data: [{ label: 'small', name: 'small' }] }))
}))
jest.mock('@/ui-component/grid/Grid', () => ({ Grid: () => null }))
jest.mock('@/ui-component/editor/CodeEditor', () => ({ CodeEditor: () => null }))
jest.mock('@/api/tools', () => ({
    getSpecificTool: jest.fn(),
    createNewTool: jest.fn(),
    updateTool: jest.fn(),
    deleteTool: jest.fn()
}))
jest.mock('@/api/marketplaces', () => ({ saveAsCustomTemplate: jest.fn() }))
jest.mock('@/hooks/useConfirm', () => () => ({ confirm: jest.fn() }))

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import CreateEvaluationDialog from './CreateEvaluationDialog'
import ToolDialog from '../tools/ToolDialog'
import toolsApi from '@/api/tools'

const themeFor = (mode = 'light') => {
    const theme = createTheme({ palette: { mode } })
    return createTheme(theme, { palette: { teal: { main: theme.palette.info.main } } })
}

const nextButton = () => screen.getByRole('button', { name: 'Next' })
const startButton = () => screen.getByRole('button', { name: 'Start Evaluation' })

function mount({ mode, onCancel = () => {}, onConfirm = () => {} } = {}) {
    const portal = document.createElement('div')
    portal.id = 'portal'
    document.body.append(portal)
    render(
        <ThemeProvider theme={themeFor(mode)}>
            <CreateEvaluationDialog show dialogProps={{ type: 'ADD' }} onCancel={onCancel} onConfirm={onConfirm} />
        </ThemeProvider>
    )
}

async function choose(combobox, label) {
    fireEvent.mouseDown(combobox)
    const list = await screen.findByRole('listbox')
    fireEvent.click(within(list).getByRole('option', { name: (name) => name.includes(label) }))
}

function clearSelection(combobox) {
    const root = combobox.closest('.MuiAutocomplete-root')
    fireEvent.click(within(root).getByTitle('Clear'))
}

afterEach(() => {
    cleanup()
    document.getElementById('portal')?.remove()
})

it('keeps Next and Start Evaluation off when a multi-select is cleared to an empty list', async () => {
    mount()
    fireEvent.change(screen.getByPlaceholderText('Evaluation'), { target: { value: 'Weekly' } })
    const [dataset, flows] = screen.getAllByRole('combobox')
    await choose(dataset, 'Questions')
    expect(nextButton().disabled).toBe(true)

    await choose(flows, 'Support')
    expect(nextButton().disabled).toBe(false)
    clearSelection(flows)
    expect(nextButton().disabled).toBe(true)

    await choose(flows, 'Support')
    fireEvent.click(nextButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
    await screen.findByText('Grade flows using an LLM')

    await choose(screen.getAllByRole('combobox')[0], 'Test model')
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(3))
    await choose(screen.getAllByRole('combobox')[1], 'small')
    expect(startButton().disabled).toBe(true)

    const evaluators = screen.getAllByRole('combobox')[2]
    await choose(evaluators, 'Judge')
    expect(startButton().disabled).toBe(false)
    clearSelection(evaluators)
    expect(startButton().disabled).toBe(true)
})

it.each(['light', 'dark'])('Cancel and Close leave the New Evaluation dialog at every step in %s', async (mode) => {
    const onCancel = jest.fn()
    const onConfirm = jest.fn()
    mount({ mode, onCancel, onConfirm })

    function checkExits() {
        const calls = onCancel.mock.calls.length
        fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }))
        expect(onCancel).toHaveBeenCalledTimes(calls + 1)
        fireEvent.click(screen.getByRole('button', { name: 'Close', exact: true }))
        expect(onCancel).toHaveBeenCalledTimes(calls + 2)
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape', keyCode: 27 })
        expect(onCancel).toHaveBeenCalledTimes(calls + 3)
        expect(onConfirm).not.toHaveBeenCalled()
    }

    checkExits()
    fireEvent.change(screen.getByPlaceholderText('Evaluation'), { target: { value: 'Weekly' } })
    const [dataset, flows] = screen.getAllByRole('combobox')
    await choose(dataset, 'Questions')
    await choose(flows, 'Support')
    fireEvent.click(nextButton())
    await screen.findByRole('button', { name: 'Skip' })
    checkExits()
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await screen.findByText('Grade flows using an LLM')
    checkExits()
})

describe('Add New Tool dialog', () => {
    function showTool(type, mode) {
        const portal = document.createElement('div')
        portal.id = 'portal'
        document.body.append(portal)
        const onCancel = jest.fn()
        const onConfirm = jest.fn()
        const onUseTemplate = jest.fn()
        render(
            <ThemeProvider theme={themeFor(mode)}>
                <ToolDialog
                    show
                    dialogProps={{ type, title: type === 'ADD' ? 'Add New Tool' : 'Edit Tool', confirmButtonName: 'Add' }}
                    onCancel={onCancel}
                    onConfirm={onConfirm}
                    onUseTemplate={onUseTemplate}
                />
            </ThemeProvider>
        )
        return { onCancel, onConfirm, onUseTemplate }
    }

    beforeEach(() => jest.clearAllMocks())

    function checkExits(type, mode) {
        const { onCancel, onConfirm, onUseTemplate } = showTool(type, mode)
        fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }))
        expect(onCancel).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByRole('button', { name: 'Close', exact: true }))
        expect(onCancel).toHaveBeenCalledTimes(2)
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape', keyCode: 27 })
        expect(onCancel).toHaveBeenCalledTimes(3)
        expect(toolsApi.createNewTool).not.toHaveBeenCalled()
        expect(toolsApi.updateTool).not.toHaveBeenCalled()
        expect(toolsApi.deleteTool).not.toHaveBeenCalled()
        expect(onConfirm).not.toHaveBeenCalled()
        expect(onUseTemplate).not.toHaveBeenCalled()
    }

    it.each(['light', 'dark'])('Cancel and Close call onCancel in %s', (mode) => checkExits('ADD', mode))
    it.each(['light', 'dark'])('an Edit Tool dialog has them too in %s', (mode) => checkExits('EDIT', mode))
    it.each(['IMPORT', 'TEMPLATE'])('keeps exits available for %s', (type) => checkExits(type, 'light'))
})

/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: (select) => select({ customization: { isDarkMode: false }, notifier: { notifications: [] } })
}))
jest.mock('@/utils/useNotifier', () => () => {})
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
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

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import CreateEvaluationDialog from './CreateEvaluationDialog'

const theme = createTheme({ palette: { teal: { main: '#0d7377' } } })

const nextButton = () => screen.getByRole('button', { name: 'Next' })
const startButton = () => screen.getByRole('button', { name: 'Start Evaluation' })

function mount() {
    const portal = document.createElement('div')
    portal.id = 'portal'
    document.body.append(portal)
    render(
        <ThemeProvider theme={theme}>
            <CreateEvaluationDialog show dialogProps={{ type: 'ADD' }} onCancel={() => {}} onConfirm={() => {}} />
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

beforeEach(() => {
    mount()
})

afterEach(() => {
    cleanup()
    document.getElementById('portal')?.remove()
})

it('keeps Next and Start Evaluation off when a multi-select is cleared to an empty list', async () => {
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

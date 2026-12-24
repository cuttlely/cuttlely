/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
const mockAllowed = { delete: true, update: true }
const mockNavigate = jest.fn()

jest.mock('@/api/harnesses', () => ({
    __esModule: true,
    default: {
        listHarnesses: jest.fn(),
        deleteHarness: jest.fn(),
        deleteIncompleteHarness: jest.fn(),
        getHarness: jest.fn(),
        listRuns: jest.fn()
    }
}))
jest.mock('@/store/context/ErrorContext', () => ({ useError: () => ({ setError: () => {}, handleError: () => {} }) }))
jest.mock('react-router-dom', () => ({
    useNavigate: () => mockNavigate,
    useParams: () => ({ name: 'navi-harness' }),
    useSearchParams: () => [new URLSearchParams(), jest.fn()]
}))
jest.mock('@/layout/MainLayout/ViewHeader', () => ({
    __esModule: true,
    default: ({ title, children }) => require('react').createElement('header', null, title, children)
}))
jest.mock('@/ui-component/cards/MainCard', () => ({
    __esModule: true,
    default: ({ children }) => require('react').createElement('main', null, children)
}))
jest.mock('@/ui-component/cards/ItemCard', () => ({
    __esModule: true,
    default: ({ data, headerActions }) => require('react').createElement('article', null, headerActions, `${data.name} ${data.description}`)
}))
jest.mock('@/ui-component/flow/WhichFlow', () => ({ __esModule: true, default: () => null }))
jest.mock('@/ui-component/flow/TryTheDemo', () => ({ __esModule: true, default: () => null }))
jest.mock('@/ui-component/flow/buildChoices', () => ({ HARNESS_LABEL: 'Agent Team' }))
jest.mock('@/i18n', () => ({ t: (key) => key }))
jest.mock('@/ui-component/button/RBACButtons', () => {
    const React = require('react')
    const gate = (Tag) => {
        const Gated = (props) => {
            const rest = { ...props }
            const permission = rest.permissionId
            delete rest.permissionId
            delete rest.display
            return permission === 'chatflows:delete,agentflows:delete' && !mockAllowed.delete ? null : React.createElement(Tag, rest)
        }
        Gated.displayName = `Gated(${Tag})`
        return Gated
    }
    return { PermissionButton: gate('button'), StyledPermissionButton: gate('button'), PermissionIconButton: gate('button') }
})
jest.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        hasPermission: (permissionId) => (String(permissionId).includes('chatflows:update') ? mockAllowed.update : true)
    })
}))
jest.mock('react-redux', () => ({ useSelector: (selector) => selector({ customization: { isDarkMode: false } }) }))
jest.mock('@/ui-component/button/FlowListMenu', () => ({ __esModule: true, default: () => null }))
jest.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: jest.fn() }))
jest.mock('@/views/chatmessage/HarnessRunTrace', () => ({
    __esModule: true,
    default: () => null,
    questionFromInputPreview: () => '',
    tryItTraceQuestion: () => ''
}))
jest.mock('../../../../../packages/harness/trace.mjs', () => ({
    emptyTrace: () => ({}),
    failTrace: () => ({}),
    reduceHarnessEvent: () => ({})
}))
jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/utils/harnessCanvasChat', () => ({ harnessCanvasRunPath: () => '', harnessRunPath: () => '' }))
jest.mock('./HarnessSchedule', () => ({ __esModule: true, default: () => null }))

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'

import harnessesApi from '@/api/harnesses'
import Harnesses from './index'
import HarnessHome from './HarnessHome'

const teams = [
    { name: 'navi', chatflowId: 'c1', specialists: [{}, {}] },
    { name: 'NAVI-B', specialists: [{}] },
    { name: 'navi-harness', chatflowId: 'c2', orphaned: true, specialists: [{}] }
]
teams.push({ name: 'unfinished-team', chatflowId: 'c3', incomplete: true })

let container
let root

async function render(component) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root.render(createElement(component))
    })
}

const button = (label) =>
    [...document.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') || item.textContent) === label)

const confirmInput = () => document.querySelector('#harness-delete-confirm')

async function typeName(name) {
    await act(async () => {
        fireEvent.change(confirmInput(), { target: { value: name } })
    })
}

async function submitDeleteForm() {
    await act(async () => {
        fireEvent.submit(confirmInput().form)
    })
}

beforeEach(() => {
    mockAllowed.delete = true
    mockAllowed.update = true
    mockNavigate.mockReset()
    harnessesApi.listHarnesses.mockResolvedValue({ data: teams })
    harnessesApi.deleteHarness.mockReset()
    harnessesApi.deleteIncompleteHarness.mockReset()
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
})

describe('Agent Team card delete', () => {
    it('asks with the team name, deletes, and reloads the list', async () => {
        harnessesApi.deleteHarness.mockResolvedValue({ data: { name: 'NAVI-B', deleted: true } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete NAVI-B')))
        expect(document.body.textContent).toContain('Delete agent team "NAVI-B"?')
        harnessesApi.listHarnesses.mockResolvedValue({ data: teams.filter((team) => team.name !== 'NAVI-B') })
        await typeName('NAVI-B')
        await act(async () => fireEvent.click(button('Delete')))
        expect(harnessesApi.deleteHarness).toHaveBeenCalledWith('NAVI-B')
        expect(harnessesApi.listHarnesses).toHaveBeenCalledTimes(2)
        expect(container.textContent).not.toContain('NAVI-B')
    })

    it('shows a permission message on 403 and keeps the card', async () => {
        harnessesApi.deleteHarness.mockRejectedValue({ response: { status: 403, data: { message: 'Forbidden' } } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete navi')))
        await typeName('navi')
        await act(async () => fireEvent.click(button('Delete')))
        expect(document.body.textContent).toContain('You do not have permission to delete this agent team.')
        expect(container.textContent).toContain('navi')
    })

    it('hides the delete button without delete permission', async () => {
        mockAllowed.delete = false
        await render(Harnesses)
        expect(button('Delete navi')).toBeUndefined()
    })

    it('marks an orphan card and keeps it deletable', async () => {
        await render(Harnesses)
        expect(container.textContent).toContain('navi-harness Canvas deleted. This team cannot run.')
        expect(button('Delete navi-harness')).toBeDefined()
    })

    it('deletes an incomplete team through its canvas id', async () => {
        harnessesApi.deleteIncompleteHarness.mockResolvedValue({ data: { id: 'c3' } })
        await render(Harnesses)
        expect(container.textContent).toContain('unfinished-team Incomplete. Open the canvas to finish this team.')
        await act(async () => fireEvent.click(button('Delete unfinished-team')))
        expect(document.body.textContent).toContain('The incomplete canvas for "unfinished-team" will be deleted.')
        harnessesApi.listHarnesses.mockResolvedValue({ data: teams.filter((team) => team.chatflowId !== 'c3') })
        await typeName('unfinished-team')
        await act(async () => fireEvent.click(button('Delete')))
        expect(harnessesApi.deleteIncompleteHarness).toHaveBeenCalledWith('c3')
        expect(harnessesApi.deleteHarness).not.toHaveBeenCalledWith('unfinished-team')
        expect(container.textContent).not.toContain('unfinished-team')
    })

    it('keeps Delete off until the typed name matches', async () => {
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete NAVI-B')))
        expect(button('Delete').disabled).toBe(true)
        await typeName('navi-b')
        expect(button('Delete').disabled).toBe(true)
        await typeName('NAVI')
        expect(button('Delete').disabled).toBe(true)
        await typeName('NAVI-B')
        expect(button('Delete').disabled).toBe(false)
        await typeName('  NAVI-B  ')
        expect(button('Delete').disabled).toBe(false)
    })

    it('does not delete when Enter is pressed with a mismatched name', async () => {
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete navi')))
        await typeName('navi-harness')
        await submitDeleteForm()
        expect(harnessesApi.deleteHarness).not.toHaveBeenCalled()
        expect(document.body.textContent).toContain('Delete agent team "navi"?')
        expect(confirmInput().value).toBe('navi-harness')
    })

    it('deletes when Enter is pressed with the matching name', async () => {
        harnessesApi.deleteHarness.mockResolvedValue({ data: { name: 'navi', deleted: true } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete navi')))
        await typeName('  navi  ')
        harnessesApi.listHarnesses.mockResolvedValue({ data: teams.filter((team) => team.name !== 'navi') })
        await submitDeleteForm()
        expect(harnessesApi.deleteHarness).toHaveBeenCalledWith('navi')
        expect(document.body.textContent).not.toContain('Delete agent team "navi"?')
    })

    it('clears the typed name when the dialog is dismissed', async () => {
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete navi')))
        await typeName('navi')
        const dialog = document.querySelector('[role="dialog"]')
        await act(async () => {
            fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' })
        })
        expect(confirmInput()).toBeNull()
        await act(async () => fireEvent.click(button('Delete NAVI-B')))
        expect(confirmInput().value).toBe('')
        expect(document.body.textContent).toContain('Type "NAVI-B" to confirm')
    })

    it('clears the typed name when the dialog is cancelled and opened on another row', async () => {
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete NAVI-B')))
        await typeName('NAVI-B')
        await act(async () => fireEvent.click(button('Cancel')))
        expect(confirmInput()).toBeNull()
        await act(async () => fireEvent.click(button('Delete navi')))
        expect(confirmInput().value).toBe('')
        expect(document.body.textContent).toContain('Type "navi" to confirm')
        await act(async () => fireEvent.click(button('Cancel')))
        await act(async () => fireEvent.click(button('Delete navi-harness')))
        expect(confirmInput().value).toBe('')
        expect(document.body.textContent).toContain('Type "navi-harness" to confirm')
        expect(document.body.textContent).toContain('Canvas deleted')
    })

    it('requires the name before deleting an incomplete canvas', async () => {
        harnessesApi.deleteIncompleteHarness.mockResolvedValue({ data: { id: 'c3' } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete unfinished-team')))
        expect(button('Delete').disabled).toBe(true)
        await typeName('unfinished')
        await submitDeleteForm()
        expect(harnessesApi.deleteIncompleteHarness).not.toHaveBeenCalled()
        await typeName('unfinished-team')
        harnessesApi.listHarnesses.mockResolvedValue({ data: teams.filter((team) => team.chatflowId !== 'c3') })
        await act(async () => fireEvent.click(button('Delete')))
        expect(harnessesApi.deleteIncompleteHarness).toHaveBeenCalledWith('c3')
        expect(harnessesApi.deleteHarness).not.toHaveBeenCalled()
    })

    it('keeps the dialog, the typed name and the permission message after a 403', async () => {
        harnessesApi.deleteHarness.mockRejectedValue({ response: { status: 403, data: { message: 'Forbidden' } } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete navi')))
        await typeName('navi')
        await act(async () => fireEvent.click(button('Delete')))
        expect(document.body.textContent).toContain('You do not have permission to delete this agent team.')
        expect(document.body.textContent).toContain('Delete agent team "navi"?')
        expect(confirmInput().value).toBe('navi')
        expect(button('Delete').disabled).toBe(false)
        await act(async () => fireEvent.click(button('Cancel')))
        await act(async () => fireEvent.click(button('Delete navi')))
        expect(confirmInput().value).toBe('')
        expect(document.body.textContent).not.toContain('You do not have permission to delete this agent team.')
    })

    it('closes the dialog and reloads the list after a successful delete', async () => {
        harnessesApi.deleteHarness.mockResolvedValue({ data: { name: 'NAVI-B', deleted: true } })
        await render(Harnesses)
        await act(async () => fireEvent.click(button('Delete NAVI-B')))
        await typeName('NAVI-B')
        harnessesApi.listHarnesses.mockResolvedValue({ data: teams.filter((team) => team.name !== 'NAVI-B') })
        const callsBeforeReload = harnessesApi.listHarnesses.mock.calls.length
        await act(async () => fireEvent.click(button('Delete')))
        expect(harnessesApi.deleteHarness).toHaveBeenCalledWith('NAVI-B')
        expect(harnessesApi.listHarnesses.mock.calls.length).toBe(callsBeforeReload + 1)
        expect(document.body.textContent).not.toContain('Delete agent team "NAVI-B"?')
        expect(confirmInput()).toBeNull()
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 400))
        })
        expect(document.querySelector('[role="dialog"]')).toBeNull()
        expect(container.textContent).not.toContain('NAVI-B')
    })
})

describe('Query Lab on a saved harness page', () => {
    it('opens Query Lab when the viewer can update', async () => {
        harnessesApi.getHarness.mockResolvedValue({
            data: { name: 'navi-harness', chatflowId: 'c2', specialists: [{}] }
        })
        harnessesApi.listRuns.mockResolvedValue({ data: [] })
        await render(HarnessHome)
        await act(async () => fireEvent.click(document.querySelector('[data-testid="harness-home-query-lab"]')))
        expect(mockNavigate).toHaveBeenCalledWith('/harnesscanvas/c2?studio=queryLab')
    })

    it('keeps Query Lab closed for a viewer without update permission', async () => {
        mockAllowed.update = false
        harnessesApi.getHarness.mockResolvedValue({
            data: { name: 'navi-harness', chatflowId: 'c2', specialists: [{}] }
        })
        harnessesApi.listRuns.mockResolvedValue({ data: [] })
        await render(HarnessHome)
        const queryLab = document.querySelector('[data-testid="harness-home-query-lab"]')
        expect(queryLab.disabled).toBe(true)
        expect(document.body.textContent).toContain('Changing Query Lab needs update permission.')
        await act(async () => fireEvent.click(queryLab))
        expect(mockNavigate).not.toHaveBeenCalledWith('/harnesscanvas/c2?studio=queryLab')
    })
})

describe('opening an orphan', () => {
    it('shows a clear message instead of the run page', async () => {
        harnessesApi.getHarness.mockResolvedValue({ data: { name: 'navi-harness', chatflowId: 'c2', orphaned: true, specialists: [{}] } })
        harnessesApi.listRuns.mockResolvedValue({ data: [] })
        await render(HarnessHome)
        expect(container.textContent).toContain('The canvas this agent team was built from has been deleted')
        expect(container.textContent).not.toContain('Try it')
    })
})

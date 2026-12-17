/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('react-redux', () => ({ useDispatch: () => mockDispatch, useSelector: (f) => f({ customization: {} }) }))

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import CliLogin from './cliLogin'
import { cliReturnPath } from './cliReturn'

const client = { get: jest.fn(), post: jest.fn() }
const switchWorkspace = (data) => ({ type: 'switch', data })
const Brand = () => <span>Cuttlely</span>
const mockDispatch = jest.fn()
const suffix = 'ab'.repeat(28)
const link = '/cli-login?challenge=' + suffix
const options = {
    userId: 'user',
    userEmail: 'developer@example.invalid',
    workspaceId: 'east',
    workspaceName: 'East team',
    workspaces: [
        { id: 'east', name: 'East team' },
        { id: 'west', name: 'West team' }
    ],
    projects: [
        { id: '1', name: 'Research', kind: 'HARNESS', canEdit: true },
        { id: '2', name: 'Forecast', kind: 'DASHFLOW', canEdit: false }
    ]
}
const label = (text) => screen.getByLabelText(text)
const approve = () => screen.getByRole('button', { name: /connect cli/i })
const SignIn = () => <span>{useLocation().pathname}</span>
const open = (path = link) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path='/cli-login' element={<CliLogin client={client} workspaceSwitchSuccess={switchWorkspace} Logo={Brand} />} />
                <Route path='/login' Component={SignIn} />
                <Route path='/' element={<span>Home</span>} />
            </Routes>
        </MemoryRouter>
    )
beforeEach(() => {
    jest.resetAllMocks()
    sessionStorage.clear()
    client.get.mockResolvedValue({ data: options })
})
afterEach(cleanup)

it('asks for consent and submits just the selected resources, active identity and combined digest once', async () => {
    open()
    await screen.findByText('Research')
    expect(screen.getByText(options.userEmail)).toBeTruthy()
    expect(approve().disabled).toBe(true)
    expect(label(/allow draft edits/i).checked).toBe(false)
    fireEvent.click(label(/Research/))
    fireEvent.change(label(/pairing code/i), { target: { value: '1234-ZZZZ' } })
    expect(approve().disabled).toBe(true)
    fireEvent.change(label(/pairing code/i), { target: { value: '1234-ABCD' } })
    expect(sessionStorage.length).toBe(0)
    expect(approve().disabled).toBe(false)
    expect(client.post).not.toHaveBeenCalled()
    client.post.mockResolvedValue({
        data: { workspaceId: 'east', expiresAt: '2035-01-01T10:00:00Z', scopes: ['project:read'], projects: options.projects.slice(0, 1) }
    })
    fireEvent.click(approve())
    await screen.findByText(/access approved/i)
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.post).toHaveBeenCalledWith(
        '/apikey/cli-approve',
        { userId: 'user', workspaceId: 'east', challenge: '1234abcd' + suffix, projects: [{ kind: 'HARNESS', id: '1' }], edit: false },
        expect.objectContaining({ baseURL: window.location.origin + '/api/v1', retry: false })
    )
    expect(screen.queryByDisplayValue('1234-ABCD')).toBeNull()
})

it('restricts editing to a fully editable selection and resets the choice when the selection changes', async () => {
    open()
    await screen.findByText('Research')
    fireEvent.click(label(/Research/))
    fireEvent.click(label(/allow draft edits/i))
    expect(label(/allow draft edits/i).checked).toBe(true)
    fireEvent.click(label(/select all/i))
    expect(label(/allow draft edits/i).checked).toBe(false)
    expect(label(/allow draft edits/i).disabled).toBe(true)
    expect(label(/Forecast/).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(client.post).not.toHaveBeenCalled()
    expect(screen.queryByText('Research')).toBeNull()
})

it('discards selected projects and the pairing code when switching teams', async () => {
    open()
    await screen.findByText('Research')
    fireEvent.click(label(/Research/))
    fireEvent.change(label(/pairing code/i), { target: { value: 'abcdef12' } })
    client.post.mockResolvedValue({ data: { id: 'user', activeWorkspaceId: 'west' } })
    client.get.mockResolvedValue({ data: { ...options, workspaceId: 'west', workspaceName: 'West team', projects: [options.projects[1]] } })
    fireEvent.change(label(/workspace/i), { target: { value: 'west' } })
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled())
    await screen.findByText('Forecast')
    expect(screen.queryByText('Research')).toBeNull()
    expect(label(/Forecast/).checked).toBe(false)
    expect(label(/pairing code/i).value).toBe('')
    expect(approve().disabled).toBe(true)
})

it('returns through regular login without accepting an arbitrary redirect or retaining a stale request', async () => {
    client.get.mockRejectedValueOnce({ response: { status: 401 } })
    open()
    await screen.findByText('/login')
    expect(cliReturnPath()).toBe(link)
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 60 * 1000)
    expect(cliReturnPath()).toBeNull()
    jest.restoreAllMocks()
    sessionStorage.setItem(sessionStorage.key(0), JSON.stringify({ challenge: '//example.invalid', expires: Date.now() + 10000 }))
    expect(cliReturnPath()).toBeNull()
})
it.each(['', '?challenge=bad', '?challenge=' + suffix + '&challenge=' + suffix])(
    'rejects malformed links %s before loading projects',
    (query) => {
        open('/cli-login' + query)
        expect(client.get).not.toHaveBeenCalled()
        expect(screen.getByText(/cuttlely login/i)).toBeTruthy()
    }
)
it('shows a useful operator hint when project authorization is unavailable', async () => {
    client.get.mockRejectedValueOnce({ response: { status: 503, data: { code: 'CLI_ENFORCEMENT_REQUIRED' } } })
    open()
    await screen.findByText(/access-key enforcement/i)
    expect(client.post).not.toHaveBeenCalled()
})

it('asks the user to start over after a workspace change without replaying the code', async () => {
    client.post.mockRejectedValueOnce({ response: { status: 409 } })
    open()
    await screen.findByText('Research')
    fireEvent.click(label(/Research/))
    fireEvent.click(label(/allow draft edits/i))
    fireEvent.change(label(/pairing code/i), { target: { value: '1111aaaa' } })
    fireEvent.click(approve())
    await screen.findByText(/workspace changed/)
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.post.mock.calls[0][1].edit).toBe(true)
    expect(screen.queryByDisplayValue('1111aaaa')).toBeNull()
    expect(screen.queryByText('Research')).toBeNull()
})

it('never auto-selects projects or falls back to a different workspace when the current one has no projects', async () => {
    client.get.mockResolvedValue({ data: { ...options, projects: [] } })
    open()
    await screen.findByText(/No eligible projects/)
    expect(label(/workspace/i).value).toBe('east')
    expect(approve().disabled).toBe(true)
    expect(client.post).not.toHaveBeenCalled()
})

it('explains what Select all excludes and submits only the eligible projects', async () => {
    client.get.mockResolvedValue({ data: { ...options, unavailable: [{ kind: 'DASHFLOW', name: 'Renewals' }] } })
    open()
    await screen.findByText('Research')
    expect(screen.getByText(/Renewals/)).toBeTruthy()
    fireEvent.click(label(/select all eligible/i))
    fireEvent.change(label(/pairing code/i), { target: { value: 'abcdef12' } })
    client.post.mockResolvedValue({ data: { workspaceId: 'east', expiresAt: '2035-01-01T10:00:00Z' } })
    fireEvent.click(approve())
    await screen.findByText(/access approved/i)
    expect(client.post.mock.calls[0][1].projects).toEqual(options.projects.map(({ kind, id }) => ({ kind, id })))
})
it('keeps selections on a refused approval and requires a fresh confirmation for a smaller selection', async () => {
    client.post.mockRejectedValueOnce({ response: { status: 403, data: { message: 'sensitive details' } } })
    open()
    await screen.findByText('Research')
    fireEvent.click(label(/select all/i))
    fireEvent.change(label(/pairing code/i), { target: { value: 'abcdef12' } })
    fireEvent.click(approve())
    await screen.findByText(/could not approve/i)
    expect(screen.queryByText(/sensitive details|enforcement/i)).toBeNull()
    expect(label(/pairing code/i).value).toBe('')
    expect(label(/Research/).checked).toBe(true)
    expect(label(/Forecast/).checked).toBe(true)
    fireEvent.click(label(/Forecast/))
    expect(approve().disabled).toBe(true)
    expect(client.post).toHaveBeenCalledTimes(1)
    client.post.mockResolvedValue({ data: { workspaceId: 'east', expiresAt: '2035-01-01T10:00:00Z' } })
    fireEvent.change(label(/pairing code/i), { target: { value: 'abcdef12' } })
    fireEvent.click(approve())
    await screen.findByText(/access approved/i)
    expect(client.post.mock.calls[1][1].projects).toEqual([{ kind: 'HARNESS', id: '1' }])
})

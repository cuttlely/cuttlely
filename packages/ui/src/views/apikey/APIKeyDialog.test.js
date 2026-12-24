/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn() }))
jest.mock('@/utils/useNotifier', () => () => {})
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/store/context/ConfigContext', () => ({ useConfig: () => ({ isOpenSource: true }) }))
jest.mock('@/ui-component/dialog/ConfirmDialog', () => () => null)
jest.mock('@/api/auth', () => ({ getAllPermissions: jest.fn() }))
jest.mock('@/hooks/useApi', () => ({
    __esModule: true,
    default: () => ({ data: mockPermissions, request: jest.fn() })
}))
jest.mock('@/api/apikey', () => ({
    options: jest.fn(),
    validate: jest.fn(),
    createNewAPI: jest.fn()
}))

import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import apikeyApi from '@/api/apikey'
import APIKeyDialog from './APIKeyDialog'
import { newAccessPolicy } from './AccessPolicyEditor'

const mockPermissions = { chatflows: [{ key: 'chatflows:view', value: 'View chatflows', isOpenSource: true }] }
const harness = { resourceType: 'HARNESS', resourceId: '12121212-1212-4121-8121-121212121206', name: 'Bakery team' }
const runPolicy = { ...newAccessPolicy(), scopes: ['predict', 'harness:run'] }

beforeEach(() => {
    const portal = document.createElement('div')
    portal.id = 'portal'
    document.body.append(portal)
    jest.clearAllMocks()
    apikeyApi.options.mockResolvedValue({
        data: { resources: [harness], scopes: ['predict', 'harness:run', 'api:read'], rollout: 'on', canGrantAll: false }
    })
    apikeyApi.validate.mockResolvedValue({
        data: {
            valid: false,
            canFix: true,
            suggested: { accessPolicy: runPolicy, permissions: ['chatflows:view'], resources: [harness] }
        }
    })
    apikeyApi.createNewAPI.mockResolvedValue({ data: [{ id: 'created', keyName: 'Call Bakery team', apiKey: 'synthetic-once' }] })
})
afterEach(() => {
    delete mockPermissions.agentflows
    cleanup()
    document.getElementById('portal').remove()
})

it('preselects the saved Harness, accepts its validated run prerequisites and enables creation without Advanced', async () => {
    render(
        <ThemeProvider theme={createTheme()}>
            <APIKeyDialog
                show
                dialogProps={{
                    type: 'ADD',
                    flowId: harness.resourceId,
                    title: 'Create key for this flow',
                    confirmButtonName: 'Create key'
                }}
                onCancel={() => {}}
                onConfirm={() => {}}
            />
        </ThemeProvider>
    )
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Bakery team' }).checked).toBe(true))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create key', exact: true }).disabled).toBe(false))
    expect(apikeyApi.validate).toHaveBeenCalledWith(
        expect.objectContaining({ resources: [{ resourceType: 'HARNESS', resourceId: harness.resourceId }] })
    )
    expect(screen.getByRole('button', { name: /Advanced:/ }).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: /Advanced:/ }))
    expect(screen.getByLabelText('Duration preset').textContent).toBe('90 days')
    fireEvent.click(screen.getByRole('button', { name: /Advanced:/ }))
    expect(screen.getByRole('button', { name: /Advanced:/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/Create a chatflow, agentflow or Harness first/)).toBeNull()
    apikeyApi.validate.mockResolvedValueOnce({ data: { valid: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Create key', exact: true }))
    await screen.findByText(/Copy this key now/)
    expect(apikeyApi.createNewAPI).toHaveBeenCalledWith(
        expect.objectContaining({
            accessPolicy: expect.objectContaining({ scopes: ['predict', 'harness:run'] }),
            permissions: ['chatflows:view'],
            resources: [harness]
        })
    )
    expect(screen.getByRole('button', { name: 'Copy cURL' })).toBeTruthy()
})

it('Advanced removes the Harness grant and creation waits for explicit missing-access repair', async () => {
    const flow = { resourceType: 'CHATFLOW', resourceId: '12121212-1212-4121-8121-121212121202', name: 'Chatflow B' }
    const grants = [flow, harness].map(({ resourceType, resourceId }) => ({ resourceType, resourceId }))
    const suggested = { accessPolicy: runPolicy, permissions: ['chatflows:view'], resources: grants }
    apikeyApi.options.mockResolvedValue({
        data: { resources: [flow, harness], scopes: ['predict', 'harness:run'], rollout: 'on', canGrantAll: false }
    })
    apikeyApi.validate.mockResolvedValue({ data: { valid: false, canFix: true, suggested } })
    const confirmed = jest.fn()
    render(
        <ThemeProvider theme={createTheme()}>
            <APIKeyDialog
                show
                dialogProps={{ type: 'ADD', title: 'Create access key', confirmButtonName: 'Add' }}
                onCancel={() => {}}
                onConfirm={confirmed}
            />
        </ThemeProvider>
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Chatflow B' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Bakery team' }).checked).toBe(true))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add', exact: true }).disabled).toBe(false))
    const advancedToggle = screen.getByRole('button', { name: /Advanced:/ })
    fireEvent.click(advancedToggle)
    const advanced = within(advancedToggle.closest('.MuiAccordion-root'))
    const harnessGrant = await advanced.findByRole('checkbox', { name: 'Bakery team' })
    fireEvent.click(harnessGrant)
    expect(harnessGrant.checked).toBe(false)
    apikeyApi.validate.mockResolvedValueOnce({
        data: {
            valid: false,
            canFix: true,
            missing: ["This key can't call Chatflow B yet: it also needs the Bakery team Harness. Add it?"],
            suggested
        }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }))
    const repair = await screen.findByRole('button', { name: 'Add missing access' })
    expect(screen.getByText(/This key can't call Chatflow B yet/)).toBeTruthy()
    expect(apikeyApi.validate.mock.calls.at(-1)[0].resources).toEqual([grants[0]])
    expect(apikeyApi.createNewAPI).not.toHaveBeenCalled()
    fireEvent.click(repair)
    apikeyApi.validate.mockResolvedValueOnce({ data: { valid: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }))
    await screen.findByText(/Copy this key now/)
    expect(apikeyApi.createNewAPI).toHaveBeenCalledTimes(1)
    expect(apikeyApi.createNewAPI).toHaveBeenCalledWith(expect.objectContaining({ resources: grants }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(confirmed).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('synthetic-once')
})

const creatorScopes = ['flow:create', 'api:read', 'draft:write', 'draft:check']
const creatorPermissions = ['agentflows:create', 'agentflows:view', 'agentflows:update', 'datasets:view', 'evaluators:view']
const agent = { resourceType: 'AGENTFLOW', resourceId: 'agent', name: 'Private agent' }

async function openAuthoringDialog(resources, harnessReferences = []) {
    apikeyApi.options.mockResolvedValue({
        data: {
            resources,
            harnessReferences,
            scopes: [
                ...creatorScopes,
                'predict',
                'draft:publish',
                'project:read',
                'project:check',
                'project:write',
                'project:publish',
                'project:delete',
                'project:create:chatflow',
                'project:create:harness',
                'project:create:dashflow'
            ],
            rollout: 'on',
            canGrantAll: true
        }
    })
    mockPermissions.agentflows = creatorPermissions.map((key) => ({ key, value: key, isOpenSource: true }))
    render(
        <ThemeProvider theme={createTheme()}>
            <APIKeyDialog
                show
                dialogProps={{ type: 'ADD', title: 'Create key', confirmButtonName: 'Add' }}
                onCancel={() => {}}
                onConfirm={() => {}}
            />
        </ThemeProvider>
    )
    await screen.findByLabelText('What will this key do?')
}

it('issues a validated creator key without a starter flow and identifies its public principal for the operator', async () => {
    await openAuthoringDialog([])
    const add = screen.getByRole('button', { name: 'Add', exact: true })
    expect(add.disabled).toBe(true)
    apikeyApi.validate.mockResolvedValueOnce({
        data: {
            valid: false,
            canFix: true,
            suggested: { accessPolicy: { ...runPolicy, scopes: creatorScopes }, permissions: creatorPermissions, resources: [] }
        }
    })
    fireEvent.mouseDown(screen.getByLabelText('What will this key do?'))
    fireEvent.click(await screen.findByRole('option', { name: 'Create private Agentflows with the CLI' }))
    await waitFor(() => expect(add.disabled).toBe(false))
    expect(screen.queryByText(/Create a chatflow, agentflow or Harness first/)).toBeNull()
    expect(screen.getByText(/approved dataset and evaluator/)).toBeTruthy()
    apikeyApi.validate.mockResolvedValueOnce({ data: { valid: true } })
    fireEvent.click(add)
    await screen.findByText(/Copy this key now/)
    const payload = apikeyApi.createNewAPI.mock.calls[0][0]
    expect(payload.resources).toEqual([])
    expect(payload.accessPolicy.scopes).toEqual(creatorScopes)
    expect(payload.accessPolicy.allResources).toBe(false)
    expect(payload.permissions.sort()).toEqual([...creatorPermissions].sort())
    expect(screen.getByText(/CUTTLELY_CLI_CREATORS/).textContent).toContain('created')
    expect(screen.getByText(/CUTTLELY_CLI_CREATORS/).textContent).not.toContain('synthetic-once')
})

it('requires a specific Agentflow for the independent release preset and never suggests a prediction call', async () => {
    await openAuthoringDialog([agent, harness])
    fireEvent.mouseDown(screen.getByLabelText('What will this key do?'))
    fireEvent.click(await screen.findByRole('option', { name: 'Publish verified Agentflows with the CLI' }))
    const add = screen.getByRole('button', { name: 'Add', exact: true })
    expect(add.disabled).toBe(true)
    expect(screen.queryByRole('checkbox', { name: harness.name })).toBeNull()
    apikeyApi.validate.mockResolvedValueOnce({
        data: {
            valid: false,
            canFix: true,
            suggested: { accessPolicy: { ...runPolicy, scopes: ['draft:publish'] }, permissions: ['agentflows:update'], resources: [agent] }
        }
    })
    fireEvent.click(screen.getByRole('checkbox', { name: agent.name }))
    await waitFor(() => expect(add.disabled).toBe(false))
    apikeyApi.validate.mockResolvedValueOnce({ data: { valid: true } })
    fireEvent.click(add)
    await screen.findByText(/Copy this key now/)
    const payload = apikeyApi.createNewAPI.mock.calls[0][0]
    expect(payload.resources).toEqual([agent])
    expect(payload.accessPolicy.scopes).toEqual(['draft:publish'])
    expect(payload.permissions).toEqual(['agentflows:update'])
    expect(screen.queryByRole('button', { name: 'Copy cURL' })).toBeNull()
})

it('opens project access with no defaults and keeps a dependency separate from direct Harness authority', async () => {
    const ref = { ...harness, resourceType: 'HARNESS_REF' }
    const board = { name: 'Sales', resourceType: 'DASHFLOW', resourceId: 'board', requiredHarnesses: [harness.name] }
    await openAuthoringDialog([agent, harness, board], [ref])
    fireEvent.mouseDown(screen.getByLabelText('What will this key do?'))
    fireEvent.click(await screen.findByRole('option', { name: 'Configure CLI project access' }))
    const read = await screen.findByRole('checkbox', { name: 'project:read' })
    expect(read.checked).toBe(false)
    expect(screen.getByRole('checkbox', { name: 'project:publish' }).checked).toBe(false)
    expect(screen.getByRole('checkbox', { name: 'project:delete' }).checked).toBe(false)
    fireEvent.click(read)
    expect(screen.queryByRole('checkbox', { name: /All resources in this workspace/ })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: board.name }))
    fireEvent.click(screen.getByRole('checkbox', { name: harness.name + ' (reference only)' }))
    expect(screen.getByRole('checkbox', { name: harness.name }).checked).toBe(false)
    expect(screen.getByRole('checkbox', { name: 'predict' }).checked).toBe(false)
    expect(screen.getByText(/Policy preview: 1 operations; 2 selected resources/)).toBeTruthy()
    expect(apikeyApi.validate).not.toHaveBeenCalled()
})

it.each(['chatflow', 'harness', 'dashflow'])(
    'requires an explicit creator selection for a new %s without existing targets',
    async (kind) => {
        await openAuthoringDialog([harness], [{ ...harness, resourceType: 'HARNESS_REF' }])
        fireEvent.mouseDown(screen.getByLabelText('What will this key do?'))
        fireEvent.click(await screen.findByRole('option', { name: 'Configure CLI project access' }))
        fireEvent.change(screen.getByPlaceholderText('My New Key'), { target: { value: 'New project' } })
        const add = screen.getByRole('button', { name: 'Add', exact: true })
        for (const scope of ['project:create:' + kind, 'project:read', 'project:write', 'project:check']) {
            expect(add.disabled).toBe(true)
            fireEvent.click(screen.getByRole('checkbox', { name: scope }))
        }
        expect(screen.getByRole('checkbox', { name: 'project:publish' }).checked).toBe(false)
        if (kind === 'dashflow') {
            expect(add.disabled).toBe(true)
            expect(screen.getByRole('checkbox', { name: harness.name }).disabled).toBe(true)
            fireEvent.click(screen.getByRole('checkbox', { name: harness.name + ' (reference only)' }))
        }
        expect(add.disabled).toBe(false)
        expect(apikeyApi.validate).not.toHaveBeenCalled()
    }
)

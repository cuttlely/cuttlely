/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
/* eslint-disable react/prop-types */
jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
jest.mock('@/hooks/useApi', () => () => ({ data: null, error: null, loading: false, request: jest.fn() }))
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ hasPermission: () => true }) }))
jest.mock('@/hooks/useConfirm', () => {
    const confirm = jest.fn()
    return { __esModule: true, default: () => ({ confirm }) }
})
jest.mock('react-redux', () => ({
    useDispatch: () => jest.fn(),
    useSelector: (selector) => selector({ canvas: { isDirty: false, componentNodes: [] }, customization: { isDarkMode: false } })
}))
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }))
jest.mock('@mui/material/useMediaQuery', () => () => false)
jest.mock('@/api/chatflows', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/flowVersions', () => ({
    __esModule: true,
    default: {
        getStatus: jest.fn(() => Promise.resolve({ data: { enabled: false } })),
        listVersions: jest.fn(() => Promise.resolve({ data: { versions: [] } }))
    }
}))
jest.mock('@/api/flowDrafts', () => ({
    __esModule: true,
    default: { discardDraft: jest.fn(), publish: jest.fn() }
}))
jest.mock('@/views/settings', () => () => null)
jest.mock('@/ui-component/flow/FlowiseMigrationWizard', () => jest.fn(() => null))
jest.mock('@/views/canvas/ImportVerifyDialog', () => {
    const React = require('react')
    return function mockDialog(props) {
        return React.createElement(
            'button',
            {
                type: 'button',
                'data-testid': 'import-verify-canvas',
                onClick: () => {
                    const deliver = props.onImported
                    if (deliver) deliver('{"nodes":[{"id":"imported"}],"edges":[]}')
                }
            },
            'import'
        )
    }
})
jest.mock('@/ui-component/dialog/SaveChatflowDialog', () => jest.fn(() => null))
jest.mock('@/views/chatflows/APICodeDialog', () => () => null)
jest.mock('@/ui-component/dialog/ViewMessagesDialog', () => () => null)
jest.mock('@/ui-component/dialog/ViewLeadsDialog', () => () => null)
jest.mock('@/ui-component/dialog/ExportAsTemplateDialog', () => () => null)
jest.mock('@/views/vectorstore/UpsertHistoryDialog', () => () => null)
jest.mock('@/ui-component/dialog/ChatflowConfigurationDialog', () => () => null)
jest.mock('@/views/harnesses/HarnessScheduleDialog', () => () => null)
jest.mock('@/views/canvas/VersionHistoryDrawer', () => () => null)
jest.mock('@/views/canvas/PublishDialog', () => () => null)
jest.mock('@/ui-component/editor/CodeEditor', () => {
    const { createElement } = require('react')
    return {
        CodeEditor: ({ value, onValueChange }) =>
            createElement('textarea', {
                'data-testid': 'edit-json-text',
                value,
                onChange: (event) => onValueChange(event.target.value)
            })
    }
})

import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import flowDraftsApi from '@/api/flowDrafts'
import FlowiseMigrationWizard from '@/ui-component/flow/FlowiseMigrationWizard'
import CanvasHeader from './CanvasHeader'

const { confirm } = jest.requireMock('@/hooks/useConfirm').default()

const theme = createTheme({
    palette: {
        canvasHeader: {
            deployLight: '#eee',
            deployDark: '#111',
            saveLight: '#eee',
            saveDark: '#111',
            settingsLight: '#eee',
            settingsDark: '#111'
        }
    }
})

const graph = (label, path) =>
    JSON.stringify({
        nodes: [{ id: 'src', data: { label, inputs: { paths: path } } }],
        edges: []
    })

const appliedCanvases = (onApplyCanvas) => onApplyCanvas.mock.calls.map((call) => call[0])

describe('Canvas header discard', () => {
    afterEach(() => {
        flowDraftsApi.discardDraft.mockReset()
        confirm.mockReset()
        document.body.innerHTML = ''
    })

    const open = async (flowData, type = 'ETL', headerProps = {}) => {
        const onApplyCanvas = jest.fn()
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasHeader, {
                        chatflow: { id: 'flow-1', name: 'Upgrade catalog', type, flowData },
                        isAgentCanvas: type === 'AGENTFLOW',
                        isAgentflowV2: type === 'AGENTFLOW',
                        isEtlCanvas: type === 'ETL',
                        handleSaveFlow: () => {},
                        handleDeleteFlow: () => {},
                        handleLoadFlow: () => {},
                        draftStatus: {
                            mode: 'draft',
                            draft: { flowData: graph('Streaming Files', 'draft.csv'), stale: true }
                        },
                        onApplyCanvas,
                        ...headerProps
                    })
                )
            )
        })
        return { root, onApplyCanvas }
    }

    const discard = async () => {
        const button = [...document.body.querySelectorAll('button')].find((item) => item.textContent === 'Discard draft')
        expect(button).toBeTruthy()
        await act(async () => {
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        })
    }

    test('Publish instantly still shows Publish and Discard while a draft exists', async () => {
        const view = await open(graph('Chat', 'live.csv'), 'CHATFLOW', {
            draftStatus: {
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true,
                draft: { flowData: graph('Chat', 'imported.csv'), stale: false, hash: 'imported' }
            }
        })
        const labels = [...document.body.querySelectorAll('button')].map((item) => item.textContent)
        expect(labels).toContain('Publish')
        expect(labels).toContain('Discard draft')
        act(() => view.root.unmount())
    })

    test.each(['CHATFLOW', 'AGENTFLOW', 'ETL'])('a %s discard applies the Live canvas', async (type) => {
        const live = graph(type, 'outdoor-catalog.csv')
        confirm.mockResolvedValue(true)
        flowDraftsApi.discardDraft.mockResolvedValue({ data: { mode: 'draft', draft: null } })
        const view = await open(live, type)
        await discard()
        expect(appliedCanvases(view.onApplyCanvas)).toEqual([live])
        for (const value of appliedCanvases(view.onApplyCanvas)) {
            const parsed = JSON.parse(value)
            expect(Array.isArray(parsed.nodes)).toBe(true)
            expect(Array.isArray(parsed.edges)).toBe(true)
        }
        act(() => view.root.unmount())
    })

    test.each([
        ['missing', undefined],
        ['blank', ''],
        ['unreadable', 'not json']
    ])('discard does not apply a %s Live canvas', async (_label, flowData) => {
        confirm.mockResolvedValue(true)
        flowDraftsApi.discardDraft.mockResolvedValue({ data: { mode: 'draft', draft: null } })
        const view = await open(flowData)
        await discard()
        expect(flowDraftsApi.discardDraft).toHaveBeenCalledWith('flow-1')
        expect(view.onApplyCanvas).not.toHaveBeenCalled()
        act(() => view.root.unmount())
    })

    it('passes a catalog failure and retry action to the wizard', async () => {
        const retry = jest.fn()
        const view = await open(graph('Chat', 'input.txt'), 'CHATFLOW', {
            catalogLoading: false,
            catalogError: new Error('catalog unavailable'),
            onRetryCatalog: retry
        })
        const props = FlowiseMigrationWizard.mock.calls.at(-1)[0]
        expect(props.catalogPending).toBe(false)
        expect(props.catalogFailed).toBe(true)
        expect(props.onRetryCatalog).toBe(retry)
        act(() => view.root.unmount())
    })

    test('blocks name and publish writes while a canvas save is active', async () => {
        const view = await open(graph('Chat', 'input.txt'), 'CHATFLOW', { saveQueueBusy: true })
        const publish = document.body.querySelector('[data-testid="publish-button"]')
        expect(publish.disabled).toBe(true)
        expect(publish.getAttribute('title')).toBe('Save your changes first')

        const edit = document.body.querySelector('[title="Edit Name"]')
        await act(async () => edit.firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        const saveName = document.body.querySelector('[title="Saving…"]')
        expect(saveName.disabled).toBe(true)
        act(() => view.root.unmount())
    })

    test('sends an inline name through the shared lane and gives Save the current name', async () => {
        const handleSaveFlowName = jest.fn()
        const handleSaveFlow = jest.fn()
        const onChatflowUpdated = jest.fn()
        const view = await open(graph('Chat', 'input.txt'), 'CHATFLOW', { handleSaveFlowName, handleSaveFlow, onChatflowUpdated })
        const edit = document.body.querySelector('[title="Edit Name"]')
        await act(async () => edit.firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        const input = document.body.querySelector('input')
        input.value = 'Current name'
        const saveName = document.body.querySelector('[title="Save Name"]')
        await act(async () => saveName.dispatchEvent(new MouseEvent('click', { bubbles: true })))

        expect(handleSaveFlowName).toHaveBeenCalledWith('Current name', expect.objectContaining({ onAck: expect.any(Function) }))
        const saveCanvas = document.body.querySelector('[title="Save Chatflow"]')
        await act(async () => saveCanvas.firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        expect(handleSaveFlow).toHaveBeenCalledWith('Current name')
        await act(async () => handleSaveFlowName.mock.calls[0][1].onAck({ id: 'flow-1', name: 'Current name' }))
        expect(onChatflowUpdated).toHaveBeenCalledWith(expect.objectContaining({ name: 'Current name' }))
        act(() => view.root.unmount())
    })

    test('keeps an unanswered inline name for the next canvas Save', async () => {
        const handleSaveFlowName = jest.fn()
        const handleSaveFlow = jest.fn()
        const onDirty = jest.fn()
        const view = await open(graph('Chat', 'input.txt'), 'CHATFLOW', { handleSaveFlowName, handleSaveFlow, onDirty })
        const edit = document.body.querySelector('[title="Edit Name"]')
        await act(async () => edit.firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        const input = document.body.querySelector('input')
        input.value = 'Name still here'
        await act(async () => document.body.querySelector('[title="Save Name"]').dispatchEvent(new MouseEvent('click', { bubbles: true })))
        await act(async () => handleSaveFlowName.mock.calls[0][1].onError(Object.assign(new Error('No answer'), { saveAgain: true })))
        expect(onDirty).toHaveBeenCalledTimes(1)
        await act(async () =>
            document.body
                .querySelector('[title="Save Chatflow"]')
                .firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        expect(handleSaveFlow).toHaveBeenCalledWith('Name still here')
        act(() => view.root.unmount())
    })
})

describe('Canvas header import', () => {
    afterEach(() => {
        document.body.innerHTML = ''
    })

    test('an imported draft replaces the visible canvas', async () => {
        const onApplyCanvas = jest.fn()
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasHeader, {
                        chatflow: { id: 'flow-1', name: 'Upgrade catalog', type: 'CHATFLOW', flowData: graph('Old', '') },
                        handleSaveFlow: () => {},
                        handleDeleteFlow: () => {},
                        handleLoadFlow: () => {},
                        onApplyCanvas
                    })
                )
            )
        })
        const apply = document.body.querySelector('[data-testid="import-verify-canvas"]')
        await act(async () => apply.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        expect(onApplyCanvas).toHaveBeenCalledWith('{"nodes":[{"id":"imported"}],"edges":[]}')
        act(() => root.unmount())
    })
})

describe('Canvas header Edit JSON', () => {
    afterEach(() => {
        document.body.innerHTML = ''
    })

    const live = JSON.stringify({
        nodes: [
            {
                id: 'src',
                type: 'customNode',
                position: { x: 12, y: 24 },
                data: { id: 'src', name: 'csvFile', label: 'Live card', inputs: { paths: 'unsaved.csv' } }
            }
        ],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 }
    })

    const open = async (type, extra = {}) => {
        const onApplyEditedCanvas = jest.fn()
        const getEditableCanvasJson = jest.fn(() => live)
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasHeader, {
                        chatflow: { id: 'flow-1', name: 'ZZ-TEST canvas', type, flowData: graph('Saved', 'saved.csv') },
                        isAgentCanvas: type === 'AGENTFLOW',
                        isAgentflowV2: type === 'AGENTFLOW',
                        isHarnessCanvas: type === 'HARNESS',
                        isEtlCanvas: type === 'ETL',
                        handleSaveFlow: jest.fn(),
                        handleDeleteFlow: () => {},
                        handleLoadFlow: () => {},
                        getEditableCanvasJson,
                        onApplyEditedCanvas,
                        canvasRevision: 3,
                        ...extra
                    })
                )
            )
        })
        return { root, onApplyEditedCanvas, getEditableCanvasJson }
    }

    test.each(['CHATFLOW', 'AGENTFLOW', 'HARNESS', 'ETL'])('a %s editor shows Edit JSON and opens the live canvas', async (type) => {
        const view = await open(type)
        const button = document.body.querySelector('[data-testid="edit-canvas-json-button"]')
        expect(button).toBeTruthy()
        await act(async () => button.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        expect(view.getEditableCanvasJson).toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-dialog"]')).toBeTruthy()
        expect(document.body.querySelector('[data-testid="edit-json-text"]').value).toBe(live)
        act(() => view.root.unmount())
    })

    test('Apply to canvas uses the local edited-canvas callback and does not save', async () => {
        const handleSaveFlow = jest.fn()
        const view = await open('CHATFLOW', { handleSaveFlow })
        await act(async () =>
            document.body.querySelector('[data-testid="edit-canvas-json-button"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        const field = document.body.querySelector('[data-testid="edit-json-text"]')
        const next = live.replace('Live card', 'Edited card')
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
        await act(async () => {
            setter.call(field, next)
            field.dispatchEvent(new Event('input', { bubbles: true }))
            field.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await act(async () =>
            document.body.querySelector('[data-testid="edit-canvas-json-apply"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        expect(view.onApplyEditedCanvas).toHaveBeenCalled()
        expect(handleSaveFlow).not.toHaveBeenCalled()
        act(() => view.root.unmount())
    })

    test.each(['ctrlKey', 'metaKey'])('%s+S cannot save the underlying canvas while editing or discarding JSON', async (modifier) => {
        const handleSaveFlow = jest.fn()
        const view = await open('CHATFLOW', { handleSaveFlow })
        const byId = (id) => document.body.querySelector(`[data-testid="edit-canvas-json-${id}"]`)
        const shortcut = async (target) => {
            const event = new KeyboardEvent('keydown', { key: 's', [modifier]: true, bubbles: true, cancelable: true })
            await act(async () => {
                target.focus()
                target.dispatchEvent(event)
            })
            expect(event.defaultPrevented).toBe(true)
        }
        await act(async () => byId('button').click())
        const field = document.body.querySelector('[data-testid="edit-json-text"]')
        await act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, '{')
            field.dispatchEvent(new Event('input', { bubbles: true }))
            field.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await act(async () => byId('apply').click())
        expect(byId('errors')).toBeTruthy()
        await shortcut(byId('apply'))
        await act(async () => byId('cancel').click())
        await shortcut(byId('keep'))
        expect(handleSaveFlow).not.toHaveBeenCalled()
        expect(view.onApplyEditedCanvas).not.toHaveBeenCalled()
        await act(async () => byId('discard').click())
        await shortcut(byId('button'))
        expect(handleSaveFlow).toHaveBeenCalledTimes(1)
        act(() => view.root.unmount())
    })

    test('captures the canvas revision after the Query Lab review finishes', async () => {
        let finishReview
        const handleSaveFlow = jest.fn()
        const onBeforeEditJson = jest.fn(
            () =>
                new Promise((resolve) => {
                    finishReview = resolve
                })
        )
        const view = await open('HARNESS', { onBeforeEditJson, canvasRevision: 3, handleSaveFlow })
        await act(async () =>
            document.body.querySelector('[data-testid="edit-canvas-json-button"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
        )
        expect(onBeforeEditJson).toHaveBeenCalled()
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }))
        })
        expect(handleSaveFlow).not.toHaveBeenCalled()
        await act(async () => {
            view.root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasHeader, {
                        chatflow: { id: 'flow-1', name: 'ZZ-TEST canvas', type: 'HARNESS', flowData: graph('Saved', 'saved.csv') },
                        isHarnessCanvas: true,
                        handleSaveFlow: jest.fn(),
                        handleDeleteFlow: () => {},
                        handleLoadFlow: () => {},
                        getEditableCanvasJson: view.getEditableCanvasJson,
                        onApplyEditedCanvas: view.onApplyEditedCanvas,
                        canvasRevision: 4,
                        onBeforeEditJson
                    })
                )
            )
        })
        await act(async () => finishReview(true))
        expect(document.body.querySelector('[data-testid="edit-canvas-json-dialog"]')).toBeTruthy()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-stale"]')).toBeNull()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-apply"]').disabled).toBe(false)
        act(() => view.root.unmount())
    })

    test('a new unsaved harness offers Save harness', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasHeader, {
                        chatflow: { name: 'ZZ-TEST unsaved', type: 'HARNESS' },
                        isHarnessCanvas: true,
                        queryLabVisible: false,
                        queryLabSpecialistCount: 0,
                        handleSaveFlow: jest.fn(),
                        handleDeleteFlow: () => {},
                        handleLoadFlow: () => {}
                    })
                )
            )
        })
        const setup = container.querySelector('[data-testid="ql-setup-button"]')
        expect(setup).toBeTruthy()
        expect(setup.disabled).toBe(false)
        expect(setup.textContent).toBe('Save harness')
        act(() => setup.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        expect(jest.requireMock('@/ui-component/dialog/SaveChatflowDialog').mock.calls.at(-1)[0].show).toBe(true)
        expect(container.querySelector('[data-testid="ql-missing-reason"]').textContent).toMatch(/Save this harness first/)
        expect(container.querySelector('[data-testid="query-lab-mode-switch"]')).toBeNull()
        act(() => root.unmount())
    })

    test('saved harness without specialists names the next step', async () => {
        const view = await open('HARNESS', {
            isHarnessCanvas: true,
            queryLabVisible: false,
            queryLabSpecialistCount: 0,
            onDraftStatus: jest.fn()
        })
        const setup = document.body.querySelector('[data-testid="ql-setup-button"]')
        expect(setup.disabled).toBe(false)
        expect(setup.textContent).toBe('Set up Query Lab')
        expect(document.body.querySelector('[data-testid="ql-missing-reason"]').textContent).toBe(
            'Query Lab is off. Turn it on, then add a specialist.'
        )
        act(() => setup.dispatchEvent(new MouseEvent('click', { bubbles: true })))
        act(() => view.root.unmount())
    })

    test('Save harness waits while the save queue is busy', async () => {
        const view = await open('HARNESS', {
            chatflow: { name: 'ZZ-TEST unsaved', type: 'HARNESS' },
            saveQueueBusy: true
        })
        const setup = document.body.querySelector('[data-testid="ql-setup-button"]')
        expect(setup.textContent).toBe('Save harness')
        expect(setup.disabled).toBe(true)
        act(() => view.root.unmount())
    })

    test('saved harness with specialists explains the table selection', async () => {
        const view = await open('HARNESS', { queryLabSpecialistCount: 1 })
        expect(document.body.querySelector('[data-testid="ql-missing-reason"]').textContent).toBe(
            'Query Lab is off. Turn it on to pick the tables this team can query.'
        )
        act(() => view.root.unmount())
    })
})

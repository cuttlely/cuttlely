/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import nodesApi from '@/api/nodes'
import { fetchList } from './AsyncDropdown'
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { AsyncDropdown } from './AsyncDropdown'

jest.mock('@/api/nodes', () => ({ __esModule: true, default: { executeNodeLoadMethod: jest.fn() } }))
jest.mock('@/api/credentials', () => ({ __esModule: true, default: { getCredentialsByName: jest.fn() } }))
jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))

describe('AsyncDropdown load requests', () => {
    test('fetchList uses the shared node client and passes cancellation config', async () => {
        const signal = new AbortController().signal
        nodesApi.executeNodeLoadMethod.mockResolvedValueOnce({ data: [{ name: 'one' }] })
        const nodeData = {
            name: 'exampleNode',
            credential: 'credential-id',
            inputParams: [{ name: 'choice', loadMethod: 'choices' }]
        }
        await expect(fetchList({ name: 'choice', nodeData }, { signal })).resolves.toEqual([{ name: 'one' }])
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledWith(
            'exampleNode',
            expect.objectContaining({ loadMethod: 'choices', credential: 'credential-id' }),
            { signal }
        )
    })
})

jest.mock('react-redux', () => ({ useSelector: (select) => select({ customization: { isDarkMode: false } }) }))

describe('AsyncDropdown option text', () => {
    test('optionText replaces label and description', async () => {
        const query = { name: 'query', label: 'QUERY', description: 'RAW instructions' }
        nodesApi.executeNodeLoadMethod.mockResolvedValue({ data: [query] })
        const onSelect = jest.fn()
        const props = {
            name: 'mcpActions',
            nodeData: { id: 'pg-1', name: 'postgreSQLMCP', inputParams: [{ name: 'mcpActions', loadMethod: 'listActions' }] },
            value: '["query"]',
            multiple: true,
            onSelect
        }
        const optionText = () => ({ label: 'Run SQL in the practice store (QUERY)', description: 'Plain query help.' })
        const view = (text) =>
            createElement(ThemeProvider, { theme: createTheme() }, createElement(AsyncDropdown, { ...props, optionText: text }))
        const { rerender } = render(view(optionText))
        await waitFor(() => expect(screen.getByText('Plain query help.')).toBeTruthy())
        expect(screen.getByText('Run SQL in the practice store (QUERY)')).toBeTruthy()
        expect(screen.queryByText('RAW instructions')).toBeNull()
        fireEvent.mouseDown(screen.getByRole('combobox'))
        const option = await screen.findByRole('option', { name: /Run SQL in the practice store/ })
        expect(option.textContent).toContain('Plain query help.')
        expect(document.body.textContent).not.toContain('RAW instructions')
        fireEvent.click(option)
        expect(onSelect).toHaveBeenLastCalledWith('')
        fireEvent.mouseDown(screen.getByRole('combobox'))
        fireEvent.click(await screen.findByRole('option', { name: /Run SQL in the practice store/ }))
        expect(onSelect).toHaveBeenLastCalledWith('["query"]')
        expect(query).toEqual({ name: 'query', label: 'QUERY', description: 'RAW instructions' })
        fireEvent.mouseDown(screen.getByRole('combobox'))
        fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
        expect(screen.queryByRole('listbox')).toBeNull()

        rerender(view(undefined))
        await waitFor(() => expect(screen.getByText('RAW instructions')).toBeTruthy())
        expect(screen.getByText('QUERY')).toBeTruthy()
        expect(screen.queryByText('Plain query help.')).toBeNull()
    })

    test('optionText also applies to a single selected value and search', async () => {
        nodesApi.executeNodeLoadMethod.mockResolvedValue({ data: [{ name: 'query', label: 'QUERY', description: 'RAW instructions' }] })
        render(
            createElement(
                ThemeProvider,
                { theme: createTheme() },
                createElement(AsyncDropdown, {
                    name: 'mcpActions',
                    nodeData: { id: 'pg-2', name: 'postgreSQLMCP', inputParams: [{ name: 'mcpActions', loadMethod: 'listActions' }] },
                    value: 'query',
                    onSelect: jest.fn(),
                    optionText: () => ({ label: 'Run SQL queries (QUERY)', description: 'Plain query help.' })
                })
            )
        )
        await waitFor(() => expect(screen.getByRole('combobox').value).toBe('Run SQL queries (QUERY)'))
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Run SQL' } })
        expect(await screen.findByRole('option', { name: /Run SQL queries/ })).toBeTruthy()
        expect(document.body.textContent).not.toContain('RAW instructions')
    })
})

describe('AsyncDropdown reused for another card', () => {
    test('switching the card aborts the previous credential load and loads for the new card', async () => {
        const { createElement } = require('react')
        const { act } = require('react-dom/test-utils')
        const { createRoot } = require('react-dom/client')
        const { ThemeProvider, createTheme } = require('@mui/material/styles')
        const credentialsApi = require('@/api/credentials').default
        const { AsyncDropdown } = require('./AsyncDropdown')
        const signals = []
        credentialsApi.getCredentialsByName.mockImplementation((names, config) => {
            signals.push({ names, signal: config?.signal })
            return new Promise(() => {})
        })
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        const render = (id, credentialNames) =>
            act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(AsyncDropdown, {
                            name: 'credential',
                            nodeData: { id, name: 'card', inputParams: [{ name: 'credential' }] },
                            value: '',
                            onSelect: () => {},
                            credentialNames
                        })
                    )
                )
            })
        await render('node-a', ['openAIApi'])
        await render('node-b', ['anthropicApi'])
        expect(signals.map((call) => call.names)).toEqual(['openAIApi', 'anthropicApi'])
        expect(signals[0].signal.aborted).toBe(true)
        expect(signals[1].signal.aborted).toBe(false)
        await act(async () => root.unmount())
    })

    test('switching the card clears the old options and shows the new card value after its load', async () => {
        const { createElement } = require('react')
        const { act } = require('react-dom/test-utils')
        const { createRoot } = require('react-dom/client')
        const { ThemeProvider, createTheme } = require('@mui/material/styles')
        const credentialsApi = require('@/api/credentials').default
        const { AsyncDropdown } = require('./AsyncDropdown')
        const pending = {}
        credentialsApi.getCredentialsByName.mockImplementation(
            (names) =>
                new Promise((resolve) => {
                    pending[names] = resolve
                })
        )
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        const render = (id, credentialNames, value) =>
            act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(AsyncDropdown, {
                            name: 'credential',
                            nodeData: { id, name: 'card', inputParams: [{ name: 'credential' }] },
                            value,
                            onSelect: () => {},
                            credentialNames
                        })
                    )
                )
            })

        await render('node-a', ['providerA'], 'a-id')
        await act(async () => pending.providerA({ data: [{ id: 'a-id', name: 'Alpha' }] }))
        expect(container.querySelector('input').value).toBe('Alpha')

        await render('node-b', ['providerB'], 'b-id')
        expect(container.querySelector('input').value).toBe('')
        await act(async () =>
            pending.providerB({
                data: [
                    { id: 'a-id', name: 'Alpha' },
                    { id: 'b-id', name: 'Beta' }
                ]
            })
        )
        expect(container.querySelector('input').value).toBe('Beta')
        await act(async () => root.unmount())
    })

    test('a failed credential load shows Retry without claiming there are no saved credentials', async () => {
        const { createElement } = require('react')
        const { act } = require('react-dom/test-utils')
        const { createRoot } = require('react-dom/client')
        const { ThemeProvider, createTheme } = require('@mui/material/styles')
        const credentialsApi = require('@/api/credentials').default
        const { AsyncDropdown } = require('./AsyncDropdown')
        credentialsApi.getCredentialsByName.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { request: {} }))
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)

        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(AsyncDropdown, {
                        name: 'credential',
                        nodeData: { id: 'node-a', name: 'card', inputParams: [{ name: 'credential' }] },
                        value: '',
                        onSelect: () => {},
                        credentialNames: ['providerA']
                    })
                )
            )
        })

        expect(container.textContent).toContain('Could not load this list')
        expect(container.textContent).toContain('Retry')
        expect(container.textContent).not.toContain('No credential is saved')
        await act(async () => root.unmount())
    })
})

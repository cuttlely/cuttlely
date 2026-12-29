/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
const mockDispatch = jest.fn()
const mockState = { customization: { isDarkMode: false }, auth: { isAuthenticated: true, user: { id: 'palette-user' } } }

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost', AGENTFLOW_ICONS: [] }))

jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: (selector) => selector(mockState)
}))

jest.mock('@/ui-component/dialog/BuildWithAIDialog', () => () => null)

import { createElement } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import AddNodes from './AddNodes'
import fs from 'fs'
import path from 'path'
import { searchNodes } from '@/utils/nodeSearch'
import { visibleInPalette } from '@/utils/nodePalette'

const theme = createTheme()

const nodesData = [
    {
        name: 'calculator',
        label: 'Calculator',
        category: 'Tools',
        description: 'Math tool'
    },
    {
        name: 'bufferMemory',
        label: 'Buffer Memory',
        category: 'Memory',
        description: 'Conversation buffer'
    }
]

const openPanel = async (props = {}) => {
    await act(async () => {
        render(createElement(ThemeProvider, { theme }, createElement(AddNodes, { nodesData, ...props })))
    })
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'add' }))
    })
}

describe('Add Nodes search field', () => {
    beforeEach(() => {
        mockDispatch.mockClear()
        jest.useFakeTimers()
    })

    afterEach(() => {
        jest.useRealTimers()
        document.body.innerHTML = ''
    })

    test('uses Search nodes as the accessible name, not weight', async () => {
        await openPanel()
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        expect(input.id).toBe('input-search-node')
        expect(screen.queryByRole('textbox', { name: 'weight' })).toBeNull()
    })

    test('keeps the Search nodes placeholder', async () => {
        await openPanel()
        expect(screen.getByRole('textbox', { name: 'Search nodes' }).getAttribute('placeholder')).toBe('Search nodes')
    })

    test('filters the palette after the search delay', async () => {
        await openPanel()
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        fireEvent.change(input, { target: { value: 'Calculator' } })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(screen.getByText('Calculator')).toBeTruthy()
        expect(screen.queryByText('Buffer Memory')).toBeNull()
    })

    test('restores the full list when the search is cleared by typing', async () => {
        await openPanel()
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        fireEvent.change(input, { target: { value: 'Calculator' } })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(screen.queryByText('Buffer Memory')).toBeNull()

        fireEvent.change(input, { target: { value: '' } })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })

        const panel = within(document.body)
        expect(panel.getByText('Tools')).toBeTruthy()
        expect(panel.getByText('Memory')).toBeTruthy()
        expect(panel.getByText('Calculator')).toBeTruthy()
        expect(panel.getByText('Buffer Memory')).toBeTruthy()
    })

    test('no match shows suggestions and Clear search', async () => {
        await openPanel()
        fireEvent.change(screen.getByRole('textbox', { name: 'Search nodes' }), { target: { value: 'zzzz' } })
        await act(async () => jest.advanceTimersByTime(500))
        const empty = screen.getByTestId('add-nodes-empty')
        expect(empty.getAttribute('role')).toBe('status')
        expect(empty.textContent).toContain('No nodes match “zzzz”')
        expect(empty.textContent).toContain('Try a shorter word, or pick a suggestion:')
        for (const term of ['chat model', 'tool', 'memory']) expect(within(empty).getByRole('button', { name: term })).toBeTruthy()

        fireEvent.click(within(empty).getByRole('button', { name: 'tool' }))
        await act(async () => jest.advanceTimersByTime(500))
        expect(screen.queryByTestId('add-nodes-empty')).toBeNull()
        expect(screen.getByText('Calculator')).toBeTruthy()
        expect(screen.queryByText('Buffer Memory')).toBeNull()

        fireEvent.change(screen.getByRole('textbox', { name: 'Search nodes' }), { target: { value: 'zzzz' } })
        await act(async () => jest.advanceTimersByTime(500))
        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
        await act(async () => jest.advanceTimersByTime(500))
        expect(screen.getByRole('textbox', { name: 'Search nodes' }).value).toBe('')
        expect(screen.queryByTestId('add-nodes-empty')).toBeNull()
        expect(screen.getByText('Calculator')).toBeTruthy()
        expect(screen.getByText('Buffer Memory')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'add' }))
        await act(async () => jest.advanceTimersByTime(500))
        expect(screen.queryByRole('textbox', { name: 'Search nodes' })).toBeNull()
    })

    test.each([
        ['harness', { isHarnessCanvas: true }, ['specialist', 'database', 'Query Lab', 'chat model']],
        ['agentflow', { isAgentCanvas: true }, ['agent', 'LLM', 'tool']]
    ])('suggestions fit the %s canvas', async (kind, props, terms) => {
        window.history.replaceState({}, '', kind === 'agentflow' ? '/v2/agentcanvas' : '/harnesscanvas')
        try {
            await openPanel(props)
            fireEvent.change(screen.getByRole('textbox', { name: 'Search nodes' }), { target: { value: 'zzzz' } })
            await act(async () => jest.advanceTimersByTime(500))
            const empty = screen.getByTestId('add-nodes-empty')
            for (const term of terms) expect(within(empty).getByRole('button', { name: term })).toBeTruthy()
        } finally {
            window.history.replaceState({}, '', '/')
        }
    })

    test.each([
        ['harness', '/harnesscanvas', { isHarnessCanvas: true }, { agentflow: true }],
        ['agentflow', '/v2/agentcanvas', { isAgentCanvas: true }, { harness: true }]
    ])('Show starter guide resets only the %s preference and closes the popper', async (_kind, path, props, remaining) => {
        window.history.replaceState({}, '', path)
        localStorage.setItem('cuttlely.canvasStarter.palette-user', JSON.stringify({ harness: true, agentflow: true }))
        const listener = jest.fn()
        window.addEventListener('cuttlely-canvas-starter', listener)
        try {
            await openPanel(props)
            fireEvent.click(screen.getByRole('button', { name: 'Show starter guide' }))
            expect(JSON.parse(localStorage.getItem('cuttlely.canvasStarter.palette-user'))).toEqual(remaining)
            expect(listener).toHaveBeenCalledTimes(1)
            await act(async () => jest.advanceTimersByTime(500))
            expect(screen.queryByRole('textbox', { name: 'Search nodes' })).toBeNull()
        } finally {
            window.removeEventListener('cuttlely-canvas-starter', listener)
            window.history.replaceState({}, '', '/')
            localStorage.clear()
        }
    })
})

test('every ETL empty-search suggestion finds palette nodes in the shipped catalog', async () => {
    jest.useFakeTimers()
    try {
        const nodes = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../cli/lib/project/components.json'), 'utf8')).map(
            (entry) => entry.data
        )
        const categories = new Set(['ETL', 'Document Loaders', 'Text Splitters', 'Embeddings', 'Vector Stores'])
        const palette = nodes.filter((node) => categories.has(node.category) && node.name !== 'vectorStoreToDocument')
        await openPanel({ isEtlCanvas: true, nodesData: nodes })
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        for (const term of ['loader', 'splitter', 'embeddings', 'vector store']) {
            fireEvent.change(input, { target: { value: 'zzzzzzzzzzzz' } })
            await act(async () => jest.advanceTimersByTime(500))
            const chip = within(screen.getByTestId('add-nodes-empty')).getByRole('button', { name: term })
            const matches = searchNodes(palette, term).filter((node) => visibleInPalette(node, term))
            expect(matches.length).toBeGreaterThan(0)
            fireEvent.click(chip)
            await act(async () => jest.advanceTimersByTime(500))
            expect(screen.queryByTestId('add-nodes-empty')).toBeNull()
            expect(screen.getAllByText(matches[0].label).length).toBeGreaterThan(0)
        }
    } finally {
        jest.useRealTimers()
    }
})

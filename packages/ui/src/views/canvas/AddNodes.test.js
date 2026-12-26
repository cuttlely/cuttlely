/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
const mockDispatch = jest.fn()
const mockState = { customization: { isDarkMode: false } }

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost', AGENTFLOW_ICONS: [] }))

jest.mock('react-redux', () => ({
    useDispatch: () => mockDispatch,
    useSelector: (selector) => selector(mockState)
}))

jest.mock('@/ui-component/dialog/BuildWithAIDialog', () => () => null)

import { createElement } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import { useKeyPress } from 'reactflow'

import AddNodes from './AddNodes'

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

const openPanel = async () => {
    await act(async () => {
        render(createElement(ThemeProvider, { theme }, createElement(AddNodes, { nodesData })))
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

    test.each([
        ['Enter', '{enter}'],
        ['Space', '{space}']
    ])('Tab reaches Clear search and %s restores the full list', async (_, key) => {
        await openPanel()
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        fireEvent.change(input, { target: { value: 'Calculator' } })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(screen.queryByText('Buffer Memory')).toBeNull()

        input.focus()
        userEvent.tab()
        const clear = screen.getByRole('button', { name: 'Clear search' })
        expect(document.activeElement).toBe(clear)

        userEvent.type(clear, key, { skipClick: true })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(input.value).toBe('')
        expect(screen.getByText('Calculator')).toBeTruthy()
        expect(screen.getByText('Buffer Memory')).toBeTruthy()
    })

    test('the canvas Space shortcut does not cancel Space on Clear search', async () => {
        const CanvasShortcut = () => {
            useKeyPress('Space')
            return null
        }
        render(createElement(CanvasShortcut))
        await openPanel()
        fireEvent.change(screen.getByRole('textbox', { name: 'Search nodes' }), { target: { value: 'Calculator' } })

        const space = { key: ' ', code: 'Space' }
        // fireEvent returns false when a listener cancelled the event.
        expect(fireEvent.keyDown(document.body, space)).toBe(false)
        fireEvent.keyUp(document.body, space)
        expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Clear search' }), space)).toBe(true)
    })

    test('a click on the clear icon still restores the full list', async () => {
        await openPanel()
        const input = screen.getByRole('textbox', { name: 'Search nodes' })
        fireEvent.change(input, { target: { value: 'Calculator' } })
        await act(async () => {
            jest.advanceTimersByTime(500)
        })

        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }).querySelector('svg'))
        await act(async () => {
            jest.advanceTimersByTime(500)
        })
        expect(input.value).toBe('')
        expect(screen.getByText('Buffer Memory')).toBeTruthy()
    })
})

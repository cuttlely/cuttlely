/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import NodeSidePanel from './NodeSidePanel'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('./NodeInputHandler', () => () => null)
jest.mock('./NodeLinkNotes', () => () => null)
jest.mock('./PostgresPanelSections', () => () => null)
jest.mock('./NodePanelResize', () => ({
    PanelResizeHandle: () => null,
    useReturnFocus: () => {},
    useNodePanelWidth: () => ({ width: 400, expanded: false, widthSx: { width: 400 }, toggleExpanded: () => {} })
}))

test('foot shows Card ID', () => {
    const node = { id: 'card-1', data: { id: 'card-1', name: 'chatOpenAI', label: 'Chat model', inputParams: [], inputAnchors: [] } }
    const onClose = jest.fn()
    const onDelete = jest.fn()
    const view = (readOnly = false) =>
        createElement(ThemeProvider, { theme: createTheme() }, createElement(NodeSidePanel, { node, onClose, onDelete, readOnly }))
    const { rerender } = render(view())
    const foot = screen.getByTestId('panel-card-id')
    expect(foot.textContent).toBe('Card ID: card-1')
    expect(foot.parentElement.lastElementChild).toBe(foot)
    expect(screen.queryByText('card-1', { exact: true })).toBeNull()
    expect(screen.queryByText('Read only')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(view(true))
    expect(screen.getByText('Read only')).toBeTruthy()
    expect(screen.getByTestId('panel-card-id').textContent).toBe('Card ID: card-1')
    fireEvent.keyDown(screen.getByTestId('node-side-panel'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
})

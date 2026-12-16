/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import ReactFlow from 'reactflow'

import CliDraftPreview, { isCliDraftPreview } from './CliDraftPreview'

jest.mock('reactflow', () => ({ __esModule: true, default: jest.fn(() => null), Background: () => null, Controls: () => null }))
jest.mock('@/store/context/ReactFlowContext', () => ({ flowContext: require('react').createContext({}) }))

test('only the saved, current Agentflow with the explicit server marker gets a preview', () => {
    const flow = { id: 'one', type: 'AGENTFLOW', cliUnpublished: true }
    expect(isCliDraftPreview('one', flow)).toBe(true)
    expect(isCliDraftPreview('two', flow)).toBe(false)
    expect(isCliDraftPreview('', flow)).toBe(false)
    expect(isCliDraftPreview('one', { ...flow, type: 'HARNESS' })).toBe(false)
    expect(isCliDraftPreview('one', { ...flow, cliUnpublished: false })).toBe(false)
    expect(isCliDraftPreview('one', { id: 'one', type: 'AGENTFLOW' })).toBe(false)
})

test('the preview shows what to do next and never mounts editor controls', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const props = { name: 'Hello flow', nodeTypes: {}, edges: [], onRefresh: jest.fn(), onBack: jest.fn() }
    const show = (nodes) => act(async () => root.render(createElement(CliDraftPreview, { ...props, nodes })))
    try {
        await show([])
        expect(container.textContent).toContain('No draft saved yet')
        expect(container.textContent).toContain('first verified CLI publish')
        expect(ReactFlow).not.toHaveBeenCalled()
        const nodes = [{ id: 'start' }, { id: 'reply' }]
        await show(nodes)
        expect(container.textContent).toContain('Review this draft here')
        expect(ReactFlow.mock.calls.at(-1)[0]).toMatchObject({
            nodes,
            nodesDraggable: false,
            nodesConnectable: false,
            deleteKeyCode: null,
            elementsSelectable: false
        })
        const buttons = Array.from(container.querySelectorAll('button'))
        expect(buttons.map((button) => button.textContent)).toEqual(['Back to Agentflows', 'Refresh'])
        for (const button of buttons) button.click()
        expect(props.onRefresh).toHaveBeenCalledTimes(1)
        expect(props.onBack).toHaveBeenCalledTimes(1)
    } finally {
        act(() => root.unmount())
    }
})

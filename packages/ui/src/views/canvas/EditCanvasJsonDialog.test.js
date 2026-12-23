/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
/* eslint-disable react/prop-types */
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
import EditCanvasJsonDialog from './EditCanvasJsonDialog'
import { pasteEventTargetsEditJsonDialog } from './editCanvasJson'

const valid = JSON.stringify(
    {
        nodes: [{ id: 'n1', type: 'customNode', position: { x: 1, y: 2 }, data: { id: 'n1', name: 'chatOpenAI', inputs: {} } }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 }
    },
    null,
    2
)

describe('EditCanvasJsonDialog', () => {
    let root

    afterEach(async () => {
        if (root) {
            await act(async () => {
                root.unmount()
            })
        }
        root = null
        document.body.innerHTML = ''
    })

    async function render(props) {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(EditCanvasJsonDialog, {
                    open: true,
                    kind: 'chatflow',
                    initialText: valid,
                    canvasRevision: 1,
                    currentRevision: 1,
                    currentCanvasText: valid,
                    onApply: jest.fn(),
                    onClose: jest.fn(),
                    ...props
                })
            )
        })
        return props
    }

    const click = async (testId) => {
        const button = document.body.querySelector(`[data-testid="${testId}"]`)
        expect(button).toBeTruthy()
        await act(async () => {
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        })
    }

    const typeJson = async (value) => {
        const field = document.body.querySelector('[data-testid="edit-json-text"]')
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
        await act(async () => {
            setter.call(field, value)
            field.dispatchEvent(new Event('input', { bubbles: true }))
            field.dispatchEvent(new Event('change', { bubbles: true }))
        })
    }

    test('shows the current canvas JSON and Apply to canvas', async () => {
        await render()
        expect(document.body.textContent).toContain('Edit JSON')
        expect(document.body.textContent).toContain('Your canvas will still need Save.')
        expect(document.body.querySelector('[data-testid="edit-json-text"]').value).toContain('"n1"')
        expect(document.body.querySelector('[data-testid="edit-canvas-json-apply"]').textContent).toBe('Apply to canvas')
        expect(document.body.querySelector('[data-testid="edit-canvas-json-cancel"]')).toBeTruthy()
    })

    test('unchanged close does not apply', async () => {
        const onApply = jest.fn()
        const onClose = jest.fn()
        await render({ onApply, onClose })
        await click('edit-canvas-json-cancel')
        expect(onApply).not.toHaveBeenCalled()
        expect(onClose).toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-leave"]')).toBeNull()
    })

    test('edited close asks to apply or discard', async () => {
        const onApply = jest.fn()
        const onClose = jest.fn()
        await render({ onApply, onClose })
        await typeJson(valid.replace('chatOpenAI', 'chatOllama'))
        await click('edit-canvas-json-cancel')
        expect(document.body.querySelector('[data-testid="edit-canvas-json-leave"]')).toBeTruthy()
        expect(onClose).not.toHaveBeenCalled()
        await click('edit-canvas-json-keep')
        expect(document.body.querySelector('[data-testid="edit-json-text"]').value).toContain('chatOllama')
        await click('edit-canvas-json-cancel')
        await click('edit-canvas-json-discard')
        expect(onApply).not.toHaveBeenCalled()
        expect(onClose).toHaveBeenCalled()
    })

    test('apply validates and updates locally', async () => {
        const onApply = jest.fn()
        const onClose = jest.fn()
        await render({ onApply, onClose })
        const next = valid.replace('"x": 1', '"x": 40')
        await typeJson(next)
        await click('edit-canvas-json-apply')
        expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({ id: 'n1' })] }), {
            unchanged: false,
            text: next
        })
        expect(onClose).toHaveBeenCalled()
    })

    test('malformed JSON stays editable and shows the error', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson('{"nodes":')
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/JSON syntax/)
        expect(document.body.querySelector('[data-testid="edit-json-text"]').value).toBe('{"nodes":')
    })

    test('invalid edges stay in the editor', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson(
            JSON.stringify({
                nodes: [{ id: 'n1', type: 'customNode', position: { x: 1, y: 2 }, data: { id: 'n1', name: 'chatOpenAI' } }],
                edges: [{ id: 'e1', source: 'n1', target: 'gone' }]
            })
        )
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/not a node/)
    })

    test('apply from the leave prompt still needs Save', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        const next = valid.replace('"zoom": 1', '"zoom": 0.8')
        await typeJson(next)
        await click('edit-canvas-json-cancel')
        await click('edit-canvas-json-apply-leave')
        expect(onApply).toHaveBeenCalled()
        expect(document.body.textContent).toContain('Your canvas will still need Save.')
    })

    test('stale background changes disable apply', async () => {
        const onApply = jest.fn()
        await render({ onApply, canvasRevision: 1, currentRevision: 2 })
        expect(document.body.querySelector('[data-testid="edit-canvas-json-stale"]')).toBeTruthy()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-apply"]').disabled).toBe(true)
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
    })

    test('detects paste events that start inside the Edit JSON dialog', async () => {
        await render()
        const field = document.body.querySelector('[data-testid="edit-json-text"]')
        expect(pasteEventTargetsEditJsonDialog({ target: field })).toBe(true)
        expect(pasteEventTargetsEditJsonDialog({ target: document.body })).toBe(false)
    })

    test('paste inside the popup does not reach a window paste listener', async () => {
        const onWindowPaste = jest.fn()
        window.addEventListener('paste', onWindowPaste)
        await render()
        const field = document.body.querySelector('[data-testid="edit-json-text"]')
        await act(async () => {
            field.dispatchEvent(new Event('paste', { bubbles: true }))
        })
        expect(onWindowPaste).not.toHaveBeenCalled()
        window.removeEventListener('paste', onWindowPaste)
    })

    test('reports unapplied JSON edits for the unsaved-changes guard', async () => {
        const onDirtyChange = jest.fn()
        await render({ onDirtyChange })
        expect(onDirtyChange).toHaveBeenCalledWith(false)
        await typeJson(valid.replace('chatOpenAI', 'chatOllama'))
        expect(onDirtyChange).toHaveBeenCalledWith(true)
        await click('edit-canvas-json-cancel')
        await click('edit-canvas-json-discard')
        expect(onDirtyChange).toHaveBeenCalledWith(false)
    })

    test('malformed outputAnchors stay in the editor', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson(
            JSON.stringify({
                nodes: [
                    {
                        id: 'n1',
                        type: 'customNode',
                        position: { x: 1, y: 2 },
                        data: { id: 'n1', name: 'chatOpenAI', outputAnchors: [null] }
                    }
                ],
                edges: []
            })
        )
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/outputAnchors/)
    })

    test('null output anchor options stay in the editor and do not apply', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson(
            JSON.stringify({
                nodes: [
                    {
                        id: 'llmChain_0',
                        type: 'customNode',
                        position: { x: 1, y: 2 },
                        data: {
                            id: 'llmChain_0',
                            name: 'llmChain',
                            inputs: {},
                            outputs: {},
                            outputAnchors: [{ id: 'llmChain_0-output', type: 'options', options: [null] }]
                        }
                    }
                ],
                edges: []
            })
        )
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/options\[0\]/)
    })

    test('null options on an options parameter stay in the editor and do not apply', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson(
            JSON.stringify({
                nodes: [
                    {
                        id: 'chatOpenAI_0',
                        type: 'customNode',
                        position: { x: 1, y: 2 },
                        data: {
                            id: 'chatOpenAI_0',
                            name: 'chatOpenAI',
                            inputs: {},
                            inputParams: [
                                {
                                    id: 'chatOpenAI_0-input-imageResolution-options',
                                    name: 'imageResolution',
                                    type: 'options',
                                    options: null
                                }
                            ]
                        }
                    }
                ],
                edges: []
            })
        )
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/options must be an array/)
    })

    test('null data.inputs stays in the editor and does not apply', async () => {
        const onApply = jest.fn()
        await render({ onApply })
        await typeJson(
            JSON.stringify({
                nodes: [
                    {
                        id: 'chatOpenAI_0',
                        type: 'customNode',
                        position: { x: 1, y: 2 },
                        data: {
                            id: 'chatOpenAI_0',
                            name: 'chatOpenAI',
                            inputs: null,
                            inputParams: []
                        }
                    }
                ],
                edges: []
            })
        )
        await click('edit-canvas-json-apply')
        expect(onApply).not.toHaveBeenCalled()
        expect(document.body.querySelector('[data-testid="edit-canvas-json-errors"]').textContent).toMatch(/data.inputs/)
    })

    test('Escape on unchanged JSON closes without applying', async () => {
        const onApply = jest.fn()
        const onClose = jest.fn()
        await render({ onApply, onClose })
        await act(async () => {
            document.body
                .querySelector('[data-testid="edit-canvas-json-dialog"]')
                .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        })
        expect(onApply).not.toHaveBeenCalled()
        expect(onClose).toHaveBeenCalled()
    })
})

/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import UnsavedSelectionDialog from './UnsavedSelectionDialog'

const theme = createTheme()

describe('Unsaved contract draft leave prompt', () => {
    let container
    let root

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
    })

    it('asks to save, discard or cancel before leaving with an unsaved contract draft', async () => {
        const onSave = jest.fn()
        const onDiscard = jest.fn()
        const onCancel = jest.fn()
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(UnsavedSelectionDialog, {
                        open: true,
                        contractDirty: true,
                        selectionDirty: false,
                        onSave,
                        onDiscard,
                        onCancel
                    })
                )
            )
        })
        expect(document.body.textContent).toMatch(/Save draft stores it before leaving/)
        expect(document.body.textContent).toMatch(/Discard drops the edits/)
        expect(document.body.textContent).toMatch(/Cancel stays on the page/)
        const byTestId = (id) => document.body.querySelector(`[data-testid="${id}"]`)
        await act(async () => {
            byTestId('ql-unsaved-selection-cancel').click()
        })
        expect(onCancel).toHaveBeenCalled()
        await act(async () => {
            byTestId('ql-unsaved-selection-discard').click()
        })
        expect(onDiscard).toHaveBeenCalled()
        await act(async () => {
            byTestId('ql-unsaved-selection-save').click()
        })
        expect(onSave).toHaveBeenCalled()
        expect(byTestId('ql-unsaved-selection-save').textContent).toBe('Save draft')
    })
})

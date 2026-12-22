/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
/* eslint-disable react/prop-types */
// jsdom has no fetch Request, which the router builds for each route change.
if (typeof globalThis.Request === 'undefined') {
    globalThis.Request = class {
        constructor(input, init = {}) {
            this.url = typeof input === 'string' ? input : input.url
            this.method = init.method || 'GET'
            this.signal = init.signal
        }
    }
}
import { createElement, useState } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { Link, Outlet, RouterProvider, createMemoryRouter, useNavigate } from 'react-router-dom'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import { usePrompt } from '@/utils/usePrompt'
import UnsavedSelectionDialog from '@/views/canvas/queryLab/UnsavedSelectionDialog'

const theme = createTheme()

// Mirrors the harness canvas wiring: one blocker, the Query Lab question while selection edits are pending,
// and the usual confirm otherwise.
function HarnessPage({ selectionDirty, canvasDirty }) {
    const navigate = useNavigate()
    const [prompt, setPrompt] = useState(null)
    usePrompt('You have unsaved changes! Do you want to navigate away?', canvasDirty || selectionDirty, {
        intercept: (blocker) => {
            if (!selectionDirty) return false
            setPrompt(blocker)
            return true
        },
        guardUnload: selectionDirty
    })
    return createElement(
        'div',
        null,
        createElement('button', { title: 'Back', onClick: () => navigate(-1) }, 'Back'),
        createElement(Link, { to: '/elsewhere' }, 'Elsewhere'),
        createElement(UnsavedSelectionDialog, {
            open: Boolean(prompt),
            onSave: () => {
                setPrompt(null)
                prompt.proceed()
            },
            onDiscard: () => {
                setPrompt(null)
                prompt.proceed()
            },
            onCancel: () => {
                setPrompt(null)
                prompt.reset()
            }
        })
    )
}

const flush = () =>
    act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })

describe('leaving the harness canvas with unsaved Query Lab selection edits (issue #830)', () => {
    let container
    let root
    let router

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        jest.restoreAllMocks()
    })

    const mount = async ({ selectionDirty, canvasDirty = false }) => {
        router = createMemoryRouter(
            [
                {
                    element: createElement(Outlet),
                    children: [
                        { path: '/harnesses/sample', element: createElement('h1', null, 'Harness page') },
                        {
                            path: '/harnesscanvas/1',
                            element: createElement(HarnessPage, { selectionDirty, canvasDirty })
                        },
                        { path: '/elsewhere', element: createElement('h1', null, 'Elsewhere') }
                    ]
                }
            ],
            { initialEntries: ['/harnesses/sample', '/harnesscanvas/1'], initialIndex: 1 }
        )
        await act(async () => {
            root.render(createElement(ThemeProvider, { theme }, createElement(RouterProvider, { router })))
        })
        await flush()
    }

    const dialog = () => document.body.querySelector('[data-testid="ql-unsaved-selection-dialog"]')
    const click = async (el) => {
        await act(async () => el.click())
        await flush()
    }
    const button = (id) => document.body.querySelector('[data-testid="' + id + '"]')

    test('clean header Back returns to the harness page without a question', async () => {
        await mount({ selectionDirty: false })
        await click(container.querySelector('button[title="Back"]'))
        expect(router.state.location.pathname).toBe('/harnesses/sample')
        expect(dialog()).toBeNull()
    })

    test('dirty header Back offers save or discard; Cancel stays, Discard leaves to the harness page', async () => {
        await mount({ selectionDirty: true })
        await click(container.querySelector('button[title="Back"]'))
        expect(router.state.location.pathname).toBe('/harnesscanvas/1')
        expect(dialog()).not.toBeNull()
        expect(button('ql-unsaved-selection-save')).not.toBeNull()
        expect(button('ql-unsaved-selection-discard')).not.toBeNull()

        await click(button('ql-unsaved-selection-cancel'))
        // The dialog stays mounted while its close transition runs.
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 500))
        })
        expect(dialog()).toBeNull()
        expect(router.state.location.pathname).toBe('/harnesscanvas/1')

        await click(container.querySelector('button[title="Back"]'))
        expect(dialog()).not.toBeNull()
        await click(button('ql-unsaved-selection-discard'))
        await flush()
        expect(router.state.location.pathname).toBe('/harnesses/sample')
    })

    test('dirty browser Back is blocked until Save, then leaves', async () => {
        await mount({ selectionDirty: true })
        await act(async () => {
            await router.navigate(-1)
        })
        await flush()
        expect(router.state.location.pathname).toBe('/harnesscanvas/1')
        expect(dialog()).not.toBeNull()
        await click(button('ql-unsaved-selection-save'))
        await flush()
        expect(router.state.location.pathname).toBe('/harnesses/sample')
    })

    test('dirty in-app link is blocked too, and canvas-only dirtiness keeps the usual confirm', async () => {
        await mount({ selectionDirty: true })
        await click(container.querySelector('a'))
        expect(dialog()).not.toBeNull()
        expect(router.state.location.pathname).toBe('/harnesscanvas/1')

        act(() => root.unmount())
        root = createRoot(container)
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
        await mount({ selectionDirty: false, canvasDirty: true })
        await click(container.querySelector('button[title="Back"]'))
        expect(confirm).toHaveBeenCalledWith('You have unsaved changes! Do you want to navigate away?')
        expect(dialog()).toBeNull()
        expect(router.state.location.pathname).toBe('/harnesses/sample')
    })
})

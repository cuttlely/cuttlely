/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import SyncPreview from './SyncPreview'
import { QUERY_LAB_APPLIED_DASHFLOWS, QUERY_LAB_PUBLISH_HINT } from './copy'

const theme = createTheme()
const byTestId = (rootEl, id) =>
    Array.from(rootEl.querySelectorAll('[data-testid]')).find((el) => el.getAttribute('data-testid') === id) || null

describe('SyncPreview save and publish hints', () => {
    let container
    let root

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => {
            root.unmount()
        })
        container.remove()
    })

    const renderPreview = (props) => {
        act(() => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(SyncPreview, {
                        plan: { blockers: [], changes: [], splits: [] },
                        ...props
                    })
                )
            )
        })
    }

    test('after a draft save, step 4 asks to publish and names Dashflows only for PostgreSQL', () => {
        renderPreview({
            draftStatus: { mode: 'draft', draft: { hash: 'draft-1' } },
            postgresSource: true
        })
        expect(byTestId(container, 'ql-publish-hint').textContent).toBe(
            `${QUERY_LAB_PUBLISH_HINT} ${QUERY_LAB_APPLIED_DASHFLOWS} Test chat runs the saved draft.`
        )
        expect(container.textContent).not.toContain('Dashflow sources')

        renderPreview({
            draftStatus: { mode: 'draft', draft: { hash: 'draft-1' } },
            postgresSource: false
        })
        expect(byTestId(container, 'ql-publish-hint').textContent).toBe(`${QUERY_LAB_PUBLISH_HINT} Test chat runs the saved draft.`)
        expect(byTestId(container, 'ql-publish-hint').textContent).not.toMatch(/Dashflow/)
    })

    test('with Publish instantly on and no leftover draft, step 4 does not ask to publish', () => {
        renderPreview({
            draftStatus: {
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true
            },
            postgresSource: true
        })
        expect(byTestId(container, 'ql-publish-hint')).toBeNull()
        expect(byTestId(container, 'ql-sync-ordered-path').textContent).toMatch(/Save updates Live/)
        expect(byTestId(container, 'ql-sync-ordered-path').textContent).not.toMatch(/then publish/)
        expect(container.textContent).not.toContain('Dashflow sources')
    })

    test('with Publish instantly on and a leftover draft, step 4 still asks to publish and qualifies Dashflows', () => {
        renderPreview({
            draftStatus: {
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true,
                draft: { hash: 'leftover' }
            },
            postgresSource: true
        })
        expect(byTestId(container, 'ql-publish-hint').textContent).toMatch(/Publish from the header so Live uses the saved tables/)
        expect(byTestId(container, 'ql-publish-hint').textContent).toMatch(/eligible PostgreSQL source after team-dataset approval/)
        expect(container.textContent).not.toContain('Dashflow sources')

        renderPreview({
            draftStatus: {
                enabled: true,
                mode: 'live',
                reason: 'publish-instantly',
                publishInstantly: true,
                draft: { hash: 'leftover' }
            },
            postgresSource: false
        })
        expect(byTestId(container, 'ql-publish-hint').textContent).toMatch(/Publish from the header so Live uses the saved tables/)
        expect(byTestId(container, 'ql-publish-hint').textContent).not.toMatch(/Dashflow/)
    })
})

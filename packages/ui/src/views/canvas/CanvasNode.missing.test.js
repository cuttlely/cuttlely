jest.mock('reactflow', () => ({
    useEdges: () => [
        { source: 'other', target: 'n1', sourceHandle: 'other-out', targetHandle: 'n1-in' },
        { source: 'n1', target: 'down', sourceHandle: 'n1-out', targetHandle: 'down-in' }
    ],
    Handle: ({ id, type }) => require('react').createElement('span', { 'data-testid': `handle-${type}`, 'data-handle-id': id }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => {}
}))

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock(
    './NodeInputHandler',
    () =>
        ({ inputParam, disabled }) =>
            require('react').createElement('input', {
                'data-testid': inputParam.name,
                disabled,
                ...(inputParam.optionText
                    ? { 'data-option-text': inputParam.optionText({ name: 'query', label: 'QUERY', description: 'RAW' }).description }
                    : {})
            })
)
jest.mock('@/utils/analystStatus', () => ({
    ...jest.requireActual('@/utils/analystStatus'),
    useAnalystMode: jest.fn(() => ({ mode: 'sandbox', loading: false, retry: () => {} }))
}))
jest.mock('./NodeOutputHandler', () => () => null)
jest.mock('./CompactCardBody', () => () => null)
jest.mock('@/ui-component/dialog/AdditionalParamsDialog', () => () => null)
jest.mock('@/ui-component/dialog/NodeInfoDialog', () => () => null)
jest.mock(
    '@/ui-component/tooltip/NodeTooltip',
    () =>
        ({ children }) =>
            children
)
jest.mock(
    '@/ui-component/cards/NodeCardWrapper',
    () =>
        ({ children }) =>
            children
)

jest.mock('react-redux', () => {
    const state = {
        canvas: {
            componentNodes: [{ name: 'chatOpenAI', version: 1 }],
            canvasDialogShow: false,
            nodePackIndex: []
        },
        customization: { isDarkMode: false }
    }
    return {
        useSelector: (selector) => selector(state),
        __state: state
    }
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import CanvasNode from './CanvasNode'
import { modeDetail, useAnalystMode } from '@/utils/analystStatus'
import { actionText } from '@/utils/postgresPanel'
import { CanvasPanelContext } from '@/store/context/CanvasPanelContext'

const theme = createTheme({
    palette: { card: { main: '#fff' }, asyncSelect: { main: '#eee' } },
    customization: { isDarkMode: false }
})

describe('canvas node that is not installed', () => {
    test('opens as a placeholder that names the pack', () => {
        const html = renderToStaticMarkup(
            createElement(
                ThemeProvider,
                { theme },
                createElement(CanvasNode, {
                    data: {
                        id: 'n1',
                        label: 'Sample Pack Node',
                        name: 'samplePackNode',
                        version: 1,
                        nodePack: 'sample-pack',
                        inputParams: [],
                        inputAnchors: [{ id: 'n1-in' }],
                        outputAnchors: [{ id: 'n1-out' }],
                        inputs: { samplePackApi_CREDENTIAL_ID: 'cred-1' }
                    }
                })
            )
        )
        expect(html).toContain('data-testid="missing-node-card"')
        expect(html).toContain('Install the sample-pack pack.')
        expect(html).not.toContain('cred-1')
        expect(html).toContain('data-handle-id="n1-in"')
        expect(html).toContain('data-handle-id="n1-out"')
    })

    test('names the pack from the index when the saved node has no nodePack', () => {
        const redux = require('react-redux')
        redux.__state.canvas.nodePackIndex = [{ name: 'serpAPI', label: 'Serp API', pack: '@cuttlely/node-pack-tools-mcp' }]
        const html = renderToStaticMarkup(
            createElement(
                ThemeProvider,
                { theme },
                createElement(CanvasNode, {
                    data: {
                        id: 'n1',
                        label: 'Serp API',
                        name: 'serpAPI',
                        version: 1,
                        inputParams: [],
                        inputAnchors: [{ id: 'n1-in' }],
                        outputAnchors: [{ id: 'n1-out' }],
                        inputs: {}
                    }
                })
            )
        )
        expect(html).toContain('data-testid="missing-node-card"')
        expect(html).toContain('Serp API')
        expect(html).toContain('Install the @cuttlely/node-pack-tools-mcp pack.')
        expect(html).toContain('data-handle-id="n1-in"')
        expect(html).toContain('data-handle-id="n1-out"')
    })
})

test.each(['snowflakeQueryLab', 'salesforceQueryLab', 'bigqueryQueryLab', 'databricksQueryLab'])(
    'locks the managed scope inputs on %s',
    (name) => {
        const redux = require('react-redux')
        const previous = redux.__state.canvas.componentNodes
        redux.__state.canvas.componentNodes = [...previous, { name, version: 1 }]
        try {
            const html = renderToStaticMarkup(
                createElement(
                    ThemeProvider,
                    { theme },
                    createElement(CanvasNode, {
                        data: {
                            id: 'n1',
                            name,
                            label: 'Query Lab',
                            version: 1,
                            inputParams: [
                                { name: 'analystRelations', type: 'multiOptions' },
                                { name: 'analystDenyAll', type: 'boolean' },
                                { name: 'mcpActions', type: 'multiOptions' }
                            ],
                            inputAnchors: [],
                            outputAnchors: [],
                            inputs: {},
                            queryLabManaged: { version: 1 }
                        }
                    })
                )
            )
            for (const input of ['analystRelations', 'analystDenyAll']) expect(html).toContain('data-testid="' + input + '" disabled=""')
            expect(html).toContain('data-testid="mcpActions"/>')
        } finally {
            redux.__state.canvas.componentNodes = previous
        }
    }
)

describe('Postgres card in the classic card look', () => {
    beforeEach(() => {
        useAnalystMode.mockClear()
        const redux = require('react-redux')
        redux.__state.canvas.componentNodes.push({ name: 'postgreSQLMCP', version: 1 })
    })

    afterEach(() => {
        const redux = require('react-redux')
        redux.__state.canvas.componentNodes = redux.__state.canvas.componentNodes.filter((node) => node.name !== 'postgreSQLMCP')
    })

    const card = (inputs = {}, extra = {}) => ({
        id: 'pg-1',
        name: 'postgreSQLMCP',
        label: 'PostgreSQL MCP',
        version: 1,
        inputParams: [
            { name: 'allowDashflowDatasets', type: 'boolean' },
            { name: 'mcpActions', type: 'asyncMultiOptions', loadMethod: 'listActions' }
        ],
        inputAnchors: [],
        outputAnchors: [],
        inputs,
        ...extra
    })
    const markup = (data) => renderToStaticMarkup(createElement(ThemeProvider, { theme }, createElement(CanvasNode, { data })))

    test('disables the dataset switch until ready', () => {
        const data = card()
        const before = JSON.stringify(data)
        const html = markup(data)
        expect(html).toContain('data-testid="allowDashflowDatasets" disabled=""')
        expect(html).toContain('data-testid="pg-dataset-gate"')
        expect(JSON.stringify(data)).toBe(before)
        const ready = markup(card({ analystRelations: ['public.orders', 'public.items'] }, { credential: 'saved-connection' }))
        expect(ready).toContain('data-testid="allowDashflowDatasets"/>')
        const saved = markup(card({ allowDashflowDatasets: true }))
        expect(saved).toContain('data-testid="allowDashflowDatasets"/>')
        expect(saved).toContain('On, but not in effect:')
        const blocked = markup(card({ analystDenyAll: true, analystRelations: ['public.orders'] }, { credential: 'saved-connection' }))
        expect(blocked).toContain('data-testid="allowDashflowDatasets" disabled=""')
        expect(blocked).toContain('Block all tables is on')
    })

    test('shows plain tool text and folds the model instructions', () => {
        const html = markup(card())
        const text = actionText('sandbox')({ name: 'query' }).description
        expect(html).toContain(`data-option-text="${text.replace(/'/g, '&#x27;')}"`)
        expect(html).not.toContain('RAW')
        expect(html).toMatch(/<details[^>]*data-testid="pg-tool-instructions"[^>]*>/)
        expect(html).not.toMatch(/<details[^>]*\sopen(?:[=>\s])/)
    })

    test('says where queries go', () => {
        const data = card()
        const html = markup(data)
        expect(html).toContain('data-testid="analyst-mode"')
        expect(html).toContain(modeDetail('sandbox', data))
        expect(useAnalystMode).toHaveBeenCalledWith(data, true)
    })

    test('other cards ask for no mode', () => {
        const html = markup(card({}, { name: 'chatOpenAI', label: 'Chat model', inputParams: [] }))
        expect(useAnalystMode).toHaveBeenCalled()
        expect(useAnalystMode.mock.calls.every((call) => call[1] === false)).toBe(true)
        expect(html).not.toContain('data-testid="analyst-mode"')
        expect(html).not.toContain('data-testid="pg-dataset-gate"')
    })

    test.each([{ compact: true }, { panelNodeId: 'pg-1' }])('a card whose settings are elsewhere asks for no mode: %p', (value) => {
        const html = renderToStaticMarkup(
            createElement(
                ThemeProvider,
                { theme },
                createElement(CanvasPanelContext.Provider, { value }, createElement(CanvasNode, { data: card() }))
            )
        )
        expect(useAnalystMode.mock.calls.every((call) => call[1] === false)).toBe(true)
        expect(html).not.toContain('data-testid="analyst-mode"')
    })
})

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
            require('react').createElement('input', { 'data-testid': inputParam.name, disabled })
)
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

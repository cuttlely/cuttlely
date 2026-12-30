/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen } from '@testing-library/react'
import nodesApi from '@/api/nodes'
import { flowContext } from '@/store/context/ReactFlowContext'
import { ConfigInput } from './ConfigInput'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/client', () => ({ __esModule: true, default: {} }))
jest.mock('@/api/nodes', () => ({ __esModule: true, default: { getSpecificNode: jest.fn() } }))
jest.mock(
    '@/views/canvas/NodeInputHandler',
    () =>
        ({ inputParam }) =>
            require('react').createElement('input', { 'aria-label': inputParam.label, name: inputParam.name })
)

it('shows Block all tables in Agentflow Postgres tool parameters', async () => {
    const field = { name: 'analystDenyAll', label: 'Block all relations', type: 'boolean' }
    const spec = { name: 'postgreSQLMCP', label: 'Postgres (MCP)', type: 'PostgreSQL MCP', baseClasses: ['Tool'], inputs: [field] }
    nodesApi.getSpecificNode.mockResolvedValue({ data: spec })

    render(
        <flowContext.Provider value={{ reactFlowInstance: { setNodes: jest.fn() } }}>
            <ConfigInput data={{ id: 'tool_0', inputs: { tool: spec.name } }} inputParam={{ name: 'tool' }} />
        </flowContext.Provider>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Postgres (MCP) Parameters' }))
    expect(screen.getByLabelText('Block all tables').name).toBe('analystDenyAll')
    expect(screen.queryByLabelText('Block all relations')).toBeNull()
    expect(field.label).toBe('Block all relations')
})

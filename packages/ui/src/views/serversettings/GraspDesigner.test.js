/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import GraspDesigner from './GraspDesigner'
import client from '@/api/client'

jest.mock('@/api/client', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn() } }))
jest.mock('@/api/nodes', () => ({ __esModule: true, default: { executeNodeLoadMethod: jest.fn() } }))

it('shows the system guide, filters credentials, tests separately and resets to the harness', async () => {
    const node = {
        category: 'Chat Models',
        name: 'fixture',
        label: 'Demo Chat',
        credential: { credentialNames: ['compatible'] },
        inputs: [{ name: 'modelName', default: 'demo-1' }]
    }
    client.get.mockImplementation((path) =>
        Promise.resolve({
            data: path.endsWith('designer-model')
                ? { workspaceId: 'A', model: null, instructions: 'Guide for chart design', instructionVersion: 1 }
                : path.endsWith('chatmodels')
                ? [node]
                : [
                      { id: 'demo', credentialName: 'compatible', name: 'Sales' },
                      { id: 'invalid', credentialName: 'invalid', name: 'Unrelated' }
                  ]
        })
    )
    client.put.mockResolvedValue({})
    client.post.mockResolvedValue({})
    render(createElement(GraspDesigner))
    expect(await screen.findByText('Guide for chart design')).toBeTruthy()
    const choose = async (field, value) => {
        fireEvent.mouseDown(await screen.findByLabelText(field))
        fireEvent.click(await screen.findByRole('option', { name: value }))
    }
    await choose('Designer model source', 'Choose a model for this workspace')
    await choose('Provider', 'Demo Chat')
    expect(await screen.findByText('Sales')).toBeTruthy()
    expect(screen.queryByText('Unrelated')).toBeNull()
    fireEvent.click(screen.getByText('Test model'))
    await screen.findByText(/valid chart suggestion/)
    expect(client.put).not.toHaveBeenCalled()
    const model = { nodeName: 'fixture', credential: 'demo', modelName: 'demo-1' }
    expect(client.post).toHaveBeenCalledWith('/dashflows/designer-model/test', { workspaceId: 'A', model }, expect.anything())
    fireEvent.click(screen.getByText('Save designer settings'))
    await screen.findByText(/Saved for this workspace/)
    expect(client.put).toHaveBeenCalledWith('/dashflows/designer-model', { workspaceId: 'A', model })
    await choose('Designer model source', 'Use the selected harness model')
    fireEvent.click(screen.getByText('Save designer settings'))
    await waitFor(() => expect(client.put).toHaveBeenLastCalledWith('/dashflows/designer-model', { workspaceId: 'A', model: null }))
})

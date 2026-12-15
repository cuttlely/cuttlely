/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import GraspDesigner from './GraspDesigner'
import client from '@/api/serverSettings'

jest.mock('@/api/serverSettings', () => ({
    __esModule: true,
    default: { getDesigner: jest.fn(), listDesignerOptions: jest.fn(), saveDesigner: jest.fn(), testDesigner: jest.fn() }
}))

it('shows the system guide, filters credentials, tests separately and resets to the harness', async () => {
    const node = {
        category: 'Chat Models',
        name: 'chatOpenAI',
        label: 'Demo Chat',
        credential: { credentialNames: ['compatible'] },
        inputs: [{ name: 'modelName', default: 'demo-1' }]
    }
    client.getDesigner.mockResolvedValue({
        data: { workspaceId: 'A', model: null, instructions: 'Guide for chart design', instructionVersion: 1 }
    })
    client.listDesignerOptions.mockResolvedValue([
        { data: [node] },
        {
            data: [
                { id: 'demo', credentialName: 'compatible', name: 'Sales' },
                { id: 'invalid', credentialName: 'invalid', name: 'Unrelated' }
            ]
        }
    ])
    client.saveDesigner.mockResolvedValue({})
    client.testDesigner.mockResolvedValue({})
    render(createElement(GraspDesigner))
    expect(await screen.findByText('Guide for chart design')).toBeTruthy()
    const choose = async (field, value) => {
        fireEvent.mouseDown(await screen.findByLabelText(field))
        fireEvent.click(await screen.findByRole('option', { name: value }))
    }
    await choose('Designer model source', 'Choose a model for this workspace')
    await choose('Provider', 'Demo Chat')
    expect(await screen.findByText('Sales')).toBeTruthy()
    expect(screen.getByText(/High reasoning/)).toBeTruthy()
    expect(screen.queryByText('Unrelated')).toBeNull()
    fireEvent.click(screen.getByText('Test model'))
    await screen.findByText(/valid chart suggestion/)
    expect(client.saveDesigner).not.toHaveBeenCalled()
    const model = { nodeName: 'chatOpenAI', credential: 'demo', modelName: 'gpt-6.2-sol' }
    expect(client.testDesigner).toHaveBeenCalledWith({ workspaceId: 'A', model })
    fireEvent.click(screen.getByText('Save designer settings'))
    await screen.findByText(/Saved for this workspace/)
    expect(client.saveDesigner).toHaveBeenCalledWith({ workspaceId: 'A', model })
    await choose('Designer model source', 'Use the selected harness model')
    fireEvent.click(screen.getByText('Save designer settings'))
    await waitFor(() => expect(client.saveDesigner).toHaveBeenLastCalledWith({ workspaceId: 'A', model: null }))
})

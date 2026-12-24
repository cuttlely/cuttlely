import { chatModelInvokeWithOptions } from '../builder/model'
import credentials from '../credentials'
import { contextFor, loadHarness } from '../harnesses'
import { suggestPinTestSamples } from './sample-model'

jest.mock('../builder/model', () => ({
    ...jest.requireActual('../builder/model'),
    chatModelInvokeWithOptions: jest.fn()
}))
jest.mock('../credentials', () => ({ __esModule: true, default: { assertCredentialInWorkspace: jest.fn() } }))
jest.mock('../harnesses', () => ({ contextFor: jest.fn(), loadHarness: jest.fn() }))

const flow = { id: 'flow-a', name: 'Example', type: 'HARNESS' }
const canvas = JSON.stringify({ notes: 'Private author note', sql: 'SELECT private_orders' })
const workspaceId = 'team-a'
const requests = [{ id: '0', params: [{ name: 'reporting_date', type: 'date' }] }]
const model = { nodeName: 'chatOpenAI', credential: 'credential-reference', inputs: { modelName: 'fixture-model' } }
const rosterFromFlow = jest.fn()

beforeEach(() => {
    jest.resetAllMocks()
    jest.mocked(contextFor).mockResolvedValue({ componentNodes: {}, flowOptions: { workspaceId } })
    jest.mocked(loadHarness).mockResolvedValue({ rosterFromFlow })
    rosterFromFlow.mockReturnValue({ chief: { model } })
})

it('uses the saved workspace model for one bounded request containing only parameter metadata', async () => {
    const signal = new AbortController().signal
    jest.mocked(chatModelInvokeWithOptions).mockResolvedValue({
        text: '{"0":{"reporting_date":"2026-01-30"}}',
        usage: { inputTokens: 12, outputTokens: 9 }
    })

    await expect(suggestPinTestSamples({ flow, canvas, workspaceId }, requests, signal)).resolves.toEqual({
        '0': { reporting_date: '2026-01-30' }
    })
    expect(rosterFromFlow).toHaveBeenCalledWith(
        { name: flow.name, chatflowId: flow.id, workspaceId, flowData: canvas, componentNodes: {} },
        { inheritSavedFields: false }
    )
    expect(credentials.assertCredentialInWorkspace).toHaveBeenCalledWith(model.credential, workspaceId)
    const [[binding, , , messages, options]] = jest.mocked(chatModelInvokeWithOptions).mock.calls
    expect(binding).toEqual({ name: model.nodeName, credential: model.credential, inputs: model.inputs })
    expect(options).toMatchObject({ signal, timeoutMs: 10_000, disableRetries: true, requireBoundedCapability: true })
    expect(JSON.parse(messages[1].content)).toEqual({ todayUtc: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), requests })
    expect(JSON.stringify(messages)).not.toContain('private_orders')
    expect(JSON.stringify(messages)).not.toContain(model.credential)
    expect(chatModelInvokeWithOptions).toHaveBeenCalledTimes(1)
})

it('leaves suggestions empty with an unavailable model binding or malformed response', async () => {
    rosterFromFlow.mockReturnValueOnce({ chief: { model: { ...model, credential: undefined } } })
    await expect(suggestPinTestSamples({ flow, canvas, workspaceId }, requests)).resolves.toEqual({})
    expect(chatModelInvokeWithOptions).not.toHaveBeenCalled()

    jest.mocked(chatModelInvokeWithOptions).mockResolvedValue({ text: 'invalid JSON', usage: { inputTokens: null, outputTokens: null } })
    await expect(suggestPinTestSamples({ flow, canvas, workspaceId }, requests)).resolves.toEqual({})
})

import { projectTrace } from './projectTrace'

const mockRead = jest.fn()
const mockCheck = jest.fn()
const mockManager = {}
const flow = { id: 'canvas', type: 'HARNESS', name: 'synthetic' }
jest.mock('../accessKeys/data', () => ({ accessData: () => ({ transaction: (fn: any) => fn(mockManager) }) }))
jest.mock('../accessKeys/projects', () => ({ recheckProject: (...args: any[]) => mockCheck(...args) }))
jest.mock('../flow-drafts', () => ({ portableSnapshot: () => ({ flow }) }))
jest.mock('./index', () => ({ getRun: (...args: any[]) => mockRead(...args) }))
const req: any = { params: { kind: 'harness', id: 'canvas', runId: 'run_123456789' }, user: { activeWorkspaceId: 'test' } }
const run = { id: req.params.runId, harness: 'synthetic', canvas: { id: 'canvas', edition: 'live' }, status: 'completed_with_errors' }
beforeEach(() => {
    mockRead.mockReset()
    mockCheck.mockReset().mockResolvedValue('owner-key')
})
it('projects stage names, status, timing and failure codes for the exact owned run', async () => {
    const secret = 'DO NOT OUTPUT'
    mockRead.mockResolvedValue({
        ...run,
        inputPreview: secret,
        textPreview: secret,
        error: { message: secret },
        latencyMs: 123,
        tokens: { prompt: 100, completion: 5, other: secret },
        trace: {
            route: { steps: [{ question: secret }], status: 'done', ms: 20 },
            specialists: [
                {
                    name: 'billing',
                    status: 'failed',
                    ms: 100,
                    answer: secret,
                    tools: [
                        { name: 'lookup', status: 'failed', args: secret, output: secret },
                        { name: secret, status: secret },
                        { name: 'ctu_live_untrusted' }
                    ]
                }
            ]
        }
    })
    const data = await projectTrace(req)
    expect(mockCheck).toHaveBeenCalledWith(req, mockManager, 'project:trace', flow)
    expect(mockRead).toHaveBeenCalledWith('synthetic', req.params.runId, 'test', { apiKeyId: 'owner-key' })
    expect(data).toMatchObject({
        durationMs: 123,
        tokens: { prompt: 100, completion: 5 },
        route: { status: 'done', ms: 20, steps: 1 },
        specialists: [
            { name: 'billing', tools: [{ name: 'lookup', status: 'failed' }, { name: null, status: 'unknown' }, { name: null }] }
        ],
        failures: [
            { code: 'tool_failed', step: 0 },
            { code: 'specialist_failed', step: 0 }
        ]
    })
    expect(JSON.stringify(data)).not.toContain(secret)
})
it.each([
    { canvas: undefined },
    { canvas: { id: 'other', edition: 'live' } },
    { canvas: { id: 'canvas', edition: 'draft' } },
    { id: 'run_000000000' },
    { harness: 'other' }
])('does not map historical results by name alone', async (change) => {
    mockRead.mockResolvedValue({ ...run, ...change })
    await expect(projectTrace(req)).rejects.toMatchObject({ statusCode: 404 })
})
it('rechecks before reading history', async () => {
    mockCheck.mockRejectedValue(new Error('expired'))
    await expect(projectTrace(req)).rejects.toThrow('expired')
    expect(mockRead).not.toHaveBeenCalled()
})

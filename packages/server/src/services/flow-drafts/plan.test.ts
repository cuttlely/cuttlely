import fs from 'node:fs'
import path from 'node:path'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { realParts } from '../builder/testRealParts'
import { canvasHash, draftBase } from './index'
import { previewCanvas, baseRevision, readDraftRequest } from './plan'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: jest.fn() }))
jest.mock('../schedule', () => ({ resolveScheduleCron: jest.fn() }))

const flowData = fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
const parts = realParts(['startAgentflow', 'directReplyAgentflow'])
const flow = {
    id: 'flow',
    liveGeneration: 1,
    liveIncarnation: '59ee6ac7-62e5-4123-950e-b74a2e8ebdb6',
    workspaceId: 'workspace',
    apiAccessMode: 'private',
    type: 'AGENTFLOW',
    flowData
} as ChatFlow
const draft = {
    id: 'state',
    draftGeneration: 1,
    workspaceId: flow.workspaceId,
    chatflowId: flow.id,
    draftBaseHash: draftBase(flow),
    draftFlowData: flowData
} as FlowVersionState

test('plans compare the exact proposed graph against the current draft without returning contents', () => {
    const raw = JSON.parse(flowData)
    raw.nodes[1].data.inputs.directReplyMessage = 'proposed value'
    const preview = previewCanvas(flow, draft, JSON.stringify(raw), parts)
    expect(preview).toMatchObject({
        readOnly: true,
        changed: true,
        draftHash: canvasHash(flowData),
        changes: { nodes: { modified: [raw.nodes[1].id] } }
    })
    expect(JSON.stringify(preview)).not.toContain('proposed value')
    expect(draft.draftFlowData).toBe(flowData)
    expect(previewCanvas(flow, null, flowData, parts)).toMatchObject({ source: 'live', changed: false, draftHash: null })
    expect(previewCanvas(flow, { ...draft, draftFlowData: JSON.stringify(raw) }, JSON.stringify(raw), parts).changed).toBe(false)
})
test('the preview detects layout changes and rejects unusable bases before comparison', () => {
    const raw = JSON.parse(flowData)
    raw.viewport = { x: 5, y: 6, zoom: 1 }
    expect(previewCanvas(flow, null, JSON.stringify(raw), parts).changes.settings).toEqual(['viewport'])
    for (const change of [
        { publishInstantly: true },
        { workspaceId: 'other' },
        { chatflowId: 'other' },
        { draftBaseHash: 'stale' },
        { draftFlowData: '{}' }
    ])
        expect(() => previewCanvas(flow, { ...draft, ...change }, flowData, parts)).toThrow()
    for (const change of [{ apiAccessMode: 'public' }, { isPublic: true }, { type: 'CHATFLOW' as const }, { flowData: '{}' }])
        expect(() => previewCanvas({ ...flow, ...change }, null, flowData, parts)).toThrow()
    for (const value of [null, {}, '[]', '{', ' '.repeat(65537)]) expect(() => previewCanvas(flow, draft, value, parts)).toThrow()
})

test('server revisions reject absent metadata and distinguish identical edits and resource recreation', () => {
    const before = baseRevision(flow, draft)
    for (const change of [{ draftGeneration: 2 }, { id: 'new' }, { publishGate: true }])
        expect(baseRevision(flow, { ...draft, ...change })).not.toBe(before)
    expect(baseRevision({ ...flow, liveGeneration: 2 }, draft)).not.toBe(before)
    expect(baseRevision({ ...flow, liveIncarnation: '59ee6ac7-62e5-4123-950e-b74a2e8ebdb7' }, draft)).not.toBe(before)
    expect(baseRevision(flow, { ...draft, publishGateResult: 'result' })).toBe(before)
    expect(() => baseRevision({ ...flow, liveIncarnation: null }, draft)).toThrow()
    expect(() => baseRevision(flow, { ...draft, draftGeneration: undefined })).toThrow()
    const request = { flowData, expectedLiveRevision: before, expectedDraftHash: null }
    expect(readDraftRequest(request)).toEqual(request)
    for (const extra of [
        { expectedLiveRevision: '' },
        { expectedDraftHash: 'none' },
        { expectedDraftHash: undefined },
        { force: true },
        { publishInstantly: true },
        { flowData: {} }
    ])
        expect(() => readDraftRequest({ ...request, ...extra })).toThrow()
})

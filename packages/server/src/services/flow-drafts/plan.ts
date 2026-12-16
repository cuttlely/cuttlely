import { isDeepStrictEqual } from 'node:util'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import type { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../../errors/appError'
import { canvasHash, draftBase, isDraftsEnabled } from './index'
import { validatePortableCanvas } from './portable'

type Registry = Parameters<typeof validatePortableCanvas>[1]
type Item = { id: string }
type Canvas = { nodes: Item[]; edges: Item[]; viewport?: unknown }

export function decodePortable(source: unknown, registry: Registry): Canvas {
    if (typeof source !== 'string' || Buffer.byteLength(source) > 65536)
        throw new AppError(400, 'Supply a Studio canvas of at most 64 KiB.')
    let value: unknown
    try {
        value = JSON.parse(source)
    } catch {
        throw new AppError(400, 'Invalid canvas JSON.')
    }
    return validatePortableCanvas(value, registry) as Canvas
}

function changes(previous: Item[], next: Item[]) {
    const byId = new Map(previous.map((item) => [item.id, item]))
    const ids = new Set(next.map((item) => item.id))
    return {
        added: next.filter((item) => !byId.has(item.id)).map((item) => item.id),
        removed: previous.filter((item) => !ids.has(item.id)).map((item) => item.id),
        modified: next.filter((item) => byId.has(item.id) && !isDeepStrictEqual(item, byId.get(item.id))).map((item) => item.id),
        reordered:
            previous.length === next.length && next.every((item) => byId.has(item.id)) && previous.some((item, i) => item.id !== next[i].id)
    }
}

export function assertPortableTarget(flow: ChatFlow, state: FlowVersionState | null) {
    if (state && (state.workspaceId !== flow.workspaceId || state.chatflowId !== flow.id)) throw new AppError(404, 'Resource not found.')
    if (flow.type !== 'AGENTFLOW' || flow.apiAccessMode !== 'private' || flow.isPublic)
        throw new AppError(409, 'Select a private Agentflow with private API access.')
    if (!isDraftsEnabled() || state?.publishInstantly) throw new AppError(409, 'This flow must use drafts.')
    if (state?.draftFlowData != null && state.draftBaseHash !== draftBase(flow))
        throw new AppError(409, 'The draft is stale. Review the Live changes in Studio.')
}

// Read only. Compare against the draft when present. Never send node settings or source values back.
export function previewCanvas(flow: ChatFlow, state: FlowVersionState | null, source: unknown, registry: Registry) {
    assertPortableTarget(flow, state)
    const proposed = decodePortable(source, registry)
    const live = decodePortable(flow.flowData, registry)
    const current = state?.draftFlowData != null ? decodePortable(state.draftFlowData, registry) : live
    return {
        flowId: flow.id,
        kind: flow.type,
        source: state?.draftFlowData != null ? 'draft' : 'live',
        liveRevision: canvasHash(JSON.stringify([flow.workspaceId, flow.id, flow.type, flow.createdDate, flow.updatedDate, flow.flowData])),
        draftHash: state?.draftFlowData != null ? canvasHash(state.draftFlowData) : null,
        changed: !isDeepStrictEqual(current, proposed),
        changes: {
            nodes: changes(current.nodes, proposed.nodes),
            edges: changes(current.edges, proposed.edges),
            settings: isDeepStrictEqual(current.viewport, proposed.viewport) ? [] : ['viewport']
        },
        unresolvedReferences: [],
        readOnly: true
    }
}

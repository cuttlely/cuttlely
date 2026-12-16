import { isDeepStrictEqual } from 'node:util'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import type { EntityManager } from 'typeorm'
import { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../../errors/appError'
import { canvasHash, draftBase, draftWrite, isDraftsEnabled, isUniqueViolation, portableSnapshot, withChatflowLock } from './index'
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

const SHA = /^[a-f0-9]{64}$/
const generation = (n?: number) => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) < 2147483647
const conflict = () => new AppError(409, 'The draft or Live base changed. Pull the latest draft and plan again.')

// This is an opaque snapshot precondition, not a hash to compute on the client.
// The state generation covers draft removal and policy edits, even with identical bytes.
export function baseRevision(flow: ChatFlow, state: FlowVersionState | null) {
    if (
        !flow.liveIncarnation ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(flow.liveIncarnation) ||
        !generation(flow.liveGeneration) ||
        (state && (!state.id || !generation(state.draftGeneration)))
    )
        throw new AppError(409, 'The server cannot verify this revision. Check the flow migration.')
    return canvasHash(
        JSON.stringify([
            'studio-v1',
            flow.workspaceId,
            flow.id,
            flow.type,
            flow.liveIncarnation,
            flow.liveGeneration,
            Boolean(flow.cliUnpublished),
            canvasHash(flow.flowData),
            state && [
                state.id,
                state.draftGeneration,
                state.cliDraftPrincipalId,
                state.draftBaseHash,
                state.publishInstantly,
                state.publishGate,
                state.publishGateDatasetId,
                state.publishGateEvaluatorIds,
                state.publishGateThreshold
            ]
        ])
    )
}

export function assertPortableTarget(flow: ChatFlow, state: FlowVersionState | null) {
    if (state && (state.workspaceId !== flow.workspaceId || state.chatflowId !== flow.id)) throw new AppError(404, 'Resource not found.')
    if (flow.type !== 'AGENTFLOW' || flow.apiAccessMode !== 'private' || flow.isPublic)
        throw new AppError(409, 'Select a private Agentflow with private API access.')
    if (state?.importVerify != null) throw new AppError(409, 'Resolve the pending import in Studio first.')
    if (flow.cliUnpublished && (flow.flowData !== '{"nodes":[],"edges":[]}' || flow.deployed !== false || !state?.publishGate))
        throw new AppError(409, 'The unpublished flow no longer has its original private shell.')
    if (!isDraftsEnabled() || state?.publishInstantly) throw new AppError(409, 'This flow must use drafts.')
    if (state?.draftFlowData != null && state.draftBaseHash !== draftBase(flow))
        throw new AppError(409, 'The draft is stale. Review the Live changes in Studio.')
}

// Read only. Compare against the draft when present. Never send node settings or source values back.
export function previewCanvas(flow: ChatFlow, state: FlowVersionState | null, source: unknown, registry: Registry) {
    assertPortableTarget(flow, state)
    const proposed = decodePortable(source, registry)
    const live: Canvas = flow.cliUnpublished ? { nodes: [], edges: [] } : decodePortable(flow.flowData, registry)
    const current = state?.draftFlowData != null ? decodePortable(state.draftFlowData, registry) : live
    return {
        flowId: flow.id,
        kind: flow.type,
        source: state?.draftFlowData != null ? 'draft' : flow.cliUnpublished ? 'empty' : 'live',
        liveRevision: baseRevision(flow, state),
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

type DraftRequest = { flowData: string; expectedLiveRevision: string; expectedDraftHash: string | null }

export function readDraftRequest(body: unknown): DraftRequest {
    const input = body as DraftRequest
    if (
        !input ||
        Object.keys(input).sort().join(',') !== 'expectedDraftHash,expectedLiveRevision,flowData' ||
        typeof input.flowData !== 'string' ||
        Buffer.byteLength(input.flowData) > 65536 ||
        typeof input.expectedLiveRevision !== 'string' ||
        !SHA.test(input.expectedLiveRevision) ||
        (input.expectedDraftHash !== null && (typeof input.expectedDraftHash !== 'string' || !SHA.test(input.expectedDraftHash)))
    )
        throw new AppError(400, 'Supply flowData, expectedLiveRevision and an explicit expectedDraftHash or null.')
    return input
}

// Only the two built-in, static nodes are allowed. No upload, credential, pack,
// execution, Live or version-history save path is invoked here.
export async function applyCanvas(
    workspaceId: string,
    id: string,
    input: DraftRequest,
    registry: Registry,
    authorize: (manager: EntityManager, flow: ChatFlow) => Promise<string>
) {
    return withChatflowLock(
        id,
        async (manager) => {
            const { flow, state } = await portableSnapshot(workspaceId, id, manager)
            const current = previewCanvas(flow, state, input.flowData, registry)
            if (current.liveRevision !== input.expectedLiveRevision || current.draftHash !== input.expectedDraftHash) throw conflict()
            const store = manager.getRepository(FlowVersionState)
            const patch = {
                draftFlowData: input.flowData,
                draftUpdatedBy: null,
                cliDraftPrincipalId: await authorize(manager, flow),
                draftUpdatedDate: new Date(),
                draftBaseHash: draftBase(flow),
                publishGateResult: null
            }
            if (state) {
                const result = await store.update(
                    { id: state.id, workspaceId, chatflowId: id, draftGeneration: state.draftGeneration, publishInstantly: false },
                    draftWrite(patch)
                )
                if (result.affected !== 1) throw conflict()
            } else {
                try {
                    await store.insert({ ...patch, workspaceId, chatflowId: id, publishInstantly: false, publishGate: false })
                } catch (error) {
                    if (isUniqueViolation(error)) throw conflict()
                    throw error
                }
            }
            const next = await portableSnapshot(workspaceId, id, manager)
            assertPortableTarget(next.flow, next.state)
            if (
                next.state?.draftFlowData !== input.flowData ||
                next.state.draftGeneration !== (state?.draftGeneration ?? 0) + 1 ||
                next.flow.liveGeneration !== flow.liveGeneration ||
                next.flow.liveIncarnation !== flow.liveIncarnation
            )
                throw conflict()
            const liveRevision = baseRevision(next.flow, next.state)
            return { flowId: id, kind: flow.type, source: 'draft', liveChanged: false, liveRevision, draftHash: canvasHash(input.flowData) }
        },
        true
    )
}

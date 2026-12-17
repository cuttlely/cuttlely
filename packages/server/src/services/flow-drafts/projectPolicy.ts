import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { EntityManager } from 'typeorm'
import { CliFlowRequest } from '../../database/entities/CliFlowRequest'
import type { FlowVersionState } from '../../database/entities/FlowVersionState'
import type { ChatFlow } from '../accessKeys/resources'
import { AppError } from '../accessKeys/errors'

type Kind = 'HARNESS' | 'CHATFLOW'
type Approval = {
    workspaceId: string
    principalId: string
    kind: Kind
    datasetId: string
    evaluatorIds: string[]
    threshold: number
    nodes: any[]
}
const limit = 8 * 1024 * 1024
function denied(): never {
    const error = new AppError(403, 'Ask your operator to check the approved project components and Anchor policy for this creator.')
    error.code = 'project_creation_policy'
    throw error
}

// Only the operator controls the source. A file permits larger component libraries
// without pushing Studio JSON into process environments or storing it on a draft.
async function approvals() {
    const inline = process.env.CUTTLELY_PROJECT_CREATORS
    const file = process.env.CUTTLELY_PROJECT_CREATORS_FILE
    if (inline && !file && Buffer.byteLength(inline) <= limit) return inline
    if (!file || inline || !isAbsolute(file)) return denied()
    const handle = await open(file, 'r')
    try {
        const info = await handle.stat()
        if (!info.isFile() || info.size > limit) return denied()
        return await handle.readFile('utf8')
    } finally {
        await handle.close()
    }
}
const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)
const object = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)
function valid(row: Approval) {
    return (
        object(row) &&
        Object.keys(row).sort().join(',') === 'datasetId,evaluatorIds,kind,nodes,principalId,threshold,workspaceId' &&
        id(row.workspaceId) &&
        id(row.principalId) &&
        ['CHATFLOW', 'HARNESS'].includes(row.kind) &&
        id(row.datasetId) &&
        Array.isArray(row.evaluatorIds) &&
        row.evaluatorIds.length > 0 &&
        row.evaluatorIds.every(id) &&
        new Set(row.evaluatorIds).size === row.evaluatorIds.length &&
        Number.isInteger(row.threshold) &&
        row.threshold >= 1 &&
        row.threshold <= 100 &&
        Array.isArray(row.nodes) &&
        row.nodes.length > 0 &&
        row.nodes.every((node) => object(node) && id(node.id) && typeof node.data?.name === 'string' && object(node.data.inputs)) &&
        new Set(row.nodes.map((node) => node.id)).size === row.nodes.length
    )
}

export async function projectCreationPolicy(workspaceId: string, principalId: string, kind: Kind) {
    try {
        const rows: Approval[] = JSON.parse(await approvals())
        if (!Array.isArray(rows) || rows.length > 500 || !rows.every(valid)) return denied()
        const matches = rows.filter((row) => row.workspaceId === workspaceId && row.principalId === principalId && row.kind === kind)
        if (matches.length !== 1) return denied()
        const policy = matches[0]
        policy.evaluatorIds.sort()
        return { ...policy, policyHash: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
    } catch {
        return denied()
    }
}

// An empty Live shell cannot donate capabilities. Until first publication every
// author, checker and publisher must use the original operator-approved baseline.
export async function initialProjectPolicy(manager: EntityManager, flow: ChatFlow, state?: FlowVersionState | null) {
    const { id: flowId, workspaceId, liveIncarnation, type: kind } = flow
    if (!flow.cliUnpublished || !workspaceId || !flowId || !liveIncarnation || (kind !== 'CHATFLOW' && kind !== 'HARNESS')) return denied()
    const marker = await manager
        .getRepository(CliFlowRequest)
        .findOne({ where: { workspaceId, flowId, liveIncarnation, operation: kind }, lock: { mode: 'pessimistic_read' } })
    if (!marker) return denied()
    const policy = await projectCreationPolicy(workspaceId, marker.principalId, kind)
    if (marker.policyHash !== policy.policyHash) return denied()
    if (state !== undefined) {
        const { datasetId, threshold, evaluatorIds } = policy
        const gate = JSON.stringify(kind === 'HARNESS' ? { projectOnly: true, evaluatorIds } : evaluatorIds)
        if (
            !state ||
            state.id !== marker.id ||
            state.workspaceId !== workspaceId ||
            state.chatflowId !== flowId ||
            !state.publishGate ||
            state.publishGateDatasetId !== datasetId ||
            state.publishGateThreshold !== threshold ||
            state.publishGateEvaluatorIds !== gate
        )
            return denied()
    }
    return policy
}

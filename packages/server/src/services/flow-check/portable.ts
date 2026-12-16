import type { IChatFlow, IHarnessCaller } from '../../Interface'
import { AppError } from '../../errors/appError'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { canvasHash } from '../flow-drafts'
import type { GateResult } from '../flow-drafts/gate'
import { decodePortable } from '../flow-drafts/plan'
import type { CheckCase, SideResult } from './compare'

export type PortableGateResult = Required<Omit<GateResult, 'checkedAt'>> & { total: number }

// Internal admission only. The caller owns the durable claim, approval and generation checks.
// Each callback must reject stale, revoked or superseded work. Settlement must do this at commit.
export interface PortableCheck {
    draftHash: string
    datasetId: string
    evaluatorId: string
    contentHash: string
    firstPublication: boolean
    claim: (checkId: string) => Promise<void>
    recheck: (checkId: string) => Promise<void>
    settle: (result: PortableGateResult) => Promise<void>
}

export function portableRequest(flow: IChatFlow, draft: string | null, caller: IHarnessCaller, policy: PortableCheck) {
    if (caller.via !== 'api_key' || !caller.apiKeyId || !flow.id || !flow.workspaceId)
        throw new AppError(403, 'An authorized check principal is required.')
    if (
        flow.type !== 'AGENTFLOW' ||
        flow.apiAccessMode !== 'private' ||
        flow.isPublic ||
        flow.apikeyid ||
        flow.webhookSecretConfigured ||
        flow.webhookSecret ||
        flow.mcpServerConfig ||
        flow.apiConfig ||
        flow.analytic ||
        flow.chatbotConfig ||
        flow.speechToText ||
        flow.textToSpeech ||
        flow.followUpPrompts
    )
        throw new AppError(409, 'Select a private portable Agentflow without additional runtime settings.')
    if (
        !draft ||
        canvasHash(draft) !== policy.draftHash ||
        typeof policy.firstPublication !== 'boolean' ||
        !policy.datasetId?.trim() ||
        policy.datasetId !== policy.datasetId.trim() ||
        !policy.evaluatorId?.trim() ||
        policy.evaluatorId !== policy.evaluatorId.trim() ||
        !/^[a-f0-9]{64}$/.test(policy.contentHash) ||
        typeof policy.claim !== 'function' ||
        typeof policy.recheck !== 'function' ||
        typeof policy.settle !== 'function'
    )
        throw new AppError(409, 'The approved draft or test policy is unavailable.')
    const registry = getRunningExpressApp().nodesPool.componentNodes
    decodePortable(draft, registry)
    if (policy.firstPublication) {
        if (flow.flowData !== '{"nodes":[],"edges":[]}') throw new AppError(409, 'A verified empty Live shell is required.')
    } else {
        decodePortable(flow.flowData, registry)
    }
    return { datasetId: policy.datasetId, evaluatorIds: [policy.evaluatorId], threshold: 100 }
}

// A Live mismatch is permitted when fixing an answer. An absent side or a Live execution
// or grading error is not. Draft failures and errors are counted by the existing 100% verdict.
export function assertPortableCoverage(cases: CheckCase[], policy: PortableCheck) {
    const scored = (side: SideResult | null) => side?.scores?.length === 1 && side.scores[0].id === policy.evaluatorId
    for (const row of cases) {
        if (
            !scored(row.draft) ||
            (!policy.firstPublication && (!scored(row.live) || row.live?.error || row.live?.scores?.[0].result === 'Error'))
        )
            throw new AppError(409, 'The approved check did not complete.')
    }
}

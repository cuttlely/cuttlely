import type { Request } from 'express'
import { resolveTeamAccess } from '../../identity/rbac'
import { savedPins } from '../query-lab/savedPins'
import harnesses, { loadHarness } from '.'

type Receipt = { specialist: string; pin: string; id: string; version: number; hash: string }
export type AnswerPins = {
    workspaceId: string
    chatflowId: string
    updatedAt: string
    pins: Receipt[]
    warnings?: { specialist: string; revision: number }[]
}
type DraftCapture = { record: any; flowData: string }

// Match the interactive contract reader. A dashboard design grant alone does not grant
// access to a harness contract. Catalog relation names also require credential visibility.
async function reader(req: Request, workspace: string, name: string, draft?: DraftCapture) {
    const user = req.user
    if (!workspace || !user?.id || user.apiKeyId || user.activeWorkspaceId !== workspace || !name) return
    const access = await resolveTeamAccess(user.id, workspace)
    const can = (permission: string) => access.owner || access.permissions?.includes(permission)
    if (!can('chatflows:view') || !can('chatflows:update')) return
    const record = draft ? draft.record : await harnesses.getHarness(name, workspace)
    if (record?.workspaceId !== workspace || !record.chatflowId || record.name !== name || record.orphaned || (!draft && record.tryId))
        return
    const mod = await loadHarness('./dashflows.mjs')
    const { verifiedPinLineage } = await import('../query-lab/contracts')
    let verifier: Promise<(pin: Record<string, unknown>, inputs: Record<string, unknown>, cred: string) => boolean> | undefined
    const requests = new Map<string, Promise<any>>()
    const match = async (receipt: Receipt, key?: string) => {
        const specialists = record.specialists.filter((s: any) => s.name === receipt.specialist)
        if (specialists.length !== 1 || specialists[0].dashboardDataset) return
        const [specialist] = specialists
        const bindings = [...(specialist.modules || []), ...(specialist.mcpServers || [])]
        // An answer gives us the exact executed pin but no binding index. An ambiguous
        // specialist tool name cannot prove which PostgreSQL connection it used.
        const candidates = bindings.flatMap((binding, index) => {
            if (binding.nodeName !== 'postgreSQLMCP') return []
            const source = specialist.name + ':' + index + ':' + receipt.id
            if (key !== undefined && source !== key) return []
            const pins = savedPins(binding.inputs?.pinnedQueries)
            if (!pins) throw new Error('Unavailable pin list')
            return pins.filter((p: any) => p?.name === receipt.pin).map(() => ({ binding, source }))
        })
        if (candidates.length !== 1) return
        const [{ binding, source }] = candidates
        if (!binding.nodeId || !binding.credential) return
        const { item, pin } = mod.sourceFor(record, source)
        if (
            item.key !== source ||
            item.hash !== receipt.hash ||
            item.specialist !== receipt.specialist ||
            pin.id !== receipt.id ||
            pin.name !== receipt.pin ||
            pin.version !== receipt.version ||
            !pin.testedStamp ||
            pin.needsRetest ||
            pin.columnsChanged ||
            pin.importedVerification === 'untrusted'
        )
            return
        verifier ??= import('../pinned-queries').then(({ pinnedSourceVerifier }) => pinnedSourceVerifier(workspace))
        if (!(await verifier)(pin, binding.inputs, binding.credential)) return
        const approved = await verifiedPinLineage(
            workspace,
            record.chatflowId,
            {
                specialistName: specialist.name,
                connectionAlias: binding.nodeId,
                credentialId: binding.credential,
                ...(draft ? { selectedFlowData: draft.flowData } : {}),
                pinId: pin.id,
                pinName: pin.name,
                pinVersion: pin.version,
                sql: pin.sql
            },
            requests
        )
        if (!approved) return
        const { contractId, revision, metricId, metricLabel, sources } = approved
        return { contractId, revision, metricId, metricLabel, ...(can('credentials:view') && sources?.length ? { sources } : {}) }
    }
    return { record, match }
}

// Decorate only the authorized draft response. Never write approval metadata into
// the snapshot store, a frozen publication, the query cache or dashboard JSON.
export async function privateDashboardEvidence(req: Request, workspace: string, row: any) {
    try {
        if (!row?.snapshot?.cards?.length || row.error || row.refreshing) return row
        const { definition, snapshot } = row
        const current = await reader(req, workspace, definition.harness)
        if (!current) return row
        const { record, match } = current
        const cards = await Promise.all(
            snapshot.cards.map(async (card: any) => {
                try {
                    const ref = definition.cards.find((c: any) => c.id === card.cardId)
                    const source = card.source
                    if (
                        !ref?.source ||
                        ref.lookup ||
                        source.lookup ||
                        source.harness !== record.name ||
                        source.hash !== ref.hash ||
                        !(Date.parse(record.updatedAt) <= Date.parse(card.fetchedAt))
                    )
                        return card
                    const specialist = ref.source.split(':')[0]
                    const lineage = await match({ ...source, specialist }, ref.source)
                    return lineage ? { ...card, source: { ...source, lineage } } : card
                } catch {
                    return card
                }
            })
        )
        return { ...row, snapshot: { ...snapshot, cards } }
    } catch {
        return row
    }
}

// Only the server's local callback can supply these receipts. External queue workers,
// persisted traces, request bodies, model text and incomplete deliveries supply none.
export async function privateAnswerEvidence(req: Request, workspace: string, captures?: AnswerPins, draft?: DraftCapture) {
    try {
        if (!captures || !(captures.pins.length || captures.warnings?.length) || captures.workspaceId !== workspace) return {}
        const current = await reader(req, workspace, draft ? draft.record.name : req.params.name, draft)
        if (
            !current ||
            current.record.chatflowId !== captures.chatflowId ||
            (!draft && (!captures.updatedAt || current.record.updatedAt !== captures.updatedAt))
        )
            return {}
        const answerLineage = []
        for (const receipt of captures.pins) {
            const lineage = await current.match(receipt)
            if (lineage) answerLineage.push({ specialist: receipt.specialist, pin: receipt.pin, version: receipt.version, ...lineage })
        }
        const queryReview = draft && captures.warnings?.length && (await canReviewDraft(req, workspace)) ? captures.warnings : undefined
        return { ...(answerLineage.length ? { answerLineage } : {}), ...(queryReview?.length ? { queryReview } : {}) }
    } catch {
        return {}
    }
}

export async function canReviewDraft(req: Request, workspace: string) {
    const user = req.user
    if (!user?.id || user.apiKeyId || !workspace || user.activeWorkspaceId !== workspace) return false
    const access = await resolveTeamAccess(user.id, workspace)
    return access.owner || ['chatflows:view', 'chatflows:update', 'credentials:view'].every((key) => access.permissions?.includes(key))
}

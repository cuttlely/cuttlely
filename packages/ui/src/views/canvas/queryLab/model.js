// Pure frontend model, gating, scope-plan preview, and fingerprint-safe helpers for Query Lab.
// No React, DOM, network, or secret dependencies.

export const MAX_QUESTION_CHARS = 2000
export const MAX_DESCRIPTION_CHARS = 500
export const ONE_CONNECTION_NOTICE =
    'Query Lab supports one analyst connection per specialist. Use separate specialists for separate connections.'

export const RELATION_KIND_LABELS = Object.freeze({
    table: 'Table',
    view: 'View',
    materialized_view: 'Stored view'
})

export function formatRelationKindLabel(kind) {
    return RELATION_KIND_LABELS[kind] || 'Table'
}

export function deterministicCompare(a, b) {
    const left = String(a ?? '')
    const right = String(b ?? '')
    if (left < right) return -1
    if (left > right) return 1
    return 0
}

export function parseChatbotConfig(raw) {
    if (!raw) return {}
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw
    if (typeof raw !== 'string') return {}
    try {
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
        return {}
    }
}

export function parseQueryLabSettings(chatbotConfig) {
    const cfg = parseChatbotConfig(chatbotConfig)
    const ql = cfg?.queryLab
    if (!ql || typeof ql !== 'object' || Array.isArray(ql)) return null
    return ql
}

export function structurallyCompleteLlm(llm) {
    if (!llm || typeof llm !== 'object' || Array.isArray(llm)) return false
    const provider = typeof llm.provider === 'string' ? llm.provider.trim() : ''
    const model = typeof llm.model === 'string' ? llm.model.trim() : ''
    const credentialId = typeof llm.credentialId === 'string' ? llm.credentialId.trim() : ''
    const temperature = llm.temperature
    if (!provider || !model || !credentialId) return false
    if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) return false
    return true
}

// §3.2 Exact gating truth table predicate.
export function queryLabVisible(flowType, settings) {
    return (
        flowType === 'HARNESS' &&
        settings?.version === 1 &&
        settings.enabled === true &&
        (settings.workspaceModel !== undefined || settings.catalogOnly !== undefined
            ? settings.llm === undefined &&
              ((settings.workspaceModel === true && settings.catalogOnly === undefined) ||
                  (settings.catalogOnly === true && settings.workspaceModel === undefined))
            : structurallyCompleteLlm(settings.llm))
    )
}

export function getQueryLabStatus(chatflow) {
    if (!chatflow) return false
    const settings = parseQueryLabSettings(chatflow.chatbotConfig)
    return queryLabVisible(chatflow.type, settings)
}

export function buildQueryLabConfigPayload({ action, enabled, llm, expectedConfigRevision, expectedChatflowUpdatedDate }) {
    const base = {
        expectedConfigRevision: expectedConfigRevision ?? null,
        expectedChatflowUpdatedDate: String(expectedChatflowUpdatedDate || '')
    }
    if (action === 'disable') return { ...base, action: 'disable' }
    if (action === 'clear') return { ...base, action: 'clear' }
    const payload = {
        ...base,
        action: 'set',
        enabled: Boolean(enabled)
    }
    if (llm && structurallyCompleteLlm(llm)) {
        payload.llm = {
            provider: llm.provider.trim(),
            model: llm.model.trim(),
            credentialId: llm.credentialId.trim(),
            temperature: Number(llm.temperature)
        }
    }
    return payload
}

export function buildModelTestPayload({ llm, expectedConfigRevision, expectedChatflowUpdatedDate }) {
    return {
        expectedConfigRevision: expectedConfigRevision ?? null,
        expectedChatflowUpdatedDate: String(expectedChatflowUpdatedDate || ''),
        llm: {
            provider: String(llm?.provider || '').trim(),
            model: String(llm?.model || '').trim(),
            credentialId: String(llm?.credentialId || '').trim(),
            temperature: Number(llm?.temperature ?? 0)
        }
    }
}

export function parseAnalystRelations(raw) {
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item || '').trim()).filter(Boolean)
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim()
        if (!trimmed) return []
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed)
                if (Array.isArray(parsed)) return parsed.map((item) => String(item || '').trim()).filter(Boolean)
            } catch {
                // fall through to comma-separated legacy text
            }
        }
        return trimmed
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
    }
    return []
}

export function parsePinnedQueries(raw) {
    if (Array.isArray(raw)) return raw
    if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw)
            return Array.isArray(parsed) ? parsed : []
        } catch {
            return []
        }
    }
    return []
}

// Locked Amendment 2: Omit analystDenyAll from serialized nodeGuardSettings when absent or false
// so legacy Dashflows dataset fingerprints remain byte-identical.
export function serializeNodeGuardSettings(inputs = {}) {
    const out = {}
    const relations = parseAnalystRelations(inputs?.analystRelations)
    if (relations.length > 0) out.analystRelations = relations
    if (inputs?.analystDenyAll === true) out.analystDenyAll = true
    if (inputs?.mcpActions !== undefined) out.mcpActions = inputs.mcpActions
    if (inputs?.analystMaxRows !== undefined) out.analystMaxRows = inputs.analystMaxRows
    if (inputs?.analystTimeoutMs !== undefined) out.analystTimeoutMs = inputs.analystTimeoutMs
    if (inputs?.analystFunctions !== undefined) out.analystFunctions = inputs.analystFunctions
    if (inputs?.analystRules !== undefined) out.analystRules = inputs.analystRules
    return out
}

export function isPostgresMcpNode(node) {
    return node?.data?.name === 'postgreSQLMCP'
}

function isRemoteQueryLabTool(name) {
    return name === 'snowflakeQueryLab' || name === 'salesforceQueryLab' || name === 'bigqueryQueryLab' || name === 'databricksQueryLab'
}

export function isQueryLabConnection(node) {
    return isPostgresMcpNode(node) || isRemoteQueryLabTool(node?.data?.name)
}

function connectionLabel(node) {
    if (node?.data?.label) return node.data.label
    if (node?.data?.name === 'bigqueryQueryLab') return 'BigQuery'
    if (node?.data?.name === 'databricksQueryLab') return 'Databricks'
    if (node?.data?.name === 'snowflakeQueryLab') return 'Snowflake'
    if (node?.data?.name === 'salesforceQueryLab') return 'Salesforce'
    return 'PostgreSQL (MCP)'
}

export function isHarnessSpecialistNode(node) {
    return node?.data?.name === 'harnessSpecialist'
}

export function getNodeCredentialId(node) {
    const direct = typeof node?.data?.credential === 'string' ? node.data.credential.trim() : ''
    if (direct) return direct
    const inputCred = typeof node?.data?.inputs?.credential === 'string' ? node.data.inputs.credential.trim() : ''
    return inputCred
}

// Keep the existing postgresNodeId wire format for all Query Lab connections.
export function listHarnessPostgresNodes(nodes = []) {
    return (Array.isArray(nodes) ? nodes : []).filter(isQueryLabConnection).map((node) => {
        const inputs = node?.data?.inputs || {}
        const pinnedQueries = isPostgresMcpNode(node) ? parsePinnedQueries(inputs.pinnedQueries) : []
        return {
            nodeId: node.id,
            label: connectionLabel(node),
            requiresManagedScope: isRemoteQueryLabTool(node.data.name),
            credentialId: getNodeCredentialId(node),
            analystRelations: parseAnalystRelations(inputs.analystRelations),
            analystDenyAll: inputs.analystDenyAll === true,
            pinnedQueries,
            pinnedQueriesCount: pinnedQueries.length,
            queryLabManaged: node?.data?.queryLabManaged || null
        }
    })
}

export function findWiredPostgresNodeIds(specialistNodeId, nodes = [], edges = []) {
    const pgIds = new Set((Array.isArray(nodes) ? nodes : []).filter(isQueryLabConnection).map((n) => n.id))
    const wired = new Set()
    for (const edge of Array.isArray(edges) ? edges : []) {
        if (edge?.target === specialistNodeId && pgIds.has(edge.source)) {
            wired.add(edge.source)
        }
        if (edge?.source === specialistNodeId && pgIds.has(edge.target)) {
            wired.add(edge.target)
        }
    }
    return Array.from(wired).sort(deterministicCompare)
}

export function getSpecialistDisplayName(node) {
    const inputs = node?.data?.inputs || {}
    const specialistName = typeof inputs.specialistName === 'string' ? inputs.specialistName.trim() : ''
    return specialistName || node?.data?.label || node?.id || 'Specialist'
}

export function getSpecialistRoutingSummary(node) {
    const inputs = node?.data?.inputs || {}
    const summary =
        (typeof inputs.routingSummary === 'string' && inputs.routingSummary.trim()) ||
        (typeof inputs.specialistDescription === 'string' && inputs.specialistDescription.trim()) ||
        (typeof inputs.description === 'string' && inputs.description.trim()) ||
        ''
    return summary
}

export function getSpecialistBindings(node) {
    const ql = node?.data?.queryLab
    if (!ql || ql.version !== 1 || !Array.isArray(ql.bindings)) return []
    return ql.bindings
}

function relationSetKey(names) {
    return Array.from(new Set((names || []).map((n) => String(n).trim()).filter(Boolean)))
        .sort(deterministicCompare)
        .join('\u0000')
}

export function areRelationSetsEqual(a, b) {
    return relationSetKey(a) === relationSetKey(b)
}

export function listHarnessSpecialists(nodes = [], edges = [], draftBindingsBySpecialist = {}) {
    const pgMap = new Map(listHarnessPostgresNodes(nodes).map((pg) => [pg.nodeId, pg]))
    const specialists = (Array.isArray(nodes) ? nodes : []).filter(isHarnessSpecialistNode)
    const consumersByPg = new Map()
    const nodeById = new Map((Array.isArray(nodes) ? nodes : []).map((n) => [n.id, n]))
    const isAnalystCapablePg = (pgId) => {
        const pgNode = nodeById.get(pgId)
        if (!pgNode) return false
        return offersAnalyst(pgNode.data?.name, pgNode.data?.inputs)
    }

    for (const sp of specialists) {
        const wired = findWiredPostgresNodeIds(sp.id, nodes, edges).filter(isAnalystCapablePg)
        for (const pgId of wired) {
            if (!consumersByPg.has(pgId)) consumersByPg.set(pgId, [])
            consumersByPg.get(pgId).push(sp.id)
        }
    }

    return specialists.map((sp) => {
        const wiredPostgresIds = findWiredPostgresNodeIds(sp.id, nodes, edges).filter(isAnalystCapablePg)
        const effectiveCount = Math.max(wiredPostgresIds.length, effectiveAnalystConnectionCount(nodes, edges, sp.id))
        const storedBindings = getSpecialistBindings(sp)
        const activeBindings = Array.isArray(draftBindingsBySpecialist?.[sp.id]) ? draftBindingsBySpecialist[sp.id] : storedBindings
        // A stored binding never stands in for a removed wire: an unwired specialist is missing its connection.
        const primaryPgId = wiredPostgresIds[0] || null
        const primaryPg = primaryPgId ? pgMap.get(primaryPgId) || null : null
        const primaryBinding = activeBindings.find((b) => b.postgresNodeId === primaryPgId) || null
        const selectedNames = Array.isArray(primaryBinding?.relations) ? primaryBinding.relations.map((r) => r.name) : []

        let status = 'manual'
        if (effectiveCount > 1) {
            status = 'multiple-connections'
        } else if (!primaryPg) {
            status = 'missing-connection'
        } else if (!primaryBinding || primaryBinding.mode === 'manual') {
            status = primaryPg.requiresManagedScope ? 'scope-required' : 'manual'
        } else {
            const consumers = consumersByPg.get(primaryPg.nodeId) || []
            const isShared = consumers.length > 1
            const expectedDenyAll = selectedNames.length === 0
            const synced = areRelationSetsEqual(selectedNames, primaryPg.analystRelations) && expectedDenyAll === primaryPg.analystDenyAll

            if (isShared && !synced) {
                status = 'split-required'
            } else if (!synced || (primaryPg.requiresManagedScope && !primaryPg.queryLabManaged)) {
                status = 'pending-sync'
            } else if (selectedNames.length === 0) {
                status = 'no-relations'
            } else {
                status = 'inherited'
            }
        }

        return {
            nodeId: sp.id,
            specialistName: getSpecialistDisplayName(sp),
            routingSummary: getSpecialistRoutingSummary(sp),
            wiredPostgresIds,
            primaryPostgresNodeId: primaryPgId,
            primaryBinding,
            bindings: activeBindings,
            mappedCount:
                primaryBinding?.mode === 'inherit'
                    ? selectedNames.length
                    : primaryPg?.requiresManagedScope
                    ? 0
                    : primaryPg?.analystRelations?.length || 0,
            isUnrestrictedManual: Boolean(
                primaryPg &&
                    !primaryPg.requiresManagedScope &&
                    (!primaryBinding || primaryBinding.mode === 'manual') &&
                    primaryPg.analystRelations.length === 0 &&
                    !primaryPg.analystDenyAll
            ),
            status
        }
    })
}

export function buildLocalScopePlan(nodes = [], edges = [], draftBindingsBySpecialist = {}, inputRevision = 'local-1') {
    const pgNodes = listHarnessPostgresNodes(nodes)
    const pgMap = new Map(pgNodes.map((pg) => [pg.nodeId, pg]))
    const specialistNodes = (Array.isArray(nodes) ? nodes : []).filter(isHarnessSpecialistNode)

    const blockers = []
    const changes = []
    const splits = []

    const nodeById = new Map((Array.isArray(nodes) ? nodes : []).map((n) => [n.id, n]))
    const isAnalystCapablePg = (pgId) => {
        const pgNode = nodeById.get(pgId)
        if (!pgNode) return false
        return offersAnalyst(pgNode.data?.name, pgNode.data?.inputs)
    }
    const consumersByPg = new Map()
    for (const sp of specialistNodes) {
        const storedBindings = getSpecialistBindings(sp)
        const activeBindings = Array.isArray(draftBindingsBySpecialist?.[sp.id]) ? draftBindingsBySpecialist[sp.id] : storedBindings
        const inheritBindings = activeBindings.filter((b) => b && b.mode === 'inherit')
        const wired = findWiredPostgresNodeIds(sp.id, nodes, edges).filter(isAnalystCapablePg)
        const effectiveCount = Math.max(wired.length, effectiveAnalystConnectionCount(nodes, edges, sp.id))
        const mappedNodeIds = new Set(inheritBindings.map((b) => b.postgresNodeId).filter(Boolean))
        // Same boundary as the server planner: specialists with any Query Lab binding, or wired from a managed node.
        const wiredFromManagedNode = findWiredPostgresNodeIds(sp.id, nodes, edges).some(
            (pgId) => nodeById.get(pgId)?.data?.queryLabManaged?.version === 1
        )
        const isManagedSpecialist = activeBindings.length > 0 || wiredFromManagedNode
        const orphanedInherit = inheritBindings.some(
            (b) => b.postgresNodeId && !findWiredPostgresNodeIds(sp.id, nodes, edges).includes(b.postgresNodeId)
        )
        if (orphanedInherit) {
            blockers.push({
                code: 'QL_SYNC_REQUIRED',
                status: 409,
                nodeId: sp.id,
                message:
                    'This specialist has a Query Lab mapping but no wired Query Lab connection. Reconnect it in Canvas or discard the mapping.'
            })
        }
        if (isManagedSpecialist && (mappedNodeIds.size > 1 || effectiveCount > 1)) {
            blockers.push({
                code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS',
                status: 422,
                nodeId: sp.id,
                message: ONE_CONNECTION_NOTICE
            })
            continue
        }
        if (wired.length === 1) {
            const pgId = wired[0]
            if (!consumersByPg.has(pgId)) consumersByPg.set(pgId, [])
            const binding = activeBindings.find((b) => b.postgresNodeId === pgId) || null
            consumersByPg.get(pgId).push({ specialist: sp, binding })
        }
    }

    for (const [pgId, consumers] of consumersByPg.entries()) {
        const pg = pgMap.get(pgId)
        if (!pg) continue
        const inherited = consumers.filter((c) => c.binding && c.binding.mode === 'inherit')
        if (inherited.length === 0) continue

        const unmanaged = consumers.filter((c) => !c.binding || c.binding.mode !== 'inherit')
        const scopeGroups = new Map()
        for (const item of inherited) {
            const names = Array.from(new Set((item.binding.relations || []).map((r) => r.name).filter(Boolean))).sort(deterministicCompare)
            const denyAll = names.length === 0
            const key = `${denyAll ? '1' : '0'}:${names.join('\u0000')}`
            if (!scopeGroups.has(key)) {
                scopeGroups.set(key, { names, denyAll, items: [] })
            }
            scopeGroups.get(key).items.push(item)
        }

        const needsSplit = scopeGroups.size > 1 || (unmanaged.length > 0 && inherited.length > 0)

        if (needsSplit) {
            // Locked Amendment 1: Refuse auto-split with 409 SHARED_NODE_HAS_PINS when a shared postgreSQLMCP node already has pinnedQueries.
            if (pg.pinnedQueriesCount > 0) {
                blockers.push({
                    code: 'SHARED_NODE_HAS_PINS',
                    status: 409,
                    nodeId: pgId,
                    message:
                        'This shared PostgreSQL node has saved pinned queries and cannot be automatically split. Remove or migrate its pins first, or wire a dedicated PostgreSQL node.'
                })
                continue
            }

            const groups = Array.from(scopeGroups.values())
            const keepGroupIndex = unmanaged.length > 0 ? -1 : 0
            let cloneIndex = 1

            groups.forEach((group, idx) => {
                if (idx === keepGroupIndex) {
                    const beforeRel = pg.analystRelations
                    const beforeDeny = pg.analystDenyAll
                    const nextRelations = areRelationSetsEqual(beforeRel, group.names) ? beforeRel : group.names
                    if (!areRelationSetsEqual(beforeRel, nextRelations) || beforeDeny !== group.denyAll) {
                        changes.push({
                            nodeId: pgId,
                            before: { relations: beforeRel, denyAll: beforeDeny },
                            after: { relations: nextRelations, denyAll: group.denyAll },
                            ownerBindings: group.items.map((i) => ({
                                specialistNodeId: i.specialist.id,
                                bindingId: i.binding.id
                            })),
                            invalidatePinIds: []
                        })
                    }
                } else {
                    const newNodeId = `${pgId}_ql_split_${cloneIndex}`
                    cloneIndex += 1
                    splits.push({
                        sourceNodeId: pgId,
                        newNodeId,
                        consumerSpecialistNodeIds: group.items.map((i) => i.specialist.id),
                        reason: unmanaged.length > 0 ? 'unmanaged-consumer' : 'different-scopes'
                    })
                    changes.push({
                        nodeId: newNodeId,
                        before: { relations: [], denyAll: false },
                        after: { relations: group.names, denyAll: group.denyAll },
                        ownerBindings: group.items.map((i) => ({
                            specialistNodeId: i.specialist.id,
                            bindingId: i.binding.id
                        })),
                        invalidatePinIds: []
                    })
                }
            })
        } else {
            const [onlyGroup] = Array.from(scopeGroups.values())
            const beforeRel = pg.analystRelations
            const beforeDeny = pg.analystDenyAll
            // Preserve existing order if set membership is unchanged so stamps are not invalidated.
            const nextRelations = areRelationSetsEqual(beforeRel, onlyGroup.names) ? beforeRel : onlyGroup.names
            const changed = !areRelationSetsEqual(beforeRel, nextRelations) || beforeDeny !== onlyGroup.denyAll
            if (changed) {
                changes.push({
                    nodeId: pgId,
                    before: { relations: beforeRel, denyAll: beforeDeny },
                    after: { relations: nextRelations, denyAll: onlyGroup.denyAll },
                    ownerBindings: onlyGroup.items.map((i) => ({
                        specialistNodeId: i.specialist.id,
                        bindingId: i.binding.id
                    })),
                    invalidatePinIds: pg.pinnedQueries.map((p) => p?.id || p?.name).filter(Boolean)
                })
            }
        }
    }

    return {
        inputRevision,
        changes,
        splits,
        blockers
    }
}

export function applyLocalScopePlan(nodes = [], edges = [], plan, draftBindingsBySpecialist = {}) {
    if (!plan || (Array.isArray(plan.blockers) && plan.blockers.length > 0)) {
        throw new Error('Cannot apply a blocked Query Lab scope plan.')
    }

    const nextNodes = nodes.map((node) => ({
        ...node,
        data: node.data
            ? {
                  ...node.data,
                  inputs: node.data.inputs ? { ...node.data.inputs } : {}
              }
            : {}
    }))
    let nextEdges = edges.map((edge) => ({ ...edge }))

    const nodeById = new Map(nextNodes.map((n) => [n.id, n]))
    const splitRewireMap = new Map() // specialistNodeId -> { sourceNodeId, newNodeId }

    // 1. Create cloned nodes for reviewed splits (pin-free shared nodes only; preserve non-secret inputs, never touch unmanaged consumers).
    for (const split of plan.splits || []) {
        const sourceNode = nodeById.get(split.sourceNodeId)
        if (!sourceNode) continue
        const clonedInputs = { ...(sourceNode.data.inputs || {}) }
        delete clonedInputs.pinnedQueries
        const clonedNode = {
            ...sourceNode,
            id: split.newNodeId,
            position: {
                x: (sourceNode.position?.x || 0) + 40,
                y: (sourceNode.position?.y || 0) + 80
            },
            selected: false,
            data: {
                ...sourceNode.data,
                id: split.newNodeId,
                label: `${connectionLabel(sourceNode)} (Scoped)`,
                inputs: clonedInputs,
                ...(sourceNode.data?.inputAnchors
                    ? { inputAnchors: rewriteIdentity(sourceNode.data.inputAnchors, split.sourceNodeId, split.newNodeId) }
                    : {}),
                ...(sourceNode.data?.outputAnchors
                    ? { outputAnchors: rewriteIdentity(sourceNode.data.outputAnchors, split.sourceNodeId, split.newNodeId) }
                    : {}),
                ...(sourceNode.data?.outputs
                    ? { outputs: rewriteIdentity(sourceNode.data.outputs, split.sourceNodeId, split.newNodeId) }
                    : {})
            }
        }
        nextNodes.push(clonedNode)
        nodeById.set(clonedNode.id, clonedNode)

        for (const spId of split.consumerSpecialistNodeIds || []) {
            splitRewireMap.set(spId, { sourceNodeId: split.sourceNodeId, newNodeId: split.newNodeId })
        }
    }

    // 2. Rewire edges only for split consumer specialists.
    if (splitRewireMap.size > 0) {
        nextEdges = nextEdges.map((edge) => {
            const targetSplit = splitRewireMap.get(edge.target)
            if (targetSplit && edge.source === targetSplit.sourceNodeId) {
                return {
                    ...edge,
                    id: `${targetSplit.newNodeId}-${edge.target}`,
                    source: targetSplit.newNodeId,
                    sourceHandle:
                        typeof edge.sourceHandle === 'string'
                            ? edge.sourceHandle.replace(targetSplit.sourceNodeId, targetSplit.newNodeId)
                            : edge.sourceHandle
                }
            }
            return edge
        })
    }

    // 3. Persist specialist queryLab bindings (outside inputs), updating postgresNodeId if split (including unchanged specialists).
    for (const node of nextNodes) {
        if (!isHarnessSpecialistNode(node)) continue
        const draftBindings = draftBindingsBySpecialist?.[node.id]
        const rewire = splitRewireMap.get(node.id)
        const sourceBindings = Array.isArray(draftBindings)
            ? draftBindings
            : rewire && node?.data?.queryLab?.version === 1 && Array.isArray(node.data.queryLab.bindings)
            ? node.data.queryLab.bindings
            : null
        if (!sourceBindings) continue
        const updatedBindings = sourceBindings.map((b) =>
            rewire && b.postgresNodeId === rewire.sourceNodeId ? { ...b, postgresNodeId: rewire.newNodeId } : { ...b }
        )
        node.data.queryLab = {
            version: 1,
            bindings: updatedBindings
        }
    }

    // 4. Materialize analystRelations and analystDenyAll (omitting analystDenyAll when false/absent per Locked Amendment 2).
    for (const change of plan.changes || []) {
        const pgNode = nodeById.get(change.nodeId)
        if (!pgNode) continue
        pgNode.data.inputs.analystRelations = [...change.after.relations]
        if (change.after.denyAll === true) {
            pgNode.data.inputs.analystDenyAll = true
        } else {
            delete pgNode.data.inputs.analystDenyAll
        }
        if (Array.isArray(change.invalidatePinIds) && change.invalidatePinIds.length > 0) {
            pgNode.data.inputs.pinnedQueries = invalidatePins(pgNode.data.inputs.pinnedQueries, change.invalidatePinIds)
        }
        pgNode.data.queryLabManaged = {
            version: 1,
            ownerBindings: change.ownerBindings || [],
            sourceNodeId:
                change.sourceNodeId || (plan.splits || []).find((s) => s.newNodeId === change.nodeId)?.sourceNodeId || change.nodeId,
            materializedFingerprint:
                change.materializedFingerprint || `local:${change.after.denyAll ? 'deny' : change.after.relations.join(',')}`,
            credentialUpdatedDate: change.credentialUpdatedDate || pgNode.data.queryLabManaged?.credentialUpdatedDate || ''
        }
    }

    const managedNodeIds = new Set((plan.changes || []).map((change) => change.nodeId))
    for (const split of plan.splits || []) {
        if (managedNodeIds.has(split.sourceNodeId)) continue
        const source = nodeById.get(split.sourceNodeId)
        if (source?.data?.queryLabManaged) delete source.data.queryLabManaged
    }

    return { nodes: nextNodes, edges: nextEdges }
}

// Rollback records only Apply-owned fields; the current graph remains the source of all other edits.
const scopeInputFields = ['analystRelations', 'analystDenyAll']
const scopeDataFields = ['queryLabManaged', 'queryLab']
const pinStampFields = ['testedStamp', 'testedAt', 'testedBy', 'needsRetest', 'retestReason']
const sameRollbackValue = (left, right) => {
    if (Object.is(left, right)) return true
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
    if (Array.isArray(left) !== Array.isArray(right)) return false
    const keys = Object.keys(left)
    return (
        keys.length === Object.keys(right).length &&
        keys.every((key) => Object.hasOwn(right, key) && sameRollbackValue(left[key], right[key]))
    )
}
const scopeFields = (node) => ({
    inputs: Object.fromEntries(scopeInputFields.map((key) => [key, node.data?.inputs?.[key]])),
    ...Object.fromEntries(scopeDataFields.map((key) => [key, node.data?.[key]]))
})

export function scopeRollback(beforeNodes = [], beforeEdges = [], after) {
    const rollback = { nodes: {}, pins: {}, addedNodeIds: [], removedEdges: [], addedEdgeIds: [] }
    const beforeById = new Map(beforeNodes.map((node) => [node.id, node]))
    for (const node of after.nodes) {
        const before = beforeById.get(node.id)
        if (!before) {
            rollback.addedNodeIds.push(node.id)
            continue
        }
        const fields = scopeFields(before)
        if (!sameRollbackValue(fields, scopeFields(node))) rollback.nodes[node.id] = fields
        const afterPins = new Map(
            parsePinnedQueries(node.data?.inputs?.pinnedQueries)
                .filter((pin) => pin?.id)
                .map((pin) => [pin.id, pin])
        )
        for (const pin of parsePinnedQueries(before.data?.inputs?.pinnedQueries)) {
            const afterPin = pin?.id && afterPins.get(pin.id)
            if (afterPin && pinStampFields.some((key) => !sameRollbackValue(pin[key], afterPin[key]))) {
                if (!rollback.pins[node.id]) rollback.pins[node.id] = {}
                rollback.pins[node.id][pin.id] = pin
            }
        }
    }
    const beforeEdgeIds = new Set(beforeEdges.map((edge) => edge.id))
    const afterEdgeIds = new Set(after.edges.map((edge) => edge.id))
    rollback.addedEdgeIds = after.edges.filter((edge) => !beforeEdgeIds.has(edge.id)).map((edge) => edge.id)
    rollback.removedEdges = beforeEdges.filter((edge) => !afterEdgeIds.has(edge.id))
    return rollback
}

export function mergeScopeRollback(first, next) {
    if (!first) return next
    if (!next) return first
    const pins = { ...first.pins }
    for (const [nodeId, entries] of Object.entries(next.pins)) pins[nodeId] = { ...entries, ...pins[nodeId] }
    const addedEdgeIds = [...new Set([...first.addedEdgeIds, ...next.addedEdgeIds])]
    const removedEdges = new Map([...first.removedEdges, ...next.removedEdges].map((edge) => [edge.id, edge]))
    // An edge added by an Apply has no saved counterpart to restore, even if a later Apply removes it.
    for (const id of addedEdgeIds) removedEdges.delete(id)
    return {
        nodes: { ...next.nodes, ...first.nodes },
        pins,
        addedNodeIds: [...new Set([...first.addedNodeIds, ...next.addedNodeIds])],
        removedEdges: [...removedEdges.values()],
        addedEdgeIds
    }
}

// Undefined before-values represent absent fields and must be removed, rather than serialized as new keys.
const restoreScopeFields = (target, before, keys) => {
    for (const key of keys) {
        if (before[key] === undefined) delete target[key]
        else target[key] = before[key]
    }
}

export function revertScopeRollback(nodes = [], edges = [], rollback) {
    if (!rollback) return { nodes, edges }
    const addedNodeIds = new Set(rollback.addedNodeIds)
    const nextNodes = nodes
        .filter((node) => !addedNodeIds.has(node.id))
        .map((node) => {
            const before = rollback.nodes[node.id]
            const savedPins = rollback.pins[node.id]
            let data = node.data
            if (before) {
                data = { ...data }
                // Specialist bindings do not require creating an inputs object.
                if (data.inputs || scopeInputFields.some((key) => before.inputs[key] !== undefined)) {
                    const inputs = { ...data.inputs }
                    restoreScopeFields(inputs, before.inputs, scopeInputFields)
                    if (!sameRollbackValue(inputs, data.inputs)) data.inputs = inputs
                }
                restoreScopeFields(data, before, scopeDataFields)
            }
            if (savedPins) {
                const value = data?.inputs?.pinnedQueries
                let changed = false
                const pins = parsePinnedQueries(value).map((pin) => {
                    const beforePin = pin?.id && savedPins[pin.id]
                    if (!beforePin) return pin
                    const appliedPin = { ...beforePin, needsRetest: true, retestReason: 'Relation scope changed' }
                    delete appliedPin.testedStamp
                    delete appliedPin.testedAt
                    delete appliedPin.testedBy
                    // Edited or freshly tested pins belong to the current Canvas and must be kept intact.
                    if (!sameRollbackValue(pin, appliedPin)) return pin
                    const restored = { ...pin }
                    restoreScopeFields(restored, beforePin, pinStampFields)
                    if (sameRollbackValue(pin, restored)) return pin
                    changed = true
                    return restored
                })
                if (changed)
                    data = { ...data, inputs: { ...data.inputs, pinnedQueries: typeof value === 'string' ? JSON.stringify(pins) : pins } }
            }
            return data === node.data ? node : { ...node, data }
        })
    const addedEdgeIds = new Set(rollback.addedEdgeIds)
    const nextEdges = edges.filter((edge) => !addedEdgeIds.has(edge.id) && !addedNodeIds.has(edge.source) && !addedNodeIds.has(edge.target))
    const nodeIds = new Set(nextNodes.map((node) => node.id))
    const edgeIds = new Set(nextEdges.map((edge) => edge.id))
    for (const edge of rollback.removedEdges) {
        if (!edgeIds.has(edge.id) && nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
            nextEdges.push(edge)
            edgeIds.add(edge.id)
        }
    }
    return { nodes: nextNodes, edges: nextEdges }
}

// §6.4 Local "Detach to manual" recovery when Query Lab is Off/hidden.
export function detachManagedPostgresNode(nodes = [], postgresNodeId) {
    return (Array.isArray(nodes) ? nodes : []).map((node) => {
        if (node.id === postgresNodeId && isQueryLabConnection(node)) {
            const nextData = { ...node.data }
            delete nextData.queryLabManaged
            if (nextData.inputs && nextData.inputs.analystDenyAll !== true) {
                const nextInputs = { ...nextData.inputs }
                delete nextInputs.analystDenyAll
                nextData.inputs = nextInputs
            }
            return { ...node, data: nextData }
        }
        if (isHarnessSpecialistNode(node) && node?.data?.queryLab?.version === 1 && Array.isArray(node.data.queryLab.bindings)) {
            const updatedBindings = node.data.queryLab.bindings.map((b) =>
                b.postgresNodeId === postgresNodeId ? { ...b, mode: 'manual' } : b
            )
            return {
                ...node,
                data: {
                    ...node.data,
                    queryLab: {
                        ...node.data.queryLab,
                        bindings: updatedBindings
                    }
                }
            }
        }
        return node
    })
}

// §3.5 Sanitize Query Lab authoring metadata on canvas export (no credential IDs, catalog IDs, suggestion IDs, or timestamps).
export function sanitizeQueryLabForExport(queryLab) {
    if (!queryLab || queryLab.version !== 1 || !Array.isArray(queryLab.bindings)) return undefined
    const bindings = queryLab.bindings
        .filter((b) => b && typeof b.postgresNodeId === 'string' && b.postgresNodeId)
        .map((b) => ({
            id: String(b.id || ''),
            postgresNodeId: b.postgresNodeId,
            mode: b.mode === 'inherit' ? 'inherit' : 'manual',
            relations: Array.isArray(b.relations)
                ? b.relations
                      .filter((r) => r && typeof r.name === 'string' && r.name)
                      .map((r) => ({
                          name: r.name,
                          schema: String(r.schema || ''),
                          relation: String(r.relation || ''),
                          kind: r.kind === 'view' || r.kind === 'materialized_view' ? r.kind : 'table'
                      }))
                : [],
            ...(typeof b.description === 'string' && b.description.trim()
                ? { description: b.description.trim().slice(0, MAX_DESCRIPTION_CHARS) }
                : {})
        }))
    return bindings.length > 0 ? { version: 1, bindings } : undefined
}

export function findUnavailableSelections(selectedRelations = [], catalogRelations = [], catalog = null) {
    if (catalog?.nextCursor) return []
    const catalogSet = new Set((catalogRelations || []).map((r) => r.name))
    return (selectedRelations || []).filter((r) => r && r.name && !catalogSet.has(r.name))
}

export function mergeSuggestionProposals({
    currentRelations = [],
    currentProvenance = [],
    proposedRelations = [],
    mode = 'add',
    suggestionId = '',
    catalogFingerprint = ''
}) {
    const byName = new Map()
    const provByName = new Map()

    if (mode !== 'replace') {
        for (const rel of currentRelations) {
            if (rel?.name) byName.set(rel.name, rel)
        }
        for (const p of currentProvenance) {
            if (p?.name) provByName.set(p.name, p)
        }
    }

    for (const rel of proposedRelations) {
        if (!rel?.name) continue
        byName.set(rel.name, {
            name: rel.name,
            schema: rel.schema,
            relation: rel.relation,
            kind: rel.kind
        })
        provByName.set(rel.name, {
            name: rel.name,
            source: 'assistant',
            ...(suggestionId ? { suggestionId } : {}),
            catalogFingerprint: catalogFingerprint || ''
        })
    }

    const relations = Array.from(byName.values()).sort((a, b) => deterministicCompare(a.name, b.name))
    const provenance = relations.map(
        (r) => provByName.get(r.name) || { name: r.name, source: 'manual', catalogFingerprint: catalogFingerprint || '' }
    )
    return { relations, provenance }
}

// --- PR 1 & PR 2 helpers preserved for sync, pagination-safe removal, and off-page staged refs ---
const clone = (value) => JSON.parse(JSON.stringify(value))

const list = (value) => {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string' || !value.trim()) return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
    }
}

const actionsOfferAnalyst = (value) => list(value).some((action) => action === 'query' || action === 'describe')

const offersAnalyst = (name, inputs) =>
    isRemoteQueryLabTool(name) || (name === 'postgreSQLMCP' && (inputs?.mcpActions === undefined || actionsOfferAnalyst(inputs.mcpActions)))

const parseMaybeJsonList = (value) => {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string' || !value.trim()) return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []
    } catch {
        return []
    }
}

const inlineAnalystConnectionCount = (value, seen = new Set()) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return 0
    seen.add(value)
    if (offersAnalyst(value.nodeName, value.inputs)) return 1
    let total = 0
    for (const [key, child] of Object.entries(value)) {
        if ((key === 'modules' || key === 'mcpServers') && typeof child === 'string') {
            total += inlineAnalystConnectionCount(parseMaybeJsonList(child), seen)
        } else {
            total += inlineAnalystConnectionCount(child, seen)
        }
    }
    return total
}

export const effectiveAnalystConnectionCount = (nodes = [], edges = [], specialistId) => {
    if (!specialistId) return 0
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const upstream = new Map()
    for (const edge of edges) {
        if (!upstream.has(edge.target)) upstream.set(edge.target, [])
        upstream.get(edge.target).push(edge.source)
    }
    const visited = new Set()
    const postgres = new Set()
    let inline = 0
    const visit = (id) => {
        if (visited.has(id)) return
        visited.add(id)
        const node = byId.get(id)
        if (!node) return
        if (offersAnalyst(node.data?.name, node.data?.inputs)) {
            postgres.add(node.id)
        }
        inline += inlineAnalystConnectionCount(node.data?.inputs || {})
        for (const sourceId of upstream.get(id) || []) visit(sourceId)
    }
    visit(specialistId)
    return postgres.size + inline
}

export const queryLabInventory = (nodes = [], edges = []) => {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const connections = nodes.filter(isQueryLabConnection)
    const specialists = nodes.filter((node) => node?.data?.name === 'harnessSpecialist')
    const pairs = edges
        .map((edge) => ({ edge, connection: byId.get(edge.source), specialist: byId.get(edge.target) }))
        .filter(({ connection, specialist }) => isQueryLabConnection(connection) && specialist?.data?.name === 'harnessSpecialist')
    return { connections, specialists, pairs }
}

export const selectedRelationsFor = (specialist, node) => {
    const binding = specialist?.data?.queryLab?.bindings?.find((item) => item?.postgresNodeId === node?.id)
    if (isRemoteQueryLabTool(node?.data?.name) && binding?.mode !== 'inherit') return new Set()
    if (binding) return new Set((binding.relations || []).map((relation) => relation?.name).filter(Boolean))
    return new Set(list(node?.data?.inputs?.analystRelations).filter((name) => typeof name === 'string'))
}

export const toggleRelation = (selected, name, checked) => {
    const next = new Set(selected)
    if (checked) next.add(name)
    else next.delete(name)
    return next
}

export const unavailableSelections = (selected, catalog, relations = []) => {
    if (!catalog || catalog.nextCursor || catalog.complete === false) return []
    const loaded = new Set(relations.map((relation) => relation.name))
    return [...selected].filter((name) => !loaded.has(name))
}

export const removeUnavailableSelections = (selected, unavailable = []) => {
    const next = new Set(selected)
    for (const name of unavailable) next.delete(name)
    return next
}

export const stageSuggestedRelations = (selected, relationNames = []) => {
    const next = new Set(selected)
    for (const name of relationNames) {
        if (typeof name === 'string' && name) next.add(name)
    }
    return next
}

const bindingId = (specialistId, nodeId) => `ql_${specialistId}_${nodeId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 180)

export const stageQueryLabBinding = ({ nodes, edges, specialistId, nodeId, relations, catalogFingerprint }) => {
    const graph = clone({ nodes, edges })
    const specialist = graph.nodes.find((node) => node.id === specialistId && node?.data?.name === 'harnessSpecialist')
    const connection = graph.nodes.find((node) => node.id === nodeId && isQueryLabConnection(node))
    const wired = graph.edges.some((edge) => edge.source === nodeId && edge.target === specialistId)
    if (!specialist || !connection || !wired) throw new Error('Choose a specialist and its directly wired Query Lab connection.')
    const queryLab = specialist.data.queryLab?.version === 1 ? clone(specialist.data.queryLab) : { version: 1, bindings: [] }
    const existing = queryLab.bindings.find((binding) => binding?.postgresNodeId === nodeId)
    const portable = relations.map(({ name, schema, relation, kind }) => ({ name, schema, relation, kind }))
    const nextBinding = {
        ...(existing || {}),
        id: existing?.id || bindingId(specialistId, nodeId),
        postgresNodeId: nodeId,
        mode: 'inherit',
        relations: portable,
        provenance: portable.map((item) => ({ name: item.name, source: 'manual', catalogFingerprint }))
    }
    queryLab.bindings = [...queryLab.bindings.filter((binding) => binding?.postgresNodeId !== nodeId), nextBinding]
    specialist.data.queryLab = queryLab
    return graph
}

export const stageQueryLabBindings = ({ nodes, edges, specialistIds, nodeId, relations, catalogFingerprint }) => {
    const targets = [...new Set((specialistIds || []).filter((id) => typeof id === 'string' && id))]
    if (!targets.length) throw new Error('Choose a specialist and its directly wired Query Lab connection.')
    let graph = { nodes, edges }
    for (const targetId of targets) {
        graph = stageQueryLabBinding({
            nodes: graph.nodes,
            edges: graph.edges,
            specialistId: targetId,
            nodeId,
            relations,
            catalogFingerprint
        })
    }
    return graph
}

const rewriteIdentity = (value, sourceId, targetId) => {
    if (Array.isArray(value)) return value.map((item) => rewriteIdentity(item, sourceId, targetId))
    if (!value || typeof value !== 'object') return typeof value === 'string' ? value.split(sourceId).join(targetId) : value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteIdentity(item, sourceId, targetId)]))
}

const invalidatePins = (value, ids = []) => {
    const pins = list(value)
    if (!ids.length || !pins.length) return value
    const invalid = new Set(ids)
    const next = pins.map((pin) => {
        if (!pin || typeof pin !== 'object' || !invalid.has(pin.id)) return pin
        const changed = { ...pin, needsRetest: true, retestReason: 'Relation scope changed' }
        delete changed.testedStamp
        delete changed.testedAt
        delete changed.testedBy
        return changed
    })
    return typeof value === 'string' ? JSON.stringify(next) : next
}

export const applyQueryLabPlan = (stagedGraph, plan) => {
    if (plan?.blockers?.length) throw new Error('Resolve the preview blockers before applying this mapping.')
    const graph = clone(stagedGraph)
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    for (const split of plan?.splits || []) {
        if (byId.has(split.newNodeId)) continue
        const source = byId.get(split.sourceNodeId)
        if (!source) throw new Error('The previewed connection is no longer available.')
        const copied = clone(source)
        copied.id = split.newNodeId
        copied.data = {
            ...copied.data,
            id: split.newNodeId,
            inputAnchors: rewriteIdentity(copied.data?.inputAnchors, split.sourceNodeId, split.newNodeId),
            outputAnchors: rewriteIdentity(copied.data?.outputAnchors, split.sourceNodeId, split.newNodeId),
            outputs: rewriteIdentity(copied.data?.outputs, split.sourceNodeId, split.newNodeId)
        }
        graph.nodes.push(copied)
        byId.set(copied.id, copied)
        const consumers = new Set(split.consumerSpecialistNodeIds || [])
        graph.edges = graph.edges.map((edge) =>
            edge.source === split.sourceNodeId && consumers.has(edge.target)
                ? {
                      ...edge,
                      source: split.newNodeId,
                      sourceHandle:
                          typeof edge.sourceHandle === 'string'
                              ? edge.sourceHandle.split(split.sourceNodeId).join(split.newNodeId)
                              : edge.sourceHandle
                  }
                : edge
        )
        for (const specialistId of consumers) {
            const specialist = byId.get(specialistId)
            for (const binding of specialist?.data?.queryLab?.bindings || []) {
                if (binding.postgresNodeId === split.sourceNodeId) binding.postgresNodeId = split.newNodeId
            }
        }
    }
    for (const change of plan?.changes || []) {
        const node = byId.get(change.nodeId)
        if (!node) throw new Error('The previewed connection is no longer available.')
        node.data.inputs = { ...(node.data.inputs || {}), analystRelations: [...change.after.relations] }
        if (change.after.denyAll) node.data.inputs.analystDenyAll = true
        else delete node.data.inputs.analystDenyAll
        node.data.inputs.pinnedQueries = invalidatePins(node.data.inputs.pinnedQueries, change.invalidatePinIds)
        node.data.queryLabManaged = {
            version: 1,
            ownerBindings: clone(change.ownerBindings || []),
            sourceNodeId: change.sourceNodeId || node.id,
            materializedFingerprint: change.materializedFingerprint,
            credentialUpdatedDate: change.credentialUpdatedDate
        }
    }
    const managedNodeIds = new Set((plan?.changes || []).map((change) => change.nodeId))
    for (const split of plan?.splits || []) {
        if (managedNodeIds.has(split.sourceNodeId)) continue
        const source = byId.get(split.sourceNodeId)
        if (source?.data?.queryLabManaged) delete source.data.queryLabManaged
    }
    return graph
}

export const commitQueryLabPlan = (stagedGraph, plan, onApply) => {
    const applied = applyQueryLabPlan(stagedGraph, plan)
    onApply(applied)
    return applied
}

export const inheritCatalogNodeIds = (graph) => {
    const needed = new Set()
    for (const item of graph?.nodes || []) {
        if (item?.data?.name !== 'harnessSpecialist') continue
        for (const binding of item?.data?.queryLab?.bindings || []) {
            if (binding?.mode === 'inherit' && typeof binding.postgresNodeId === 'string' && binding.postgresNodeId) {
                needed.add(binding.postgresNodeId)
            }
        }
    }
    return [...needed]
}

export const isCatalogEntryFresh = (entry, now = Date.now()) =>
    Boolean(entry?.catalogId && typeof entry.expiresAt === 'number' && entry.expiresAt > now + 1_000)

export const resolvePreviewCatalogs = async ({ graph, currentByNode = {}, fetchCatalog, now = Date.now() }) => {
    const needed = inheritCatalogNodeIds(graph)
    const nextByNode = { ...currentByNode }
    const nodesById = new Map((graph?.nodes || []).map((item) => [item.id, item]))
    const freshByCredential = new Map()
    const hadCatalogByCredential = new Set()

    for (const [nodeId, entry] of Object.entries(nextByNode)) {
        const credentialId = nodesById.get(nodeId)?.data?.credential
        if (!credentialId) continue
        if (entry?.catalogId) hadCatalogByCredential.add(credentialId)
        if (isCatalogEntryFresh(entry, now) && !freshByCredential.has(credentialId)) {
            freshByCredential.set(credentialId, entry)
        }
    }

    for (const id of needed) {
        const node = nodesById.get(id)
        const credentialId = node?.data?.credential
        if (!credentialId) throw new Error('Load the catalog for every mapped connection before previewing.')
        if (freshByCredential.has(credentialId)) {
            nextByNode[id] = freshByCredential.get(credentialId)
            continue
        }
        const entry = await fetchCatalog({
            nodeId: id,
            credentialId,
            refresh: hadCatalogByCredential.has(credentialId)
        })
        freshByCredential.set(credentialId, entry)
        nextByNode[id] = entry
    }

    return {
        nextByNode,
        catalogs: needed.map((id) => ({ nodeId: id, catalogId: nextByNode[id].catalogId }))
    }
}

export function mergeStagedRelationRefs(current, catalogFingerprint, suggestionItems, relationNames) {
    const base =
        current && current.fingerprint === catalogFingerprint && current.byName && typeof current.byName === 'object'
            ? { ...current.byName }
            : {}
    const wanted = new Set(Array.isArray(relationNames) ? relationNames : [])
    for (const item of Array.isArray(suggestionItems) ? suggestionItems : []) {
        const rel = item?.relation
        if (rel?.name && wanted.has(rel.name)) {
            base[rel.name] = rel
        }
    }
    return { fingerprint: catalogFingerprint || null, byName: base }
}

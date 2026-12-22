// Pure frontend model, gating, scope-plan preview, and fingerprint-safe helpers for Query Lab (Beta).
// No React, DOM, network, or secret dependencies.

export const QUERY_LAB_BETA_LABEL = 'Beta'
export const MAX_QUESTION_CHARS = 2000
export const MAX_DESCRIPTION_CHARS = 500
export const ONE_CONNECTION_BETA_NOTICE =
    'Query Lab Beta supports one PostgreSQL analyst connection per specialist. Use separate specialists for separate databases.'

export const RELATION_KIND_LABELS = Object.freeze({
    table: 'Table',
    view: 'View',
    materialized_view: 'Materialized View'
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
    return flowType === 'HARNESS' && settings?.version === 1 && settings.enabled === true && structurallyCompleteLlm(settings.llm)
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

export function isHarnessSpecialistNode(node) {
    return node?.data?.name === 'harnessSpecialist'
}

export function getNodeCredentialId(node) {
    const direct = typeof node?.data?.credential === 'string' ? node.data.credential.trim() : ''
    if (direct) return direct
    const inputCred = typeof node?.data?.inputs?.credential === 'string' ? node.data.inputs.credential.trim() : ''
    return inputCred
}

export function listHarnessPostgresNodes(nodes = []) {
    return (Array.isArray(nodes) ? nodes : []).filter(isPostgresMcpNode).map((node) => {
        const inputs = node?.data?.inputs || {}
        const pinnedQueries = parsePinnedQueries(inputs.pinnedQueries)
        return {
            nodeId: node.id,
            label: node?.data?.label || 'PostgreSQL (MCP)',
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
    const pgIds = new Set((Array.isArray(nodes) ? nodes : []).filter(isPostgresMcpNode).map((n) => n.id))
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
    for (const sp of specialists) {
        const wired = findWiredPostgresNodeIds(sp.id, nodes, edges)
        for (const pgId of wired) {
            if (!consumersByPg.has(pgId)) consumersByPg.set(pgId, [])
            consumersByPg.get(pgId).push(sp.id)
        }
    }

    return specialists.map((sp) => {
        const wiredPostgresIds = findWiredPostgresNodeIds(sp.id, nodes, edges)
        const storedBindings = getSpecialistBindings(sp)
        const activeBindings = Array.isArray(draftBindingsBySpecialist?.[sp.id]) ? draftBindingsBySpecialist[sp.id] : storedBindings
        const primaryPgId = wiredPostgresIds[0] || activeBindings[0]?.postgresNodeId || null
        const primaryPg = primaryPgId ? pgMap.get(primaryPgId) || null : null
        const primaryBinding = activeBindings.find((b) => b.postgresNodeId === primaryPgId) || activeBindings[0] || null
        const selectedNames = Array.isArray(primaryBinding?.relations) ? primaryBinding.relations.map((r) => r.name) : []

        let status = 'manual'
        if (wiredPostgresIds.length > 1) {
            status = 'multiple-connections'
        } else if (!primaryPg) {
            status = 'missing-connection'
        } else if (!primaryBinding || primaryBinding.mode === 'manual') {
            status = 'manual'
        } else {
            const consumers = consumersByPg.get(primaryPg.nodeId) || []
            const isShared = consumers.length > 1
            const expectedDenyAll = selectedNames.length === 0
            const synced = areRelationSetsEqual(selectedNames, primaryPg.analystRelations) && expectedDenyAll === primaryPg.analystDenyAll

            if (isShared && !synced) {
                status = 'split-required'
            } else if (!synced) {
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
            mappedCount: primaryBinding?.mode === 'inherit' ? selectedNames.length : primaryPg?.analystRelations?.length || 0,
            isUnrestrictedManual: Boolean(
                primaryPg &&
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

    const consumersByPg = new Map()
    for (const sp of specialistNodes) {
        const wired = findWiredPostgresNodeIds(sp.id, nodes, edges)
        if (wired.length > 1) {
            blockers.push({
                code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS',
                status: 422,
                nodeId: sp.id,
                message: ONE_CONNECTION_BETA_NOTICE
            })
            continue
        }
        if (wired.length === 1) {
            const pgId = wired[0]
            if (!consumersByPg.has(pgId)) consumersByPg.set(pgId, [])
            const storedBindings = getSpecialistBindings(sp)
            const activeBindings = Array.isArray(draftBindingsBySpecialist?.[sp.id]) ? draftBindingsBySpecialist[sp.id] : storedBindings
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
                label: `${sourceNode.data.label || 'PostgreSQL (MCP)'} (Scoped)`,
                inputs: clonedInputs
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

    // 3. Persist specialist queryLab bindings (outside inputs), updating postgresNodeId if split.
    for (const node of nextNodes) {
        if (!isHarnessSpecialistNode(node)) continue
        const draftBindings = draftBindingsBySpecialist?.[node.id]
        if (!Array.isArray(draftBindings)) continue
        const rewire = splitRewireMap.get(node.id)
        const updatedBindings = draftBindings.map((b) =>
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
        pgNode.data.queryLabManaged = {
            version: 1,
            ownerBindings: change.ownerBindings || [],
            sourceNodeId: (plan.splits || []).find((s) => s.newNodeId === change.nodeId)?.sourceNodeId || change.nodeId,
            materializedFingerprint: `local:${change.after.denyAll ? 'deny' : change.after.relations.join(',')}`,
            credentialUpdatedDate: pgNode.data.queryLabManaged?.credentialUpdatedDate || ''
        }
    }

    return { nodes: nextNodes, edges: nextEdges }
}

// §6.4 Local "Detach to manual" recovery when Query Lab is Off/hidden.
export function detachManagedPostgresNode(nodes = [], postgresNodeId) {
    return (Array.isArray(nodes) ? nodes : []).map((node) => {
        if (node.id === postgresNodeId && isPostgresMcpNode(node)) {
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

export function findUnavailableSelections(selectedRelations = [], catalogRelations = []) {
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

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
    if (value.nodeName === 'postgreSQLMCP' && actionsOfferAnalyst(value?.inputs?.mcpActions)) return 1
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
        if (node?.data?.name === 'postgreSQLMCP' && actionsOfferAnalyst(node.data?.inputs?.mcpActions)) {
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
    const connections = nodes.filter((node) => node?.data?.name === 'postgreSQLMCP')
    const specialists = nodes.filter((node) => node?.data?.name === 'harnessSpecialist')
    const pairs = edges
        .map((edge) => ({ edge, connection: byId.get(edge.source), specialist: byId.get(edge.target) }))
        .filter(
            ({ connection, specialist }) => connection?.data?.name === 'postgreSQLMCP' && specialist?.data?.name === 'harnessSpecialist'
        )
    return { connections, specialists, pairs }
}

export const selectedRelationsFor = (specialist, node) => {
    const binding = specialist?.data?.queryLab?.bindings?.find((item) => item?.postgresNodeId === node?.id)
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
    const connection = graph.nodes.find((node) => node.id === nodeId && node?.data?.name === 'postgreSQLMCP')
    const wired = graph.edges.some((edge) => edge.source === nodeId && edge.target === specialistId)
    if (!specialist || !connection || !wired) throw new Error('Choose a directly connected specialist and PostgreSQL node.')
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
    if (!targets.length) throw new Error('Choose a directly connected specialist and PostgreSQL node.')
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
        if (!source) throw new Error('The previewed PostgreSQL node is no longer available.')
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
        if (!node) throw new Error('The previewed PostgreSQL node is no longer available.')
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
        if (!credentialId) throw new Error('Load the PostgreSQL catalog for every mapped connection before previewing.')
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

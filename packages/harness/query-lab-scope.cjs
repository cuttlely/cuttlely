'use strict'

const crypto = require('node:crypto')

const MULTIPLE_CODE = 'QL_MULTIPLE_POSTGRES_CONNECTIONS'
const MULTIPLE_MESSAGE = 'Query Lab supports one analyst connection per specialist. Use separate specialists for separate connections.'
const PINS_CODE = 'SHARED_NODE_HAS_PINS'
const PINS_MESSAGE = 'Split by scope is unavailable while the shared PostgreSQL node has saved queries. Review those queries first.'

class QueryLabScopeError extends Error {
    constructor(code, message, statusCode = 409, details) {
        super(message)
        this.name = 'QueryLabScopeError'
        this.code = code
        this.statusCode = statusCode
        if (details !== undefined) this.details = details
    }
}

function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
    if (value && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
            .join(',')}}`
    }
    return JSON.stringify(value == null ? null : value)
}

function digest(value) {
    return crypto.createHash('sha256').update(stableStringify(value)).digest('hex')
}

function parseCanvas(canvas) {
    const value = typeof canvas === 'string' ? JSON.parse(canvas) : canvas
    if (!value || typeof value !== 'object' || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
        throw new QueryLabScopeError('QL_INVALID_MAPPING', 'The harness canvas is not valid.', 422)
    }
    return value
}

function clone(value) {
    return JSON.parse(JSON.stringify(value))
}

function parseList(value) {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string' || !value.trim()) return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return value.split(',')
    }
}

function uniqueNames(value) {
    const seen = new Set()
    const out = []
    for (const item of parseList(value)) {
        const name = typeof item === 'string' ? item.trim() : ''
        if (!name || seen.has(name)) continue
        seen.add(name)
        out.push(name)
    }
    return out
}

function canonicalNames(binding) {
    const seen = new Set()
    const out = []
    for (const relation of Array.isArray(binding?.relations) ? binding.relations : []) {
        const name = typeof relation === 'string' ? relation : relation?.name
        if (typeof name !== 'string' || !name.trim() || seen.has(name)) continue
        seen.add(name)
        out.push(name)
    }
    return out.sort()
}

function actionsOfferAnalyst(value) {
    const actions = parseList(value)
    return actions.some((action) => action === 'query' || action === 'describe')
}

function inlineBindings(value) {
    if (Array.isArray(value)) return value
    if (value && typeof value === 'object') return [value]
    if (typeof value !== 'string' || !value.trim()) return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []
    } catch {
        return []
    }
}

function isRemoteQueryLabTool(name) {
    return name === 'snowflakeQueryLab' || name === 'salesforceQueryLab' || name === 'bigqueryQueryLab' || name === 'databricksQueryLab'
}

function isQueryLabConnection(node) {
    return node?.data?.name === 'postgreSQLMCP' || isRemoteQueryLabTool(node?.data?.name)
}

function offersAnalyst(name, inputs) {
    if (isRemoteQueryLabTool(name)) return true
    return name === 'postgreSQLMCP' && (inputs?.mcpActions === undefined || actionsOfferAnalyst(inputs.mcpActions))
}

function bindingsOf(specialist) {
    const ql = specialist?.data?.queryLab
    return ql?.version === 1 && Array.isArray(ql.bindings) ? ql.bindings : []
}

function graphIndex(canvas) {
    const nodes = canvas.nodes || []
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const consumers = new Map()
    const upstream = new Map()
    for (const edge of canvas.edges || []) {
        const source = byId.get(edge.source)
        const target = byId.get(edge.target)
        if (!upstream.has(edge.target)) upstream.set(edge.target, [])
        upstream.get(edge.target).push(edge.source)
        if (!isQueryLabConnection(source)) continue
        if (!consumers.has(source.id)) consumers.set(source.id, [])
        consumers.get(source.id).push({ specialist: target?.data?.name === 'harnessSpecialist' ? target : null, edge })
    }
    return { byId, consumers, upstream, edges: canvas.edges || [] }
}

function hasPins(node) {
    const entries = parseList(node?.data?.inputs?.pinnedQueries)
    return entries.some((entry) => entry && typeof entry === 'object')
}

function isManagedCanvas(canvas) {
    return (canvas.nodes || []).some((node) => node?.data?.queryLab?.version === 1 || node?.data?.queryLabManaged?.version === 1)
}

function parseMaybeJsonList(value) {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string' || !value.trim()) return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []
    } catch {
        return []
    }
}

function inlineAnalystConnectionCount(value, seen = new Set()) {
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

function analystConnectionCount(specialist, index) {
    const visited = new Set()
    const connections = new Set()
    let inline = 0
    const visit = (nodeId) => {
        if (visited.has(nodeId)) return
        visited.add(nodeId)
        const node = index.byId.get(nodeId)
        if (!node) return
        if (offersAnalyst(node.data?.name, node.data?.inputs)) connections.add(node.id)
        inline += inlineAnalystConnectionCount(node.data?.inputs || {})
        for (const sourceId of index.upstream.get(nodeId) || []) visit(sourceId)
    }
    visit(specialist.id)
    return connections.size + inline
}

function managedSpecialistIds(canvas) {
    const index = graphIndex(canvas)
    const ids = new Set()
    for (const specialist of canvas.nodes.filter((node) => node?.data?.name === 'harnessSpecialist')) {
        const mapped = bindingsOf(specialist)
        const managedIncoming = [...index.consumers.values()]
            .flat()
            .some(
                (item) =>
                    item.specialist?.id === specialist.id &&
                    item.edge &&
                    index.byId.get(item.edge.source)?.data?.queryLabManaged?.version === 1
            )
        if (mapped.length || managedIncoming) ids.add(specialist.id)
    }
    return ids
}

function cardinalityBlockers(canvas, carriedManagedIds) {
    const managedIds = carriedManagedIds || managedSpecialistIds(canvas)
    if (!managedIds.size) return []
    const index = graphIndex(canvas)
    const blockers = []
    for (const specialist of canvas.nodes.filter((node) => node?.data?.name === 'harnessSpecialist')) {
        if (!managedIds.has(specialist.id)) continue
        const mapped = bindingsOf(specialist)
        const mappedNodeIds = new Set(mapped.filter((binding) => binding?.mode === 'inherit').map((binding) => binding.postgresNodeId))
        if (mappedNodeIds.size > 1 || analystConnectionCount(specialist, index) > 1) {
            blockers.push({ code: MULTIPLE_CODE, nodeId: specialist.id })
        }
    }
    return blockers
}

function assertQueryLabConnectionCardinality(canvas) {
    const parsed = parseCanvas(canvas)
    const blockers = cardinalityBlockers(parsed)
    if (blockers.length) throw new QueryLabScopeError(MULTIPLE_CODE, MULTIPLE_MESSAGE, 422, blockers)
    return true
}

function scopeTuple(node, binding) {
    const relations = canonicalNames(binding)
    return {
        credential: typeof node?.data?.credential === 'string' ? node.data.credential : '',
        relations,
        denyAll: relations.length === 0
    }
}

function dependencyFingerprint(canvas) {
    return digest({
        nodes: canvas.nodes.map((node) => ({
            id: node.id,
            name: node?.data?.name,
            credential: node?.data?.credential,
            inputs: node?.data?.inputs,
            queryLab: node?.data?.queryLab,
            queryLabManaged: node?.data?.queryLabManaged
        })),
        edges: canvas.edges.map((edge) => ({
            source: edge.source,
            target: edge.target,
            sourceHandle: edge.sourceHandle,
            targetHandle: edge.targetHandle
        }))
    })
}

function splitId(sourceNodeId, tuple, specialistIds) {
    return `${sourceNodeId}_ql_${digest({ tuple, specialistIds: [...specialistIds].sort() }).slice(0, 10)}`
}

function availableSplitId(index, sourceNodeId, tuple, specialistIds) {
    const base = splitId(sourceNodeId, tuple, specialistIds)
    if (!index.byId.has(base)) return base
    let suffix = 2
    while (index.byId.has(`${base}_${suffix}`)) suffix += 1
    return `${base}_${suffix}`
}

function planQueryLabScopes(canvas, inputRevision) {
    const parsed = parseCanvas(canvas)
    const index = graphIndex(parsed)
    const blockers = cardinalityBlockers(parsed)
    const changes = []
    const splits = []

    for (const [nodeId, consumers] of index.consumers.entries()) {
        const node = index.byId.get(nodeId)
        const managed = []
        const unmanaged = []
        for (const item of consumers) {
            if (!item.specialist) {
                unmanaged.push(item)
                continue
            }
            const inherited = bindingsOf(item.specialist).filter(
                (binding) => binding?.mode === 'inherit' && binding.postgresNodeId === nodeId
            )
            if (inherited.length === 1) managed.push({ ...item, binding: inherited[0], tuple: scopeTuple(node, inherited[0]) })
            else unmanaged.push(item)
        }
        if (!managed.length) continue
        const groups = new Map()
        for (const item of managed) {
            const key = stableStringify(item.tuple)
            if (!groups.has(key)) groups.set(key, { tuple: item.tuple, items: [] })
            groups.get(key).items.push(item)
        }
        const requiresSplit = unmanaged.length > 0 || groups.size > 1
        if (requiresSplit && hasPins(node)) {
            blockers.push({ code: PINS_CODE, nodeId })
            continue
        }
        const beforeRelations = uniqueNames(node?.data?.inputs?.analystRelations)
        const beforeDenyAll = node?.data?.inputs?.analystDenyAll === true
        let keepOriginal = unmanaged.length === 0
        for (const group of groups.values()) {
            const specialistIds = group.items.map((item) => item.specialist.id).sort()
            const targetId = keepOriginal ? nodeId : availableSplitId(index, nodeId, group.tuple, specialistIds)
            if (targetId !== nodeId) {
                splits.push({
                    sourceNodeId: nodeId,
                    newNodeId: targetId,
                    consumerSpecialistNodeIds: specialistIds,
                    reason: unmanaged.length ? 'unmanaged-consumer' : 'different-scopes'
                })
            }
            changes.push({
                nodeId: targetId,
                sourceNodeId: nodeId,
                before: { relations: targetId === nodeId ? beforeRelations : beforeRelations, denyAll: beforeDenyAll },
                after: { relations: group.tuple.relations, denyAll: group.tuple.denyAll },
                ownerBindings: group.items.map((item) => ({ specialistNodeId: item.specialist.id, bindingId: item.binding.id })),
                invalidatePinIds:
                    stableStringify([...beforeRelations].sort()) === stableStringify(group.tuple.relations) &&
                    beforeDenyAll === group.tuple.denyAll
                        ? []
                        : parseList(node?.data?.inputs?.pinnedQueries)
                              .map((pin) => pin?.id)
                              .filter((id) => typeof id === 'string')
            })
            keepOriginal = false
        }
    }

    return {
        inputRevision,
        dependencyFingerprint: dependencyFingerprint(parsed),
        changes,
        splits,
        blockers
    }
}

function managedFingerprint(node, change) {
    return digest({
        version: 1,
        credentialId: node?.data?.credential || '',
        credentialUpdatedDate: change.credentialUpdatedDate || node?.data?.queryLabManaged?.credentialUpdatedDate || '',
        analystRelations: change.after.relations,
        analystDenyAll: change.after.denyAll
    })
}

// Use the same materialized scope reviewed in the catalog preview. This detects drift,
// while graph ownership and the server's workspace credential check enforce access.
function hasManagedRemoteScope(binding) {
    const scope = binding?.queryLabScope
    const relations = binding?.inputs?.analystRelations
    if (
        scope?.version !== 1 ||
        !Array.isArray(relations) ||
        !relations.length ||
        relations.some((name) => typeof name !== 'string' || !name.trim()) ||
        binding.inputs.analystDenyAll === true ||
        binding.nodeData ||
        Object.keys(binding.upstream || {}).length
    )
        return false
    const fingerprint = managedFingerprint(
        { data: { credential: binding.credential } },
        { credentialUpdatedDate: scope.credentialUpdatedDate, after: { relations, denyAll: false } }
    )
    return scope.materializedFingerprint === fingerprint
}

function invalidatePins(value, ids) {
    const parsed = parseList(value)
    if (!ids.length || !parsed.length) return value
    const selected = new Set(ids)
    const updated = parsed.map((pin) => {
        if (!pin || typeof pin !== 'object' || !selected.has(pin.id)) return pin
        const next = { ...pin, needsRetest: true, retestReason: 'Relation scope changed' }
        delete next.testedStamp
        delete next.testedAt
        delete next.testedBy
        return next
    })
    return typeof value === 'string' ? JSON.stringify(updated) : updated
}

function rewriteIdentity(value, sourceId, targetId) {
    if (Array.isArray(value)) return value.map((item) => rewriteIdentity(item, sourceId, targetId))
    if (!value || typeof value !== 'object') return typeof value === 'string' ? value.replaceAll(sourceId, targetId) : value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteIdentity(item, sourceId, targetId)]))
}

function applyQueryLabScopePlan(canvas, reviewedPlan) {
    const parsed = parseCanvas(canvas)
    if (!reviewedPlan || reviewedPlan.dependencyFingerprint !== dependencyFingerprint(parsed)) {
        throw new QueryLabScopeError('QL_GRAPH_CHANGED', 'The harness changed after this scope preview. Preview it again.', 409)
    }
    if (Array.isArray(reviewedPlan.blockers) && reviewedPlan.blockers.length) {
        const first = reviewedPlan.blockers[0]
        if (first.code === MULTIPLE_CODE) throw new QueryLabScopeError(MULTIPLE_CODE, MULTIPLE_MESSAGE, 422, reviewedPlan.blockers)
        if (first.code === PINS_CODE) throw new QueryLabScopeError(PINS_CODE, PINS_MESSAGE, 409, reviewedPlan.blockers)
        throw new QueryLabScopeError(first.code || 'QL_SYNC_REQUIRED', 'The scope preview has unresolved blockers.', 409)
    }
    const next = clone(parsed)
    const byId = new Map(next.nodes.map((node) => [node.id, node]))
    for (const split of reviewedPlan.splits || []) {
        if (byId.has(split.newNodeId)) continue
        const source = byId.get(split.sourceNodeId)
        if (!source) throw new QueryLabScopeError('QL_GRAPH_CHANGED', 'A connection from this preview is no longer present.', 409)
        const copied = clone(source)
        copied.id = split.newNodeId
        copied.data = {
            ...copied.data,
            id: split.newNodeId,
            inputAnchors: rewriteIdentity(copied.data?.inputAnchors, split.sourceNodeId, split.newNodeId),
            outputAnchors: rewriteIdentity(copied.data?.outputAnchors, split.sourceNodeId, split.newNodeId),
            outputs: rewriteIdentity(copied.data?.outputs, split.sourceNodeId, split.newNodeId)
        }
        next.nodes.push(copied)
        byId.set(copied.id, copied)
        const consumers = new Set(split.consumerSpecialistNodeIds)
        next.edges = next.edges.map((edge) => {
            if (edge.source !== split.sourceNodeId || !consumers.has(edge.target)) return edge
            const sourceHandle =
                typeof edge.sourceHandle === 'string' ? edge.sourceHandle.replace(split.sourceNodeId, split.newNodeId) : edge.sourceHandle
            return { ...edge, source: split.newNodeId, sourceHandle }
        })
        for (const specialistId of consumers) {
            const specialist = byId.get(specialistId)
            for (const binding of bindingsOf(specialist))
                if (binding.postgresNodeId === split.sourceNodeId) binding.postgresNodeId = split.newNodeId
        }
    }
    for (const change of reviewedPlan.changes || []) {
        const node = byId.get(change.nodeId)
        if (!node) throw new QueryLabScopeError('QL_GRAPH_CHANGED', 'A connection from this preview is no longer present.', 409)
        node.data.inputs = { ...(node.data.inputs || {}), analystRelations: [...change.after.relations] }
        if (change.after.denyAll) node.data.inputs.analystDenyAll = true
        else delete node.data.inputs.analystDenyAll
        if (change.invalidatePinIds?.length) {
            node.data.inputs.pinnedQueries = invalidatePins(node.data.inputs.pinnedQueries, change.invalidatePinIds)
        }
        const source = byId.get(change.sourceNodeId) || node
        node.data.queryLabManaged = {
            version: 1,
            ownerBindings: clone(change.ownerBindings || []),
            sourceNodeId: change.sourceNodeId || node.id,
            materializedFingerprint: managedFingerprint(node, change),
            credentialUpdatedDate: change.credentialUpdatedDate || source?.data?.queryLabManaged?.credentialUpdatedDate || ''
        }
    }
    const managedNodeIds = new Set((reviewedPlan.changes || []).map((change) => change.nodeId))
    for (const split of reviewedPlan.splits || []) {
        if (managedNodeIds.has(split.sourceNodeId)) continue
        const source = byId.get(split.sourceNodeId)
        if (source?.data?.queryLabManaged) delete source.data.queryLabManaged
    }
    assertQueryLabScopeNormalForm(next)
    return next
}

function assertQueryLabScopeNormalForm(canvas, options = {}) {
    const allowUnverifiedInherit = options.allowUnverifiedInherit === true
    const parsed = parseCanvas(canvas)
    assertQueryLabConnectionCardinality(parsed)
    if (!isManagedCanvas(parsed)) return true
    const index = graphIndex(parsed)
    for (const specialist of parsed.nodes.filter((node) => node?.data?.name === 'harnessSpecialist')) {
        for (const binding of bindingsOf(specialist)) {
            if (binding?.mode !== 'inherit') continue
            const node = index.byId.get(binding.postgresNodeId)
            const wired = (index.consumers.get(binding.postgresNodeId) || []).some((item) => item.specialist?.id === specialist.id)
            if (!isQueryLabConnection(node) || !wired) {
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab scope is not wired to its specialist.', 409)
            }
            const expected = canonicalNames(binding)
            const actual = uniqueNames(node.data?.inputs?.analystRelations).sort()
            const denyAll = node.data?.inputs?.analystDenyAll === true
            if (stableStringify(expected) !== stableStringify(actual) || denyAll !== (expected.length === 0)) {
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab scope needs to be applied again.', 409)
            }
            const managed = node.data?.queryLabManaged
            if (!managed || managed.version !== 1) {
                // Portable inherit intent without ownership is allowed in drafts; Apply rebuilds ownership before Live.
                if (allowUnverifiedInherit) continue
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab scope has incomplete ownership metadata.', 409)
            }
            const owners = managed.ownerBindings
            if (
                !Array.isArray(owners) ||
                !owners.some((owner) => owner.specialistNodeId === specialist.id && owner.bindingId === binding.id)
            ) {
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab scope has incomplete ownership metadata.', 409)
            }
        }
    }
    for (const [nodeId, consumers] of index.consumers) {
        const node = index.byId.get(nodeId)
        if (node?.data?.queryLabManaged?.version !== 1) continue
        const tuples = []
        for (const item of consumers) {
            if (!item.specialist)
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab connection has an unreviewed consumer.', 409)
            const inherited = bindingsOf(item.specialist).filter(
                (binding) => binding.mode === 'inherit' && binding.postgresNodeId === nodeId
            )
            if (inherited.length !== 1)
                throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A managed Query Lab connection has an unreviewed consumer.', 409)
            tuples.push(stableStringify(scopeTuple(node, inherited[0])))
        }
        if (new Set(tuples).size > 1)
            throw new QueryLabScopeError('QL_SYNC_REQUIRED', 'A shared Query Lab connection has different specialist scopes.', 409)
    }
    return true
}

function assertQueryLabTransition(previousCanvas, nextCanvas, options = {}) {
    const previous = parseCanvas(previousCanvas)
    const next = parseCanvas(nextCanvas)
    const carried = managedSpecialistIds(previous)
    for (const id of managedSpecialistIds(next)) carried.add(id)
    const blockers = cardinalityBlockers(next, carried)
    if (blockers.length) throw new QueryLabScopeError(MULTIPLE_CODE, MULTIPLE_MESSAGE, 422, blockers)
    const previousIndex = graphIndex(previous)
    const nextIndex = graphIndex(next)
    for (const previousSpecialist of previous.nodes.filter((node) => node?.data?.name === 'harnessSpecialist')) {
        const nextSpecialist = nextIndex.byId.get(previousSpecialist.id)
        if (!nextSpecialist) continue
        for (const binding of bindingsOf(previousSpecialist).filter((item) => item?.mode === 'inherit')) {
            const nextBinding = bindingsOf(nextSpecialist).find((item) => item?.id === binding.id)
            if (nextBinding?.mode === 'inherit') continue
            const previousNode = previousIndex.byId.get(binding.postgresNodeId)
            const nextNode = nextIndex.byId.get(binding.postgresNodeId)
            const explicitlyDetached =
                nextBinding?.mode === 'manual' &&
                isQueryLabConnection(nextNode) &&
                stableStringify(uniqueNames(previousNode?.data?.inputs?.analystRelations).sort()) ===
                    stableStringify(uniqueNames(nextNode?.data?.inputs?.analystRelations).sort()) &&
                (previousNode?.data?.inputs?.analystDenyAll === true) === (nextNode?.data?.inputs?.analystDenyAll === true)
            if (!explicitlyDetached) {
                throw new QueryLabScopeError(
                    'QL_MANAGED_SCOPE_REMOVED',
                    'A managed Query Lab scope must be explicitly detached before its ownership metadata is removed.',
                    409
                )
            }
        }
    }
    if (isManagedCanvas(next)) assertQueryLabScopeNormalForm(next, options)
    return true
}

module.exports = {
    isRemoteQueryLabTool,
    hasManagedRemoteScope,
    MULTIPLE_CODE,
    MULTIPLE_MESSAGE,
    PINS_CODE,
    PINS_MESSAGE,
    QueryLabScopeError,
    planQueryLabScopes,
    applyQueryLabScopePlan,
    assertQueryLabScopeNormalForm,
    assertQueryLabConnectionCardinality,
    assertQueryLabTransition
}

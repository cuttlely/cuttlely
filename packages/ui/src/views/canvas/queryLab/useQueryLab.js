import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import queryLabApi, { normalizeQueryLabError } from '@/api/queryLab'
import {
    buildLocalScopePlan,
    mergeStagedRelationRefs,
    resolvePreviewCatalogs,
    deterministicCompare,
    getSpecialistBindings,
    listHarnessPostgresNodes,
    listHarnessSpecialists,
    mergeSuggestionProposals
} from './model'

function parseManualRelation(name, catalogRelations = []) {
    const found = (catalogRelations || []).find((r) => r && r.name === name)
    if (found) {
        return { name: found.name, schema: found.schema, relation: found.relation, kind: found.kind }
    }
    const raw = String(name || '').trim()
    const parts = raw.split('.')
    const unquote = (s) => s.replace(/^"|"$/g, '')
    if (parts.length >= 2) {
        return { name: raw, schema: unquote(parts[0]), relation: unquote(parts.slice(1).join('.')), kind: 'table' }
    }
    return { name: raw, schema: 'public', relation: unquote(raw), kind: 'table' }
}

function manualRelationsFromPostgresNode(pgNode, catalog) {
    if (pgNode?.requiresManagedScope) return []
    const names = Array.isArray(pgNode?.analystRelations) ? pgNode.analystRelations : []
    if (names.length === 0) return []
    const catalogRelations = Array.isArray(catalog?.relations) ? catalog.relations : []
    return names.map((name) => parseManualRelation(name, catalogRelations))
}

function makeBindingId(specialistNodeId, postgresNodeId) {
    return `qlb-${specialistNodeId}-${postgresNodeId}`
}

export default function useQueryLab({
    chatflowId,
    configRevision,
    nodes = [],
    edges = [],
    draftStatus = null,
    chatflowUpdatedDate = '',
    editorRevision: externalEditorRevision = 0,
    initialFocusNodeId = null,
    focusRequestId = 0,
    visible = true,
    isDirty = false,
    saveBusy = false
}) {
    const [selectedSpecialistId, setSelectedSpecialistId] = useState(null)
    const [selectedPostgresNodeId, setSelectedPostgresNodeId] = useState(null)
    const [inspectedRelationName, setInspectedRelationName] = useState(null)

    // Local draft bindings keyed by specialistNodeId; checkpoint holds last-applied state for Discard selection edits.
    const [draftBindings, setDraftBindings] = useState({})
    const [checkpointBindings, setCheckpointBindings] = useState({})
    const [appliedNeedsSave, setAppliedNeedsSave] = useState(false)
    const [saveRevision, setSaveRevision] = useState(0)
    const [editorRevision, setEditorRevision] = useState(1)

    // Server catalog & relation detail caches keyed by nodeId:credentialId
    const [catalogByKey, setCatalogByKey] = useState({})
    const [catalogLoading, setCatalogLoading] = useState(false)
    const [catalogError, setCatalogError] = useState(null)

    const [detailByName, setDetailByName] = useState({})
    const [detailLoading, setDetailLoading] = useState(false)
    const [detailError, setDetailError] = useState(null)

    // Suggestions state
    const [suggestionResult, setSuggestionResult] = useState(null)
    const [suggestionLoading, setSuggestionLoading] = useState(false)
    const [suggestionError, setSuggestionError] = useState(null)
    const [suggestionStale, setSuggestionStale] = useState(false)

    // Server preview-sync metadata (merges with local plan)
    const [serverPlan, setServerPlan] = useState(null)
    const [syncPreviewMeta, setSyncPreviewMeta] = useState(null)

    const catalogAbortRef = useRef(null)
    const detailAbortRef = useRef(null)
    const suggestAbortRef = useRef(null)
    const previewAbortRef = useRef(null)
    const mountedRef = useRef(true)
    const [previewLoading, setPreviewLoading] = useState(false)
    const [previewError, setPreviewError] = useState(null)
    const [suggestCooldownSeconds, setSuggestCooldownSeconds] = useState(0)
    const [stagedSuggestedRefs, setStagedSuggestedRefs] = useState({ fingerprint: null, byName: {} })
    const activeScopeKeyRef = useRef('')

    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            catalogAbortRef.current?.abort()
            detailAbortRef.current?.abort()
            suggestAbortRef.current?.abort()
            previewAbortRef.current?.abort()
        }
    }, [])

    const cooldownActive = suggestCooldownSeconds > 0
    useEffect(() => {
        if (!cooldownActive) return undefined
        const timer = setInterval(() => {
            setSuggestCooldownSeconds((current) => (current <= 1 ? 0 : current - 1))
        }, 1000)
        return () => clearInterval(timer)
    }, [cooldownActive])

    // Canvas edits can mutate node data in place, so editorRevision also invalidates derived inventory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const postgresNodes = useMemo(() => listHarnessPostgresNodes(nodes), [nodes, externalEditorRevision])

    // eslint-disable-next-line react-hooks/exhaustive-deps
    const specialists = useMemo(
        () => listHarnessSpecialists(nodes, edges, draftBindings),
        [nodes, edges, draftBindings, externalEditorRevision]
    )

    // "Edit in Query Lab" selects the specialist that owns the requested connection (wiring or binding).
    const focusOwnerSpecialistId = useMemo(() => {
        if (!initialFocusNodeId || !postgresNodes.some((n) => n.nodeId === initialFocusNodeId)) return null
        const owner = specialists.find(
            (s) =>
                (Array.isArray(s.wiredPostgresIds) && s.wiredPostgresIds.includes(initialFocusNodeId)) ||
                s.primaryPostgresNodeId === initialFocusNodeId
        )
        return owner?.nodeId || null
    }, [initialFocusNodeId, postgresNodes, specialists])
    const appliedFocusRef = useRef(null)
    useEffect(() => {
        const focusKey = initialFocusNodeId ? `${initialFocusNodeId}#${focusRequestId}` : null
        if (!focusKey) {
            appliedFocusRef.current = null
            return
        }
        if (appliedFocusRef.current === focusKey) return
        if (focusOwnerSpecialistId) {
            appliedFocusRef.current = focusKey
            setSelectedSpecialistId(focusOwnerSpecialistId)
            setSelectedPostgresNodeId(initialFocusNodeId)
        } else if (postgresNodes.some((n) => n.nodeId === initialFocusNodeId) && specialists.length > 0) {
            appliedFocusRef.current = focusKey
            setSelectedPostgresNodeId(initialFocusNodeId)
        }
    }, [initialFocusNodeId, focusRequestId, focusOwnerSpecialistId, postgresNodes, specialists.length])

    // Initialize default selected specialist and connection
    useEffect(() => {
        if (initialFocusNodeId && appliedFocusRef.current !== initialFocusNodeId) return
        if (!selectedSpecialistId && specialists.length > 0) {
            setSelectedSpecialistId(specialists[0].nodeId)
        } else if (selectedSpecialistId && !specialists.some((s) => s.nodeId === selectedSpecialistId)) {
            setSelectedSpecialistId(specialists[0]?.nodeId || null)
        }
    }, [specialists, selectedSpecialistId, initialFocusNodeId])

    const activeSpecialist = useMemo(
        () => specialists.find((s) => s.nodeId === selectedSpecialistId) || null,
        [specialists, selectedSpecialistId]
    )

    useEffect(() => {
        // Only follow the active specialist's own wired connection; never fall back to an unrelated node.
        const wiredPg = activeSpecialist?.primaryPostgresNodeId || null
        if (wiredPg && wiredPg !== selectedPostgresNodeId) {
            setSelectedPostgresNodeId(wiredPg)
        } else if (!wiredPg && activeSpecialist && selectedPostgresNodeId) {
            setSelectedPostgresNodeId(null)
        }
    }, [activeSpecialist, activeSpecialist?.primaryPostgresNodeId, selectedPostgresNodeId])

    const activePostgresNode = useMemo(
        () => postgresNodes.find((pg) => pg.nodeId === selectedPostgresNodeId) || null,
        [postgresNodes, selectedPostgresNodeId]
    )

    const catalogKey = activePostgresNode ? `${activePostgresNode.nodeId}:${activePostgresNode.credentialId}` : ''
    const activeCatalog = catalogKey ? catalogByKey[catalogKey] || null : null

    // Clear caches and abort in-flight requests on chatflowId or configRevision change (§3.3, §4.6).
    useEffect(() => {
        const scopeKey = `${chatflowId || ''}:${configRevision ?? ''}`
        if (activeScopeKeyRef.current && activeScopeKeyRef.current !== scopeKey) {
            catalogAbortRef.current?.abort()
            detailAbortRef.current?.abort()
            suggestAbortRef.current?.abort()
            previewAbortRef.current?.abort()
            setCatalogByKey({})
            setDetailByName({})
            setSuggestionResult(null)
            setSuggestionLoading(false)
            setSuggestionError(null)
            setSuggestionStale(true)
            setServerPlan(null)
            setSyncPreviewMeta(null)
            setPreviewError(null)
        }
        activeScopeKeyRef.current = scopeKey
    }, [chatflowId, configRevision])

    // Invalidate suggestions and abort in-flight suggestion requests when specialist, connection, credential, catalog, or external canvas revision changes.
    const suggestionContextKey = `${selectedSpecialistId || ''}:${selectedPostgresNodeId || ''}:${activePostgresNode?.credentialId || ''}:${
        activeCatalog?.catalogFingerprint || ''
    }:${externalEditorRevision}`
    const prevSuggestionContextRef = useRef(suggestionContextKey)
    useEffect(() => {
        if (prevSuggestionContextRef.current !== suggestionContextKey) {
            prevSuggestionContextRef.current = suggestionContextKey
            suggestAbortRef.current?.abort()
            setSuggestionLoading(false)
            setSuggestionResult(null)
            setSuggestionError(null)
            setSuggestionStale(false)
        }
    }, [suggestionContextKey])

    // Fix 4: invalidate serverPlan whenever draftBindings, graph, specialist, connection, or catalog fingerprint changes.
    useEffect(() => {
        previewAbortRef.current?.abort()
        setServerPlan(null)
        setSyncPreviewMeta(null)
        setPreviewError(null)
    }, [
        draftBindings,
        nodes,
        edges,
        selectedSpecialistId,
        selectedPostgresNodeId,
        activeCatalog?.catalogFingerprint,
        externalEditorRevision
    ])

    // Abort everything on unmount
    useEffect(() => {
        return () => {
            catalogAbortRef.current?.abort()
            detailAbortRef.current?.abort()
            suggestAbortRef.current?.abort()
        }
    }, [])

    const buildEditorSnapshot = useCallback(
        () => ({
            flowData: JSON.stringify({ nodes, edges }),
            base: {
                expectedDraftHash: draftStatus?.draft?.hash || null,
                expectedLiveUpdatedDate: String(chatflowUpdatedDate || '')
            },
            editorRevision
        }),
        [nodes, edges, draftStatus?.draft?.hash, chatflowUpdatedDate, editorRevision]
    )

    const loadCatalog = useCallback(
        async ({ nodeId = selectedPostgresNodeId, refresh = false, cursor = undefined } = {}) => {
            const pg = postgresNodes.find((n) => n.nodeId === nodeId)
            if (!chatflowId || !pg || !pg.credentialId || !configRevision) return
            const key = `${pg.nodeId}:${pg.credentialId}`
            const requestScope = activeScopeKeyRef.current

            catalogAbortRef.current?.abort()
            const controller = new AbortController()
            catalogAbortRef.current = controller

            setCatalogLoading(true)
            setCatalogError(null)
            try {
                const res = await queryLabApi.fetchCatalog(
                    chatflowId,
                    {
                        nodeId: pg.nodeId,
                        credentialId: pg.credentialId,
                        configRevision,
                        canvas: buildEditorSnapshot(),
                        refresh,
                        ...(cursor ? { cursor } : {})
                    },
                    { signal: controller.signal }
                )
                if (activeScopeKeyRef.current !== requestScope) return
                const page = res?.data
                setCatalogByKey((prev) => {
                    if (cursor && prev[key]) {
                        const existingNames = new Set((prev[key].relations || []).map((r) => r.name))
                        const merged = [
                            ...(prev[key].relations || []),
                            ...(page?.relations || []).filter((r) => !existingNames.has(r.name))
                        ]
                        return { ...prev, [key]: { ...page, relations: merged } }
                    }
                    return { ...prev, [key]: page }
                })
            } catch (err) {
                const normalized = normalizeQueryLabError(err)
                if (normalized.code !== 'QL_CANCELLED') setCatalogError(normalized)
            } finally {
                if (catalogAbortRef.current === controller) setCatalogLoading(false)
            }
        },
        [chatflowId, configRevision, postgresNodes, selectedPostgresNodeId, buildEditorSnapshot]
    )

    // Auto-fetch catalog on entering Query Lab for the active configured connection if not yet loaded.
    useEffect(() => {
        if (activePostgresNode?.credentialId && !activeCatalog && !catalogLoading && !catalogError) {
            loadCatalog({ nodeId: activePostgresNode.nodeId, refresh: false })
        }
    }, [activePostgresNode?.nodeId, activePostgresNode?.credentialId, activeCatalog, catalogLoading, catalogError, loadCatalog])

    // The workbench stays mounted while hidden in Canvas, so refresh catalogs that expired meanwhile when it becomes visible.
    const wasVisibleRef = useRef(visible)
    useEffect(() => {
        const becameVisible = visible && !wasVisibleRef.current
        wasVisibleRef.current = visible
        if (!becameVisible || !activePostgresNode?.credentialId || !activeCatalog || catalogLoading) return
        const expiresAt = activeCatalog.expiresAt ? new Date(activeCatalog.expiresAt).getTime() : null
        if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
            loadCatalog({ nodeId: activePostgresNode.nodeId, refresh: true })
        }
    }, [visible, activePostgresNode?.nodeId, activePostgresNode?.credentialId, activeCatalog, catalogLoading, loadCatalog])

    const detailCacheKey = useCallback(
        (relationName) => `${catalogKey}:${activeCatalog?.catalogFingerprint || ''}::${relationName}`,
        [catalogKey, activeCatalog?.catalogFingerprint]
    )

    const inspectRelation = useCallback(
        async (relationName) => {
            setInspectedRelationName(relationName)
            if (!relationName || !chatflowId || !activePostgresNode?.credentialId || !activeCatalog?.catalogId || !configRevision) {
                return
            }
            const cacheKey = detailCacheKey(relationName)
            if (detailByName[cacheKey]) return

            detailAbortRef.current?.abort()
            const controller = new AbortController()
            detailAbortRef.current = controller
            const requestScope = activeScopeKeyRef.current

            setDetailLoading(true)
            setDetailError(null)
            try {
                const res = await queryLabApi.fetchRelationDetail(
                    chatflowId,
                    {
                        nodeId: activePostgresNode.nodeId,
                        credentialId: activePostgresNode.credentialId,
                        catalogId: activeCatalog.catalogId,
                        relationName,
                        configRevision,
                        canvas: buildEditorSnapshot()
                    },
                    { signal: controller.signal }
                )
                if (activeScopeKeyRef.current !== requestScope) return
                setDetailByName((prev) => ({ ...prev, [cacheKey]: res?.data }))
            } catch (err) {
                const normalized = normalizeQueryLabError(err)
                if (normalized.code !== 'QL_CANCELLED') setDetailError(normalized)
            } finally {
                if (detailAbortRef.current === controller) setDetailLoading(false)
            }
        },
        [chatflowId, configRevision, activePostgresNode, activeCatalog?.catalogId, detailByName, detailCacheKey, buildEditorSnapshot]
    )

    const updateSpecialistRelations = useCallback(
        (specialistId, postgresId, updater) => {
            if (!specialistId || !postgresId) return
            const spNode = nodes.find((n) => n.id === specialistId)
            const pgSummary = postgresNodes.find((pg) => pg.nodeId === postgresId) || null
            const pgCatalog = pgSummary ? catalogByKey[`${pgSummary.nodeId}:${pgSummary.credentialId}`] || null : null
            setDraftBindings((prev) => {
                const currentBindings = Array.isArray(prev[specialistId]) ? prev[specialistId] : getSpecialistBindings(spNode)
                const existing = currentBindings.find((b) => b.postgresNodeId === postgresId)
                const existingHasInherit = existing && existing.mode === 'inherit'
                const seedRelations = existingHasInherit
                    ? Array.isArray(existing.relations)
                        ? existing.relations
                        : []
                    : manualRelationsFromPostgresNode(pgSummary, pgCatalog)
                const seedProvenance = existingHasInherit
                    ? Array.isArray(existing.provenance)
                        ? existing.provenance
                        : []
                    : seedRelations.map((r) => ({
                          name: r.name,
                          source: 'manual',
                          catalogFingerprint: pgCatalog?.catalogFingerprint || ''
                      }))
                const baseBinding = existingHasInherit
                    ? existing
                    : {
                          ...(existing || {}),
                          id: existing?.id || makeBindingId(specialistId, postgresId),
                          postgresNodeId: postgresId,
                          mode: 'inherit',
                          relations: seedRelations,
                          provenance: seedProvenance
                      }
                const updated = updater(baseBinding)
                const nextBinding = {
                    ...baseBinding,
                    ...updated,
                    mode: 'inherit'
                }
                const nextList = existing
                    ? currentBindings.map((b) => (b.postgresNodeId === postgresId ? nextBinding : b))
                    : [...currentBindings, nextBinding]
                return { ...prev, [specialistId]: nextList }
            })
            setEditorRevision((r) => r + 1)
            setSuggestionStale(false)
        },
        [nodes, postgresNodes, catalogByKey]
    )

    const selectedRelations = useMemo(() => {
        if (activeSpecialist?.primaryBinding?.mode === 'inherit' && Array.isArray(activeSpecialist.primaryBinding.relations)) {
            return activeSpecialist.primaryBinding.relations
        }
        return manualRelationsFromPostgresNode(activePostgresNode, activeCatalog)
    }, [activeSpecialist?.primaryBinding, activePostgresNode, activeCatalog])

    const toggleRelation = useCallback(
        (rel) => {
            if (!activeSpecialist || !activePostgresNode) return
            updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, (binding) => {
                const exists = (binding.relations || []).some((r) => r.name === rel.name)
                const nextRelations = exists
                    ? binding.relations.filter((r) => r.name !== rel.name)
                    : [...(binding.relations || []), { name: rel.name, schema: rel.schema, relation: rel.relation, kind: rel.kind }].sort(
                          (a, b) => deterministicCompare(a.name, b.name)
                      )
                const nextProvenance = exists
                    ? (binding.provenance || []).filter((p) => p.name !== rel.name)
                    : [
                          ...(binding.provenance || []),
                          { name: rel.name, source: 'manual', catalogFingerprint: activeCatalog?.catalogFingerprint || '' }
                      ]
                return { relations: nextRelations, provenance: nextProvenance }
            })
        },
        [activeSpecialist, activePostgresNode, activeCatalog?.catalogFingerprint, updateSpecialistRelations]
    )

    const selectRelations = useCallback(
        (rels) => {
            if (!activeSpecialist || !activePostgresNode) return
            updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, (binding) => {
                const map = new Map((binding.relations || []).map((r) => [r.name, r]))
                const provMap = new Map((binding.provenance || []).map((p) => [p.name, p]))
                for (const rel of rels) {
                    if (!map.has(rel.name)) {
                        map.set(rel.name, { name: rel.name, schema: rel.schema, relation: rel.relation, kind: rel.kind })
                        provMap.set(rel.name, {
                            name: rel.name,
                            source: 'manual',
                            catalogFingerprint: activeCatalog?.catalogFingerprint || ''
                        })
                    }
                }
                const nextRelations = Array.from(map.values()).sort((a, b) => deterministicCompare(a.name, b.name))
                return { relations: nextRelations, provenance: Array.from(provMap.values()) }
            })
        },
        [activeSpecialist, activePostgresNode, activeCatalog?.catalogFingerprint, updateSpecialistRelations]
    )

    const clearRelations = useCallback(
        (rels) => {
            if (!activeSpecialist || !activePostgresNode) return
            const drop = new Set(rels.map((r) => r.name))
            updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, (binding) => ({
                relations: (binding.relations || []).filter((r) => !drop.has(r.name)),
                provenance: (binding.provenance || []).filter((p) => !drop.has(p.name))
            }))
        },
        [activeSpecialist, activePostgresNode, activeCatalog?.catalogFingerprint, updateSpecialistRelations]
    )

    const clearAllDenyAll = useCallback(() => {
        if (!activeSpecialist || !activePostgresNode) return
        updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, () => ({
            relations: [],
            provenance: []
        }))
    }, [activeSpecialist, activePostgresNode, updateSpecialistRelations])

    const removeUnavailable = useCallback(
        (relationName) => {
            if (!activeSpecialist || !activePostgresNode) return
            updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, (binding) => ({
                relations: (binding.relations || []).filter((r) => r.name !== relationName),
                provenance: (binding.provenance || []).filter((p) => p.name !== relationName)
            }))
        },
        [activeSpecialist, activePostgresNode, updateSpecialistRelations]
    )

    const requestSuggestions = useCallback(
        async ({ purpose, question }) => {
            if (
                !chatflowId ||
                !activeSpecialist ||
                !activePostgresNode?.credentialId ||
                !activeCatalog?.catalogId ||
                !configRevision ||
                suggestCooldownSeconds > 0
            ) {
                return
            }
            suggestAbortRef.current?.abort()
            const controller = new AbortController()
            suggestAbortRef.current = controller
            const requestScope = activeScopeKeyRef.current

            setSuggestionLoading(true)
            setSuggestionError(null)
            try {
                const res = await queryLabApi.requestSuggestions(
                    chatflowId,
                    {
                        nodeId: activePostgresNode.nodeId,
                        credentialId: activePostgresNode.credentialId,
                        specialistNodeId: activeSpecialist.nodeId,
                        catalogId: activeCatalog.catalogId,
                        configRevision,
                        purpose,
                        ...(purpose === 'question' ? { question } : {}),
                        canvas: buildEditorSnapshot()
                    },
                    { signal: controller.signal }
                )
                if (!mountedRef.current || activeScopeKeyRef.current !== requestScope || controller.signal.aborted) return
                setSuggestionResult(res?.data || null)
                setSuggestionStale(false)
            } catch (err) {
                if (!mountedRef.current || suggestAbortRef.current !== controller) return
                const normalized = normalizeQueryLabError(err)
                if (normalized.code !== 'QL_CANCELLED') {
                    if (normalized.status === 429 && Number.isFinite(normalized.retryAfterSeconds) && normalized.retryAfterSeconds > 0) {
                        setSuggestCooldownSeconds(Math.ceil(normalized.retryAfterSeconds))
                    }
                    setSuggestionError(normalized)
                }
            } finally {
                if (suggestAbortRef.current === controller) {
                    suggestAbortRef.current = null
                    if (mountedRef.current) setSuggestionLoading(false)
                }
            }
        },
        [
            chatflowId,
            configRevision,
            activeSpecialist,
            activePostgresNode,
            activeCatalog?.catalogId,
            buildEditorSnapshot,
            suggestCooldownSeconds
        ]
    )

    const cancelSuggestions = useCallback(() => {
        suggestAbortRef.current?.abort()
        setSuggestionLoading(false)
    }, [])

    const applyProposals = useCallback(
        ({ proposedRelations, mode, suggestionId, catalogFingerprint }) => {
            if (!activeSpecialist || !activePostgresNode) return
            const fp = catalogFingerprint || activeCatalog?.catalogFingerprint || null
            setStagedSuggestedRefs((current) =>
                mergeStagedRelationRefs(
                    current,
                    fp,
                    (proposedRelations || []).map((relation) => ({ relation })),
                    (proposedRelations || []).map((r) => r?.name).filter(Boolean)
                )
            )
            updateSpecialistRelations(activeSpecialist.nodeId, activePostgresNode.nodeId, (binding) =>
                mergeSuggestionProposals({
                    currentRelations: binding.relations || [],
                    currentProvenance: binding.provenance || [],
                    proposedRelations,
                    mode,
                    suggestionId,
                    catalogFingerprint
                })
            )
        },
        [activeSpecialist, activePostgresNode, updateSpecialistRelations]
    )

    const storedBindingsKey = useMemo(
        () =>
            JSON.stringify(
                (Array.isArray(nodes) ? nodes : [])
                    .filter((node) => node?.data?.name === 'harnessSpecialist')
                    .map((node) => [node.id, node?.data?.queryLab?.version === 1 ? node.data.queryLab.bindings || [] : null])
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [nodes, externalEditorRevision]
    )
    const lastStoredBindingsKeyRef = useRef(storedBindingsKey)
    const selfAppliedBindingsKeyRef = useRef(null)
    const resetBindings = useCallback(() => {
        previewAbortRef.current?.abort()
        setDraftBindings({})
        setCheckpointBindings({})
        setServerPlan(null)
        setSyncPreviewMeta(null)
        setPreviewError(null)
    }, [])
    const clearApplied = useCallback(() => {
        resetBindings()
        setAppliedNeedsSave(false)
    }, [resetBindings])
    useEffect(() => {
        if (lastStoredBindingsKeyRef.current === storedBindingsKey) return
        lastStoredBindingsKeyRef.current = storedBindingsKey
        if (selfAppliedBindingsKeyRef.current === storedBindingsKey) {
            selfAppliedBindingsKeyRef.current = null
            return
        }
        // Rebase selections after Canvas edits without acknowledging a save of prior applies.
        resetBindings()
    }, [storedBindingsKey, resetBindings])

    const localPlan = useMemo(
        () => buildLocalScopePlan(nodes, edges, draftBindings, `rev-${editorRevision}`),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [nodes, edges, draftBindings, editorRevision, externalEditorRevision]
    )

    const runPreviewSync = useCallback(async () => {
        if (!chatflowId || !configRevision) return null
        previewAbortRef.current?.abort()
        const controller = new AbortController()
        previewAbortRef.current = controller
        setPreviewLoading(true)
        setPreviewError(null)
        try {
            const stagedGraph = {
                nodes: (Array.isArray(nodes) ? nodes : []).map((node) => {
                    const pending = draftBindings?.[node.id]
                    if (!Array.isArray(pending)) return node
                    return {
                        ...node,
                        data: {
                            ...node.data,
                            queryLab: {
                                version: 1,
                                bindings: pending
                            }
                        }
                    }
                }),
                edges: Array.isArray(edges) ? edges : []
            }
            const currentByNode = {}
            for (const pg of postgresNodes) {
                const entry = catalogByKey[`${pg.nodeId}:${pg.credentialId}`]
                if (entry?.catalogId) {
                    currentByNode[pg.nodeId] = {
                        catalogId: entry.catalogId,
                        catalogFingerprint: entry.catalogFingerprint,
                        expiresAt: entry.expiresAt ? new Date(entry.expiresAt).getTime() : Date.now() + 30_000
                    }
                }
            }
            const { catalogs } = await resolvePreviewCatalogs({
                graph: stagedGraph,
                currentByNode,
                fetchCatalog: async ({ nodeId: targetNodeId, credentialId, refresh }) => {
                    const response = await queryLabApi.fetchCatalog(
                        chatflowId,
                        {
                            nodeId: targetNodeId,
                            credentialId,
                            configRevision,
                            canvas: {
                                flowData: JSON.stringify(stagedGraph),
                                base: {
                                    expectedDraftHash: draftStatus?.draft?.hash ?? null,
                                    expectedLiveUpdatedDate: chatflowUpdatedDate ? new Date(chatflowUpdatedDate).toISOString() : ''
                                },
                                editorRevision
                            },
                            ...(refresh ? { refresh: true } : {})
                        },
                        { signal: controller.signal }
                    )
                    return {
                        catalogId: response.data.catalogId,
                        catalogFingerprint: response.data.catalogFingerprint,
                        expiresAt: response.data.expiresAt ? new Date(response.data.expiresAt).getTime() : Date.now() + 30_000
                    }
                }
            })
            const res = await queryLabApi.previewSync(
                chatflowId,
                {
                    configRevision,
                    catalogs,
                    canvas: {
                        flowData: JSON.stringify(stagedGraph),
                        base: {
                            expectedDraftHash: draftStatus?.draft?.hash ?? null,
                            expectedLiveUpdatedDate: chatflowUpdatedDate ? new Date(chatflowUpdatedDate).toISOString() : ''
                        },
                        editorRevision
                    }
                },
                { signal: controller.signal }
            )
            if (!mountedRef.current || previewAbortRef.current !== controller || controller.signal.aborted) return null
            const data = res?.data || null
            if (data?.plan) setServerPlan(data.plan)
            setSyncPreviewMeta({
                verifiedRelations: data?.verifiedRelations ?? data?.plan?.verifiedRelations ?? 0,
                affectedPins: data?.affectedPins ?? data?.plan?.affectedPins ?? 0
            })
            return data
        } catch (err) {
            if (!mountedRef.current || previewAbortRef.current !== controller) return null
            const normalized = normalizeQueryLabError(err)
            if (normalized.code !== 'QL_CANCELLED') setPreviewError(normalized)
            return null
        } finally {
            if (previewAbortRef.current === controller) {
                previewAbortRef.current = null
                if (mountedRef.current) setPreviewLoading(false)
            }
        }
    }, [
        chatflowId,
        configRevision,
        nodes,
        edges,
        draftBindings,
        postgresNodes,
        catalogByKey,
        draftStatus?.draft?.hash,
        chatflowUpdatedDate,
        editorRevision
    ])

    const effectivePlan = serverPlan || localPlan

    const hasPendingSelectionEdits = useMemo(
        () => JSON.stringify(draftBindings) !== JSON.stringify(checkpointBindings),
        [draftBindings, checkpointBindings]
    )

    const discardSelectionEdits = useCallback(() => {
        setDraftBindings(checkpointBindings)
        setServerPlan(null)
    }, [checkpointBindings])

    const hasVerifiedPreview = Boolean(serverPlan && !previewLoading && !previewError)

    const markAppliedCheckpoint = useCallback(
        (appliedNodes = null) => {
            if (Array.isArray(appliedNodes)) {
                const rebased = {}
                for (const node of appliedNodes) {
                    if (
                        node?.data?.name === 'harnessSpecialist' &&
                        node?.data?.queryLab?.version === 1 &&
                        Array.isArray(node.data.queryLab.bindings)
                    ) {
                        rebased[node.id] = node.data.queryLab.bindings
                    }
                }
                selfAppliedBindingsKeyRef.current = JSON.stringify(
                    appliedNodes
                        .filter((node) => node?.data?.name === 'harnessSpecialist')
                        .map((node) => [node.id, node?.data?.queryLab?.version === 1 ? node.data.queryLab.bindings || [] : null])
                )
                setDraftBindings(rebased)
                setCheckpointBindings(rebased)
            } else {
                setCheckpointBindings(draftBindings)
            }
            setAppliedNeedsSave(true)
            setServerPlan(null)
        },
        [draftBindings]
    )

    const markSaved = useCallback(() => {
        setAppliedNeedsSave(false)
        setSaveRevision((revision) => revision + 1)
    }, [])

    // A successful shared Canvas/header save persists applied mappings too; clear the unsaved-mapping warning.
    const wasDirtyRef = useRef(isDirty)
    useEffect(() => {
        // Clear on the dirty -> clean transition itself; the save acknowledgement can land while the queue is still busy.
        if (wasDirtyRef.current && !isDirty) markSaved()
        wasDirtyRef.current = isDirty
    }, [isDirty, markSaved])

    return {
        postgresNodes,
        specialists,
        selectedSpecialistId,
        setSelectedSpecialistId,
        activeSpecialist,
        selectedPostgresNodeId,
        setSelectedPostgresNodeId,
        activePostgresNode,
        activeCatalog,
        catalogLoading,
        catalogError,
        loadCatalog,
        inspectedRelationName,
        inspectRelation,
        inspectedDetail: inspectedRelationName ? detailByName[detailCacheKey(inspectedRelationName)] || null : null,
        detailLoading,
        detailError,
        selectedRelations,
        toggleRelation,
        selectRelations,
        clearRelations,
        clearAllDenyAll,
        removeUnavailable,
        suggestionResult,
        suggestionLoading,
        suggestionError,
        suggestionStale,
        suggestCooldownSeconds,
        stagedSuggestedRefs,
        requestSuggestions,
        cancelSuggestions,
        applyProposals,
        draftBindings,
        effectivePlan,
        hasVerifiedPreview,
        syncPreviewMeta,
        previewLoading,
        previewError,
        runPreviewSync,
        hasPendingSelectionEdits,
        appliedNeedsSave,
        saveRevision,
        discardSelectionEdits,
        clearApplied,
        markAppliedCheckpoint,
        markSaved
    }
}

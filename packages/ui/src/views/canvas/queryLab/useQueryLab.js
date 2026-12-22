import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import queryLabApi, { normalizeQueryLabError } from '@/api/queryLab'
import {
    buildLocalScopePlan,
    deterministicCompare,
    getSpecialistBindings,
    listHarnessPostgresNodes,
    listHarnessSpecialists,
    mergeSuggestionProposals
} from './model'

function makeBindingId(specialistNodeId, postgresNodeId) {
    return `qlb-${specialistNodeId}-${postgresNodeId}`
}

export default function useQueryLab({ chatflowId, configRevision, nodes = [], edges = [], draftStatus = null, chatflowUpdatedDate = '' }) {
    const [selectedSpecialistId, setSelectedSpecialistId] = useState(null)
    const [selectedPostgresNodeId, setSelectedPostgresNodeId] = useState(null)
    const [inspectedRelationName, setInspectedRelationName] = useState(null)

    // Local draft bindings keyed by specialistNodeId; checkpoint holds last-applied state for Discard selection edits.
    const [draftBindings, setDraftBindings] = useState({})
    const [checkpointBindings, setCheckpointBindings] = useState({})
    const [appliedNeedsSave, setAppliedNeedsSave] = useState(false)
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
    const activeScopeKeyRef = useRef('')

    const postgresNodes = useMemo(() => listHarnessPostgresNodes(nodes), [nodes])
    const specialists = useMemo(() => listHarnessSpecialists(nodes, edges, draftBindings), [nodes, edges, draftBindings])

    // Initialize default selected specialist and connection
    useEffect(() => {
        if (!selectedSpecialistId && specialists.length > 0) {
            setSelectedSpecialistId(specialists[0].nodeId)
        } else if (selectedSpecialistId && !specialists.some((s) => s.nodeId === selectedSpecialistId)) {
            setSelectedSpecialistId(specialists[0]?.nodeId || null)
        }
    }, [specialists, selectedSpecialistId])

    const activeSpecialist = useMemo(
        () => specialists.find((s) => s.nodeId === selectedSpecialistId) || null,
        [specialists, selectedSpecialistId]
    )

    useEffect(() => {
        const wiredPg = activeSpecialist?.primaryPostgresNodeId || postgresNodes[0]?.nodeId || null
        if (wiredPg && wiredPg !== selectedPostgresNodeId) {
            setSelectedPostgresNodeId(wiredPg)
        }
    }, [activeSpecialist?.primaryPostgresNodeId, postgresNodes, selectedPostgresNodeId])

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
            setCatalogByKey({})
            setDetailByName({})
            setSuggestionResult(null)
            setSuggestionStale(true)
            setServerPlan(null)
            setSyncPreviewMeta(null)
        }
        activeScopeKeyRef.current = scopeKey
    }, [chatflowId, configRevision])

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

    const inspectRelation = useCallback(
        async (relationName) => {
            setInspectedRelationName(relationName)
            if (!relationName || !chatflowId || !activePostgresNode?.credentialId || !activeCatalog?.catalogId || !configRevision) {
                return
            }
            if (detailByName[relationName]) return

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
                setDetailByName((prev) => ({ ...prev, [relationName]: res?.data }))
            } catch (err) {
                const normalized = normalizeQueryLabError(err)
                if (normalized.code !== 'QL_CANCELLED') setDetailError(normalized)
            } finally {
                if (detailAbortRef.current === controller) setDetailLoading(false)
            }
        },
        [chatflowId, configRevision, activePostgresNode, activeCatalog?.catalogId, detailByName, buildEditorSnapshot]
    )

    const updateSpecialistRelations = useCallback(
        (specialistId, postgresId, updater) => {
            if (!specialistId || !postgresId) return
            const spNode = nodes.find((n) => n.id === specialistId)
            setDraftBindings((prev) => {
                const currentBindings = Array.isArray(prev[specialistId]) ? prev[specialistId] : getSpecialistBindings(spNode)
                const existing = currentBindings.find((b) => b.postgresNodeId === postgresId)
                const baseBinding = existing || {
                    id: makeBindingId(specialistId, postgresId),
                    postgresNodeId: postgresId,
                    mode: 'inherit',
                    relations: [],
                    provenance: []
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
        [nodes]
    )

    const selectedRelations = useMemo(
        () => (Array.isArray(activeSpecialist?.primaryBinding?.relations) ? activeSpecialist.primaryBinding.relations : []),
        [activeSpecialist?.primaryBinding?.relations]
    )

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
        [activeSpecialist, activePostgresNode, updateSpecialistRelations]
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
            if (!chatflowId || !activeSpecialist || !activePostgresNode?.credentialId || !activeCatalog?.catalogId || !configRevision) {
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
                if (activeScopeKeyRef.current !== requestScope) return
                setSuggestionResult(res?.data || null)
                setSuggestionStale(false)
            } catch (err) {
                const normalized = normalizeQueryLabError(err)
                if (normalized.code !== 'QL_CANCELLED') setSuggestionError(normalized)
            } finally {
                if (suggestAbortRef.current === controller) setSuggestionLoading(false)
            }
        },
        [chatflowId, configRevision, activeSpecialist, activePostgresNode, activeCatalog?.catalogId, buildEditorSnapshot]
    )

    const cancelSuggestions = useCallback(() => {
        suggestAbortRef.current?.abort()
        setSuggestionLoading(false)
    }, [])

    const applyProposals = useCallback(
        ({ proposedRelations, mode, suggestionId, catalogFingerprint }) => {
            if (!activeSpecialist || !activePostgresNode) return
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

    const localPlan = useMemo(
        () => buildLocalScopePlan(nodes, edges, draftBindings, `rev-${editorRevision}`),
        [nodes, edges, draftBindings, editorRevision]
    )

    const effectivePlan = serverPlan || localPlan

    const hasPendingSelectionEdits = useMemo(
        () => JSON.stringify(draftBindings) !== JSON.stringify(checkpointBindings),
        [draftBindings, checkpointBindings]
    )

    const discardSelectionEdits = useCallback(() => {
        setDraftBindings(checkpointBindings)
        setServerPlan(null)
    }, [checkpointBindings])

    const markAppliedCheckpoint = useCallback(() => {
        setCheckpointBindings(draftBindings)
        setAppliedNeedsSave(true)
        setServerPlan(null)
    }, [draftBindings])

    const markSaved = useCallback(() => {
        setAppliedNeedsSave(false)
    }, [])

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
        inspectedDetail: inspectedRelationName ? detailByName[inspectedRelationName] || null : null,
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
        requestSuggestions,
        cancelSuggestions,
        applyProposals,
        draftBindings,
        effectivePlan,
        syncPreviewMeta,
        hasPendingSelectionEdits,
        appliedNeedsSave,
        discardSelectionEdits,
        markAppliedCheckpoint,
        markSaved
    }
}

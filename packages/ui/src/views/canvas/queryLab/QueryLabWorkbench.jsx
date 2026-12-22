import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    FormControlLabel,
    MenuItem,
    Paper,
    Stack,
    TextField,
    Typography
} from '@mui/material'
import queryLabApi from '@/api/queryLab'
import {
    commitQueryLabPlan,
    effectiveAnalystConnectionCount,
    queryLabInventory,
    removeUnavailableSelections,
    resolvePreviewCatalogs,
    selectedRelationsFor,
    stageQueryLabBindings,
    mergeStagedRelationRefs,
    stageSuggestedRelations,
    toggleRelation,
    unavailableSelections
} from './model'

const specialistLabel = (node) => node?.data?.inputs?.specialistName || node?.data?.label || node?.id
const connectionLabel = (node) => node?.data?.label || node?.data?.inputs?.label || node?.id
const kindLabel = (kind) => (kind === 'materialized_view' ? 'Materialized view' : kind === 'view' ? 'View' : 'Table')

export default function QueryLabWorkbench({ nodes, edges, chatflow, settings, draftStatus, editorRevision, onApply }) {
    const inventory = useMemo(() => queryLabInventory(nodes, edges), [nodes, edges])
    const [specialistId, setSpecialistId] = useState(inventory.specialists[0]?.id || '')
    const direct = inventory.pairs.filter((pair) => pair.specialist.id === specialistId)
    const [nodeId, setNodeId] = useState(direct[0]?.connection.id || '')
    const specialist = inventory.specialists.find((item) => item.id === specialistId)
    const connection = inventory.connections.find((item) => item.id === nodeId)
    const [catalog, setCatalog] = useState(null)
    const [relations, setRelations] = useState([])
    const [selected, setSelected] = useState(new Set())
    const [filter, setFilter] = useState('')
    const [kinds, setKinds] = useState(new Set(['table', 'view', 'materialized_view']))
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [preview, setPreview] = useState(null)
    const [staged, setStaged] = useState(null)
    const [catalogsByNode, setCatalogsByNode] = useState({})
    const [question, setQuestion] = useState('')
    const [suggestions, setSuggestions] = useState(null)
    const [stagedSuggestedRefs, setStagedSuggestedRefs] = useState({ fingerprint: null, byName: {} })
    const [suggestCooldownSeconds, setSuggestCooldownSeconds] = useState(0)
    const suggestAbortRef = useRef(null)
    const mountedRef = useRef(true)
    const [additionalOwnerIds, setAdditionalOwnerIds] = useState(new Set())
    const sharedSpecialists = useMemo(
        () => inventory.pairs.filter((pair) => pair.connection.id === nodeId).map((pair) => pair.specialist),
        [inventory.pairs, nodeId]
    )
    const siblingSpecialists = useMemo(
        () => sharedSpecialists.filter((item) => item.id !== specialistId),
        [sharedSpecialists, specialistId]
    )
    const selectedOwnerIds = useMemo(
        () => [specialistId, ...siblingSpecialists.map((item) => item.id).filter((id) => additionalOwnerIds.has(id))].filter(Boolean),
        [specialistId, siblingSpecialists, additionalOwnerIds]
    )
    const hasMultipleAnalystConnections = useMemo(
        () => selectedOwnerIds.some((id) => effectiveAnalystConnectionCount(nodes, edges, id) > 1),
        [nodes, edges, selectedOwnerIds]
    )

    useEffect(() => {
        if (!inventory.specialists.some((item) => item.id === specialistId)) setSpecialistId(inventory.specialists[0]?.id || '')
    }, [inventory.specialists, specialistId])

    useEffect(() => {
        const pairs = inventory.pairs.filter((pair) => pair.specialist.id === specialistId)
        if (!inventory.connections.some((item) => item.id === nodeId)) {
            setNodeId(pairs[0]?.connection.id || inventory.connections[0]?.id || '')
        }
    }, [inventory.connections, inventory.pairs, specialistId, nodeId])

    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            suggestAbortRef.current?.abort()
            suggestAbortRef.current = null
        }
    }, [])

    useEffect(() => {
        if (suggestCooldownSeconds <= 0) return undefined
        const timer = setInterval(() => {
            setSuggestCooldownSeconds((current) => (current <= 1 ? 0 : current - 1))
        }, 1000)
        return () => clearInterval(timer)
    }, [suggestCooldownSeconds > 0])

    useEffect(() => {
        suggestAbortRef.current?.abort()
        suggestAbortRef.current = null
        setBusy((current) => (current === 'suggest' ? '' : current))
        setCatalog(null)
        setRelations([])
        setPreview(null)
        setStaged(null)
        setSuggestions(null)
        setStagedSuggestedRefs({ fingerprint: null, byName: {} })
        setError('')
        setAdditionalOwnerIds(new Set())
        setSelected(selectedRelationsFor(specialist, connection))
        return () => {
            suggestAbortRef.current?.abort()
            suggestAbortRef.current = null
        }
    }, [specialist, connection])

    useEffect(() => {
        suggestAbortRef.current?.abort()
        suggestAbortRef.current = null
        setBusy((current) => (current === 'suggest' ? '' : current))
        setSuggestions(null)
        setStagedSuggestedRefs((current) =>
            current.fingerprint === (catalog?.catalogFingerprint || null)
                ? current
                : { fingerprint: catalog?.catalogFingerprint || null, byName: {} }
        )
    }, [catalog?.catalogId, catalog?.catalogFingerprint, settings?.revision, editorRevision])

    const graphBase = () => ({
        expectedDraftHash: draftStatus?.draft?.hash ?? null,
        expectedLiveUpdatedDate: new Date(chatflow.updatedDate).toISOString()
    })
    const snapshot = () => ({
        flowData: JSON.stringify({ nodes, edges }),
        base: graphBase(),
        editorRevision: Number.isInteger(editorRevision) ? editorRevision : 0
    })

    const loadCatalog = async ({ cursor, refresh = false } = {}) => {
        if (!connection?.data?.credential) {
            setError('Choose a PostgreSQL node with a saved credential.')
            return
        }
        if (!cursor) {
            suggestAbortRef.current?.abort()
            suggestAbortRef.current = null
            setSuggestions(null)
        }
        setBusy(cursor ? 'more' : 'catalog')
        setError('')
        try {
            const response = await queryLabApi.catalog(chatflow.id, {
                nodeId: connection.id,
                credentialId: connection.data.credential,
                configRevision: settings.revision,
                canvas: snapshot(),
                ...(cursor ? { cursor } : {}),
                ...(refresh ? { refresh: true } : {})
            })
            const data = response.data
            setCatalog(data)
            setCatalogsByNode((current) => ({
                ...current,
                [connection.id]: {
                    catalogId: data.catalogId,
                    catalogFingerprint: data.catalogFingerprint,
                    expiresAt: data.expiresAt ? new Date(data.expiresAt).getTime() : Date.now() + 30_000
                }
            }))
            setRelations((current) => (cursor ? [...current, ...data.relations] : data.relations))
            setPreview(null)
            setStaged(null)
        } catch (failure) {
            setError(failure?.response?.data?.message || failure?.message || 'The PostgreSQL catalog could not be loaded.')
        } finally {
            setBusy('')
        }
    }

    const relationByName = useMemo(() => {
        const values = new Map(relations.map((relation) => [relation.name, relation]))
        const binding = specialist?.data?.queryLab?.bindings?.find((item) => item?.postgresNodeId === nodeId)
        for (const relation of binding?.relations || []) if (!values.has(relation.name)) values.set(relation.name, relation)
        if (stagedSuggestedRefs?.fingerprint && stagedSuggestedRefs.fingerprint === catalog?.catalogFingerprint) {
            for (const relation of Object.values(stagedSuggestedRefs.byName || {})) {
                if (relation?.name && !values.has(relation.name)) values.set(relation.name, relation)
            }
        }
        for (const item of suggestions?.suggestions || []) {
            if (item?.relation?.name && !values.has(item.relation.name)) values.set(item.relation.name, item.relation)
        }
        return values
    }, [relations, specialist, nodeId, suggestions, stagedSuggestedRefs, catalog?.catalogFingerprint])

    const visible = relations.filter(
        (relation) => kinds.has(relation.kind) && (!filter.trim() || relation.name.toLowerCase().includes(filter.trim().toLowerCase()))
    )
    const unavailable = unavailableSelections(selected, catalog, relations)
    const wired = direct.some((pair) => pair.connection.id === nodeId)

    const ensureCatalogs = async (graph) => {
        const currentByNode = { ...catalogsByNode }
        if (catalog?.catalogId && connection?.id) {
            currentByNode[connection.id] = {
                catalogId: catalog.catalogId,
                catalogFingerprint: catalog.catalogFingerprint,
                expiresAt: catalog.expiresAt ? new Date(catalog.expiresAt).getTime() : Date.now() + 30_000
            }
        }
        const { nextByNode, catalogs } = await resolvePreviewCatalogs({
            graph,
            currentByNode,
            fetchCatalog: async ({ nodeId: targetNodeId, credentialId, refresh }) => {
                const response = await queryLabApi.catalog(chatflow.id, {
                    nodeId: targetNodeId,
                    credentialId,
                    configRevision: settings.revision,
                    canvas: {
                        flowData: JSON.stringify(graph),
                        base: graphBase(),
                        editorRevision: Number.isInteger(editorRevision) ? editorRevision : 0
                    },
                    ...(refresh ? { refresh: true } : {})
                })
                return {
                    catalogId: response.data.catalogId,
                    catalogFingerprint: response.data.catalogFingerprint,
                    expiresAt: response.data.expiresAt ? new Date(response.data.expiresAt).getTime() : Date.now() + 30_000
                }
            }
        })
        setCatalogsByNode(nextByNode)
        return catalogs
    }

    const requestSuggestions = async (purpose) => {
        if (!catalog?.catalogId || !specialist || !connection?.data?.credential || busy || suggestCooldownSeconds > 0) return
        if (purpose === 'question' && !question.trim()) {
            setError('Enter a question before asking for question-based suggestions.')
            return
        }
        suggestAbortRef.current?.abort()
        const controller = new AbortController()
        suggestAbortRef.current = controller
        setBusy('suggest')
        setError('')
        try {
            const scope = {
                catalogId: catalog.catalogId,
                catalogFingerprint: catalog.catalogFingerprint,
                configRevision: settings.revision,
                editorRevision: Number.isInteger(editorRevision) ? editorRevision : 0
            }
            const response = await queryLabApi.suggest(
                chatflow.id,
                {
                    nodeId: connection.id,
                    credentialId: connection.data.credential,
                    specialistNodeId: specialist.id,
                    catalogId: catalog.catalogId,
                    configRevision: settings.revision,
                    purpose,
                    ...(purpose === 'question' ? { question: question.trim() } : {}),
                    canvas: snapshot()
                },
                { signal: controller.signal }
            )
            if (!mountedRef.current || suggestAbortRef.current !== controller || controller.signal.aborted) return
            setSuggestions({ ...response.data, _scope: scope })
        } catch (failure) {
            if (!mountedRef.current || suggestAbortRef.current !== controller) return
            if (controller.signal.aborted || failure?.code === 'ERR_CANCELED' || failure?.name === 'CanceledError') return
            const rawRetryAfter = failure?.response?.headers?.['retry-after'] ?? failure?.response?.data?.retryAfterSeconds
            const retryAfterSeconds = Number.parseInt(String(rawRetryAfter ?? ''), 10)
            if (failure?.response?.status === 429 && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
                setSuggestCooldownSeconds(retryAfterSeconds)
                setError(`Rate limit reached. Try again in ${retryAfterSeconds}s.`)
            } else {
                setError(failure?.response?.data?.message || failure?.message || 'Suggestions could not be generated.')
            }
        } finally {
            if (suggestAbortRef.current === controller) {
                suggestAbortRef.current = null
                if (mountedRef.current) setBusy('')
            }
        }
    }

    const cancelSuggestions = () => {
        suggestAbortRef.current?.abort()
        suggestAbortRef.current = null
        setBusy('')
    }

    const stageSuggestions = (relationNames) => {
        const scope = suggestions?._scope
        const currentEditorRev = Number.isInteger(editorRevision) ? editorRevision : 0
        if (
            !scope ||
            scope.catalogId !== catalog?.catalogId ||
            scope.catalogFingerprint !== catalog?.catalogFingerprint ||
            scope.configRevision !== settings?.revision ||
            scope.editorRevision !== currentEditorRev
        ) {
            setSuggestions(null)
            return
        }
        setStagedSuggestedRefs((current) =>
            mergeStagedRelationRefs(current, catalog?.catalogFingerprint || null, suggestions?.suggestions || [], relationNames)
        )
        setSelected((current) => stageSuggestedRelations(current, relationNames))
        setPreview(null)
        setStaged(null)
    }

    const previewSync = async () => {
        if (!catalog || !specialist || !connection) return
        const selectedObjects = [...selected].map((name) => relationByName.get(name)).filter(Boolean)
        if (selectedObjects.length !== selected.size) {
            setError('Refresh the catalog and repair unavailable selections before previewing.')
            return
        }
        const baseText = JSON.stringify({ nodes, edges })
        let graph
        try {
            graph = stageQueryLabBindings({
                nodes,
                edges,
                specialistIds: selectedOwnerIds,
                nodeId,
                relations: selectedObjects,
                catalogFingerprint: catalog.catalogFingerprint
            })
        } catch (failure) {
            setError(failure.message)
            return
        }
        setBusy('preview')
        setError('')
        try {
            const catalogs = await ensureCatalogs(graph)
            const response = await queryLabApi.previewSync(chatflow.id, {
                configRevision: settings.revision,
                catalogs,
                canvas: {
                    flowData: JSON.stringify(graph),
                    base: graphBase(),
                    editorRevision: Number.isInteger(editorRevision) ? editorRevision : 0
                }
            })
            setStaged({ graph, baseText })
            setPreview(response.data)
        } catch (failure) {
            setError(failure?.response?.data?.message || failure?.message || 'The mapping preview could not be created.')
        } finally {
            setBusy('')
        }
    }

    const apply = () => {
        if (!staged || !preview) return
        if (staged.baseText !== JSON.stringify({ nodes, edges })) {
            setError('The canvas changed after this preview. Preview the mapping again.')
            return
        }
        try {
            commitQueryLabPlan(staged.graph, preview.plan, onApply)
            setPreview(null)
            setStaged(null)
        } catch (failure) {
            setError(failure.message)
        }
    }

    return (
        <Box sx={{ position: 'absolute', inset: 0, zIndex: 7, bgcolor: 'background.default', overflow: 'auto', p: 2 }}>
            <Stack gap={2} sx={{ minWidth: 900 }}>
                <Stack direction='row' gap={1} alignItems='center' flexWrap='wrap'>
                    <Typography variant='h3'>Query Lab</Typography>
                    <Chip label='Beta' size='small' color='primary' />
                    <Typography variant='body2' color='text.secondary'>
                        {chatflow.name || 'Harness'} · Applied changes need Canvas Save
                    </Typography>
                </Stack>
                {error && <Alert severity='error'>{error}</Alert>}
                {!inventory.pairs.length && (
                    <Alert severity='info'>Connect a PostgreSQL MCP node directly to a specialist on Canvas, then return here.</Alert>
                )}
                <Box sx={{ display: 'grid', gridTemplateColumns: '260px minmax(420px, 1fr) 340px', gap: 2, alignItems: 'start' }}>
                    <Paper variant='outlined' sx={{ p: 2 }}>
                        <Stack gap={2}>
                            <Typography variant='h5'>Specialist and connection</Typography>
                            <TextField
                                select
                                size='small'
                                label='Specialist'
                                value={specialistId}
                                onChange={(event) => setSpecialistId(event.target.value)}
                            >
                                {inventory.specialists.map((item) => (
                                    <MenuItem key={item.id} value={item.id}>
                                        {specialistLabel(item)}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                select
                                size='small'
                                label='PostgreSQL node'
                                value={nodeId}
                                onChange={(event) => setNodeId(event.target.value)}
                            >
                                {inventory.connections.map((item) => (
                                    <MenuItem key={item.id} value={item.id}>
                                        {connectionLabel(item)}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {connection && !wired && (
                                <Alert severity='info'>Connect this PostgreSQL node directly to the selected specialist on Canvas.</Alert>
                            )}
                            {siblingSpecialists.length > 0 && (
                                <Stack gap={0.5}>
                                    <Typography variant='caption' color='text.secondary'>
                                        Also adopt this scope on shared specialists
                                    </Typography>
                                    {siblingSpecialists.map((item) => (
                                        <FormControlLabel
                                            key={item.id}
                                            control={
                                                <Checkbox
                                                    size='small'
                                                    checked={additionalOwnerIds.has(item.id)}
                                                    onChange={(event) => {
                                                        const next = new Set(additionalOwnerIds)
                                                        if (event.target.checked) next.add(item.id)
                                                        else next.delete(item.id)
                                                        setAdditionalOwnerIds(next)
                                                        setPreview(null)
                                                        setStaged(null)
                                                    }}
                                                />
                                            }
                                            label={specialistLabel(item)}
                                        />
                                    ))}
                                </Stack>
                            )}
                            {hasMultipleAnalystConnections && (
                                <Alert severity='warning'>
                                    Query Lab Beta supports one PostgreSQL analyst connection per specialist. Use separate specialists for
                                    separate databases.
                                </Alert>
                            )}
                            <Button
                                variant='contained'
                                disabled={!connection || Boolean(busy)}
                                onClick={() => loadCatalog({ refresh: Boolean(catalog) })}
                            >
                                {busy === 'catalog' ? 'Loading…' : catalog ? 'Refresh catalog' : 'Load catalog'}
                            </Button>
                            {catalog && (
                                <Typography variant='caption'>
                                    Metadata loaded {new Date(catalog.fetchedAt).toLocaleTimeString()}.
                                </Typography>
                            )}
                        </Stack>
                    </Paper>
                    <Paper variant='outlined' sx={{ p: 2 }}>
                        <Stack gap={1.5}>
                            <Typography variant='h5'>Relations</Typography>
                            <TextField
                                size='small'
                                label='Search relations'
                                value={filter}
                                onChange={(event) => setFilter(event.target.value)}
                            />
                            <Stack direction='row' gap={1} flexWrap='wrap'>
                                {['table', 'materialized_view', 'view'].map((kind) => (
                                    <FormControlLabel
                                        key={kind}
                                        control={
                                            <Checkbox
                                                size='small'
                                                checked={kinds.has(kind)}
                                                onChange={(event) => {
                                                    const next = new Set(kinds)
                                                    if (event.target.checked) next.add(kind)
                                                    else next.delete(kind)
                                                    setKinds(next)
                                                }}
                                            />
                                        }
                                        label={kindLabel(kind)}
                                    />
                                ))}
                            </Stack>
                            {!catalog && (
                                <Alert severity='info'>
                                    Load the selected node catalog to choose tables, partitioned tables, views and materialized views.
                                </Alert>
                            )}
                            {catalog && !relations.length && <Alert severity='info'>No readable relations were found.</Alert>}
                            <Box sx={{ maxHeight: '52vh', overflow: 'auto' }} role='list' aria-label='PostgreSQL relations'>
                                {visible.map((relation) => (
                                    <Box
                                        key={relation.name}
                                        role='listitem'
                                        sx={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            borderBottom: '1px solid',
                                            borderColor: 'divider',
                                            py: 0.5
                                        }}
                                    >
                                        <Checkbox
                                            checked={selected.has(relation.name)}
                                            onChange={(event) => {
                                                setSelected(toggleRelation(selected, relation.name, event.target.checked))
                                                setPreview(null)
                                                setStaged(null)
                                            }}
                                            inputProps={{ 'aria-label': `${relation.name}, ${kindLabel(relation.kind)}` }}
                                        />
                                        <Box sx={{ minWidth: 0 }}>
                                            <Typography variant='body2' noWrap>
                                                {relation.name}
                                            </Typography>
                                            <Typography variant='caption' color='text.secondary'>
                                                {relation.isPartition ? 'Partitioned table' : kindLabel(relation.kind)}
                                            </Typography>
                                        </Box>
                                    </Box>
                                ))}
                            </Box>
                            {catalog?.nextCursor && (
                                <Button disabled={Boolean(busy)} onClick={() => loadCatalog({ cursor: catalog.nextCursor })}>
                                    {busy === 'more' ? 'Loading…' : 'Load more'}
                                </Button>
                            )}
                            {unavailable.length > 0 && (
                                <Alert
                                    severity='warning'
                                    action={
                                        <Button
                                            color='inherit'
                                            size='small'
                                            onClick={() => {
                                                setSelected(removeUnavailableSelections(selected, unavailable))
                                                setPreview(null)
                                                setStaged(null)
                                            }}
                                        >
                                            Remove all
                                        </Button>
                                    }
                                >
                                    <Stack gap={0.75}>
                                        <Typography variant='body2'>Unavailable selections: {unavailable.join(', ')}</Typography>
                                        <Stack direction='row' gap={0.5} flexWrap='wrap'>
                                            {unavailable.map((name) => (
                                                <Chip
                                                    key={name}
                                                    size='small'
                                                    label={name}
                                                    onDelete={() => {
                                                        setSelected(toggleRelation(selected, name, false))
                                                        setPreview(null)
                                                        setStaged(null)
                                                    }}
                                                />
                                            ))}
                                        </Stack>
                                    </Stack>
                                </Alert>
                            )}
                            <Typography variant='body2'>{selected.size} selected</Typography>
                        </Stack>
                    </Paper>
                    <Stack gap={2}>
                        <Paper variant='outlined' sx={{ p: 2 }}>
                            <Stack gap={1.5}>
                                <Typography variant='h5'>Suggestion assistant</Typography>
                                <Typography variant='caption' color='text.secondary'>
                                    Selected model: {settings?.llm?.provider || 'unconfigured'} / {settings?.llm?.model || 'unconfigured'}
                                </Typography>
                                <TextField
                                    size='small'
                                    label='Question for suggestions (optional)'
                                    value={question}
                                    onChange={(event) => setQuestion(event.target.value)}
                                    disabled={Boolean(busy)}
                                    multiline
                                    minRows={2}
                                />
                                <Stack direction='row' gap={1} flexWrap='wrap'>
                                    <Button
                                        size='small'
                                        variant='outlined'
                                        disabled={!catalog || !wired || Boolean(busy) || suggestCooldownSeconds > 0}
                                        onClick={() => requestSuggestions('role')}
                                    >
                                        Suggest for role
                                    </Button>
                                    <Button
                                        size='small'
                                        variant='outlined'
                                        disabled={!catalog || !wired || !question.trim() || Boolean(busy) || suggestCooldownSeconds > 0}
                                        onClick={() => requestSuggestions('question')}
                                    >
                                        Suggest for question
                                    </Button>
                                    {busy === 'suggest' && (
                                        <Button size='small' color='inherit' onClick={cancelSuggestions}>
                                            Cancel
                                        </Button>
                                    )}
                                </Stack>
                                {busy === 'suggest' && <CircularProgress size={20} />}
                                {suggestCooldownSeconds > 0 && (
                                    <Typography variant='caption' color='warning.main'>
                                        Rate limit active — retry available in {suggestCooldownSeconds}s.
                                    </Typography>
                                )}
                                {suggestions && (
                                    <Stack gap={1}>
                                        <Typography variant='caption' color='text.secondary'>
                                            Model: {suggestions.model?.provider} / {suggestions.model?.model} ·{' '}
                                            {suggestions.usage?.inputTokens !== null && suggestions.usage?.outputTokens !== null
                                                ? `Usage: ${suggestions.usage.inputTokens} in / ${suggestions.usage.outputTokens} out`
                                                : `Estimated input: ${suggestions.usage?.estimatedInputTokens ?? 0} tokens`}
                                        </Typography>
                                        {suggestions.catalogCoverage && (
                                            <Typography variant='caption' color='text.secondary'>
                                                Evaluated {suggestions.catalogCoverage.candidates} of {suggestions.catalogCoverage.total}{' '}
                                                relations
                                                {suggestions.catalogCoverage.omitted > 0
                                                    ? ` (${suggestions.catalogCoverage.omitted} omitted)`
                                                    : ''}
                                            </Typography>
                                        )}
                                        {suggestions.warnings?.length > 0 && (
                                            <Alert severity='info'>{suggestions.warnings.join(' ')}</Alert>
                                        )}
                                        {suggestions.rejected?.length > 0 && (
                                            <Typography variant='caption' color='text.secondary'>
                                                Filtered items:{' '}
                                                {suggestions.rejected.map((item) => `${item.code}: ${item.count}`).join(', ')}
                                            </Typography>
                                        )}
                                        {suggestions.suggestions?.length > 0 ? (
                                            <>
                                                <Button
                                                    size='small'
                                                    variant='contained'
                                                    onClick={() =>
                                                        stageSuggestions(suggestions.suggestions.map((item) => item.relation.name))
                                                    }
                                                >
                                                    Stage all suggested ({suggestions.suggestions.length})
                                                </Button>
                                                {suggestions.suggestions.map((item) => (
                                                    <Paper key={item.relation.name} variant='outlined' sx={{ p: 1 }}>
                                                        <Stack gap={0.5}>
                                                            <Stack
                                                                direction='row'
                                                                justifyContent='space-between'
                                                                alignItems='center'
                                                                gap={1}
                                                            >
                                                                <Typography variant='body2' fontWeight={600} noWrap>
                                                                    {item.relation.name}
                                                                </Typography>
                                                                <Button
                                                                    size='small'
                                                                    disabled={selected.has(item.relation.name)}
                                                                    onClick={() => stageSuggestions([item.relation.name])}
                                                                >
                                                                    {selected.has(item.relation.name) ? 'Staged' : 'Stage'}
                                                                </Button>
                                                            </Stack>
                                                            <Typography variant='caption' color='text.secondary'>
                                                                Model confidence: {Math.round((item.confidence || 0) * 100)}%
                                                            </Typography>
                                                            <Typography variant='body2'>{item.rationale}</Typography>
                                                            {item.citations?.length > 0 && (
                                                                <Typography variant='caption' color='text.secondary'>
                                                                    Citations:{' '}
                                                                    {item.citations
                                                                        .map((cite) => `${cite.relation} (${cite.columns.join(', ')})`)
                                                                        .join('; ')}
                                                                </Typography>
                                                            )}
                                                        </Stack>
                                                    </Paper>
                                                ))}
                                            </>
                                        ) : (
                                            <Typography variant='body2' color='text.secondary'>
                                                No catalog relations matched this request.
                                            </Typography>
                                        )}
                                        {suggestions.starterQuestions?.length > 0 && (
                                            <Stack gap={0.25}>
                                                <Typography variant='caption' fontWeight={600}>
                                                    Starter question hints
                                                </Typography>
                                                {suggestions.starterQuestions.map((hint, idx) => (
                                                    <Typography key={idx} variant='caption' color='text.secondary'>
                                                        • {hint}
                                                    </Typography>
                                                ))}
                                            </Stack>
                                        )}
                                    </Stack>
                                )}
                            </Stack>
                        </Paper>
                        <Paper variant='outlined' sx={{ p: 2 }}>
                            <Stack gap={1.5}>
                                <Typography variant='h5'>Mapping preview</Typography>
                                <Button
                                    variant='outlined'
                                    disabled={!catalog || Boolean(busy) || hasMultipleAnalystConnections || !wired}
                                    onClick={previewSync}
                                >
                                    {busy === 'preview' ? 'Previewing…' : 'Preview sync'}
                                </Button>
                                {busy === 'preview' && <CircularProgress size={20} />}
                                {preview && (
                                    <>
                                        <Typography variant='body2'>Changes: {preview.plan.changes.length}</Typography>
                                        <Typography variant='body2'>Splits: {preview.plan.splits.length}</Typography>
                                        <Typography variant='body2'>Blockers: {preview.plan.blockers.length}</Typography>
                                        <Typography variant='body2'>Affected saved queries: {preview.affectedPins}</Typography>
                                        <Button variant='contained' disabled={preview.plan.blockers.length > 0} onClick={apply}>
                                            Apply mapping changes
                                        </Button>
                                    </>
                                )}
                            </Stack>
                        </Paper>
                        <Alert severity='info'>
                            After Apply, use the normal Canvas Save. Query Lab does not publish or save separately.
                        </Alert>
                    </Stack>
                </Box>
            </Stack>
        </Box>
    )
}

QueryLabWorkbench.propTypes = {
    nodes: PropTypes.array.isRequired,
    edges: PropTypes.array.isRequired,
    chatflow: PropTypes.object.isRequired,
    settings: PropTypes.object.isRequired,
    draftStatus: PropTypes.object,
    editorRevision: PropTypes.number,
    onApply: PropTypes.func.isRequired
}

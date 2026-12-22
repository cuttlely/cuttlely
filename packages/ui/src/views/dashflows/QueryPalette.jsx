import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { chartLabels } from './GuidedCard'
import QueryPreviewThumb from './QueryPreviewThumb'
import {
    columnRole,
    dedupeQueries,
    humanizeQueryTitle,
    inferCard,
    matchesQuery,
    normalizeCatalogItem,
    normalizeQueryName,
    titleDifferentiatorMap,
    splitAndSortQueries,
    tooltipForQuery
} from './queryPalette'

const PAGE_SIZE = 24
const MAX_PREVIEW_BATCH = 8
const SEARCH_DEBOUNCE_MS = 200

const paletteSessionCache = new Map()

export function clearQueryPaletteClientCache() {
    paletteSessionCache.clear()
}

function inputTypeForParam(param) {
    const type = String(param?.type || '').toLowerCase()
    if (type === 'date') return 'date'
    if (columnRole({ type }) === 'number') return 'number'
    return 'text'
}

function mergePreviewIntoItem(item, previewItem) {
    if (!previewItem) return item
    return {
        ...item,
        status: previewItem.status ?? item.status,
        preview: previewItem.preview !== undefined ? previewItem.preview : item.preview,
        missingParams: previewItem.missingParams !== undefined ? previewItem.missingParams : item.missingParams,
        message: previewItem.message !== undefined ? previewItem.message : item.message,
        params: Array.isArray(previewItem.params) && previewItem.params.length ? previewItem.params : item.params,
        columns: Array.isArray(previewItem.columns) && previewItem.columns.length ? previewItem.columns : item.columns,
        key: item.key,
        specialist: item.specialist || previewItem.specialist || '',
        ready: item.ready,
        copies: item.copies ?? 1,
        aliasKeys: Array.isArray(item.aliasKeys) ? item.aliasKeys : [],
        appliedParams: previewItem.appliedParams ?? item.appliedParams
    }
}

export default function QueryPalette({
    client,
    harness,
    harnesses = [],
    locked = false,
    onChangeHarness,
    onPlace,
    onQueriesLoaded,
    disabled = false,
    noRoom = false,
    editing = true,
    announcement = ''
}) {
    const [search, setSearch] = useState('')
    const [appliedSearch, setAppliedSearch] = useState('')
    const [queries, setQueries] = useState([])
    const [readyCount, setReadyCount] = useState(0)
    const [untestedCount, setUntestedCount] = useState(0)
    const [loading, setLoading] = useState(false)
    const [rateLimited, setRateLimited] = useState(false)
    const [loadError, setLoadError] = useState('')
    const [showUntested, setShowUntested] = useState(false)
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
    const [untestedVisibleCount, setUntestedVisibleCount] = useState(PAGE_SIZE)
    const [activePreviewKeys, setActivePreviewKeys] = useState(() => new Set())
    const [retryNonce, setRetryNonce] = useState(0)
    const [paramPrompt, setParamPrompt] = useState(null)
    const [paramValues, setParamValues] = useState({})
    const [paramBusy, setParamBusy] = useState(false)
    const [paramError, setParamError] = useState('')

    const catalogAbortRef = useRef(null)
    const previewAbortRef = useRef(null)
    const previewInFlightRef = useRef(false)
    const sentinelRef = useRef(null)
    const listRef = useRef(null)
    const [visibleReadyKeys, setVisibleReadyKeys] = useState(() => new Set())

    const commitCache = useCallback(
        (targetHarness, nextState) => {
            if (!targetHarness) return
            paletteSessionCache.set(targetHarness, nextState)
            onQueriesLoaded?.(targetHarness, nextState.queries)
        },
        [onQueriesLoaded]
    )

    const loadCatalog = useCallback(
        async (targetHarness) => {
            if (!client || typeof client.get !== 'function' || !targetHarness || targetHarness.startsWith('upload:')) return
            catalogAbortRef.current?.abort()
            previewAbortRef.current?.abort()
            previewInFlightRef.current = false
            setActivePreviewKeys(new Set())

            const controller = new AbortController()
            catalogAbortRef.current = controller
            setLoading(true)
            setLoadError('')
            setRateLimited(false)

            try {
                let rawItems = []
                let serverReadyCount = null
                let serverUntestedCount = null
                try {
                    const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(targetHarness) + '/queries', {
                        signal: controller.signal
                    })
                    rawItems = Array.isArray(data?.queries) ? data.queries : []
                    if (typeof data?.readyCount === 'number') serverReadyCount = data.readyCount
                    if (typeof data?.untestedCount === 'number') serverUntestedCount = data.untestedCount
                } catch (err) {
                    if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
                    if (err?.response?.status === 404) {
                        // Fallback for older servers without GET .../queries.
                        const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(targetHarness), {
                            signal: controller.signal
                        })
                        rawItems = Array.isArray(data?.sources) ? data.sources : []
                    } else {
                        throw err
                    }
                }
                if (controller.signal.aborted) return

                const { items: deduped } = dedupeQueries(rawItems.map(normalizeCatalogItem))
                const { ready, untested } = splitAndSortQueries(deduped)
                const merged = [...ready, ...untested]
                const nextReadyCount = serverReadyCount ?? ready.length
                const nextUntestedCount = serverUntestedCount ?? untested.length
                const nextState = {
                    queries: merged,
                    total: merged.length,
                    readyCount: nextReadyCount,
                    untestedCount: nextUntestedCount
                }
                setQueries(merged)
                setReadyCount(nextReadyCount)
                setUntestedCount(nextUntestedCount)
                commitCache(targetHarness, nextState)
            } catch (err) {
                if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
                setLoadError('Could not load saved queries for this harness.')
            } finally {
                if (!controller.signal.aborted) setLoading(false)
            }
        },
        [client, commitCache]
    )

    // Debounce search input by 200ms; clearing resets immediately.
    useEffect(() => {
        if (!search.trim()) {
            setAppliedSearch('')
            return
        }
        const timer = setTimeout(() => setAppliedSearch(search.trim()), SEARCH_DEBOUNCE_MS)
        return () => clearTimeout(timer)
    }, [search])

    // Reset window and disclosure on harness change, and load catalog.
    useEffect(() => {
        setParamPrompt(null)
        setShowUntested(false)
        setVisibleCount(PAGE_SIZE)
        setUntestedVisibleCount(PAGE_SIZE)
        setRateLimited(false)
        setLoadError('')
        if (!harness || harness.startsWith('upload:')) {
            setQueries([])
            setReadyCount(0)
            setUntestedCount(0)
            return
        }
        const cached = paletteSessionCache.get(harness)
        if (cached) {
            setQueries(cached.queries)
            setReadyCount(cached.readyCount)
            setUntestedCount(cached.untestedCount)
            onQueriesLoaded?.(harness, cached.queries)
            return
        }
        loadCatalog(harness)
        return () => {
            catalogAbortRef.current?.abort()
            previewAbortRef.current?.abort()
            previewInFlightRef.current = false
        }
    }, [harness, loadCatalog, onQueriesLoaded])

    useEffect(() => {
        setVisibleCount(PAGE_SIZE)
        setUntestedVisibleCount(PAGE_SIZE)
    }, [appliedSearch])

    const { ready: readyItems, untested: untestedItems } = useMemo(() => splitAndSortQueries(queries), [queries])

    const duplicateNameSet = useMemo(() => {
        const counts = new Map()
        for (const q of queries) {
            const norm = normalizeQueryName(q?.name)
            if (!norm) continue
            counts.set(norm, (counts.get(norm) || 0) + 1)
        }
        const dupes = new Set()
        for (const [norm, count] of counts.entries()) {
            if (count > 1) dupes.add(norm)
        }
        return dupes
    }, [queries])

    const readyMatches = useMemo(() => {
        if (!appliedSearch) return readyItems
        return readyItems.filter((q) => matchesQuery(q, appliedSearch))
    }, [readyItems, appliedSearch])

    const untestedMatches = useMemo(() => {
        if (!appliedSearch) return untestedItems
        return untestedItems.filter((q) => matchesQuery(q, appliedSearch))
    }, [untestedItems, appliedSearch])

    const readyDiffMap = useMemo(() => titleDifferentiatorMap(readyMatches), [readyMatches])
    const untestedDiffMap = useMemo(() => titleDifferentiatorMap(untestedMatches), [untestedMatches])

    const renderedReady = useMemo(() => readyMatches.slice(0, visibleCount), [readyMatches, visibleCount])
    const renderedReadySignature = renderedReady.map((q) => q.key).join('\n')

    // Track which rendered ready tiles actually intersect the scrolling list, so previews are
    // requested only for tiles the user can see. Without IntersectionObserver, only the first
    // batch of ready tiles is treated as visible.
    useEffect(() => {
        const list = listRef.current
        if (!list) {
            setVisibleReadyKeys((prev) => (prev.size ? new Set() : prev))
            return
        }
        const tiles = [...list.querySelectorAll('[data-qp-key]')]
        if (typeof IntersectionObserver !== 'function') {
            setVisibleReadyKeys(new Set(tiles.slice(0, MAX_PREVIEW_BATCH).map((el) => el.getAttribute('data-qp-key'))))
            return
        }
        const visible = new Set()
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    const key = entry.target.getAttribute('data-qp-key')
                    if (!key) continue
                    if (entry.isIntersecting) visible.add(key)
                    else visible.delete(key)
                }
                setVisibleReadyKeys((prev) => {
                    if (prev.size === visible.size && [...visible].every((k) => prev.has(k))) return prev
                    return new Set(visible)
                })
            },
            { root: list, rootMargin: '0px', threshold: 0 }
        )
        for (const tile of tiles) observer.observe(tile)
        return () => observer.disconnect()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [renderedReadySignature, loading, harness])

    // Advance windowed rendering via IntersectionObserver when sentinel enters view.
    useEffect(() => {
        const el = sentinelRef.current
        if (!el || typeof IntersectionObserver === 'undefined' || readyMatches.length <= visibleCount) return
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setVisibleCount((prev) => Math.min(readyMatches.length, prev + PAGE_SIZE))
                }
            },
            { rootMargin: '120px' }
        )
        observer.observe(el)
        return () => observer.disconnect()
    }, [readyMatches.length, visibleCount])

    // Batch-fetch previews ONLY for currently rendered ready tiles that are still pending.
    useEffect(() => {
        if (!harness || harness.startsWith('upload:') || !client || typeof client.post !== 'function') return
        if (loading || rateLimited || previewInFlightRef.current) return

        const pendingKeys = renderedReady
            .filter((q) => q.ready && q.status === 'pending' && visibleReadyKeys.has(q.key))
            .slice(0, MAX_PREVIEW_BATCH)
            .map((q) => q.key)

        if (!pendingKeys.length) return

        previewInFlightRef.current = true
        const controller = new AbortController()
        previewAbortRef.current = controller
        setActivePreviewKeys(new Set(pendingKeys))
        ;(async () => {
            try {
                const { data } = await client.post(
                    '/dashflows/sources/' + encodeURIComponent(harness) + '/query-previews',
                    { keys: pendingKeys },
                    { signal: controller.signal }
                )
                if (controller.signal.aborted) return
                const incoming = Array.isArray(data?.queries) ? data.queries : []
                const byKey = new Map(incoming.map((item) => [item.key, item]))
                const pendingSet = new Set(pendingKeys)

                setQueries((prev) => {
                    const merged = prev.map((item) => {
                        let matched = byKey.get(item.key)
                        if (!matched && Array.isArray(item.aliasKeys)) {
                            for (const alias of item.aliasKeys) {
                                if (byKey.has(alias)) {
                                    matched = byKey.get(alias)
                                    break
                                }
                            }
                        }
                        if (matched) return mergePreviewIntoItem(item, matched)
                        if (pendingSet.has(item.key) && item.status === 'pending') {
                            return { ...item, status: 'failed', message: 'Preview unavailable.' }
                        }
                        return item
                    })
                    commitCache(harness, {
                        queries: merged,
                        total: merged.length,
                        readyCount,
                        untestedCount
                    })
                    return merged
                })
            } catch (err) {
                if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
                if (err?.response?.status === 429) {
                    setRateLimited(true)
                } else {
                    const pendingSet = new Set(pendingKeys)
                    setQueries((prev) => {
                        const merged = prev.map((item) =>
                            pendingSet.has(item.key) && item.status === 'pending'
                                ? { ...item, status: 'failed', message: 'Preview unavailable.' }
                                : item
                        )
                        commitCache(harness, {
                            queries: merged,
                            total: merged.length,
                            readyCount,
                            untestedCount
                        })
                        return merged
                    })
                }
            } finally {
                previewInFlightRef.current = false
                if (!controller.signal.aborted) {
                    setActivePreviewKeys(new Set())
                }
            }
        })()
    }, [harness, client, loading, rateLimited, renderedReady, visibleReadyKeys, readyCount, untestedCount, commitCache, retryNonce])

    const handleTriggerPlace = (q) => {
        if (disabled || !editing || !q.ready || q.status === 'no_columns' || q.status === 'unavailable') return
        if (q.status === 'needs_params') {
            const missing = Array.isArray(q.missingParams) ? q.missingParams : []
            const defaults = {}
            for (const p of q.params || []) {
                if (missing.includes(p.name)) {
                    defaults[p.name] = p.default ?? (Array.isArray(p.allowedValues) ? p.allowedValues[0] : '') ?? ''
                }
            }
            setParamValues(defaults)
            setParamError('')
            setParamPrompt(q)
            return
        }
        onPlace?.(q, q.status === 'ready' ? q.preview : null, q.appliedParams)
    }

    const handleParamSubmit = async (e) => {
        e.preventDefault()
        if (!paramPrompt || paramBusy) return
        const missing = Array.isArray(paramPrompt.missingParams) ? paramPrompt.missingParams : []
        const submitted = {}
        for (const name of missing) {
            const val = paramValues[name]
            if (val === undefined || val === null || String(val).trim() === '') {
                setParamError('Fill in all required inputs.')
                return
            }
            submitted[name] = typeof val === 'string' ? val.trim() : val
        }
        setParamBusy(true)
        setParamError('')
        try {
            const { data } = await client.post('/dashflows/sources/' + encodeURIComponent(harness) + '/query-previews', {
                keys: [paramPrompt.key],
                params: { [paramPrompt.key]: submitted }
            })
            const updated = mergePreviewIntoItem(paramPrompt, { ...(data?.queries?.[0] || paramPrompt), appliedParams: submitted })
            setQueries((prev) => {
                const next = prev.map((item) => (item.key === updated.key ? updated : item))
                commitCache(harness, { queries: next, total: next.length, readyCount, untestedCount })
                return next
            })
            setParamPrompt(null)
            onPlace?.(updated, updated.status === 'ready' ? updated.preview : null, submitted)
        } catch (err) {
            setParamError(err?.response?.data?.message || 'Could not preview with those inputs.')
        } finally {
            setParamBusy(false)
        }
    }

    const renderTile = (q, diffMap) => {
        const title = humanizeQueryTitle(q)
        const inferred = inferCard(q, q.status === 'ready' ? q.preview : null)
        const kindLabel = chartLabels[inferred.kind] || inferred.kind
        const tileDisabled = disabled || !q.ready || q.status === 'no_columns' || q.status === 'unavailable'
        const canDrag =
            editing &&
            !disabled &&
            q.ready &&
            q.status !== 'no_columns' &&
            q.status !== 'unavailable' &&
            q.status !== 'needs_params' &&
            !noRoom
        const colCount = Array.isArray(q.columns) ? q.columns.length : 0
        const paramCount = Array.isArray(q.params) ? q.params.length : 0
        const rowCount = q.status === 'ready' && q.preview && typeof q.preview.count === 'number' ? q.preview.count : null
        const truncated = Boolean(q.preview?.truncated)
        const hasNameCollision = duplicateNameSet.has(normalizeQueryName(q.name))
        const titleDiff = diffMap?.get(q.key) || ''
        const isTileLoading = activePreviewKeys.has(q.key)

        return (
            <div key={q.key} data-qp-key={q.ready ? q.key : undefined} className={'vs-qp-tile' + (tileDisabled ? ' is-disabled' : '')}>
                <div
                    role='button'
                    tabIndex={tileDisabled ? -1 : 0}
                    aria-disabled={tileDisabled}
                    aria-label={'Add saved query ' + title + (titleDiff ? ' (' + titleDiff + ')' : '') + ' as ' + kindLabel}
                    title={tooltipForQuery(q, title, hasNameCollision)}
                    className='vs-qp-tile-main'
                    draggable={canDrag}
                    onDragStart={(e) => {
                        if (!canDrag) return
                        e.dataTransfer.setData('application/x-dashflow-query', JSON.stringify({ harness, key: q.key }))
                        e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onClick={() => handleTriggerPlace(q)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            handleTriggerPlace(q)
                        }
                    }}
                >
                    <strong className='vs-qp-tile-title'>{title}</strong>
                    <QueryPreviewThumb query={q} inferred={inferred} status={q.status} preview={q.preview} loading={isTileLoading} />
                    <div className='vs-qp-tile-meta'>
                        <span className='vs-qp-badge'>{kindLabel}</span>
                        <span>{colCount} cols</span>
                        {rowCount != null && (
                            <span>
                                {rowCount}
                                {truncated ? '+' : ''} rows
                            </span>
                        )}
                        {titleDiff ? (
                            <span className='vs-qp-specialist'>{titleDiff}</span>
                        ) : (
                            hasNameCollision && q.specialist && <span className='vs-qp-specialist'>{q.specialist}</span>
                        )}
                        {paramCount > 0 && <span className='vs-qp-param-badge'>{paramCount} params</span>}
                    </div>
                </div>
                <button
                    type='button'
                    className='vs-qp-add-btn'
                    aria-label={'Add ' + title}
                    disabled={tileDisabled}
                    onClick={(e) => {
                        e.stopPropagation()
                        handleTriggerPlace(q)
                    }}
                >
                    <IconPlus size={14} />
                </button>

                {paramPrompt?.key === q.key && (
                    <form className='vs-qp-popover' onSubmit={handleParamSubmit}>
                        <strong>Inputs</strong>
                        {(paramPrompt.missingParams || []).map((paramName) => {
                            const decl = (paramPrompt.params || []).find((p) => p.name === paramName) || {
                                name: paramName,
                                type: 'text'
                            }
                            return (
                                <label key={paramName}>
                                    <span>{paramName}</span>
                                    {Array.isArray(decl.allowedValues) && decl.allowedValues.length > 0 ? (
                                        <select
                                            aria-label={paramName}
                                            value={paramValues[paramName] ?? ''}
                                            onChange={(e) => setParamValues((prev) => ({ ...prev, [paramName]: e.target.value }))}
                                        >
                                            {decl.allowedValues.map((val) => (
                                                <option key={String(val)} value={String(val)}>
                                                    {String(val)}
                                                </option>
                                            ))}
                                        </select>
                                    ) : (
                                        <input
                                            aria-label={paramName}
                                            type={inputTypeForParam(decl)}
                                            value={paramValues[paramName] ?? ''}
                                            onChange={(e) => setParamValues((prev) => ({ ...prev, [paramName]: e.target.value }))}
                                        />
                                    )}
                                </label>
                            )
                        })}
                        {paramError && <p role='alert'>{paramError}</p>}
                        <div className='vs-qp-popover-actions'>
                            <button type='submit' disabled={paramBusy}>
                                {paramBusy ? 'Adding…' : 'Add'}
                            </button>
                            <button type='button' onClick={() => setParamPrompt(null)} disabled={paramBusy}>
                                Cancel
                            </button>
                        </div>
                    </form>
                )}
            </div>
        )
    }

    const headerCounts =
        harness && !loading && (readyCount > 0 || untestedCount > 0)
            ? appliedSearch
                ? `${readyMatches.length} of ${readyCount} ready`
                : `${readyCount} ready · ${untestedCount} untested`
            : ''

    const liveAnnouncement =
        announcement || (appliedSearch ? `${readyMatches.length} of ${readyCount} ready saved queries match ${appliedSearch}` : '')

    return (
        <section className='vs-qp' aria-label='Saved queries'>
            <div className='vs-qp-header'>
                <h3>Saved queries</h3>
                {headerCounts && <span className='vs-qp-counts'>{headerCounts}</span>}
            </div>
            <label className='vs-qp-harness'>
                <span>Harness</span>
                <select
                    aria-label='Harness'
                    value={harness || ''}
                    disabled={locked || disabled}
                    title={locked ? 'Bound charts keep their source. Start a new dashboard to use another harness.' : undefined}
                    onChange={(e) => {
                        const next = e.target.value
                        if (harness && harness !== next) paletteSessionCache.delete(harness)
                        onChangeHarness?.(next)
                    }}
                >
                    {!harness && <option value=''>Select a harness…</option>}
                    {harnesses.map((h) => (
                        <option key={h.name} value={h.name}>
                            {h.label || h.name}
                        </option>
                    ))}
                </select>
            </label>

            {harness && (
                <label className='vs-qp-search'>
                    <IconSearch size={14} />
                    <input
                        aria-label='Find a saved query'
                        placeholder='Search saved queries'
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </label>
            )}

            {rateLimited && (
                <div role='status' className='vs-qp-notice'>
                    <span>Previews are paused for a moment</span>
                    <button
                        type='button'
                        onClick={() => {
                            setRateLimited(false)
                            setRetryNonce((n) => n + 1)
                        }}
                    >
                        Retry
                    </button>
                </div>
            )}

            {loadError && (
                <div role='alert' className='vs-qp-notice'>
                    <span>{loadError}</span>
                    <button type='button' onClick={() => loadCatalog(harness)}>
                        Retry
                    </button>
                </div>
            )}

            {loading && !queries.length && (
                <div className='vs-qp-list'>
                    {[0, 1].map((idx) => (
                        <div key={idx} className='vs-qp-tile'>
                            <QueryPreviewThumb loading />
                        </div>
                    ))}
                </div>
            )}

            {!loading && harness && queries.length === 0 && !loadError && (
                <p className='vs-qp-empty'>
                    No saved queries in this harness yet. Test and publish a PostgreSQL query in this harness first.
                </p>
            )}

            {!loading && harness && !appliedSearch && readyCount === 0 && untestedCount > 0 && (
                <p className='vs-qp-empty'>No tested saved queries yet. Test pinned queries in Harness configuration to use them here.</p>
            )}

            {!loading && harness && appliedSearch && readyMatches.length === 0 && untestedMatches.length > 0 && (
                <p className='vs-qp-empty'>
                    No ready saved queries match. {untestedMatches.length} untested{' '}
                    {untestedMatches.length === 1 ? 'match is' : 'matches are'} hidden below.
                </p>
            )}

            {!loading && harness && appliedSearch && readyMatches.length === 0 && untestedMatches.length === 0 && queries.length > 0 && (
                <p className='vs-qp-empty'>No saved queries match “{appliedSearch}”.</p>
            )}

            {renderedReady.length > 0 && (
                <div className='vs-qp-list' ref={listRef}>
                    {renderedReady.map((q) => renderTile(q, readyDiffMap))}
                    {readyMatches.length > visibleCount && (
                        <div ref={sentinelRef} className='vs-qp-more-wrap'>
                            <button
                                type='button'
                                className='vs-qp-load-more'
                                onClick={() => setVisibleCount((prev) => Math.min(readyMatches.length, prev + PAGE_SIZE))}
                            >
                                Show more ({renderedReady.length}/{readyMatches.length})
                            </button>
                        </div>
                    )}
                </div>
            )}

            {!loading && untestedMatches.length > 0 && (
                <div className='vs-qp-untested-wrap'>
                    <button
                        type='button'
                        className='vs-qp-untested-toggle'
                        aria-expanded={showUntested}
                        aria-controls='vs-qp-untested'
                        onClick={() => setShowUntested((v) => !v)}
                    >
                        {showUntested ? 'Hide' : 'Show'} untested ({untestedMatches.length})
                    </button>
                    {showUntested && (
                        <>
                            <p className='vs-qp-untested-helper'>
                                Test these in Harness configuration → Test pinned queries to use them here.
                            </p>
                            <div id='vs-qp-untested' className='vs-qp-list vs-qp-list-untested'>
                                {untestedMatches.slice(0, untestedVisibleCount).map((q) => renderTile(q, untestedDiffMap))}
                                {untestedMatches.length > untestedVisibleCount && (
                                    <div className='vs-qp-more-wrap'>
                                        <button
                                            type='button'
                                            className='vs-qp-load-more'
                                            onClick={() =>
                                                setUntestedVisibleCount((prev) => Math.min(untestedMatches.length, prev + PAGE_SIZE))
                                            }
                                        >
                                            Show more ({Math.min(untestedVisibleCount, untestedMatches.length)}/{untestedMatches.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}

            <div className='vs-sr-only' aria-live='polite'>
                {liveAnnouncement}
            </div>
        </section>
    )
}

QueryPalette.propTypes = {
    client: PropTypes.object,
    harness: PropTypes.string,
    harnesses: PropTypes.array,
    locked: PropTypes.bool,
    onChangeHarness: PropTypes.func,
    onPlace: PropTypes.func,
    onQueriesLoaded: PropTypes.func,
    disabled: PropTypes.bool,
    noRoom: PropTypes.bool,
    editing: PropTypes.bool,
    announcement: PropTypes.string
}

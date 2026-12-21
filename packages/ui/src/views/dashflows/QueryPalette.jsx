import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { chartLabels } from './GuidedCard'
import QueryPreviewThumb from './QueryPreviewThumb'
import { columnRole, humanizeQueryTitle, inferCard } from './queryPalette'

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
    const [queries, setQueries] = useState([])
    const [total, setTotal] = useState(0)
    const [nextKeys, setNextKeys] = useState([])
    const [loading, setLoading] = useState(false)
    const [loadingMore, setLoadingMore] = useState(false)
    const [rateLimited, setRateLimited] = useState(false)
    const [loadError, setLoadError] = useState('')
    const [paramPrompt, setParamPrompt] = useState(null)
    const [paramValues, setParamValues] = useState({})
    const [paramBusy, setParamBusy] = useState(false)
    const [paramError, setParamError] = useState('')
    const abortRef = useRef(null)
    const loadingMoreRef = useRef(false)

    const commitCache = useCallback(
        (targetHarness, nextState) => {
            if (!targetHarness) return
            paletteSessionCache.set(targetHarness, nextState)
            onQueriesLoaded?.(targetHarness, nextState.queries)
        },
        [onQueriesLoaded]
    )

    const fetchBatch = useCallback(
        async (targetHarness, keysToFetch, append = false) => {
            if (!client || typeof client.post !== 'function' || !targetHarness || targetHarness.startsWith('upload:')) return
            if (!append) {
                abortRef.current?.abort()
                const controller = new AbortController()
                abortRef.current = controller
                setLoading(true)
                setLoadError('')
                setRateLimited(false)
                try {
                    const { data } = await client.post(
                        '/dashflows/sources/' + encodeURIComponent(targetHarness) + '/query-previews',
                        keysToFetch ? { keys: keysToFetch } : {},
                        { signal: controller.signal }
                    )
                    if (controller.signal.aborted) return
                    const nextState = {
                        total: data?.total || 0,
                        nextKeys: Array.isArray(data?.nextKeys) ? data.nextKeys : [],
                        queries: Array.isArray(data?.queries) ? data.queries : []
                    }
                    setQueries(nextState.queries)
                    setTotal(nextState.total)
                    setNextKeys(nextState.nextKeys)
                    commitCache(targetHarness, nextState)
                } catch (err) {
                    if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return
                    if (err?.response?.status === 429) {
                        setRateLimited(true)
                        // Keep metadata tiles usable if not yet loaded.
                        try {
                            const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(targetHarness), {
                                signal: controller.signal
                            })
                            if (!controller.signal.aborted && Array.isArray(data?.sources)) {
                                const fallback = data.sources.map((src) => ({
                                    ...src,
                                    title: humanizeQueryTitle(src),
                                    status: Array.isArray(src.columns) && src.columns.length ? 'failed' : 'no_columns'
                                }))
                                setQueries(fallback)
                                setTotal(fallback.length)
                                setNextKeys([])
                                commitCache(targetHarness, { total: fallback.length, nextKeys: [], queries: fallback })
                            }
                        } catch {
                            /* Keep current tiles. */
                        }
                    } else {
                        setLoadError('Could not load saved queries for this harness.')
                    }
                } finally {
                    if (!controller.signal.aborted) setLoading(false)
                }
                return
            }

            if (loadingMoreRef.current || !keysToFetch?.length) return
            loadingMoreRef.current = true
            setLoadingMore(true)
            setRateLimited(false)
            try {
                const { data } = await client.post(
                    '/dashflows/sources/' + encodeURIComponent(targetHarness) + '/query-previews',
                    { keys: keysToFetch.slice(0, 8) },
                    { signal: abortRef.current?.signal }
                )
                const incoming = Array.isArray(data?.queries) ? data.queries : []
                const moreKeys = Array.isArray(data?.nextKeys) ? data.nextKeys : []
                setQueries((prev) => {
                    const map = new Map(prev.map((item) => [item.key, item]))
                    for (const item of incoming) map.set(item.key, item)
                    const merged = [...map.values()]
                    const nextState = { total: data?.total ?? merged.length, nextKeys: moreKeys, queries: merged }
                    commitCache(targetHarness, nextState)
                    return merged
                })
                setTotal(data?.total ?? 0)
                setNextKeys(moreKeys)
            } catch (err) {
                if (err?.response?.status === 429) setRateLimited(true)
            } finally {
                loadingMoreRef.current = false
                setLoadingMore(false)
            }
        },
        [client, commitCache]
    )

    useEffect(() => {
        setParamPrompt(null)
        if (!harness || harness.startsWith('upload:')) {
            setQueries([])
            setTotal(0)
            setNextKeys([])
            return
        }
        const cached = paletteSessionCache.get(harness)
        if (cached) {
            setQueries(cached.queries)
            setTotal(cached.total)
            setNextKeys(cached.nextKeys)
            onQueriesLoaded?.(harness, cached.queries)
            return
        }
        fetchBatch(harness, undefined, false)
        return () => {
            abortRef.current?.abort()
        }
    }, [harness, fetchBatch, onQueriesLoaded])

    const filtered = useMemo(() => {
        const needle = search.trim().toLowerCase()
        if (!needle) return queries
        return queries.filter((q) => {
            const title = humanizeQueryTitle(q)
            const cols = Array.isArray(q.columns) ? q.columns.map((c) => c.name).join(' ') : ''
            return [title, q.purpose, q.name, cols].join(' ').toLowerCase().includes(needle)
        })
    }, [queries, search])

    const handleTriggerPlace = (q) => {
        if (disabled || !editing || q.status === 'no_columns' || q.status === 'unavailable') return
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
            const updated = { ...(data?.queries?.[0] || paramPrompt), appliedParams: submitted }
            setQueries((prev) => {
                const next = prev.map((item) => (item.key === updated.key ? updated : item))
                commitCache(harness, { total, nextKeys, queries: next })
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

    const handleListScroll = (e) => {
        const el = e.currentTarget
        if (nextKeys.length > 0 && !loadingMore && el.scrollHeight - el.scrollTop - el.clientHeight < 64) {
            fetchBatch(harness, nextKeys, true)
        }
    }

    return (
        <section className='vs-qp' aria-label='Saved queries'>
            <h3>Saved queries</h3>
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
                    <button type='button' onClick={() => fetchBatch(harness, undefined, false)}>
                        Retry
                    </button>
                </div>
            )}

            {loadError && (
                <div role='alert' className='vs-qp-notice'>
                    <span>{loadError}</span>
                    <button type='button' onClick={() => fetchBatch(harness, undefined, false)}>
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

            {filtered.length > 0 && (
                <div className='vs-qp-list' onScroll={handleListScroll}>
                    {filtered.map((q) => {
                        const title = humanizeQueryTitle(q)
                        const inferred = inferCard(q, q.status === 'ready' ? q.preview : null)
                        const kindLabel = chartLabels[inferred.kind] || inferred.kind
                        const tileDisabled = disabled || q.status === 'no_columns' || q.status === 'unavailable'
                        const canDrag =
                            editing &&
                            !disabled &&
                            q.status !== 'no_columns' &&
                            q.status !== 'unavailable' &&
                            q.status !== 'needs_params' &&
                            !noRoom
                        const colCount = Array.isArray(q.columns) ? q.columns.length : 0
                        const paramCount = Array.isArray(q.params) ? q.params.length : 0
                        return (
                            <div key={q.key} className={'vs-qp-tile' + (tileDisabled ? ' is-disabled' : '')}>
                                <div
                                    role='button'
                                    tabIndex={tileDisabled ? -1 : 0}
                                    aria-disabled={tileDisabled}
                                    aria-label={'Add saved query ' + title + ' as ' + kindLabel}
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
                                    <div className='vs-qp-tile-head'>
                                        <strong className='vs-qp-tile-title'>{title}</strong>
                                        <span className='vs-qp-badge'>{kindLabel}</span>
                                    </div>
                                    <QueryPreviewThumb
                                        query={q}
                                        inferred={inferred}
                                        status={q.status}
                                        preview={q.preview}
                                        loading={false}
                                    />
                                    <div className='vs-qp-tile-meta'>
                                        <span>{colCount} cols</span>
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
                                                            onChange={(e) =>
                                                                setParamValues((prev) => ({ ...prev, [paramName]: e.target.value }))
                                                            }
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
                                                            onChange={(e) =>
                                                                setParamValues((prev) => ({ ...prev, [paramName]: e.target.value }))
                                                            }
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
                    })}
                </div>
            )}

            {nextKeys.length > 0 && (
                <button
                    type='button'
                    className='vs-qp-load-more'
                    disabled={loadingMore}
                    onClick={() => fetchBatch(harness, nextKeys, true)}
                >
                    {loadingMore ? 'Loading…' : `Load more (${queries.length}/${total})`}
                </button>
            )}

            <div className='vs-sr-only' aria-live='polite'>
                {announcement}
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

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import apiClient from '@/api/client'
import { humanizeQueryTitle, matchesQuery, normalizeCatalogItem, titleDifferentiatorMap } from './queryPalette'
import { fieldCompatibility, previousCatalogSource } from './paramControls'
import { columnRole } from '../../../../harness/dashflow-card-contract.mjs'

export default function SourcePicker({ client = apiClient, harness, kind, card = {}, sources, onChange, onLoaded }) {
    const id = useId()
    const input = useRef(null)
    const cache = useRef(new Map())
    const loadedCallback = useRef(onLoaded)
    loadedCallback.current = onLoaded
    const [catalog, setCatalog] = useState([])
    const [missing, setMissing] = useState(false)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [search, setSearch] = useState('')
    const [open, setOpen] = useState(false)
    const [active, setActive] = useState(null)
    const current = card.source
    useEffect(() => {
        let alive = true
        setActive(null)
        setSearch('')
        const upload = harness?.startsWith('upload:')
        if (upload) {
            if (!Array.isArray(sources)) {
                setLoading(true)
                setCatalog([])
                setMissing(false)
                return
            }
            const items = sources.map(normalizeCatalogItem)
            setLoading(false)
            setCatalog(items)
            setMissing(!!current && !items.some((item) => item.key === current || item.aliasKeys?.includes(current)))
            return
        }
        if (!harness) return
        const key = JSON.stringify([harness, kind])
        if (!cache.current.has(key))
            cache.current.set(
                key,
                client
                    .get('/dashflows/sources/' + encodeURIComponent(harness) + '/queries', {
                        params: { readyOnly: true, kind, ...(current ? { current } : {}) }
                    })
                    .catch((e) => {
                        cache.current.delete(key)
                        throw e
                    })
            )
        setLoading(true)
        setError('')
        cache.current
            .get(key)
            .then(({ data }) => {
                if (!alive) return
                const items = (data.items || data.queries || []).map(normalizeCatalogItem)
                setCatalog(items)
                setMissing(!!data.currentMissing)
                loadedCallback.current?.(items)
            })
            .catch(() => {
                if (alive) setError('Could not load tested sources.')
            })
            .finally(() => {
                if (alive) setLoading(false)
            })
        return () => {
            alive = false
        }
        // Current changes use the loaded catalog; typing never fetches.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [client, harness, kind, sources])
    const isCurrent = (item) => item.key === current || item.aliasKeys?.includes(current)
    const items = useMemo(
        () => catalog.map((item) => ({ ...item, compatibility: item.compatibility || fieldCompatibility(kind, item.columns) })),
        [catalog, kind]
    )
    const visible = items
        .filter((item) => isCurrent(item) || matchesQuery(item, search))
        .sort((a, b) => {
            const group = (item) => (isCurrent(item) ? 0 : item.compatibility.compatible ? 1 : 2)
            return group(a) - group(b) || humanizeQueryTitle(a).localeCompare(humanizeQueryTitle(b)) || a.key.localeCompare(b.key)
        })
    const tags = titleDifferentiatorMap(items)
    const choose = (item) => {
        onChange(item, previousCatalogSource(items, card), items)
        setActive(null)
        setOpen(false)
        setSearch('')
    }
    const unavailable = !!current && !items.some(isCurrent) && (missing || !loading)
    useEffect(() => {
        if (!open || active === null) return
        document.getElementById(id + '-option-' + active)?.scrollIntoView?.({ block: 'nearest' })
    }, [active, open, id])
    return (
        <div
            className='df-source-picker'
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                    setOpen(false)
                    setActive(null)
                }
            }}
        >
            <label htmlFor={id}>Tested source</label>
            <input
                id={id}
                ref={input}
                role='combobox'
                aria-autocomplete='list'
                autoComplete='off'
                aria-expanded={open}
                aria-controls={id + '-list'}
                aria-activedescendant={open && active !== null && visible[active] ? id + '-option-' + active : undefined}
                value={search}
                placeholder={humanizeQueryTitle(items.find(isCurrent) || {})}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                    setSearch(e.target.value)
                    setActive(null)
                    setOpen(true)
                }}
                onKeyDown={(e) => {
                    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                        e.preventDefault()
                        e.stopPropagation()
                        setOpen(true)
                        if (!visible.length) return
                        setActive(
                            e.key === 'Home'
                                ? 0
                                : e.key === 'End'
                                ? visible.length - 1
                                : active === null
                                ? e.key === 'ArrowUp'
                                    ? visible.length - 1
                                    : 0
                                : (active + (e.key === 'ArrowUp' ? -1 : 1) + visible.length) % visible.length
                        )
                    } else if (e.key === 'Enter') {
                        e.preventDefault()
                        e.stopPropagation()
                        if (open && active !== null && visible[active]) choose(visible[active])
                    } else if (e.key === 'Escape') {
                        if (open) {
                            e.preventDefault()
                            e.stopPropagation()
                        }
                        setActive(null)
                        setOpen(false)
                    } else if (e.key === 'Tab') {
                        setActive(null)
                        setOpen(false)
                    }
                }}
            />
            <span className='df-sr-only' aria-live='polite'>
                {visible.length} results
            </span>
            {open && (
                <div className='df-source-results'>
                    {loading && <p role='status'>Loading tested sources…</p>}
                    {error && <p role='alert'>{error}</p>}
                    <ul id={id + '-list'} role='listbox' aria-label='Tested sources'>
                        {unavailable && (
                            <li role='option' aria-selected={false} aria-disabled='true'>
                                Current source is no longer available
                            </li>
                        )}
                        {visible.map((item, index) => (
                            <li
                                key={item.key}
                                id={id + '-option-' + index}
                                role='option'
                                aria-selected={isCurrent(item) || false}
                                className={!item.compatibility.compatible ? 'df-source-incompatible' : ''}
                                data-active={active === index}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => choose(item)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault()
                                        choose(item)
                                    }
                                }}
                            >
                                <strong>
                                    {humanizeQueryTitle(item)}
                                    {tags.has(item.key) && ' · ' + tags.get(item.key)}
                                </strong>
                                {isCurrent(item) && <span>Current</span>}
                                {isCurrent(item) && card.hash && item.hash !== card.hash && <span>Changed since this card was saved</span>}
                                <span>{(item.specialists || [item.specialist]).filter(Boolean).join(', ')}</span>
                                <span>{item.purpose}</span>
                                <small>
                                    {item.columns
                                        .slice(0, 6)
                                        .map((c) => c.name + ' (' + (c.role || columnRole(c.type)) + ')')
                                        .join(' · ')}{' '}
                                    · {item.params.length} parameters
                                </small>
                                <span>
                                    {item.compatibility.compatible ? 'Fits this card · ' : ''}
                                    {item.compatibility.explanation}
                                </span>
                                {item.compatibility.compatible && (
                                    <small>Matching field types does not confirm the business meaning.</small>
                                )}
                            </li>
                        ))}
                    </ul>
                    {!loading && !error && !items.length && (
                        <p>No eligible sources. Test and publish a PostgreSQL query in this harness first.</p>
                    )}
                    {!loading && items.length > 0 && !items.some((item) => matchesQuery(item, search)) && (
                        <p>
                            No matching sources.{' '}
                            <button
                                type='button'
                                onClick={() => {
                                    setSearch('')
                                    setActive(null)
                                    input.current?.focus()
                                }}
                            >
                                Clear search
                            </button>
                        </p>
                    )}
                </div>
            )}
        </div>
    )
}
SourcePicker.propTypes = {
    client: PropTypes.object,
    harness: PropTypes.string,
    kind: PropTypes.string.isRequired,
    card: PropTypes.object,
    sources: PropTypes.array,
    onChange: PropTypes.func.isRequired,
    onLoaded: PropTypes.func
}

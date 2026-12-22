import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { CardSample } from './AssistedDashboard'

const DESIGN_WIDTH = 320
const MAX_CHART_CATEGORIES = 6

export default function QueryPreviewThumb({ query, inferred, status, preview, loading }) {
    const thumbRef = useRef(null)
    const [thumbWidth, setThumbWidth] = useState(220)

    useEffect(() => {
        const el = thumbRef.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const measure = () => {
            const w = el.clientWidth || el.getBoundingClientRect?.().width || 220
            if (w > 0) setThumbWidth(w)
        }
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(el)
        return () => ro.disconnect()
    }, [status, loading])

    const compactPreview = useMemo(() => {
        if (!preview || !Array.isArray(preview.rows)) return preview
        if (inferred?.kind && inferred.kind !== 'table' && inferred.kind !== 'metric' && preview.rows.length > MAX_CHART_CATEGORIES) {
            const sliced = preview.rows.slice(0, MAX_CHART_CATEGORIES)
            return { ...preview, rows: sliced, count: sliced.length }
        }
        return preview
    }, [preview, inferred?.kind])

    if (loading) {
        return <div className='vs-qp-thumb vs-qp-skeleton' aria-hidden='true' />
    }
    if (status === 'ready' && compactPreview) {
        const scale = Math.min(1, Math.max(0.45, thumbWidth / DESIGN_WIDTH))
        return (
            <div ref={thumbRef} className='vs-qp-thumb vs-qp-thumb-live' aria-hidden='true'>
                <div
                    className='vs-qp-thumb-scale'
                    style={{
                        '--qp-thumb-scale': String(scale),
                        width: DESIGN_WIDTH + 'px',
                        transform: `scale(${scale})`,
                        transformOrigin: 'top left'
                    }}
                >
                    <CardSample card={inferred} preview={compactPreview} compact />
                </div>
            </div>
        )
    }
    if (status === 'no_columns') {
        return (
            <div className='vs-qp-thumb vs-qp-thumb-empty' aria-hidden='true'>
                <span>Re-test this saved query to use it</span>
            </div>
        )
    }
    const cols = Array.isArray(query?.columns) ? query.columns.slice(0, 4) : []
    const note =
        status === 'needs_params'
            ? 'Needs inputs: ' + (query?.missingParams || []).join(', ')
            : status === 'pending'
            ? 'Loading preview…'
            : 'Preview unavailable'
    return (
        <div
            className='vs-qp-thumb vs-qp-thumb-meta'
            aria-hidden='true'
            title={status === 'failed' && query?.message ? query.message : undefined}
        >
            {cols.length > 0 && (
                <div className='vs-qp-chips'>
                    {cols.map((col) => (
                        <span key={col.name} className='vs-qp-chip'>
                            {col.name} · {col.type}
                        </span>
                    ))}
                </div>
            )}
            <span className='vs-qp-thumb-note'>{note}</span>
        </div>
    )
}

QueryPreviewThumb.propTypes = {
    query: PropTypes.object,
    inferred: PropTypes.object,
    status: PropTypes.string,
    preview: PropTypes.object,
    loading: PropTypes.bool
}

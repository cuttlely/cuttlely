import PropTypes from 'prop-types'
import { CardSample } from './AssistedDashboard'

export default function QueryPreviewThumb({ query, inferred, status, preview, loading }) {
    if (loading) {
        return <div className='vs-qp-thumb vs-qp-skeleton' aria-hidden='true' />
    }
    if (status === 'ready' && preview) {
        return (
            <div className='vs-qp-thumb' aria-hidden='true'>
                <CardSample card={inferred} preview={preview} />
            </div>
        )
    }
    if (status === 'no_columns') {
        return (
            <div className='vs-qp-thumb vs-qp-thumb-empty'>
                <span>Re-test this saved query to use it</span>
            </div>
        )
    }
    const cols = Array.isArray(query?.columns) ? query.columns.slice(0, 4) : []
    return (
        <div className='vs-qp-thumb vs-qp-thumb-meta'>
            {cols.length > 0 && (
                <div className='vs-qp-chips'>
                    {cols.map((col) => (
                        <span key={col.name} className='vs-qp-chip'>
                            {col.name} · {col.type}
                        </span>
                    ))}
                </div>
            )}
            <span className='vs-qp-thumb-note'>
                {status === 'needs_params' ? 'Needs inputs: ' + (query?.missingParams || []).join(', ') : 'Preview unavailable'}
            </span>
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

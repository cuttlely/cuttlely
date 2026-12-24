import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material'
import { IconArrowUpRight, IconLayoutDashboard } from '@tabler/icons-react'
import PropTypes from 'prop-types'

const titleOf = (item) => item.definition?.title || 'Untitled dashboard'

export default function DashboardLibrary({ dashboards, loaded, error, canPublish, busy, onArchive, onRestore, onDelete }) {
    const [pending, setPending] = useState(null)
    const confirmDelete = async () => {
        if (!pending) return
        const item = pending
        setPending(null)
        await onDelete(item)
    }
    return (
        <main className='df-root df-command df-library'>
            <div className='df-eyebrow'>
                <IconLayoutDashboard size={19} aria-hidden='true' />
                GRASP / DASHFLOWS
            </div>
            <header className='df-header'>
                <h1>My dashboards</h1>
            </header>
            <p className='df-library-actions'>
                <Link to='/dashflows'>+ New dashboard</Link>
                <Link to='/dashflows?advanced=1'>Import or use a spreadsheet</Link>
            </p>
            {error ? <Alert severity='error'>{error}</Alert> : null}
            {!loaded ? (
                <p role='status'>Loading dashboards…</p>
            ) : dashboards.length ? (
                <ul className='df-publications'>
                    {dashboards.map((item) => {
                        const title = titleOf(item)
                        const archived = Boolean(item.definition?.archived)
                        return (
                            <li key={item.id}>
                                <Link to={'/dashflows/' + encodeURIComponent(item.id)}>
                                    <IconLayoutDashboard size={24} aria-hidden='true' />
                                    <strong>
                                        {title}
                                        {archived ? ' (archived)' : ''}
                                    </strong>
                                    <IconArrowUpRight size={17} aria-hidden='true' />
                                </Link>
                                {canPublish ? (
                                    <div className='df-library-row-actions'>
                                        {archived ? (
                                            <>
                                                <Button disabled={busy} aria-label={'Restore ' + title} onClick={() => onRestore(item)}>
                                                    Restore
                                                </Button>
                                                <Button disabled={busy} aria-label={'Delete ' + title} onClick={() => setPending(item)}>
                                                    Delete
                                                </Button>
                                            </>
                                        ) : (
                                            <Button disabled={busy} aria-label={'Archive ' + title} onClick={() => onArchive(item)}>
                                                Archive
                                            </Button>
                                        )}
                                    </div>
                                ) : null}
                            </li>
                        )
                    })}
                </ul>
            ) : (
                <p>No dashboards yet. Start a new dashboard to add one.</p>
            )}
            <Dialog open={Boolean(pending)} onClose={() => setPending(null)} aria-labelledby='delete-dashboard-title'>
                <DialogTitle id='delete-dashboard-title'>Delete {pending ? titleOf(pending) : 'dashboard'}?</DialogTitle>
                <DialogContent>
                    This permanently deletes the dashboard. Saved evidence and version history go with it. Pinned queries on the source
                    stay.
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPending(null)}>Cancel</Button>
                    <Button color='error' disabled={busy} onClick={confirmDelete}>
                        Confirm
                    </Button>
                </DialogActions>
            </Dialog>
        </main>
    )
}

DashboardLibrary.propTypes = {
    dashboards: PropTypes.array,
    loaded: PropTypes.bool,
    error: PropTypes.string,
    canPublish: PropTypes.bool,
    busy: PropTypes.bool,
    onArchive: PropTypes.func,
    onRestore: PropTypes.func,
    onDelete: PropTypes.func
}

import { Link } from 'react-router-dom'
import { Alert } from '@mui/material'
import { IconArrowUpRight, IconLayoutDashboard } from '@tabler/icons-react'
import PropTypes from 'prop-types'

export default function DashboardLibrary({ dashboards, loaded, error }) {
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
            {error ? (
                <Alert severity='error'>{error}</Alert>
            ) : !loaded ? (
                <p role='status'>Loading dashboards…</p>
            ) : dashboards.length ? (
                <ul className='df-publications'>
                    {dashboards.map((item) => (
                        <li key={item.id}>
                            <Link to={'/dashflows/' + encodeURIComponent(item.id)}>
                                <IconLayoutDashboard size={24} aria-hidden='true' />
                                <strong>
                                    {item.definition?.title || 'Untitled dashboard'}
                                    {item.definition?.archived ? ' (archived)' : ''}
                                </strong>
                                <IconArrowUpRight size={17} aria-hidden='true' />
                            </Link>
                        </li>
                    ))}
                </ul>
            ) : (
                <p>No dashboards yet. Start a new dashboard to add one.</p>
            )}
        </main>
    )
}

DashboardLibrary.propTypes = {
    dashboards: PropTypes.array,
    loaded: PropTypes.bool,
    error: PropTypes.string
}

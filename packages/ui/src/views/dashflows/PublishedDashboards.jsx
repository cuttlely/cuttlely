import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Alert } from '@mui/material'
import { IconLayoutDashboard, IconArrowUpRight } from '@tabler/icons-react'
import client from '@/api/client'
import { useAuth } from '@/hooks/useAuth'

function personalBoards(rows) {
    return (Array.isArray(rows) ? rows : []).filter((row) => row?.definition?.visibility === 'personal' && row.can?.view)
}

export default function PublishedDashboards() {
    const { hasPermission } = useAuth()
    const canReadPublications = hasPermission('dashflows:view,chatflows:view')
    const [items, setItems] = useState(null)
    const [personal, setPersonal] = useState([])
    const [error, setError] = useState('')
    useEffect(() => {
        const controller = new AbortController()
        if (!canReadPublications) setItems([])
        else
            client
                .get('/dashflows/publications', { signal: controller.signal })
                .then(({ data }) => {
                    if (!controller.signal.aborted) setItems(data)
                })
                .catch(() => {
                    if (!controller.signal.aborted) setError('Could not load team dashboards.')
                })
        client
            .get('/dashflows', { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted) setPersonal(personalBoards(data))
            })
            .catch(() => {
                if (!controller.signal.aborted) setPersonal([])
            })
        return () => controller.abort()
    }, [canReadPublications])
    return (
        <main className='df-root df-command df-library'>
            <div className='df-eyebrow'>
                <IconLayoutDashboard size={19} aria-hidden='true' />
                GRASP / DASHFLOWS
            </div>
            <header className='df-header'>
                <h1>Team dashboards</h1>
            </header>
            {error ? (
                <Alert severity='error'>{error}</Alert>
            ) : !items ? (
                <p role='status'>Loading dashboards…</p>
            ) : (
                <>
                    {items.length ? (
                        <ul className='df-publications'>
                            {items.map((item) => (
                                <li key={item.id}>
                                    <Link to={'/dashboards/' + encodeURIComponent(item.id)}>
                                        <IconLayoutDashboard size={24} aria-hidden='true' />
                                        <strong>{item.title}</strong>
                                        {item.publishedAt && (
                                            <time dateTime={item.publishedAt}>
                                                Published{' '}
                                                {new Date(item.publishedAt).toLocaleDateString(undefined, {
                                                    year: 'numeric',
                                                    month: 'short',
                                                    day: 'numeric'
                                                })}
                                            </time>
                                        )}
                                        <IconArrowUpRight size={17} aria-hidden='true' />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p>No published dashboards are available to you in this team.</p>
                    )}
                    {personal.length > 0 && (
                        <ul className='df-publications'>
                            {personal.map((row) => (
                                <li key={row.id}>
                                    <Link to={'/dashflows/' + encodeURIComponent(row.id)}>
                                        <IconLayoutDashboard size={24} aria-hidden='true' />
                                        <strong>{row.definition.title}</strong>
                                        <IconArrowUpRight size={17} aria-hidden='true' />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </main>
    )
}

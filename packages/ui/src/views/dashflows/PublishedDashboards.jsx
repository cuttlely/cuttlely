import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Alert } from '@mui/material'
import client from '@/api/client'

export default function PublishedDashboards() {
    const [items, setItems] = useState(null)
    const [error, setError] = useState('')
    useEffect(() => {
        const controller = new AbortController()
        client
            .get('/dashflows/publications', { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted) setItems(data)
            })
            .catch(() => {
                if (!controller.signal.aborted) setError('Could not load team dashboards.')
            })
        return () => controller.abort()
    }, [])
    return (
        <main className='df-root df-command'>
            <h1>Team dashboards</h1>
            {error ? (
                <Alert severity='error'>{error}</Alert>
            ) : !items ? (
                <p>Loading dashboards…</p>
            ) : items.length ? (
                <ul>
                    {items.map((item) => (
                        <li key={item.id}>
                            <Link to={'/dashboards/' + encodeURIComponent(item.id)}>{item.title}</Link>
                        </li>
                    ))}
                </ul>
            ) : (
                <p>No published dashboards are available to you in this team.</p>
            )}
        </main>
    )
}

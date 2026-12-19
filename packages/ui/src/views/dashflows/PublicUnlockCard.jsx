import { useState } from 'react'
import PropTypes from 'prop-types'
import { IconLock } from '@tabler/icons-react'

export default function PublicUnlockCard({ title, publicToken, client, onUnlocked }) {
    const [password, setPassword] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState('')

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (!password || submitting) return
        setSubmitting(true)
        setError('')
        try {
            const { data } = await client.post(
                `/public-dashflows/${encodeURIComponent(publicToken)}/unlock`,
                { password },
                { withCredentials: true, skipAuthLogout: true }
            )
            onUnlocked(data)
        } catch (err) {
            const status = err?.response?.status
            const serverMessage = err?.response?.data?.message
            if (status === 429) {
                setError(serverMessage || 'Too many password attempts. Try again later.')
            } else if (status === 401) {
                setError(serverMessage || 'Incorrect password.')
            } else {
                setError(serverMessage || 'Could not unlock this dashboard. Try again.')
            }
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <main className='df-root df-public-unlock-shell'>
            <section className='df-public-unlock' aria-label='Protected dashboard unlock'>
                <div className='df-public-unlock-eyebrow'>
                    <IconLock size={16} aria-hidden='true' /> Protected dashboard
                </div>
                <h1>{title || 'Protected dashboard'}</h1>
                <p>Enter the dashboard password to view this published snapshot.</p>
                <form onSubmit={handleSubmit} className='df-public-unlock-form'>
                    <label htmlFor='df-public-password'>Password</label>
                    <input
                        id='df-public-password'
                        type='password'
                        autoComplete='current-password'
                        value={password}
                        disabled={submitting}
                        onChange={(e) => {
                            setPassword(e.target.value)
                            if (error) setError('')
                        }}
                        placeholder='Enter password'
                    />
                    {error && (
                        <p className='df-public-unlock-error' role='alert'>
                            {error}
                        </p>
                    )}
                    <button type='submit' className='df-public-unlock-submit' disabled={submitting || !password}>
                        {submitting ? 'Unlocking…' : 'Unlock'}
                    </button>
                </form>
            </section>
        </main>
    )
}

PublicUnlockCard.propTypes = {
    title: PropTypes.string,
    publicToken: PropTypes.string.isRequired,
    client: PropTypes.shape({
        post: PropTypes.func.isRequired
    }).isRequired,
    onUnlocked: PropTypes.func.isRequired
}

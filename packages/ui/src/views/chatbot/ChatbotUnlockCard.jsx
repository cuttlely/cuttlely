import { useState } from 'react'
import PropTypes from 'prop-types'
import { IconLock } from '@tabler/icons-react'

const styles = {
    shell: {
        minHeight: '100vh',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        boxSizing: 'border-box',
        backgroundColor: '#f8fafc',
        color: '#0f172a',
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    },
    card: {
        width: '100%',
        maxWidth: '400px',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        border: '1px solid #cbd5e1',
        borderRadius: '12px',
        padding: '28px 24px',
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
    },
    eyebrow: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontSize: '12px',
        fontWeight: 600,
        letterSpacing: '0.02em',
        color: '#475569'
    },
    title: {
        margin: 0,
        fontSize: '20px',
        fontWeight: 700,
        color: '#0f172a',
        lineHeight: 1.3
    },
    copy: {
        margin: 0,
        fontSize: '14px',
        color: '#475569',
        lineHeight: 1.5
    },
    label: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        fontSize: '13px',
        fontWeight: 600,
        color: '#0f172a'
    },
    input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '10px 12px',
        borderRadius: '8px',
        border: '1px solid #cbd5e1',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontSize: '14px'
    },
    error: {
        margin: 0,
        fontSize: '13px',
        fontWeight: 500,
        color: '#b91c1c'
    },
    button: {
        padding: '10px 16px',
        borderRadius: '8px',
        border: 'none',
        backgroundColor: '#0f172a',
        color: '#ffffff',
        fontSize: '14px',
        fontWeight: 600,
        cursor: 'pointer'
    }
}

export default function ChatbotUnlockCard({ title, chatflowId, unlockFn, onUnlocked }) {
    const [password, setPassword] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState('')

    const handleSubmit = async (event) => {
        event.preventDefault()
        if (!password || submitting) return
        setSubmitting(true)
        setError('')
        try {
            const doUnlock = unlockFn
            const response = await doUnlock(chatflowId, password)
            onUnlocked(response?.data || { unlocked: true })
        } catch (err) {
            const status = err?.response?.status
            const serverMessage = err?.response?.data?.message
            if (status === 429) {
                setError(serverMessage || 'Too many password attempts. Try again later.')
            } else if (status === 401) {
                setError(serverMessage || 'Incorrect password.')
            } else {
                setError(serverMessage || 'Could not unlock this chat. Try again.')
            }
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <main style={styles.shell}>
            <form style={styles.card} onSubmit={handleSubmit}>
                <div style={styles.eyebrow}>
                    <IconLock size={15} stroke={1.9} aria-hidden='true' />
                    <span>Protected chat</span>
                </div>
                <h1 style={styles.title}>{title || 'Protected chat'}</h1>
                <p style={styles.copy}>Enter the password to open this chat.</p>
                <label style={styles.label} htmlFor='chatbot-unlock-password'>
                    <span>Password</span>
                    <input
                        id='chatbot-unlock-password'
                        type='password'
                        autoComplete='current-password'
                        required
                        maxLength={128}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        style={styles.input}
                    />
                </label>
                {error ? (
                    <p role='alert' style={styles.error}>
                        {error}
                    </p>
                ) : null}
                <button type='submit' disabled={submitting || !password} style={styles.button}>
                    {submitting ? 'Unlocking…' : 'Unlock chat'}
                </button>
            </form>
        </main>
    )
}

ChatbotUnlockCard.propTypes = {
    title: PropTypes.string,
    chatflowId: PropTypes.string.isRequired,
    unlockFn: PropTypes.func.isRequired,
    onUnlocked: PropTypes.func.isRequired
}

import { useRef, useEffect, useState } from 'react'
import { Alert, Box, Button, TextField } from '@mui/material'
import PropTypes from 'prop-types'

// Only this draft owns the exchange. Keep the main input intact, even on a
// second clarification, failed request, or cancellation.
export function useClarification(original, initial = '') {
    const [turn, setTurn] = useState(initial ? { prompt: initial, base: original } : null)
    const [answer, setAnswer] = useState('')
    const base = turn?.base ?? original
    const request = turn && answer.trim() ? base + '\nAdditional detail: ' + answer.trim() + '\nIn reply to: ' + turn.prompt : base
    const tooLong = request.length > 2000
    const blocked = tooLong || !!(turn && !answer.trim())
    function ask(prompt, context, answered = request) {
        setTurn({ prompt, base: answered, context })
        setAnswer('')
    }
    function clear() {
        setTurn(null)
        setAnswer('')
    }
    return { turn, answer, setAnswer, request, tooLong, blocked, ask, clear }
}

export default function Clarification({ reply, busy, onContinue, onDismiss }) {
    const input = useRef(null)
    useEffect(() => {
        if (reply.turn && !busy) input.current?.focus()
    }, [reply.turn, busy])
    if (!reply.turn) return null
    const disabled = busy || reply.blocked
    const range = /past or next (\d{1,3}) days?\b/i.exec(reply.turn.prompt)
    const choices = range ? ['Past ', 'Next '].map((direction) => direction + range[1] + (range[1] === '1' ? ' day' : ' days')) : []
    return (
        <Alert
            severity='info'
            role='status'
            onClose={busy ? undefined : onDismiss}
            sx={{
                flex: '1 1 100%',
                minWidth: 0,
                alignItems: 'flex-start',
                '& .MuiAlert-message': { width: '100%', overflowWrap: 'anywhere' }
            }}
        >
            <strong>{reply.turn.prompt}</strong>
            {choices.length > 0 && (
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                    {choices.map((value) => (
                        <Button
                            size='small'
                            key={value}
                            disabled={busy}
                            variant={value === reply.answer ? 'contained' : 'outlined'}
                            onClick={() => {
                                reply.setAnswer(value)
                                input.current?.focus()
                            }}
                        >
                            {value}
                        </Button>
                    ))}
                </Box>
            )}
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mt: 1, flexWrap: 'wrap' }}>
                <TextField
                    inputRef={input}
                    size='small'
                    label='Your answer'
                    value={reply.answer}
                    sx={{ flex: '1 1 215px' }}
                    disabled={busy}
                    onChange={(e) => reply.setAnswer(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault()
                            if (!disabled) onContinue()
                        }
                    }}
                    error={reply.tooLong}
                    helperText={
                        reply.tooLong ? 'Shorten your answer or edit the original request.' : 'Your original request stays in place.'
                    }
                />
                <Button variant='contained' type='button' disabled={disabled} onClick={() => onContinue()}>
                    {reply.turn.context?.prepare ? 'Continue & save team query' : 'Continue'}
                </Button>
            </Box>
        </Alert>
    )
}
Clarification.propTypes = {
    reply: PropTypes.object.isRequired,
    busy: PropTypes.bool,
    onContinue: PropTypes.func.isRequired,
    onDismiss: PropTypes.func
}

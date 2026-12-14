import { useState } from 'react'
import PropTypes from 'prop-types'
import { Button, TextField } from '@mui/material'

export default function ReviewThread({ review, onChange }) {
    const [message, write] = useState('')
    const { messages = [], resolved = false } = review || {}
    return (
        <details open={!!review && !resolved}>
            <summary>
                Draft comments · {messages.length}
                {resolved ? ' · Resolved' : ''}
            </summary>
            <p>
                Only draft editors can see these comments. Apply the card settings and save the draft to share changes with other editors.
            </p>
            <ol>
                {messages.map((body, i) => (
                    <li key={i} style={{ overflowWrap: 'anywhere' }}>
                        {body}
                    </li>
                ))}
            </ol>
            {!resolved && messages.length < 12 && (
                <>
                    <TextField
                        fullWidth
                        multiline
                        label={messages.length ? 'Reply' : 'Comment'}
                        inputProps={{ maxLength: 500 }}
                        value={message}
                        onChange={(e) => write(e.target.value)}
                    />
                    <Button
                        disabled={!message.trim()}
                        onClick={() => {
                            onChange({ resolved: false, messages: [...messages, message.trim()] })
                            write('')
                        }}
                    >
                        Add comment
                    </Button>
                </>
            )}
            {!!messages.length && (
                <Button onClick={() => onChange({ ...review, resolved: !resolved })}>
                    {resolved ? 'Reopen discussion' : 'Resolve discussion'}
                </Button>
            )}
            {resolved && (
                <Button
                    onClick={() => {
                        onChange(undefined)
                        write('')
                    }}
                >
                    Clear resolved discussion
                </Button>
            )}
        </details>
    )
}
ReviewThread.propTypes = { review: PropTypes.object, onChange: PropTypes.func.isRequired }

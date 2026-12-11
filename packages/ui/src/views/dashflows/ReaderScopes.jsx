import { useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material'

export default function ReaderScopes({ audience, onClose, onApply }) {
    const [field, setField] = useState(audience?.field || '')
    const [text, setText] = useState(JSON.stringify(audience?.readers || [], null, 2))
    const [error, setError] = useState('')
    const apply = () => {
        try {
            const readers = JSON.parse(text)
            if (!field.trim() || !Array.isArray(readers) || !readers.length)
                throw new Error('Enter a scope column and at least one reader.')
            onApply({ field: field.trim(), readers })
        } catch (e) {
            setError(e.message)
        }
    }
    return (
        <Dialog open fullWidth onClose={onClose}>
            <DialogTitle>Publication audience</DialogTitle>
            <DialogContent className='df-form'>
                <p>
                    Each named team member can view rows matching their allowed values. Use a flat dataset with the same scope column on
                    every card.
                </p>
                <TextField label='Scope column' value={field} onChange={(e) => setField(e.target.value)} />
                <TextField
                    multiline
                    minRows={5}
                    label='Team reader IDs and allowed values'
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    helperText={'Example: [{"userId":"team-member-id","values":["EMEA"]}]'}
                />
                {error && <Alert severity='error'>{error}</Alert>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                {audience && <Button onClick={() => onApply(undefined)}>Use team audience</Button>}
                <Button onClick={apply}>Apply to draft</Button>
            </DialogActions>
        </Dialog>
    )
}
ReaderScopes.propTypes = { audience: PropTypes.object, onClose: PropTypes.func.isRequired, onApply: PropTypes.func.isRequired }

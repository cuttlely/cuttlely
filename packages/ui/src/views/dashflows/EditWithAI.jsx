import { useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material'
import client from '@/api/client'
import AiProposalProgress from './AiProposalProgress'
import { chartLabels } from './GuidedCard'

function outline(definition) {
    return {
        title: definition.title,
        theme: definition.theme || 'default',
        cards: definition.cards.map(({ title, kind, size, comparison }) => ({
            title,
            kind,
            size: size || 'standard',
            comparison: !!comparison
        }))
    }
}

function applyEdits(definition, edits) {
    const patch = {}
    const cards = [...definition.cards]
    for (const { target, field, value } of edits) {
        if (target === 'dashboard') {
            patch[field] = field === 'theme' && value === 'default' ? undefined : value
        } else if (field === 'remove') cards[target] = null
        else {
            const card = { ...cards[target], [field]: value }
            if (field === 'kind' && value !== cards[target].kind) delete card.view
            if (field === 'size') {
                delete card.width
                delete card.height
                if (value === 'standard') delete card.size
            }
            cards[target] = card
        }
    }
    return { ...patch, cards: cards.filter(Boolean) }
}

const labels = { title: 'Title', theme: 'Theme', size: 'Width', kind: 'Chart' }
const display = (field, value) => (field === 'kind' ? chartLabels[value] : String(value))

export default function EditWithAI({ definition, onClose, onUse, onAdd }) {
    const [question, setQuestion] = useState('')
    const [review, setReview] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    async function suggest() {
        setReview(null)
        setError('')
        setBusy(true)
        try {
            const dashboard = outline(definition)
            const { data } = await client.post('/dashflows/proposal', { mode: 'edit', harness: definition.harness, question, dashboard })
            setReview({ base: definition, dashboard, ...data })
        } catch (e) {
            setError(e.response?.data?.message || 'Could not prepare edits. Try again.')
        } finally {
            setBusy(false)
        }
    }
    const stale = review && review.base !== definition
    return (
        <Dialog open fullWidth maxWidth='sm' onClose={onClose} aria-labelledby='df-edit-ai-title'>
            <DialogTitle id='df-edit-ai-title'>Edit with AI</DialogTitle>
            <DialogContent className='df-form'>
                <TextField
                    label='What would you like to change?'
                    multiline
                    minRows={3}
                    inputProps={{ maxLength: 2000 }}
                    value={question}
                    disabled={busy}
                    placeholder='Make Regional sales full width, rename it Sales by region, and use the light theme.'
                    helperText='The harness model sees your request, dashboard title, card titles and display settings.'
                    onChange={(e) => {
                        setQuestion(e.target.value)
                        setReview(null)
                        setError('')
                    }}
                />
                {onAdd && (
                    <Button onClick={onAdd} disabled={busy}>
                        Add cards with AI
                    </Button>
                )}
                {error && <Alert severity='error'>{error}</Alert>}
                {stale ? (
                    <Alert severity='info'>The draft changed. Preview your edits again.</Alert>
                ) : review?.clarification ? (
                    <Alert severity='info'>{review.clarification}</Alert>
                ) : (
                    review?.edits && (
                        <section aria-label='Proposed changes'>
                            <h3>Proposed changes</h3>
                            <ul>
                                {review.edits.map(({ target, field, value }) => {
                                    const subject = target === 'dashboard' ? review.dashboard : review.dashboard.cards[target]
                                    return (
                                        <li key={target + '/' + field}>
                                            <strong>{target === 'dashboard' ? 'Dashboard' : subject.title}</strong>
                                            {' · '}
                                            {field === 'remove' ? (
                                                'Remove this card'
                                            ) : (
                                                <>
                                                    {labels[field]} from “{display(field, subject[field])}” to “{display(field, value)}”
                                                </>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        </section>
                    )
                )}
            </DialogContent>
            <DialogActions disableSpacing sx={{ flexWrap: 'wrap', gap: 1 }}>
                {busy && <AiProposalProgress label='Preparing your edits' />}
                <Button onClick={onClose}>Cancel</Button>
                <Button disabled={busy || !question.trim()} onClick={suggest}>
                    {busy ? 'Preparing preview…' : 'Preview edits'}
                </Button>
                {review?.edits && !stale && (
                    <Button variant='contained' onClick={() => onUse(applyEdits(definition, review.edits))}>
                        Apply to draft
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    )
}
EditWithAI.propTypes = {
    definition: PropTypes.object.isRequired,
    onClose: PropTypes.func.isRequired,
    onUse: PropTypes.func.isRequired,
    onAdd: PropTypes.func
}

import { useEffect, useRef, useState } from 'react'
import Clarification, { useClarification } from './Clarification'
import PropTypes from 'prop-types'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material'
import client from '@/api/client'
import { previewHelp } from './reportStarters'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import AiProposalProgress from './AiProposalProgress'
import { chartLabels } from './GuidedCard'

import { outline, applyEdits } from './studio'

const labels = { title: 'Title', theme: 'Theme', size: 'Width', kind: 'Chart' }
const display = (field, value) => (field === 'kind' ? chartLabels[value] : String(value))

export default function EditWithAI({ definition, onClose, onUse, onAdd, page, onBuild }) {
    const [question, setQuestion] = useState('')
    const [review, setReview] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const reply = useClarification(question)
    const pending = useRef(null)
    useEffect(() => () => pending.current?.abort(), [definition])
    async function suggest() {
        const controller = new AbortController()
        pending.current = controller
        setError('')
        if (!reply.turn || stale) setReview(null)
        setBusy(true)
        try {
            const dashboard = outline(definition)
            const { data } = await client.post(
                '/dashflows/proposal',
                {
                    mode: 'edit',
                    harness: definition.harness,
                    question: stale ? question : reply.request,
                    dashboard,
                    ...(page ? { page } : {})
                },
                { timeout: DASHFLOW_QUERY_TIMEOUT_MS, signal: controller.signal }
            )
            if (controller.signal.aborted) return
            if (data.clarification) reply.ask(data.clarification, undefined, stale ? question : reply.request)
            else reply.clear()
            if (page && (data.addCard || data.definition) && onAdd) {
                onAdd(reply.request, data)
                return
            }
            setReview({ base: definition, dashboard, ...data })
        } catch (e) {
            if (controller.signal.aborted) return
            setError(e.response ? previewHelp(e) : 'Could not prepare edits. Try again.')
        } finally {
            pending.current = null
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
                    helperText={
                        page
                            ? 'Describe an edit or a new chart. The designer model sees your request, titles, display settings and approved field descriptions. Rows stay private.'
                            : 'The designer model sees your request, dashboard title, card titles and display settings.'
                    }
                    onChange={(e) => {
                        reply.clear()
                        setQuestion(e.target.value)
                        setReview(null)
                        setError('')
                    }}
                />
                {onBuild && page && (
                    <Button onClick={() => onBuild(question)} disabled={busy}>
                        Plan multiple cards
                    </Button>
                )}
                {error && <Alert severity='error'>{error}</Alert>}
                {stale ? (
                    <Alert severity='info'>The draft changed. Preview your edits again.</Alert>
                ) : review?.clarification ? (
                    <Clarification
                        reply={reply}
                        busy={busy}
                        onContinue={suggest}
                        onDismiss={() => {
                            reply.clear()
                            setReview(null)
                        }}
                    />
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
                <Button disabled={busy || !question.trim() || (!stale && reply.blocked)} onClick={suggest}>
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
    page: PropTypes.object,
    onBuild: PropTypes.func,
    onAdd: PropTypes.func
}

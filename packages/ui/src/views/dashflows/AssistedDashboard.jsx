import { useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Autocomplete, Button, Dialog, DialogTitle, DialogActions, DialogContent, TextField } from '@mui/material'
import client from '@/api/client'

export default function AssistedDashboard({ harness, sources, maxCards, onClose, onUse }) {
    const [question, setQuestion] = useState('')
    const [picked, setPicked] = useState([])
    const [parameters, setParameters] = useState({})
    const [proposal, setProposal] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const label = (s) => s.displayName || s.name + ' · ' + s.specialist
    async function suggest() {
        setBusy(true)
        setProposal(null)
        setError('')
        try {
            const { data } = await client.post('/dashflows/proposal', {
                harness,
                maxCards,
                question,
                sources: picked.map((s) => ({ source: s.key, hash: s.hash, params: JSON.parse(parameters[s.key] || '{}') }))
            })
            setProposal(data)
        } catch (e) {
            setError(e.response?.data?.message || e.message)
        } finally {
            setBusy(false)
        }
    }
    return (
        <Dialog open fullWidth maxWidth='sm' onClose={onClose}>
            <DialogTitle>Build with AI</DialogTitle>
            <DialogContent className='df-form'>
                <TextField
                    label='Describe your dashboard'
                    multiline
                    minRows={3}
                    inputProps={{ maxLength: 2000 }}
                    placeholder='For example, show a donut of sales by region and a monthly median sales trend in the Office theme.'
                    value={question}
                    disabled={busy}
                    onChange={(e) => {
                        setQuestion(e.target.value)
                        setProposal(null)
                    }}
                    helperText='The selected harness model receives your question and dataset schemas.'
                />
                <Autocomplete
                    multiple
                    options={sources.filter((s) => s.columns?.length)}
                    value={picked}
                    disabled={busy}
                    getOptionLabel={label}
                    onChange={(_, v) => {
                        setPicked(v)
                        setProposal(null)
                    }}
                    getOptionDisabled={(s) => picked.length >= 6 && !picked.includes(s)}
                    renderInput={(props) => <TextField {...props} label='Tested datasets' />}
                />
                {picked
                    .filter((s) => s.params.length)
                    .map((s) => (
                        <TextField
                            key={s.key}
                            label={label(s) + ' parameters (JSON)'}
                            disabled={busy}
                            value={parameters[s.key] || '{}'}
                            onChange={(e) => {
                                setParameters({ ...parameters, [s.key]: e.target.value })
                                setProposal(null)
                            }}
                            helperText={s.params.map((p) => p.name + ' (' + p.type + ')').join(', ')}
                        />
                    ))}
                {error && <Alert severity='error'>{error}</Alert>}
                {proposal?.clarification && <Alert severity='info'>{proposal.clarification}</Alert>}
                {proposal?.definition && (
                    <>
                        <h3>{proposal.definition.title}</h3>
                        {proposal.definition.theme && <p>Theme · {proposal.definition.theme}</p>}
                        <ol>
                            {proposal.definition.cards.map((c) => (
                                <li key={c.id}>
                                    <strong>{c.title}</strong>
                                    <p>{c.scope}</p>
                                    <small>
                                        {c.kind} · {label(picked.find((s) => s.key === c.source))}
                                    </small>
                                </li>
                            ))}
                        </ol>
                    </>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                <Button disabled={busy || !question.trim() || !picked.length} onClick={suggest}>
                    Suggest dashboard
                </Button>
                {proposal?.definition && <Button onClick={() => onUse(proposal.definition)}>Use editable draft</Button>}
            </DialogActions>
        </Dialog>
    )
}
AssistedDashboard.propTypes = {
    harness: PropTypes.string.isRequired,
    sources: PropTypes.array.isRequired,
    maxCards: PropTypes.number.isRequired,
    onClose: PropTypes.func.isRequired,
    onUse: PropTypes.func.isRequired
}

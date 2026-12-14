import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Alert, MenuItem } from '@mui/material'
import SqlConnectionHelp from './SqlConnectionHelp'
import SourceTable from './SourceTable'
import AiProposalProgress from './AiProposalProgress'

export default function PrepareSource({ client, harness, question, onClose, onSaved }) {
    const path = '/dashflows/datasets/' + encodeURIComponent(harness)
    const [attempt, recheck] = useState(0)
    const [relations, setRelations] = useState([])
    const [selection, select] = useState('auto')
    const [ask, setAsk] = useState(question)
    const [draft, setDraft] = useState(null)
    const [preview, setPreview] = useState(null)
    const [busy, setBusy] = useState('Checking team connections')
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true
        setBusy('Checking team connections')
        setError('')
        setDraft(null)
        setPreview(null)
        setRelations([])
        select('auto')
        client
            .get(path, { timeout: 30000 })
            .then(({ data }) => {
                if (!active) return
                const allowed = data.connections.flatMap(({ nodeId, relations }) => relations.map((relation) => ({ nodeId, relation })))
                setRelations(allowed)
                if (allowed.length === 1) select(0)
            })
            .catch((err) => {
                if (active)
                    setError(
                        err.response?.status === 403
                            ? 'Ask a workspace admin to check your SQL author permission.'
                            : 'Could not check approved connections. Your question is still here. Try again.'
                    )
            })
            .finally(() => {
                if (active) setBusy('')
            })
        return () => {
            active = false
        }
    }, [path, client, attempt])
    const request = async (operation) => {
        setError('')
        setBusy(
            { suggest: 'Preparing a read-only suggestion', preview: 'Testing the source', save: 'Rechecking and saving the source' }[
                operation
            ]
        )
        try {
            const { data } = await client.post(
                path + '/' + operation,
                operation === 'suggest'
                    ? { ...relations[selection], question: ask }
                    : { ...draft, nodeId: relations[selection].nodeId, params: [], sampleValues: {} }
            )
            if (operation === 'suggest') {
                setPreview(null)
                if (data.sql) {
                    const matched = relations.findIndex((r) => r.nodeId === data.nodeId && r.relation === data.relation)
                    if (matched < 0) throw new Error('Approved tables changed. Reopen this dialog.')
                    select(matched)
                    setDraft({ title: data.title, sql: data.sql })
                } else setDraft(null)
                if (data.clarification) setError(data.clarification)
            } else if (operation === 'preview') setPreview(data)
            else await onSaved(ask, data)
        } catch (e) {
            setError(e.response?.data?.message || e.message)
        } finally {
            setBusy('')
        }
    }
    return (
        <Dialog open maxWidth='md' fullWidth onClose={busy ? undefined : onClose}>
            <DialogTitle>Prepare a source · {harness}</DialogTitle>
            <DialogContent className='df-form' sx={{ '&&': { pt: 1 } }}>
                <p>
                    The harness can choose an approved table. The model receives your request, table names and selected schema. Review its
                    suggestion before testing. Saving adds a reusable version to this team.
                </p>
                <TextField
                    label='Business question'
                    disabled={!!busy}
                    multiline
                    inputProps={{ maxLength: 2000 }}
                    value={ask}
                    onChange={(e) => {
                        setAsk(e.target.value)
                        setDraft(null)
                        setPreview(null)
                    }}
                />
                {!busy && !relations.length && !error && <SqlConnectionHelp harness={harness} />}
                {!!relations.length && (
                    <TextField
                        select
                        label='Approved table'
                        disabled={!!busy}
                        value={selection}
                        onChange={(e) => {
                            select(e.target.value)
                            setDraft(null)
                            setPreview(null)
                        }}
                    >
                        <MenuItem value='auto'>Let the harness choose</MenuItem>
                        {relations.map((item, i) => (
                            <MenuItem key={i} value={i}>
                                {item.relation} · {item.nodeId}
                            </MenuItem>
                        ))}
                    </TextField>
                )}
                {draft && (
                    <>
                        <TextField
                            label='Source name'
                            disabled={!!busy}
                            value={draft.title}
                            onChange={(e) => {
                                setDraft({ ...draft, title: e.target.value })
                                setPreview(null)
                            }}
                        />
                        <TextField
                            multiline
                            minRows={4}
                            disabled={!!busy}
                            label='Suggested read-only SQL'
                            value={draft.sql}
                            onChange={(e) => {
                                setDraft({ ...draft, sql: e.target.value })
                                setPreview(null)
                            }}
                        />
                    </>
                )}
                {preview && (
                    <>
                        <p>{preview.count} returned · Preview of up to 20 rows</p>
                        <SourceTable rows={preview.rows} />
                        {preview.limited && (
                            <Alert severity='warning'>The result may be incomplete. Narrow or aggregate it before saving.</Alert>
                        )}
                    </>
                )}
                {error && <Alert severity='warning'>{error}</Alert>}
                {busy && <AiProposalProgress label={busy} detail='Using this team’s approved connection.' />}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={busy === 'Rechecking and saving the source'}>
                    Cancel
                </Button>
                {!busy && !relations.length ? (
                    <Button onClick={() => recheck((n) => n + 1)}>Check connections again</Button>
                ) : (
                    <Button disabled={!!busy || !ask.trim() || !relations.length} onClick={() => request('suggest')}>
                        Suggest source
                    </Button>
                )}
                {draft && (
                    <Button disabled={!!busy} onClick={() => request('preview')}>
                        Test & preview
                    </Button>
                )}
                {preview && !preview.limited && (
                    <Button disabled={!!busy} variant='contained' onClick={() => request('save')}>
                        Test & save to team
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    )
}
PrepareSource.propTypes = {
    client: PropTypes.object.isRequired,
    harness: PropTypes.string.isRequired,
    question: PropTypes.string,
    onClose: PropTypes.func.isRequired,
    onSaved: PropTypes.func.isRequired
}

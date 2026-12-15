import Clarification, { useClarification } from './Clarification'
import { useEffect, useMemo, useState } from 'react'
import PropTypes from 'prop-types'
import { Dialog, DialogTitle, DialogContent, DialogActions, TextField, Button, Alert, MenuItem, Autocomplete } from '@mui/material'
import SqlConnectionHelp from './SqlConnectionHelp'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import { connectionName, groupTables, sourceHelp } from './sqlSources'
import SourceTable from './SourceTable'
import AiProposalProgress from './AiProposalProgress'

export default function PrepareSource({ client, harness, question, onClose, onSaved }) {
    const path = '/dashflows/datasets/' + encodeURIComponent(harness)
    const [attempt, recheck] = useState(0)
    const [relations, setRelations] = useState([])
    const [selection, select] = useState('auto')
    const [connections, setConnections] = useState([])
    const tables = useMemo(() => groupTables(connections), [connections])
    const selected = relations[selection]
    const table = tables.find((item) => item.relation === selected?.relation)
    const changeSelection = (nodeId, relation) => {
        reply.clear()
        select(relation ? relations.findIndex((r) => r.relation === relation && r.nodeId === nodeId) : 'auto')
        setDraft(null)
        setPreview(null)
        setError('')
    }
    const [ask, setAsk] = useState(question)
    const reply = useClarification(ask)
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
        setConnections([])
        select('auto')
        client
            .get(path, { timeout: 30000 })
            .then(({ data }) => {
                if (!active) return
                const allowed = data.connections.flatMap(({ nodeId, relations }) => relations.map((relation) => ({ nodeId, relation })))
                setConnections(data.connections)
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
                    ? { ...relations[selection], question: reply.request }
                    : { ...draft, nodeId: relations[selection].nodeId, params: [], sampleValues: {} },
                { timeout: DASHFLOW_QUERY_TIMEOUT_MS }
            )
            if (operation === 'suggest') {
                setPreview(null)
                if (data.sql) {
                    const matched = relations.findIndex((r) => r.nodeId === data.nodeId && r.relation === data.relation)
                    if (matched < 0) throw new Error('Approved tables changed. Reopen this dialog.')
                    select(matched)
                    setDraft({ title: data.title, sql: data.sql })
                } else setDraft(null)
                if (data.clarification) reply.ask(data.clarification)
                else {
                    setAsk(reply.request)
                    reply.clear()
                }
            } else if (operation === 'preview') setPreview(data)
            else await onSaved(ask, data)
        } catch (e) {
            setError(sourceHelp(e, operation === 'save'))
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
                        reply.clear()
                        setAsk(e.target.value)
                        setDraft(null)
                        setPreview(null)
                    }}
                />
                {!busy && !relations.length && !error && <SqlConnectionHelp harness={harness} />}
                {!!tables.length && (
                    <Autocomplete
                        disabled={!!busy}
                        options={tables}
                        value={table || null}
                        getOptionLabel={(option) => option.relation}
                        noOptionsText='No matching approved tables. Clear the search or check another harness.'
                        onChange={(_, next) => changeSelection(next?.connections[0]?.nodeId, next?.relation)}
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label='Approved table'
                                placeholder='Let the harness choose'
                                helperText={
                                    tables.length + ' approved tables and views. Search by name or leave blank for automatic selection.'
                                }
                            />
                        )}
                    />
                )}
                {table && table.connections.length > 1 && (
                    <TextField
                        select
                        label='Connection for this table'
                        value={selected.nodeId}
                        disabled={!!busy}
                        onChange={(e) => changeSelection(e.target.value, table.relation)}
                    >
                        {table.connections.map((c) => (
                            <MenuItem key={c.nodeId} value={c.nodeId}>
                                {connectionName(c)} · {c.nodeId}
                            </MenuItem>
                        ))}
                    </TextField>
                )}
                {table && (
                    <small>
                        {table.relation} · {connectionName(table.connections.find((c) => c.nodeId === selected.nodeId))}
                    </small>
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
                <Clarification reply={reply} busy={!!busy} onContinue={() => request('suggest')} onDismiss={reply.clear} />
                {error && <Alert severity='warning'>{error}</Alert>}
                {busy && (
                    <AiProposalProgress
                        label={busy}
                        detail='Using this team’s approved connection.'
                        waitHint='Still waiting on a response. Your question is saved in this dialog.'
                    />
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={busy === 'Rechecking and saving the source'}>
                    Cancel
                </Button>
                {!busy && !relations.length ? (
                    <Button onClick={() => recheck((n) => n + 1)}>Check connections again</Button>
                ) : (
                    <Button disabled={!!busy || !ask.trim() || reply.blocked || !relations.length} onClick={() => request('suggest')}>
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

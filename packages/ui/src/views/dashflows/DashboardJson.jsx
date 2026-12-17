import { useId, useRef, useState } from 'react'
import { IconDownload, IconUpload } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, TextField, Typography } from '@mui/material'
import { parseDashboard, portableBindings, portableDefinition, stageDefinition } from './dashboardTransfer'

const maxBytes = 512 * 1024
const tooLarge = 'Use a JSON file of 512 KB or less.'
const serialize = (value) => JSON.stringify(value, null, 2) + '\n'

function initialFiles(definition) {
    try {
        const native = portableDefinition(definition)
        return { native, bound: portableBindings(native) }
    } catch {
        return {
            warning:
                'This draft contains incomplete bindings or private content. Check its sources, remove embedded files and credentials, or use Export layout.'
        }
    }
}

export default function DashboardJson({ definition, existing, harnesses, client, download, onClose, onApply }) {
    const titleId = useId()
    const fileInput = useRef(null)
    const [filename, setFilename] = useState('')
    const [files] = useState(() => initialFiles(definition))
    const [text, setText] = useState(() => (files.native ? serialize(files.native) : ''))
    const [checked, preview] = useState(null)
    const [pending, setPending] = useState('')
    const [error, setError] = useState('')
    const edit = (value) => {
        setText(value)
        preview(null)
        setError('')
    }
    const openFile = async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        setFilename('')
        preview(null)
        setError('')
        if (file.size > maxBytes) return setError(tooLarge)
        setPending('Reading file')
        try {
            edit(await file.text())
            setFilename(file.name)
        } catch {
            setError('Could not read that file. Try pasting the JSON instead.')
        } finally {
            setPending('')
        }
    }
    const check = async () => {
        preview(null)
        setError('')
        if (new Blob([text]).size > maxBytes) return setError(tooLarge)
        let input
        try {
            input = parseDashboard(text)
            if (!harnesses.some(({ name }) => name === input.harness))
                throw new Error('Choose a harness available in this workspace. Its name must match exactly.')
        } catch (e) {
            setError(e.message)
            return
        }
        setPending('Checking sources and columns')
        try {
            const { data } = await client.post('/dashflows/validate-json', input)
            if (!data?.definition || data.definition.harness !== input.harness) throw new Error()
            preview(stageDefinition(data.definition, definition, existing))
        } catch (e) {
            const message = [409, 422].includes(e.response?.status) && e.response.data?.message
            setError(
                typeof message === 'string'
                    ? message
                    : 'Could not check this design. Confirm your workspace access and tested source columns, then try again.'
            )
        } finally {
            setPending('')
        }
    }
    const saveFile = (value, kind) => download(new Blob([serialize(value)], { type: 'application/json' }), 'dashboard.' + kind + '.json')
    const canExport = files.native?.cards.length && files.native.harness
    return (
        <Dialog open fullWidth maxWidth='md' aria-labelledby={titleId} onClose={onClose}>
            <DialogTitle id={titleId}>Edit dashboard JSON</DialogTitle>
            <DialogContent dividers>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 1.5 }}>
                    <Typography variant='body2'>
                        Paste JSON or load a file. Checking sources won’t run queries, save changes or publish.
                    </Typography>
                    {files.warning && <Alert severity='warning'>{files.warning}</Alert>}
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                        <input
                            ref={fileInput}
                            type='file'
                            aria-label='Dashboard JSON file'
                            hidden
                            accept='.json,application/json'
                            onChange={openFile}
                            disabled={!!pending}
                        />
                        <Button
                            size='small'
                            variant='outlined'
                            startIcon={<IconUpload size={16} />}
                            disabled={!!pending}
                            onClick={() => fileInput.current.click()}
                        >
                            Load JSON file
                        </Button>
                        {canExport ? (
                            <>
                                <Button
                                    size='small'
                                    startIcon={<IconDownload size={16} />}
                                    onClick={() => saveFile(files.native, 'definition')}
                                >
                                    Export current definition
                                </Button>
                                {files.bound && (
                                    <Button
                                        size='small'
                                        startIcon={<IconDownload size={16} />}
                                        onClick={() => saveFile(files.bound, 'bound')}
                                    >
                                        Export bound template
                                    </Button>
                                )}
                            </>
                        ) : null}
                    </Box>
                    {canExport ? (
                        <Typography variant='body2' color='text.secondary'>
                            {files.bound
                                ? 'A bound template finds matching sources at the destination. '
                                : 'Use the full definition to keep advanced settings. '}
                            Review annotations and parameter values before sharing. Files exclude records, review messages, readers and
                            schedules.
                        </Typography>
                    ) : null}
                    {filename && (
                        <Typography variant='body2' sx={{ overflowWrap: 'anywhere' }}>
                            Loaded {filename}
                        </Typography>
                    )}
                    <TextField
                        label='Dashboard JSON'
                        multiline
                        minRows={10}
                        maxRows={15}
                        value={text}
                        onChange={(event) => edit(event.target.value)}
                        inputProps={{ spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off' }}
                        InputProps={{ readOnly: !!pending, sx: { fontFamily: 'monospace', fontSize: 14 } }}
                        helperText='Use a full definition or a template with bindings. For a layout-only file, choose Import layout.'
                    />
                </Box>
            </DialogContent>
            <Box aria-live='polite' sx={{ flexShrink: 0, maxHeight: '26vh', overflow: 'auto', overflowWrap: 'anywhere' }}>
                {pending && (
                    <Box role='status'>
                        {pending}
                        <LinearProgress />
                    </Box>
                )}
                {error && <Alert severity='error'>{error}</Alert>}
                {checked && (
                    <Alert severity='success'>
                        Sources checked{' · '}
                        <strong>{checked.title}</strong> · {checked.harness} · {checked.cards.length}{' '}
                        {checked.cards.length === 1 ? 'card' : 'cards'}
                        <br />
                        {existing || checked.visibility !== 'personal'
                            ? 'Replace the design and keep sharing and refresh settings?'
                            : 'Start a private draft?'}{' '}
                        You can undo this change.
                    </Alert>
                )}
            </Box>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                {checked ? (
                    <Button variant='contained' onClick={() => onApply(checked)}>
                        Apply to draft
                    </Button>
                ) : (
                    <Button variant='contained' disabled={!!pending || !text.trim()} onClick={check}>
                        Check JSON
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    )
}
DashboardJson.propTypes = {
    definition: PropTypes.object.isRequired,
    existing: PropTypes.bool.isRequired,
    harnesses: PropTypes.array.isRequired,
    client: PropTypes.object.isRequired,
    download: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired,
    onApply: PropTypes.func.isRequired
}

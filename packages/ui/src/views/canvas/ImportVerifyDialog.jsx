import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import {
    Alert,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControlLabel,
    MenuItem,
    Stack,
    TextField,
    Typography
} from '@mui/material'
import chatflowsApi from '@/api/chatflows'
import flowDraftsApi from '@/api/flowDrafts'
import importVerifyApi from '@/api/importVerify'
import { harnessNameFrom } from '@/utils/buildWithAI'
import { requestFailureMessage } from '@/utils/errorSummary'
import {
    PLACEHOLDER_FLOW,
    connectionNeedsChoice,
    connectionFailureText,
    failedConnectionNodes,
    deliverImportedDraft,
    draftStatusWhenImportUnknown,
    importDraftSaveOptions,
    missingInputApprovalCount,
    progressLine,
    shouldReplaceDraft,
    showResume,
    statusTitle,
    untrustFlow,
    verificationFlowId
} from '@/utils/importVerify'

const ImportVerifyDialog = ({
    open,
    onClose,
    chatflow,
    flowType = 'CHATFLOW',
    onPublished,
    onImported,
    onFlowCreated,
    onDraftStatus,
    onDraftUnavailable,
    expectedDraftHash,
    draftStatus,
    canvasDirty = false
}) => {
    const [fileName, setFileName] = useState('')
    const [flowText, setFlowText] = useState('')
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [record, setRecord] = useState(null)
    const [draftStatusFailed, setDraftStatusFailed] = useState(false)
    const [chatflowId, setChatflowId] = useState(chatflow?.id || '')
    const [choices, setChoices] = useState({})
    const [approveInputs, setApproveInputs] = useState(false)
    const adoptedId = useRef('')
    const openRef = useRef(open)
    const dirtyRef = useRef(canvasDirty === true)
    const closedWhileRunning = useRef(false)
    const pollGen = useRef(0)

    useEffect(() => {
        if (chatflow?.id) setChatflowId(chatflow.id)
    }, [chatflow?.id])

    useEffect(() => {
        openRef.current = open
        dirtyRef.current = canvasDirty === true
    }, [open, canvasDirty])

    useEffect(() => {
        const id = chatflow?.id || chatflowId
        if (!open || !id) return undefined
        let cancelled = false
        importVerifyApi
            .status(id)
            .then((response) => {
                const data = response?.data
                if (!cancelled && data?.status && data.status !== 'idle') setRecord(data)
            })
            .catch(() => undefined)
        return () => {
            cancelled = true
        }
    }, [open, chatflow?.id, chatflowId])

    const reset = () => {
        setApproveInputs(false)
        setFileName('')
        setFlowText('')
        setName('')
        setError('')
        setBusy(false)
        setRecord(null)
        setDraftStatusFailed(false)
        setChoices({})
        setChatflowId(chatflow?.id || adoptedId.current || '')
    }

    const publishHash = typeof record?.draftHash === 'string' ? record.draftHash : ''
    useEffect(() => setApproveInputs(false), [publishHash, open])
    const draftKnown = Boolean(draftStatus?.mode) && draftStatus.mode !== 'unknown' && !draftStatusFailed

    const close = () => {
        if (busy) closedWhileRunning.current = true
        onClose()
        if (!busy) reset()
    }

    const mayPaint = () => openRef.current && !closedWhileRunning.current && !dirtyRef.current

    const showImported = async (id, fallback) => {
        const dirtyAtStart = dirtyRef.current
        if (!openRef.current || closedWhileRunning.current) return false
        let saved = fallback
        let status = null
        try {
            const response = await flowDraftsApi.getStatus(id)
            status = response?.data || null
            const stored = status?.draft?.flowData
            if (typeof stored === 'string' && stored) saved = stored
        } catch {
            // The file already written to the draft is enough to replace the canvas.
        }
        // Close, or an edit that started during this read, must not replace the cards.
        if (!openRef.current || closedWhileRunning.current || (!dirtyAtStart && dirtyRef.current)) return false
        const delivered = deliverImportedDraft({ status, flowText: saved, onDraftStatus, onImported })
        setDraftStatusFailed(!status || typeof status !== 'object')
        if (!status || typeof status !== 'object') {
            if (onDraftUnavailable) onDraftUnavailable(draftStatusWhenImportUnknown(id))
            setError(
                fallback
                    ? 'The draft was saved, but its status could not be loaded. The canvas was not changed. Reload this flow before you save.'
                    : 'The draft status could not be loaded. The canvas was not changed. Reload this flow before you save.'
            )
        }
        return delivered
    }

    const onFile = (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        setFileName(file.name)
        setError('')
        setRecord(null)
        const reader = new FileReader()
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result || ''))
                const graph = parsed?.flowData ? JSON.parse(parsed.flowData) : parsed?.flow || parsed
                if (!graph || !Array.isArray(graph.nodes)) {
                    setFlowText('')
                    setError('That file is not a flow.')
                    return
                }
                setFlowText(JSON.stringify(untrustFlow(graph)))
                if (!name) setName(String(parsed.name || file.name.replace(/\.json$/i, '') || 'Imported flow'))
            } catch {
                setFlowText('')
                setError('That file is not a flow.')
            }
        }
        reader.readAsText(file)
    }

    const publishesInstantly = draftStatus?.reason === 'publish-instantly'

    const ensureFlow = async (saveFile, asNew = false) => {
        const id = asNew ? '' : verificationFlowId(chatflow?.id, chatflowId)
        if (id && publishesInstantly) {
            throw new Error('Turn off Publish instantly to verify an import into this flow.')
        }
        if (id) {
            if (saveFile && flowText) {
                const loaded = typeof expectedDraftHash === 'function' ? expectedDraftHash() : {}
                await flowDraftsApi.saveDraft(id, flowText, importDraftSaveOptions(loaded))
            }
            if (id !== chatflowId) setChatflowId(id)
            return id
        }
        const typed = name.trim() || 'Imported flow'
        const savedName = flowType === 'HARNESS' ? harnessNameFrom(typed) : typed
        const body = { name: savedName, type: flowType, deployed: false, flowData: PLACEHOLDER_FLOW }
        if (flowType === 'HARNESS') body.draftFlowData = flowText
        const created = await chatflowsApi.createNewChatflow(body)
        const createdId = created?.data?.id
        if (!createdId) throw new Error('The flow was not created.')
        await flowDraftsApi.saveDraft(createdId, flowText)
        const adopted = {
            ...(created.data || {}),
            id: createdId,
            name: created.data?.name || savedName,
            type: created.data?.type || flowType
        }
        adoptedId.current = createdId
        setChatflowId(createdId)
        if (onFlowCreated) await onFlowCreated(adopted)
        return createdId
    }

    const run = async (extra = {}) => {
        setBusy(true)
        setError('')
        try {
            const replaceDraft = shouldReplaceDraft({
                flowText,
                retryFailures: extra.retryFailures,
                choices: extra.choices,
                resume: extra.resume
            })
            closedWhileRunning.current = false
            const generation = ++pollGen.current
            const id = await ensureFlow(replaceDraft, extra.asNew === true)
            if (replaceDraft && flowText && openRef.current && !closedWhileRunning.current) await showImported(id, flowText)
            const pending = importVerifyApi.start(id, extra)
            const timer = setInterval(() => {
                importVerifyApi
                    .status(id)
                    .then((response) => {
                        if (generation !== pollGen.current) return
                        if (response?.data?.status && response.data.status !== 'idle') setRecord(response.data)
                    })
                    .catch(() => undefined)
            }, 700)
            try {
                const response = await pending
                let data = response?.data
                // A second start answers with the check that is still running. Keep reading until it finishes
                // so a reopened dialog can show Ready instead of the last running line.
                while (data?.status === 'running' && data.running !== false) {
                    await new Promise((resolve) => setTimeout(resolve, 700))
                    try {
                        const status = await importVerifyApi.status(id)
                        if (status?.data?.status && status.data.status !== 'idle') data = status.data
                    } catch {
                        break
                    }
                }
                pollGen.current += 1
                if (data) setRecord(data)
                if (mayPaint()) await showImported(id, replaceDraft ? flowText : '')
            } finally {
                clearInterval(timer)
            }
        } catch (err) {
            setError(requestFailureMessage(err))
        } finally {
            setBusy(false)
        }
    }

    const failedNodes = failedConnectionNodes(record)
    const connectionBlocked = failedNodes.size > 0
    const unresolved = (record?.connections || []).filter((item) => connectionNeedsChoice(item) || failedNodes.has(item.nodeId))
    const retryable = (record?.queries || []).some((item) => item.state === 'failed')
    const approvalCount = missingInputApprovalCount(record)
    const flowId = verificationFlowId(chatflow?.id, chatflowId)
    const title = statusTitle(record?.status, record)
    const intoThisFlowBlocked = Boolean(verificationFlowId(chatflow?.id, chatflowId)) && draftStatus?.reason === 'publish-instantly'

    return (
        <Dialog fullWidth maxWidth='sm' open={open} onClose={close} aria-labelledby='import-verify-title'>
            <DialogTitle id='import-verify-title'>Import & verify</DialogTitle>
            <DialogContent>
                <Stack sx={{ gap: 1.5, pt: 0.5 }}>
                    <Typography variant='body2'>
                        Choose a flow file. Cuttlely keeps the queries, checks them on this server, and leaves the published version alone.
                        You do not enter sample values.
                    </Typography>
                    <Button variant='outlined' component='label' sx={{ textTransform: 'none', alignSelf: 'flex-start' }}>
                        Choose file
                        <input type='file' hidden accept='.json,application/json' onChange={onFile} />
                    </Button>
                    {fileName ? (
                        <Typography variant='caption' color='text.secondary'>
                            {fileName}
                        </Typography>
                    ) : null}
                    {!chatflow?.id || intoThisFlowBlocked ? (
                        <TextField label='Name' value={name} onChange={(event) => setName(event.target.value)} size='small' fullWidth />
                    ) : null}
                    {intoThisFlowBlocked ? (
                        <Typography variant='body2'>Turn off Publish instantly to verify an import into this flow.</Typography>
                    ) : null}
                    {record && (
                        <Alert severity={record.status === 'ready' ? 'success' : record.status === 'attention' ? 'warning' : 'info'}>
                            {record.summary?.startsWith(`${title}.`) ? (
                                record.summary
                            ) : (
                                <>
                                    <strong>{title}.</strong> {record.summary || progressLine(record)}
                                </>
                            )}
                        </Alert>
                    )}
                    {connectionBlocked && (
                        <Alert severity='error'>
                            Fix the database connection first. Password and permission failures cannot be force-verified.
                            <Button component='a' href='/credentials' target='_blank' rel='noopener noreferrer'>
                                Open Credentials
                            </Button>
                        </Alert>
                    )}
                    {unresolved.map((slot) => (
                        <TextField
                            key={slot.slotId}
                            select
                            label={slot.nodeLabel || 'Connection'}
                            value={choices[slot.slotId] ?? (failedNodes.has(slot.nodeId) ? slot.credentialId : '') ?? ''}
                            onChange={(event) => setChoices((current) => ({ ...current, [slot.slotId]: event.target.value }))}
                            helperText={
                                failedNodes.has(slot.nodeId)
                                    ? 'Connection failed. Choose another saved connection, or correct its password in Credentials, then retry.'
                                    : 'Choose a connection saved on this server. Secrets stay in Credentials.'
                            }
                            size='small'
                            fullWidth
                        >
                            {(slot.options || []).map((option) => (
                                <MenuItem key={option.id} value={option.id}>
                                    {option.name}
                                </MenuItem>
                            ))}
                        </TextField>
                    ))}
                    {approvalCount > 0 && (
                        <Alert severity='warning'>
                            <Typography variant='body2'>
                                {approvalCount} saved queries lack representative test inputs or sample rows. You can force a verification
                                stamp for those queries. No sample run is claimed, and other failures still block publishing.
                            </Typography>
                            <FormControlLabel
                                control={
                                    <Checkbox
                                        checked={approveInputs}
                                        disabled={busy || canvasDirty || !draftKnown || connectionBlocked}
                                        onChange={(event) => setApproveInputs(event.target.checked)}
                                    />
                                }
                                label='I approve these queries without a sample run'
                            />
                        </Alert>
                    )}
                    {(record?.blockers || [])
                        .filter((item) => !connectionBlocked || !connectionFailureText(item.message))
                        .map((item) => (
                            <Typography key={item.id} variant='body2'>
                                {item.message}
                            </Typography>
                        ))}
                    {error ? <Alert severity='error'>{error}</Alert> : null}
                    {record?.publishOffered && publishHash && draftKnown && canvasDirty ? (
                        <Typography variant='body2'>Save your changes, then verify again before publishing.</Typography>
                    ) : null}
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={close}>Close</Button>
                {approvalCount > 0 && (
                    <Button
                        variant='outlined'
                        disabled={busy || !approveInputs || canvasDirty || !draftKnown || !publishHash || connectionBlocked}
                        onClick={() => run({ approveMissingInputs: true, expectedDraftHash: publishHash, resume: true })}
                    >
                        Force verify queries without samples
                    </Button>
                )}
                {unresolved.length > 0 && (
                    <Button variant='contained' disabled={busy} onClick={() => run({ choices })}>
                        Choose connection
                    </Button>
                )}
                {retryable && (
                    <Button variant='outlined' disabled={busy} onClick={() => run({ retryFailures: true, choices, resume: true })}>
                        Retry
                    </Button>
                )}
                {showResume(record) && (
                    <Button variant='outlined' disabled={busy} data-testid='import-verify-resume' onClick={() => run({ resume: true })}>
                        Resume
                    </Button>
                )}
                {record?.publishOffered && publishHash && draftKnown && !canvasDirty && (
                    <Button
                        variant='contained'
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true)
                            try {
                                const published = await flowDraftsApi.publish(flowId, {
                                    expectedDraftHash: publishHash,
                                    strictDraftHash: true
                                })
                                if (onPublished) onPublished(published?.data)
                            } catch (err) {
                                setError(requestFailureMessage(err))
                            } finally {
                                setBusy(false)
                            }
                        }}
                    >
                        Publish
                    </Button>
                )}
                {!record &&
                    unresolved.length === 0 &&
                    (intoThisFlowBlocked ? (
                        <Button variant='contained' disabled={busy || !flowText} onClick={() => run({ asNew: true })}>
                            Import as a new flow
                        </Button>
                    ) : (
                        <Button variant='contained' disabled={busy || !flowText} onClick={() => run({})}>
                            Import & verify
                        </Button>
                    ))}
            </DialogActions>
        </Dialog>
    )
}

ImportVerifyDialog.propTypes = {
    open: PropTypes.bool,
    onClose: PropTypes.func,
    chatflow: PropTypes.object,
    flowType: PropTypes.string,
    onPublished: PropTypes.func,
    onImported: PropTypes.func,
    onFlowCreated: PropTypes.func,
    onDraftStatus: PropTypes.func,
    onDraftUnavailable: PropTypes.func,
    expectedDraftHash: PropTypes.func,
    draftStatus: PropTypes.object,
    canvasDirty: PropTypes.bool
}

export default ImportVerifyDialog

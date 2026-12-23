import PropTypes from 'prop-types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
    Alert,
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControlLabel,
    MenuItem,
    Stack,
    Switch,
    Tab,
    Tabs,
    TextField,
    Typography
} from '@mui/material'
import queryLabApi, { normalizeQueryLabError } from '@/api/queryLab'
import ContractReviewDialog from './ContractReviewDialog'
import { EMPTY_CONTRACT, cloneContract, contractsEqual, emptyJoin, emptyMetric, emptyTerm, splitIds } from './contractModel'

export default function ContractEditor({
    chatflowId,
    chatflowUpdatedDate,
    specialists = [],
    connections = [],
    currentUserId = '',
    visible = true
}) {
    const [features, setFeatures] = useState(null)
    const [contract, setContract] = useState(null)
    const [draft, setDraft] = useState(EMPTY_CONTRACT(currentUserId))
    const [savedDraft, setSavedDraft] = useState(EMPTY_CONTRACT(currentUserId))
    const [view, setView] = useState('draft')
    const [error, setError] = useState(null)
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const [reviewOpen, setReviewOpen] = useState(false)
    const [closeOpen, setCloseOpen] = useState(false)
    const [prompt, setPrompt] = useState('')
    const dirty = !contractsEqual(draft, savedDraft)

    const load = useCallback(async () => {
        if (!chatflowId || !visible) return
        setError(null)
        try {
            const featureRes = await queryLabApi.getFeatures(chatflowId)
            setFeatures(featureRes.data)
            if (featureRes.data?.contractsEffective) {
                const contractRes = await queryLabApi.getContract(chatflowId)
                setContract(contractRes.data)
                const next = cloneContract(contractRes.data?.draft || EMPTY_CONTRACT(currentUserId))
                setDraft(next)
                setSavedDraft(cloneContract(next))
            } else {
                setContract(null)
            }
        } catch (err) {
            setError(normalizeQueryLabError(err))
        }
    }, [chatflowId, currentUserId, visible])

    useEffect(() => {
        load()
    }, [load])

    const specialistHint = specialists[0]?.nodeId || specialists[0]?.id || specialists[0] || ''
    const connectionHint = connections[0] || ''

    const updateDraft = (patch) => setDraft((current) => ({ ...current, ...patch }))

    const run = async (fn) => {
        setBusy(true)
        setError(null)
        setNotice('')
        try {
            await fn()
        } catch (err) {
            setError(normalizeQueryLabError(err))
        } finally {
            setBusy(false)
        }
    }

    const saveDraft = () =>
        run(async () => {
            const result = await queryLabApi.saveContractDraft(chatflowId, {
                content: draft,
                expectedContractRevision: contract?.draftRevision || 0,
                expectedStateRevision: features?.revision || 0,
                expectedChatflowUpdatedDate: chatflowUpdatedDate
            })
            setNotice('Draft saved. Approval is still required.')
            await load()
            return result
        })

    const enableContracts = (enabled) =>
        run(async () => {
            await queryLabApi.saveFeatures(chatflowId, {
                expectedStateRevision: features?.revision || 0,
                contractEnabled: enabled,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            })
            await load()
        })

    const validate = () =>
        run(async () => {
            const result = await queryLabApi.validateContract(chatflowId, { content: draft })
            setNotice(
                result.data?.unresolved?.length ? 'Draft is editable; resolve catalog references before approval.' : 'Draft is valid.'
            )
        })

    const propose = () =>
        run(async () => {
            await queryLabApi.proposeContract(chatflowId, {
                prompt,
                expectedContractRevision: contract?.draftRevision || 0,
                expectedStateRevision: features?.revision || 0,
                expectedChatflowUpdatedDate: chatflowUpdatedDate
            })
            setNotice('Proposal saved as an unapproved draft.')
            await load()
        })

    const approve = () =>
        run(async () => {
            await queryLabApi.approveContract(chatflowId, {
                expectedDraftRevision: contract?.draftRevision,
                expectedContentIdentity: contract?.draftContentIdentity,
                expectedStateRevision: features?.revision || 0,
                expectedChatflowUpdatedDate: chatflowUpdatedDate,
                expectedGraphRevision: contract?.graphRevision
            })
            setReviewOpen(false)
            setNotice('Contract approved.')
            await load()
        })

    const deactivate = () =>
        run(async () => {
            await queryLabApi.deactivateContract(chatflowId, { expectedStateRevision: features?.revision || 0 })
            await load()
        })

    const discard = () => {
        setDraft(cloneContract(savedDraft))
        setCloseOpen(false)
    }

    const approvedView = contract?.approved
    const shown = view === 'approved' ? approvedView || EMPTY_CONTRACT() : draft

    const diffLines = useMemo(() => contract?.diff || [], [contract])

    if (!visible) return null

    return (
        <Box data-testid='ql-contract-editor' sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Stack direction='row' spacing={1} alignItems='center' flexWrap='wrap' useFlexGap sx={{ mb: 1 }}>
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                    Semantic contract
                </Typography>
                <Chip size='small' label='Beta' variant='outlined' />
                {contract?.draftProposed && (
                    <Chip size='small' color='warning' label='Unapproved proposal' data-testid='ql-contract-proposed' />
                )}
                {contract?.approval?.stale && <Chip size='small' color='warning' label='Stale approval' />}
            </Stack>
            <FormControlLabel
                control={
                    <Switch
                        checked={features?.contractEnabled === true}
                        onChange={(event) => enableContracts(event.target.checked)}
                        disabled={busy || !features}
                        inputProps={{ 'data-testid': 'ql-contract-enable' }}
                    />
                }
                label='Enable semantic contracts'
            />
            {error && (
                <Alert severity='error' sx={{ mb: 1 }} data-testid='ql-contract-error'>
                    {error.message}
                </Alert>
            )}
            {notice && (
                <Alert severity='info' sx={{ mb: 1 }}>
                    {notice}
                </Alert>
            )}
            {!features?.contractsEffective ? (
                <Typography variant='body2' color='text.secondary'>
                    Contracts stay off until Query Lab is enabled and this harness opts in. Existing analyst rules, scopes, pins and saves
                    stay unchanged.
                </Typography>
            ) : (
                <>
                    <Tabs value={view} onChange={(_e, next) => setView(next)} sx={{ mb: 1 }}>
                        <Tab value='draft' label='Draft' />
                        <Tab value='approved' label='Approved revision' />
                    </Tabs>
                    <Stack spacing={1.5}>
                        <TextField
                            label='Owner ID'
                            size='small'
                            value={shown.ownerId || ''}
                            onChange={(event) => updateDraft({ ownerId: event.target.value })}
                            disabled={view !== 'draft' || busy}
                        />
                        {(shown.terms || []).map((term, index) => (
                            <Stack key={`term-${index}`} spacing={1}>
                                <Typography variant='body2'>Term</Typography>
                                <TextField
                                    label='Term ID'
                                    size='small'
                                    value={term.id}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].id = event.target.value
                                        updateDraft({ terms })
                                    }}
                                />
                                <TextField
                                    label='Definition'
                                    size='small'
                                    value={term.definition}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].definition = event.target.value
                                        updateDraft({ terms })
                                    }}
                                />
                                <TextField
                                    label='Specialist IDs'
                                    size='small'
                                    value={(term.specialistIds || []).join(', ')}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].specialistIds = splitIds(event.target.value)
                                        updateDraft({ terms })
                                    }}
                                />
                            </Stack>
                        ))}
                        {(shown.metrics || []).map((metric, index) => (
                            <Stack key={`metric-${index}`} spacing={1}>
                                <Typography variant='body2'>Metric</Typography>
                                <TextField
                                    label='Metric ID'
                                    size='small'
                                    value={metric.id}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].id = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Expression'
                                    size='small'
                                    value={metric.expression}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].expression = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Grain entity keys'
                                    size='small'
                                    value={(metric.grain?.entityKeys || []).join(', ')}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].grain = { ...(metrics[index].grain || {}), entityKeys: splitIds(event.target.value) }
                                        updateDraft({ metrics })
                                    }}
                                />
                            </Stack>
                        ))}
                        {(shown.joins || []).map((join, index) => (
                            <Stack key={`join-${index}`} spacing={1}>
                                <Typography variant='body2'>Join</Typography>
                                <TextField
                                    label='Join ID'
                                    size='small'
                                    value={join.id}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].id = event.target.value
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    select
                                    label='Cardinality'
                                    size='small'
                                    value={join.cardinality}
                                    disabled={view !== 'draft' || busy}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].cardinality = event.target.value
                                        updateDraft({ joins })
                                    }}
                                >
                                    {['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'].map((value) => (
                                        <MenuItem key={value} value={value}>
                                            {value}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            </Stack>
                        ))}
                        {view === 'draft' && (
                            <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                                <Button
                                    size='small'
                                    onClick={() =>
                                        updateDraft({
                                            terms: [
                                                ...draft.terms,
                                                { ...emptyTerm(), specialistIds: specialistHint ? [specialistHint] : [] }
                                            ]
                                        })
                                    }
                                >
                                    Add term
                                </Button>
                                <Button
                                    size='small'
                                    onClick={() =>
                                        updateDraft({ metrics: [...draft.metrics, emptyMetric(connectionHint, specialistHint)] })
                                    }
                                >
                                    Add metric
                                </Button>
                                <Button
                                    size='small'
                                    onClick={() => updateDraft({ joins: [...draft.joins, emptyJoin(connectionHint, specialistHint)] })}
                                >
                                    Add join
                                </Button>
                            </Stack>
                        )}
                        <Box>
                            <Typography variant='body2' sx={{ fontWeight: 600 }}>
                                Review diff
                            </Typography>
                            {diffLines.length === 0 ? (
                                <Typography variant='body2' color='text.secondary'>
                                    No definition, grain, key or access changes.
                                </Typography>
                            ) : (
                                diffLines.map((change, index) => (
                                    <Typography key={`${change.kind}-${index}`} variant='body2'>
                                        {change.kind} {change.id} · {change.field}
                                    </Typography>
                                ))
                            )}
                        </Box>
                        <TextField
                            label='Proposal prompt'
                            size='small'
                            value={prompt}
                            onChange={(event) => setPrompt(event.target.value)}
                            disabled={busy}
                        />
                        <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                            <Button size='small' onClick={validate} disabled={busy} data-testid='ql-contract-validate'>
                                Validate
                            </Button>
                            <Button
                                size='small'
                                variant='contained'
                                onClick={saveDraft}
                                disabled={busy || !dirty}
                                data-testid='ql-contract-save'
                            >
                                Save draft
                            </Button>
                            <Button size='small' onClick={propose} disabled={busy || !prompt.trim()} data-testid='ql-contract-propose'>
                                Propose
                            </Button>
                            <Button
                                size='small'
                                onClick={() => setReviewOpen(true)}
                                disabled={busy || dirty}
                                data-testid='ql-contract-approve'
                            >
                                Approve
                            </Button>
                            <Button size='small' onClick={deactivate} disabled={busy || !contract?.activeRevision}>
                                Deactivate
                            </Button>
                            <Button
                                size='small'
                                onClick={() => (dirty ? setCloseOpen(true) : discard())}
                                disabled={busy}
                                data-testid='ql-contract-cancel'
                            >
                                Cancel
                            </Button>
                        </Stack>
                    </Stack>
                </>
            )}
            <ContractReviewDialog
                open={reviewOpen}
                ownerId={draft.ownerId}
                diff={diffLines}
                stale={contract?.approval?.stale === true}
                busy={busy}
                onApprove={approve}
                onCancel={() => setReviewOpen(false)}
            />
            <Dialog open={closeOpen} onClose={() => setCloseOpen(false)} aria-labelledby='ql-contract-close-title'>
                <DialogTitle id='ql-contract-close-title'>Unsaved contract draft</DialogTitle>
                <DialogContent>
                    <Typography variant='body2'>Save the draft, discard the edits, or keep editing.</Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setCloseOpen(false)}>Cancel</Button>
                    <Button onClick={discard} data-testid='ql-contract-discard'>
                        Discard
                    </Button>
                    <Button
                        onClick={async () => {
                            await saveDraft()
                            setCloseOpen(false)
                        }}
                        data-testid='ql-contract-save-close'
                    >
                        Save draft
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    )
}

ContractEditor.propTypes = {
    chatflowId: PropTypes.string,
    chatflowUpdatedDate: PropTypes.string,
    specialists: PropTypes.array,
    connections: PropTypes.array,
    currentUserId: PropTypes.string,
    visible: PropTypes.bool
}

import PropTypes from 'prop-types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

function flowToken(value) {
    if (!value) return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function splitLines(value) {
    return String(value || '')
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean)
}

function splitPairs(value) {
    return splitIds(value).map((item) => {
        const [left, right] = item.split(':')
        return { left: (left || '').trim(), right: (right || '').trim() }
    })
}

function joinPairs(keys) {
    return (keys || []).map((pair) => `${pair.left || ''}:${pair.right || ''}`).join(', ')
}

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
    const dirtyRef = useRef(false)
    const loadedIdRef = useRef('')
    dirtyRef.current = dirty
    const updatedDate = flowToken(chatflowUpdatedDate)

    const load = useCallback(async () => {
        if (!chatflowId) return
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
    }, [chatflowId, currentUserId])

    useEffect(() => {
        if (!visible || !chatflowId) return
        if (loadedIdRef.current === chatflowId && dirtyRef.current) return
        loadedIdRef.current = chatflowId
        load()
    }, [chatflowId, load, visible])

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
                expectedChatflowUpdatedDate: updatedDate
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
                expectedChatflowUpdatedDate: updatedDate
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
                expectedChatflowUpdatedDate: updatedDate,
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
    const editable = view === 'draft' && !busy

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
                            disabled={!editable}
                        />
                        {(shown.terms || []).map((term, index) => (
                            <Stack key={`term-${index}`} spacing={1}>
                                <Typography variant='body2'>Term</Typography>
                                <TextField
                                    label='Term ID'
                                    size='small'
                                    value={term.id}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].id = event.target.value
                                        updateDraft({ terms })
                                    }}
                                />
                                <TextField
                                    label='Term label'
                                    size='small'
                                    value={term.label}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].label = event.target.value
                                        updateDraft({ terms })
                                    }}
                                />
                                <TextField
                                    label='Definition'
                                    size='small'
                                    value={term.definition}
                                    disabled={!editable}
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
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].specialistIds = splitIds(event.target.value)
                                        updateDraft({ terms })
                                    }}
                                />
                                <TextField
                                    label='Metric IDs'
                                    size='small'
                                    value={(term.metricIds || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const terms = cloneContract(draft).terms
                                        terms[index].metricIds = splitIds(event.target.value)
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
                                    disabled={!editable}
                                    inputProps={{ 'data-testid': `ql-contract-metric-id-${index}` }}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].id = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Metric label'
                                    size='small'
                                    value={metric.label}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].label = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Metric definition'
                                    size='small'
                                    value={metric.definition}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].definition = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Specialist IDs'
                                    size='small'
                                    value={(metric.specialistIds || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].specialistIds = splitIds(event.target.value)
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField label='Dialect' size='small' value={metric.dialect || 'postgres'} disabled />
                                <TextField
                                    label='Connection alias'
                                    size='small'
                                    value={metric.connectionAlias || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].connectionAlias = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                {(metric.relations?.length ? metric.relations : [{ catalog: null, schema: '', name: '' }]).map(
                                    (relation, relationIndex) => (
                                        <Stack key={`metric-${index}-relation-${relationIndex}`} spacing={1}>
                                            <TextField
                                                label='Relation schema'
                                                size='small'
                                                value={relation.schema || ''}
                                                disabled={!editable}
                                                onChange={(event) => {
                                                    const metrics = cloneContract(draft).metrics
                                                    const relations = [...(metrics[index].relations || [])]
                                                    const current = relations[relationIndex] || { catalog: null, schema: '', name: '' }
                                                    relations[relationIndex] = { ...current, schema: event.target.value }
                                                    metrics[index].relations = relations
                                                    updateDraft({ metrics })
                                                }}
                                            />
                                            <TextField
                                                label='Relation name'
                                                size='small'
                                                value={relation.name || ''}
                                                disabled={!editable}
                                                onChange={(event) => {
                                                    const metrics = cloneContract(draft).metrics
                                                    const relations = [...(metrics[index].relations || [])]
                                                    const current = relations[relationIndex] || { catalog: null, schema: '', name: '' }
                                                    relations[relationIndex] = { ...current, name: event.target.value }
                                                    metrics[index].relations = relations
                                                    updateDraft({ metrics })
                                                }}
                                            />
                                        </Stack>
                                    )
                                )}
                                {editable && (
                                    <Button
                                        size='small'
                                        onClick={() => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].relations = [
                                                ...(metrics[index].relations || []),
                                                { catalog: null, schema: 'public', name: '' }
                                            ]
                                            updateDraft({ metrics })
                                        }}
                                    >
                                        Add relation
                                    </Button>
                                )}
                                <TextField
                                    label='Expression'
                                    size='small'
                                    value={metric.expression}
                                    disabled={!editable}
                                    inputProps={{ 'data-testid': `ql-contract-metric-expression-${index}` }}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].expression = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Filters'
                                    size='small'
                                    multiline
                                    minRows={2}
                                    helperText='One read-only filter per line. Leave empty for no filter.'
                                    value={(metric.filters || []).join('\n')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].filters = splitLines(event.target.value)
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Grain entity keys'
                                    size='small'
                                    value={(metric.grain?.entityKeys || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].grain = { ...(metrics[index].grain || {}), entityKeys: splitIds(event.target.value) }
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Grain dimensions'
                                    size='small'
                                    value={(metric.grain?.dimensions || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].grain = { ...(metrics[index].grain || {}), dimensions: splitIds(event.target.value) }
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Time zone'
                                    size='small'
                                    value={metric.grain?.timeZone || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].grain = { ...(metrics[index].grain || {}), timeZone: event.target.value }
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Unit'
                                    size='small'
                                    value={metric.unit || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].unit = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Null policy'
                                    size='small'
                                    value={metric.nullPolicy || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].nullPolicy = event.target.value
                                        updateDraft({ metrics })
                                    }}
                                />
                                <TextField
                                    label='Allowed join IDs'
                                    size='small'
                                    value={(metric.allowedJoinIds || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const metrics = cloneContract(draft).metrics
                                        metrics[index].allowedJoinIds = splitIds(event.target.value)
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
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].id = event.target.value
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Connection alias'
                                    size='small'
                                    value={join.connectionAlias || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].connectionAlias = event.target.value
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Left schema'
                                    size='small'
                                    value={join.left?.schema || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].left = {
                                            ...(joins[index].left || { catalog: null, name: '' }),
                                            schema: event.target.value
                                        }
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Left relation'
                                    size='small'
                                    value={join.left?.name || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].left = {
                                            ...(joins[index].left || { catalog: null, schema: '' }),
                                            name: event.target.value
                                        }
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Right schema'
                                    size='small'
                                    value={join.right?.schema || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].right = {
                                            ...(joins[index].right || { catalog: null, name: '' }),
                                            schema: event.target.value
                                        }
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Right relation'
                                    size='small'
                                    value={join.right?.name || ''}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].right = {
                                            ...(joins[index].right || { catalog: null, schema: '' }),
                                            name: event.target.value
                                        }
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Join keys'
                                    size='small'
                                    helperText='Comma-separated left:right column pairs.'
                                    value={joinPairs(join.keys)}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].keys = splitPairs(event.target.value)
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    label='Join types'
                                    size='small'
                                    value={(join.joinTypes || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].joinTypes = splitIds(event.target.value)
                                        updateDraft({ joins })
                                    }}
                                />
                                <TextField
                                    select
                                    label='Cardinality'
                                    size='small'
                                    value={join.cardinality}
                                    disabled={!editable}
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
                                <TextField
                                    label='Specialist IDs'
                                    size='small'
                                    value={(join.specialistIds || []).join(', ')}
                                    disabled={!editable}
                                    onChange={(event) => {
                                        const joins = cloneContract(draft).joins
                                        joins[index].specialistIds = splitIds(event.target.value)
                                        updateDraft({ joins })
                                    }}
                                />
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
                        <Typography variant='body2' color='text.secondary'>
                            Refresh the Query Lab catalog before approval so relation columns can be verified.
                        </Typography>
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
    chatflowUpdatedDate: PropTypes.oneOfType([PropTypes.string, PropTypes.instanceOf(Date)]),
    specialists: PropTypes.array,
    connections: PropTypes.array,
    currentUserId: PropTypes.string,
    visible: PropTypes.bool
}

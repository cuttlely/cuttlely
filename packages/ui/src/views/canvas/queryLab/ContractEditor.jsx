import PropTypes from 'prop-types'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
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
    IconButton,
    MenuItem,
    Stack,
    Switch,
    Tab,
    Tabs,
    TextField,
    Tooltip,
    Typography
} from '@mui/material'
import { IconInfoCircle } from '@tabler/icons-react'
import queryLabApi, { normalizeQueryLabError } from '@/api/queryLab'
import ContractReviewDialog from './ContractReviewDialog'
import { QUERY_LAB_CONTRACT_EXPLAIN } from './copy'
import { srOnly } from './statusChip'
import {
    EMPTY_CONTRACT,
    cloneContract,
    contractsEqual,
    diffChangeKind,
    emptyJoin,
    emptyMetric,
    emptyTerm,
    formatDiffValue,
    formatIds,
    formatLines,
    formatPairs,
    splitIds,
    splitLines,
    splitPairs
} from './contractModel'

function flowToken(value) {
    if (!value) return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function ListTextField({ label, listKey, formatted, disabled, helperText, multiline, minRows, testId, rawLists, setRawLists, onCommit }) {
    const value = Object.prototype.hasOwnProperty.call(rawLists, listKey) ? rawLists[listKey] : formatted
    return (
        <TextField
            label={label}
            size='small'
            multiline={multiline}
            minRows={minRows}
            helperText={helperText}
            value={value}
            disabled={disabled}
            inputProps={testId ? { 'data-testid': testId } : undefined}
            onChange={(event) => setRawLists((current) => ({ ...current, [listKey]: event.target.value }))}
            onBlur={() => {
                const raw = Object.prototype.hasOwnProperty.call(rawLists, listKey) ? rawLists[listKey] : formatted
                onCommit(raw)
                setRawLists((current) => {
                    const next = { ...current }
                    delete next[listKey]
                    return next
                })
            }}
        />
    )
}

ListTextField.propTypes = {
    label: PropTypes.string,
    listKey: PropTypes.string,
    formatted: PropTypes.string,
    disabled: PropTypes.bool,
    helperText: PropTypes.string,
    multiline: PropTypes.bool,
    minRows: PropTypes.number,
    testId: PropTypes.string,
    rawLists: PropTypes.object,
    setRawLists: PropTypes.func,
    onCommit: PropTypes.func
}

function parseFixtures(text) {
    const message = 'Use an array of test cases with an ID, metric, specialist, pin, sample values and rows.'
    let expectations
    try {
        expectations = JSON.parse(text)
    } catch {
        throw new Error(message)
    }
    if (
        !Array.isArray(expectations) ||
        expectations.some(
            (item) =>
                !item ||
                typeof item.id !== 'string' ||
                typeof item.pinId !== 'string' ||
                typeof item.specialistId !== 'string' ||
                typeof item.metricId !== 'string' ||
                !Array.isArray(item.rows) ||
                !item.sampleValues
        )
    )
        throw new Error(message)
    return expectations
}

// Keep drafts, pending actions and dialog state scoped to one harness.
const ContractEditor = forwardRef(function ContractEditor(props, ref) {
    return <HarnessContractEditor key={props.chatflowId} {...props} ref={ref} />
})

const HarnessContractEditor = forwardRef(function HarnessContractEditor(
    {
        chatflowId,
        chatflowUpdatedDate,
        draftHash = '',
        activeSpecialistId = '',
        activeConnectionId = '',
        connectionDialects = {},
        relationHint,
        currentUserId = '',
        catalogOnly = false,
        visible = true,
        onDirtyChange
    },
    ref
) {
    const [features, setFeatures] = useState(null)
    const [contract, setContract] = useState(null)
    const [draft, setDraft] = useState(EMPTY_CONTRACT(currentUserId))
    const [savedDraft, setSavedDraft] = useState(EMPTY_CONTRACT(currentUserId))
    const [rawLists, setRawLists] = useState({})
    const [view, setView] = useState('draft')
    const [error, setError] = useState(null)
    const [comparison, setComparison] = useState(null)
    const compareRequest = useRef(0)
    const [notice, setNotice] = useState('')
    const [working, setBusy] = useState(false)
    const [comparing, setComparing] = useState(false)
    const [loading, setLoading] = useState(false)
    const loadRequest = useRef(0)
    const busy = working || comparing || loading
    const [reviewOpen, setReviewOpen] = useState(false)
    const [closeOpen, setCloseOpen] = useState(false)
    const [replaceOpen, setReplaceOpen] = useState(false)
    const [replaceAction, setReplaceAction] = useState(null)
    const [prompt, setPrompt] = useState('')
    const [fixtureText, setFixtureText] = useState('')
    const [fixtureOpen, setFixtureOpen] = useState(false)
    const [fixtureError, setFixtureError] = useState('')
    const fixtureDirty = fixtureOpen && fixtureText !== JSON.stringify(draft.expectations || [], null, 2)
    const dirty = fixtureDirty || !contractsEqual(draft, savedDraft) || Object.keys(rawLists).length > 0
    const dirtyRef = useRef(false)
    const draftRef = useRef(draft)
    const rawListsRef = useRef(rawLists)
    dirtyRef.current = dirty
    draftRef.current = draft
    rawListsRef.current = rawLists
    const updatedDate = flowToken(chatflowUpdatedDate)

    const applyRawLists = useCallback((currentDraft, lists) => {
        const next = cloneContract(currentDraft)
        for (const [key, raw] of Object.entries(lists || {})) {
            const [kind, indexText, field, extra] = key.split(':')
            const index = Number(indexText)
            if (kind === 'term' && next.terms[index]) {
                next.terms[index][field] = splitIds(raw)
            } else if (kind === 'metric' && next.metrics[index]) {
                if (field === 'filters') next.metrics[index].filters = splitLines(raw)
                else if (field === 'entityKeys' || field === 'dimensions') {
                    next.metrics[index].grain = { ...(next.metrics[index].grain || {}), [field]: splitIds(raw) }
                } else next.metrics[index][field] = splitIds(raw)
            } else if (kind === 'join' && next.joins[index]) {
                if (field === 'keys') next.joins[index].keys = splitPairs(raw)
                else next.joins[index][field] = splitIds(raw)
            }
            void extra
        }
        return next
    }, [])

    const commitRawLists = useCallback(() => {
        const lists = rawListsRef.current
        if (!Object.keys(lists).length) return draftRef.current
        const next = applyRawLists(draftRef.current, lists)
        setDraft(next)
        setRawLists({})
        return next
    }, [applyRawLists])

    const load = useCallback(
        async ({ replaceDraft = false, signal } = {}) => {
            const request = ++loadRequest.current
            const current = () => request === loadRequest.current && !signal?.aborted
            setLoading(true)
            setComparison(null)
            setComparing(false)
            compareRequest.current++
            setError(null)
            try {
                const settings = (await queryLabApi.getFeatures(chatflowId)).data
                if (!current()) return
                const data = settings?.contractsEffective ? (await queryLabApi.getContract(chatflowId)).data : null
                // Never pair a refreshed revision with locally edited content.
                if (!current() || (!replaceDraft && dirtyRef.current)) return
                if (data?.stateRevision != null && data.stateRevision !== settings.revision) {
                    setError({ message: 'The contract settings changed. Reopen Query Lab to reload.' })
                    return
                }
                setFeatures(settings)
                setContract(data)
                const next = cloneContract(data?.draft || EMPTY_CONTRACT(currentUserId))
                setDraft(next)
                setSavedDraft(cloneContract(next))
                setRawLists({})
                setFixtureOpen(false)
            } catch (err) {
                if (current()) setError(normalizeQueryLabError(err))
            } finally {
                if (request === loadRequest.current) setLoading(false)
            }
        },
        [chatflowId, currentUserId]
    )

    useEffect(() => {
        compareRequest.current++
        setComparison(null)
        setComparing(false)
        if (!visible || !chatflowId || dirtyRef.current) return
        const controller = new AbortController()
        setNotice('')
        setReviewOpen(false)
        setContract(null)
        setFeatures(null)
        load({ signal: controller.signal })
        return () => controller.abort()
    }, [chatflowId, load, visible, updatedDate, draftHash])

    useEffect(() => {
        onDirtyChange?.(dirty)
    }, [dirty, onDirtyChange])
    useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

    const dialectFor = (alias) => connectionDialects[alias] || contract?.connectionDialects?.[alias] || 'postgres'
    const newRelation = (alias, hint) => {
        const dialect = dialectFor(alias)
        const schema = dialect === 'soql' ? 'sfdc' : dialect === 'postgres' ? 'public' : ''
        return { catalog: null, schema: hint?.schema || schema, name: hint?.relation || '' }
    }
    const newMetric = () => ({
        ...emptyMetric(activeConnectionId, activeSpecialistId),
        dialect: dialectFor(activeConnectionId),
        relations: [newRelation(activeConnectionId, relationHint)]
    })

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

    const saveDraft = async () => {
        let saved = null
        await run(async () => {
            const content = commitRawLists()
            const result = await queryLabApi.saveContractDraft(chatflowId, {
                content,
                expectedContractRevision: contract?.draftRevision || 0,
                expectedStateRevision: features?.revision || 0,
                expectedChatflowUpdatedDate: updatedDate
            })
            setNotice('Draft saved. Approval is still required.')
            await load({ replaceDraft: true })
            saved = result.data
        })
        return saved
    }

    const enableFeature = (name, enabled) =>
        run(async () => {
            await queryLabApi.saveFeatures(chatflowId, {
                expectedStateRevision: features.revision,
                contractEnabled: true,
                advisoryChecksEnabled: features.advisoryChecksEnabled === true,
                expectedResultsEnabled: features.expectedResultsEnabled === true,
                lineageEnabled: features.lineageEnabled === true,
                [name]: enabled
            })
            // The toggle requires a clean editor. Reload the content and its revision together.
            await load({ replaceDraft: true })
        })

    const enableContracts = (enabled) => {
        if (dirtyRef.current) {
            setReplaceAction({ type: 'enable', enabled })
            setReplaceOpen(true)
            return
        }
        return run(async () => {
            await queryLabApi.saveFeatures(chatflowId, {
                expectedStateRevision: features?.revision || 0,
                contractEnabled: enabled,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            })
            await load({ replaceDraft: true })
        })
    }

    const editFixtures = () => {
        setFixtureText(JSON.stringify(draft.expectations || [], null, 2))
        setFixtureError('')
        setFixtureOpen(true)
    }
    const acceptFixtures = () => {
        try {
            updateDraft({ expectations: parseFixtures(fixtureText) })
            setFixtureOpen(false)
        } catch (err) {
            setFixtureError(err.message)
        }
    }
    const evaluateCase = async (id) => {
        const request = ++compareRequest.current
        setComparing(true)
        setComparison(null)
        setNotice('')
        setError(null)
        try {
            const { data } = await queryLabApi.evaluate(chatflowId, id, contract.activeRevision)
            if (request !== compareRequest.current) return
            const summary =
                data.outcome === 'match'
                    ? `All ${data.actualCount} rows match.`
                    : data.outcome === 'different'
                    ? `${data.missing} missing and ${data.extra} extra rows.`
                    : data.reason
            setComparison({ ...data, summary, id })
        } catch (err) {
            if (request === compareRequest.current) setError(normalizeQueryLabError(err))
        } finally {
            if (request === compareRequest.current) setComparing(false)
        }
    }

    const validate = () =>
        run(async () => {
            const content = commitRawLists()
            const result = await queryLabApi.validateContract(chatflowId, { content })
            setNotice(
                result.data?.unresolved?.length ? 'Draft is editable; resolve catalog references before approval.' : 'Draft is valid.'
            )
        })

    const propose = () => {
        if (dirtyRef.current) {
            setReplaceAction({ type: 'propose' })
            setReplaceOpen(true)
            return
        }
        return runReplaceAction({ type: 'propose' })
    }

    const review = () =>
        run(async () => {
            const { data } = await queryLabApi.getContract(chatflowId)
            if (
                data.draftRevision !== contract?.draftRevision ||
                data.draftContentIdentity !== contract?.draftContentIdentity ||
                data.graphRevision !== contract?.graphRevision ||
                data.stateRevision !== features?.revision
            ) {
                return setError({ message: 'The draft or harness changed. Reload before reviewing.' })
            }
            if (data.reviewedSources?.some((source) => !source.catalogFingerprint)) {
                return setError({ message: 'Refresh the Query Lab catalog for each connection before approval.' })
            }
            setContract(data)
            setReviewOpen(true)
        })

    const approve = () =>
        run(async () => {
            setReviewOpen(false)
            await queryLabApi.approveContract(chatflowId, {
                expectedDraftRevision: contract?.draftRevision,
                expectedContentIdentity: contract?.draftContentIdentity,
                expectedStateRevision: features?.revision || 0,
                expectedChatflowUpdatedDate: updatedDate,
                expectedGraphRevision: contract?.graphRevision,
                expectedSourceIdentity: contract?.sourceIdentity
            })
            setNotice('Contract approved.')
            await load({ replaceDraft: true })
        })

    const deactivate = () => {
        if (dirtyRef.current) {
            setReplaceAction({ type: 'deactivate' })
            setReplaceOpen(true)
            return
        }
        return run(async () => {
            await queryLabApi.deactivateContract(chatflowId, { expectedStateRevision: features?.revision || 0 })
            setNotice('Contract deactivated.')
            await load({ replaceDraft: true })
        })
    }

    const runReplaceAction = async (action, savedDraft) => {
        if (!action) return
        if (action.type === 'propose') {
            await run(async () => {
                await queryLabApi.proposeContract(chatflowId, {
                    prompt,
                    expectedContractRevision: savedDraft?.draftRevision ?? contract?.draftRevision ?? 0,
                    expectedStateRevision: features?.revision || 0,
                    expectedChatflowUpdatedDate: updatedDate
                })
                setNotice('Proposal saved as an unapproved draft.')
                await load({ replaceDraft: true })
            })
            return
        }
        if (action.type === 'enable') {
            await run(async () => {
                await queryLabApi.saveFeatures(chatflowId, {
                    expectedStateRevision: features?.revision || 0,
                    contractEnabled: action.enabled,
                    advisoryChecksEnabled: false,
                    expectedResultsEnabled: false,
                    lineageEnabled: false
                })
                await load({ replaceDraft: true })
            })
            return
        }
        if (action.type === 'deactivate') {
            await run(async () => {
                await queryLabApi.deactivateContract(chatflowId, { expectedStateRevision: features?.revision || 0 })
                setNotice('Contract deactivated.')
                await load({ replaceDraft: true })
            })
        }
    }

    const discard = () => {
        setDraft(cloneContract(savedDraft))
        setRawLists({})
        setCloseOpen(false)
    }

    useImperativeHandle(
        ref,
        () => ({
            isDirty: () => dirtyRef.current,
            saveDraft: async () => {
                const content = applyRawLists(draftRef.current, rawListsRef.current)
                if (fixtureDirty) content.expectations = parseFixtures(fixtureText)
                const result = await queryLabApi.saveContractDraft(chatflowId, {
                    content,
                    expectedContractRevision: contract?.draftRevision || 0,
                    expectedStateRevision: features?.revision || 0,
                    expectedChatflowUpdatedDate: updatedDate
                })
                await load({ replaceDraft: true })
                return result
            },
            discardDraft: () => {
                setFixtureOpen(false)
                setDraft(cloneContract(savedDraft))
                setRawLists({})
            }
        }),
        [applyRawLists, chatflowId, contract, features, fixtureDirty, fixtureText, load, savedDraft, updatedDate]
    )

    const approvedView = contract?.approved
    const report = features?.advisoryChecksEnabled && !contract?.approval?.stale && approvedView ? contract?.advisory : null
    const reviews = report?.findings.filter((item) => item.reason) || []
    const shown = view === 'approved' ? approvedView || EMPTY_CONTRACT() : draft
    const editable = view === 'draft' && !busy

    const diffLines = useMemo(() => contract?.diff || [], [contract])

    if (!visible) return null

    const contractExplain = `${QUERY_LAB_CONTRACT_EXPLAIN} Contracts stay off until Query Lab is enabled and this harness opts in. Existing analyst rules, scopes, pins and saves stay unchanged.`

    return (
        <Box
            data-testid='ql-contract-editor'
            sx={{
                display: 'flex',
                flexDirection: 'column',
                maxHeight: { xs: '50%', md: '46%' },
                minHeight: 0,
                overflow: 'hidden',
                borderTop: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper'
            }}
        >
            <Box sx={{ px: 2, py: 1, flexShrink: 0 }}>
                <Stack direction='row' spacing={1} alignItems='center' flexWrap='wrap' useFlexGap>
                    <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                        Semantic contract (optional)
                    </Typography>
                    <Tooltip title={contractExplain}>
                        <IconButton
                            size='small'
                            aria-label='About semantic contracts'
                            aria-describedby='ql-contract-explain'
                            data-testid='ql-contract-info'
                        >
                            <IconInfoCircle size={18} />
                        </IconButton>
                    </Tooltip>
                    <Box component='span' id='ql-contract-explain' data-testid='ql-contract-explain' sx={srOnly}>
                        {contractExplain}
                    </Box>
                    {contract?.draftProposed && (
                        <Chip size='small' color='warning' label='Unapproved proposal' data-testid='ql-contract-proposed' />
                    )}
                    {contract?.approval?.stale && <Chip size='small' color='warning' label='Stale approval' />}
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
                </Stack>
                {error && (
                    <Alert severity='error' sx={{ mb: 1 }} data-testid='ql-contract-error'>
                        {error.message}
                    </Alert>
                )}
                {comparison &&
                    !dirty &&
                    !contract?.approval?.stale &&
                    comparison.revision === contract?.activeRevision &&
                    features?.expectedResultsEnabled && (
                        <Alert
                            severity={comparison.outcome === 'match' && comparison.metricReviewed ? 'success' : 'warning'}
                            sx={{ mb: 1 }}
                        >
                            {comparison.id} · revision {comparison.revision} · {comparison.summary}
                            {!comparison.metricReviewed &&
                                ' Only the fixture output was compared. Review the SQL against the metric definition.'}
                        </Alert>
                    )}
                {notice && (
                    <Alert severity='info' sx={{ mb: 1 }}>
                        {notice}
                    </Alert>
                )}
            </Box>
            {loading && !features ? (
                <Typography sx={{ px: 2, pb: 2 }}>Loading contract…</Typography>
            ) : !features?.contractsEffective ? null : (
                <>
                    <Box data-testid='ql-contract-scroll' sx={{ px: 2, overflowY: 'auto', flex: 1, minHeight: 0 }}>
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={features.advisoryChecksEnabled === true}
                                    inputProps={{ 'data-testid': 'ql-advisory-enable' }}
                                    onChange={(event) => enableFeature('advisoryChecksEnabled', event.target.checked)}
                                    disabled={busy || dirty}
                                />
                            }
                            label='Compare saved queries and draft chat SQL with the approved revision'
                        />
                        {dirty && (
                            <Typography variant='caption' display='block'>
                                Save or discard your draft before changing this setting.
                            </Typography>
                        )}
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={features.expectedResultsEnabled === true}
                                    disabled={busy || dirty}
                                    inputProps={{ 'data-testid': 'ql-expected-enable' }}
                                    onChange={(e) => enableFeature('expectedResultsEnabled', e.target.checked)}
                                />
                            }
                            label='Check expected results'
                        />
                        <FormControlLabel
                            control={
                                <Switch
                                    checked={features.lineageEnabled === true}
                                    disabled={busy || dirty}
                                    inputProps={{ 'data-testid': 'ql-lineage-enable' }}
                                    onChange={(e) => enableFeature('lineageEnabled', e.target.checked)}
                                />
                            }
                            label='Show approved metric sources'
                        />
                        {features.expectedResultsEnabled && (
                            <Box sx={{ mb: 1.5 }}>
                                <Button disabled={busy || view !== 'draft'} onClick={editFixtures}>
                                    Edit expected results ({draft?.expectations?.length || 0})
                                </Button>
                                <Typography variant='body2'>
                                    Run a saved query read-only against its approved test values. Row order does not matter.
                                </Typography>
                                {!approvedView?.expectations?.length || contract.approval?.stale ? (
                                    <Typography variant='caption'>
                                        Approve a current revision with expected results to run checks.
                                    </Typography>
                                ) : (
                                    approvedView.expectations.map((test) => (
                                        <Button key={test.id} disabled={busy || dirty} onClick={() => evaluateCase(test.id)}>
                                            Run {test.id} · revision {contract.activeRevision}
                                        </Button>
                                    ))
                                )}
                                <Dialog
                                    open={fixtureOpen}
                                    onClose={fixtureDirty ? undefined : () => setFixtureOpen(false)}
                                    fullWidth
                                    maxWidth='md'
                                >
                                    <DialogTitle>Expected results for this draft</DialogTitle>
                                    <DialogContent>
                                        <Typography>
                                            Use synthetic values only. These cases are stored with the contract and visible to its
                                            reviewers. Use [] for an empty list.
                                        </Typography>
                                        <Typography component='pre' sx={{ whiteSpace: 'pre-wrap', my: 1, fontSize: 13 }}>
                                            {JSON.stringify(
                                                [
                                                    {
                                                        id: 'net-example',
                                                        metricId: draft?.metrics?.[0]?.id || 'revenue',
                                                        specialistId: draft?.metrics?.[0]?.specialistIds?.[0] || 'sales',
                                                        pinId: 'saved-pin-id',
                                                        sampleValues: { year: 2026 },
                                                        rows: [{ net: '123.45' }]
                                                    }
                                                ],
                                                null,
                                                2
                                            )}
                                        </Typography>
                                        <TextField
                                            fullWidth
                                            multiline
                                            minRows={5}
                                            maxRows={14}
                                            label='Test cases (JSON)'
                                            value={fixtureText}
                                            onChange={(e) => setFixtureText(e.target.value)}
                                            error={!!fixtureError}
                                            helperText={fixtureError}
                                        />
                                    </DialogContent>
                                    <DialogActions>
                                        <Button onClick={() => setFixtureOpen(false)}>{fixtureDirty ? 'Discard changes' : 'Cancel'}</Button>
                                        <Button onClick={acceptFixtures}>Apply to draft</Button>
                                    </DialogActions>
                                </Dialog>
                            </Box>
                        )}
                        {features.lineageEnabled &&
                            contract?.lineage?.map((item) => (
                                <Typography key={item.id} variant='body2'>
                                    {item.label} · {item.sources.join(', ')}
                                </Typography>
                            ))}
                        {features.advisoryChecksEnabled && (
                            <Box sx={{ mb: 1.5, overflowWrap: 'anywhere' }} data-testid='ql-advisory-report'>
                                {!report ? (
                                    <Alert severity='info'>
                                        {contract?.approval?.stale
                                            ? 'Refresh the catalog and review the changed sources before approving again.'
                                            : 'Approve a revision to compare saved PostgreSQL queries.'}
                                    </Alert>
                                ) : (
                                    <>
                                        <Typography variant='body2' color='text.secondary'>
                                            Compares saved SQL with revision {contract.activeRevision}. A match covers the query structure
                                            only. No SQL runs and no queries are blocked.
                                        </Typography>
                                        {report.limited && (
                                            <Alert severity='warning'>Review incomplete. Some saved queries could not be compared.</Alert>
                                        )}
                                        {report.findings.length ? (
                                            <details>
                                                <summary style={{ cursor: 'pointer' }}>
                                                    {reviews.length} {reviews.length === 1 ? 'needs' : 'need'} review ·{' '}
                                                    {report.findings.length} checked
                                                </summary>
                                                <Stack spacing={1} sx={{ maxHeight: 260, overflow: 'auto', mt: 1 }}>
                                                    {[...reviews, ...report.findings.filter((item) => !item.reason)].map(
                                                        (finding, index) => (
                                                            <Alert key={index} severity={finding.reason ? 'warning' : 'info'}>
                                                                <strong>{finding.pin}</strong> · {finding.specialist || 'Unassigned'} ·{' '}
                                                                {finding.connection}
                                                                <div>{finding.reason || 'SQL structure matches ' + finding.metric}</div>
                                                            </Alert>
                                                        )
                                                    )}
                                                </Stack>
                                            </details>
                                        ) : (
                                            !report.limited && (
                                                <Typography variant='body2'>No saved PostgreSQL queries to compare.</Typography>
                                            )
                                        )}
                                    </>
                                )}
                            </Box>
                        )}
                        <Tabs
                            value={view}
                            onChange={(_e, next) => {
                                setView(next)
                            }}
                            sx={{ mb: 1 }}
                        >
                            <Tab value='draft' label='Draft' />
                            <Tab value='approved' label='Approved revision' />
                        </Tabs>
                        <Stack spacing={1.5} sx={{ pb: 1 }}>
                            <TextField
                                label='Owner ID'
                                size='small'
                                value={shown.ownerId || ''}
                                onChange={(event) => updateDraft({ ownerId: event.target.value })}
                                disabled={!editable}
                            />
                            {(shown.terms || []).map((term, index) => (
                                <Stack key={`term-${index}`} spacing={1}>
                                    <Stack direction='row' justifyContent='space-between' alignItems='center'>
                                        <Typography variant='body2'>Term</Typography>
                                        {editable && (
                                            <Button
                                                size='small'
                                                color='error'
                                                data-testid={`ql-contract-remove-term-${index}`}
                                                onClick={() => {
                                                    const terms = cloneContract(draft).terms
                                                    terms.splice(index, 1)
                                                    updateDraft({ terms })
                                                }}
                                            >
                                                Remove term
                                            </Button>
                                        )}
                                    </Stack>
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
                                    <ListTextField
                                        label='Specialist IDs'
                                        listKey={`term:${index}:specialistIds`}
                                        formatted={formatIds(term.specialistIds)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        testId={`ql-contract-term-specialists-${index}`}
                                        onCommit={(raw) => {
                                            const terms = cloneContract(draft).terms
                                            terms[index].specialistIds = splitIds(raw)
                                            updateDraft({ terms })
                                        }}
                                    />
                                    <ListTextField
                                        label='Metric IDs'
                                        listKey={`term:${index}:metricIds`}
                                        formatted={formatIds(term.metricIds)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const terms = cloneContract(draft).terms
                                            terms[index].metricIds = splitIds(raw)
                                            updateDraft({ terms })
                                        }}
                                    />
                                </Stack>
                            ))}
                            {(shown.metrics || []).map((metric, index) => (
                                <Stack key={`metric-${index}`} spacing={1}>
                                    <Stack direction='row' justifyContent='space-between' alignItems='center'>
                                        <Typography variant='body2'>Metric</Typography>
                                        {editable && (
                                            <Button
                                                size='small'
                                                color='error'
                                                data-testid={`ql-contract-remove-metric-${index}`}
                                                onClick={() => {
                                                    const metrics = cloneContract(draft).metrics
                                                    metrics.splice(index, 1)
                                                    updateDraft({ metrics })
                                                }}
                                            >
                                                Remove metric
                                            </Button>
                                        )}
                                    </Stack>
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
                                    <ListTextField
                                        label='Specialist IDs'
                                        listKey={`metric:${index}:specialistIds`}
                                        formatted={formatIds(metric.specialistIds)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].specialistIds = splitIds(raw)
                                            updateDraft({ metrics })
                                        }}
                                    />
                                    {metric.dialect && metric.dialect !== 'postgres' && (
                                        <Typography variant='body2'>
                                            Use one relation and exact catalog field names. Use a field or a simple aggregate such as
                                            SUM(Amount). Remote tools only read selected fields. The metric documents the calculation.
                                        </Typography>
                                    )}
                                    <TextField label='Dialect' size='small' value={metric.dialect || 'postgres'} disabled />
                                    <TextField
                                        label='Connection alias'
                                        size='small'
                                        value={metric.connectionAlias || ''}
                                        inputProps={{ 'data-testid': `ql-contract-metric-connection-${index}` }}
                                        disabled={!editable}
                                        onChange={(event) => {
                                            const metrics = cloneContract(draft).metrics
                                            const current = metrics[index]
                                            const priorDefault = newRelation(current.connectionAlias)
                                            if (current.relations?.length === 1 && contractsEqual(current.relations[0], priorDefault)) {
                                                current.relations = [newRelation(event.target.value)]
                                            }
                                            current.connectionAlias = event.target.value
                                            current.dialect = dialectFor(event.target.value)
                                            updateDraft({ metrics })
                                        }}
                                    />
                                    {(metric.relations || []).map((relation, relationIndex) => (
                                        <Stack key={`metric-${index}-relation-${relationIndex}`} spacing={1}>
                                            <Stack direction='row' justifyContent='space-between' alignItems='center'>
                                                <Typography variant='body2'>Relation</Typography>
                                                {editable && (
                                                    <Button
                                                        size='small'
                                                        color='error'
                                                        data-testid={`ql-contract-remove-relation-${index}-${relationIndex}`}
                                                        onClick={() => {
                                                            const metrics = cloneContract(draft).metrics
                                                            const relations = [...(metrics[index].relations || [])]
                                                            relations.splice(relationIndex, 1)
                                                            metrics[index].relations = relations
                                                            updateDraft({ metrics })
                                                        }}
                                                    >
                                                        Remove relation
                                                    </Button>
                                                )}
                                            </Stack>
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
                                    ))}
                                    {editable && (
                                        <Button
                                            size='small'
                                            onClick={() => {
                                                const metrics = cloneContract(draft).metrics
                                                metrics[index].relations = [
                                                    ...(metrics[index].relations || []),
                                                    newRelation(metric.connectionAlias)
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
                                    <ListTextField
                                        label='Filters'
                                        listKey={`metric:${index}:filters`}
                                        formatted={formatLines(metric.filters)}
                                        disabled={!editable}
                                        multiline
                                        minRows={2}
                                        helperText='One read-only filter per line. Leave empty for no filter.'
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        testId={`ql-contract-metric-filters-${index}`}
                                        onCommit={(raw) => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].filters = splitLines(raw)
                                            updateDraft({ metrics })
                                        }}
                                    />
                                    <ListTextField
                                        label='Grain entity keys'
                                        listKey={`metric:${index}:entityKeys`}
                                        formatted={formatIds(metric.grain?.entityKeys)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].grain = { ...(metrics[index].grain || {}), entityKeys: splitIds(raw) }
                                            updateDraft({ metrics })
                                        }}
                                    />
                                    <ListTextField
                                        label='Grain dimensions'
                                        listKey={`metric:${index}:dimensions`}
                                        formatted={formatIds(metric.grain?.dimensions)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].grain = { ...(metrics[index].grain || {}), dimensions: splitIds(raw) }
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
                                    <ListTextField
                                        label='Allowed join IDs'
                                        listKey={`metric:${index}:allowedJoinIds`}
                                        formatted={formatIds(metric.allowedJoinIds)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const metrics = cloneContract(draft).metrics
                                            metrics[index].allowedJoinIds = splitIds(raw)
                                            updateDraft({ metrics })
                                        }}
                                    />
                                </Stack>
                            ))}
                            {(shown.joins || []).map((join, index) => (
                                <Stack key={`join-${index}`} spacing={1}>
                                    <Stack direction='row' justifyContent='space-between' alignItems='center'>
                                        <Typography variant='body2'>Join</Typography>
                                        {editable && (
                                            <Button
                                                size='small'
                                                color='error'
                                                data-testid={`ql-contract-remove-join-${index}`}
                                                onClick={() => {
                                                    const joins = cloneContract(draft).joins
                                                    joins.splice(index, 1)
                                                    updateDraft({ joins })
                                                }}
                                            >
                                                Remove join
                                            </Button>
                                        )}
                                    </Stack>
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
                                    <ListTextField
                                        label='Join keys'
                                        listKey={`join:${index}:keys`}
                                        formatted={formatPairs(join.keys)}
                                        disabled={!editable}
                                        helperText='Comma-separated left:right column pairs.'
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        testId={`ql-contract-join-keys-${index}`}
                                        onCommit={(raw) => {
                                            const joins = cloneContract(draft).joins
                                            joins[index].keys = splitPairs(raw)
                                            updateDraft({ joins })
                                        }}
                                    />
                                    <ListTextField
                                        label='Join types'
                                        listKey={`join:${index}:joinTypes`}
                                        formatted={formatIds(join.joinTypes)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        testId={`ql-contract-join-types-${index}`}
                                        onCommit={(raw) => {
                                            const joins = cloneContract(draft).joins
                                            joins[index].joinTypes = splitIds(raw)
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
                                    <ListTextField
                                        label='Specialist IDs'
                                        listKey={`join:${index}:specialistIds`}
                                        formatted={formatIds(join.specialistIds)}
                                        disabled={!editable}
                                        rawLists={view === 'draft' ? rawLists : {}}
                                        setRawLists={setRawLists}
                                        onCommit={(raw) => {
                                            const joins = cloneContract(draft).joins
                                            joins[index].specialistIds = splitIds(raw)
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
                                                    { ...emptyTerm(), specialistIds: activeSpecialistId ? [activeSpecialistId] : [] }
                                                ]
                                            })
                                        }
                                    >
                                        Add term
                                    </Button>
                                    <Button
                                        size='small'
                                        onClick={() =>
                                            updateDraft({
                                                metrics: [...draft.metrics, newMetric()]
                                            })
                                        }
                                    >
                                        Add metric
                                    </Button>
                                    <Button
                                        size='small'
                                        onClick={() =>
                                            updateDraft({ joins: [...draft.joins, emptyJoin(activeConnectionId, activeSpecialistId)] })
                                        }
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
                                            {diffChangeKind(change)} {change.kind} {change.id} · {change.field}:{' '}
                                            {formatDiffValue(change.before)} → {formatDiffValue(change.after)}
                                        </Typography>
                                    ))
                                )}
                            </Box>
                            <Typography variant='body2' color='text.secondary'>
                                Refresh the Query Lab catalog before approval so relation columns can be verified.
                            </Typography>
                            {!catalogOnly && (
                                <TextField
                                    label='Proposal prompt'
                                    helperText='Include the exact relation, columns, calculation and grain. Propose replaces the unapproved draft and preserves test cases. Keep customer data and secrets out of the prompt.'
                                    size='small'
                                    value={prompt}
                                    onChange={(event) => setPrompt(event.target.value)}
                                    disabled={busy}
                                    inputProps={{ 'data-testid': 'ql-contract-prompt' }}
                                />
                            )}
                        </Stack>
                    </Box>
                    <Stack
                        direction='row'
                        spacing={1}
                        flexWrap='wrap'
                        useFlexGap
                        data-testid='ql-contract-actions'
                        sx={{ px: 2, py: 1.5, flexShrink: 0, borderTop: '1px solid', borderColor: 'divider' }}
                    >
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
                        {!catalogOnly && (
                            <Button size='small' onClick={propose} disabled={busy || !prompt.trim()} data-testid='ql-contract-propose'>
                                Propose
                            </Button>
                        )}
                        <Button
                            size='small'
                            onClick={review}
                            disabled={busy || dirty || !contract?.draftRevision}
                            data-testid='ql-contract-approve'
                        >
                            Approve
                        </Button>
                        <Button
                            size='small'
                            onClick={deactivate}
                            disabled={busy || !contract?.activeRevision}
                            data-testid='ql-contract-deactivate'
                        >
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
                </>
            )}
            <ContractReviewDialog
                open={reviewOpen}
                ownerId={draft.ownerId}
                diff={diffLines}
                sources={contract?.reviewedSources}
                stale={contract?.approval?.stale === true}
                busy={busy}
                onApprove={approve}
                onCancel={() => setReviewOpen(false)}
            />
            <Dialog
                open={replaceOpen}
                onClose={() => {
                    setReplaceOpen(false)
                    setReplaceAction(null)
                }}
                aria-labelledby='ql-contract-replace-title'
            >
                <DialogTitle id='ql-contract-replace-title'>Unsaved contract draft</DialogTitle>
                <DialogContent>
                    <Typography variant='body2'>
                        {replaceAction?.type === 'deactivate'
                            ? 'Save the draft, discard the edits, or keep editing before deactivating.'
                            : replaceAction?.type === 'propose'
                            ? 'Save the draft, discard the edits, or keep editing before proposing a replacement.'
                            : replaceAction?.type === 'enable'
                            ? 'Save the draft, discard the edits, or keep editing before changing semantic contracts.'
                            : 'Save the draft, discard the edits, or keep editing.'}
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button
                        onClick={() => {
                            setReplaceOpen(false)
                            setReplaceAction(null)
                        }}
                        data-testid={replaceAction?.type === 'deactivate' ? 'ql-contract-deactivate-cancel' : 'ql-contract-replace-cancel'}
                    >
                        Cancel
                    </Button>
                    <Button
                        onClick={async () => {
                            const action = replaceAction
                            discard()
                            setReplaceOpen(false)
                            setReplaceAction(null)
                            await runReplaceAction(action)
                        }}
                        data-testid={
                            replaceAction?.type === 'deactivate' ? 'ql-contract-deactivate-discard' : 'ql-contract-replace-discard'
                        }
                    >
                        Discard
                    </Button>
                    <Button
                        onClick={async () => {
                            const action = replaceAction
                            const saved = await saveDraft()
                            if (!saved) return
                            setReplaceOpen(false)
                            setReplaceAction(null)
                            await runReplaceAction(action, saved)
                        }}
                        data-testid={replaceAction?.type === 'deactivate' ? 'ql-contract-deactivate-save' : 'ql-contract-replace-save'}
                    >
                        Save draft
                    </Button>
                </DialogActions>
            </Dialog>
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
})

ContractEditor.propTypes = {
    chatflowId: PropTypes.string,
    chatflowUpdatedDate: PropTypes.oneOfType([PropTypes.string, PropTypes.instanceOf(Date)]),
    draftHash: PropTypes.string,
    activeSpecialistId: PropTypes.string,
    activeConnectionId: PropTypes.string,
    connectionDialects: PropTypes.object,
    relationHint: PropTypes.object,
    catalogOnly: PropTypes.bool,
    currentUserId: PropTypes.string,
    visible: PropTypes.bool,
    onDirtyChange: PropTypes.func
}

HarnessContractEditor.propTypes = ContractEditor.propTypes

export default ContractEditor

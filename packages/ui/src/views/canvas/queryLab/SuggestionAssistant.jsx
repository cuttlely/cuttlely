import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'react'
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    Divider,
    FormControlLabel,
    Stack,
    TextField,
    Typography
} from '@mui/material'
import { MAX_QUESTION_CHARS, formatRelationKindLabel } from './model'

const SuggestionAssistant = ({
    primaryKey = 'choose-tables',
    specialist,
    postgresNode,
    llmConfig,
    catalog,
    selectedRelations = [],
    suggestionResult,
    loading = false,
    error = null,
    stale = false,
    disabled = false,
    cooldownSeconds = 0,
    onRequestSuggestions,
    onCancelSuggestions,
    onInspectRelation,
    onApplyProposals
}) => {
    const [question, setQuestion] = useState('')
    const [checkedProposalNames, setCheckedProposalNames] = useState(() => new Set())
    const [replaceMode, setReplaceMode] = useState(false)
    const [reviewOpen, setReviewOpen] = useState(false)
    const [elapsedSeconds, setElapsedSeconds] = useState(0)

    // Proposals start unchecked whenever a new suggestion result arrives (§6.3).
    useEffect(() => {
        setCheckedProposalNames(new Set())
        setReplaceMode(false)
        setReviewOpen(false)
    }, [suggestionResult?.suggestionId])

    useEffect(() => {
        if (!loading) {
            setElapsedSeconds(0)
            return undefined
        }
        const started = Date.now()
        const timer = setInterval(() => {
            setElapsedSeconds(Math.floor((Date.now() - started) / 1000))
        }, 1000)
        return () => clearInterval(timer)
    }, [loading])

    const suggestions = useMemo(
        () => (Array.isArray(suggestionResult?.suggestions) ? suggestionResult.suggestions : []),
        [suggestionResult?.suggestions]
    )

    const chosenProposals = useMemo(
        () => suggestions.filter((item) => checkedProposalNames.has(item.relation?.name)).map((item) => item.relation),
        [suggestions, checkedProposalNames]
    )

    const removedOnReplace = useMemo(() => {
        if (!replaceMode) return []
        const keep = new Set(chosenProposals.map((r) => r.name))
        return (selectedRelations || []).filter((r) => !keep.has(r.name)).map((r) => r.name)
    }, [replaceMode, chosenProposals, selectedRelations])

    const canSubmit = Boolean(!disabled && !loading && cooldownSeconds <= 0 && specialist && postgresNode && catalog?.catalogId)

    const toggleProposal = (name) => {
        setCheckedProposalNames((prev) => {
            const next = new Set(prev)
            if (next.has(name)) next.delete(name)
            else next.add(name)
            return next
        })
    }

    const selectAllSuggested = () => {
        setCheckedProposalNames(new Set(suggestions.map((s) => s.relation?.name).filter(Boolean)))
    }

    const confirmApply = () => {
        if (chosenProposals.length === 0 || stale) return
        onApplyProposals?.({
            proposedRelations: chosenProposals,
            mode: replaceMode ? 'replace' : 'add',
            suggestionId: suggestionResult?.suggestionId || '',
            catalogFingerprint: suggestionResult?.catalogFingerprint || catalog?.catalogFingerprint || ''
        })
        setReviewOpen(false)
    }

    return (
        <Box
            component='aside'
            aria-label='Query Lab suggestion assistant'
            data-testid='ql-suggestion-assistant'
            sx={{
                width: { xs: '100%', lg: 360 },
                minWidth: { lg: 320 },
                maxWidth: { lg: 400 },
                flexShrink: 0,
                borderLeft: { lg: '1px solid' },
                borderTop: { xs: '1px solid', lg: 'none' },
                borderColor: 'divider',
                display: 'flex',
                flexDirection: 'column',
                overflowY: 'auto',
                p: 1.5,
                gap: 1.25
            }}
        >
            <Typography variant='overline' sx={{ fontWeight: 700 }}>
                Suggestion assistant
            </Typography>

            <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }} data-testid='ql-assistant-context'>
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
                    <strong>Specialist:</strong> {specialist?.specialistName || 'None selected'}
                </Typography>
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
                    <strong>Connection:</strong> {postgresNode?.label || 'None wired'}
                </Typography>
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
                    <strong>Model:</strong>{' '}
                    {llmConfig?.workspace
                        ? 'Workspace default'
                        : llmConfig
                        ? `${llmConfig.provider} / ${llmConfig.model}`
                        : 'Not configured'}
                </Typography>
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
                    <strong>Metadata sent:</strong> Catalog schema names, relation names, column names/types/comments only (no row data or
                    secrets).
                </Typography>
            </Box>

            <TextField
                multiline
                minRows={3}
                maxRows={6}
                size='small'
                label='What should this specialist answer?'
                placeholder='Describe a business question or reporting goal for this specialist…'
                value={question}
                onChange={(e) => setQuestion(e.target.value.slice(0, MAX_QUESTION_CHARS))}
                helperText={`${question.length}/${MAX_QUESTION_CHARS} characters`}
                inputProps={{ 'data-testid': 'ql-assistant-question' }}
            />

            <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                <Button
                    size='small'
                    variant={primaryKey === 'choose-tables' && suggestions.length === 0 ? 'contained' : 'outlined'}
                    disabled={!canSubmit || !question.trim()}
                    onClick={() => onRequestSuggestions?.({ purpose: 'question', question: question.trim() })}
                    data-testid='ql-suggest-question-btn'
                    sx={{ textTransform: 'none' }}
                >
                    Suggest for question
                </Button>
                <Button
                    size='small'
                    variant='outlined'
                    disabled={!canSubmit}
                    onClick={() => onRequestSuggestions?.({ purpose: 'role' })}
                    data-testid='ql-suggest-role-btn'
                    sx={{ textTransform: 'none' }}
                >
                    Suggest for this specialist&apos;s role
                </Button>
            </Stack>

            {loading && (
                <Alert
                    severity='info'
                    variant='outlined'
                    data-testid='ql-suggest-loading'
                    action={
                        <Button size='small' color='inherit' onClick={onCancelSuggestions} data-testid='ql-suggest-cancel'>
                            Cancel
                        </Button>
                    }
                >
                    <Stack direction='row' spacing={1} alignItems='center'>
                        <CircularProgress size={14} />
                        <Typography variant='caption'>Requesting schema suggestions… ({elapsedSeconds}s)</Typography>
                    </Stack>
                </Alert>
            )}

            {cooldownSeconds > 0 && (
                <Alert severity='warning' variant='outlined' data-testid='ql-suggestion-cooldown'>
                    Rate limit active — retry available in {cooldownSeconds}s.
                </Alert>
            )}
            {error && (
                <Alert severity='error' variant='outlined' data-testid='ql-suggest-error'>
                    <Typography variant='caption' sx={{ display: 'block', fontWeight: 700 }}>
                        {error.code}: {error.message}
                    </Typography>
                    {error.retryAfterSeconds !== null && (
                        <Typography variant='caption' sx={{ display: 'block' }}>
                            Wait {error.retryAfterSeconds}s before retrying. Your current selections are preserved.
                        </Typography>
                    )}
                </Alert>
            )}

            {stale && suggestionResult && (
                <Alert severity='warning' variant='outlined' data-testid='ql-suggest-stale'>
                    The graph, catalog, or model configuration changed since these suggestions were generated. Request fresh suggestions
                    before applying.
                </Alert>
            )}

            {suggestionResult && (
                <Box data-testid='ql-suggest-results'>
                    <Divider sx={{ my: 1 }} />
                    <Stack direction='row' justifyContent='space-between' alignItems='center' sx={{ mb: 1 }}>
                        <Typography variant='subtitle2' sx={{ fontWeight: 700 }}>
                            Proposed relations ({suggestions.length})
                        </Typography>
                        {suggestions.length > 0 && (
                            <Button
                                size='small'
                                variant='text'
                                onClick={selectAllSuggested}
                                data-testid='ql-select-suggested-btn'
                                sx={{ textTransform: 'none' }}
                            >
                                Select suggested
                            </Button>
                        )}
                    </Stack>

                    {suggestionResult.warnings?.length > 0 && (
                        <Alert severity='info' variant='outlined' sx={{ mb: 1 }}>
                            {suggestionResult.warnings.join(' ')}
                        </Alert>
                    )}

                    {suggestionResult.rejected?.length > 0 && (
                        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mb: 1 }}>
                            Filtered out {suggestionResult.rejected.reduce((sum, r) => sum + (Number(r.count) || 0), 0)} unverified model
                            items.
                        </Typography>
                    )}

                    <Stack spacing={1}>
                        {suggestions.map((item) => {
                            const relName = item.relation?.name || ''
                            const checked = checkedProposalNames.has(relName)
                            return (
                                <Box
                                    key={relName}
                                    data-testid={`ql-proposal-${relName}`}
                                    sx={{
                                        p: 1,
                                        borderRadius: 1,
                                        border: '1px solid',
                                        borderColor: checked ? 'primary.main' : 'divider'
                                    }}
                                >
                                    <Stack direction='row' alignItems='center' spacing={0.5}>
                                        <Checkbox
                                            size='small'
                                            checked={checked}
                                            onChange={() => toggleProposal(relName)}
                                            inputProps={{ 'aria-label': `Include suggested relation ${relName}` }}
                                            data-testid={`ql-proposal-checkbox-${relName}`}
                                        />
                                        <Typography variant='body2' sx={{ fontFamily: 'monospace', fontWeight: 600, flex: 1 }} noWrap>
                                            {relName}
                                        </Typography>
                                        <Chip
                                            size='small'
                                            variant='outlined'
                                            label={formatRelationKindLabel(item.relation?.kind)}
                                            sx={{ height: 18, fontSize: '0.68rem' }}
                                        />
                                    </Stack>

                                    <Typography variant='caption' color='text.secondary' sx={{ display: 'block', pl: 1, mt: 0.25 }}>
                                        {item.rationale}
                                    </Typography>

                                    <Stack
                                        direction='row'
                                        spacing={1}
                                        alignItems='center'
                                        flexWrap='wrap'
                                        useFlexGap
                                        sx={{ pl: 1, mt: 0.5 }}
                                    >
                                        <Chip
                                            size='small'
                                            variant='outlined'
                                            label={`Confidence ${Math.round((Number(item.confidence) || 0) * 100)}%`}
                                            sx={{ height: 18, fontSize: '0.66rem' }}
                                        />
                                        {(item.citations || []).map((cit) => (
                                            <Button
                                                key={`${cit.relation}:${(cit.columns || []).join(',')}`}
                                                size='small'
                                                variant='text'
                                                onClick={() => onInspectRelation?.(cit.relation)}
                                                sx={{
                                                    textTransform: 'none',
                                                    p: 0,
                                                    minWidth: 0,
                                                    fontSize: '0.72rem',
                                                    fontFamily: 'monospace'
                                                }}
                                            >
                                                {cit.relation}({(cit.columns || []).join(', ')})
                                            </Button>
                                        ))}
                                    </Stack>
                                </Box>
                            )
                        })}
                    </Stack>

                    {suggestionResult.starterQuestions?.length > 0 && (
                        <Box sx={{ mt: 1.5 }}>
                            <Typography variant='caption' sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                                Starter question hints (plain text):
                            </Typography>
                            {suggestionResult.starterQuestions.map((q, idx) => (
                                <Typography key={idx} variant='caption' color='text.secondary' sx={{ display: 'block', mb: 0.25 }}>
                                    • {q}
                                </Typography>
                            ))}
                        </Box>
                    )}

                    {suggestions.length > 0 && (
                        <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                            <FormControlLabel
                                control={
                                    <Checkbox
                                        size='small'
                                        checked={replaceMode}
                                        onChange={(e) => setReplaceMode(e.target.checked)}
                                        data-testid='ql-replace-mode-checkbox'
                                    />
                                }
                                label={
                                    <Typography variant='caption'>
                                        Replace all checked relations (default adds to current selections)
                                    </Typography>
                                }
                            />

                            {!reviewOpen ? (
                                <Button
                                    size='small'
                                    variant={primaryKey === 'choose-tables' ? 'contained' : 'outlined'}
                                    fullWidth
                                    disabled={chosenProposals.length === 0 || stale || disabled}
                                    onClick={() => setReviewOpen(true)}
                                    data-testid='ql-apply-proposals-review-btn'
                                    sx={{ textTransform: 'none', mt: 0.5 }}
                                >
                                    Apply to specialist ({chosenProposals.length})
                                </Button>
                            ) : (
                                <Alert severity='info' variant='outlined' sx={{ mt: 0.75 }} data-testid='ql-proposal-review-panel'>
                                    <Typography variant='caption' sx={{ display: 'block', fontWeight: 700 }}>
                                        {replaceMode ? 'Replace local checkboxes' : 'Add to local checkboxes'} ({chosenProposals.length})
                                    </Typography>
                                    {replaceMode && removedOnReplace.length > 0 && (
                                        <Typography variant='caption' sx={{ display: 'block', mt: 0.25 }}>
                                            Will remove: {removedOnReplace.join(', ')}
                                            {postgresNode?.pinnedQueriesCount > 0
                                                ? ` · ${postgresNode.pinnedQueriesCount} saved pin(s) may need re-testing`
                                                : ''}
                                        </Typography>
                                    )}
                                    <Stack direction='row' spacing={1} sx={{ mt: 0.75 }}>
                                        <Button
                                            size='small'
                                            variant={primaryKey === 'choose-tables' ? 'contained' : 'outlined'}
                                            onClick={confirmApply}
                                            data-testid='ql-confirm-apply-proposals'
                                            sx={{ textTransform: 'none' }}
                                        >
                                            Confirm local update
                                        </Button>
                                        <Button
                                            size='small'
                                            variant='text'
                                            onClick={() => setReviewOpen(false)}
                                            sx={{ textTransform: 'none' }}
                                        >
                                            Cancel
                                        </Button>
                                    </Stack>
                                </Alert>
                            )}
                        </Box>
                    )}
                </Box>
            )}
        </Box>
    )
}

SuggestionAssistant.propTypes = {
    primaryKey: PropTypes.string,
    specialist: PropTypes.object,
    postgresNode: PropTypes.object,
    llmConfig: PropTypes.object,
    catalog: PropTypes.object,
    selectedRelations: PropTypes.array,
    suggestionResult: PropTypes.object,
    loading: PropTypes.bool,
    error: PropTypes.object,
    stale: PropTypes.bool,
    disabled: PropTypes.bool,
    cooldownSeconds: PropTypes.number,
    onRequestSuggestions: PropTypes.func,
    onCancelSuggestions: PropTypes.func,
    onInspectRelation: PropTypes.func,
    onApplyProposals: PropTypes.func
}

export default SuggestionAssistant

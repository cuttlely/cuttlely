import PropTypes from 'prop-types'
import { useState } from 'react'
import { ONE_CONNECTION_NOTICE } from './model'
import { queryLabPublishHint, queryLabSaveUpdatesLive } from './copy'
import { statusChipSx } from './statusChip'
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Stack, Typography } from '@mui/material'

const SyncPreview = ({
    plan,
    primaryKey,
    syncPreviewMeta,
    hasPendingSelectionEdits = false,
    appliedNeedsSave = false,
    isDirty = false,
    saveBusy = false,
    draftStatus = null,
    postgresSource = false,
    pinJobRunning = false,
    hasVerifiedPreview = false,
    activeSpecialistMultipleConnections = false,
    activeSpecialistMissingConnection = false,
    previewLoading = false,
    previewError = null,
    onPreviewSync,
    onApplyPlan,
    onDiscardSelectionEdits,
    onSaveHarness
}) => {
    const [splitConfirmed, setSplitConfirmed] = useState(false)

    const blockers = Array.isArray(plan?.blockers) ? plan.blockers : []
    const changes = Array.isArray(plan?.changes) ? plan.changes : []
    const splits = Array.isArray(plan?.splits) ? plan.splits : []

    const sharedPinsBlocker = blockers.find((b) => b.code === 'SHARED_NODE_HAS_PINS')
    const multiConnBlocker =
        blockers.find((b) => b.code === 'QL_MULTIPLE_POSTGRES_CONNECTIONS') ||
        (activeSpecialistMultipleConnections
            ? {
                  code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS',
                  message: ONE_CONNECTION_NOTICE
              }
            : null)
    const otherBlockers = blockers.filter((b) => b.code !== 'SHARED_NODE_HAS_PINS' && b.code !== 'QL_MULTIPLE_POSTGRES_CONNECTIONS')
    const connectionBlocked = Boolean(multiConnBlocker) || activeSpecialistMissingConnection

    const requiresSplitReview = splits.length > 0 && blockers.length === 0
    const hasPendingWork = changes.length > 0 || splits.length > 0 || hasPendingSelectionEdits
    const canApply =
        hasVerifiedPreview && blockers.length === 0 && !connectionBlocked && hasPendingWork && (!requiresSplitReview || splitConfirmed)

    const hasDraft = Boolean(draftStatus?.draft)
    const saveUpdatesLive = queryLabSaveUpdatesLive(draftStatus)
    const saveStateLabel = hasPendingSelectionEdits
        ? 'Changes not applied yet'
        : appliedNeedsSave
        ? 'Applied changes need Save'
        : isDirty
        ? 'Unsaved canvas changes'
        : hasDraft
        ? 'Saved draft. Publish from the header when ready.'
        : 'Saved and live'

    return (
        <Box
            component='section'
            aria-label='Review and save'
            data-testid='ql-sync-preview'
            sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                p: 1.5,
                bgcolor: 'background.paper'
            }}
        >
            <Stack
                direction={{ xs: 'column', md: 'row' }}
                justifyContent='space-between'
                alignItems={{ md: 'center' }}
                spacing={1}
                sx={{ mb: 1 }}
            >
                <Stack direction='row' spacing={1} alignItems='center' flexWrap='wrap' useFlexGap>
                    <Typography variant='subtitle2' sx={{ fontWeight: 700 }}>
                        Review changes
                    </Typography>
                    <Chip
                        size='small'
                        variant='outlined'
                        sx={(theme) => statusChipSx(theme, appliedNeedsSave ? 'warning' : hasDraft ? 'info' : 'success')}
                        label={saveStateLabel}
                        data-testid='ql-save-state-chip'
                    />
                    {syncPreviewMeta && (
                        <Typography variant='caption' color='text.secondary'>
                            Tables checked: {syncPreviewMeta.verifiedRelations ?? 0} · Saved queries affected:{' '}
                            {syncPreviewMeta.affectedPins ?? 0}
                        </Typography>
                    )}
                </Stack>

                <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                    <Button
                        size='small'
                        variant='text'
                        disabled={!hasPendingSelectionEdits}
                        onClick={onDiscardSelectionEdits}
                        data-testid='ql-discard-selection-edits'
                        title='Go back to the last applied tables. You stay in Query Lab.'
                        sx={{ textTransform: 'none' }}
                    >
                        Reset selection
                    </Button>
                    {onPreviewSync && (
                        <Button
                            size='small'
                            variant={primaryKey === 'review' ? 'contained' : 'outlined'}
                            disabled={previewLoading || blockers.length > 0 || connectionBlocked}
                            onClick={onPreviewSync}
                            data-testid='ql-preview-sync'
                            sx={{ textTransform: 'none' }}
                        >
                            {previewLoading ? 'Checking…' : 'Review changes'}
                        </Button>
                    )}
                    <Button
                        size='small'
                        variant={primaryKey === 'apply' ? 'contained' : 'outlined'}
                        disabled={!canApply || previewLoading}
                        onClick={() => {
                            onApplyPlan?.(plan)
                            setSplitConfirmed(false)
                        }}
                        data-testid='ql-apply-mapping-changes'
                        sx={{ textTransform: 'none' }}
                    >
                        Apply changes
                    </Button>
                    <Button
                        size='small'
                        variant={primaryKey === 'save' ? 'contained' : 'outlined'}
                        disabled={saveBusy || (!isDirty && !appliedNeedsSave)}
                        onClick={onSaveHarness}
                        data-testid='ql-save-harness'
                        sx={{ textTransform: 'none' }}
                    >
                        {saveBusy ? 'Saving…' : 'Save'}
                    </Button>
                </Stack>
            </Stack>

            {previewError && (
                <Alert severity='error' variant='outlined' sx={{ mb: 1 }} data-testid='ql-preview-error'>
                    {previewError.message || 'Could not check the changes.'}
                </Alert>
            )}
            {pinJobRunning && (
                <Alert severity='info' variant='outlined' sx={{ mb: 1 }} data-testid='ql-pin-job-notice'>
                    A pinned-query test run is in progress. Applying scope changes will invalidate in-flight results for modified sources.
                </Alert>
            )}

            {sharedPinsBlocker && (
                <Alert severity='error' variant='outlined' sx={{ mb: 1 }} data-testid='ql-shared-node-has-pins-alert'>
                    <strong>409 SHARED_NODE_HAS_PINS:</strong>{' '}
                    {sharedPinsBlocker.message ||
                        'Cannot auto-split a shared PostgreSQL node that already has saved pinned queries. Remove or migrate its pins, or wire a dedicated PostgreSQL node.'}
                </Alert>
            )}

            {activeSpecialistMissingConnection && (
                <Alert severity='warning' variant='outlined' sx={{ mb: 1 }} data-testid='ql-missing-connection-blocker-alert'>
                    This specialist has no wired Query Lab connection. Connect it in Canvas before previewing or applying a mapping.
                </Alert>
            )}

            {multiConnBlocker && (
                <Alert severity='error' variant='outlined' sx={{ mb: 1 }} data-testid='ql-multi-conn-blocker-alert'>
                    <strong>422 QL_MULTIPLE_POSTGRES_CONNECTIONS:</strong> {multiConnBlocker.message}
                </Alert>
            )}

            {otherBlockers.map((b, idx) => (
                <Alert key={`${b.code}-${idx}`} severity='error' variant='outlined' sx={{ mb: 1 }}>
                    <strong>{b.code}:</strong> {b.message || 'Resolve this blocker before applying changes.'}
                </Alert>
            ))}

            {requiresSplitReview && (
                <Alert severity='warning' variant='outlined' sx={{ mb: 1 }} data-testid='ql-split-by-scope-review'>
                    <Typography variant='caption' sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                        Split by scope required ({splits.length} pin-free shared node{splits.length === 1 ? '' : 's'}):
                    </Typography>
                    {splits.map((s) => (
                        <Typography key={s.newNodeId} variant='caption' sx={{ display: 'block', fontFamily: 'monospace' }}>
                            • Clone {s.sourceNodeId} → {s.newNodeId} for specialist(s): {(s.consumerSpecialistNodeIds || []).join(', ')} (
                            {s.reason})
                        </Typography>
                    ))}
                    <FormControlLabel
                        sx={{ mt: 0.5 }}
                        control={
                            <Checkbox
                                size='small'
                                checked={splitConfirmed}
                                onChange={(e) => setSplitConfirmed(e.target.checked)}
                                data-testid='ql-confirm-split-by-scope'
                            />
                        }
                        label={
                            <Typography variant='caption'>
                                Split by scope — clone shared connections without pins and rewire only the listed specialist(s)
                            </Typography>
                        }
                    />
                </Alert>
            )}

            {changes.length > 0 && (
                <Stack spacing={0.5} sx={{ mb: 0.75 }} data-testid='ql-plan-changes'>
                    {changes.map((ch) => (
                        <Typography key={ch.nodeId} variant='caption' color='text.secondary' sx={{ fontFamily: 'monospace' }}>
                            Node {ch.nodeId}:{' '}
                            {ch.after.denyAll
                                ? 'Blocks all tables'
                                : `${ch.after.relations.length} table(s) [${ch.after.relations.slice(0, 4).join(', ')}${
                                      ch.after.relations.length > 4 ? ', …' : ''
                                  }]`}
                            {ch.invalidatePinIds?.length > 0 ? ` · ${ch.invalidatePinIds.length} pin(s) will require re-test` : ''}
                        </Typography>
                    ))}
                </Stack>
            )}

            {hasDraft && !appliedNeedsSave && !isDirty && !hasPendingSelectionEdits && (
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }} data-testid='ql-publish-hint'>
                    {queryLabPublishHint({ postgresSource, saveUpdatesLive })}
                </Typography>
            )}
        </Box>
    )
}

SyncPreview.propTypes = {
    primaryKey: PropTypes.string,
    plan: PropTypes.object,
    syncPreviewMeta: PropTypes.object,
    hasPendingSelectionEdits: PropTypes.bool,
    appliedNeedsSave: PropTypes.bool,
    isDirty: PropTypes.bool,
    saveBusy: PropTypes.bool,
    draftStatus: PropTypes.object,
    postgresSource: PropTypes.bool,
    pinJobRunning: PropTypes.bool,
    hasVerifiedPreview: PropTypes.bool,
    activeSpecialistMultipleConnections: PropTypes.bool,
    activeSpecialistMissingConnection: PropTypes.bool,
    previewLoading: PropTypes.bool,
    previewError: PropTypes.object,
    onPreviewSync: PropTypes.func,
    onApplyPlan: PropTypes.func,
    onDiscardSelectionEdits: PropTypes.func,
    onSaveHarness: PropTypes.func
}

export default SyncPreview

import PropTypes from 'prop-types'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material'
import { diffChangeKind, formatDiffValue } from './contractModel'

export default function ContractReviewDialog({ open, ownerId, diff = [], sources = [], stale = false, busy = false, onApprove, onCancel }) {
    return (
        <Dialog open={open} onClose={busy ? undefined : onCancel} aria-labelledby='ql-contract-review-title' fullWidth maxWidth='sm'>
            <DialogTitle id='ql-contract-review-title'>Approve semantic contract</DialogTitle>
            <DialogContent>
                <Stack spacing={1.5} sx={{ pt: 1 }}>
                    <Typography variant='body2'>
                        Approval records an immutable revision. A model proposal stays unapproved until you confirm this review.
                    </Typography>
                    <Typography variant='body2'>Owner: {ownerId || 'Unresolved'}</Typography>
                    {sources.map((source) => (
                        <Typography key={source.alias} variant='body2'>
                            {source.alias} · Credential updated {source.credentialUpdatedDate} · Catalog{' '}
                            {source.catalogFingerprint?.slice(0, 12)}
                        </Typography>
                    ))}
                    {stale && (
                        <Typography variant='body2' color='warning.main'>
                            The current approval is stale because the harness graph, credential revision or catalog identity changed.
                        </Typography>
                    )}
                    {diff.length === 0 ? (
                        <Typography variant='body2'>The draft matches the active approved revision.</Typography>
                    ) : (
                        diff.map((change, index) => (
                            <Stack
                                key={`${change.kind}-${change.id}-${change.field}-${index}`}
                                spacing={0.25}
                                data-testid='ql-contract-diff-row'
                            >
                                <Typography variant='body2'>
                                    {diffChangeKind(change)} {change.kind} {change.id || 'document'} · {change.field}
                                </Typography>
                                <Typography variant='body2' color='text.secondary'>
                                    Before: {formatDiffValue(change.before)}
                                </Typography>
                                <Typography variant='body2' color='text.secondary'>
                                    After: {formatDiffValue(change.after)}
                                </Typography>
                            </Stack>
                        ))
                    )}
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={onCancel} disabled={busy}>
                    Cancel
                </Button>
                <Button onClick={onApprove} variant='contained' disabled={busy} data-testid='ql-contract-approve-confirm'>
                    Approve
                </Button>
            </DialogActions>
        </Dialog>
    )
}

ContractReviewDialog.propTypes = {
    open: PropTypes.bool,
    ownerId: PropTypes.string,
    diff: PropTypes.array,
    sources: PropTypes.array,
    stale: PropTypes.bool,
    busy: PropTypes.bool,
    onApprove: PropTypes.func,
    onCancel: PropTypes.func
}

import PropTypes from 'prop-types'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material'

// Query Lab selection edits live outside the canvas until they are applied. Edit JSON replaces the
// graph, so those edits need the same apply or discard review first. Apply here stays local.
const QueryLabEditJsonDialog = ({ open, busy = false, error = null, onApply, onDiscard, onCancel }) => (
    <Dialog open={open} onClose={busy ? undefined : onCancel} data-testid='ql-edit-json-dialog' aria-labelledby='ql-edit-json-title'>
        <DialogTitle id='ql-edit-json-title'>Unsaved Query Lab selection edits</DialogTitle>
        <DialogContent>
            You changed relation selections in Query Lab but did not apply them. Apply puts those selections on the canvas, then opens Edit
            JSON. Discard drops the selection edits and opens Edit JSON. Neither action saves the harness.
            {error && (
                <Alert severity='warning' variant='outlined' sx={{ mt: 1.5 }} data-testid='ql-edit-json-error'>
                    {error}
                </Alert>
            )}
        </DialogContent>
        <DialogActions>
            <Button onClick={onCancel} disabled={busy} data-testid='ql-edit-json-cancel' sx={{ textTransform: 'none' }}>
                Cancel
            </Button>
            <Button onClick={onDiscard} disabled={busy} color='error' data-testid='ql-edit-json-discard' sx={{ textTransform: 'none' }}>
                Discard
            </Button>
            <Button onClick={onApply} disabled={busy} variant='contained' data-testid='ql-edit-json-apply' sx={{ textTransform: 'none' }}>
                {busy ? 'Applying…' : 'Apply selections'}
            </Button>
        </DialogActions>
    </Dialog>
)

QueryLabEditJsonDialog.propTypes = {
    open: PropTypes.bool,
    busy: PropTypes.bool,
    error: PropTypes.string,
    onApply: PropTypes.func,
    onDiscard: PropTypes.func,
    onCancel: PropTypes.func
}

export default QueryLabEditJsonDialog

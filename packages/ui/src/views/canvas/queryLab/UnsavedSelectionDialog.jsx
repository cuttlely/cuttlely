import PropTypes from 'prop-types'
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Alert } from '@mui/material'

// Shown when the user leaves the harness canvas (header Back, browser Back, or an in-app link) while Query Lab has
// selection edits that were never applied. Save applies and saves them, Discard drops them, Cancel stays on the page.
const UnsavedSelectionDialog = ({
    open,
    busy = false,
    error = null,
    contractDirty = false,
    selectionDirty = true,
    onSave,
    onDiscard,
    onCancel
}) => (
    <Dialog
        open={open}
        onClose={busy ? undefined : onCancel}
        data-testid='ql-unsaved-selection-dialog'
        aria-labelledby='ql-unsaved-selection-title'
    >
        <DialogTitle id='ql-unsaved-selection-title'>
            {contractDirty && !selectionDirty ? 'Unsaved semantic contract draft' : 'Unsaved Query Lab edits'}
        </DialogTitle>
        <DialogContent>
            <DialogContentText>
                {contractDirty && selectionDirty
                    ? 'You have unapplied relation selections and an unsaved contract draft. Save draft keeps the contract and applies the selection edits before leaving. Discard drops both. Cancel stays on the page.'
                    : contractDirty
                    ? 'You edited the semantic contract but did not save the draft. Save draft stores it before leaving. Discard drops the edits. Cancel stays on the page.'
                    : 'You changed relation selections in Query Lab but did not apply them. Save applies the selection edits and saves the harness before leaving. Discard leaves without them.'}
            </DialogContentText>
            {error && (
                <Alert severity='warning' variant='outlined' sx={{ mt: 1.5 }} data-testid='ql-unsaved-selection-error'>
                    {error}
                </Alert>
            )}
        </DialogContent>
        <DialogActions>
            <Button onClick={onCancel} disabled={busy} data-testid='ql-unsaved-selection-cancel' sx={{ textTransform: 'none' }}>
                Cancel
            </Button>
            <Button
                onClick={onDiscard}
                disabled={busy}
                color='error'
                data-testid='ql-unsaved-selection-discard'
                sx={{ textTransform: 'none' }}
            >
                Discard
            </Button>
            <Button
                onClick={onSave}
                disabled={busy}
                variant='contained'
                data-testid='ql-unsaved-selection-save'
                sx={{ textTransform: 'none' }}
            >
                {busy ? 'Saving…' : contractDirty && !selectionDirty ? 'Save draft' : 'Save'}
            </Button>
        </DialogActions>
    </Dialog>
)

UnsavedSelectionDialog.propTypes = {
    open: PropTypes.bool,
    busy: PropTypes.bool,
    error: PropTypes.string,
    contractDirty: PropTypes.bool,
    selectionDirty: PropTypes.bool,
    onSave: PropTypes.func,
    onDiscard: PropTypes.func,
    onCancel: PropTypes.func
}

export default UnsavedSelectionDialog

import PropTypes from 'prop-types'
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Alert } from '@mui/material'

// Shown when the user leaves the harness canvas (header Back, browser Back, or an in-app link) while Query Lab has
// selection edits that were never applied. Save applies and saves them, Discard drops them, Cancel stays on the page.
const UnsavedSelectionDialog = ({ open, busy = false, error = null, onSave, onDiscard, onCancel }) => (
    <Dialog
        open={open}
        onClose={busy ? undefined : onCancel}
        data-testid='ql-unsaved-selection-dialog'
        aria-labelledby='ql-unsaved-selection-title'
    >
        <DialogTitle id='ql-unsaved-selection-title'>Unsaved Query Lab selection edits</DialogTitle>
        <DialogContent>
            <DialogContentText>
                You changed relation selections in Query Lab but did not apply them. Save applies the selection edits and saves the harness
                before leaving. Discard leaves without them.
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
                {busy ? 'Saving…' : 'Save'}
            </Button>
        </DialogActions>
    </Dialog>
)

UnsavedSelectionDialog.propTypes = {
    open: PropTypes.bool,
    busy: PropTypes.bool,
    error: PropTypes.string,
    onSave: PropTypes.func,
    onDiscard: PropTypes.func,
    onCancel: PropTypes.func
}

export default UnsavedSelectionDialog

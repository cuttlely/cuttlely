import { useEffect, useId, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Typography } from '@mui/material'
import { IconArrowLeft, IconX } from '@tabler/icons-react'
import { CodeEditor } from '@/ui-component/editor/CodeEditor'
import { canvasDocumentsEqual, editedCanvasTextChanged, parseAndValidateEditedCanvas } from './editCanvasJson'

const APPLY_NOTE = 'Your canvas will still need Save.'

const EditCanvasJsonDialog = ({
    open,
    kind,
    initialText,
    canvasRevision,
    currentRevision,
    currentCanvasText,
    isDarkMode = false,
    onApply,
    onClose,
    onReopen,
    onDirtyChange
}) => {
    const titleId = useId()
    const editorRef = useRef(null)
    const [text, setText] = useState(initialText || '')
    const [openedText, setOpenedText] = useState(initialText || '')
    const [openedRevision, setOpenedRevision] = useState(canvasRevision)
    const [errors, setErrors] = useState([])
    const [leavePrompt, setLeavePrompt] = useState(false)

    useEffect(() => {
        if (!open) return
        setText(initialText || '')
        setOpenedText(initialText || '')
        setOpenedRevision(canvasRevision)
        setErrors([])
        setLeavePrompt(false)
    }, [open, initialText, canvasRevision])

    const stale = open && currentRevision !== openedRevision
    const dirty = editedCanvasTextChanged(openedText, text)

    useEffect(() => {
        onDirtyChange?.(Boolean(open && dirty))
    }, [open, dirty, onDirtyChange])

    useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

    const keepPasteInDialog = (event) => {
        event.stopPropagation()
    }

    const validate = (value) => parseAndValidateEditedCanvas(value, { kind })

    const applyText = (value) => {
        if (stale) {
            setErrors(['The canvas changed while this editor was open. Copy your JSON, then reopen from the current canvas.'])
            return false
        }
        const result = validate(value)
        if (!result.ok) {
            setErrors(result.errors)
            return false
        }
        const unchanged = canvasDocumentsEqual(currentCanvasText || openedText, value)
        onApply?.(result.flow, { unchanged, text: value })
        onClose?.()
        return true
    }

    const requestClose = () => {
        if (dirty) {
            setLeavePrompt(true)
            return
        }
        onClose?.()
    }

    const keepEditing = () => {
        setLeavePrompt(false)
        editorRef.current?.focus?.()
    }

    return (
        <>
            <Dialog
                open={open}
                onClose={requestClose}
                fullWidth
                maxWidth='md'
                aria-labelledby={titleId}
                data-testid='edit-canvas-json-dialog'
                onPaste={keepPasteInDialog}
            >
                <DialogTitle id={titleId} sx={{ pr: 6 }}>
                    <Stack direction='row' alignItems='center' spacing={1}>
                        <IconButton aria-label='Back' onClick={requestClose} size='small'>
                            <IconArrowLeft size={18} />
                        </IconButton>
                        <Typography component='span' variant='h4'>
                            Edit JSON
                        </Typography>
                    </Stack>
                    <IconButton aria-label='Close' onClick={requestClose} sx={{ position: 'absolute', right: 8, top: 8 }}>
                        <IconX size={18} />
                    </IconButton>
                </DialogTitle>
                <DialogContent dividers>
                    <Typography variant='body2' sx={{ mb: 1.5 }}>
                        Edit this canvas JSON. Apply updates the canvas only. {APPLY_NOTE}
                    </Typography>
                    {stale && (
                        <Alert severity='warning' sx={{ mb: 1.5 }} data-testid='edit-canvas-json-stale'>
                            The canvas changed while this editor was open. Apply is disabled so a newer graph is not overwritten. Copy your
                            JSON, then reopen from the current canvas.
                            <Box sx={{ mt: 1 }}>
                                <Button size='small' onClick={() => onReopen?.()} sx={{ textTransform: 'none' }}>
                                    Reopen from current canvas
                                </Button>
                            </Box>
                        </Alert>
                    )}
                    {errors.length > 0 && (
                        <Alert severity='error' sx={{ mb: 1.5 }} data-testid='edit-canvas-json-errors'>
                            {errors.map((message) => (
                                <div key={message}>{message}</div>
                            ))}
                        </Alert>
                    )}
                    <Box
                        ref={editorRef}
                        tabIndex={-1}
                        sx={{ minHeight: { xs: 280, sm: 420 }, overflow: 'auto' }}
                        data-testid='edit-canvas-json-editor'
                        onPaste={keepPasteInDialog}
                    >
                        <CodeEditor
                            value={text}
                            lang='json'
                            theme={isDarkMode ? 'dark' : 'light'}
                            height='420px'
                            onValueChange={(value) => {
                                setText(value)
                                setErrors([])
                            }}
                        />
                    </Box>
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 1.5, flexWrap: 'wrap', gap: 1 }}>
                    <Button onClick={requestClose} data-testid='edit-canvas-json-cancel' sx={{ textTransform: 'none' }}>
                        Cancel
                    </Button>
                    <Button
                        variant='contained'
                        onClick={() => applyText(text)}
                        disabled={stale}
                        data-testid='edit-canvas-json-apply'
                        sx={{ textTransform: 'none' }}
                    >
                        Apply to canvas
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog open={leavePrompt} onClose={keepEditing} aria-labelledby={`${titleId}-leave`} data-testid='edit-canvas-json-leave'>
                <DialogTitle id={`${titleId}-leave`}>JSON edits are not applied</DialogTitle>
                <DialogContent>
                    <Typography>
                        Apply edits to the canvas, discard them, or keep editing. Apply validates the JSON and updates the canvas only.{' '}
                        {APPLY_NOTE}
                    </Typography>
                </DialogContent>
                <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
                    <Button onClick={keepEditing} data-testid='edit-canvas-json-keep' sx={{ textTransform: 'none' }}>
                        Keep editing
                    </Button>
                    <Button
                        color='error'
                        onClick={() => {
                            setLeavePrompt(false)
                            onClose?.()
                        }}
                        data-testid='edit-canvas-json-discard'
                        sx={{ textTransform: 'none' }}
                    >
                        Discard edits
                    </Button>
                    <Button
                        variant='contained'
                        onClick={() => {
                            setLeavePrompt(false)
                            applyText(text)
                        }}
                        disabled={stale}
                        data-testid='edit-canvas-json-apply-leave'
                        sx={{ textTransform: 'none' }}
                    >
                        Apply edits
                    </Button>
                </DialogActions>
            </Dialog>
        </>
    )
}

EditCanvasJsonDialog.propTypes = {
    open: PropTypes.bool,
    kind: PropTypes.string,
    initialText: PropTypes.string,
    canvasRevision: PropTypes.number,
    currentRevision: PropTypes.number,
    currentCanvasText: PropTypes.string,
    isDarkMode: PropTypes.bool,
    onApply: PropTypes.func,
    onClose: PropTypes.func,
    onReopen: PropTypes.func,
    onDirtyChange: PropTypes.func
}

export default EditCanvasJsonDialog

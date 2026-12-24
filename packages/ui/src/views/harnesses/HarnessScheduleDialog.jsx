import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'

import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material'

import harnessesApi from '@/api/harnesses'
import HarnessSchedule from './HarnessSchedule'

export const HARNESS_SCHEDULE_LIVE_NOTE = 'A scheduled run uses the published Live version. Unsaved canvas changes are not included.'
export const HARNESS_SCHEDULE_PUBLISH_FIRST = 'Finish and publish this harness first.'

function errorText(error, fallback) {
    const data = error?.response?.data
    if (data && typeof data === 'object' && data.message) return data.message
    if (typeof data === 'string' && data) return data.slice(0, 300)
    return fallback
}

const HarnessScheduleDialog = ({ open, name, onClose }) => {
    const [live, setLive] = useState(null)
    const [error, setError] = useState('')

    useEffect(() => {
        if (!open || !name) {
            setLive(null)
            setError('')
            return undefined
        }
        let cancelled = false
        setLive(null)
        setError('')
        harnessesApi
            .getHarness(name)
            .then(() => {
                if (!cancelled) setLive(true)
            })
            .catch((err) => {
                if (cancelled) return
                if (err?.response?.status === 404) {
                    setLive(false)
                    return
                }
                setError(errorText(err, 'Could not load this harness.'))
            })
        return () => {
            cancelled = true
        }
    }, [open, name])

    return (
        <Dialog open={Boolean(open)} onClose={onClose} fullWidth maxWidth='md' aria-labelledby='harness-schedule-dialog-title'>
            <DialogTitle id='harness-schedule-dialog-title'>Schedule</DialogTitle>
            <DialogContent>
                <Typography color='text.secondary' sx={{ mb: 2 }}>
                    {HARNESS_SCHEDULE_LIVE_NOTE}
                </Typography>
                {error && <Alert severity='error'>{error}</Alert>}
                {live === false && <Typography data-testid='harness-schedule-publish-first'>{HARNESS_SCHEDULE_PUBLISH_FIRST}</Typography>}
                {live === true && name ? <HarnessSchedule name={name} /> : null}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Close</Button>
            </DialogActions>
        </Dialog>
    )
}

HarnessScheduleDialog.propTypes = {
    open: PropTypes.bool,
    name: PropTypes.string,
    onClose: PropTypes.func
}

export default HarnessScheduleDialog

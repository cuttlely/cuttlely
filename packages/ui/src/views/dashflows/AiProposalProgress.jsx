import { useEffect, useState } from 'react'
import { Box, LinearProgress, Typography } from '@mui/material'
import PropTypes from 'prop-types'

export default function AiProposalProgress({ label, detail, waitHint }) {
    const [seconds, setSeconds] = useState(0)
    useEffect(() => {
        const start = performance.now()
        const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000)
        return () => clearInterval(timer)
    }, [])
    const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    return (
        <Box
            sx={{
                flexBasis: '100%',
                minWidth: 0,
                mb: 0.5,
                p: 1.5,
                bgcolor: 'action.hover',
                borderRadius: 1
            }}
        >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1 }}>
                <Typography variant='subtitle2' role='status'>
                    {label}
                </Typography>
                <Typography variant='caption' color='text.secondary' sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {elapsed} elapsed
                </Typography>
            </Box>
            {detail && (
                <Typography variant='body2' color='text.secondary'>
                    {detail}
                </Typography>
            )}
            {waitHint && seconds >= 30 && (
                <Typography variant='body2' role='status' sx={{ mt: 1 }}>
                    {waitHint}
                </Typography>
            )}
            <LinearProgress variant='indeterminate' aria-label={label} sx={{ mt: 1, borderRadius: 1 }} />
        </Box>
    )
}

AiProposalProgress.propTypes = { label: PropTypes.string.isRequired, detail: PropTypes.string, waitHint: PropTypes.string }

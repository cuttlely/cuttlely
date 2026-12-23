import PropTypes from 'prop-types'
import { Alert, Stack, Typography } from '@mui/material'

// Only server-authored completion metadata belongs here. Keep it separate from the answer and chat history.
export default function QueryEvidence({ evidence }) {
    const metrics = Array.isArray(evidence?.answerLineage) ? evidence.answerLineage : []
    const reviews = Array.isArray(evidence?.queryReview) ? evidence.queryReview : []
    if (!metrics.length && !reviews.length) return null
    return (
        <Stack spacing={1} sx={{ my: 1 }} aria-label='Query Lab evidence'>
            {reviews.map(({ specialist, revision }, index) => (
                <Alert severity='warning' key={index}>
                    Review {specialist}’s query. Query Lab could not match its calculation or joins to approved revision {revision}.
                </Alert>
            ))}
            {metrics.map(({ metricLabel, pin, revision, sources }, index) => (
                <Alert severity='info' key={index}>
                    <Typography variant='subtitle2'>
                        {metricLabel} · Approved revision {revision}
                    </Typography>
                    {pin}
                    {Array.isArray(sources) && sources.length ? ' · ' + sources.join(', ') : ''}
                </Alert>
            ))}
        </Stack>
    )
}
QueryEvidence.propTypes = { evidence: PropTypes.object }

import { useState } from 'react'
import PropTypes from 'prop-types'
import { Button, TextField, Box, Alert } from '@mui/material'
import { journeys } from './business'
export default function Guide({ onApply, sources }) {
    const [choice, choose] = useState('')
    const [subject, setSubject] = useState('')
    const [period, setPeriod] = useState('')
    const [metric, setMetric] = useState('')
    const [file, setFile] = useState(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const read = async (f) => {
        setFile(null)
        setError('')
        if (!f) return
        setLoading(true)
        try {
            const { readReference } = await import('./referenceFile')
            setFile(await readReference(f))
        } catch (e) {
            setError(e.message)
        } finally {
            setLoading(false)
        }
    }
    return (
        <Box sx={{ display: 'grid', gap: 1.5 }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(175px,1fr))', gap: 1 }}>
                {Object.entries(journeys).map(([name, prompt]) => (
                    <Button
                        key={name}
                        variant={choice === name ? 'contained' : 'outlined'}
                        onClick={() => choose(name)}
                        sx={{ textTransform: 'none', justifyContent: 'flex-start', p: 1.3, textAlign: 'left' }}
                        title={prompt}
                    >
                        {name}
                    </Button>
                ))}
            </Box>
            {choice && (
                <>
                    <strong>{journeys[choice]}</strong>
                    <TextField
                        label='Who or what should we focus on?'
                        value={subject}
                        placeholder='All teams, a customer or two regions'
                        onChange={(e) => setSubject(e.target.value)}
                        inputProps={{ maxLength: 300 }}
                    />
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                        <TextField
                            label='Time period'
                            value={period}
                            placeholder='This quarter'
                            onChange={(e) => setPeriod(e.target.value)}
                            inputProps={{ maxLength: 180 }}
                        />
                        <TextField
                            label='What should we measure?'
                            placeholder='Renewal ACV'
                            value={metric}
                            onChange={(e) => setMetric(e.target.value)}
                            inputProps={{ maxLength: 300 }}
                        />
                    </Box>
                </>
            )}
            {choice === 'Explore my data' && (
                <details>
                    <summary>{sources.length} available sources</summary>
                    {sources.map((s) => (
                        <p key={s.key}>
                            {s.displayName || s.name} · {s.columns?.map((c) => c.name).join(', ') || 'Checked during preview'}
                        </p>
                    ))}
                </details>
            )}
            <details>
                <summary>Start from a spreadsheet, PDF or screenshot</summary>
                <p>Use a report as a design reference. Only the editable request goes to the model. Values will come from your harness.</p>
                <input type='file' disabled={loading} accept='.csv,.xlsx,.pdf,.png,.jpg,.jpeg' onChange={(e) => read(e.target.files[0])} />
                {loading && <p role='status'>Reading reference locally…</p>}
                {error && <Alert severity='warning'>{error}</Alert>}
                {file && <p>{file}</p>}
            </details>
            <Button
                variant='contained'
                disabled={loading || (!choice && !file)}
                onClick={() =>
                    onApply(
                        [
                            journeys[choice],
                            subject && 'Focus on ' + subject,
                            period && 'Period ' + period,
                            metric && 'Measure ' + metric,
                            file
                        ]
                            .filter(Boolean)
                            .join('. ')
                            .slice(0, 2000),
                        choice
                    )
                }
            >
                Review my request
            </Button>
        </Box>
    )
}
Guide.propTypes = { onApply: PropTypes.func.isRequired, sources: PropTypes.array.isRequired }

import { useState } from 'react'
import PropTypes from 'prop-types'
import * as Router from 'react-router-dom'
import DashflowDialogTheme from './DialogTheme'
import { Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material'

export const chartLabels = {
    table: 'Evidence table',
    metric: 'Key metric',
    trend: 'Time series',
    bar: 'Bar chart',
    donut: 'Donut chart',
    scatter: 'Scatter plot',
    pipeline: 'Pipeline stages',
    pivot: 'Pivot table',
    stacked: 'Stacked bars'
}

const datasetHelp =
    'A tested dataset is data that has already been checked and saved for dashboards — an uploaded spreadsheet or a saved SQL dataset.'

export default function GuidedCard({ sources, onClose, onChoose, theme, accent, createHref, createLabel, onCreate, createError }) {
    const [source, select] = useState(null)
    const [kind, setKind] = useState('table')
    const [title, setTitle] = useState('')
    const [scope, setScope] = useState('')
    const [step, setStep] = useState(1)
    return (
        <DashflowDialogTheme theme={theme}>
            <Dialog
                open
                fullWidth
                maxWidth='sm'
                onClose={onClose}
                PaperProps={{
                    'data-df-theme': theme,
                    className: 'df-dialog',
                    style: theme === 'brand' ? { '--df-accent': accent } : undefined
                }}
            >
                <DialogTitle>{step === 1 ? 'Choose a dataset' : 'Design your card'}</DialogTitle>
                <DialogContent className='df-form'>
                    {step === 1 ? (
                        <>
                            {!sources.length ? (
                                <section data-testid='df-wizard-empty'>
                                    <p>No tested datasets yet.</p>
                                    <p>{datasetHelp}</p>
                                    {createLabel &&
                                        (onCreate ? (
                                            <Button onClick={onCreate}>{createLabel}</Button>
                                        ) : createHref ? (
                                            <Button component={Router.Link} to={createHref}>
                                                {createLabel}
                                            </Button>
                                        ) : null)}
                                    {createError && (
                                        <Alert severity='error' role='alert'>
                                            {createError}
                                        </Alert>
                                    )}
                                </section>
                            ) : (
                                <>
                                    <p>{datasetHelp}</p>
                                    <Autocomplete
                                        options={sources}
                                        value={source}
                                        onChange={(_, choice) => select(choice)}
                                        getOptionLabel={(s) => s.displayName || s.name + ' · ' + s.specialist}
                                        renderInput={(props) => <TextField {...props} label='Search datasets' />}
                                    />
                                    {source && <p>{source.purpose}</p>}
                                </>
                            )}
                        </>
                    ) : (
                        <>
                            <TextField label='Card title' value={title} onChange={(e) => setTitle(e.target.value)} />
                            <TextField label='What this card covers' value={scope} onChange={(e) => setScope(e.target.value)} />
                            <TextField label='Display' select value={kind} onChange={(e) => setKind(e.target.value)}>
                                {Object.entries(chartLabels).map(([key, label]) => (
                                    <MenuItem key={key} value={key}>
                                        {label}
                                    </MenuItem>
                                ))}
                            </TextField>
                        </>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={onClose}>Cancel</Button>
                    {step === 1 ? (
                        <Button disabled={!source} onClick={() => setStep(2)}>
                            Next
                        </Button>
                    ) : (
                        <>
                            <Button onClick={() => setStep(1)}>Back</Button>
                            <Button
                                disabled={!title.trim() || !scope.trim()}
                                onClick={() => onChoose({ title, scope, kind, source: source.key })}
                            >
                                Configure fields and filters
                            </Button>
                        </>
                    )}
                </DialogActions>
            </Dialog>
        </DashflowDialogTheme>
    )
}
GuidedCard.propTypes = {
    sources: PropTypes.array.isRequired,
    onClose: PropTypes.func.isRequired,
    onChoose: PropTypes.func.isRequired,
    theme: PropTypes.string,
    accent: PropTypes.string,
    createHref: PropTypes.string,
    createLabel: PropTypes.string,
    onCreate: PropTypes.func,
    createError: PropTypes.string
}

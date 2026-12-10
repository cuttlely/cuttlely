import { useState } from 'react'
import PropTypes from 'prop-types'
import { Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField } from '@mui/material'

export default function GuidedCard({ sources, onClose, onChoose }) {
    const [source, select] = useState(null)
    const [kind, setKind] = useState('table')
    const [title, setTitle] = useState('')
    const [scope, setScope] = useState('')
    const [step, setStep] = useState(1)
    return (
        <Dialog open fullWidth maxWidth='sm' onClose={onClose}>
            <DialogTitle>{step === 1 ? 'Choose a dataset' : 'Design your card'}</DialogTitle>
            <DialogContent className='df-form'>
                {step === 1 ? (
                    <>
                        <Autocomplete
                            options={sources}
                            value={source}
                            onChange={(_, choice) => select(choice)}
                            getOptionLabel={(s) => s.name + ' · ' + s.specialist}
                            renderInput={(props) => <TextField {...props} label='Search tested datasets' />}
                        />
                        {source && <p>{source.purpose}</p>}
                    </>
                ) : (
                    <>
                        <TextField label='Card title' value={title} onChange={(e) => setTitle(e.target.value)} />
                        <TextField label='Business scope or period' value={scope} onChange={(e) => setScope(e.target.value)} />
                        <TextField label='Display' select value={kind} onChange={(e) => setKind(e.target.value)}>
                            {Object.entries({
                                table: 'Evidence table',
                                metric: 'Key metric',
                                trend: 'Time series',
                                bar: 'Bar chart',
                                donut: 'Composition',
                                pivot: 'Pivot table',
                                stacked: 'Stacked bars'
                            }).map(([key, label]) => (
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
    )
}
GuidedCard.propTypes = { sources: PropTypes.array.isRequired, onClose: PropTypes.func.isRequired, onChoose: PropTypes.func.isRequired }

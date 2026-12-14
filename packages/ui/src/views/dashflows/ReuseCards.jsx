import { useState } from 'react'
import PropTypes from 'prop-types'
import {
    Button,
    Checkbox,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    FormControlLabel,
    TextField,
    MenuItem,
    Alert
} from '@mui/material'
import { PAGE } from './business'

export default function ReuseCards({ dashboards, harness, capacity, personal, onClose, onApply }) {
    const [id, select] = useState('')
    const [chosen, setChosen] = useState([])
    const options = dashboards.filter(
        ({ definition: d }) =>
            !d.archived && d.harness === harness && d.cards.length && (personal || d.visibility !== 'personal') && !d.audience
    )
    const source = options.find((d) => d.id === id)?.definition
    const toggle = (items) =>
        setChosen((old) => old.filter((c) => !items.includes(c)).concat(items.every((c) => old.includes(c)) ? [] : items))
    return (
        <Dialog open fullWidth onClose={onClose}>
            <DialogTitle>Reuse cards from this workspace</DialogTitle>
            <DialogContent className='df-form' sx={{ '&&': { pt: 1 } }}>
                <p>
                    Copy selected cards, calculations and filters into this page. Annotations, audiences and snapshots stay behind. Save and
                    refresh to recheck the data.
                </p>
                {options.length ? (
                    <TextField
                        label='Dashboard template'
                        value={id}
                        select
                        onChange={(e) => {
                            select(e.target.value)
                            setChosen([])
                        }}
                    >
                        {options.map((d) => (
                            <MenuItem key={d.id} value={d.id}>
                                {d.definition.title} · {d.definition.cards.length} cards
                            </MenuItem>
                        ))}
                    </TextField>
                ) : (
                    <Alert severity='info'>No compatible dashboards yet. Choose the same harness as a saved dashboard.</Alert>
                )}
                {[...new Set(source?.cards.map((c) => c.page || PAGE))].map((page) => {
                    const cards = source.cards.filter((c) => (c.page || PAGE) === page)
                    return (
                        <section key={page}>
                            <Button onClick={() => toggle(cards)}>{page} · Select page</Button>
                            {cards.map((card) => (
                                <div key={card.id}>
                                    <FormControlLabel
                                        label={card.title}
                                        control={<Checkbox checked={chosen.includes(card)} onChange={() => toggle([card])} />}
                                    />
                                    <small>{card.scope}</small>
                                </div>
                            ))}
                        </section>
                    )
                })}
                {chosen.length > capacity && <Alert severity='warning'>There is room for {capacity} cards on this page.</Alert>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                <Button variant='contained' disabled={!chosen.length || chosen.length > capacity} onClick={() => onApply(chosen)}>
                    Copy {chosen.length} {chosen.length === 1 ? 'card' : 'cards'}
                </Button>
            </DialogActions>
        </Dialog>
    )
}
ReuseCards.propTypes = {
    dashboards: PropTypes.array,
    harness: PropTypes.string,
    capacity: PropTypes.number,
    personal: PropTypes.bool,
    onClose: PropTypes.func,
    onApply: PropTypes.func
}

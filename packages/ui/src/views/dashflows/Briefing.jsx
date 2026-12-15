import { useState } from 'react'
import PropTypes from 'prop-types'
import { Dialog, DialogContent, DialogActions, DialogTitle, Button, TextField, Alert } from '@mui/material'
import { describe, display, numeric, reviewFlags } from './business'
import AiProposalProgress from './AiProposalProgress'

export const fact = ({ data: { card, snapshot } }, analysis = 'overview') => {
    const rows = snapshot?.rows || []
    const value = rows[0]?.[card.valueField]
    const when = snapshot?.source?.observation?.last
    let action = ''
    if (!rows.length) action = 'Check source coverage before making a decision.'
    else if (card.kind === 'metric' && numeric(card.target) && numeric(value))
        action =
            (Number(value) >= card.target ? 'At or above' : 'Below') + ' reference of ' + display(card.target, card.valueField, card) + '.'
    else if (card.kind === 'table') action = 'Confirm owners and next steps for the listed records.'
    else if (card.comparison) action = 'Check the period boundaries and compare contributing records.'
    else action = 'Review supporting records before attributing causes.'
    return {
        card,
        snapshot,
        headline: describe(card, snapshot, analysis),
        flags: reviewFlags(card, snapshot),
        action,
        coverage: (when ? 'Source through ' + when : 'Source date unavailable') + (snapshot?.source?.selection ? ' · Selection only' : '')
    }
}
export default function Briefing({ client, nodes, title, harness, onClose, onInspect, canExport, filters, warning }) {
    const [question, setQuestion] = useState('What should I review first for our weekly business meeting?')
    const [busy, setBusy] = useState('')
    const [analysis, setAnalysis] = useState('overview')
    const [selected, setSelected] = useState(null)
    const [error, setError] = useState('')
    const facts = (selected ? selected.map((i) => nodes[i]).filter(Boolean) : nodes).map((node) => fact(node, analysis))
    const flagged = facts.filter((f) => f.flags.length)
    const scope = Object.entries(filters)
        .filter(([, v]) => v)
        .map(([k, v]) => k + ' = ' + v)
        .join(', ')
    const ask = async () => {
        setError('')
        setBusy('Matching your question to the dashboard')
        try {
            const { data } = await client.post('/dashflows/proposal', {
                mode: 'brief',
                question,
                harness,
                cards: nodes.map(({ data: { card } }) => ({ title: card.title, kind: card.kind }))
            })
            setAnalysis(data.analysis || 'overview')
            setSelected(data.indices)
        } catch (e) {
            setError(e.response?.data?.message || e.message)
        } finally {
            setBusy('')
        }
    }
    const slides = async () => {
        setBusy('Creating slides')
        setError('')
        try {
            const { default: PowerPoint } = await import('pptxgenjs')
            const deck = new PowerPoint()
            deck.layout = 'LAYOUT_WIDE'
            for (const { card, headline, action, coverage, flags } of facts) {
                const slide = deck.addSlide()
                slide.background = { color: '10182C' }
                const add = (text, y, fontSize, color) =>
                    slide.addText(String(text).replace(/[\u0000-\u001F]/g, ' '), {
                        x: 0.8,
                        y,
                        w: 11.7,
                        h: 1,
                        fontSize,
                        color,
                        fit: 'shrink'
                    })
                add(title, 0.2, 15, '81EBDA')
                add(card.title, 1.2, 29, 'FFFFFF')
                add(headline, 2.5, 32, '9EDBFF')
                add(action, 3.7, 18, 'FFFFFF')
                add([card.scope, ...flags].filter(Boolean).join(' · '), 4.9, 14, 'D7DAEF')
                add([warning, coverage, scope].filter(Boolean).join(' · '), 6.1, 13, 'A4BCD4')
            }
            await deck.writeFile({ fileName: 'Dashboard-brief.pptx' })
        } catch {
            setError('Unable to create the presentation.')
        } finally {
            setBusy('')
        }
    }
    return (
        <Dialog open fullWidth maxWidth='md' onClose={onClose} className='df-brief'>
            <DialogTitle>{title} · Meeting brief</DialogTitle>
            <DialogContent>
                {warning && <Alert severity='warning'>{warning}</Alert>}
                <details className='df-check'>
                    <summary>
                        Data checks · {flagged.length} of {facts.length} cards need review
                    </summary>
                    {flagged.length ? (
                        flagged.map(({ card, flags }) => (
                            <p key={card.id}>
                                <strong>{card.title}</strong> · {flags.join(' ')}
                            </p>
                        ))
                    ) : (
                        <p>
                            No missing measurements, missing dates or partial selections detected. Confirm metric definitions in the
                            evidence.
                        </p>
                    )}
                </details>
                {scope && <p>Filters on linked cards · {scope}</p>}
                {harness && (
                    <div className='df-ask'>
                        <TextField
                            fullWidth
                            label='Ask this page'
                            value={question}
                            disabled={!!busy}
                            inputProps={{ maxLength: 2000 }}
                            onChange={(e) => {
                                setQuestion(e.target.value)
                                setSelected(null)
                                setAnalysis('overview')
                            }}
                            helperText='Ask for highs, lows, ranges, changes or coverage. AI selects cards and a calculation using your question and card titles. Values stay on this page.'
                        />
                        <Button disabled={!!busy || !question.trim()} onClick={ask}>
                            Find insights
                        </Button>
                        {selected && (
                            <Button
                                onClick={() => {
                                    setSelected(null)
                                    setAnalysis('overview')
                                }}
                            >
                                Show all
                            </Button>
                        )}
                    </div>
                )}
                {busy && <AiProposalProgress label={busy} detail='Preparing your review.' />}
                {error && <Alert severity='warning'>{error}</Alert>}
                {!facts.length && <p>No matching cards on this page.</p>}
                {facts.map(({ card, snapshot, headline, action, coverage }) => (
                    <section key={card.id}>
                        <small>{coverage}</small>
                        <h3>{card.title}</h3>
                        <strong>{headline}</strong>
                        <p>{action}</p>
                        <details>
                            <summary>How is this measured?</summary>
                            {card.scope}
                        </details>
                        <Button disabled={!snapshot} onClick={() => onInspect(card, snapshot)}>
                            Inspect evidence
                        </Button>
                    </section>
                ))}
            </DialogContent>
            <DialogActions>
                {canExport && !!facts.length && (
                    <>
                        <Button disabled={!!busy} onClick={() => window.print()}>
                            Print / PDF
                        </Button>
                        <Button disabled={!!busy} onClick={slides}>
                            PowerPoint
                        </Button>
                    </>
                )}
                <Button onClick={onClose}>Close</Button>
            </DialogActions>
        </Dialog>
    )
}
Briefing.propTypes = {
    client: PropTypes.object.isRequired,
    nodes: PropTypes.array.isRequired,
    title: PropTypes.string,
    harness: PropTypes.string,
    onClose: PropTypes.func,
    onInspect: PropTypes.func,
    canExport: PropTypes.bool,
    warning: PropTypes.string,
    filters: PropTypes.object
}

import { useState } from 'react'
import Clarification, { useClarification } from './Clarification'
import { IconChartDonut, IconChartLine, IconListCheck } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import {
    Alert,
    Box,
    Chip,
    Checkbox,
    Autocomplete,
    Button,
    Dialog,
    DialogTitle,
    DialogActions,
    DialogContent,
    TextField
} from '@mui/material'
import Guide from './Guide'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import { previewHelp } from './reportStarters'
import { views } from './business'
import BusinessView from './BusinessView'
import AiProposalProgress from './AiProposalProgress'
import { displayValue, fieldLabel, withUnits, humanColumns, reportTable } from './presentation'
import Chart from './Charts'
import GroupedChart from './GroupedChart'
import { chartLabels } from './GuidedCard'
import client from '@/api/client'

const starters = {
    'GTM overview': 'Show upcoming renewals, accounts at risk and immediate actions for the sales team.',
    'Regional sales': 'Compare booked ACV by region this year.',
    'Pipeline review': 'Show open deals for the next 30 days and break down their risk.'
}

export function CardSample({ card: input, preview, compact = false }) {
    const card = withUnits(input, preview)
    const [selected, inspect] = useState(null)
    if (!preview) return null
    if (!preview.count) return <small>No matching rows</small>
    if (views[card.view] && card.kind !== 'table' && preview.rows.length === preview.count) {
        return <BusinessView card={card} rows={preview.rows} inspect={inspect} />
    }
    if (card.kind === 'metric')
        return (
            <Box>
                <Box sx={{ fontSize: compact ? 32 : 24, fontWeight: 650, letterSpacing: '-.03em', lineHeight: 1.1 }}>
                    {displayValue(preview.rows[0][card.valueField], card.valueField, card, false, preview.rows[0])}
                </Box>
                {compact && card.valueField && (
                    <Box sx={{ fontSize: 15, color: 'text.secondary', mt: 0.5 }}>{fieldLabel(card.valueField)}</Box>
                )}
            </Box>
        )
    if (card.kind && card.kind !== 'table' && preview.rows.length === preview.count) {
        const Display = ['stacked', 'pivot'].includes(card.kind) ? GroupedChart : Chart
        const detail = preview.rows[selected]
        return (
            <Box
                sx={{
                    maxHeight: 280,
                    overflow: 'auto',
                    '& .df-chart-legend button, & .df-bar-row': { color: 'text.primary', fontSize: 12 },
                    '& .df-composition': { gridTemplateColumns: 'minmax(85px, 38%) minmax(0,1fr)' },
                    '& svg': { maxHeight: 200 }
                }}
            >
                <Display card={card} rows={preview.rows} inspect={inspect} />
                {detail && (
                    <Box role='status' sx={{ p: 1, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12 }}>
                        {Object.entries(detail).map(([field, value]) => (
                            <div key={field}>
                                {fieldLabel(field)} · {displayValue(value, field, card, true)}
                            </div>
                        ))}
                    </Box>
                )}
            </Box>
        )
    }
    const report = reportTable(card, preview)
    const count = report?.rows.length ?? preview.count
    const rows = (report?.rows || preview.rows).slice(0, compact ? 4 : 3)
    if (!rows.length) return <small>No matching rows</small>
    const fields = report ? humanColumns(rows).slice(0, 4) : Object.keys(rows[0]).slice(0, compact ? 4 : 3)
    return (
        <Box
            component='table'
            sx={{
                width: '100%',
                tableLayout: 'fixed',
                fontSize: compact ? 15 : 12,
                textAlign: 'left',
                '& th, & td': { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', pr: 1 },
                '& th': { color: 'text.secondary' }
            }}
        >
            {rows.length < count && (
                <caption>
                    Sample · {rows.length} of {count} rows
                </caption>
            )}
            <thead>
                <tr>
                    {fields.map((f) => (
                        <th key={f}>{fieldLabel(f)}</th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {rows.map((row, i) => (
                    <tr key={i}>
                        {fields.map((f) => (
                            <td key={f} title={displayValue(row[f], f, card, true, row)}>
                                {displayValue(row[f], f, card, false, row)}
                            </td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </Box>
    )
}

CardSample.propTypes = { card: PropTypes.object, preview: PropTypes.object, compact: PropTypes.bool }

const examples = {
    metric: 'Total renewal ACV for the next 30 days',
    bar: 'Booked ACV by region this year',
    trend: 'Median deal size by month this year',
    table: 'Upcoming renewals with account, renewal date and recorded risk',
    donut: 'Share of open pipeline by region',
    pipeline: 'Open ACV at each sales stage',
    scatter: 'Compare deal size and days to close',
    pivot: 'Booked ACV by quarter and region',
    stacked: 'Open ACV by region split by forecast category'
}
export default function AssistedDashboard({
    harness,
    page,
    sources,
    maxCards,
    onClose,
    onUse,
    initialProposal,
    breakdown,
    allowPersonalSave,
    saving,
    saveError,
    cardKind,
    onManual,
    initialQuestion,
    guided,
    onPrepare,
    businessView,
    preferred
}) {
    const single = Boolean(page || cardKind)
    const [showGuide, setGuide] = useState(Boolean(guided))
    const [goal, setGoal] = useState(false)
    const [target, setTarget] = useState('')
    const [due, setDue] = useState('')
    const decorate = (c) => {
        const view = businessView || (goal && c.kind === 'metric' ? 'goal' : c.view)
        if (!view || views[view]?.[0] !== c.kind) return c
        return {
            ...c,
            view,
            ...(target !== '' && Number.isFinite(Number(target)) ? { target: Number(target) } : {}),
            ...(due ? { due } : {})
        }
    }
    const [question, setQuestion] = useState(initialQuestion || (initialProposal ? 'GTM command center' : ''))
    const [manual, setManual] = useState(false)
    const [picked, setPicked] = useState([])
    const [parameters, setParameters] = useState({})
    const [proposal, setProposal] = useState(initialProposal)
    const [excluded, setExcluded] = useState([])
    const kept = proposal?.definition?.cards.filter((card) => !excluded.includes(card.id)) || []
    const applySelected = (personal = false) => {
        const draft = { ...proposal.definition, cards: kept.map(decorate) }
        if (single && proposal.previews)
            onUse(
                draft,
                proposal.schemas,
                false,
                proposal.previews.find((p) => p.cardId === draft.cards[0]?.id)
            )
        else if (personal) onUse(draft, proposal.schemas, true)
        else if (proposal.previews) onUse(draft, proposal.schemas)
        else onUse(draft)
    }
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const label = (s) => s.displayName || s.name + ' · ' + s.specialist
    const [revision, setRevision] = useState('')
    const [previous, setPrevious] = useState(null)
    const refining = Boolean(proposal?.definition && (proposal?.review || proposal?.fromReport) && !single)
    const reply = useClarification(refining ? question + '\nRevision: ' + revision.trim() : question, initialProposal?.clarification)
    const request = reply.request
    async function suggest() {
        setBusy(true)
        setError('')
        try {
            const { data } = await client.post(
                '/dashflows/proposal',
                breakdown
                    ? { harness, mode: 'breakdown', card: breakdown, question: request }
                    : page
                    ? {
                          mode: 'card',
                          page,
                          harness,
                          question: request,
                          ...(preferred ? { preferred } : {}),
                          ...(cardKind ? { cardKind } : {})
                      }
                    : {
                          harness,
                          ...(cardKind ? { cardKind } : {}),
                          maxCards,
                          question: request,
                          ...(preferred && !picked.length ? { preferred } : {}),
                          ...(!picked.length ? { discover: true } : {}),
                          sources: picked.map((s) => ({ source: s.key, hash: s.hash, params: JSON.parse(parameters[s.key] || '{}') }))
                      },
                ...(page ? [{ timeout: DASHFLOW_QUERY_TIMEOUT_MS }] : [])
            )
            if (data.clarification) {
                reply.ask(data.clarification)
                if (!refining) setProposal(data)
                return
            }
            if (refining && !data.definition) {
                setError(data.clarification || 'Try changing one detail at a time.')
                return
            }
            if (refining) setPrevious({ proposal, question, excluded })
            reply.clear()
            setQuestion(request)
            setRevision('')
            setExcluded([])
            setProposal(data)
        } catch (e) {
            setError(e instanceof SyntaxError ? 'Check the source inputs for missing quotes or commas.' : previewHelp(e))
        } finally {
            setBusy(false)
        }
    }
    return (
        <Dialog open fullWidth maxWidth={single ? 'sm' : 'md'} onClose={saving ? undefined : onClose}>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 2, ...(single ? { fontSize: 20, fontWeight: 650 } : {}) }}>
                {breakdown
                    ? 'Explore ' + breakdown.title
                    : views[businessView]?.[1] || (cardKind ? chartLabels[cardKind] : single ? 'Add a card' : 'Build with AI')}{' '}
                <Chip size='small' color='primary' variant='outlined' label={harness} />
            </DialogTitle>
            <DialogContent
                className='df-form'
                sx={{ '&&': { pt: 1.5, gap: proposal?.definition ? 1.6 : 2.5 }, '& .df-trend span': { color: 'text.secondary' } }}
            >
                {!breakdown && !single && !busy && !proposal?.definition && (
                    <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setGuide(!showGuide)}>
                        {showGuide ? 'Close guide' : 'Guide me'}
                    </Button>
                )}
                {showGuide && !busy && (
                    <Guide
                        sources={sources}
                        onApply={(text, choice) => {
                            setQuestion(text)
                            setGoal(choice === 'Goal tracker')
                            setGuide(false)
                            reply.clear()
                            setProposal(null)
                        }}
                    />
                )}
                {refining ? (
                    <Box>
                        <details>
                            <summary style={{ cursor: 'pointer' }}>Your request</summary>
                            <p style={{ whiteSpace: 'pre-line' }}>{question}</p>
                        </details>
                        <TextField
                            fullWidth
                            size='small'
                            sx={{ mt: 1.5 }}
                            label='Refine this preview'
                            value={revision}
                            placeholder='Add a monthly comparison and move the renewal list first'
                            disabled={busy || saving}
                            onChange={(e) => {
                                reply.clear()
                                setRevision(e.target.value)
                            }}
                            helperText={
                                request.length > 2000
                                    ? 'Shorten this change or start a new request.'
                                    : 'Each revision creates a new preview. You can return to the previous one.'
                            }
                        />
                        {previous && (
                            <Button
                                disabled={busy || saving}
                                onClick={() => {
                                    setQuestion(previous.question)
                                    setProposal(previous.proposal)
                                    setExcluded(previous.excluded)
                                    setPrevious(null)
                                    setRevision('')
                                    setError('')
                                }}
                            >
                                Restore previous preview
                            </Button>
                        )}
                        <Button
                            disabled={busy || saving}
                            onClick={() => {
                                setPrevious(null)
                                reply.clear()
                                setProposal(null)
                                setRevision('')
                                setError('')
                            }}
                        >
                            Edit original request
                        </Button>
                    </Box>
                ) : (
                    <TextField
                        label={
                            breakdown
                                ? 'How should I group this measure?'
                                : single
                                ? 'What should this card show?'
                                : 'Describe your dashboard'
                        }
                        multiline
                        minRows={2}
                        inputProps={{ maxLength: 2000 }}
                        placeholder={
                            breakdown
                                ? 'Break that down by region'
                                : examples[cardKind] ||
                                  (single
                                      ? 'Show revenue at risk by region as a donut chart'
                                      : 'For example, compare upcoming renewals and accounts at risk.')
                        }
                        value={question}
                        disabled={busy}
                        onChange={(e) => {
                            setQuestion(e.target.value)
                            reply.clear()
                            setProposal(null)
                            setError('')
                        }}
                        helperText={
                            single && proposal?.definition
                                ? 'Edit the request above to try a different chart.'
                                : breakdown
                                ? 'Keep the original source, inputs and calculation. Your question and field names go to the model.'
                                : page
                                ? 'The designer model uses page titles and approved fields to design your chart. It never receives data rows.'
                                : picked.length
                                ? 'The model receives your request and selected schemas.'
                                : harness +
                                  ' will choose approved sources and check the results. Your request and field descriptions go to the model. Rows stay out of the prompt.'
                        }
                    />
                )}
                {(goal || ['goal', 'bullet', 'threshold', 'variance'].includes(businessView)) && (
                    <TextField
                        type='number'
                        label='Target or baseline'
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                        helperText='Use the same units as the source. You can adjust this later.'
                    />
                )}
                {businessView === 'countdown' && (
                    <TextField
                        type='date'
                        label='Deadline (UTC)'
                        InputLabelProps={{ shrink: true }}
                        value={due}
                        onChange={(e) => setDue(e.target.value)}
                    />
                )}
                {page && !cardKind && !proposal && (
                    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                        {[
                            ['Risk by region', IconChartDonut, 'Show revenue at risk by region as a donut chart'],
                            ['Monthly trend', IconChartLine, 'Show monthly renewal ACV as a trend'],
                            ['Next actions', IconListCheck, 'List the highest risk deals and next actions in a table']
                        ].map(([label, Icon, text]) => (
                            <Chip
                                key={label}
                                icon={<Icon size={16} />}
                                label={label}
                                disabled={busy}
                                onClick={() => {
                                    setQuestion(text)
                                    reply.clear()
                                    setProposal(null)
                                    setError('')
                                }}
                            />
                        ))}
                    </Box>
                )}
                {cardKind && !proposal?.definition && (
                    <Button
                        sx={{ alignSelf: 'flex-start', textAlign: 'left' }}
                        disabled={busy}
                        onClick={() => {
                            reply.clear()
                            setQuestion(examples[cardKind])
                        }}
                    >
                        Try “{examples[cardKind]}”
                    </Button>
                )}
                {!breakdown && !single && !proposal?.definition && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        {Object.entries(starters).map(([name, text]) => (
                            <Chip
                                key={name}
                                disabled={busy}
                                label={name}
                                onClick={() => {
                                    setQuestion(text)
                                    reply.clear()
                                    setProposal(null)
                                }}
                            />
                        ))}
                        {sources.some((s) => s.columns?.length) && (
                            <Button
                                size='small'
                                disabled={busy}
                                onClick={() => {
                                    setManual(!manual)
                                    setPicked([])
                                    reply.clear()
                                    setProposal(null)
                                }}
                            >
                                {manual ? 'Let ' + harness + ' choose' : 'Choose datasets'}
                            </Button>
                        )}
                    </Box>
                )}
                {manual && (
                    <Autocomplete
                        multiple
                        options={sources.filter((s) => s.columns?.length)}
                        value={picked}
                        disabled={busy}
                        getOptionLabel={label}
                        onChange={(_, v) => {
                            setPicked(v)
                            reply.clear()
                            setProposal(null)
                        }}
                        getOptionDisabled={(s) => picked.length >= 6 && !picked.includes(s)}
                        renderInput={(props) => <TextField {...props} label='Tested datasets' />}
                    />
                )}
                {picked
                    .filter((s) => s.params.length)
                    .map((s) => (
                        <TextField
                            key={s.key}
                            label={label(s) + ' parameters (JSON)'}
                            disabled={busy}
                            value={parameters[s.key] || '{}'}
                            onChange={(e) => {
                                setParameters({ ...parameters, [s.key]: e.target.value })
                                reply.clear()
                                setProposal(null)
                            }}
                            helperText={s.params.map((p) => p.name + ' (' + p.type + ')').join(', ')}
                        />
                    ))}
                <Clarification
                    reply={reply}
                    busy={busy || !!saving}
                    onContinue={suggest}
                    onDismiss={() => {
                        reply.clear()
                        if (!refining) setProposal(null)
                    }}
                />
                {onPrepare && (error || proposal?.clarification) && (
                    <Button onClick={() => onPrepare(reply.request)}>Prepare missing source</Button>
                )}
                {error && <Alert severity='error'>{error}</Alert>}
                {proposal?.definition && (
                    <>
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                            {!single && !breakdown && <h3 style={{ margin: 0 }}>{proposal.definition.title}</h3>}
                            {proposal.definition.cards.length > 1 && (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                    <strong>
                                        {kept.length} of {proposal.definition.cards.length} cards selected
                                    </strong>
                                    <Button
                                        size='small'
                                        onClick={() =>
                                            setExcluded(
                                                kept.length === proposal.definition.cards.length
                                                    ? proposal.definition.cards.map((c) => c.id)
                                                    : []
                                            )
                                        }
                                    >
                                        {kept.length === proposal.definition.cards.length ? 'Clear selection' : 'Select all'}
                                    </Button>
                                </Box>
                            )}
                        </Box>
                        {proposal.review && !single && (
                            <Box role='status' sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
                                <Chip
                                    color='success'
                                    variant='outlined'
                                    label={proposal.previews.length + ' checked ' + (proposal.previews.length === 1 ? 'card' : 'cards')}
                                />
                                <Chip label={proposal.review.reads + ' source ' + (proposal.review.reads === 1 ? 'check' : 'checks')} />
                                {proposal.assistedBy && (
                                    <Chip color='primary' label={fieldLabel(proposal.assistedBy) + ' added ' + proposal.review.recovered} />
                                )}
                            </Box>
                        )}
                        {!!proposal.review?.uncovered?.length && (
                            <Alert severity='info'>
                                Missing from this preview · {proposal.review.uncovered.join(', ')}. Ask for one of these in Refine this
                                preview, or keep the available cards.
                            </Alert>
                        )}
                        {!!proposal.unavailable?.length && (
                            <Alert
                                severity='warning'
                                action={
                                    onPrepare ? (
                                        <Button disabled={busy || saving} onClick={() => onPrepare(reply.request)}>
                                            Prepare missing source
                                        </Button>
                                    ) : undefined
                                }
                            >
                                <strong>Some results could not be included.</strong> You can save the checked cards now. For anything
                                missing, try a shorter period or a different source.
                                <details>
                                    <summary>See skipped checks</summary>
                                    {proposal.unavailable.join(', ')}
                                </details>
                            </Alert>
                        )}
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,320px),1fr))', gap: 1.5 }}>
                            {proposal.definition.cards.map((c) => {
                                const preview = proposal.previews?.find((p) => p.cardId === c.id)
                                const source = sources.find((s) => s.key === c.source)
                                return (
                                    <Box
                                        key={c.id}
                                        sx={{
                                            p: 2,
                                            border: '1px solid',
                                            borderColor: 'divider',
                                            borderRadius: 2,
                                            minWidth: 0,
                                            display: 'flex',
                                            gap: 1,
                                            flexDirection: 'column',
                                            overflowWrap: 'anywhere'
                                        }}
                                    >
                                        <Box
                                            sx={{
                                                fontSize: 11,
                                                fontWeight: 650,
                                                color: 'primary.main',
                                                letterSpacing: 1,
                                                textTransform: 'uppercase'
                                            }}
                                        >
                                            {chartLabels[c.kind] || c.kind}
                                            {preview && ' · ' + preview.count + ' ' + (preview.count === 1 ? 'row' : 'rows')}
                                        </Box>
                                        <Box component='label' sx={{ display: 'flex', alignItems: 'center', gap: 1, cursor: 'pointer' }}>
                                            {!single && (
                                                <Checkbox
                                                    size='small'
                                                    sx={{ p: 0 }}
                                                    checked={!excluded.includes(c.id)}
                                                    onChange={(_, checked) =>
                                                        setExcluded((current) =>
                                                            checked ? current.filter((id) => id !== c.id) : [...current, c.id]
                                                        )
                                                    }
                                                />
                                            )}
                                            <strong>{c.title}</strong>
                                        </Box>
                                        <CardSample card={decorate(c)} preview={preview} />
                                        <Box
                                            component='details'
                                            sx={{ fontSize: 12, color: 'text.secondary', mt: 'auto', '& summary': { cursor: 'pointer' } }}
                                        >
                                            <summary>How this is calculated</summary>
                                            <div>{c.scope}</div>
                                            {source && <div>{label(source)}</div>}
                                        </Box>
                                    </Box>
                                )
                            })}
                        </Box>
                    </>
                )}
            </DialogContent>
            <DialogActions disableSpacing sx={{ flexWrap: 'wrap', gap: 1 }}>
                {saveError && (
                    <Alert severity='error'>{saveError} Your preview is still here. Check for a saved copy before trying again.</Alert>
                )}
                {proposal?.definition && !saving && !busy && (
                    <small style={{ flexBasis: '100%' }}>
                        {!kept.length
                            ? 'Select at least one card to continue.'
                            : allowPersonalSave
                            ? 'Save personal draft & load keeps this private. Use editable draft to rearrange cards first.'
                            : ''}
                    </small>
                )}
                {saving && <AiProposalProgress label='Saving your personal draft' detail='Loading approved data for the selected cards.' />}
                {busy && (
                    <AiProposalProgress
                        label={
                            breakdown
                                ? 'How should I group this measure?'
                                : single
                                ? 'Preparing your card preview'
                                : 'Preparing your dashboard preview'
                        }
                        detail={
                            picked.length
                                ? 'Designing from the datasets you selected.'
                                : `${harness} will look up sources and check the results.`
                        }
                    />
                )}
                {onManual && (!single || !proposal?.definition) && (
                    <Button sx={{ mr: 'auto' }} disabled={busy} onClick={onManual}>
                        Set up manually
                    </Button>
                )}
                <Button disabled={saving} onClick={onClose}>
                    Cancel
                </Button>
                {(!single || !proposal?.definition) && (
                    <Button
                        variant={proposal?.definition ? 'text' : 'contained'}
                        disabled={
                            busy || saving || !question.trim() || request.length > 2000 || (refining && !revision.trim()) || reply.blocked
                        }
                        onClick={suggest}
                    >
                        {breakdown
                            ? 'Preview breakdown'
                            : single
                            ? error
                                ? 'Retry preview'
                                : 'Preview card'
                            : refining
                            ? 'Update preview'
                            : 'Suggest dashboard'}
                    </Button>
                )}
                {proposal?.definition && (
                    <Button
                        variant={allowPersonalSave ? 'outlined' : 'contained'}
                        disabled={saving || busy || !kept.length}
                        onClick={() => applySelected()}
                    >
                        {breakdown
                            ? 'Add alongside original'
                            : page && !cardKind
                            ? 'Add to dashboard'
                            : single
                            ? 'Add to canvas'
                            : 'Use editable draft'}
                    </Button>
                )}
                {allowPersonalSave && proposal?.previews && (
                    <Button variant='contained' disabled={busy || saving || !kept.length} onClick={() => applySelected(true)}>
                        Save personal draft &amp; load
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    )
}
AssistedDashboard.propTypes = {
    page: PropTypes.object,
    allowPersonalSave: PropTypes.bool,
    saving: PropTypes.bool,
    saveError: PropTypes.string,
    breakdown: PropTypes.object,
    businessView: PropTypes.string,
    preferred: PropTypes.string,
    initialQuestion: PropTypes.string,
    guided: PropTypes.bool,
    onPrepare: PropTypes.func,
    initialProposal: PropTypes.object,
    cardKind: PropTypes.string,
    onManual: PropTypes.func,
    harness: PropTypes.string.isRequired,
    sources: PropTypes.array.isRequired,
    maxCards: PropTypes.number.isRequired,
    onClose: PropTypes.func.isRequired,
    onUse: PropTypes.func.isRequired
}

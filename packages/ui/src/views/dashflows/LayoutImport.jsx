import { useEffect, useId, useState } from 'react'
import PropTypes from 'prop-types'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, TextField } from '@mui/material'
import { chartLabels } from './GuidedCard'
import { MAX_CARDS } from './studio'

const maxFileBytes = 128 * 1024
const validText = (value, max = 160) => typeof value === 'string' && value.trim() && value.length <= max
const validCoordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 5000
const numericTypes = new Set([
    'numeric',
    'int2',
    'int4',
    'int8',
    'float4',
    'float8',
    'smallint',
    'integer',
    'bigint',
    'real',
    'double precision'
])
const hasLabelField = (kind) => kind !== 'table' && kind !== 'metric'
const hasSeriesField = (kind) => kind === 'pivot' || kind === 'stacked'

function parseLayout(contents) {
    const { format, title, theme, cards } = JSON.parse(contents) ?? {}
    if (
        format !== 'cuttlely.dashflow-layout.v1' ||
        !validText(title) ||
        (theme !== undefined &&
            !['light', 'dark', 'high-visibility', 'office', 'executive', 'midnight', 'paper', 'cuttlely', 'brand'].includes(theme)) ||
        !Array.isArray(cards) ||
        cards.length > MAX_CARDS
    )
        throw new Error(`Choose a Dashflow layout JSON file with up to ${MAX_CARDS} cards.`)

    const ids = new Set()
    const layoutCards = cards.map((card) => {
        const { id, kind, title: cardTitle, x, y, size, page, view, width, height } = card ?? {}
        if (
            !validText(id, 80) ||
            (page !== undefined && !validText(page, 48)) ||
            (view !== undefined && !validText(view, 32)) ||
            ids.has(id) ||
            !Object.hasOwn(chartLabels, kind) ||
            !validText(cardTitle) ||
            !validCoordinate(x) ||
            !validCoordinate(y) ||
            ((width !== undefined || height !== undefined) &&
                (!Number.isInteger(width) || width < 280 || width > 1200 || !Number.isInteger(height) || height < 200 || height > 960)) ||
            (size !== undefined && !['wide', 'full'].includes(size))
        )
            throw new Error('Each card needs a unique ID, supported chart type, title and valid canvas position.')
        ids.add(id)
        return {
            id,
            kind,
            title: cardTitle,
            x,
            y,
            ...(width !== undefined ? { width, height } : {}),
            ...(page ? { page } : {}),
            ...(view ? { view } : {}),
            ...(size ? { size } : {})
        }
    })
    return { format, title, ...(theme ? { theme } : {}), cards: layoutCards }
}

function LayoutSelect({ label, value, onChange, options, required = true }) {
    const id = useId()
    return (
        <TextField
            id={id}
            select
            size='small'
            label={label}
            required={required}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            SelectProps={{ native: true }}
            InputLabelProps={{ shrink: true }}
        >
            <option value=''>{required ? 'Choose…' : 'Use default'}</option>
            {options.map(({ value, label }) => (
                <option key={value} value={value}>
                    {label}
                </option>
            ))}
        </TextField>
    )
}
LayoutSelect.propTypes = {
    label: PropTypes.string.isRequired,
    value: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
    options: PropTypes.array.isRequired,
    required: PropTypes.bool
}

function parameterValue(param, params) {
    return Object.hasOwn(params, param.name) ? params[param.name] : param.default ?? ''
}

function CardBinding({ card, binding, sources, onChange }) {
    const source = sources.find((s) => s.key === binding.source)
    const fields = (source?.columns || []).map(({ name, type }) => ({ value: name, label: `${name} (${type})`, type }))
    const numbers = fields.filter(({ type }) => numericTypes.has(String(type).toLowerCase()))
    const field = (name, label, options) => (
        <LayoutSelect
            label={label}
            value={binding[name] || ''}
            onChange={(value) => onChange({ ...binding, [name]: value })}
            options={options}
        />
    )
    return (
        <Box
            component='fieldset'
            sx={{ display: 'grid', gap: 2, margin: 0, p: 2, minWidth: 0, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
        >
            <legend>
                {card.title} · {chartLabels[card.kind]}
            </legend>
            <LayoutSelect
                label='Tested dataset'
                value={binding.source || ''}
                options={sources.map((item) => ({ value: item.key, label: item.displayName || `${item.specialist} / ${item.name}` }))}
                onChange={(choice) => onChange({ id: card.id, source: choice, scope: binding.scope, params: {} })}
            />
            {source && (
                <>
                    <TextField
                        size='small'
                        required
                        label='Business scope'
                        helperText='Describe the scope these parameter values select.'
                        value={binding.scope || ''}
                        inputProps={{ maxLength: 500 }}
                        onChange={(e) => onChange({ ...binding, scope: e.target.value })}
                    />
                    {source.params.map((param) => {
                        const label = param.name.replaceAll('_', ' ')
                        const value = parameterValue(param, binding.params)
                        const setParameter = (value) => {
                            const params = { ...binding.params }
                            if (value === '') delete params[param.name]
                            else params[param.name] = param.type === 'bool' ? value === 'true' : value
                            onChange({ ...binding, params })
                        }
                        const choices = param.allowedValues || (param.type === 'bool' ? [true, false] : null)
                        return choices ? (
                            <LayoutSelect
                                key={param.name}
                                label={label}
                                required={!!param.required}
                                value={String(value)}
                                onChange={setParameter}
                                options={choices.map((choice) => ({ value: String(choice), label: String(choice) }))}
                            />
                        ) : (
                            <TextField
                                key={param.name}
                                size='small'
                                label={label}
                                type={param.type === 'date' ? 'date' : 'text'}
                                required={!!param.required}
                                helperText={param.type}
                                value={value}
                                InputLabelProps={{ shrink: true }}
                                inputProps={{ maxLength: 2000 }}
                                onChange={(e) => setParameter(e.target.value)}
                            />
                        )
                    })}
                    {card.kind !== 'table' && field('valueField', card.kind === 'scatter' ? 'Vertical axis (Y)' : 'Value field', numbers)}
                    {hasLabelField(card.kind) &&
                        field(
                            'labelField',
                            card.kind === 'scatter' ? 'Horizontal axis (X)' : 'Label field',
                            card.kind === 'scatter' ? numbers : fields
                        )}
                    {hasSeriesField(card.kind) &&
                        field(
                            'seriesField',
                            'Series field',
                            fields.filter(({ value }) => value !== binding.labelField)
                        )}
                </>
            )}
        </Box>
    )
}
CardBinding.propTypes = {
    card: PropTypes.object.isRequired,
    binding: PropTypes.object.isRequired,
    sources: PropTypes.array.isRequired,
    onChange: PropTypes.func.isRequired
}

export default function LayoutImport({ client, harnesses, onClose, onImported }) {
    const [layout, setLayout] = useState(null)
    const [harness, setHarness] = useState('')
    const [bindings, setBindings] = useState([])
    const [sources, setSources] = useState([])
    const [reading, setReading] = useState(false)
    const [loading, setLoading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [fileError, setFileError] = useState('')
    const [sourceError, setSourceError] = useState('')
    const [saveError, setSaveError] = useState('')

    useEffect(() => {
        if (!harness) return
        const controller = new AbortController()
        client
            .get('/dashflows/sources/' + encodeURIComponent(harness), { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted) setSources(data.sources.filter((source) => source.columns?.length))
            })
            .catch(() => {
                if (!controller.signal.aborted) setSourceError('Could not load tested datasets. Select the harness again.')
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false)
            })
        return () => controller.abort()
    }, [harness, client])

    const resetBindings = (cards) => setBindings(cards.map(({ id }) => ({ id, params: {} })))
    async function chooseFile(event) {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        setLayout(null)
        resetBindings([])
        setFileError('')
        setSaveError('')
        setReading(true)
        try {
            if (file.size > maxFileBytes) throw new Error('Choose a layout file of 128 KB or less.')
            const next = parseLayout(await file.text())
            setLayout(next)
            resetBindings(next.cards)
        } catch (error) {
            setFileError(error instanceof SyntaxError ? 'This file is not valid JSON.' : error.message || 'Could not read this layout.')
        } finally {
            setReading(false)
        }
    }

    const ready =
        layout &&
        harness &&
        !loading &&
        bindings.every((binding, index) => {
            const source = sources.find(({ key }) => key === binding.source)
            const { kind } = layout.cards[index]
            return (
                source &&
                binding.scope?.trim() &&
                (kind === 'table' || binding.valueField) &&
                (!hasLabelField(kind) || binding.labelField) &&
                (!hasSeriesField(kind) || (binding.seriesField && binding.seriesField !== binding.labelField)) &&
                source.params.every((param) => !param.required || parameterValue(param, binding.params) !== '')
            )
        })

    async function importLayout(event) {
        event.preventDefault()
        if (!ready || saving) return
        setSaving(true)
        setSaveError('')
        try {
            const { data } = await client.post('/dashflows/from-template', {
                template: layout,
                harness,
                bindings: bindings.map(({ scope, ...binding }) => ({ ...binding, scope: scope.trim() }))
            })
            onImported(data.id)
        } catch (error) {
            setSaveError(error.response?.data?.message || 'Could not import the layout. Check the card bindings and try again.')
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog open fullWidth maxWidth='sm' onClose={saving ? undefined : onClose} aria-labelledby='df-layout-import-title'>
            <DialogTitle id='df-layout-import-title'>Import dashboard layout</DialogTitle>
            <Box component='form' onSubmit={importLayout} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                <DialogContent dividers>
                    <Box component='fieldset' disabled={saving} className='df-form' sx={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                        <p>This creates a personal draft. Choose a tested dataset and scope for each card in this team.</p>
                        <TextField
                            type='file'
                            label='Layout JSON file'
                            disabled={reading}
                            onChange={chooseFile}
                            InputLabelProps={{ shrink: true }}
                            inputProps={{ accept: '.json,application/json' }}
                        />
                        {reading && <LinearProgress aria-label='Reading layout file' />}
                        {fileError && <Alert severity='error'>{fileError}</Alert>}
                        {layout && (
                            <>
                                <strong>{layout.title}</strong>
                                <LayoutSelect
                                    label='Destination harness'
                                    value={harness}
                                    options={harnesses.map(({ name }) => ({ value: name, label: name }))}
                                    onChange={(next) => {
                                        setSources([])
                                        setSourceError('')
                                        setSaveError('')
                                        setLoading(Boolean(next))
                                        resetBindings(layout.cards)
                                        setHarness(next)
                                    }}
                                />
                                {!harnesses.length && (
                                    <Alert severity='info'>Publish a harness with tested datasets before importing.</Alert>
                                )}
                                {loading && <LinearProgress aria-label='Loading tested datasets' />}
                                {sourceError && <Alert severity='error'>{sourceError}</Alert>}
                                {harness && !loading && !sourceError && !sources.length && !!layout.cards.length && (
                                    <Alert severity='info'>
                                        This harness has no datasets with tested columns. Test a dataset or choose another harness.
                                    </Alert>
                                )}
                                {!!sources.length &&
                                    layout.cards.map((card, index) => (
                                        <CardBinding
                                            key={card.id}
                                            card={card}
                                            binding={bindings[index]}
                                            sources={sources}
                                            onChange={(binding) =>
                                                setBindings((all) => all.map((item, i) => (i === index ? binding : item)))
                                            }
                                        />
                                    ))}
                            </>
                        )}
                    </Box>
                </DialogContent>
                {saveError && <Alert severity='error'>{saveError}</Alert>}
                {saving && <LinearProgress aria-label='Creating personal dashboard draft' />}
                <DialogActions>
                    <Button disabled={saving} onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type='submit' variant='contained' disabled={!ready || saving || reading}>
                        {saving ? 'Creating draft…' : 'Create personal draft'}
                    </Button>
                </DialogActions>
            </Box>
        </Dialog>
    )
}
LayoutImport.propTypes = {
    client: PropTypes.object.isRequired,
    harnesses: PropTypes.array.isRequired,
    onClose: PropTypes.func.isRequired,
    onImported: PropTypes.func.isRequired
}

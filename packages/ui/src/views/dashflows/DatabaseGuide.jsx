import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import {
    Alert,
    Autocomplete,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    LinearProgress,
    MenuItem,
    Stack,
    TextField,
    Typography
} from '@mui/material'
import { IconDatabase, IconArrowRight } from '@tabler/icons-react'
import { CardSample } from './AssistedDashboard'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import { connectionName, sourceHelp } from './sqlSources'
import { databaseDraft, guideTitle, human, postgresUrl, snapshotData, suggestedGroup } from './guidedSummary'
import SqlConnectionHelp from './SqlConnectionHelp'

const options = { timeout: DASHFLOW_QUERY_TIMEOUT_MS }
const emptyLogin = { name: '', host: '', port: '5432', database: '', username: '', password: '', url: '' }
const labels = {
    host: 'Database host',
    port: 'Port',
    database: 'Database',
    username: 'Read-only user',
    password: 'Password',
    url: 'PostgreSQL connection URL'
}
const titles = ['Choose data', 'Choose a question', 'Review your dashboard']

export default function DatabaseGuide({ client, owner, sources, initial, onSave, onClose, pinnedOn, workspaceId, fromLab }) {
    const [harness, setHarness] = useState(initial?.name || (!owner && !fromLab ? sources[0]?.name : '') || '')
    const [personal, setPersonal] = useState(owner && !initial && !fromLab)
    const [connections, setConnections] = useState([])
    const [node, setNode] = useState('')
    const [relation, setRelation] = useState('')
    const [fields, setFields] = useState(null)
    const [measure, setMeasure] = useState('')
    const [group, setGroup] = useState('')
    const [kind, setKind] = useState('bar')
    const [preview, setPreview] = useState(null)
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [login, setLogin] = useState(emptyLogin)
    const [byUrl, setByUrl] = useState(false)
    const [credentials, setCredentials] = useState([])
    const [credentialId, setCredential] = useState('')
    const [schema, setSchema] = useState('')
    const [catalog, setCatalog] = useState(null)
    const [title, setTitle] = useState('')
    const [retry, setRetry] = useState(0)
    const [saved, setSaved] = useState(null)
    const request = useRef()
    const path = '/dashflows/datasets/' + encodeURIComponent(harness)
    const connection = connections.find((c) => c.nodeId === node)
    const tables = personal ? catalog?.tables.map((t) => t.name) : connection?.relations
    const step = preview ? 2 : fields ? 1 : 0
    const suggestedTitle = guideTitle(relation, measure, group)
    const summary = { title: title.trim() || suggestedTitle, relation, measure, group, kind }
    const chart = group ? { kind, labelField: 'category', valueField: 'result_value' } : { kind: 'metric', valueField: 'result_value' }
    const time = fields?.some((f) => f.role === 'date' && f.name === group)
    const donut = preview?.rows.every((r) => Number(r.result_value) >= 0) && preview.rows.some((r) => Number(r.result_value) > 0)
    const reset = () => {
        setFields(null)
        setRelation('')
        setTitle('')
        setPreview(null)
        setError('')
    }
    const run = async (label, fn) => {
        if (request.current) return
        const task = new AbortController()
        request.current = task
        setError('')
        setBusy(label)
        try {
            await fn({ ...options, signal: task.signal })
        } catch (e) {
            if (!task.signal.aborted && e.response?.status === 409 && personal && !label.startsWith('Saving')) {
                reset()
                setCatalog(null)
            }
            if (!task.signal.aborted)
                setError(
                    e.response?.status === 403 && personal
                        ? 'Use a connection with private dashboard summaries enabled in this workspace. Check owner access and the server’s pinned query setting.'
                        : sourceHelp(e, label.startsWith('Saving'))
                )
        } finally {
            if (request.current === task) {
                request.current = null
                setBusy('')
            }
        }
    }
    useEffect(() => {
        if (!pinnedOn) return
        let active = true
        const controller = new AbortController()
        setBusy('Finding available connections')
        setConnections([])
        setNode('')
        const lookup = personal
            ? client.get('/credentials', { params: { credentialName: 'PostgresUrl' }, signal: controller.signal, timeout: 30000 })
            : harness
            ? client.get(path, { signal: controller.signal, timeout: 30000 })
            : Promise.resolve({ data: { connections: [] } })
        lookup
            .then(({ data }) => {
                if (!active) return
                if (personal)
                    setCredentials(
                        data
                            .filter((c) => c.credentialName === 'PostgresUrl' && c.workspaceId === workspaceId)
                            .map(({ id, name }) => ({ id, name }))
                    )
                else {
                    const allowed = data.connections.filter((c) => c.relations.length)
                    setConnections(allowed)
                    if (allowed.length === 1) setNode(allowed[0].nodeId)
                }
            })
            .catch(() => {
                if (active) setError('Could not load connections. Check your workspace access and try again.')
            })
            .finally(() => {
                if (active) setBusy('')
            })
        return () => {
            active = false
            controller.abort()
            request.current?.abort()
        }
    }, [personal, harness, path, client, retry, pinnedOn, workspaceId])
    const inspect = () =>
        run('Checking the read-only connection', async (opts) => {
            let id = credentialId
            if (!id) {
                const url = byUrl ? login.url.trim() : postgresUrl(login)
                if (!/^postgres(?:ql)?:\/\//i.test(url) || !login.name.trim())
                    throw Error('Name the connection and enter its PostgreSQL details.')
                if (byUrl) {
                    try {
                        const parsed = new URL(url)
                        if (
                            !parsed.hostname ||
                            parsed.hash ||
                            !parsed.pathname.slice(1) ||
                            [...parsed.searchParams.keys()].some((k) => !['application_name', 'sslmode', 'channel_binding'].includes(k))
                        )
                            throw Error()
                    } catch {
                        throw Error(
                            'Use a PostgreSQL URL with a host and database. Put the login before the host, or use the host and login form.'
                        )
                    }
                }
                let created
                try {
                    created = await client.post(
                        '/credentials',
                        {
                            name: login.name.trim(),
                            credentialName: 'PostgresUrl',
                            plainDataObj: { postgresUrl: url, allowDashboardSummaries: true }
                        },
                        opts
                    )
                } catch {
                    throw Error('Could not confirm the connection save. Check Credentials before trying again.')
                }
                id = created?.data?.id
                if (!id) throw Error('Check Credentials for your saved connection before trying again.')
                setCredentials((list) => [...list, { id, name: login.name.trim() }])
                setCredential(id)
                setLogin(emptyLogin)
            }
            const { data } = await client.post('/dashflows/database/catalog', { credentialId: id, schema: schema.trim() }, opts)
            if (!data.tables.length)
                throw Error(
                    'No readable tables found. Check your schema and SELECT permissions. Use simple lowercase schema and table names.'
                )
            setCatalog(data)
            setRelation(data.tables.length === 1 ? data.tables[0].name : '')
        })
    const chooseTable = () =>
        run('Checking the available fields', async (opts) => {
            const next = personal
                ? catalog.tables.find((t) => t.name === relation).fields
                : (await client.post(path + '/guide', { nodeId: node, relation }, opts)).data.fields
            const dimension = suggestedGroup(next)
            setFields(next)
            setMeasure('')
            setGroup(dimension)
            setKind(next.some((f) => f.name === dimension && f.role === 'date') ? 'trend' : 'bar')
        })
    const check = () =>
        run('Running the read-only summary', async (opts) => {
            const query = { relation, measure: measure || null, group: group || null }
            const { data } = personal
                ? await client.post(
                      '/dashflows/database/preview',
                      { ...query, credentialId, schema: schema.trim(), revision: catalog.revision },
                      opts
                  )
                : await client.post(path + '/guide', { ...query, nodeId: node }, opts)
            setTitle(title.trim() || suggestedTitle)
            setPreview(data)
        })
    const create = () =>
        run('Saving your private dashboard', async (opts) => {
            let item = saved
            if (!item) {
                if (personal) {
                    const { data } = await client.post('/dashflows/uploads', snapshotData(summary.title, preview.rows, group), opts)
                    item = { source: data }
                } else {
                    const { data } = await client.post(
                        path + '/save',
                        { nodeId: node, sql: preview.sql, title: summary.title, params: [], sampleValues: {} },
                        opts
                    )
                    const id = 'ds_' + data.datasetId.replaceAll('-', '') + '_v' + data.version
                    item = { key: 'dataset_' + id + ':0:' + id }
                }
                setSaved(item)
            }
            let source = item.source
            if (!personal) {
                const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(harness), opts)
                source = data.sources.find((s) => s.key === item.key)
            }
            if (!source?.key || !source.hash) throw Error('Your dataset is saved. Retry to reconnect it without creating a second copy.')
            await onSave(databaseDraft(summary, source, personal ? '' : harness))
        })
    const needsTables = personal && step === 0 && !catalog
    const notice = useRef(null)
    useEffect(() => {
        if (error) notice.current?.scrollIntoView?.({ block: 'nearest' })
    }, [error])
    const close = () => {
        if (!busy) onClose()
    }
    return (
        <Dialog
            PaperProps={{
                sx: {
                    m: { xs: 1, sm: 4 },
                    width: { xs: 'calc(100% - 16px)', sm: 'calc(100% - 64px)' },
                    maxHeight: 'calc(100% - 32px)',
                    borderRadius: 3
                }
            }}
            open
            fullWidth
            maxWidth='sm'
            onClose={close}
            aria-labelledby='database-title'
        >
            <DialogTitle id='database-title' component='div'>
                <Stack direction='row' spacing={1.5} alignItems='center'>
                    <Box sx={{ color: 'primary.main', display: 'flex' }}>
                        <IconDatabase size={28} />
                    </Box>
                    <Box>
                        <Typography variant='overline' color='text.secondary'>
                            PostgreSQL · Step {step + 1} of 3
                        </Typography>
                        <Typography component='h2' variant='h3'>
                            {titles[step]}
                        </Typography>
                    </Box>
                </Stack>
                {busy && <Typography role='status'>{busy}…</Typography>}
                <LinearProgress
                    sx={{ mt: 2, borderRadius: 3 }}
                    variant={busy ? 'indeterminate' : 'determinate'}
                    value={((step + 1) * 100) / 3}
                />
            </DialogTitle>
            <DialogContent dividers>
                <Stack spacing={2} sx={{ pt: 1 }}>
                    {!pinnedOn && (
                        <Alert severity='info'>
                            PostgreSQL previews need pinned queries. Ask your operator to turn on CUTTLELY_PINNED_QUERIES in Server Settings
                            and restart the server. You can use a spreadsheet or sample data now.
                        </Alert>
                    )}
                    {pinnedOn && step === 0 && (
                        <>
                            {fromLab && !initial && !personal && !harness && (
                                <Alert severity='info'>
                                    This harness has no available published source here. Save and publish its approved connection first, or
                                    choose another source.
                                </Alert>
                            )}
                            {owner && (!!sources.length || fromLab) && (
                                <Stack direction='row' spacing={1}>
                                    <Button
                                        variant={personal ? 'outlined' : 'contained'}
                                        disabled={!!busy}
                                        onClick={() => {
                                            reset()
                                            setPersonal(false)
                                            if (!harness && !fromLab) setHarness(sources[0]?.name || '')
                                        }}
                                    >
                                        Team source
                                    </Button>
                                    <Button
                                        variant={personal ? 'contained' : 'outlined'}
                                        disabled={!!busy}
                                        onClick={() => {
                                            reset()
                                            setPersonal(true)
                                        }}
                                    >
                                        Private snapshot
                                    </Button>
                                </Stack>
                            )}
                            {personal ? (
                                <>
                                    <Typography>
                                        Save just the summary you choose. The dashboard stays private and reflects this import. No harness
                                        or model needed.
                                    </Typography>
                                    <TextField
                                        select
                                        SelectProps={{ displayEmpty: true }}
                                        InputLabelProps={{ shrink: true }}
                                        label='Connection'
                                        value={credentialId}
                                        disabled={!!busy}
                                        onChange={(e) => {
                                            setCredential(e.target.value)
                                            setCatalog(null)
                                            reset()
                                            setLogin(emptyLogin)
                                        }}
                                    >
                                        <MenuItem value=''>New PostgreSQL connection</MenuItem>
                                        {credentials.map((c) => (
                                            <MenuItem key={c.id} value={c.id}>
                                                {c.name}
                                            </MenuItem>
                                        ))}
                                    </TextField>
                                    {!credentialId && (
                                        <>
                                            <TextField
                                                label='Connection name'
                                                disabled={!!busy}
                                                value={login.name}
                                                onChange={(e) => setLogin({ ...login, name: e.target.value })}
                                            />
                                            <Button
                                                disabled={!!busy}
                                                onClick={() => {
                                                    setByUrl(!byUrl)
                                                    setLogin({ ...emptyLogin, name: login.name })
                                                }}
                                            >
                                                {byUrl ? 'Enter host and login instead' : 'Paste a connection URL instead'}
                                            </Button>
                                            <Box
                                                sx={{
                                                    display: 'grid',
                                                    gridTemplateColumns: { xs: '1fr', sm: 'minmax(0,1fr) 104px' },
                                                    gap: 1.5
                                                }}
                                            >
                                                {(byUrl ? ['url'] : ['host', 'port', 'database', 'username', 'password']).map((key) => (
                                                    <TextField
                                                        key={key}
                                                        sx={{ gridColumn: ['host', 'port'].includes(key) ? 'auto' : '1/-1' }}
                                                        label={labels[key]}
                                                        disabled={!!busy}
                                                        type={['url', 'password'].includes(key) ? 'password' : 'text'}
                                                        autoComplete='off'
                                                        value={login[key]}
                                                        onChange={(e) => setLogin({ ...login, [key]: e.target.value })}
                                                    />
                                                ))}
                                            </Box>
                                            <Alert severity='info'>
                                                Use a dedicated read-only login. Saving creates a workspace credential and enables private
                                                summaries for your organization owner on tables this login can read.{' '}
                                                {byUrl ? 'Use a URL with verified TLS.' : 'Host setup verifies the server certificate.'}
                                            </Alert>
                                        </>
                                    )}
                                    {credentialId && (
                                        <Typography variant='body2'>
                                            Use a local credential with “Allow private dashboard summaries” enabled under Credentials.
                                        </Typography>
                                    )}
                                    <TextField
                                        label='Schema (optional)'
                                        helperText='Leave blank to discover all readable schemas.'
                                        value={schema}
                                        disabled={!!busy}
                                        onChange={(e) => {
                                            setSchema(e.target.value)
                                            reset()
                                            setCatalog(null)
                                        }}
                                    />
                                </>
                            ) : (
                                <>
                                    <Typography>
                                        Build a refreshable dashboard from a published source. Only approved tables are available.
                                    </Typography>
                                    {!sources.length ? (
                                        <Alert severity='info'>
                                            Ask your workspace owner to publish a PostgreSQL source with team SQL datasets enabled, or start
                                            with a spreadsheet.
                                        </Alert>
                                    ) : (
                                        <TextField
                                            select
                                            label='Team source'
                                            disabled={!!busy}
                                            value={harness}
                                            onChange={(e) => {
                                                reset()
                                                setHarness(e.target.value)
                                            }}
                                        >
                                            {sources.map((s) => (
                                                <MenuItem key={s.name} value={s.name}>
                                                    {s.label || s.name}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                    )}
                                    {!busy && harness && !connections.length && !error && <SqlConnectionHelp harness={harness} />}
                                    {connections.length > 1 && (
                                        <TextField
                                            select
                                            label='Connection'
                                            disabled={!!busy}
                                            value={node}
                                            onChange={(e) => {
                                                reset()
                                                setNode(e.target.value)
                                            }}
                                        >
                                            {connections.map((c) => (
                                                <MenuItem key={c.nodeId} value={c.nodeId}>
                                                    {connectionName(c)}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                    )}
                                </>
                            )}
                            {tables?.length > 0 && (
                                <Autocomplete
                                    disabled={!!busy}
                                    options={tables}
                                    value={relation || null}
                                    onChange={(_, value) => {
                                        reset()
                                        setRelation(value || '')
                                    }}
                                    renderInput={(p) => (
                                        <TextField
                                            {...p}
                                            label='Find a table or view'
                                            helperText={tables.length + ' available · No business rows read yet'}
                                        />
                                    )}
                                />
                            )}
                        </>
                    )}
                    {step === 1 && (
                        <>
                            <Typography variant='body2'>{relation}</Typography>
                            <TextField
                                select
                                SelectProps={{ displayEmpty: true }}
                                InputLabelProps={{ shrink: true }}
                                label='What should we measure?'
                                disabled={!!busy}
                                value={measure}
                                onChange={(e) => setMeasure(e.target.value)}
                            >
                                <MenuItem value=''>Count records</MenuItem>
                                {fields
                                    .filter((f) => f.role === 'amount')
                                    .map((f) => (
                                        <MenuItem key={f.name} value={f.name}>
                                            Sum of {human(f.name)}
                                        </MenuItem>
                                    ))}
                            </TextField>
                            <TextField
                                select
                                SelectProps={{ displayEmpty: true }}
                                InputLabelProps={{ shrink: true }}
                                label='Break it down by'
                                disabled={!!busy}
                                value={group}
                                onChange={(e) => {
                                    const name = e.target.value
                                    setGroup(name)
                                    setKind(fields.some((f) => f.name === name && f.role === 'date') ? 'trend' : 'bar')
                                }}
                            >
                                <MenuItem value=''>One total</MenuItem>
                                {fields
                                    .filter((f) => f.role !== 'amount')
                                    .map((f) => (
                                        <MenuItem key={f.name} value={f.name}>
                                            {human(f.name)}
                                            {f.role === 'date' ? ' · daily' : ''}
                                        </MenuItem>
                                    ))}
                            </TextField>
                            <Alert severity='info'>
                                {suggestedTitle}. Includes every readable row in this table.{' '}
                                {measure
                                    ? 'Sums ignore missing values. Use one currency and avoid adding IDs or rates.'
                                    : 'Each row counts once.'}{' '}
                                {group ? 'Up to 100 groups.' : ''}
                            </Alert>
                        </>
                    )}
                    {step === 2 && (
                        <>
                            <TextField
                                label='Dashboard name'
                                placeholder={suggestedTitle}
                                value={title}
                                disabled={!!busy || !!saved}
                                onChange={(e) => setTitle(e.target.value)}
                                inputProps={{ maxLength: 110 }}
                            />
                            {group && (
                                <Stack direction='row' gap={1} flexWrap='wrap'>
                                    {['bar', ...(time ? ['trend'] : []), ...(donut ? ['donut'] : [])].map((k) => (
                                        <Button
                                            disabled={!!busy}
                                            key={k}
                                            variant={kind === k ? 'contained' : 'outlined'}
                                            onClick={() => setKind(k)}
                                        >
                                            {human(k)}
                                        </Button>
                                    ))}
                                </Stack>
                            )}
                            <Box sx={{ p: 2, borderRadius: 2, border: 1, borderColor: 'divider', overflow: 'auto' }}>
                                <Typography variant='h4' sx={{ mb: 1 }}>
                                    {summary.title}
                                </Typography>
                                <CardSample card={{ ...chart, title: summary.title }} preview={preview} />
                            </Box>
                            <Typography variant='body2'>
                                {relation} ·{' '}
                                {group ? preview.count + ' groups · Total, chart and summary table' : 'Total and summary table'}
                            </Typography>
                            <Alert severity='info'>
                                {personal
                                    ? 'Only these summary values will be saved in a private snapshot. Reimport for new numbers.'
                                    : 'Creates a reusable team dataset and a private draft. The live query runs again when saved and may return updated values.'}
                            </Alert>
                            {preview.sql && (
                                <details>
                                    <summary>See the read-only SQL</summary>
                                    <pre style={{ whiteSpace: 'pre-wrap' }}>{preview.sql}</pre>
                                </details>
                            )}
                        </>
                    )}
                    {error && (
                        <Alert ref={notice} severity='error'>
                            {saved ? 'Dataset saved. Retry uses the same dataset. ' : ''}
                            {error}
                        </Alert>
                    )}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
                <Button disabled={!!busy} onClick={close}>
                    Cancel
                </Button>
                {step > 0 && !saved && (
                    <Button
                        disabled={!!busy}
                        onClick={() => {
                            setError('')
                            if (preview) {
                                setPreview(null)
                                if (title === suggestedTitle) setTitle('')
                            } else setFields(null)
                        }}
                    >
                        Back
                    </Button>
                )}
                {step === 0 && error && (
                    <Button
                        disabled={!!busy}
                        onClick={() => {
                            reset()
                            setRetry(retry + 1)
                        }}
                    >
                        Reload connections
                    </Button>
                )}
                <Button
                    variant='contained'
                    endIcon={<IconArrowRight size={16} />}
                    disabled={!pinnedOn || !!busy || (!needsTables && !relation)}
                    onClick={needsTables ? inspect : [chooseTable, check, create][step]}
                >
                    {needsTables
                        ? credentialId
                            ? 'Load tables'
                            : 'Save connection and load tables'
                        : ['Choose fields', 'Preview dashboard', saved ? 'Retry save' : 'Create private draft'][step]}
                </Button>
            </DialogActions>
        </Dialog>
    )
}
DatabaseGuide.propTypes = {
    client: PropTypes.object.isRequired,
    owner: PropTypes.bool,
    pinnedOn: PropTypes.bool.isRequired,
    fromLab: PropTypes.bool,
    workspaceId: PropTypes.string.isRequired,
    sources: PropTypes.array.isRequired,
    initial: PropTypes.object,
    onSave: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired
}

import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link as RouterLink } from 'react-router-dom'
import PropTypes from 'prop-types'
import { Alert, AlertTitle, Box, Button, Link, MenuItem, TextField } from '@mui/material'
import client from '@/api/client'
import { useConfig } from '@/store/context/ConfigContext'
import SqlConnectionHelp from './SqlConnectionHelp'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import { connectionName, sourceHelp } from './sqlSources'
import AiProposalProgress from './AiProposalProgress'
import SourceTable from './SourceTable'
import './dashflows.css'

const empty = { title: '', sql: '', paramsText: '[]', sampleText: '{}', metadataText: '{}', nodeId: '' }
const message = sourceHelp
const pageSx = { display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 960, color: 'text.primary' }
const lockedHint = 'Turned off on this server. See the note above.'
const isPinnedOff = (error) => error.response?.status === 404 && error.response?.data?.message === 'Pinned queries are off on this server.'

function BackToDashflows() {
    return (
        <Button component={RouterLink} to='/dashflows' data-testid='df-sql-back' sx={{ alignSelf: 'flex-start' }}>
            Back to Dashflows
        </Button>
    )
}

function PinnedOffNotice() {
    return (
        <Alert severity='warning' data-testid='df-sql-pinned-off'>
            <AlertTitle>SQL datasets are turned off on this server</AlertTitle>
            <p>
                Previewing and saving a SQL dataset uses the saved-query feature (&quot;pinned queries&quot;), which is off. Until it is on
                you can open a saved version below to read it, but you cannot load columns, preview or save.
            </p>
            <p>
                To turn it on, a server owner opens Server Settings, switches on Pinned queries, and restarts Cuttlely. On a self-hosted
                install the same switch is the environment variable CUTTLELY_PINNED_QUERIES set to 1 or true.
            </p>
            <p>Not a server owner? Ask the person who runs this server.</p>
        </Alert>
    )
}

function DatasetForm({ harness, pinnedOn, onPinnedOff }) {
    const locked = !pinnedOn
    const path = '/dashflows/datasets/' + encodeURIComponent(harness)
    const [attempt, recheck] = useState(0)
    const [catalog, setCatalog] = useState(null)
    const [form, setForm] = useState(empty)
    const [schema, setSchema] = useState(null)
    const [result, setResult] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState('')
    const [filter, setFilter] = useState('')
    useEffect(() => {
        let active = true
        setCatalog(null)
        setError('')
        client
            .get(path, { timeout: 30000 })
            .then(({ data }) => {
                if (active) {
                    setCatalog(data)
                    if (data.connections.length === 1) setForm((prev) => ({ ...prev, nodeId: data.connections[0].nodeId }))
                }
            })
            .catch((e) => {
                if (active) setError(message(e))
            })
        return () => {
            active = false
        }
    }, [path, attempt])
    const change = (patch) => {
        if (patch.nodeId) {
            setSchema(null)
            setFilter('')
        }
        setForm({ ...form, ...patch })
        setResult(null)
        setError('')
    }
    const choose = (v) => {
        setFilter('')
        setSchema(null)
        setForm(
            v
                ? {
                      ...empty,
                      nodeId: v.nodeId,
                      title: v.title,
                      sql: v.sql,
                      paramsText: JSON.stringify(v.params, null, 2),
                      metadataText: JSON.stringify(v.metadata || {}, null, 2),
                      datasetId: v.datasetId,
                      baseVersion: v.version
                  }
                : { ...empty, nodeId: catalog.connections.length === 1 ? catalog.connections[0].nodeId : '' }
        )
        setResult(null)
        setError('')
    }
    const describe = async (relation) => {
        if (locked) return
        setBusy('Loading columns for ' + relation)
        setError('')
        setSchema(null)
        try {
            const { data } = await client.get(path + '/schema', { params: { nodeId: form.nodeId, relation }, timeout: 120000 })
            setSchema(data)
        } catch (e) {
            if (isPinnedOff(e)) onPinnedOff()
            else setError(message(e))
        } finally {
            setBusy('')
        }
    }
    const run = async (save) => {
        if (locked) return
        setBusy(save ? 'Testing and saving a team dataset' : 'Checking the query and loading a preview')
        setError('')
        try {
            const { paramsText, sampleText, metadataText, ...rest } = form
            const { data } = await client.post(
                path + (save ? '/save' : '/preview'),
                {
                    ...rest,
                    metadata: JSON.parse(metadataText),
                    params: JSON.parse(paramsText),
                    sampleValues: JSON.parse(sampleText)
                },
                { timeout: DASHFLOW_QUERY_TIMEOUT_MS }
            )
            if (save) {
                setForm({ ...form, datasetId: data.datasetId, baseVersion: data.version })
                const version = {
                    ...rest,
                    datasetId: data.datasetId,
                    version: data.version,
                    metadata: JSON.parse(metadataText),
                    params: JSON.parse(paramsText)
                }
                setCatalog({ ...catalog, versions: [version, ...catalog.versions] })
            }
            setResult({ ...data, saved: save })
        } catch (e) {
            if (isPinnedOff(e)) onPinnedOff()
            else setError(message(e, save))
            setResult(null)
        } finally {
            setBusy('')
        }
    }
    const versionKey = (v) => v.datasetId + ':' + v.version
    const connection = catalog?.connections.find((c) => c.nodeId === form.nodeId)
    const visible = connection?.relations.filter((r) => r.toLowerCase().includes(filter.trim().toLowerCase())) || []
    return (
        <section className='df-form'>
            {error && (
                <Alert severity='error' action={!catalog && <Button onClick={() => recheck((n) => n + 1)}>Retry</Button>}>
                    {error}
                </Alert>
            )}
            {!catalog && !error && <AiProposalProgress label='Checking approved connections' />}
            {catalog && (
                <>
                    {catalog.versions.length > 0 && (
                        <TextField
                            id='df-sql-version'
                            select
                            label='Dataset version'
                            disabled={!!busy}
                            helperText={locked ? 'Pick a saved version to read its SQL and settings.' : undefined}
                            value={form.datasetId ? form.datasetId + ':' + form.baseVersion : ''}
                            onChange={(e) => choose(catalog.versions.find((v) => versionKey(v) === e.target.value))}
                        >
                            <MenuItem value=''>New dataset</MenuItem>
                            {catalog.versions.map((v) => (
                                <MenuItem key={versionKey(v)} value={versionKey(v)}>
                                    {v.title} · v{v.version}
                                </MenuItem>
                            ))}
                        </TextField>
                    )}
                    {!catalog.connections.length && (
                        <>
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                                <Button component={RouterLink} to={'/harnesses/' + encodeURIComponent(harness)} variant='contained'>
                                    Open {harness} to connect a database
                                </Button>
                                <Button onClick={() => recheck((n) => n + 1)}>Check connections again</Button>
                            </Box>
                            <SqlConnectionHelp harness={harness} />
                        </>
                    )}
                    {(catalog.connections.length > 0 || (locked && form.datasetId)) && (
                        <>
                            {!locked && !catalog.versions.length && (
                                <Alert severity='info' data-testid='df-sql-empty-versions'>
                                    No saved datasets for this team yet. Name it, write a query, select Preview SQL, then Test and save
                                    version.
                                </Alert>
                            )}
                            <TextField
                                id='df-sql-dataset-title'
                                disabled={!locked && !!busy}
                                InputProps={{ readOnly: locked }}
                                label='Dataset title'
                                value={form.title}
                                onChange={locked ? undefined : (e) => change({ title: e.target.value })}
                            />
                            {catalog.connections.length > 0 && (
                                <TextField
                                    id='df-sql-connection'
                                    disabled={locked || !!busy || !!form.datasetId}
                                    title={locked ? lockedHint : undefined}
                                    select
                                    label='Approved connection'
                                    helperText={
                                        connection
                                            ? connection.relations.length + ' approved tables and views.'
                                            : 'Choose the connection for this dataset.'
                                    }
                                    value={form.nodeId}
                                    onChange={(e) => change({ nodeId: e.target.value })}
                                >
                                    {catalog.connections.map((c) => (
                                        <MenuItem key={c.nodeId} value={c.nodeId}>
                                            {connectionName(c)}
                                            {catalog.connections.filter((other) => connectionName(other) === connectionName(c)).length >
                                                1 && ' · ' + c.nodeId}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            )}
                            {connection && (
                                <details>
                                    <summary>Approved tables and views</summary>
                                    <TextField
                                        size='small'
                                        label='Find a table or view'
                                        value={filter}
                                        onChange={(e) => setFilter(e.target.value)}
                                    />
                                    <ul style={{ maxHeight: 220, overflowY: 'auto' }}>
                                        {!visible.length && <li>No matching tables. Clear the search to see all approved tables.</li>}
                                        {visible.map((r) => (
                                            <li key={r}>
                                                <Button
                                                    disabled={locked || !!busy}
                                                    title={locked ? lockedHint : undefined}
                                                    onClick={() => describe(r)}
                                                >
                                                    {r}
                                                </Button>
                                            </li>
                                        ))}
                                    </ul>
                                    {busy.startsWith('Loading') && (
                                        <AiProposalProgress
                                            label={busy}
                                            waitHint='Still waiting for the database. Your SQL is unchanged.'
                                        />
                                    )}
                                    {schema && (
                                        <p>
                                            {schema.name} · {schema.columns.join(', ')}
                                        </p>
                                    )}
                                </details>
                            )}
                            <TextField
                                id='df-sql-query'
                                disabled={!locked && !!busy}
                                InputProps={{ readOnly: locked }}
                                label='Read-only SQL'
                                multiline
                                minRows={5}
                                value={form.sql}
                                onChange={locked ? undefined : (e) => change({ sql: e.target.value })}
                                helperText='Write a SELECT with a literal LIMIT. Use :name for a typed parameter.'
                            />
                            <details key={form.datasetId || 'new'} open={!!form.datasetId}>
                                <summary>Optional inputs · parameters, sample values and metadata</summary>
                                <TextField
                                    id='df-sql-params'
                                    disabled={!locked && !!busy}
                                    InputProps={{ readOnly: locked }}
                                    label='Typed parameters (JSON)'
                                    multiline
                                    value={form.paramsText}
                                    onChange={locked ? undefined : (e) => change({ paramsText: e.target.value })}
                                />
                                <TextField
                                    id='df-sql-sample-values'
                                    disabled={!locked && !!busy}
                                    InputProps={{ readOnly: locked }}
                                    label='Preview values (JSON)'
                                    multiline
                                    value={form.sampleText}
                                    onChange={locked ? undefined : (e) => change({ sampleText: e.target.value })}
                                />
                                <TextField
                                    id='df-sql-metadata'
                                    disabled={!locked && !!busy}
                                    InputProps={{ readOnly: locked }}
                                    label='Dataset metadata (JSON)'
                                    helperText='Optional grain, key column names, and measures. Each measure has a field and a unit of currency, percent, count, or number.'
                                    multiline
                                    value={form.metadataText}
                                    onChange={locked ? undefined : (e) => change({ metadataText: e.target.value })}
                                />
                            </details>
                            {busy && !busy.startsWith('Loading') && (
                                <AiProposalProgress
                                    label={busy}
                                    waitHint='This check is taking longer than usual. Wait for confirmation before trying again.'
                                />
                            )}
                            <div>
                                <Button
                                    disabled={locked || !!busy || !form.nodeId || !form.title.trim() || !form.sql.trim()}
                                    title={locked ? lockedHint : undefined}
                                    onClick={() => run(false)}
                                >
                                    Preview SQL
                                </Button>
                                <Button
                                    disabled={locked || !!busy || !result || result.saved}
                                    title={locked ? lockedHint : undefined}
                                    onClick={() => run(true)}
                                >
                                    Test and save version
                                </Button>
                            </div>
                            {result && (
                                <>
                                    <h2>{result.saved ? 'Saved version ' + result.version : 'Preview'}</h2>
                                    <p>
                                        {result.observation ? 'Source data through ' + result.observation.last : 'Source date unavailable'}
                                    </p>
                                    <p>{result.columns.map((c) => c.name + ' (' + c.type + ')').join(', ')}</p>
                                    <p>
                                        {result.rows.length} preview rows of {result.count} returned
                                        {result.limited ? ' · source limit reached' : ''}
                                    </p>
                                    {result.rows.length > 0 && <SourceTable rows={result.rows} />}
                                </>
                            )}
                        </>
                    )}
                </>
            )}
        </section>
    )
}
DatasetForm.propTypes = { harness: PropTypes.string.isRequired, pinnedOn: PropTypes.bool, onPinnedOff: PropTypes.func.isRequired }

function WorkspaceDatasets({ pinnedOn }) {
    const [names, setNames] = useState([])
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [loaded, setLoaded] = useState(false)
    const [pinnedOffSeen, setPinnedOffSeen] = useState(false)
    const locked = !pinnedOn || pinnedOffSeen
    useEffect(() => {
        let active = true
        client
            .get('/dashflows/datasets')
            .then(({ data }) => {
                if (active) {
                    setNames(data)
                    const wanted = new URLSearchParams(window.location.search).get('harness')
                    setName(data.includes(wanted) ? wanted : data[0] || '')
                    setLoaded(true)
                }
            })
            .catch((e) => {
                if (active) {
                    setError(message(e))
                    setLoaded(true)
                }
            })
        return () => {
            active = false
        }
    }, [])
    return (
        <Box component='section' aria-labelledby='df-sql-title' className='df-page' sx={pageSx}>
            <BackToDashflows />
            <h1 id='df-sql-title'>SQL datasets</h1>
            <Box data-testid='df-sql-intro'>
                A SQL dataset is a saved, tested, read-only query against your own database.{' '}
                <Link component={RouterLink} to='/dashflows'>
                    Dashflows
                </Link>{' '}
                cards use SQL datasets as their data. They are not the same as{' '}
                <Link component={RouterLink} to='/datasets'>
                    Datasets
                </Link>
                , which hold test questions for evaluating agents.
            </Box>
            {locked && <PinnedOffNotice />}
            {error && <Alert severity='error'>{error}</Alert>}
            {loaded && !error && !names.length ? (
                <Alert severity='info' data-testid='df-sql-empty-teams'>
                    <AlertTitle>No SQL datasets yet</AlertTitle>
                    <p>
                        SQL datasets belong to an agent team that has a database connection. Create a team, add a database to one of its
                        specialists, then come back here.
                    </p>
                    <p>Can&apos;t create a team? Ask a workspace admin.</p>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                        <Button component={RouterLink} to='/harnesscanvas' variant='contained'>
                            Create an agent team
                        </Button>
                        <Button component={RouterLink} to='/harnesses' variant='outlined'>
                            Open agent teams
                        </Button>
                        <Button component={RouterLink} to='/credentials'>
                            Add a database credential
                        </Button>
                    </Box>
                </Alert>
            ) : (
                <TextField
                    id='df-sql-team'
                    label='Agent team'
                    select
                    InputLabelProps={{ shrink: true }}
                    SelectProps={{ displayEmpty: true, renderValue: (v) => v || 'Choose an agent team' }}
                    helperText='SQL datasets are saved per agent team. Pick the team whose database you want to query.'
                    sx={{ width: '100%', maxWidth: 420, minWidth: 240 }}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                >
                    {names.map((n) => (
                        <MenuItem key={n} value={n}>
                            {n}
                        </MenuItem>
                    ))}
                </TextField>
            )}
            {name && <DatasetForm key={name} harness={name} pinnedOn={!locked} onPinnedOff={() => setPinnedOffSeen(true)} />}
        </Box>
    )
}
WorkspaceDatasets.propTypes = { pinnedOn: PropTypes.bool }

export default function DatasetEditor() {
    const team = useSelector((s) => s.auth.user?.activeWorkspaceId)
    const { config, loading } = useConfig() || {}
    const pinnedOn = config?.PINNED_QUERIES === true
    return !loading && config?.DASH_FLOWS === true ? (
        <WorkspaceDatasets key={team} pinnedOn={pinnedOn} />
    ) : (
        <Box component='section' aria-labelledby='df-sql-title' className='df-page' sx={pageSx}>
            <BackToDashflows />
            <h1 id='df-sql-title'>SQL datasets</h1>
            {loading ? (
                <AiProposalProgress label='Loading SQL dataset settings' />
            ) : (
                <>
                    <Alert severity='info'>Dashflows is disabled in Server Settings → Advanced.</Alert>
                    <Button component={RouterLink} to='/' sx={{ alignSelf: 'flex-start' }}>
                        Back to home
                    </Button>
                </>
            )}
        </Box>
    )
}

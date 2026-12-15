import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import { Alert, Button, MenuItem, TextField } from '@mui/material'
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

function DatasetForm({ harness }) {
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
        setBusy('Loading columns for ' + relation)
        setError('')
        setSchema(null)
        try {
            const { data } = await client.get(path + '/schema', { params: { nodeId: form.nodeId, relation }, timeout: 120000 })
            setSchema(data)
        } catch (e) {
            setError(message(e))
        } finally {
            setBusy('')
        }
    }
    const run = async (save) => {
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
            setError(message(e, save))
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
                    <TextField
                        select
                        label='Dataset version'
                        disabled={!!busy}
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
                    {!catalog.connections.length ? (
                        <>
                            <SqlConnectionHelp harness={harness} />
                            <Button onClick={() => recheck((n) => n + 1)}>Check connections again</Button>
                        </>
                    ) : (
                        <>
                            <TextField
                                disabled={!!busy}
                                label='Dataset title'
                                value={form.title}
                                onChange={(e) => change({ title: e.target.value })}
                            />
                            <TextField
                                disabled={!!busy || !!form.datasetId}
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
                                        {connectionName(c)} · {c.nodeId}
                                    </MenuItem>
                                ))}
                            </TextField>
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
                                                <Button disabled={!!busy} onClick={() => describe(r)}>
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
                                disabled={!!busy}
                                label='Read-only SQL'
                                multiline
                                minRows={5}
                                value={form.sql}
                                onChange={(e) => change({ sql: e.target.value })}
                                helperText='Write a SELECT with a literal LIMIT. Use :name for a typed parameter.'
                            />
                            <details key={form.datasetId || 'new'} open={!!form.datasetId}>
                                <summary>Optional inputs · parameters, sample values and metadata</summary>
                                <TextField
                                    disabled={!!busy}
                                    label='Typed parameters (JSON)'
                                    multiline
                                    value={form.paramsText}
                                    onChange={(e) => change({ paramsText: e.target.value })}
                                />
                                <TextField
                                    disabled={!!busy}
                                    label='Preview values (JSON)'
                                    multiline
                                    value={form.sampleText}
                                    onChange={(e) => change({ sampleText: e.target.value })}
                                />
                                <TextField
                                    disabled={!!busy}
                                    label='Dataset metadata (JSON)'
                                    helperText='Optional grain, key column names, and measures. Each measure has a field and a unit of currency, percent, count, or number.'
                                    multiline
                                    value={form.metadataText}
                                    onChange={(e) => change({ metadataText: e.target.value })}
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
                                    disabled={!!busy || !form.nodeId || !form.title.trim() || !form.sql.trim()}
                                    onClick={() => run(false)}
                                >
                                    Preview SQL
                                </Button>
                                <Button disabled={!!busy || !result || result.saved} onClick={() => run(true)}>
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
DatasetForm.propTypes = { harness: PropTypes.string.isRequired }

function WorkspaceDatasets() {
    const [names, setNames] = useState([])
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true
        client
            .get('/dashflows/datasets')
            .then(({ data }) => {
                if (active) {
                    setNames(data)
                    const wanted = new URLSearchParams(window.location.search).get('harness')
                    setName(data.includes(wanted) ? wanted : data[0] || '')
                }
            })
            .catch((e) => {
                if (active) setError(message(e))
            })
        return () => {
            active = false
        }
    }, [])
    return (
        <main className='df-page'>
            <h1>SQL datasets</h1>
            {error && <Alert severity='error'>{error}</Alert>}
            <TextField label='Harness' select value={name} onChange={(e) => setName(e.target.value)}>
                {names.map((n) => (
                    <MenuItem key={n} value={n}>
                        {n}
                    </MenuItem>
                ))}
            </TextField>
            {name && <DatasetForm key={name} harness={name} />}
        </main>
    )
}
export default function DatasetEditor() {
    const team = useSelector((s) => s.auth.user?.activeWorkspaceId)
    const { config, loading } = useConfig() || {}
    if (loading) return null
    return config?.DASH_FLOWS === true ? (
        <WorkspaceDatasets key={team} />
    ) : (
        <Alert severity='info'>Dashflows is disabled in Server Settings → Advanced.</Alert>
    )
}

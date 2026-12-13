import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, CircularProgress, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material'
import { IconRefresh } from '@tabler/icons-react'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import client from '@/api/client'
import { costLabel, customRangeError, usageRequest } from '@/views/usage/query'
import Overview from './Overview'
import { PricingSource } from './reporting'
import { AccessKeys, Infrastructure, Traffic } from './Operations'
import { DetailTable, millis, number, Panel, utc, words } from './visuals'

const TABS = [
    ['overview', 'Overview'],
    ['traffic', 'API Traffic'],
    ['keys', 'Access Keys'],
    ['questions', 'Question History'],
    ['infrastructure', 'Infrastructure']
]

function useMetrics(url, params, refresh, polling = false) {
    const [state, setState] = useState({})
    const requestKey = JSON.stringify([url, params, refresh])
    useEffect(() => {
        const controller = new AbortController()
        const request = (initial) => {
            if (initial) setState({ requestKey, loading: true })
            client.get('/server-metrics/' + url, { params, signal: controller.signal, retry: false }).then(
                ({ data }) => {
                    if (!controller.signal.aborted) setState({ requestKey, data })
                },
                (error) => {
                    if (!controller.signal.aborted) {
                        const forbidden = error.response?.data?.code === 'INSTANCE_OPERATOR_REQUIRED' || error.response?.status === 403
                        setState((last) => ({
                            ...(initial || forbidden ? {} : last),
                            requestKey,
                            error: forbidden
                                ? 'Server Metrics requires the designated instance operator.'
                                : 'Server metrics are temporarily unavailable.',
                            forbidden
                        }))
                    }
                }
            )
        }
        if (url) request(true)
        const timer = url && polling ? window.setInterval(() => request(false), 30000) : undefined
        return () => {
            controller.abort()
            window.clearInterval(timer)
        }
    }, [url, params, requestKey, polling])
    return state.requestKey === requestKey ? state : { loading: true }
}

const EMPTY_PARAMS = {}

function Feedback({ result }) {
    if (result.error)
        return (
            <Alert
                severity={result.forbidden ? 'info' : 'error'}
                action={
                    result.forbidden ? (
                        <Button component={Link} to='/server-settings' color='inherit' size='small'>
                            Server Settings
                        </Button>
                    ) : null
                }
            >
                {result.error}
            </Alert>
        )
    if (result.loading)
        return (
            <Stack direction='row' role='status' sx={{ gap: 1.5, alignItems: 'center', py: 2 }}>
                <CircularProgress size={20} /> Loading server metrics…
            </Stack>
        )
    return null
}
Feedback.propTypes = { result: PropTypes.object.isRequired }

function Questions({ result, flows, cursors, setCursors }) {
    if (!result.data) return <Feedback result={result} />
    const data = result.data
    const names = new Map(flows.map(({ id, name }) => [id, name]))
    const rows = data.items.map((item) => ({
        id: item.id,
        cells: [
            <Typography key='at' sx={{ whiteSpace: 'nowrap' }}>
                {utc(item.at)}
            </Typography>,
            names.get(item.flowId) ?? item.flowId,
            <Typography key='question' sx={{ minWidth: { xs: 190, md: 300 }, overflowWrap: 'anywhere' }}>
                {item.preview || '—'}
            </Typography>,
            item.source.startsWith('Agent team ') ? item.source : words(item.source),
            item.theme,
            item.intent,
            item.status ? words(item.status) : '—',
            millis(item.latencyMs),
            item.inputTokens == null && item.outputTokens == null ? '—' : number((item.inputTokens ?? 0) + (item.outputTokens ?? 0)),
            item.models?.join(', ') || '—',
            item.cost ? costLabel(item.cost) : '—'
        ]
    }))
    return (
        <Panel
            title='Question history'
            detail='Stored question previews for the active workspace. Linked runs show recorded status, latency and token details where available.'
        >
            <DetailTable
                label='Question history'
                empty='No stored questions match this period and flow.'
                columns={[
                    { name: 'Time (UTC)' },
                    { name: 'Flow' },
                    { name: 'Question preview' },
                    { name: 'Channel' },
                    { name: 'Theme' },
                    { name: 'Intent' },
                    { name: 'Status' },
                    { name: 'Latency', align: 'right' },
                    { name: 'Tokens', align: 'right' },
                    { name: 'Models' },
                    { name: 'Est. cost (USD)', align: 'right' }
                ]}
                rows={rows}
            />
            <PricingSource source={data.pricing} />
            {(cursors.length > 1 || data.nextCursor) && (
                <Stack direction='row' sx={{ gap: 1, justifyContent: 'end', alignItems: 'center', mt: 1.5 }}>
                    <Button disabled={cursors.length < 2} onClick={() => setCursors(cursors.slice(0, -1))}>
                        Previous
                    </Button>
                    <Typography>Page {cursors.length}</Typography>
                    <Button disabled={!data.nextCursor} onClick={() => setCursors([...cursors, data.nextCursor])}>
                        Next
                    </Button>
                </Stack>
            )}
        </Panel>
    )
}
Questions.propTypes = {
    result: PropTypes.object.isRequired,
    flows: PropTypes.array.isRequired,
    cursors: PropTypes.array.isRequired,
    setCursors: PropTypes.func.isRequired
}

function ServerMetricsPage({ workspaceName }) {
    const [tab, setTab] = useState('overview')
    const [version, setVersion] = useState(0)
    const [period, setPeriod] = useState(7)
    const [hours, setHours] = useState('24')
    const [startDate, setStartDate] = useState('')
    const [endDate, setEndDate] = useState('')
    const [flowId, setFlowId] = useState('')
    const [model, setModel] = useState('')
    const [questionFilters, setQuestionFilters] = useState({})
    const [knownModels, setKnownModels] = useState([])
    const [cursors, setCursors] = useState([null])
    const workspaceTab = tab === 'overview' || tab === 'questions'
    const dateError = period === 'custom' ? customRangeError(startDate, endDate) : ''
    const reportParams = useMemo(
        () => usageRequest({ preset: period, startDate, endDate, flowId, model: tab === 'overview' ? model : '' }),
        [period, startDate, endDate, flowId, model, tab]
    )
    const historyParams = useMemo(() => {
        const { model: _model, ...params } = reportParams
        const cursor = cursors.at(-1)
        return { ...params, ...questionFilters, ...(cursor && { cursor }) }
    }, [reportParams, cursors, questionFilters])
    const installationParams = useMemo(() => ({ hours }), [hours])
    const catalog = useMetrics(workspaceTab ? 'catalog' : null, EMPTY_PARAMS, version)
    const report = useMetrics(tab === 'overview' && !dateError ? 'workspace' : null, reportParams, version)
    const questions = useMetrics(tab === 'questions' && !dateError ? 'questions' : null, historyParams, version)
    const installation = useMetrics(
        tab === 'traffic' || tab === 'infrastructure' ? 'installation' : null,
        installationParams,
        version,
        true
    )
    const keys = useMetrics(tab === 'keys' ? 'keys' : null, EMPTY_PARAMS, version)

    useEffect(() => {
        if (report.data && !model) setKnownModels(report.data.usage.models.map((row) => row.model))
    }, [report.data, model])
    const flowOptions = new Map((catalog.data?.flows ?? []).map((flow) => [flow.id, flow.name]))
    for (const row of report.data?.usage.flows ?? []) if (!flowOptions.has(row.flowId)) flowOptions.set(row.flowId, row.flowId)
    if (flowId && !flowOptions.has(flowId)) flowOptions.set(flowId, flowId)
    const models = [...new Set([...knownModels, ...(model ? [model] : [])])].sort()
    const refresh = () => setVersion((value) => value + 1)
    const updateQuestionFilter = (key, value) => {
        setQuestionFilters((old) => ({ ...old, [key]: value }))
        setCursors([null])
    }
    const options = catalog.data?.questionOptions

    return (
        <Stack spacing={2} sx={{ maxWidth: 1530, mx: 'auto', width: '100%', py: 1 }}>
            <Box sx={{ borderBottom: 1, borderColor: 'divider', pb: 1.25 }}>
                <Stack direction='row' sx={{ justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: 1.5 }}>
                    <Box>
                        <Typography component={Link} to='/workspace/sqwd' variant='body2' color='primary' sx={{ textDecoration: 'none' }}>
                            SQWD
                        </Typography>
                        <Typography component='h1' variant='h2' sx={{ mt: 0.5 }}>
                            Server Metrics
                        </Typography>
                    </Box>
                    <Button variant='outlined' startIcon={<IconRefresh size={17} />} onClick={refresh}>
                        Refresh
                    </Button>
                </Stack>
                <Tabs
                    value={tab}
                    onChange={(_, next) => setTab(next)}
                    aria-label='Server metrics sections'
                    variant='scrollable'
                    scrollButtons='auto'
                    sx={{ mt: 1.5 }}
                >
                    {TABS.map(([id, label]) => (
                        <Tab key={id} value={id} label={label} id={'metrics-tab-' + id} aria-controls={'metrics-panel-' + id} />
                    ))}
                </Tabs>
            </Box>
            <Stack spacing={2} role='tabpanel' id={'metrics-panel-' + tab} aria-labelledby={'metrics-tab-' + tab}>
                <Stack direction='row' sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
                    <Typography color='text.secondary' sx={{ mr: 'auto' }}>
                        {workspaceTab || tab === 'keys'
                            ? workspaceName || 'Active workspace'
                            : tab === 'traffic'
                            ? 'Installation · API traffic'
                            : 'Installation · this API process'}
                    </Typography>
                    {workspaceTab && !catalog.forbidden && (
                        <>
                            <TextField
                                select
                                size='small'
                                label='Period (UTC)'
                                value={period}
                                onChange={(event) => {
                                    setPeriod(event.target.value)
                                    setCursors([null])
                                }}
                                sx={{ minWidth: 145 }}
                            >
                                <MenuItem value={7}>Last 7 days</MenuItem>
                                <MenuItem value={30}>Last 30 days</MenuItem>
                                <MenuItem value={90}>Last 90 days</MenuItem>
                                <MenuItem value='custom'>Custom range</MenuItem>
                            </TextField>
                            {period === 'custom' && (
                                <>
                                    <TextField
                                        size='small'
                                        type='date'
                                        label='Start date'
                                        InputLabelProps={{ shrink: true }}
                                        value={startDate}
                                        onChange={(event) => {
                                            setStartDate(event.target.value)
                                            setCursors([null])
                                        }}
                                    />
                                    <TextField
                                        size='small'
                                        type='date'
                                        label='End date'
                                        InputLabelProps={{ shrink: true }}
                                        value={endDate}
                                        onChange={(event) => {
                                            setEndDate(event.target.value)
                                            setCursors([null])
                                        }}
                                    />
                                </>
                            )}
                            <TextField
                                select
                                size='small'
                                label='Flow'
                                value={flowId}
                                onChange={(event) => {
                                    setFlowId(event.target.value)
                                    setModel('')
                                    setCursors([null])
                                }}
                                sx={{ minWidth: 160, maxWidth: 270 }}
                            >
                                <MenuItem value=''>All flows</MenuItem>
                                {[...flowOptions]
                                    .sort((a, b) => a[1].localeCompare(b[1]))
                                    .map(([id, name]) => (
                                        <MenuItem key={id} value={id}>
                                            {name}
                                        </MenuItem>
                                    ))}
                            </TextField>
                            {tab === 'overview' && (
                                <TextField
                                    select
                                    size='small'
                                    label='Model'
                                    value={model}
                                    onChange={(event) => setModel(event.target.value)}
                                    sx={{ minWidth: 160, maxWidth: 270 }}
                                >
                                    <MenuItem value=''>All models</MenuItem>
                                    {models.map((name) => (
                                        <MenuItem key={name} value={name}>
                                            {name}
                                        </MenuItem>
                                    ))}
                                </TextField>
                            )}
                        </>
                    )}
                    {tab === 'traffic' && !installation.forbidden && (
                        <TextField
                            select
                            size='small'
                            label='Traffic window'
                            value={hours}
                            onChange={(event) => setHours(event.target.value)}
                            sx={{ minWidth: 150 }}
                        >
                            <MenuItem value='6'>Last 6 hours</MenuItem>
                            <MenuItem value='24'>Last 24 hours</MenuItem>
                            <MenuItem value='72'>Last 72 hours</MenuItem>
                            <MenuItem value='168'>Last 7 days</MenuItem>
                            <MenuItem value='336'>Last 14 days</MenuItem>
                            <MenuItem value='720'>Last 30 days</MenuItem>
                        </TextField>
                    )}
                </Stack>
                {tab === 'questions' && options && (
                    <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 1.5 }}>
                        {[
                            ['channel', 'Channel', options.channels, (value) => (value.startsWith('Agent team ') ? value : words(value))],
                            ['theme', 'Theme', options.themes, (value) => value],
                            ['intent', 'Intent', options.intents, (value) => value]
                        ].map(([key, label, values, format]) => (
                            <TextField
                                key={key}
                                select
                                size='small'
                                label={label}
                                value={questionFilters[key] || ''}
                                onChange={(event) => updateQuestionFilter(key, event.target.value)}
                                sx={{ minWidth: 155 }}
                            >
                                <MenuItem value=''>Any {label.toLowerCase()}</MenuItem>
                                {values.map((value) => (
                                    <MenuItem key={value} value={value}>
                                        {format(value)}
                                    </MenuItem>
                                ))}
                            </TextField>
                        ))}
                    </Stack>
                )}
                {workspaceTab && dateError && <Alert severity='info'>{dateError}</Alert>}
                {tab === 'overview' && !dateError && (
                    <>
                        <Feedback result={report} />
                        {report.data && <Overview data={report.data} filteredModel={Boolean(model)} />}
                    </>
                )}
                {tab === 'questions' && !dateError && (
                    <Questions result={questions} flows={catalog.data?.flows ?? []} cursors={cursors} setCursors={setCursors} />
                )}
                {tab === 'keys' && (
                    <>
                        <Feedback result={keys} />
                        {keys.data && <AccessKeys data={keys.data} />}
                    </>
                )}
                {(tab === 'traffic' || tab === 'infrastructure') && (
                    <>
                        <Feedback result={installation} />
                        {installation.data &&
                            (tab === 'traffic' ? (
                                <Traffic data={installation.data.traffic} />
                            ) : (
                                <Infrastructure data={installation.data.infrastructure} process={installation.data.traffic.process} />
                            ))}
                    </>
                )}
            </Stack>
        </Stack>
    )
}
ServerMetricsPage.propTypes = { workspaceName: PropTypes.string }

export default function ServerMetrics() {
    const workspaceId = useSelector((state) => state.auth.user?.activeWorkspaceId)
    const workspaceName = useSelector((state) => state.auth.user?.activeWorkspace)
    return <ServerMetricsPage key={workspaceId} workspaceName={typeof workspaceName === 'string' ? workspaceName : workspaceName?.name} />
}

import { Alert, Box, Chip, Stack, Typography } from '@mui/material'
import {
    IconActivity,
    IconClock,
    IconCpu,
    IconDatabase,
    IconExclamationCircle,
    IconKey,
    IconServer,
    IconWaveSine
} from '@tabler/icons-react'
import PropTypes from 'prop-types'
import { Comparison, CsvButton } from './reporting'
import { bytes, DetailTable, Empty, MetricCards, millis, number, Pair, Panel, Rankings, Trend, utc, words } from './visuals'

export function Traffic({ data }) {
    const { totals, trend, since, comparison, history } = data
    const { current, previous } = comparison
    const serverErrorPercent = (period) => (period.responses ? (100 * period.serverErrors) / period.responses : null)
    const percent = (value) => (value == null ? '—' : value.toFixed(2) + '%')
    const hoursLabel = (period) => period.observedHours + ' of ' + period.expectedHours + ' hours'
    const compare = (name, get, format, deltaFormat = format) => ({
        name,
        current: current.observedHours ? get(current.totals) : null,
        previous: previous.observedHours ? get(previous.totals) : null,
        format,
        deltaFormat
    })
    const errorRate = totals.responses ? ((100 * (totals.clientErrors + totals.serverErrors)) / totals.responses).toFixed(1) + '%' : '—'
    return (
        <Stack spacing={2}>
            {history !== 'shared' && (
                <Alert severity='warning'>
                    {history === 'local'
                        ? 'Shared traffic history is unavailable. Showing this process’s observations.'
                        : 'Some traffic checkpoints are delayed or unavailable.'}
                </Alert>
            )}
            <MetricCards
                items={[
                    {
                        label: 'API requests',
                        value: number(totals.requests),
                        detail: number(totals.disconnected) + ' disconnected',
                        icon: IconActivity
                    },
                    {
                        label: 'HTTP error rate',
                        value: errorRate,
                        detail: number(totals.clientErrors) + ' client · ' + number(totals.serverErrors) + ' server',
                        icon: IconExclamationCircle,
                        color: 'error'
                    },
                    {
                        label: 'P95 response time',
                        value: millis(totals.p95Ms),
                        detail: 'Approximate · ' + millis(totals.averageMs) + ' mean',
                        icon: IconClock,
                        color: 'info'
                    },
                    {
                        label: 'Rate-limited requests',
                        value: number(totals.rateLimited),
                        detail: 'HTTP 429 responses',
                        icon: IconWaveSine,
                        color: 'warning'
                    }
                ]}
            />
            <Pair>
                <Panel
                    title='Requests by hour'
                    detail={data.observedHours + ' of ' + data.expectedHours + ' hours observed · since ' + utc(since)}
                    actions={
                        <CsvButton
                            name='sqwd-api-traffic.csv'
                            columns={[
                                'Hour (UTC)',
                                'Observed',
                                'Requests',
                                'Responses',
                                'Client errors',
                                'Server errors',
                                'Rate limited',
                                'Disconnected',
                                'Average ms',
                                'P95 ms'
                            ]}
                            rows={trend.map((row) => [
                                row.at,
                                row.observed,
                                ...(row.observed
                                    ? [
                                          row.requests,
                                          row.responses,
                                          row.clientErrors,
                                          row.serverErrors,
                                          row.rateLimited,
                                          row.disconnected,
                                          row.averageMs,
                                          row.p95Ms
                                      ]
                                    : Array(8).fill(null))
                            ])}
                        />
                    }
                >
                    <Trend
                        title='API requests by hour'
                        data={trend.map((row) => ({
                            at: row.at,
                            ...(row.observed && {
                                successful: row.responses - row.clientErrors - row.serverErrors,
                                clientErrors: row.clientErrors,
                                serverErrors: row.serverErrors,
                                disconnected: row.disconnected
                            })
                        }))}
                        series={[
                            { key: 'successful', label: '1xx–3xx' },
                            { key: 'clientErrors', label: '4xx', color: 'warning' },
                            { key: 'serverErrors', label: '5xx', color: 'error' },
                            { key: 'disconnected', label: 'Disconnected', color: 'secondary' }
                        ]}
                        hourly
                    />
                </Panel>
                <Panel title='Response latency' detail='Full API response duration, including streaming'>
                    {totals.responses ? (
                        <Trend
                            title='API response latency by hour'
                            data={trend}
                            series={[
                                { key: 'averageMs', label: 'Mean' },
                                { key: 'p95Ms', label: 'P95', color: 'secondary' }
                            ]}
                            format={millis}
                            line
                            hourly
                        />
                    ) : (
                        <Empty>No completed responses in this period.</Empty>
                    )}
                </Panel>
            </Pair>
            <Comparison
                title='Traffic period comparison'
                detail={
                    'Complete UTC hours through ' +
                    utc(current.end) +
                    '. Selected: ' +
                    hoursLabel(current) +
                    ' · Previous: ' +
                    hoursLabel(previous) +
                    '.'
                }
                comparable={
                    history === 'shared' &&
                    current.observedHours === current.expectedHours &&
                    previous.observedHours === previous.expectedHours
                }
                items={[
                    compare('API requests', (period) => period.requests, number),
                    compare('HTTP 5xx rate', serverErrorPercent, percent, (delta) => delta.toFixed(2) + ' pp'),
                    compare('P95 response time', (period) => period.p95Ms, millis),
                    compare('Rate-limited requests', (period) => period.rateLimited, number)
                ]}
            />
            <Pair>
                <Panel title='API surfaces'>
                    <Rankings rows={data.routes} />
                </Panel>
                <Panel title='HTTP responses'>
                    <Rankings rows={data.statuses} />
                </Panel>
                <Panel title='Serving domains' detail='Observed HTTP Host names'>
                    <Rankings rows={data.domains} />
                </Panel>
                <Panel title='Client regions' detail='Approximate country and region from local GeoIP when available'>
                    <Rankings rows={data.regions} />
                </Panel>
            </Pair>
            <Panel title='Caller types'>
                <Rankings rows={data.callers} />
            </Panel>
            <Typography variant='caption' color='text.secondary'>
                Traffic combines API replicas using this database. Up to 60 days of hourly history is retained. Probes and metrics polling
                are excluded.
            </Typography>
        </Stack>
    )
}
Traffic.propTypes = { data: PropTypes.object.isRequired }

export function AccessKeys({ data }) {
    const { keys, today, month } = data
    const total = (period) => keys.reduce((sum, key) => sum + key[period], 0)
    const operations = new Map()
    for (const key of keys) {
        for (const { label, count } of key.operations) operations.set(label, (operations.get(label) ?? 0) + count)
    }
    return (
        <Stack spacing={2}>
            {data.history !== 'shared' && (
                <Alert severity='warning'>Shared observed key activity is incomplete. Admission counters are separate.</Alert>
            )}
            <MetricCards
                items={[
                    {
                        label: 'Workspace access keys',
                        value: number(keys.length),
                        detail: number(keys.filter(({ status }) => status === 'Active').length) + ' active',
                        icon: IconKey
                    },
                    { label: 'Accepted today', value: number(total('today')), detail: today + ' UTC', icon: IconActivity },
                    {
                        label: 'Accepted this month',
                        value: number(total('month')),
                        detail: month + ' UTC',
                        icon: IconActivity,
                        color: 'info'
                    }
                ]}
            />
            <Panel
                title='Usage by access key'
                detail='Observed requests in the past 24 UTC hour buckets and durable UTC admission counters'
            >
                <DetailTable
                    label='Access key usage'
                    empty='No access keys in this workspace.'
                    columns={[
                        { name: 'Key' },
                        { name: 'Status' },
                        { name: 'Observed · 24h', align: 'right' },
                        { name: 'Failed · 24h', align: 'right' },
                        { name: 'Accepted today', align: 'right' },
                        { name: 'Accepted this month', align: 'right' },
                        { name: 'Last recorded use' },
                        { name: 'Operations this month' }
                    ]}
                    rows={keys.map((key) => ({
                        id: key.id,
                        cells: [
                            key.name,
                            <Chip key='status' size='small' label={key.status} variant='outlined' />,
                            number(key.observedRequests),
                            number(key.observedFailures),
                            number(key.today),
                            number(key.month),
                            utc([key.lastUsedAt, key.lastSeenAt].filter(Boolean).sort().at(-1)),
                            key.operations.length
                                ? [...key.operations]
                                      .sort((a, b) => b.count - a.count)
                                      .map(({ label, count }) => label + ' (' + number(count) + ')')
                                      .join(', ')
                                : '—'
                        ]
                    }))}
                />
            </Panel>
            <Panel title='Operations this month'>
                <Rankings
                    rows={[...operations].map(([label, count]) => ({ label, count }))}
                    empty='No metered access-key operations this month.'
                />
            </Panel>
            <Typography variant='caption' color='text.secondary'>
                Durable admissions cover access keys with quota enforcement.
            </Typography>
        </Stack>
    )
}
AccessKeys.propTypes = { data: PropTypes.object.isRequired }

export function Infrastructure({ data, process }) {
    const hours = Math.floor(data.uptimeSeconds / 3600)
    const minutes = Math.floor((data.uptimeSeconds % 3600) / 60)
    const samples = process.samples.map(({ at, ...sample }) => ({ at: new Date(at).toISOString(), ...sample }))
    const last = samples.at(-1)
    return (
        <Stack spacing={2}>
            <MetricCards
                items={[
                    {
                        label: 'Service readiness',
                        value: data.readiness,
                        detail: 'Cuttlely ' + data.version,
                        icon: IconServer,
                        color: data.readiness === 'Ready' ? 'success' : 'error'
                    },
                    { label: 'Active runs', value: number(data.activeRuns), detail: 'Tracked by this API process', icon: IconActivity },
                    {
                        label: 'Resident memory',
                        value: bytes(process.current.rssBytes),
                        detail: bytes(process.current.heapUsedBytes) + ' JavaScript heap used',
                        icon: IconDatabase,
                        color: 'info'
                    },
                    {
                        label: 'API process uptime',
                        value: hours + 'h ' + minutes + 'm',
                        detail: number(data.logicalCpus) + ' available logical CPUs',
                        icon: IconCpu
                    }
                ]}
            />
            <Pair>
                <Panel title='Runtime and storage'>
                    <Box component='dl' sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr) auto' }, m: 0, gap: 1.5 }}>
                        {[
                            ['CHROMATA', words(data.runtime)],
                            ['Analyst service', words(data.analyst)],
                            ['Application database', data.database.type + ' · ' + data.database.health],
                            ['File storage', words(data.storage)],
                            ['Flow execution', data.flowExecutionMode],
                            ['Agent-team queue', data.harnessQueueMode],
                            ['Deployment region', data.deploymentRegion ?? 'Unconfigured']
                        ].map(([label, value]) => (
                            <Box key={label} sx={{ display: 'contents' }}>
                                <Typography component='dt' color='text.secondary'>
                                    {label}
                                </Typography>
                                <Typography component='dd' sx={{ m: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                                    {value}
                                </Typography>
                            </Box>
                        ))}
                    </Box>
                </Panel>
                <Panel title='Process memory' detail='API process samples collected in the past 24 hours'>
                    <Trend
                        title='API process memory over time'
                        data={samples}
                        series={[
                            { key: 'rssBytes', label: 'Resident memory' },
                            { key: 'heapUsedBytes', label: 'Used heap', color: 'secondary' }
                        ]}
                        format={bytes}
                        axisFormat={bytes}
                        hourly
                        line
                    />
                </Panel>
            </Pair>
            <Panel title='Process CPU' detail='100% equals one fully used logical CPU'>
                {last?.cpuPercent == null ? (
                    <Empty>CPU usage appears after a second observation in a different minute.</Empty>
                ) : (
                    <Trend
                        title='API process CPU over time'
                        data={samples}
                        series={[{ key: 'cpuPercent', label: 'CPU use', color: 'info' }]}
                        format={(value) => number(value) + '%'}
                        hourly
                        line
                    />
                )}
            </Panel>
        </Stack>
    )
}
Infrastructure.propTypes = { data: PropTypes.object.isRequired, process: PropTypes.object.isRequired }

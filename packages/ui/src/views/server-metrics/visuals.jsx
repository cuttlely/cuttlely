import {
    Box,
    Card,
    LinearProgress,
    Paper,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Typography
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import PropTypes from 'prop-types'
import { formatTokens, formatUsd } from '@/views/usage/query'

export const number = (value) => (value == null ? '—' : formatTokens(value))
export const money = (value) => (value == null ? '—' : formatUsd(value))
export const millis = (value) => (value == null ? '—' : number(value) + ' ms')
export const bytes = (value) =>
    value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value / 1048576) + ' MiB'
export const utc = (value) => (value ? value.replace('T', ' ').slice(0, 16) + ' UTC' : '—')
export const words = (value) =>
    value
        ?.replaceAll('_', ' ')
        .replaceAll('-', ' ')
        .toLowerCase()
        .replace(/^./, (first) => first.toUpperCase()) || 'Unknown'

export function Panel({ title, detail, actions, children }) {
    return (
        <Card variant='outlined' sx={{ px: { xs: 1.5, sm: 2.25 }, py: 2, minWidth: 0, height: '100%' }}>
            <Stack direction='row' sx={{ alignItems: 'start', justifyContent: 'space-between', gap: 1.5, mb: 1.75, flexWrap: 'wrap' }}>
                <Box>
                    <Typography component='h2' variant='h4'>
                        {title}
                    </Typography>
                    {detail && (
                        <Typography color='text.secondary' sx={{ mt: 0.5 }}>
                            {detail}
                        </Typography>
                    )}
                </Box>
                {actions}
            </Stack>
            {children}
        </Card>
    )
}
Panel.propTypes = { title: PropTypes.string.isRequired, detail: PropTypes.string, actions: PropTypes.node, children: PropTypes.node }

export function MetricCards({ items }) {
    return (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 1.5 }}>
            {items.map(({ label, value, detail, icon: Icon, color = 'primary' }) => (
                <Paper
                    key={label}
                    variant='outlined'
                    sx={(theme) => ({
                        p: 2,
                        minWidth: 0,
                        borderTop: '2px solid',
                        borderTopColor: alpha(theme.palette[color].main, 0.72)
                    })}
                >
                    <Stack direction='row' sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                        <Typography variant='body2' color='text.secondary'>
                            {label}
                        </Typography>
                        {Icon && (
                            <Box sx={{ display: 'flex', color: color + '.main' }}>
                                <Icon size={18} aria-hidden='true' />
                            </Box>
                        )}
                    </Stack>
                    <Typography component='p' variant='h2' sx={{ my: 0.75, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                        {value}
                    </Typography>
                    {detail && (
                        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', lineHeight: 1.45 }}>
                            {detail}
                        </Typography>
                    )}
                </Paper>
            ))}
        </Box>
    )
}
MetricCards.propTypes = { items: PropTypes.array.isRequired }

export function Pair({ children }) {
    return (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
            {children}
        </Box>
    )
}
Pair.propTypes = { children: PropTypes.node }

export function Empty({ children }) {
    return (
        <Typography color='text.secondary' sx={{ py: 2 }}>
            {children}
        </Typography>
    )
}
Empty.propTypes = { children: PropTypes.node }

export function Trend({ title, data, series, format = number, axisFormat, line = false, hourly = false }) {
    const { palette } = useTheme()
    const Chart = line ? LineChart : BarChart
    const tick = { fill: palette.text.secondary, fontSize: 11 }
    return (
        <Box sx={{ width: '100%', height: 250, minWidth: 0 }} role='img' aria-label={title}>
            <ResponsiveContainer width='100%' height='100%' minWidth={0}>
                <Chart data={data} margin={{ top: 8, right: 14, left: 4, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={palette.divider} strokeDasharray='3 3' />
                    <XAxis
                        dataKey='at'
                        minTickGap={30}
                        tick={tick}
                        tickFormatter={(value) => (hourly ? value.slice(5, 16).replace('T', ' ') : value.slice(5, 10))}
                    />
                    <YAxis
                        tick={tick}
                        width={54}
                        tickFormatter={axisFormat ?? new Intl.NumberFormat(undefined, { notation: 'compact' }).format}
                    />
                    <Tooltip
                        formatter={(value, name) => [format(value), name]}
                        labelFormatter={(value) => (hourly ? utc(value) : value.slice(0, 10) + ' UTC')}
                        contentStyle={{ background: palette.background.paper, color: palette.text.primary, borderColor: palette.divider }}
                        cursor={{ fill: alpha(palette.primary.main, 0.08) }}
                    />
                    {series.length > 1 && <Legend />}
                    {series.map(({ key, label, color = 'primary' }) =>
                        line ? (
                            <Line
                                key={key}
                                dataKey={key}
                                name={label}
                                stroke={palette[color].main}
                                strokeWidth={2}
                                dot={data.length === 1}
                                isAnimationActive={false}
                            />
                        ) : (
                            <Bar
                                key={key}
                                dataKey={key}
                                name={label}
                                stackId='metrics'
                                fill={palette[color].main}
                                isAnimationActive={false}
                            />
                        )
                    )}
                </Chart>
            </ResponsiveContainer>
        </Box>
    )
}
Trend.propTypes = {
    title: PropTypes.string.isRequired,
    data: PropTypes.array.isRequired,
    series: PropTypes.array.isRequired,
    format: PropTypes.func,
    axisFormat: PropTypes.func,
    line: PropTypes.bool,
    hourly: PropTypes.bool
}

export function Rankings({ rows, empty = 'No activity in this period.' }) {
    const ordered = [...rows].sort((a, b) => b.count - a.count)
    const total = ordered.reduce((sum, { count }) => sum + count, 0)
    const visible = ordered.slice(0, 10)
    if (!total) return <Empty>{empty}</Empty>
    return (
        <Stack spacing={1.25}>
            {visible.map(({ label, count }) => (
                <Box key={label}>
                    <Stack direction='row' sx={{ justifyContent: 'space-between', gap: 1, mb: 0.4 }}>
                        <Typography sx={{ overflowWrap: 'anywhere' }}>{label}</Typography>
                        <Typography color='text.secondary' sx={{ whiteSpace: 'nowrap' }}>
                            {number(count)}
                        </Typography>
                    </Stack>
                    <LinearProgress
                        aria-label={label + ' share'}
                        variant='determinate'
                        value={(100 * count) / total}
                        sx={{ height: 5, borderRadius: 2 }}
                    />
                </Box>
            ))}
            {ordered.length > visible.length && (
                <Typography variant='caption' color='text.secondary'>
                    Showing the 10 most frequent of {number(ordered.length)}.
                </Typography>
            )}
        </Stack>
    )
}
Rankings.propTypes = { rows: PropTypes.array.isRequired, empty: PropTypes.string }

export function DetailTable({ label, columns, rows, empty = 'No activity in this period.' }) {
    if (!rows.length) return <Empty>{empty}</Empty>
    return (
        <TableContainer
            tabIndex={0}
            aria-label={label}
            sx={{ maxHeight: 455, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}
        >
            <Table size='small' aria-label={label} stickyHeader>
                <TableHead>
                    <TableRow>
                        {columns.map(({ name, align }) => (
                            <TableCell key={name} align={align} sx={{ whiteSpace: 'nowrap' }}>
                                {name}
                            </TableCell>
                        ))}
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map(({ id, cells }) => (
                        <TableRow hover key={id}>
                            {cells.map((cell, index) => (
                                <TableCell
                                    key={columns[index].name}
                                    align={columns[index].align}
                                    sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}
                                >
                                    {cell}
                                </TableCell>
                            ))}
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </TableContainer>
    )
}
DetailTable.propTypes = {
    label: PropTypes.string.isRequired,
    columns: PropTypes.array.isRequired,
    rows: PropTypes.array.isRequired,
    empty: PropTypes.string
}

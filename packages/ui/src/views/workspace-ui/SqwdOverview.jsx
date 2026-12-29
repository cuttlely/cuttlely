import PropTypes from 'prop-types'
import { Link } from 'react-router-dom'
import { ToolGrid } from './WorkspaceTools'
import { groupTools } from './toolGroups'
import { Box, Button, Chip, Paper, Typography } from '@mui/material'
import { alpha, getLuminance } from '@mui/material/styles'
import {
    IconActivity,
    IconAlertCircle,
    IconCircleCheck,
    IconCpu,
    IconDatabase,
    IconGauge,
    IconInfoCircle,
    IconRefresh,
    IconServer,
    IconStack,
    IconUsers
} from '@tabler/icons-react'

const dark = (theme) => getLuminance(theme.palette.background.paper) < 0.4
const accent = {
    success: ['#0a6846', '#5be4ac'],
    error: ['#b12736', '#ff929b'],
    warning: ['#8b5004', '#ffcb74'],
    info: ['#1559a3', '#85c9ff']
}
const checks = [
    ['Service readiness', IconActivity],
    ['Chromata runtime', IconCpu],
    ['Application database', IconDatabase],
    ['Analyst service', IconServer]
]
export function statusOf(value) {
    if (/^(up|ready|healthy)$/i.test(value)) return 'success'
    if (/^(down|failed|error|unavailable|unhealthy)$/i.test(value)) return 'error'
    if (/^(degraded|starting|warning)$/i.test(value)) return 'warning'
    return 'info'
}
const analystReports = {
    ready: {
        value: 'Tool seen',
        help: "An agent team's tool bridge has previously reported a database query tool. This is the last report, not a live test: ask a data question in an agent team to confirm."
    },
    missing: {
        value: 'No tool seen',
        help: 'The last tool list an agent team reported had no database query tool. If a chat says the analyst tool is unavailable, restart Cuttlely and ask again.',
        action: { label: 'Open agent teams', to: '/harnesses' }
    },
    unknown: {
        value: 'No signal yet',
        help: 'Nothing has reported here yet. That is normal on a new install, and it stays this way on servers where agent teams reach the analyst directly. It does not mean something is broken. To check, ask a data question in an agent team.',
        action: { label: 'Open agent teams', to: '/harnesses' }
    }
}

function Status({ label, icon: Icon, value, checking, help, action }) {
    const display = checking ? 'Checking…' : !value || value === 'unknown' ? 'Unknown' : value
    const tone = statusOf(display)
    const Mark = tone === 'success' ? IconCircleCheck : tone === 'info' ? IconInfoCircle : IconAlertCircle
    return (
        <Box
            component='div'
            sx={(theme) => ({
                p: { xs: 1.5, sm: 2 },
                minWidth: 0,
                borderRadius: 2.5,
                bgcolor: alpha(theme.palette[tone].main, 0.065),
                border: '1px solid',
                borderColor: alpha(theme.palette[tone].main, 0.24)
            })}
        >
            <Typography
                component='dt'
                variant='body2'
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    fontWeight: 500,
                    minHeight: { xs: 40, sm: 22 },
                    '& svg': { flexShrink: 0 }
                }}
            >
                <Icon size={18} aria-hidden='true' />
                {label}
            </Typography>
            <Box component='dd' sx={{ m: 0 }}>
                <Typography
                    component='div'
                    sx={(t) => ({
                        m: 0,
                        mt: 1.5,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.8,
                        fontSize: { xs: 16, sm: 19 },
                        fontWeight: 650,
                        overflowWrap: 'anywhere',
                        textTransform: help ? 'none' : 'capitalize',
                        color: accent[tone][dark(t) ? 1 : 0]
                    })}
                >
                    <Mark size={21} aria-hidden='true' />
                    {display}
                </Typography>
                {help && (
                    <Typography variant='caption' color='text.secondary' component='p' sx={{ mt: 1 }}>
                        {help}
                    </Typography>
                )}
                {action && (
                    <Button component={Link} to={action.to} size='small' sx={{ mt: 1 }}>
                        {action.label}
                    </Button>
                )}
            </Box>
        </Box>
    )
}
Status.propTypes = {
    label: PropTypes.string.isRequired,
    icon: PropTypes.elementType.isRequired,
    value: PropTypes.string,
    checking: PropTypes.bool,
    help: PropTypes.string,
    action: PropTypes.shape({ label: PropTypes.string.isRequired, to: PropTypes.string.isRequired })
}

export default function SqwdOverview({ health, installation, operator, tools, onCheck }) {
    const settings = [
        ['Installation runtime', operator.install, IconServer],
        ['Storage backend', operator.STORAGE_TYPE, IconDatabase],
        ['Active chat and agent team runs', operator.active, IconActivity],
        ['Harness queue configuration', operator.CUTTLELY_HARNESS_QUEUE, IconStack],
        ['Configured harness workers', operator.CUTTLELY_HARNESS_WORKERS, IconUsers],
        ['Configured worker concurrency', operator.CUTTLELY_HARNESS_WORKER_CONCURRENCY, IconGauge]
    ].filter(([, v]) => typeof v === 'number' || (typeof v === 'string' && v.trim()))
    const panel = { p: { xs: 2, sm: 2.5 }, borderRadius: 3, minWidth: 0 }
    const heading = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', mb: 2 }
    const values = Object.fromEntries(health || [])
    return (
        <Box sx={{ display: 'grid', gap: 2 }}>
            <Paper component='section' variant='outlined' sx={panel}>
                <Box sx={heading}>
                    <Typography component='h2' variant='h4'>
                        Service status
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                        <Chip size='small' variant='outlined' label={installation} />
                        <Button size='small' disabled={!health} onClick={onCheck} startIcon={<IconRefresh size={16} />}>
                            {health ? 'Check again' : 'Checking…'}
                        </Button>
                    </Box>
                </Box>
                <Box
                    component='dl'
                    aria-live='polite'
                    aria-busy={!health}
                    sx={{
                        m: 0,
                        display: 'grid',
                        gap: 1.5,
                        gridTemplateColumns: {
                            xs: 'repeat(auto-fit,minmax(min(100%,138px),1fr))',
                            sm: 'repeat(2,minmax(0,1fr))',
                            lg: 'repeat(4,minmax(0,1fr))'
                        }
                    }}
                >
                    {checks.map(([label, Icon]) => (
                        <Status
                            key={label}
                            label={label}
                            icon={Icon}
                            value={values[label]}
                            {...(label === 'Analyst service' && health ? analystReports[values[label]] || analystReports.unknown : {})}
                            checking={!health}
                        />
                    ))}
                </Box>
            </Paper>
            <Box
                sx={{
                    display: 'grid',
                    gap: 2,
                    gridTemplateColumns:
                        settings.length && tools.length ? { xs: '1fr', lg: 'minmax(0, 4fr) minmax(0, 6fr)' } : 'minmax(0,1fr)'
                }}
            >
                {!!settings.length && (
                    <Paper component='section' variant='outlined' sx={panel}>
                        <Typography component='h2' variant='h4' sx={{ mb: 1.5 }}>
                            Installation
                        </Typography>
                        <Box component='dl' sx={{ m: 0 }}>
                            {settings.map(([label, value, Icon]) => (
                                <Box
                                    key={label}
                                    sx={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 2,
                                        py: 1.8,
                                        '& + &': { borderTop: 1, borderColor: 'divider' }
                                    }}
                                >
                                    <Typography
                                        component='dt'
                                        sx={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 1.25,
                                            '& svg': { flexShrink: 0, color: 'text.secondary' }
                                        }}
                                    >
                                        <Icon size={17} aria-hidden='true' />
                                        {label}
                                    </Typography>
                                    <Typography
                                        component='dd'
                                        sx={{ m: 0, fontWeight: 600, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}
                                    >
                                        {value}
                                    </Typography>
                                </Box>
                            ))}
                        </Box>
                    </Paper>
                )}
                {!!tools.length && (
                    <Paper
                        component='nav'
                        aria-label='SQWD tools'
                        variant='outlined'
                        sx={{ ...panel, display: 'flex', flexDirection: 'column' }}
                    >
                        <Typography component='h2' variant='h4' sx={{ mb: 2 }}>
                            Tools
                        </Typography>
                        <ToolGrid tools={groupTools('sqwd', tools).flatMap(({ items }) => items)} accent='#6146c6' />
                    </Paper>
                )}
            </Box>
        </Box>
    )
}
SqwdOverview.propTypes = {
    health: PropTypes.array,
    installation: PropTypes.string.isRequired,
    operator: PropTypes.object.isRequired,
    tools: PropTypes.array.isRequired,
    onCheck: PropTypes.func.isRequired
}

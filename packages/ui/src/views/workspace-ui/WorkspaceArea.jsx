import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, List, ListItemButton, ListItemText, Stack, Typography } from '@mui/material'
import { IconArrowUpRight, IconLayoutDashboard } from '@tabler/icons-react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import client from '@/api/client'
import harnesses from '@/api/harnesses'
import serverSettings from '@/api/serverSettings'
import { useAuth } from '@/hooks/useAuth'
import { useConfig } from '@/store/context/ConfigContext'
import { useWorkspaceUi, WorkspaceUiPreference } from './preference'
import { classicFallback, teamRunPath } from './navigation'
import { AreaHeading, useWorkspaceNavigation } from './WorkspaceNavigation'
import { WorkspacePanel } from './WorkspaceHome'
import WorkspaceRun from './WorkspaceRun'

function ToolLinks({ tools }) {
    return (
        <List disablePadding>
            {tools.map((tool) => (
                <ListItemButton key={tool.id} component={Link} to={tool.url} sx={{ borderRadius: 2 }}>
                    <ListItemText primary={tool.title} secondary={tool.isBeta ? 'Experimental BETA' : undefined} />
                </ListItemButton>
            ))}
        </List>
    )
}
ToolLinks.propTypes = { tools: PropTypes.array.isRequired }

function TeamList({ area }) {
    const [teams, setTeams] = useState(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        let active = true
        harnesses.listHarnesses().then(
            ({ data }) => {
                if (active) setTeams(data.filter((team) => !team.orphaned && !team.incomplete))
            },
            () => {
                if (active) setFailed(true)
            }
        )
        return () => {
            active = false
        }
    }, [])
    const grasp = area === 'grasp'
    return (
        <WorkspacePanel title={grasp ? 'Analyst' : 'Agent team runs'}>
            {failed && <Alert severity='error'>Agent teams are unavailable.</Alert>}
            {teams === null && !failed && <Typography role='status'>Loading agent teams…</Typography>}
            {teams?.length === 0 && <Typography color='text.secondary'>No runnable agent teams in this workspace.</Typography>}
            <List disablePadding>
                {teams?.map((team) => (
                    <ListItemButton key={team.name} component={Link} to={teamRunPath(team.name, undefined, area)} sx={{ borderRadius: 2 }}>
                        <ListItemText primary={team.name} secondary={grasp ? 'Analyst results' : 'Run history'} />
                    </ListItemButton>
                ))}
            </List>
        </WorkspacePanel>
    )
}
TeamList.propTypes = { area: PropTypes.string.isRequired }

function Installation() {
    const { isCloud, isEnterpriseLicensed } = useConfig()
    const { hasPermission } = useAuth()
    const canSeeServerSettings = hasPermission('server:owner')
    const [health, setHealth] = useState(null)
    const [operator, setOperator] = useState({})
    useEffect(() => {
        const controller = new AbortController()
        client
            .get('/ping', { signal: controller.signal, retry: false, validateStatus: (status) => status === 200 || status === 503 })
            .then(({ status, headers }) => {
                setHealth([
                    ['Service readiness', status === 200 ? 'Ready' : 'Unavailable'],
                    ['Chromata runtime', headers['x-cuttlely-hermes']],
                    ['Application database', headers['x-cuttlely-database']],
                    ['Analyst service', headers['x-cuttlely-analyst']]
                ])
            })
            .catch(() => {
                if (!controller.signal.aborted) setHealth([['Service readiness', 'Unavailable']])
            })
        return () => controller.abort()
    }, [])
    useEffect(() => {
        if (!canSeeServerSettings) return
        let active = true
        serverSettings.getSettings().then(
            ({ data }) => {
                if (!active || !data?.instanceOperator) return
                const settings = Object.fromEntries(
                    (data.settings || [])
                        .filter(({ key }) =>
                            [
                                'STORAGE_TYPE',
                                'CUTTLELY_HARNESS_WORKERS',
                                'CUTTLELY_HARNESS_WORKER_CONCURRENCY',
                                'CUTTLELY_HARNESS_QUEUE'
                            ].includes(key)
                        )
                        .map((setting) => [setting.key, setting.running || setting.effective])
                )
                setOperator({ ...settings, install: data.restart?.install, active: data.runs?.inProgress })
            },
            () => undefined
        )
        return () => {
            active = false
        }
    }, [canSeeServerSettings])
    const installation = isCloud ? 'Cloud' : isEnterpriseLicensed ? 'Self-hosted Enterprise' : 'Self-hosted'
    return (
        <WorkspacePanel title='Installation'>
            <Stack direction='row' sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
                <Chip label={installation} color='primary' variant='outlined' />
            </Stack>
            {health === null && <Typography role='status'>Checking service readiness…</Typography>}
            <Box component='dl' sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 1.5 }}>
                {health?.map(([label, value]) => (
                    <Box key={label} sx={{ display: 'contents' }}>
                        <Typography component='dt'>{label}</Typography>
                        <Typography component='dd' sx={{ m: 0, textTransform: 'capitalize' }}>
                            {value === 'unknown' || !value ? 'Unavailable' : value}
                        </Typography>
                    </Box>
                ))}
                {canSeeServerSettings &&
                    Object.entries({
                        'Installation runtime': operator.install,
                        'Active chat and agent team runs': typeof operator.active === 'number' ? String(operator.active) : undefined,
                        'Harness queue configuration': operator.CUTTLELY_HARNESS_QUEUE,
                        'Configured harness workers': operator.CUTTLELY_HARNESS_WORKERS,
                        'Configured worker concurrency': operator.CUTTLELY_HARNESS_WORKER_CONCURRENCY,
                        'Storage backend': operator.STORAGE_TYPE
                    })
                        .filter(([, value]) => typeof value === 'string' && value.trim())
                        .map(([label, value]) => (
                            <Box key={label} sx={{ display: 'contents' }}>
                                <Typography component='dt'>{label}</Typography>
                                <Typography component='dd' sx={{ m: 0 }}>
                                    {value}
                                </Typography>
                            </Box>
                        ))}
                <Typography component='dt'>Live worker and queue metrics</Typography>
                <Typography component='dd' sx={{ m: 0 }}>
                    Unavailable
                </Typography>
            </Box>
        </WorkspacePanel>
    )
}

export function WorkspaceSettings() {
    const { enabled } = useWorkspaceUi()
    const { settings } = useWorkspaceNavigation()
    if (!enabled) return <Navigate to='/settings/appearance' replace />
    return (
        <Box sx={{ maxWidth: 920, mx: 'auto' }}>
            <Typography component='h1' variant='h2' sx={{ mb: 2 }}>
                Settings
            </Typography>
            <Stack spacing={2}>
                <WorkspacePanel title='Appearance'>
                    <WorkspaceUiPreference />
                </WorkspacePanel>
                {settings.length > 1 && (
                    <WorkspacePanel title='Workspace administration'>
                        <ToolLinks tools={settings.filter((tool) => tool.id !== 'appearance')} />
                    </WorkspacePanel>
                )}
            </Stack>
        </Box>
    )
}

export default function WorkspaceArea() {
    const { area: slug, name, canvasId } = useParams()
    const [query] = useSearchParams()
    const { enabled } = useWorkspaceUi()
    const navigation = useWorkspaceNavigation()
    const workspace = useSelector((state) => state.auth.user?.activeWorkspaceId)
    const area = navigation.areas.find((item) => item.slug === slug)
    const runId = query.get('run')
    if (!enabled) {
        const fallback =
            canvasId && navigation.allowed({ permission: 'chatflows:view' })
                ? `/harnesscanvas/${encodeURIComponent(canvasId)}`
                : classicFallback(slug, name, runId, navigation.allowed)
        return <Navigate to={fallback} replace />
    }
    if (!area) return <Navigate to='/workspace/home' replace />
    const canOpenTeams = navigation.allowed({ permission: 'chatflows:view' })
    if ((name || canvasId) && !canOpenTeams) return <Navigate to='/unauthorized' replace />
    const teams = ['chromata', 'grasp'].includes(slug) && canOpenTeams
    const tools = area.tools.filter((tool) => tool.url !== area.path)
    const dashboardTool = slug === 'grasp' && tools.find((tool) => tool.id === 'dashflows')
    const otherTools = tools.filter((tool) => tool !== dashboardTool)
    return (
        <Box sx={{ maxWidth: 1400, mx: 'auto', px: { xs: 0, sm: 1 }, py: 1 }}>
            <AreaHeading area={area}>{name || area.title}</AreaHeading>
            {name || canvasId ? (
                <WorkspaceRun key={`${workspace}:${slug}:${name || canvasId}`} area={slug} name={name} canvasId={canvasId} runId={runId} />
            ) : (
                <Stack spacing={2}>
                    {dashboardTool && (
                        <WorkspacePanel title='Dashflows'>
                            <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={2}>
                                <IconLayoutDashboard size={32} aria-hidden='true' />
                                <Typography variant='body2' color='text.secondary' sx={{ flexGrow: 1 }}>
                                    Explore team dashboards and inspect the records behind each chart.
                                </Typography>
                                <Button component={Link} to={dashboardTool.url} variant='outlined' endIcon={<IconArrowUpRight size={16} />}>
                                    Open Dashflows
                                </Button>
                            </Stack>
                        </WorkspacePanel>
                    )}
                    {teams && <TeamList key={workspace} area={slug} />}
                    {slug === 'sqwd' && <Installation />}
                    {otherTools.length > 0 && (
                        <WorkspacePanel title='Tools'>
                            <ToolLinks tools={otherTools} />
                        </WorkspacePanel>
                    )}
                    {slug === 'anchor' && canOpenTeams && (
                        <Button component={Link} to='/workspace/chromata' sx={{ alignSelf: 'flex-start' }}>
                            Find evidence for a team run
                        </Button>
                    )}
                </Stack>
            )}
        </Box>
    )
}

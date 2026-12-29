import { useEffect, useState } from 'react'
import { Alert, Box, Button, List, ListItemButton, ListItemText, TextField, Stack, Typography } from '@mui/material'
import { IconChevronRight, IconChartBar, IconHistory } from '@tabler/icons-react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import client from '@/api/client'
import { formatListDateTime } from '@/utils/formatDate'
import harnesses from '@/api/harnesses'
import serverSettings from '@/api/serverSettings'
import { useAuth } from '@/hooks/useAuth'
import { useConfig } from '@/store/context/ConfigContext'
import { useWorkspaceUi, WorkspaceUiPreference } from './preference'
import { classicFallback, home, teamRunPath } from './navigation'
import { AreaHeading, useWorkspaceNavigation } from './WorkspaceNavigation'
import { WorkspacePanel } from './WorkspaceHome'
import SqwdOverview from './SqwdOverview'
import WorkspaceRun from './WorkspaceRun'

import { mutedText } from './accent'
import WorkspaceTools from './WorkspaceTools'

function TeamList({ area }) {
    const { hasPermission } = useAuth()
    const [search, setSearch] = useState('')
    const [teams, setTeams] = useState(null)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        let active = true
        harnesses.listHarnesses().then(
            ({ data }) => {
                if (active) setTeams(data)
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
    const Icon = grasp ? IconChartBar : IconHistory
    const runnable = teams?.filter((team) => !team.orphaned && !team.incomplete)
    const unfinished = teams?.filter((team) => team.incomplete && team.chatflowId) || []
    const matches = runnable?.filter((team) => team.name.toLowerCase().includes(search.trim().toLowerCase()))
    return (
        <WorkspacePanel title={grasp ? 'Analyst results by team' : 'Agent team runs'}>
            {failed && <Alert severity='error'>Agent teams are unavailable.</Alert>}
            {teams === null && !failed && <Typography role='status'>Loading agent teams…</Typography>}
            {runnable?.length === 0 && (
                <Stack role='status' spacing={1.5}>
                    <Typography variant='h4'>{unfinished.length ? 'No agent team is ready to run yet' : 'No agent teams yet'}</Typography>
                    <Typography sx={{ color: mutedText }}>
                        {unfinished.length
                            ? `${unfinished.length} ${
                                  unfinished.length === 1 ? 'team still needs' : 'teams still need'
                              } setup. Open one, finish it, then save and publish.`
                            : grasp
                            ? 'Analyst results appear here after an agent team answers a data question.'
                            : 'Runs appear here after an agent team handles a request.'}
                    </Typography>
                    <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 1 }}>
                        {unfinished.length
                            ? unfinished.map((team) => (
                                  <Button
                                      key={team.chatflowId}
                                      component={Link}
                                      to={`/harnesscanvas/${encodeURIComponent(team.chatflowId)}`}
                                      variant='outlined'
                                  >
                                      Finish {team.name}
                                  </Button>
                              ))
                            : hasPermission('chatflows:create') && (
                                  <Button component={Link} to='/harnesscanvas' variant='contained'>
                                      Create an agent team
                                  </Button>
                              )}
                        <Button component={Link} to='/harnesses'>
                            See all agent teams
                        </Button>
                    </Stack>
                </Stack>
            )}
            {runnable?.length > 6 && (
                <TextField
                    type='search'
                    label='Find an agent team'
                    fullWidth
                    size='small'
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    sx={{ mb: 1.5 }}
                />
            )}
            {runnable?.length > 0 && !matches.length && <Typography role='status'>No teams match this search.</Typography>}
            <List disablePadding sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,265px),1fr))', gap: 1 }}>
                {matches?.map((team) => (
                    <ListItemButton
                        key={team.name}
                        component={Link}
                        to={teamRunPath(team.name, undefined, area)}
                        sx={{
                            borderRadius: 2,
                            bgcolor: 'action.hover',
                            gap: 1.4,
                            py: 1,
                            '&.Mui-focusVisible, &:hover': { outline: '1px solid currentColor' }
                        }}
                    >
                        <Icon size={20} style={{ flexShrink: 0 }} aria-hidden='true' />
                        <ListItemText
                            secondaryTypographyProps={{ sx: { color: mutedText } }}
                            primaryTypographyProps={{ fontWeight: 600 }}
                            sx={{ overflowWrap: 'anywhere' }}
                            primary={team.name}
                            secondary={formatListDateTime(team.updatedAt) && 'Team updated ' + formatListDateTime(team.updatedAt)}
                        />
                        <IconChevronRight size={17} aria-hidden='true' style={{ opacity: 0.65, flexShrink: 0 }} />
                    </ListItemButton>
                ))}
            </List>
        </WorkspacePanel>
    )
}
TeamList.propTypes = { area: PropTypes.string.isRequired }

function Installation({ tools }) {
    const [attempt, recheck] = useState(0)
    const { isCloud, isEnterpriseLicensed } = useConfig()
    const { hasPermission } = useAuth()
    const canSeeServerSettings = hasPermission('server:owner')
    const [health, setHealth] = useState(null)
    const [operator, setOperator] = useState({})
    useEffect(() => {
        const controller = new AbortController()
        setHealth(null)
        client
            .get('/ping', {
                signal: controller.signal,
                timeout: 15000,
                retry: false,
                validateStatus: (status) => status === 200 || status === 503
            })
            .then(({ status, headers }) => {
                if (controller.signal.aborted) return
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
    }, [attempt])
    useEffect(() => {
        if (!canSeeServerSettings) {
            setOperator({})
            return
        }
        let active = true
        serverSettings.getSettings().then(
            ({ data }) => {
                if (!active) return
                if (!data?.instanceOperator) {
                    setOperator({})
                    return
                }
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
            () => {
                if (active) setOperator({})
            }
        )
        return () => {
            active = false
        }
    }, [canSeeServerSettings, attempt])
    const installation = isCloud ? 'Cloud' : isEnterpriseLicensed ? 'Self-hosted Enterprise' : 'Self-hosted'
    return (
        <SqwdOverview
            installation={installation}
            operator={canSeeServerSettings ? operator : {}}
            health={health}
            tools={tools}
            onCheck={() => recheck((n) => n + 1)}
        />
    )
}
Installation.propTypes = { tools: PropTypes.array.isRequired }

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
                    <WorkspaceTools slug='settings' accent={home.accent} tools={settings.filter((tool) => tool.id !== 'appearance')} />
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
    if (slug === 'anchor' && canOpenTeams) tools.unshift({ id: 'evidence', title: 'Run evidence', url: '/workspace/chromata' })
    return (
        <Box sx={{ maxWidth: 1400, mx: 'auto', px: { xs: 0, sm: 1 }, py: 1 }}>
            <AreaHeading area={area}>{name || area.title}</AreaHeading>
            {name || canvasId ? (
                <WorkspaceRun key={`${workspace}:${slug}:${name || canvasId}`} area={slug} name={name} canvasId={canvasId} runId={runId} />
            ) : (
                <Stack spacing={2}>
                    {slug === 'sqwd' ? (
                        <Installation key={workspace} tools={tools} />
                    ) : (
                        <WorkspaceTools slug={slug} tools={tools} accent={area.accent} />
                    )}
                    {teams && <TeamList key={workspace} area={slug} />}
                </Stack>
            )}
        </Box>
    )
}

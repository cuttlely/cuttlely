import { Box, Button, List, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import { formatListDateTime } from '@/utils/formatDate'
import { areas, creation, home } from './navigation'
import { accentText, AreaHeading, BrandIcon, useWorkspaceNavigation } from './WorkspaceNavigation'
import { useWorkspaceObjects } from './objects'

const mapPositions = {
    studio: [85, 52],
    chromata: [200, 112],
    anchor: [315, 52],
    grasp: [85, 180],
    sqwd: [315, 180]
}

export function WorkspacePanel({ title, children }) {
    return (
        <Paper component='section' variant='outlined' sx={{ p: { xs: 2, sm: 2.5 }, minWidth: 0, borderRadius: 3 }}>
            <Typography component='h2' variant='h4' sx={{ mb: 1.5 }}>
                {title}
            </Typography>
            {children}
        </Paper>
    )
}

WorkspacePanel.propTypes = { title: PropTypes.string.isRequired, children: PropTypes.node }

function PlatformMap({ available }) {
    const center = available.find((area) => area.slug === 'chromata')
    return (
        <Box>
            <Box
                component='svg'
                viewBox='0 0 400 220'
                aria-hidden='true'
                sx={{
                    position: 'absolute',
                    width: '100%',
                    height: '100%',
                    inset: 0,
                    color: 'divider',
                    display: { xs: 'none', sm: 'block' }
                }}
            >
                {center &&
                    available
                        .filter((area) => area !== center)
                        .map((area) => (
                            <line
                                key={area.slug}
                                x1={200}
                                y1={112}
                                x2={mapPositions[area.slug][0]}
                                y2={mapPositions[area.slug][1]}
                                stroke='currentColor'
                                strokeWidth='2'
                                vectorEffect='non-scaling-stroke'
                            />
                        ))}
            </Box>
            {available.map((area) => {
                const [x, y] = mapPositions[area.slug]
                return (
                    <Button
                        key={area.slug}
                        component={Link}
                        to={area.path}
                        startIcon={<BrandIcon area={area} size={19} />}
                        sx={(theme) => ({
                            position: { xs: 'relative', sm: 'absolute' },
                            left: { sm: `${x / 4}%` },
                            top: { sm: `${y / 2.2}%` },
                            transform: { sm: 'translate(-50%, -50%)' },
                            color: accentText(theme, area.accent),
                            bgcolor: theme.palette.background.paper,
                            border: '1px solid',
                            borderColor: alpha(area.accent, 0.55),
                            borderRadius: 2,
                            minWidth: 104,
                            minHeight: 42,
                            m: { xs: 0.4, sm: 0 },
                            '&:hover': { bgcolor: theme.palette.background.paper, borderColor: area.accent },
                            '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: 2 }
                        })}
                    >
                        <Box sx={{ textAlign: 'left' }}>
                            {area.title}
                            <Typography component='span' variant='caption' sx={{ display: 'block', color: 'text.secondary' }}>
                                {area.action}
                            </Typography>
                        </Box>
                    </Button>
                )
            })}
        </Box>
    )
}

PlatformMap.propTypes = { available: PropTypes.array.isRequired }

export default function WorkspaceHome() {
    const user = useSelector((state) => state.auth.user)
    const workspaceName =
        user?.assignedWorkspaces?.find((workspace) => workspace.id === user.activeWorkspaceId)?.name ||
        user?.activeWorkspace?.name ||
        'Workspace'
    const navigation = useWorkspaceNavigation()
    const { rows, loading, partial } = useWorkspaceObjects(true, true)
    const work = rows.filter((row) => !row.kind.startsWith('Run ·')).slice(0, 3)
    const create = creation.filter(navigation.allowed)
    return (
        <Box sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 1, sm: 2 }, py: { xs: 1, sm: 2 } }}>
            <AreaHeading area={home}>{workspaceName}</AreaHeading>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' } }}>
                <Box sx={{ display: 'grid', gap: 2 }}>
                    <WorkspacePanel title='Continue working'>
                        <List disablePadding>
                            {work.map((row) => (
                                <ListItemButton component={Link} to={row.path} key={row.path} sx={{ borderRadius: 2 }}>
                                    <ListItemText primary={row.name} secondary={row.kind} />
                                </ListItemButton>
                            ))}
                        </List>
                        {work.length === 0 && (
                            <Typography role='status' color='text.secondary'>
                                {loading ? 'Loading workspace…' : partial ? 'Recent work is unavailable.' : 'No saved work yet.'}
                            </Typography>
                        )}
                    </WorkspacePanel>
                    <WorkspacePanel title='New'>
                        <Stack direction='row' sx={{ gap: 1, flexWrap: 'wrap' }}>
                            {create.map((item) => (
                                <Button key={item.url} component={Link} to={item.url} variant='outlined'>
                                    {item.title}
                                </Button>
                            ))}
                        </Stack>
                        {create.length === 0 && <Typography color='text.secondary'>Creation is unavailable for this role.</Typography>}
                    </WorkspacePanel>
                </Box>
                <Box sx={{ gridColumn: { lg: '1 / -1' }, gridRow: { lg: 2 } }}>
                    <WorkspacePanel title='Recent activity'>
                        <List disablePadding>
                            {rows.slice(0, 5).map((row) => (
                                <ListItemButton component={Link} to={row.path} key={row.path} sx={{ borderRadius: 2 }}>
                                    <ListItemText
                                        primary={row.name}
                                        secondary={[row.kind, formatListDateTime(row.date)].filter(Boolean).join(' · ')}
                                    />
                                </ListItemButton>
                            ))}
                        </List>
                        {rows.length === 0 && (
                            <Typography role='status' color='text.secondary'>
                                {loading ? 'Loading activity…' : partial ? 'Activity is unavailable.' : 'No recent activity.'}
                            </Typography>
                        )}
                    </WorkspacePanel>
                </Box>
                {navigation.areas.length > 0 && (
                    <Box sx={{ display: 'grid' }}>
                        <WorkspacePanel title='Platform'>
                            <Box sx={{ position: 'relative', width: '100%', maxWidth: 550, mx: 'auto', aspectRatio: { sm: '400 / 220' } }}>
                                <PlatformMap available={areas.filter((area) => navigation.areas.some((item) => item.slug === area.slug))} />
                            </Box>
                            <Typography variant='body2' color='text.secondary' sx={{ mt: 1 }}>
                                {home.tagline}
                            </Typography>
                        </WorkspacePanel>
                    </Box>
                )}
            </Box>
        </Box>
    )
}

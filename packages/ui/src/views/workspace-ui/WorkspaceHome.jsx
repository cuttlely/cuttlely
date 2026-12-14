import { Box, Button, List, ListItemButton, ListItemText, Paper, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import {
    IconArrowUpRight,
    IconChevronRight,
    IconClock,
    IconDatabaseImport,
    IconHierarchy,
    IconMessage,
    IconUsersGroup
} from '@tabler/icons-react'
import { Link } from 'react-router-dom'
import { useSelector } from 'react-redux'
import PropTypes from 'prop-types'
import { formatListDateTime } from '@/utils/formatDate'
import mascot from '@/assets/images/brand/cuttlely-mascot-wink.webp'
import { creation, home } from './navigation'
import { accentText, mutedText } from './accent'
import { BrandIcon, useWorkspaceNavigation } from './WorkspaceNavigation'
import { useWorkspaceObjects } from './objects'

const createIcons = { 'Agent team': IconUsersGroup, Chatflow: IconMessage, Agentflow: IconHierarchy, 'ETL pipeline': IconDatabaseImport }
const descriptions = {
    studio: 'Build agents and flows',
    chromata: 'Trace executions',
    anchor: 'Evaluate answers',
    grasp: 'Explore data and dashboards',
    sqwd: 'Monitor services'
}
export function WorkspacePanel({ title, children }) {
    return (
        <Paper component='section' variant='outlined' sx={{ p: { xs: 2, sm: 2.5 }, minWidth: 0, borderRadius: 3 }}>
            <Typography component='h2' variant='h4' sx={{ mb: 1.5, overflowWrap: 'anywhere' }}>
                {title}
            </Typography>
            {children}
        </Paper>
    )
}
WorkspacePanel.propTypes = { title: PropTypes.string.isRequired, children: PropTypes.node }

function Welcome({ name, create }) {
    return (
        <Box
            sx={{
                position: 'relative',
                isolation: 'isolate',
                overflow: 'hidden',
                borderRadius: 3.5,
                color: '#fff',
                background:
                    'radial-gradient(ellipse at 83% 95%, #633ed0 0%, transparent 49%), linear-gradient(120deg, #171430 12%, #29205a 66%, #193a72)',
                p: { xs: 2.5, sm: 3.5 },
                pr: { sm: '28%' }
            }}
        >
            <Box
                component='svg'
                viewBox='0 0 600 200'
                preserveAspectRatio='none'
                aria-hidden='true'
                sx={{
                    position: 'absolute',
                    insetBlock: 0,
                    right: 0,
                    width: { xs: '70%', sm: '55%' },
                    height: '100%',
                    zIndex: -1,
                    opacity: { xs: 0.35, sm: 1 }
                }}
            >
                {Array.from({ length: 21 }, (_, i) => (
                    <path
                        key={i}
                        d={`M0 ${217 + i * 4} C 190 ${197 - i * 7} 232 ${-40 + i * 13} 403 ${74 + i * 6} S 538 ${97 - i * 8} 635 ${
                            -4 + i * 5
                        }`}
                        stroke={i % 5 === 0 ? '#a4ecff' : '#ab9fff'}
                        fill='none'
                        strokeWidth='1'
                        opacity={i % 5 === 0 ? 0.5 : 0.24}
                    />
                ))}
            </Box>
            <Box
                component='img'
                alt=''
                src={mascot}
                sx={{
                    position: 'absolute',
                    right: { xs: 12, sm: '4%' },
                    top: { xs: 10, sm: '50%' },
                    transform: { sm: 'translateY(-50%) rotate(6deg)' },
                    width: { xs: 65, sm: '22%' },
                    maxWidth: 190,
                    maxHeight: '95%',
                    objectFit: 'contain',
                    zIndex: -1
                }}
            />
            <Typography sx={{ color: '#c7baff', fontWeight: 650, letterSpacing: '0.14em', fontSize: 11.5, textTransform: 'uppercase' }}>
                Workspace
            </Typography>
            <Typography
                component='h1'
                sx={{
                    fontSize: { xs: 27, sm: 35 },
                    color: 'inherit',
                    letterSpacing: '-0.035em',
                    fontWeight: 700,
                    mt: 0.55,
                    pr: { xs: 6, sm: 0 },
                    overflowWrap: 'anywhere',
                    lineHeight: 1.15
                }}
            >
                {name}
            </Typography>
            {!!create.length && (
                <Box component='nav' aria-label='New' sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2.75 }}>
                    {create.map(({ title, url }) => {
                        const Icon = createIcons[title]
                        return (
                            <Button
                                key={url}
                                component={Link}
                                to={url}
                                startIcon={<Icon size={17} />}
                                sx={{
                                    minHeight: 40,
                                    textTransform: 'none',
                                    borderRadius: 1.75,
                                    border: 1,
                                    borderColor: '#ffffff50',
                                    bgcolor: '#ffffff10',
                                    color: '#fff',
                                    '&:hover,&.Mui-focusVisible': { bgcolor: '#ffffff25', borderColor: '#fff' },
                                    '&.Mui-focusVisible': { outline: '2px solid white', outlineOffset: 2 }
                                }}
                            >
                                New {title === 'ETL pipeline' ? title : title.toLowerCase()}
                            </Button>
                        )
                    })}
                </Box>
            )}
        </Box>
    )
}
Welcome.propTypes = { name: PropTypes.string.isRequired, create: PropTypes.array.isRequired }

function Activity({ items, empty }) {
    if (!items.length)
        return (
            <Typography role='status' sx={{ color: mutedText }}>
                {empty}
            </Typography>
        )
    return (
        <List disablePadding>
            {items.map((row) => {
                const Icon = createIcons[row.kind] || IconClock
                return (
                    <ListItemButton
                        key={row.path}
                        component={Link}
                        to={row.path}
                        sx={{ gap: 1.5, borderRadius: 1.75, py: 0.8, px: 1, '&.Mui-focusVisible': { outline: '2px solid currentColor' } }}
                    >
                        <Box
                            sx={(t) => ({
                                display: 'inline-flex',
                                p: 1,
                                borderRadius: 2,
                                bgcolor: alpha(home.accent, 0.09),
                                color: accentText(t, home.accent)
                            })}
                        >
                            <Icon size={19} aria-hidden='true' />
                        </Box>
                        <ListItemText
                            sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
                            secondaryTypographyProps={{ sx: { color: mutedText } }}
                            primaryTypographyProps={{ fontWeight: 600 }}
                            primary={row.name}
                            secondary={[row.kind, formatListDateTime(row.date)].filter(Boolean).join(' · ')}
                        />
                        <IconChevronRight size={17} aria-hidden='true' style={{ opacity: 0.6, flexShrink: 0 }} />
                    </ListItemButton>
                )
            })}
        </List>
    )
}
Activity.propTypes = { items: PropTypes.array.isRequired, empty: PropTypes.string.isRequired }

export default function WorkspaceHome() {
    const user = useSelector((state) => state.auth.user)
    const name = user?.assignedWorkspaces?.find((w) => w.id === user.activeWorkspaceId)?.name || user?.activeWorkspace?.name || 'Workspace'
    const navigation = useWorkspaceNavigation()
    const { rows, loading, partial } = useWorkspaceObjects(true, true)
    const work = rows.filter((row) => !row.kind.startsWith('Run ·')).slice(0, 3)
    const activity = rows.filter((row) => !work.includes(row)).slice(0, 5)
    const create = creation.filter(navigation.allowed)
    const empty = loading
        ? 'Loading workspace…'
        : partial
        ? 'Some recent work is unavailable.'
        : create.length
        ? 'Start a new project above. Saved work will appear here.'
        : 'No saved work yet.'
    return (
        <Box
            sx={{ maxWidth: 1400, mx: 'auto', px: { xs: 0, sm: 1 }, py: 1, display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2 }}
        >
            <Welcome name={name} create={create} />
            <Box
                sx={{
                    display: 'grid',
                    gap: 2,
                    alignItems: 'start',
                    gridTemplateColumns: navigation.areas.length
                        ? { xs: 'minmax(0,1fr)', lg: 'minmax(0, 1.45fr) minmax(0,1fr)' }
                        : 'minmax(0,1fr)'
                }}
            >
                <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
                    <WorkspacePanel title='Continue working'>
                        <Activity items={work} empty={empty} />
                    </WorkspacePanel>
                    {!!activity.length && (
                        <WorkspacePanel title='Recent activity'>
                            <Activity items={activity} empty='No recent activity.' />
                        </WorkspacePanel>
                    )}
                </Box>
                {!!navigation.areas.length && (
                    <WorkspacePanel title='Platform'>
                        <List disablePadding>
                            {navigation.areas.map((area) => (
                                <ListItemButton
                                    key={area.slug}
                                    component={Link}
                                    to={area.path}
                                    sx={{
                                        borderRadius: 2,
                                        gap: 1.6,
                                        py: 1,
                                        px: 1,
                                        '&.Mui-focusVisible': { outline: '2px solid currentColor' }
                                    }}
                                >
                                    <Box
                                        sx={(t) => ({
                                            display: 'inline-flex',
                                            p: 1.25,
                                            borderRadius: 2.25,
                                            color: accentText(t, area.accent),
                                            bgcolor: alpha(area.accent, 0.11)
                                        })}
                                    >
                                        <BrandIcon area={area} size={22} />
                                    </Box>
                                    <ListItemText
                                        primary={area.title}
                                        secondaryTypographyProps={{ sx: { color: mutedText } }}
                                        primaryTypographyProps={{ fontWeight: 650 }}
                                        secondary={descriptions[area.slug]}
                                    />
                                    <IconArrowUpRight aria-hidden='true' size={18} style={{ opacity: 0.7, flexShrink: 0 }} />
                                </ListItemButton>
                            ))}
                        </List>
                    </WorkspacePanel>
                )}
            </Box>
        </Box>
    )
}

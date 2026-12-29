import { Box, Button, List, ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { IconHome2, IconSettings } from '@tabler/icons-react'
import { Link, useLocation } from 'react-router-dom'
import PropTypes from 'prop-types'
import { useAuth } from '@/hooks/useAuth'
import { useConfig } from '@/store/context/ConfigContext'
import { accentText, mutedText } from './accent'
import { toolIcon } from './WorkspaceTools'
import { groupTools } from './toolGroups'
import { activeArea, areas, areaSubtitles, help, home, settings, visibleTool } from './navigation'

const focus = { '&.Mui-focusVisible, &:focus-visible': { outline: '2px solid currentColor', outlineOffset: 2 } }

export function BrandIcon({ area, size = 23 }) {
    if (area.slug === 'unite') return <IconHome2 aria-hidden='true' size={size} />
    return (
        <svg
            width={size}
            height={size}
            viewBox='0 0 24 24'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.6'
            strokeLinecap='round'
            strokeLinejoin='round'
            aria-hidden='true'
        >
            {area.icon.paths.map((path) => (
                <path key={path} d={path} />
            ))}
        </svg>
    )
}

BrandIcon.propTypes = { area: PropTypes.object.isRequired, size: PropTypes.number }

export function TemplateAccess({ children }) {
    const { hasPermission } = useAuth()
    return hasPermission('templates:marketplace') ? children : null
}

TemplateAccess.propTypes = { children: PropTypes.node }

export function useWorkspaceNavigation() {
    const auth = useAuth()
    const { config } = useConfig()
    const allowed = (tool) => visibleTool(tool, auth, config)
    return {
        areas: areas.map((area) => ({ ...area, tools: area.tools.filter(allowed) })).filter((area) => area.tools.length),
        settings: settings.filter(allowed),
        allowed
    }
}

export default function WorkspaceNavigation({ onNavigate }) {
    const { pathname } = useLocation()
    const active = activeArea(pathname)
    const navigation = useWorkspaceNavigation()
    const selected = active && navigation.areas.find((area) => area.slug === active.slug)
    const groups = selected
        ? groupTools(
              selected.slug,
              selected.tools.filter((tool) => tool.url !== selected.path)
          )
        : []
    return (
        <Box component='nav' aria-label='Workspace' sx={{ p: 1.5, display: 'flex', flexDirection: 'column', flexGrow: 1, minHeight: 0 }}>
            <Box sx={{ flexGrow: 1, minHeight: 0, overflowY: 'auto' }}>
                <List disablePadding>
                    {[home, ...navigation.areas].map((area) => {
                        const isActive = active?.slug === area.slug
                        return (
                            <ListItemButton
                                key={area.slug}
                                component={Link}
                                to={area.path}
                                selected={isActive}
                                title={introductions[area.slug]}
                                aria-current={isActive ? 'location' : undefined}
                                onClick={onNavigate}
                                sx={(theme) => ({
                                    ...focus,
                                    borderRadius: 2,
                                    borderInlineStart: '3px solid',
                                    borderColor: isActive ? area.accent : 'transparent',
                                    '&.Mui-selected': { bgcolor: alpha(area.accent, theme.palette.mode === 'dark' ? 0.23 : 0.09) },
                                    mb: 0.4,
                                    py: 0.8,
                                    minHeight: 46,
                                    px: 1.35
                                })}
                            >
                                <ListItemIcon sx={(theme) => ({ minWidth: 34, color: accentText(theme, area.accent) })}>
                                    <BrandIcon area={area} size={20} />
                                </ListItemIcon>
                                <ListItemText
                                    primary={area.title}
                                    primaryTypographyProps={{ fontWeight: isActive ? 700 : 550 }}
                                    secondary={areaSubtitles[area.slug]}
                                    secondaryTypographyProps={{ sx: { color: mutedText, fontSize: 12 } }}
                                />
                                <Typography variant='caption' sx={{ color: mutedText, fontSize: 12 }}>
                                    {area.action}
                                </Typography>
                            </ListItemButton>
                        )
                    })}
                </List>
                {groups.length > 0 && (
                    <Stack aria-label={`${selected.title} features`} sx={{ borderTop: 1, borderColor: 'divider', my: 1.25 }}>
                        {groups.map(({ title, items }) => (
                            <Box key={title}>
                                <Typography
                                    component='h2'
                                    sx={{
                                        px: 1.6,
                                        mt: 1.75,
                                        mb: 0.5,
                                        color: mutedText,
                                        fontSize: 11,
                                        fontWeight: 650,
                                        letterSpacing: '0.07em',
                                        textTransform: 'uppercase'
                                    }}
                                >
                                    {title}
                                </Typography>
                                {items.map((tool) => {
                                    const Icon = toolIcon(tool)
                                    return (
                                        <ListItemButton
                                            key={tool.id}
                                            component={Link}
                                            to={tool.url}
                                            onClick={onNavigate}
                                            selected={pathname === tool.url}
                                            aria-current={pathname === tool.url ? 'page' : undefined}
                                            sx={{ ...focus, borderRadius: 1.5, px: 1.6, py: 0.4, minHeight: 36 }}
                                        >
                                            <ListItemIcon sx={{ minWidth: 29, color: mutedText }}>
                                                <Icon size={17} aria-hidden='true' />
                                            </ListItemIcon>
                                            <ListItemText
                                                primary={tool.title}
                                                secondaryTypographyProps={{ sx: { color: mutedText } }}
                                                secondary={tool.isBeta ? 'Experimental BETA' : undefined}
                                            />
                                        </ListItemButton>
                                    )
                                })}
                            </Box>
                        ))}
                    </Stack>
                )}
                <Button
                    component={Link}
                    to='/workspace/settings'
                    onClick={onNavigate}
                    startIcon={<IconSettings size={19} />}
                    sx={{ ...focus, mt: 0.5, px: 1.75 }}
                >
                    Settings
                </Button>
            </Box>
            <HelpLinks onNavigate={onNavigate} />
        </Box>
    )
}

WorkspaceNavigation.propTypes = { onNavigate: PropTypes.func }

export function HelpLinks({ onNavigate }) {
    return (
        <Box
            component='nav'
            aria-label='Help'
            sx={{
                p: 1.5,
                borderTop: 1,
                borderColor: 'divider',
                flexShrink: 0,
                bgcolor: 'background.default'
            }}
        >
            <Typography component='h2' variant='caption' sx={{ color: 'text.secondary', px: 1.5 }}>
                Help
            </Typography>
            <List disablePadding sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {help.map(({ title, url }) => (
                    <ListItemButton
                        key={title}
                        component='a'
                        href={url}
                        target='_blank'
                        rel='noopener noreferrer'
                        aria-label={`${title} (opens in a new tab)`}
                        onClick={onNavigate}
                        sx={{ ...focus, borderRadius: 1.5 }}
                    >
                        <ListItemText primary={title} />
                    </ListItemButton>
                ))}
            </List>
        </Box>
    )
}
HelpLinks.propTypes = { onNavigate: PropTypes.func }

const introductions = {
    unite: 'Your home page: pick up recent work or start something new.',
    studio: 'Build agent teams, connect data and design workflows.',
    chromata: 'Inspect runs, specialist activity and execution history.',
    anchor: 'Test answers, compare evaluations and inspect evidence.',
    grasp: 'Explore dashboards, prepare data and review analyst results.',
    sqwd: 'Monitor services, inspect logs and manage your installation.'
}
export function AreaHeading({ area, children }) {
    const detail = children && children !== area.title
    return (
        <Stack direction='row' sx={{ alignItems: 'center', gap: 1.75, mb: 2.75, mt: 0.5 }}>
            <Box
                sx={(theme) => ({
                    display: 'inline-flex',
                    p: 1.35,
                    borderRadius: 2.75,
                    bgcolor: alpha(area.accent, 0.13),
                    color: accentText(theme, area.accent)
                })}
            >
                <BrandIcon area={area} size={28} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
                <Typography
                    component='h1'
                    variant='h2'
                    sx={{ fontSize: { xs: 23, sm: 28 }, letterSpacing: '-0.03em', overflowWrap: 'anywhere' }}
                >
                    {children || area.title}
                </Typography>
                <Typography sx={{ mt: 0.35, color: mutedText }}>{detail ? area.title : introductions[area.slug] || area.action}</Typography>
            </Box>
        </Stack>
    )
}
AreaHeading.propTypes = { area: PropTypes.object.isRequired, children: PropTypes.node }

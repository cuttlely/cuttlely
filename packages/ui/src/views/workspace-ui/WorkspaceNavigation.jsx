import { Box, Button, List, ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material'
import { alpha, lighten } from '@mui/material/styles'
import { IconHome2, IconSettings } from '@tabler/icons-react'
import { Link, useLocation } from 'react-router-dom'
import PropTypes from 'prop-types'
import { useAuth } from '@/hooks/useAuth'
import { useConfig } from '@/store/context/ConfigContext'
import { activeArea, areas, home, settings, visibleTool } from './navigation'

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

export function accentText(theme, accent) {
    return theme.palette.mode === 'dark' ? lighten(accent, 0.56) : accent
}

export default function WorkspaceNavigation({ onNavigate }) {
    const { pathname } = useLocation()
    const active = activeArea(pathname)
    const navigation = useWorkspaceNavigation()
    const selected = active && navigation.areas.find((area) => area.slug === active.slug)
    return (
        <Box sx={{ p: 1.5 }}>
            <List disablePadding>
                {[home, ...navigation.areas].map((area) => {
                    const isActive = active?.slug === area.slug
                    return (
                        <ListItemButton
                            key={area.slug}
                            component={Link}
                            to={area.path}
                            selected={isActive}
                            aria-current={isActive ? 'location' : undefined}
                            onClick={onNavigate}
                            sx={(theme) => ({
                                ...focus,
                                borderRadius: 2,
                                borderInlineStart: '3px solid',
                                borderColor: isActive ? area.accent : 'transparent',
                                '&.Mui-selected': { bgcolor: alpha(area.accent, theme.palette.mode === 'dark' ? 0.23 : 0.09) },
                                mb: 0.5
                            })}
                        >
                            <ListItemIcon sx={(theme) => ({ minWidth: 38, color: accentText(theme, area.accent) })}>
                                <BrandIcon area={area} />
                            </ListItemIcon>
                            <ListItemText
                                primary={area.title}
                                secondary={area.action}
                                primaryTypographyProps={{ fontWeight: 700 }}
                                secondaryTypographyProps={{ sx: { color: 'text.primary', opacity: 0.76 } }}
                            />
                        </ListItemButton>
                    )
                })}
            </List>
            {selected && (
                <Stack aria-label={`${selected.title} features`} sx={{ borderTop: 1, borderColor: 'divider', mt: 1, pt: 1 }}>
                    {selected.tools
                        .filter((tool) => tool.url !== selected.path)
                        .map((tool) => (
                            <ListItemButton
                                key={tool.id}
                                component={Link}
                                to={tool.url}
                                onClick={onNavigate}
                                selected={pathname === tool.url}
                                aria-current={pathname === tool.url ? 'page' : undefined}
                                sx={{ ...focus, borderRadius: 1.5, py: 0.5 }}
                            >
                                <ListItemText primary={tool.title} secondary={tool.isBeta ? 'Experimental BETA' : undefined} />
                            </ListItemButton>
                        ))}
                </Stack>
            )}
            <Button
                component={Link}
                to='/workspace/settings'
                onClick={onNavigate}
                startIcon={<IconSettings size={19} />}
                sx={{ ...focus, mt: 1 }}
            >
                Settings
            </Button>
        </Box>
    )
}

WorkspaceNavigation.propTypes = { onNavigate: PropTypes.func }

export function AreaHeading({ area, children }) {
    return (
        <Stack direction='row' sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
            <Box
                sx={(theme) => ({
                    display: 'inline-flex',
                    p: 1,
                    borderRadius: 2,
                    bgcolor: alpha(area.accent, 0.14),
                    color: accentText(theme, area.accent)
                })}
            >
                <BrandIcon area={area} size={25} />
            </Box>
            <Typography component='h1' variant='h2' sx={{ flex: '1 1 auto' }}>
                {children || area.title}
                <Typography component='span' sx={{ display: 'block', color: 'text.secondary' }}>
                    {area.action}
                </Typography>
            </Typography>
        </Stack>
    )
}

AreaHeading.propTypes = { area: PropTypes.object.isRequired, children: PropTypes.node }

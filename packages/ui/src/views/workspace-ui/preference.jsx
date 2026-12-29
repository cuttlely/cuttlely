import { useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { Box, ListItemButton, ListItemIcon, ListItemText, Switch, Typography } from '@mui/material'
import { IconLayoutDashboard } from '@tabler/icons-react'
import PropTypes from 'prop-types'

const changeEvent = 'cuttlely-workspace-ui'
const preferences = new Map()

function subscribe(listener) {
    window.addEventListener(changeEvent, listener)
    window.addEventListener('storage', listener)
    return () => {
        window.removeEventListener(changeEvent, listener)
        window.removeEventListener('storage', listener)
    }
}

export function useWorkspaceUi() {
    const userId = useSelector((state) => state.auth?.isAuthenticated && state.auth.user?.id)
    const key = userId && `cuttlely.workspace-ui.${userId}`
    const enabled = useSyncExternalStore(subscribe, () => {
        if (!key) return false
        try {
            return localStorage.getItem(key) === 'new'
        } catch {
            return preferences.get(key) === true
        }
    })

    const setEnabled = (next) => {
        if (!key) return
        try {
            localStorage.setItem(key, next ? 'new' : 'classic')
        } catch {
            preferences.set(key, next)
        }
        window.dispatchEvent(new Event(changeEvent))
    }

    return { enabled, setEnabled }
}

export function WorkspaceUiPreference({ onChange }) {
    const { enabled, setEnabled } = useWorkspaceUi()
    return (
        <ListItemButton
            role='switch'
            aria-checked={enabled}
            aria-label='Use the New UI'
            onClick={() => {
                onChange?.()
                setEnabled(!enabled)
            }}
            sx={{ borderRadius: 2, gap: 1 }}
        >
            <ListItemIcon sx={{ minWidth: 32 }}>
                <IconLayoutDashboard size={20} />
            </ListItemIcon>
            <ListItemText
                primary='Use the New UI'
                secondary={
                    enabled
                        ? 'On. Navigation is grouped by area: Studio, Chromata, Anchor, Grasp, SQWD. Turn off to return to the Classic sidebar.'
                        : 'Off. You are using the Classic sidebar. Turn on to try the new navigation. Your flows and data stay the same.'
                }
            />
            <Box aria-hidden='true' sx={{ pointerEvents: 'none' }}>
                <Switch checked={enabled} tabIndex={-1} size='small' inputProps={{ tabIndex: -1 }} />
            </Box>
        </ListItemButton>
    )
}

WorkspaceUiPreference.propTypes = { onChange: PropTypes.func }

export function AppearanceSettings() {
    return (
        <Box sx={{ maxWidth: 620, mx: 'auto', p: { xs: 2, sm: 4 } }}>
            <Typography component='h1' variant='h2' sx={{ mb: 2 }}>
                Appearance
            </Typography>
            <WorkspaceUiPreference />
        </Box>
    )
}

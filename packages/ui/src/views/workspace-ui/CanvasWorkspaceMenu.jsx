import { useState } from 'react'
import { IconButton, Menu, MenuItem } from '@mui/material'
import { IconUserCircle } from '@tabler/icons-react'
import { Link } from 'react-router-dom'
import PropTypes from 'prop-types'
import { teamRunPath } from './navigation'
import { useWorkspaceUi } from './preference'

export default function CanvasWorkspaceMenu({ team }) {
    const [anchor, setAnchor] = useState(null)
    const { enabled, setEnabled } = useWorkspaceUi()
    const close = () => setAnchor(null)
    return (
        <>
            <IconButton
                aria-label='Workspace account menu'
                aria-haspopup='menu'
                aria-expanded={Boolean(anchor)}
                onClick={(event) => setAnchor(event.currentTarget)}
            >
                <IconUserCircle size={22} />
            </IconButton>
            <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close}>
                <MenuItem
                    role='menuitemcheckbox'
                    aria-checked={enabled}
                    onClick={() => {
                        setEnabled(!enabled)
                        close()
                    }}
                >
                    Classic / New UI · {enabled ? 'New UI' : 'Classic'}
                </MenuItem>
                <MenuItem component={Link} to='/settings/appearance' onClick={close}>
                    Appearance settings
                </MenuItem>
                {enabled && (
                    <MenuItem component={Link} to='/workspace/home' onClick={close}>
                        Home
                    </MenuItem>
                )}
                {enabled && team?.id && team.name && (
                    <MenuItem component={Link} to={teamRunPath(team.name)} onClick={close}>
                        Chromata runs
                    </MenuItem>
                )}
                {enabled && team?.id && (
                    <MenuItem component={Link} to={`/workspace/anchor/check/${encodeURIComponent(team.id)}`} onClick={close}>
                        Anchor checks
                    </MenuItem>
                )}
            </Menu>
        </>
    )
}
CanvasWorkspaceMenu.propTypes = { team: PropTypes.object }

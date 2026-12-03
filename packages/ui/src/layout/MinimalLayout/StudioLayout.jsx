import { useState } from 'react'
import { AppBar, Box, Toolbar, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import { Outlet, useLocation } from 'react-router-dom'
import Header from '@/layout/MainLayout/Header'
import Sidebar from '@/layout/MainLayout/Sidebar'
import { drawerWidth, headerHeight } from '@/store/constant'
import { useWorkspaceUi } from '@/views/workspace-ui/preference'

const editableCanvas = /^\/(?:canvas|harnesscanvas|etlcanvas|agentcanvas|v2\/agentcanvas)(?:\/[^/]+)?\/?$/

export default function StudioLayout() {
    const { enabled } = useWorkspaceUi()
    const { pathname } = useLocation()
    const [open, setOpen] = useState(false)
    const theme = useTheme()
    const wide = useMediaQuery(theme.breakpoints.up('md'))
    const show = enabled && editableCanvas.test(pathname)
    const toggle = () => setOpen((previous) => !previous)
    const inset = show && wide && open ? drawerWidth : 0

    return (
        <>
            <Box
                sx={
                    show
                        ? {
                              '--studio-header-height': `${headerHeight}px`,
                              '--studio-left-inset': `${inset}px`,
                              pt: `${headerHeight}px`,
                              ml: `${inset}px`
                          }
                        : undefined
                }
            >
                <Outlet />
            </Box>
            {show && (
                <>
                    <AppBar
                        enableColorOnDark
                        position='fixed'
                        color='inherit'
                        elevation={0}
                        sx={{ bgcolor: 'background.default', borderBottom: 1, borderColor: 'divider', zIndex: theme.zIndex.appBar + 1 }}
                    >
                        <Toolbar sx={{ height: headerHeight }}>
                            <Header handleLeftDrawerToggle={toggle} />
                        </Toolbar>
                    </AppBar>
                    <Sidebar drawerOpen={open} drawerToggle={toggle} />
                </>
            )}
        </>
    )
}

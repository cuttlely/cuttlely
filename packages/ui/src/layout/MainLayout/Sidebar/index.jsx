import PropTypes from 'prop-types'
import { useSelector } from 'react-redux'

// material-ui
import { useTheme } from '@mui/material/styles'
import { Box, Drawer, useMediaQuery } from '@mui/material'

// third-party
import PerfectScrollbar from 'react-perfect-scrollbar'
import { BrowserView, MobileView } from 'react-device-detect'

// project imports
import MenuList from './MenuList'
import WorkspaceNavigation, { HelpLinks } from '@/views/workspace-ui/WorkspaceNavigation'
import { useWorkspaceUi } from '@/views/workspace-ui/preference'
import LogoSection from '../LogoSection'
import CloudMenuList from '@/layout/MainLayout/Sidebar/CloudMenuList'

// store
import { drawerWidth, headerHeight } from '@/store/constant'

// ==============================|| SIDEBAR DRAWER ||============================== //

const Sidebar = ({ drawerOpen, drawerToggle, window }) => {
    const theme = useTheme()
    const { enabled } = useWorkspaceUi()
    const matchUpMd = useMediaQuery(theme.breakpoints.up('md'))
    const isAuthenticated = useSelector((state) => state.auth.isAuthenticated)

    const drawer = (
        <>
            <Box
                sx={{
                    display: { xs: 'block', md: 'none' },
                    height: '80px'
                }}
            >
                <Box sx={{ display: 'flex', p: 2, mx: 'auto' }}>
                    <LogoSection />
                </Box>
            </Box>
            {enabled ? (
                <Box
                    sx={{
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        [theme.breakpoints.up('md')]: { height: `calc(100vh - ${headerHeight}px)` }
                    }}
                >
                    <WorkspaceNavigation onNavigate={matchUpMd ? undefined : drawerToggle} />
                    <CloudMenuList />
                </Box>
            ) : (
                <>
                    <BrowserView>
                        <Box
                            sx={{
                                height: !matchUpMd ? 'calc(100vh - 56px)' : `calc(100vh - ${headerHeight}px)`,
                                display: 'flex',
                                flexDirection: 'column'
                            }}
                        >
                            <PerfectScrollbar component='div' style={{ flex: 1, minHeight: 0 }}>
                                <MenuList />
                                <CloudMenuList />
                            </PerfectScrollbar>
                            <HelpLinks onNavigate={matchUpMd ? undefined : drawerToggle} />
                        </Box>
                    </BrowserView>
                    <MobileView>
                        <Box sx={{ px: 2 }}>
                            <MenuList />
                            <HelpLinks onNavigate={matchUpMd ? undefined : drawerToggle} />
                            <CloudMenuList />
                        </Box>
                    </MobileView>
                </>
            )}
        </>
    )

    const container = window !== undefined ? () => window.document.body : undefined

    return (
        <Box
            component='nav'
            sx={{
                flexShrink: { md: 0 },
                width: matchUpMd ? drawerWidth : 'auto'
            }}
            aria-label='Workspace navigation'
        >
            {isAuthenticated && (
                <Drawer
                    container={container}
                    variant={matchUpMd ? 'persistent' : 'temporary'}
                    anchor='left'
                    open={drawerOpen}
                    onClose={drawerToggle}
                    sx={{
                        // A closed, mounted mobile drawer must not intercept taps on the page.
                        pointerEvents: !matchUpMd && !drawerOpen ? 'none' : undefined,
                        '& .MuiDrawer-paper': {
                            width: drawerWidth,
                            background: theme.palette.background.default,
                            color: theme.palette.text.primary,
                            [theme.breakpoints.up('md')]: {
                                top: `${headerHeight}px`
                            },
                            borderRight: drawerOpen ? '1px solid' : 'none',
                            borderColor: drawerOpen ? theme.palette.grey[900] + 25 : 'transparent'
                        }
                    }}
                    ModalProps={{ keepMounted: true }}
                    color='inherit'
                >
                    {drawer}
                </Drawer>
            )}
        </Box>
    )
}

Sidebar.propTypes = {
    drawerOpen: PropTypes.bool,
    drawerToggle: PropTypes.func,
    window: PropTypes.object
}

export default Sidebar

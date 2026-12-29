import { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import PropTypes from 'prop-types'
import { CANVAS_STARTER_EVENT, isStarterDismissed, setStarterDismissed, starterSteps } from '@/utils/canvasStarter'

export default function CanvasStarterChecklist({ kind, nodes, edges, saved, onAdd, canUseTemplates = false, children }) {
    const userId = useSelector((state) => state.auth?.isAuthenticated && state.auth.user?.id)
    const mountedNew = useRef(!saved)
    const [dismissed, setDismissed] = useState(() => isStarterDismissed(userId, kind))
    // Show starter guide asks for the guide on this visit, including a canvas opened from a saved flow.
    const [forced, setForced] = useState(false)

    useEffect(() => {
        const read = () => setDismissed(isStarterDismissed(userId, kind))
        const showAgain = () => {
            const next = isStarterDismissed(userId, kind)
            setDismissed(next)
            if (!next) setForced(true)
        }
        read()
        window.addEventListener(CANVAS_STARTER_EVENT, showAgain)
        window.addEventListener('storage', read)
        return () => {
            window.removeEventListener(CANVAS_STARTER_EVENT, showAgain)
            window.removeEventListener('storage', read)
        }
    }, [userId, kind])

    const steps = starterSteps(kind, nodes, edges, saved)
    // The host can keep its empty-canvas hint here without showing both sets of instructions.
    if ((!mountedNew.current && !forced) || dismissed || !steps.length) return children || null

    return (
        <Paper
            role='region'
            aria-label='Getting started'
            sx={{
                position: 'absolute',
                bottom: 24,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 360,
                maxWidth: 'calc(100% - 180px)',
                maxHeight: 'calc(100% - 100px)',
                overflowY: 'auto',
                zIndex: 5,
                p: 2,
                bgcolor: 'background.paper',
                color: 'text.primary',
                border: 1,
                borderColor: 'divider'
            }}
        >
            <Typography variant='subtitle1'>
                Getting started · {steps.filter((step) => step.done).length}/{steps.length}
            </Typography>
            <Button
                size='small'
                aria-label='Dismiss getting started'
                onClick={() => {
                    setStarterDismissed(userId, kind)
                    setDismissed(true)
                    setForced(false)
                }}
                sx={{ color: 'text.secondary', '&:hover': { bgcolor: 'action.hover' } }}
            >
                Don’t show again
            </Button>
            {canUseTemplates && (
                <Box sx={{ my: 1 }}>
                    <Button
                        component={RouterLink}
                        to={`/marketplaces?type=${kind === 'harness' ? 'Harness' : 'AgentflowV2'}`}
                        variant='contained'
                        fullWidth
                        sx={{ bgcolor: 'text.primary', color: 'background.paper', '&:hover': { bgcolor: 'text.secondary' } }}
                    >
                        Start from a working example
                    </Button>
                    <Typography variant='caption' sx={{ color: 'text.secondary' }}>
                        Open a ready-made {kind === 'harness' ? 'agent team' : 'workflow'} you can run and change.
                    </Typography>
                </Box>
            )}
            <Box component='ol' sx={{ m: 0, pl: 2.5 }}>
                {steps.map((step) => (
                    <Box component='li' key={step.label} sx={{ mt: 1 }}>
                        <Stack direction='row' alignItems='center' spacing={1}>
                            <Typography variant='body2' sx={{ flex: 1, color: step.done ? 'text.secondary' : 'text.primary' }}>
                                {step.done && (
                                    <Box component='span' aria-label='Complete'>
                                        ✓{' '}
                                    </Box>
                                )}
                                {step.label}
                            </Typography>
                            {!step.done && step.action && (
                                <Button
                                    size='small'
                                    variant='outlined'
                                    disabled={!onAdd}
                                    onClick={() => onAdd(step.action)}
                                    sx={{
                                        flexShrink: 0,
                                        color: 'text.primary',
                                        borderColor: 'divider',
                                        '&:hover': { bgcolor: 'action.hover', borderColor: 'text.secondary' }
                                    }}
                                >
                                    {step.actionLabel}
                                </Button>
                            )}
                        </Stack>
                    </Box>
                ))}
            </Box>
        </Paper>
    )
}

CanvasStarterChecklist.propTypes = {
    kind: PropTypes.oneOf(['harness', 'agentflow']),
    nodes: PropTypes.array,
    edges: PropTypes.array,
    saved: PropTypes.bool,
    onAdd: PropTypes.func,
    canUseTemplates: PropTypes.bool,
    children: PropTypes.node
}

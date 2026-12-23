import PropTypes from 'prop-types'
import { Box, ToggleButton, ToggleButtonGroup } from '@mui/material'

const QueryLabModeSwitch = ({ visible, mode, onChange, disabled = false }) => {
    if (!visible) return null

    const handleMode = (_event, nextMode) => {
        if (!nextMode || nextMode === mode) return
        onChange?.(nextMode)
    }

    return (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', ml: 1.5 }} data-testid='query-lab-mode-switch'>
            <ToggleButtonGroup
                size='small'
                exclusive
                value={mode}
                onChange={handleMode}
                disabled={disabled}
                aria-label='Harness Studio mode'
                sx={{
                    height: 32,
                    '& .MuiToggleButton-root': {
                        textTransform: 'none',
                        px: 1.5,
                        py: 0.25,
                        fontWeight: 600,
                        fontSize: '0.8rem'
                    }
                }}
            >
                <ToggleButton value='canvas' aria-label='Canvas mode' data-testid='mode-tab-canvas'>
                    Canvas
                </ToggleButton>
                <ToggleButton value='queryLab' aria-label='Query Lab mode' data-testid='mode-tab-query-lab'>
                    <span>Query Lab</span>
                </ToggleButton>
            </ToggleButtonGroup>
        </Box>
    )
}

QueryLabModeSwitch.propTypes = {
    visible: PropTypes.bool,
    mode: PropTypes.oneOf(['canvas', 'queryLab']),
    onChange: PropTypes.func,
    disabled: PropTypes.bool
}

export default QueryLabModeSwitch

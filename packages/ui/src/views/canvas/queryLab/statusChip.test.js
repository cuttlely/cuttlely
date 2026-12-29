import { createTheme, getContrastRatio } from '@mui/material/styles'
import { statusChipSx } from './statusChip'

test.each(['#ffffff', '#23262c'])('badges stay readable on %s', (paper) => {
    // A legacy dark paper can still report light mode.
    const theme = createTheme({
        palette: {
            background: { paper },
            mode: 'light',
            // Legacy status tokens from _themes-vars.module.scss.
            warning: { main: '#ffe57f', dark: '#ffc107' },
            success: { main: '#00e676', dark: '#00c853' },
            error: { main: '#f44336', dark: '#c62828' }
        }
    })
    for (const tone of ['warning', 'success', 'error', 'info']) {
        const sx = statusChipSx(theme, tone)
        expect(getContrastRatio(sx.color, paper)).toBeGreaterThanOrEqual(4.5)
        expect(sx).toMatchObject({ height: 22, fontSize: '0.75rem', fontWeight: 600, borderColor: 'currentColor' })
    }
    expect(statusChipSx(theme, 'default').color).toBe('text.primary')
})

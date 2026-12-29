/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen } from '@testing-library/react'
import { createTheme, ThemeProvider, useTheme } from '@mui/material/styles'
import DashflowDialogTheme, { isDarkDashTheme } from './DialogTheme'

function Palette() {
    const theme = useTheme()
    return (
        <output>{JSON.stringify({ mode: theme.palette.mode, font: theme.typography.fontFamily, radius: theme.shape.borderRadius })}</output>
    )
}

it('classifies every dashboard theme and leaves unknown themes undefined', () => {
    for (const theme of ['cuttlely', 'midnight', 'brand', 'dark', 'high-visibility']) expect(isDarkDashTheme(theme)).toBe(true)
    for (const theme of ['executive', 'paper', 'light', 'office']) expect(isDarkDashTheme(theme)).toBe(false)
    for (const theme of [undefined, '', 'unknown']) expect(isDarkDashTheme(theme)).toBeUndefined()
})

it.each([
    ['cuttlely', 'dark'],
    ['paper', 'light'],
    [undefined, 'light'],
    ['unknown', 'light']
])('uses the %s dashboard palette and preserves outer typography and shape', (theme, mode) => {
    render(
        <ThemeProvider
            theme={createTheme({ palette: { mode: 'light' }, typography: { fontFamily: 'Synthetic font' }, shape: { borderRadius: 13 } })}
        >
            <DashflowDialogTheme theme={theme}>
                <Palette />
            </DashflowDialogTheme>
        </ThemeProvider>
    )
    expect(JSON.parse(screen.getByRole('status').textContent)).toEqual({ mode, font: 'Synthetic font', radius: 13 })
})

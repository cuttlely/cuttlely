import { createTheme, ThemeProvider, useTheme } from '@mui/material/styles'

export function isDarkDashTheme(theme) {
    if (['cuttlely', 'midnight', 'brand', 'dark', 'high-visibility'].includes(theme)) return true
    if (['executive', 'paper', 'light', 'office'].includes(theme)) return false
    return undefined
}

// Keep this wrapper dependent only on the MUI theme context.
// eslint-disable-next-line react/prop-types
export default function DashflowDialogTheme({ theme, children }) {
    const outer = useTheme()
    const dark = isDarkDashTheme(theme)
    if (dark === undefined) return children
    return (
        <ThemeProvider
            theme={createTheme({
                palette: { mode: dark ? 'dark' : 'light' },
                typography: { fontFamily: outer.typography.fontFamily },
                shape: outer.shape
            })}
        >
            {children}
        </ThemeProvider>
    )
}

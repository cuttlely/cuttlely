import { darken, getContrastRatio, lighten } from '@mui/material/styles'

export function accentText(theme, accent) {
    const paper = theme.palette.background.paper
    if (getContrastRatio(accent, paper) >= 4.5) return accent
    const shift = getContrastRatio('#fff', paper) > getContrastRatio('#000', paper) ? lighten : darken
    return shift(accent, 0.52)
}

// The legacy theme can report light mode even when the selected paper is dark.
export const mutedText = (t) => (getContrastRatio('#fff', t.palette.background.paper) > 4.5 ? '#bec7d5' : '#515d70')

import { getContrastRatio } from '@mui/material/styles'
import { home, areas } from './navigation'
import { accentText, mutedText } from './accent'

test.each(['#ffffff', '#23262c'])('workspace labels stay readable on %s independently of the mode flag', (paper) => {
    const theme = { palette: { background: { paper }, mode: 'light' } }
    expect(getContrastRatio(mutedText(theme), paper)).toBeGreaterThanOrEqual(4.5)
    for (const { accent } of [home, ...areas]) {
        expect(getContrastRatio(accentText(theme, accent), paper)).toBeGreaterThanOrEqual(4.5)
    }
})

import { accentText } from '@/views/workspace-ui/accent'

export const srOnly = {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap'
}

export const statusChipSx = (theme, tone = 'default') => ({
    height: 22,
    fontSize: '0.75rem',
    fontWeight: 600,
    borderColor: 'currentColor',
    color: tone === 'default' ? 'text.primary' : accentText(theme, theme.palette[tone].dark)
})

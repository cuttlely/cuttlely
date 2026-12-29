import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import AppHero from './AppHero'
import { t } from '@/i18n'
import en from '@/i18n/en'

const html = (mode, props = {}) =>
    renderToStaticMarkup(createElement(ThemeProvider, { theme: createTheme({ palette: { mode } }) }, createElement(AppHero, props)))

describe('UI strings', () => {
    test('returns the English string for a key, English for a missing locale and the key when unknown', () => {
        expect(t('hero.headline')).toBe('Your applications deserve agents.')
        expect(t('hero.tagline')).toBe('Context-aware agent orchestration. Open source, Apache-2.0.')
        expect(t('hero.headline', 'xx')).toBe(en['hero.headline'])
        expect(t('no.such.key')).toBe('no.such.key')
        expect(t('demo.needsKey')).toBe('Add a model key first')
        expect(t('setup.code.label')).toBe('Setup code')
        expect(t('setup.code.help.command')).toContain("{service} | grep 'Setup code'")
        expect(t('setup.code.help.intro')).toContain('one-time setup code')
        expect(t('setup.code.help.command')).not.toContain('`')
        expect(t('setup.code.help.docker.note')).toContain('docker-compose.yml')
        expect(t('setup.code.help.cli.note')).toContain('npx cuttlely start')
        expect(t('setup.code.help.render.note')).toContain('Render Dashboard')
        expect(t('itWorked.next')).toBe('It worked! Next: share this flow via API / embed it →')
        expect(t('itWorked.share')).toBe('Share via API')
        expect(t('signIn.notConfigured')).toBe('Sign-in is not configured.')
        expect(t('signIn.openSetup')).toBe('Open setup')
    })
})

describe('AppHero', () => {
    test('shows the headline, the tagline and a decorative mascot of at least 96px in light and dark', () => {
        for (const mode of ['light', 'dark']) {
            const out = html(mode)
            expect(out).toContain('data-testid="app-hero"')
            expect(out).toContain('<h2')
            expect(out).toContain('Your applications deserve agents.')
            expect(out).toContain('Context-aware agent orchestration. Open source, Apache-2.0.')
            expect(out).toContain('alt=""')
            expect(out).toContain('aria-hidden="true"')
            const width = Number(out.match(/<img[^>]*width="(\d+)"/)[1])
            expect(width).toBeGreaterThanOrEqual(96)
        }
    })

    test('takes the heading element it is given', () => {
        expect(html('light', { component: 'h1', align: 'center' })).toContain('<h1')
    })
})

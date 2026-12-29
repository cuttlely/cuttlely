/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import SetupCodeHelp from './SetupCodeHelp'
import { t } from '@/i18n'

const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
afterEach(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else delete navigator.clipboard
    jest.restoreAllMocks()
})

it.each(['light', 'dark'])('renders one code block and copy button per method in %s', (mode) => {
    render(
        <ThemeProvider theme={createTheme({ palette: { mode } })}>
            <SetupCodeHelp serviceName='bakery-web' />
        </ThemeProvider>
    )
    const help = screen.getByTestId('setup-code-help')
    expect(help.querySelectorAll('pre > code')).toHaveLength(3)
    for (const [id, title, label] of [
        ['docker', 'Docker Compose', 'Copy Docker Compose command'],
        ['cli', 'npx / CLI', 'Copy npx / CLI command'],
        ['render', 'Render', 'Copy search text']
    ]) {
        const section = screen.getByTestId(`setup-help-${id}`)
        expect(within(section).getByRole('heading', { level: 3, name: title })).toBeTruthy()
        expect(within(section).getByRole('button', { name: label })).toBeTruthy()
        expect(screen.getByTestId(`setup-command-${id}`).tagName).toBe('CODE')
    }
    expect(screen.getByTestId('setup-command-docker').textContent).toBe("docker compose logs bakery-web | grep 'Setup code'")
    expect(screen.getByTestId('setup-command-render').textContent).toBe('Setup code')
    expect(screen.getByText(t('setup.code.help.render.note'))).toBeTruthy()
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
})

it('copies only the clicked command', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<SetupCodeHelp />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy npx / CLI command' }))
    expect(await screen.findByText('Copied.')).toBeTruthy()
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('npx cuttlely logs')
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy search text' }))
    })
    expect(writeText).toHaveBeenLastCalledWith('Setup code')
})

it.each(['unavailable', 'rejected'])('falls back when the clipboard is %s', async (state) => {
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: state === 'unavailable' ? undefined : { writeText: jest.fn().mockRejectedValue(new Error('Unavailable')) }
    })
    const select = jest.spyOn(window.getSelection(), 'selectAllChildren')
    render(<SetupCodeHelp />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy npx / CLI command' }))
    expect(await screen.findByText(t('setup.code.help.copyFailed'))).toBeTruthy()
    expect(select).toHaveBeenCalledWith(screen.getByTestId('setup-command-cli'))
})

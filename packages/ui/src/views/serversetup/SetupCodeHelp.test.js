/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import SetupCodeHelp from './SetupCodeHelp'
import ServerSetupPage from './index'
import serverSetupApi from '@/api/serverSetup'
import { MemoryRouter } from 'react-router-dom'
import { t } from '@/i18n'

jest.mock('@/api/serverSetup', () => ({ hint: jest.fn(), begin: jest.fn() }))
jest.mock('@/api/account.api', () => ({}))
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }))
jest.mock('@/views/serversettings/AuthKitWizard', () => () => null)
jest.mock('@/ui-component/extended/Logo', () => () => null)
jest.mock('@/ui-component/extended/Mascot', () => () => null)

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

it('puts the code field and Continue before the installation help and submits the entered code', async () => {
    serverSetupApi.hint.mockResolvedValue({ data: { open: true, serviceName: 'bakery-web' } })
    serverSetupApi.begin.mockResolvedValue({ data: { next: 'owner' } })
    render(
        <ThemeProvider theme={createTheme()}>
            <MemoryRouter>
                <ServerSetupPage />
            </MemoryRouter>
        </ThemeProvider>
    )
    const field = await screen.findByTestId('setup-code')
    const next = screen.getByRole('button', { name: 'Continue' })
    const help = screen.getByTestId('setup-code-help')
    expect(field.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(next.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(help.querySelectorAll('section')).toHaveLength(3)
    fireEvent.change(field, { target: { value: '  test-setup-code  ' } })
    fireEvent.click(next)
    expect(await screen.findByText('Create the owner account')).toBeTruthy()
    expect(serverSetupApi.begin).toHaveBeenCalledWith('test-setup-code')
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

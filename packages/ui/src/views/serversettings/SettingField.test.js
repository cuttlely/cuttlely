/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot } from 'react-dom/client'
import { ThemeProvider, createTheme } from '@mui/material/styles'

import SettingField from './SettingField'
import AllSettingsPanel from './AllSettingsPanel'

const bounded = {
    key: 'CUTTLELY_CHECK_COUNT_DEFAULT',
    label: 'Questions by default',
    help: 'How many past questions a check asks when the caller does not choose.',
    type: 'number',
    unit: 'count',
    min: 1,
    max: 1,
    defaultLabel: '4',
    defaultValue: '4',
    value: '1',
    effective: '1',
    source: 'bounded',
    boundedBy: 'CUTTLELY_CHECK_COUNT_MAX',
    locked: false
}

function expectOneHistoryKeep(text) {
    const nodes = document.querySelectorAll('[data-testid="history-keep-source"]')
    expect(nodes).toHaveLength(1)
    expect(nodes[0].textContent).toBe(text)
    expect(document.body.textContent.match(/In effect/g)).toEqual(['In effect'])
}

describe('SettingField', () => {
    let root

    afterEach(async () => {
        if (root) {
            await act(async () => {
                root.unmount()
            })
        }
        root = null
        document.body.innerHTML = ''
    })

    it.each(['idle', 'restart'])('shows the saved pending state in both settings views (%s)', async (pending) => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = { ...bounded, key: 'CUTTLELY_HARNESS_RUN_TIMEOUT_MS', changed: true, limit: true, pending }
        const label = pending === 'idle' ? 'Pending: applies when idle' : 'Pending: applies at the next restart'
        for (const component of [SettingField, AllSettingsPanel]) {
            await act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(component, {
                            setting,
                            drafts: {},
                            onDraft: jest.fn(),
                            settings: [setting],
                            sections: [],
                            keptOut: [],
                            onOpen: jest.fn()
                        })
                    )
                )
            })
            expect(document.body.textContent).toContain(label)
            expect(document.body.textContent).not.toContain('Applies at restart')
        }
    })

    it('shows a fixed cap as text with no editable control or host-lock hint', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, {
                        setting: {
                            key: 'CUTTLELY_FIXED_HERMES_CODE_RPC_WAIT',
                            label: 'Code tool-call response wait',
                            help: 'Fixed in this version.',
                            type: 'number',
                            fixed: true,
                            locked: true,
                            value: '300',
                            defaultLabel: '300 seconds'
                        },
                        drafts: {},
                        onDraft: jest.fn()
                    })
                )
            )
        })
        expect(document.body.textContent).toContain('300 seconds')
        expect(document.body.textContent).toContain('Fixed in this version.')
        expect(document.body.textContent).not.toContain('Locked')
        expect(document.querySelector('input')).toBeNull()
        expect(document.querySelector('button')).toBeNull()
    })

    it('shows an unset optional number and the existing source chip for editable limits', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_HARNESS_TOOL_TIMEOUT_MS',
            label: 'Tool call time limit',
            help: 'Restart to apply.',
            type: 'number',
            unit: 'ms-as-seconds',
            limit: true,
            integer: true,
            min: 1,
            max: 3660,
            value: '',
            effective: '',
            defaultLabel: 'Not set: runtime 300 seconds, bridge 130 seconds',
            source: 'default',
            locked: false
        }
        for (const [source, label, value] of [
            ['default', 'Default', ''],
            ['panel', 'Saved here', '300000'],
            ['host', 'Host', '60000']
        ]) {
            await act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(SettingField, { setting: { ...setting, source, value }, drafts: {}, onDraft: jest.fn() })
                    )
                )
            })
            expect(document.querySelector('[data-testid="source-CUTTLELY_HARNESS_TOOL_TIMEOUT_MS"]').textContent).toBe(label)
            expect(document.querySelector('input').value).toBe(value === '' ? '' : String(Number(value) / 1000))
            expect(document.querySelector('input').disabled).toBe(false)
        }
    })

    it('shows which host limit bounded the value, and leaves the field editable', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting: bounded, drafts: {}, onDraft: () => {} })
                )
            )
        })
        expect(document.body.textContent).toContain('Limited by CUTTLELY_CHECK_COUNT_MAX')
        expect(document.body.textContent).not.toContain('Locked')
        const input = document.querySelector('[data-testid="setting-CUTTLELY_CHECK_COUNT_DEFAULT"] input')
        expect(input).toBeTruthy()
        expect(input.disabled).toBe(false)
        expect(input.value).toBe('1')
    })

    it('shows the history cap in effect and whether it came from the panel, the environment, or the default', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_HISTORY_KEEP',
            label: 'Settings changes to keep',
            help: 'How many settings changes to keep.',
            type: 'number',
            unit: 'count',
            min: 100,
            max: 10000,
            defaultLabel: '1000',
            defaultValue: '1000',
            value: '250',
            effective: '250',
            source: 'panel',
            locked: false,
            runtime: true,
            section: 'security',
            group: 'History'
        }
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        expectOneHistoryKeep('In effect: 250 (panel)')
        expect(document.querySelector('[data-testid="setting-CUTTLELY_HISTORY_KEEP"] input').disabled).toBe(false)
        setting.source = 'host'
        setting.effective = '2000'
        setting.value = '2000'
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        expectOneHistoryKeep('In effect: 2000 (env)')
        setting.source = 'default'
        setting.effective = '1000'
        setting.value = ''
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        expectOneHistoryKeep('In effect: 1000 (default)')
    })

    it('uses the live range for the number input, so a host cap of 1 sets max to 1', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            ...bounded,
            min: 1,
            max: 500,
            range: { min: 1, max: 1 },
            runtime: true
        }
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        const input = document.querySelector('[data-testid="setting-CUTTLELY_CHECK_COUNT_DEFAULT"] input')
        expect(input.max).toBe('1')
        expect(input.min).toBe('1')
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, {
                        setting: { ...setting, range: undefined, min: 1, max: 500 },
                        drafts: {},
                        onDraft: () => {}
                    })
                )
            )
        })
        const fallback = document.querySelector('[data-testid="setting-CUTTLELY_CHECK_COUNT_DEFAULT"] input')
        expect(fallback.max).toBe('500')
        expect(fallback.min).toBe('1')
    })

    it('shows a lock and Set by the host on a testing limit the host set', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            ...bounded,
            section: 'testing',
            unit: 'seconds',
            runtime: true,
            locked: true,
            range: { min: 10, max: 1800 },
            value: '90',
            effective: '90'
        }
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        expect(document.body.textContent).toContain('Set by the host')
        expect(document.querySelector('[data-testid="lock-CUTTLELY_CHECK_COUNT_DEFAULT"]')).toBeTruthy()
        expect(document.body.textContent).toContain('Range: 10 to 1800 seconds')
        const input = document.querySelector('[data-testid="setting-CUTTLELY_CHECK_COUNT_DEFAULT"] input')
        expect(input.disabled).toBe(true)
    })

    it('offers Auto and a custom memory target, and shows API validation under the field', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_MEMORY_TARGET_MB',
            label: 'Server heap memory target',
            help: 'Restart to apply. Auto uses about 65% of container or machine memory.',
            type: 'select',
            options: [{ value: 'auto', label: 'Auto (65% of available memory)' }],
            custom: { label: 'Memory in MB', placeholder: 'At least 512' },
            defaultLabel: 'Auto (65% of available memory)',
            defaultValue: 'auto',
            value: '',
            locked: false
        }
        const render = async (drafts, error) => {
            await act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(SettingField, { setting, drafts, onDraft: jest.fn(), error })
                    )
                )
            })
        }
        await render({ CUTTLELY_MEMORY_TARGET_MB: 'auto' })
        expect(container.textContent).toContain('Auto (65% of available memory)')
        expect(container.textContent).toContain('Restart to apply')
        await act(async () => {
            root.unmount()
        })
        root = createRoot(container)
        await render({ CUTTLELY_MEMORY_TARGET_MB: '1024' })
        const input = container.querySelector('input[aria-label="Server heap memory target, Memory in MB"]')
        expect(input.value).toBe('1024')
        const error = 'Server heap memory target: choose Auto or enter a whole number of MB at least 512.'
        await render({ CUTTLELY_MEMORY_TARGET_MB: '100' }, error)
        expect(input.value).toBe('100')
        expect(container.textContent).toContain(error)
    })

    it('offers No limit and a typed limit for trace text, and shows the server refusal', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_OTEL_TRACES_CONTENT_MAX',
            label: 'Prompt and tool text limit',
            help: 'Sensitive. No limit (stored as 0) sends the full question and answer text to your collector.',
            type: 'select',
            options: [{ value: '0', label: 'No limit' }],
            custom: { label: 'Another limit', placeholder: '20000' },
            defaultLabel: '4,000 characters',
            defaultValue: '4000',
            value: '',
            effective: '4000',
            locked: false
        }
        const onDraft = jest.fn()
        const render = async (drafts, error) => {
            await act(async () => {
                root.render(
                    createElement(ThemeProvider, { theme: createTheme() }, createElement(SettingField, { setting, drafts, onDraft, error }))
                )
            })
        }

        await render({ CUTTLELY_OTEL_TRACES_CONTENT_MAX: '0' })
        const field = () => document.querySelector('[data-testid="setting-CUTTLELY_OTEL_TRACES_CONTENT_MAX"]')
        expect(field().textContent).toContain('No limit')
        expect(document.querySelector('input[aria-label="Prompt and tool text limit, Another limit"]')).toBeNull()

        await act(async () => {
            root.unmount()
        })
        root = createRoot(container)
        await render({ CUTTLELY_OTEL_TRACES_CONTENT_MAX: '20000' })
        const typed = document.querySelector('input[aria-label="Prompt and tool text limit, Another limit"]')
        expect(typed.value).toBe('20000')
        expect(typed.placeholder).toBe('20000')

        await render({ CUTTLELY_OTEL_TRACES_CONTENT_MAX: '4000' })
        expect(typed.value).toBe('4000')

        const refusal = 'Prompt and tool text limit: enter a whole number of characters greater than 0, or choose No limit.'
        await render({ CUTTLELY_OTEL_TRACES_CONTENT_MAX: 'lots' }, refusal)
        expect(field().textContent).toContain(refusal)
    })

    it('shows a saved trace text limit of 4000 as the Default item, not as Another limit', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_OTEL_TRACES_CONTENT_MAX',
            label: 'Prompt and tool text limit',
            help: 'Sensitive.',
            type: 'select',
            options: [{ value: '0', label: 'No limit' }],
            custom: { label: 'Another limit', placeholder: '20000' },
            defaultLabel: '4,000 characters',
            defaultValue: '4000',
            value: '4000',
            effective: '4000',
            source: 'panel',
            locked: false
        }
        await act(async () => {
            root.render(
                createElement(
                    ThemeProvider,
                    { theme: createTheme() },
                    createElement(SettingField, { setting, drafts: {}, onDraft: () => {} })
                )
            )
        })
        const field = document.querySelector('[data-testid="setting-CUTTLELY_OTEL_TRACES_CONTENT_MAX"]')
        expect(field.textContent).toContain('Default (4,000 characters)')
        expect(field.textContent).not.toContain('Another limit')
        expect(document.querySelector('input[aria-label="Prompt and tool text limit, Another limit"]')).toBeNull()
    })

    it('labels 0 as Unlimited with a strong warning, warns above 25, and says nothing at 10', async () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        const setting = {
            key: 'CUTTLELY_HERMES_MAX_CONCURRENT_RUNS',
            label: 'Maximum concurrent agent runs',
            help: 'How many agent runs at once.',
            type: 'number',
            integer: true,
            min: 0,
            max: 50,
            defaultLabel: '10',
            defaultValue: '10',
            zeroLabel: 'Unlimited',
            warnings: {
                zero: 'Unlimited can use all the memory and CPU.',
                above: { value: 25, message: 'More than 25 uses more memory and CPU.' }
            },
            value: '',
            effective: '10',
            source: 'default',
            locked: false,
            changed: false,
            section: 'runtime',
            group: 'Limits'
        }
        const show = async (drafts) => {
            await act(async () => {
                root.render(
                    createElement(
                        ThemeProvider,
                        { theme: createTheme() },
                        createElement(SettingField, { setting, drafts, onDraft: () => {} })
                    )
                )
            })
        }
        const warn = () => document.querySelector('[data-testid="warn-CUTTLELY_HERMES_MAX_CONCURRENT_RUNS"]')
        const zero = () => document.querySelector('[data-testid="zero-CUTTLELY_HERMES_MAX_CONCURRENT_RUNS"]')
        await show({})
        expect(warn()).toBeNull()
        expect(zero()).toBeNull()
        await show({ CUTTLELY_HERMES_MAX_CONCURRENT_RUNS: '0' })
        expect(zero().textContent).toBe('0 = Unlimited')
        expect(warn().textContent).toContain('Unlimited can use all the memory and CPU.')
        expect(warn().getAttribute('data-strong')).toBe('true')
        expect(warn().className).toMatch(/Error/)
        await show({ CUTTLELY_HERMES_MAX_CONCURRENT_RUNS: '26' })
        expect(zero()).toBeNull()
        expect(warn().textContent).toContain('More than 25 uses more memory and CPU.')
        expect(warn().getAttribute('data-strong')).toBe('false')
        await show({ CUTTLELY_HERMES_MAX_CONCURRENT_RUNS: '25' })
        expect(warn()).toBeNull()
    })
})

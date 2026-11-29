import { spawnSync } from 'child_process'
import { existsSync } from 'fs'
import { importVerifyPython, pdfProbeCommand } from './python'

describe('import verification Python', () => {
    test('uses the configured runtime Python', () => {
        expect(importVerifyPython({ HERMES_PYTHON: '/runtime/python' }, '/bundled/python', () => true)).toBe('/runtime/python')
    })

    test('uses the bundled runtime before the system Python', () => {
        expect(importVerifyPython({}, '/bundled/python', () => true)).toBe('/bundled/python')
        expect(importVerifyPython({}, '/bundled/python', () => false)).toBe('python3')
    })
    test('native verification uses only the installed renderer and keeps the operator path out of Python code', () => {
        const settings = { HERMES_PYTHON: '/old/runtime/python', CUTTLELY_NATIVE_REPORT_ASSETS: "/native/report assets with a quote '" }
        const native = pdfProbeCommand('render', settings, true)
        expect(native.executable).toBe('/usr/bin/python3')
        expect(native.args[0]).toBe('-ISB')
        expect(native.args.at(-1)).toBe(settings.CUTTLELY_NATIVE_REPORT_ASSETS)
        expect(native.args[2]).not.toContain(settings.CUTTLELY_NATIVE_REPORT_ASSETS)
        expect(native.env).not.toHaveProperty('HERMES_PYTHON')
        expect(pdfProbeCommand('available', settings, false)).toEqual({
            executable: settings.HERMES_PYTHON,
            args: ['-c', 'import reportlab'],
            env: settings
        })
    })

    const assetDir = process.env.CUTTLELY_NATIVE_REPORT_ASSETS || '/opt/cuttlely-report-assets'
    const testAssets = process.env.CUTTLELY_TEST_NATIVE_REPORTS_REQUIRED === '1' || existsSync(assetDir) ? test : test.skip
    testAssets('the native installation builds its PDF sample independently of the bundled Python', () => {
        for (const check of ['available', 'render'] as const) {
            const run = pdfProbeCommand(check, { HERMES_PYTHON: '/uninstalled/runtime', CUTTLELY_NATIVE_REPORT_ASSETS: assetDir }, true)
            expect(spawnSync(run.executable, run.args, { env: run.env, timeout: 8000 }).status).toBe(0)
        }
        const absent = pdfProbeCommand('available', { CUTTLELY_NATIVE_REPORT_ASSETS: '/missing-native-report-assets' }, true)
        expect(spawnSync(absent.executable, absent.args, { env: absent.env, timeout: 8000 }).status).not.toBe(0)
    })
})

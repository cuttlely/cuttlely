import { readBootState } from './safeboot'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { applyAdminSettings } from './apply'
import { startRecords } from './env-cli'
import { getView, saveChanges } from './service'
import { SETTINGS, KEPT_OUT, settingFor } from './registry'
import { effectiveValue, fileValuesToApply, resolveSettings } from './resolve'
import { checkValue } from './validate'

const key = 'CUTTLELY_MEMORY_TARGET_MB'

describe('server heap memory target', () => {
    it('is an editable startup setting in Advanced, with auto as the default', () => {
        const setting = settingFor(key)!
        expect(setting).toMatchObject({ section: 'advanced', group: 'Memory', defaultValue: 'auto' })
        expect(setting.fixed).toBeUndefined()
        expect(setting.envOnly).toBeUndefined()
        expect(setting.runtime).toBeUndefined()
        expect(setting.limit).toBeUndefined()
        expect(SETTINGS.filter((row) => row.key === key)).toHaveLength(1)
        expect(JSON.stringify(KEPT_OUT)).not.toContain(key)
    })

    it.each(['auto', '512', '1024', '32768', 512])('accepts %s', (value) => {
        expect(checkValue(settingFor(key)!, value)).toEqual({ ok: true, value: String(value) })
    })

    it.each(['100', 'abc', '-512', '512.5', '1e3', 'Infinity', '99999999999999999999'])('refuses %s', (value) => {
        expect(checkValue(settingFor(key)!, value)).toMatchObject({ ok: false, code: 'INVALID' })
    })

    it('clears to auto and loads saved targets unless the host set one', () => {
        const row = resolveSettings({ env: {} }).find((setting) => setting.key === key)!
        expect(effectiveValue(row)).toBe('auto')
        expect(checkValue(settingFor(key)!, '')).toEqual({ ok: true, value: '' })
        expect(fileValuesToApply({}, { [key]: '1024' })).toEqual({ [key]: '1024' })
        expect(fileValuesToApply({ [key]: '2048' }, { [key]: '1024' })).toEqual({})
    })
})

describe('saved memory target startup', () => {
    const folders: string[] = []
    const secret = 'test-key-not-a-real-secret-0123456789abcdef'
    function fixture(host: Record<string, string> = {}) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-memory-'))
        folders.push(root)
        const env = { CUTTLELY_DATA_DIR: root, CUTTLELY_SECRETKEY_OVERWRITE: secret, ...host }
        return { env, deps: { env, state: applyAdminSettings(env), key: async () => secret } }
    }
    afterEach(() => {
        for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true })
    })

    it('validates API writes, saves for restart, and passes the target to the next startup', async () => {
        const { env, deps } = fixture()
        for (const bad of ['100', 'abc']) {
            await expect(saveChanges(deps, { values: { [key]: bad } }, 'operator')).rejects.toMatchObject({ status: 400, key })
        }
        const saved = await saveChanges(deps, { values: { [key]: '1024' } }, 'operator')
        expect(saved.settings.find((row) => row.key === key)).toMatchObject({ effective: '1024', running: '', changed: true })
        expect(saved.restart.changed).toContain(key)
        expect(startRecords(env, null, () => undefined)).toContain(`${key}=1024`)
        const applied = { ...env, [key]: '1024', CUTTLELY_SETTINGS_HOST_KEYS: '', CUTTLELY_SETTINGS_APPLIED: '1' }
        const view = await getView({ env: applied, state: applyAdminSettings(applied), key: async () => secret })
        expect(view.settings.find((row) => row.key === key)).toMatchObject({ effective: '1024', running: '1024', changed: false })
    })

    it('hands dotenv and environment host targets to startup even when saved settings are ignored', () => {
        const { env } = fixture({ [key]: '2048', CUTTLELY_IGNORE_ADMIN_SETTINGS: 'true' })
        expect(startRecords(env, null, () => undefined)).toContain(`${key}=2048`)
        expect(startRecords(env, `${key}=512\n`, () => undefined)).toContain(`${key}=512`)
    })

    it('loads saved worker targets without incrementing web safe-boot failures or rolling back', async () => {
        const { env, deps } = fixture()
        await saveChanges(deps, { values: { [key]: '1024' } }, 'operator')
        const dir = path.join(env.CUTTLELY_DATA_DIR, 'settings')
        const before = readBootState(dir)
        for (let count = 0; count < 4; count++) {
            expect(startRecords(env, null, () => undefined, { start: false })).toContain(`${key}=1024`)
        }
        expect(readBootState(dir)).toEqual(before)
    })

    it('locks a host target in the UI and refuses a panel override', async () => {
        const { deps } = fixture({ [key]: '2048' })
        const view = await getView(deps)
        expect(view.settings.find((row) => row.key === key)).toMatchObject({ effective: '2048', locked: true, source: 'host' })
        await expect(saveChanges(deps, { values: { [key]: '1024' } }, 'operator')).rejects.toMatchObject({
            status: 400,
            errors: [{ key, message: expect.stringContaining('locked') }]
        })
    })
})

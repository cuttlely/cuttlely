import { initPostgresSettings, PostgresSettings, requireVerifiedSettingsSelection, SettingsStorageError } from './postgres'

test('a rejected PostgreSQL password permits ordinary outage health but refuses recovery and workers', () => {
    const env = { DATABASE_TYPE: 'postgres', DATABASE_HOST: 'localhost', DATABASE_NAME: 'fixture', DATABASE_USER: 'fixture' }
    const probe = jest.spyOn(PostgresSettings.prototype, 'hasDurableSettings').mockImplementation(() => {
        throw Object.assign(new SettingsStorageError(false), { code: '28P01' })
    })
    try {
        initPostgresSettings('.', env, true)
        expect(requireVerifiedSettingsSelection).toThrow(/could not be checked/)
        expect(() => initPostgresSettings('.', { ...env, CUTTLELY_COORDINATOR_RECOVERY: '1' }, true)).toThrow(SettingsStorageError)
        expect(() => initPostgresSettings('.', env)).toThrow(SettingsStorageError)
    } finally {
        probe.mockRestore()
        initPostgresSettings('.', {})
    }
})

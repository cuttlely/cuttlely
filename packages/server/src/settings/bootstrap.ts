// Imported first by every server command (commands/base.ts), so the admin settings file is in the environment
// before any module reads it. packages/server/.env is loaded here first and counts as host-set.
import './loadServerEnv'
import { retryRecoveryBoot } from './coordinatorRecovery'
import { applyAdminSettings, StartState } from './apply'
import { initPostgresSettings, postgresSettings, requireVerifiedSettingsSelection } from './postgres'
import { guardedEncryptionKeyOverwrite, requiresEncryptionKeyOverride } from './settingAlias'
import { settingsDir } from './store'

if (requiresEncryptionKeyOverride(process.env)) guardedEncryptionKeyOverwrite(process.env)
const dir = settingsDir()
try {
    initPostgresSettings(dir, process.env, process.argv[2] === 'start')
} catch (error) {
    retryRecoveryBoot(error)
    throw error
}

let state: StartState
try {
    requireVerifiedSettingsSelection()
    state = applyAdminSettings(process.env, { start: process.argv[2] === 'start' })
} catch (error) {
    retryRecoveryBoot(error)
    if (postgresSettings(dir) || process.env.CUTTLELY_CREDENTIAL_GENERATION) throw error
    state = {
        dir: '',
        ignored: false,
        byStartScript: false,
        hostKeys: [],
        atStart: {},
        applied: [],
        unreadable: [],
        problems: [`The settings file could not be applied (${error instanceof Error ? error.name : 'error'}).`]
    }
}

export const startState: StartState = state

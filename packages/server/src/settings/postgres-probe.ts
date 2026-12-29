// Read the effective database settings without starting safe boot or initializing a settings store.
import dotenv from 'dotenv'
import path from 'path'
import { isOnValue, IGNORE_VAR } from './apply'
import { applicationPostgresOptions } from './applicationPostgres'
import { PostgresSettings, settingsPostgresConnection } from './postgres'
import { fileValuesToApply } from './resolve'
import { encryptionKeySync, parseSettingsText, readSettingsFile, SETTINGS_FILE, settingsDir } from './store'

const { Client } = require('pg')

export function databaseEnvironment(env: NodeJS.ProcessEnv) {
    if (isOnValue(env[IGNORE_VAR])) return env
    const dir = settingsDir(env)
    const key = encryptionKeySync(env)
    const connection = settingsPostgresConnection(env)
    let values
    if (connection) {
        if (!connection.connectionString || !key) return env
        const store = new PostgresSettings({ connection, secret: key, generation: env.CUTTLELY_CREDENTIAL_GENERATION, dir })
        const raw = store.read(SETTINGS_FILE)
        if (!raw) return env
        values = parseSettingsText(raw, key).values
    } else values = readSettingsFile(dir, key).values
    return { ...env, ...fileValuesToApply(env, values) }
}

async function check(connection: Record<string, unknown>) {
    // Bound teardown too, including a proxy that never acknowledges the close.
    const deadline = setTimeout(() => process.exit(1), 5000)
    const client = new Client({ ...connection, connectionTimeoutMillis: 5000, query_timeout: 5000 })
    client.on('error', () => process.exit(1))
    await client.connect()
    await client.query('SELECT 1')
    await client.end()
    clearTimeout(deadline)
}

async function probe() {
    // Only flag names cross argv. Values stay in the environment and win over the package file.
    const flags = Object.fromEntries(
        process.argv
            .slice(2)
            .filter((name) => name.startsWith('DATABASE_'))
            .map((name) => [name, process.env[name]])
    )
    dotenv.config({ path: path.join(__dirname, '..', '..', '.env'), override: true })
    const settings = settingsPostgresConnection(process.env)
    if (settings?.connectionString) await check(settings)
    const env = { ...databaseEnvironment(process.env), ...flags }
    await check(applicationPostgresOptions(env))
}

if (require.main === module) {
    probe().then(
        () => process.exit(0),
        (error) => {
            if (['28P01', '28000', '3D000'].includes(error?.code)) return process.stdout.write('final', () => process.exit(1))
            process.exit(1)
        }
    )
}

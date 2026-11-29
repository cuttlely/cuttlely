// The operator inspects the same installed record that the API would select. The
// upgrade control row chooses the PostgreSQL or local side store; no migrations run.
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'
import { isDeepStrictEqual } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import { harnessPgConfig } from '../packages/harness/side-store-identity.mjs'
import { assertSavedHarnessName, getHarness } from '../packages/harness/store.mjs'

const server = createRequire(new URL('../packages/server/package.json', import.meta.url))
const unavailable = () => new Error('Installed roster unavailable')

export async function withInstalledRoster(input, inspect, needsApplication = true) {
    const name = assertSavedHarnessName(input)
    const dialect = process.env.DATABASE_TYPE || 'sqlite'
    async function view(read, readRoster) {
        const saved = await readRoster()
        if (!saved || saved.tryId || saved.name !== name) throw unavailable()
        const result = await inspect(saved, read)
        if (!isDeepStrictEqual(saved, await readRoster())) throw unavailable()
        return result
    }
    if (['sqlite', 'mysql', 'mariadb'].includes(dialect) && !needsApplication) return view(undefined, () => getHarness(name))
    if (!['sqlite', 'postgres'].includes(dialect))
        throw Object.assign(new Error('Installed search inspection supports SQLite and PostgreSQL application databases.'), {
            code: 'UNSUPPORTED_INSPECTION_DIALECT'
        })
    if (dialect === 'sqlite') {
        const db = new DatabaseSync(path.join(process.env.DATABASE_PATH ?? path.join(os.homedir(), '.cuttlely'), 'database.sqlite'), {
            readOnly: true
        })
        try {
            db.exec('BEGIN')
            return await view(
                (sql, args) => db.prepare(sql).get(...args),
                () => getHarness(name)
            )
        } finally {
            db.close()
        }
    }
    const client = new (server('pg').Client)({
        ...harnessPgConfig(),
        application_name: 'Cuttlely published search preflight',
        statement_timeout: 5000
    })
    await client.connect()
    try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
        const read = async (sql, args = []) => {
            let index = 0
            return (
                await client.query(
                    sql.replace(/\?/g, () => '$' + ++index),
                    args
                )
            ).rows[0]
        }
        // A completed cutover survives restarts independently of its original opt-in flag.
        // Transitional or missing control state is not proof of the current active roster.
        const tables = await read(
            "SELECT to_regclass('cuttlely_storage.upgrade') AS control, to_regclass('public.cuttlely_storage_installation') AS installed"
        )
        let phase
        if (tables.control) phase = (await read("SELECT state::jsonb->>'phase' AS phase FROM cuttlely_storage.upgrade WHERE id=1"))?.phase
        else if (!tables.installed && !['1', 'true'].includes(process.env.CUTTLELY_APP_DATABASE_STORES)) phase = 'sqlite'
        if (!['postgres', 'sqlite'].includes(phase)) throw unavailable()
        const readRoster =
            phase === 'postgres'
                ? async () => {
                      const row = await read('SELECT content FROM cuttlely_harness_queue.harness_records WHERE entry=?', [name + '.json'])
                      return row && JSON.parse(row.content)
                  }
                : () => getHarness(name)
        return await view(read, readRoster)
    } finally {
        await client.end()
    }
}

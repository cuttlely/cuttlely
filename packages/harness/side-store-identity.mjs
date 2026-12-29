import { createHash } from 'node:crypto'

export const queueWakeChannel = 'cuttlely_harness_queue_ready'

export function harnessSchema(scope) {
    return scope === 'queue'
        ? 'cuttlely_harness_queue'
        : 'cuttlely_session_' + createHash('sha256').update(scope).digest('hex').slice(0, 44)
}

export function harnessPgConfig(env = process.env) {
    const ssl = env.DATABASE_SSL_KEY_BASE64
        ? { ca: Buffer.from(env.DATABASE_SSL_KEY_BASE64, 'base64'), rejectUnauthorized: env.DATABASE_REJECT_UNAUTHORIZED === 'true' }
        : env.DATABASE_SSL === 'true'
    return {
        host: env.DATABASE_HOST,
        port: Number(env.DATABASE_PORT || 5432),
        database: env.DATABASE_NAME,
        user: env.DATABASE_USER,
        password: env.DATABASE_PASSWORD,
        ssl,
        application_name: 'Cuttlely side stores',
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 10000
    }
}

// Register only schemas initialized by this upgrade. The OID protects a later rollback against a replaced schema.
export async function registerSideSchema(query, schema) {
    const present = await query("SELECT to_regclass('cuttlely_storage.owned_schema') AS owned")
    if (!present.rows[0].owned) return
    await query(
        'INSERT INTO cuttlely_storage.owned_schema(name,oid) SELECT nspname,oid FROM pg_namespace WHERE nspname=$1 ON CONFLICT DO NOTHING',
        [schema]
    )
}

export const membershipLock = "pg_catalog.hashtextextended('cuttlely-side-store-instances',516)"
export const liveMembers = `SELECT pid FROM pg_catalog.pg_locks, (SELECT ${membershipLock} AS k) key
    WHERE locktype='advisory' AND database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND classid=(k>>32)::oid AND objid=(k & 4294967295)::oid AND objsubid=1 AND mode='ShareLock' AND granted`

// Use the writer's transaction. The shared lock prevents an exclusive transition between validation and commit.
export async function checkMembership(query, pid) {
    const rows = await query(
        `SELECT pg_catalog.pg_try_advisory_xact_lock_shared(${membershipLock}) AS held FROM (${liveMembers}) members WHERE pid=$1`,
        [pid]
    )
    if (!rows.length)
        throw Object.assign(new Error('The storage coordinator lost its PostgreSQL connection.'), { code: 'coordinator_connection_lost' })
    if (!rows[0].held) throw new Error('A storage transition blocked the transaction.')
}

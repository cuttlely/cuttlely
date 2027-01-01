// Keeps the synchronous harness queue/session API while PostgreSQL I/O runs on its own thread.
import { parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { harnessSchema, queueWakeChannel, registerSideSchema } from './side-store-identity.mjs'
import { claimedPayload, postgresHarnessDdl, turnLeaseStatements } from './side-store-schema.mjs'

const requireServer = createRequire(new URL('../server/package.json', import.meta.url))
const { Pool, Client, escapeIdentifier, escapeLiteral } = requireServer('pg')
const pool = new Pool(workerData)
pool.on('error', () => {})
const transactions = new Map()
const leases = new Map()
let rosterUsesRowLock = false
// One speculative allocation per worker, plus a distinct cross-worker advisory slot per scope.
// Uncommitted objects have a private namespace. No conversation data or published writer fence is held.
let preparingSession

function releaseAllocation(state, broken) {
    const client = state.client
    if (!client) return
    state.client = undefined
    client.removeListener('error', state.onError)
    client.release(broken)
}

function discardSession(state) {
    if (state !== preparingSession) return
    preparingSession = undefined
    clearTimeout(state.timer)
    releaseAllocation(state, true)
}

function prepareSession(scope, key) {
    if (
        preparingSession ||
        !/^profile:.+:[a-f0-9]{64}$/.test(scope) ||
        !/^[a-f0-9-]{36}$/.test(key) ||
        pool.waitingCount ||
        (pool.idleCount === 0 && pool.totalCount >= pool.options.max)
    )
        return
    const schema = harnessSchema(scope)
    const staging = 'cuttlely_prepare_' + key.replaceAll('-', '')
    const state = { scope, key, schema, staging }
    preparingSession = state
    state.timer = setTimeout(() => discardSession(state), 1500)
    state.timer.unref()
    state.ready = (async () => {
        const client = await pool.connect()
        if (preparingSession !== state) {
            client.release()
            return false
        }
        state.client = client
        state.onError = () => discardSession(state)
        client.on('error', state.onError)
        // Bound the server independently of JavaScript timers. Keep any tighter operator setting.
        // pg_settings supplies all three duration values in milliseconds.
        await client.query(`BEGIN ISOLATION LEVEL READ COMMITTED;
            SELECT pg_catalog.set_config(name,least(nullif(setting::int,0),1500)::text,true)
            FROM pg_catalog.pg_settings
            WHERE name IN ('statement_timeout','lock_timeout','idle_in_transaction_session_timeout')`)
        const slot = await client.query(
            `SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtext('cuttlely_session_alloc'), pg_catalog.hashtext($1)) AS ok, EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=$1) AS present`,
            [schema]
        )
        if (!slot.rows[0].ok || slot.rows[0].present) {
            await client.query('ROLLBACK')
            releaseAllocation(state, false)
            return false
        }
        await client.query(
            `CREATE SCHEMA ${escapeIdentifier(staging)}; SET LOCAL search_path TO ${escapeIdentifier(
                staging
            )}, pg_catalog; ${postgresHarnessDdl(scope)}`
        )
        return preparingSession === state
    })().catch(() => false)
    state.ready.then((ready) => {
        if (!ready) discardSession(state)
    })
}

async function adoptPreparedSession(scope, key) {
    const state = preparingSession
    if (!state || state.scope !== scope || state.key !== key || !(await state.ready) || preparingSession !== state) return false
    // A normal open never sees a provisional schema. Recheck under its published exclusive fence
    // after waiting for an independently running old or new writer, then use its committed namespace.
    const client = state.client
    clearTimeout(state.timer)
    try {
        await client.query(`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))`, [state.schema])
        if (
            (await client.query('SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=$1) AS present', [state.schema]))
                .rows[0].present
        ) {
            await client.query('ROLLBACK')
            return false
        }
        await client.query(`ALTER SCHEMA ${escapeIdentifier(state.staging)} RENAME TO ${escapeIdentifier(state.schema)}`)
        await registerSideSchema((sql, params = []) => client.query(sql, params), state.schema)
        await client.query('COMMIT')
        return true
    } catch {
        discardSession(state)
        return false
    } finally {
        if (preparingSession === state) {
            preparingSession = undefined
            releaseAllocation(state, false)
        }
    }
}

// Both stores use the same fixed lease mutations. This entry point never accepts SQL from its caller.
const postgresLeaseStatements = new Map(
    Object.entries(turnLeaseStatements).map(([action, statement]) => {
        let position = 0
        return [action, statement.replaceAll('?', () => '$' + ++position)]
    })
)

// Keep each statement separate so a queue operation starts with a new snapshot after its lock is held.
function transactionStart(scope, eventJobId, leaseWrite = false, freshSnapshot = false) {
    const schema = harnessSchema(scope)
    const schemaKey = `pg_catalog.hashtext(${escapeLiteral(schema)})`
    const append = typeof eventJobId === 'string'
    // Standalone lease writes use the unique session key and owner predicates. Explicit transactions retain the exclusive fence.
    const schemaLock = append || leaseWrite ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock'
    let lock = `SELECT pg_catalog.${schemaLock}(${schemaKey})`
    if (append) {
        lock += `; SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('cuttlely_harness_queue.job_events'), pg_catalog.hashtext(${escapeLiteral(
            eventJobId
        )}))`
    }
    const transaction = scope === 'queue' || freshSnapshot ? 'BEGIN ISOLATION LEVEL READ COMMITTED' : 'BEGIN'
    return `${transaction}; SET LOCAL search_path TO ${escapeIdentifier(schema)}, pg_catalog; ${lock}`
}

async function begin(scope, eventJobId, leaseWrite = false, freshSnapshot = false) {
    const client = await pool.connect()
    try {
        await client.query(transactionStart(scope, eventJobId, leaseWrite, freshSnapshot))
        return client
    } catch (error) {
        client.release(true)
        throw error
    }
}

async function finish(client, command) {
    try {
        await client.query(command)
    } catch (error) {
        client.release(true)
        throw error
    }
    client.release()
}

// One committed snapshot covers both the public events and terminal status. An accepted
// worker writes its final event before settling the job, so the final delta cannot be missed.
// The pooled connection retains the installation's search path. Resolve tables, aggregates and
// operators explicitly, just as the transactional queue path selects its own schema.
const queueSchema = harnessSchema('queue')
// Only the admitting process holds an inline waiter's context. Other jobs remain transferable.
const queueClaimFence = transactionStart('queue')
function claimSql(now, owner) {
    return `UPDATE jobs SET status='running', updated_at=${now}, inline_owner=NULL
        WHERE id=(SELECT id FROM jobs WHERE status='queued' AND (inline_owner IS NULL OR inline_owner=${owner})
                  ORDER BY created_at LIMIT 1)
          AND status='queued' RETURNING id,payload,cancel_requested`
}
// A subsequent SELECT gets a fresh snapshot after Cuttlely writers release the queue lock.
const queueReadFence = `SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
                        SELECT pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtext(${escapeLiteral(queueSchema)}));`

const pollSql = `SELECT w.poll_index,j.id,j.status,j.result,j.error_code,j.error_message,j.updated_at,j.cancel_requested,
           e.events,e.last_seq FROM ROWS FROM (
             pg_catalog.unnest($1::pg_catalog.text[]), pg_catalog.unnest($2::pg_catalog.int8[])
           ) WITH ORDINALITY AS w(job_id,after_seq,poll_index)
           JOIN ${queueSchema}.jobs j ON j.id OPERATOR(pg_catalog.=) w.job_id
           CROSS JOIN LATERAL (
             SELECT pg_catalog.array_agg(event ORDER BY seq) FILTER (WHERE event OPERATOR(pg_catalog.!~~) $3) AS events,
                    pg_catalog.max(seq) AS last_seq FROM ${queueSchema}.job_events
             WHERE job_id OPERATOR(pg_catalog.=) j.id AND seq OPERATOR(pg_catalog.>) w.after_seq) e`

// The PostgreSQL adapter wraps a standalone statement in the same schema-scoped
// writer transaction as immediate(). Keep one commit per visible event or private
// phase; the admitted state, sequence allocation and heartbeat share that lock.
const storeQueueEventSql = `WITH input (job_id, event, phase) AS (
        VALUES ($1::text, $2::text, $3::text)
    ), state AS (
        SELECT input.*, j.status, j.cancel_requested FROM input LEFT JOIN jobs j ON j.id = input.job_id
    ), permitted AS (
        SELECT job_id, event FROM state
        WHERE phase IS NULL OR (status = 'running' AND (cancel_requested = 0 OR phase = 'confirmed'))
    ), heartbeat AS (
        UPDATE jobs SET updated_at = $4 FROM permitted WHERE jobs.id = permitted.job_id
    ), appended AS (
        INSERT INTO job_events (job_id, seq, event)
        SELECT p.job_id, (SELECT COALESCE(MAX(seq), 0) + 1 FROM job_events WHERE job_id = p.job_id), p.event
        FROM permitted p
    )
    SELECT status, cancel_requested FROM state`

function normalizeBigInts(response) {
    for (const { name, dataTypeID } of response.fields) {
        if (dataTypeID !== 20) continue
        for (const row of response.rows) {
            if (row[name] === null) continue
            const value = Number(row[name])
            if (!Number.isSafeInteger(value)) throw new RangeError('Harness integer exceeds safe JavaScript range.')
            row[name] = value
        }
    }
}

async function pollJobs(params, deadline) {
    const client = await pool.connect()
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
        client.release()
        throw new Error('The queue read expired while waiting for a database connection.')
    }
    // A stalled observer must give its connection back without terminating live writers.
    let discarded = false
    const timeout = setTimeout(() => {
        discarded = true
        client.release(true)
    }, remaining)
    try {
        const response = await client.query(pollSql, params)
        normalizeBigInts(response)
        return response.rows
    } finally {
        clearTimeout(timeout)
        if (!discarded) client.release()
    }
}

async function execute({ scope, op, sql, params, owner, key, payload, usage, deadline, action, previous }) {
    if (op === 'open' && key && !action && !transactions.has(scope) && (await adoptPreparedSession(scope, key))) return true
    if (op === 'pollJobs') {
        if (scope !== 'queue') throw new Error('Job polling requires the queue store.')
        // Asynchronous observers always see a committed snapshot, even if this worker
        // currently holds another connection for a synchronous write transaction.
        return pollJobs(params, deadline)
    }
    if (op === 'saveRuntimeSetting' || op === 'restoreRuntimeSetting') {
        const client = await pool.connect()
        try {
            await client.query('BEGIN')
            await client.query('SET LOCAL synchronous_commit = on')
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,519))', ['setting/' + key])
            let result
            if (op === 'restoreRuntimeSetting') {
                // A later writer owns its bytes. Even an identical plaintext
                // edit has fresh ciphertext and cannot match this predicate.
                const restored =
                    previous === null
                        ? await client.query('DELETE FROM cuttlely_runtime.runtime_settings WHERE scope=$1 AND payload=$2', [
                              key,
                              Buffer.from(payload)
                          ])
                        : await client.query('UPDATE cuttlely_runtime.runtime_settings SET payload=$3 WHERE scope=$1 AND payload=$2', [
                              key,
                              Buffer.from(payload),
                              Buffer.from(previous)
                          ])
                result = restored.rowCount === 1
            } else {
                if (action === 'snapshot') {
                    const prior = await client.query('SELECT payload FROM cuttlely_runtime.runtime_settings WHERE scope=$1 FOR UPDATE', [
                        key
                    ])
                    result = prior.rows[0]?.payload ?? null
                }
                await client.query(
                    'INSERT INTO cuttlely_runtime.runtime_settings(scope,payload) VALUES($1,$2) ON CONFLICT(scope) DO UPDATE SET payload=excluded.payload',
                    [key, Buffer.from(payload)]
                )
            }
            await client.query('COMMIT')
            client.release()
            return result
        } catch (error) {
            client.release(true)
            throw error
        }
    }
    if (op === 'tryLease') {
        const client = new Client(workerData)
        client.on('error', () => {})
        try {
            await client.connect()
            const { rows } = await client.query('SELECT pg_try_advisory_lock(516,hashtext($1)) AS ok', ['try-profile:' + key])
            if (rows[0].ok) leases.set(owner, client)
            else await client.end()
            return rows[0].ok
        } catch (error) {
            await client.end().catch(() => {})
            throw error
        }
    }
    if (op === 'releaseLease') {
        await leases.get(owner)?.end()
        leases.delete(owner)
        return
    }
    if (op === 'begin' || op === 'beginTranscriptAppend') {
        const append = op === 'beginTranscriptAppend'
        if (append && scope === 'queue') throw new Error('Transcript appends require a session store.')
        if (transactions.has(scope)) throw new Error('Nested harness store transaction.')
        transactions.set(scope, await begin(scope, undefined, false, append))
        return
    }
    const active = transactions.get(scope)
    if (op === 'readJobCancellation') {
        if (scope !== 'queue') throw new Error('Job cancellation requires the queue store.')
        const select = `SELECT cancel_requested FROM ${queueSchema}.jobs WHERE id OPERATOR(pg_catalog.=) `
        const response = active
            ? await active.query(select + '$1::pg_catalog.text', [key])
            : (await pool.query(`${queueReadFence} ${select}${escapeLiteral(key)}::pg_catalog.text`)).at(-1)
        normalizeBigInts(response)
        return response.rows[0]?.cancel_requested === 1
    }
    if (op === 'readHarnessRecord') {
        if (scope !== 'queue') throw new Error('Harness records require the queue store.')
        const select = `SELECT content FROM ${queueSchema}.harness_records WHERE entry OPERATOR(pg_catalog.=) `
        if (active) return (await active.query(select + '$1::pg_catalog.text', [key])).rows[0]?.content ?? null

        // A simple query message is one implicit transaction. Acquire the writer's lock
        // and table locks first so the SELECT sees a committed publication, even from a direct SQL writer.
        // SHARE locks coexist among readers without writing or flushing WAL for a tuple lock.
        const row = select + escapeLiteral(key) + '::pg_catalog.text'
        if (!rosterUsesRowLock) {
            try {
                const results = await pool.query(`${queueReadFence} LOCK TABLE ${queueSchema}.harness_records IN SHARE MODE; ${row}`)
                return results.at(-1).rows[0]?.content ?? null
            } catch (error) {
                if (error.code !== '42501') throw error
            }
        }
        try {
            const results = await pool.query(`${queueReadFence} ${row} FOR SHARE`)
            rosterUsesRowLock = true
            const record = results.at(-1).rows[0]
            if (record) return record.content
            // Row-level security can permit SELECT but hide a row from a locking read.
        } catch (error) {
            if (error.code !== '42501') throw error
        }
        // An execution role can have only SELECT on a separately owned roster table.
        // The schema lock still orders reads after every Cuttlely publication, and the
        // SELECT checks the current grants and row policies on every lookup.
        const results = await pool.query(`${queueReadFence} ${row}`)
        return results.at(-1).rows[0]?.content ?? null
    }
    if (op === 'commit' || op === 'rollback') {
        if (!active) throw new Error('Missing harness store transaction.')
        transactions.delete(scope)
        return finish(active, op.toUpperCase())
    }
    if (op === 'creditUsage') {
        if (!active || scope !== 'queue') throw new Error('Usage requires the queue transaction.')
        // Resolve the application table with the install's normal PostgreSQL search path.
        // Failure is propagated so the claim and any model buckets roll back together.
        const { writeUsageLines } = requireServer('./dist/services/usage/store.js')
        // Do not let a locked workspace usage row hold the shared queue transaction. A durable
        // accepted job remains available for a bounded later settlement.
        await active.query(`SELECT set_config(name, LEAST(NULLIF(setting::int, 0),
            CASE name WHEN 'lock_timeout' THEN 250 ELSE 1000 END)::text, true)
            FROM pg_catalog.pg_settings WHERE name IN ('lock_timeout','statement_timeout')`)
        await active.query('SET LOCAL search_path TO DEFAULT')
        await writeUsageLines(
            { options: { type: 'postgres' }, query: (sql, args) => active.query(sql, args) },
            { ...usage, at: new Date(usage.at) }
        )
        await active.query(
            'SET LOCAL lock_timeout TO DEFAULT; SET LOCAL statement_timeout TO DEFAULT; SET LOCAL search_path TO ' +
                harnessSchema(scope) +
                ', pg_catalog'
        )
        return
    }
    const eventJobId = scope === 'queue' && op === 'appendJobEvent' ? params[0] : undefined
    const leaseWrite = op === 'writeTurnLease'
    if (leaseWrite) {
        if (scope !== 'queue' || !postgresLeaseStatements.has(action)) throw new Error('Invalid turn lease operation.')
        sql = postgresLeaseStatements.get(action)
    }
    const claim = op === 'claimQueuedJob'
    if (claim && (scope !== 'queue' || params?.length !== 1 || !Number.isSafeInteger(params[0]))) throw new Error('Invalid queue claim.')
    if (claim && action === 'poll' && !active) {
        // An idle timer can check committed work without taking the queue writer lock.
        // A positive observation still goes through the ordinary locked claim. A new
        // arrival after an empty snapshot wakes workers or is found on the next poll.
        const pending = await pool.query(
            `SELECT 1 FROM ${queueSchema}.jobs WHERE status OPERATOR(pg_catalog.=) 'queued'::pg_catalog.text
             AND (inline_owner IS NULL OR inline_owner OPERATOR(pg_catalog.=) $1) LIMIT 1`,
            [owner]
        )
        if (pending.rowCount === 0) return
    }
    const client = active || (claim ? await pool.connect() : await begin(scope, eventJobId, leaseWrite, op === 'open'))
    let result
    try {
        if (claim) {
            const response = active
                ? await client.query(claimSql('$1', '$2'), [params[0], owner])
                : (await client.query(`${queueClaimFence}; ${claimSql(params[0], owner ? escapeLiteral(owner) : 'NULL')}`)).at(-1)
            normalizeBigInts(response)
            result = response.rows[0]
            if (result && owner) {
                // The claim holds the row lock until both writes commit.
                result.payload = claimedPayload(result.payload, owner)
                const stamped = await client.query('UPDATE jobs SET payload=$1 WHERE id=$2', [result.payload, result.id])
                if (stamped.rowCount !== 1) throw new Error('Could not record the harness job owner.')
            }
        } else if (op === 'appendJobEvent') {
            if (scope !== 'queue') throw new Error('Job events require the queue store.')
            // A contended writer's heartbeat starts after taking the queue lock.
            const response = await client.query(storeQueueEventSql, [...params, Date.now()])
            normalizeBigInts(response)
            result = response.rows[0]
        } else if (op === 'open') {
            const schema = harnessSchema(scope)
            // A new reader sees the previous writer after acquiring the schema fence. Missing
            // scopes stay missing until a real write; existing scopes still run their upgrade DDL.
            // A catalog relation scan takes a current snapshot after the advisory wait. A cached
            // negative to_regnamespace() lookup can survive a peer's commit and race CREATE SCHEMA.
            const present = (await client.query('SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname=$1', [schema])).rowCount > 0
            if (!present && action === 'existing') {
                result = false
            } else {
                const create = present ? '' : `CREATE SCHEMA IF NOT EXISTS ${escapeIdentifier(schema)}; `
                await client.query(create + postgresHarnessDdl(scope))
                await registerSideSchema((sql, params = []) => client.query(sql, params), schema)
            }
        } else if (op === 'dropDraft') {
            if (!/^draft:[a-f0-9]{64}$/.test(scope)) throw new Error('Invalid draft scope.')
            const schema = harnessSchema(scope)
            if ((await client.query('SELECT to_regclass($1) AS present', [schema + '.sessions'])).rows[0].present) {
                await client.query(
                    'TRUNCATE ' +
                        ['messages', 'memory', 'answer_context', 'managed_file_workspaces', 'sessions']
                            .map((name) => schema + '.' + name)
                            .join(',')
                )
            }
        } else {
            const response = await client.query(sql, params)
            normalizeBigInts(response)
            result = op === 'run' || leaseWrite ? { changes: response.rowCount } : op === 'get' ? response.rows[0] : response.rows
        }
    } catch (error) {
        if (!active) await finish(client, 'ROLLBACK')
        throw error
    }
    if (!active) await finish(client, 'COMMIT')
    return result
}

let notifying = false
let retryNotifyAfter = 0
async function notifyQueue() {
    if (notifying || Date.now() < retryNotifyAfter) return
    notifying = true
    try {
        // Separate from the insert transaction so a denied or unsupported NOTIFY cannot fail admission.
        await pool.query('NOTIFY ' + queueWakeChannel)
    } catch {
        retryNotifyAfter = Date.now() + 30000
    } finally {
        notifying = false
    }
}

parentPort.on('message', async ({ request, port, ready, notifyQueue: hint, prepareTranscript, discardTranscript }) => {
    if (prepareTranscript) return prepareSession(prepareTranscript.scope, prepareTranscript.key)
    if (discardTranscript) {
        if (preparingSession?.key === discardTranscript) discardSession(preparingSession)
        return
    }
    if (hint) return notifyQueue()
    try {
        port.postMessage({ value: await execute(request) })
    } catch (error) {
        port.postMessage({ error: { message: 'Harness PostgreSQL operation failed.', code: error.code } })
    } finally {
        if (ready) {
            Atomics.store(ready, 0, 1)
            Atomics.notify(ready, 0)
        }
        port.close()
    }
})

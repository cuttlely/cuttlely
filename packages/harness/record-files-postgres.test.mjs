import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { MessageChannel, Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { createTestDatabase, skipReason } from '../etl/check/pg-source.mjs'
import { configureHarnessPostgres, harnessRecordDatabase } from './side-store-postgres.mjs'
import { getHarness } from './store.mjs'
import { readRecord, recordEntries, recordExists, removeRecord, restoreRecord, stageRecord, writeRecord } from './record-files.mjs'

const name = 'roster-qa'
const entry = name + '.json'
const schema = 'cuttlely_harness_queue'
const table = schema + '.harness_records'
const original = { name, workspaceId: 'first', canvasId: 'first', createdAt: '2026-01-01' }
const replacement = { name, workspaceId: 'second', canvasId: 'second', createdAt: '2026-01-02' }

if (!isMainThread) {
    configureHarnessPostgres(workerData)
    harnessRecordDatabase()
    parentPort.on('message', () => {
        try {
            parentPort.postMessage({ record: getHarness(name) })
        } catch (error) {
            parentPort.postMessage({ error: error.code || error.message })
        }
    })
    parentPort.postMessage({ ready: true })
} else {
    function storageFixture(t) {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-files-'))
        const previous = process.env.CUTTLELY_DATA_DIR
        t.after(() => {
            if (previous === undefined) delete process.env.CUTTLELY_DATA_DIR
            else process.env.CUTTLELY_DATA_DIR = previous
            fs.rmSync(root, { force: true, recursive: true })
        })
        return root
    }

    test('local records keep legacy basenames, exact bytes and staging in the selected data directory', (t) => {
        const root = storageFixture(t)
        const first = path.join(root, 'first')
        const second = path.join(root, 'second')
        const name = 'Legacy-Team_9' + 'A'.repeat(51)
        const entry = name + '.json'
        const staged = entry + '.deleting'
        const content = '{"text":"Café ☕"}\n'
        process.env.CUTTLELY_DATA_DIR = first
        assert.equal(readRecord(entry), null)
        writeRecord(entry, content)
        assert.equal(readRecord(entry), content)
        assert.deepEqual(recordEntries(), [entry])
        for (const rejected of ['../outside.json', path.join(root, 'outside.json'), 'nested/file.json', 'nested\\file.json', [entry]]) {
            assert.throws(() => readRecord(rejected), /Invalid harness record name/)
            assert.throws(() => writeRecord(rejected, content), /Invalid harness record name/)
        }
        assert.equal(fs.existsSync(path.join(root, 'outside.json')), false)

        const location = path.join(first, 'harnesses', entry)
        if (process.platform !== 'win32') fs.chmodSync(location, 0o600)
        stageRecord(name)
        assert.equal(readRecord(entry), null)
        assert.equal(readRecord(staged), content)
        restoreRecord(name)
        assert.equal(fs.readFileSync(location, 'utf8'), content)
        if (process.platform !== 'win32') assert.equal(fs.statSync(location).mode & 0o777, 0o600)
        assert.equal(recordExists(staged), false)
        stageRecord(name)
        writeRecord(entry, '{}')
        restoreRecord(name)
        assert.equal(readRecord(entry), '{}')
        assert.equal(recordExists(staged), false)

        process.env.CUTTLELY_DATA_DIR = second
        assert.equal(readRecord(entry), null)
        writeRecord(entry, content)
        removeRecord(entry)
        assert.equal(recordExists(entry), false)
        process.env.CUTTLELY_DATA_DIR = first
        assert.equal(readRecord(entry), '{}')
    })

    test(
        'local record reads and writes refuse linked entries while allowing an operator-selected data mount',
        { skip: process.platform !== 'linux' },
        (t) => {
            const root = storageFixture(t)
            const data = path.join(root, 'data')
            const store = path.join(data, 'harnesses')
            const mount = path.join(root, 'mount')
            const outside = path.join(root, 'outside.json')
            fs.mkdirSync(store, { recursive: true })
            fs.symlinkSync(data, mount, 'dir')
            fs.writeFileSync(outside, 'untouched')
            process.env.CUTTLELY_DATA_DIR = mount
            writeRecord('Good.json', '{}')
            assert.equal(fs.readFileSync(path.join(store, 'Good.json'), 'utf8'), '{}')
            fs.symlinkSync(outside, path.join(store, 'Linked.json'))
            assert.throws(() => readRecord('Linked.json'), { code: 'ELOOP' })
            assert.throws(() => writeRecord('Linked.json', 'replacement'), { code: 'ELOOP' })
            fs.symlinkSync(outside, path.join(store, 'Staged.json.deleting'))
            assert.throws(() => restoreRecord('Staged'), { code: 'ELOOP' })
            assert.equal(recordExists('Staged.json'), false)
            assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched')

            fs.renameSync(store, path.join(data, 'original'))
            fs.symlinkSync(root, store, 'dir')
            assert.throws(() => recordEntries(), /record directory must be a real directory/)
            assert.throws(() => readRecord('Outside.json'), /record directory must be a real directory/)
            assert.throws(() => writeRecord('Outside.json', 'replacement'), /record directory must be a real directory/)
            assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched')
        }
    )

    test('roster reads respect outstanding publications, staged deletions and their own transaction', { skip: skipReason }, async () => {
        const fixture = await createTestDatabase()
        const { Client } = createRequire(new URL('../server/package.json', import.meta.url))('pg')
        const writer = new Client(fixture.connection)
        const observer = new Client(fixture.connection)
        let reader, columnReader
        const insert = (record) => writer.query(`INSERT INTO ${table}(entry,content) VALUES ($1,$2)`, [entry, JSON.stringify(record)])
        async function waitForLock(event) {
            const sql = "SELECT wait_event FROM pg_catalog.pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'"
            for (let i = 0; i < 150; i++) {
                if ((await observer.query(sql, ['qa-roster-reader'])).rows.some((row) => row.wait_event === event)) return
                await delay(10)
            }
            assert.fail('Independent reader did not wait on the pending publication.')
        }
        function startRead() {
            const result = once(reader, 'message')
            reader.postMessage('read')
            return result.then(([reply]) => {
                assert.equal(reply.error, undefined)
                return reply.record
            })
        }
        try {
            await writer.connect()
            await observer.connect()
            configureHarnessPostgres(fixture.connection)
            const store = harnessRecordDatabase()
            reader = new Worker(new URL(import.meta.url), {
                workerData: {
                    ...fixture.connection,
                    application_name: 'qa-roster-reader',
                    options: '-c search_path=pg_catalog -c default_transaction_isolation=repeatable\\ read'
                }
            })
            assert.deepEqual((await once(reader, 'message'))[0], { ready: true })
            for (const change of ['revoke', 'rollback', 'replacement']) {
                await writer.query(`DELETE FROM ${table}`)
                await insert(original)
                await writer.query('BEGIN')
                await writer.query('SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))', [schema])
                if (change !== 'replacement') await writer.query(`DELETE FROM ${table} WHERE entry=$1`, [entry])
                const pending = startRead()
                await waitForLock('advisory')
                if (change === 'replacement') {
                    // A publisher can acquire the schema lock before touching a row.
                    await writer.query(`DELETE FROM ${table} WHERE entry=$1`, [entry])
                    await insert(replacement)
                }
                await writer.query(change === 'rollback' ? 'ROLLBACK' : 'COMMIT')
                const expected = { revoke: null, rollback: original, replacement }
                assert.deepEqual(await pending, expected[change])
            }

            await writer.query('BEGIN')
            await writer.query(`UPDATE ${table} SET content=$1 WHERE entry=$2`, [JSON.stringify(original), entry])
            const rowRead = startRead()
            await waitForLock('relation')
            await writer.query('COMMIT')
            assert.deepEqual(await rowRead, original)

            await writer.query('BEGIN')
            await writer.query('SELECT pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtext($1))', [schema])
            await writer.query(`SELECT content FROM ${table} WHERE entry=$1 FOR SHARE`, [entry])
            assert.deepEqual(await startRead(), original)
            await writer.query('COMMIT')
            // A previously row-locked roster is still visible to readers after an upgrade.
            assert.deepEqual(await startRead(), original)

            store.exec('BEGIN')
            try {
                store.prepare('UPDATE harness_records SET content=? WHERE entry=?').run(JSON.stringify(replacement), entry)
                assert.deepEqual(getHarness(name), replacement)
                const external = await observer.query(`SELECT content FROM ${table} WHERE entry=$1`, [entry])
                assert.deepEqual(JSON.parse(external.rows[0].content), original)
            } finally {
                store.exec('ROLLBACK')
            }
            assert.deepEqual(getHarness(name), original)

            // pg_database_owner is scoped to this disposable database; the application role owns the table.
            await writer.query(`GRANT USAGE ON SCHEMA ${schema} TO pg_database_owner`)
            await writer.query(`GRANT SELECT, UPDATE (content) ON ${table} TO pg_database_owner`)
            columnReader = new Worker(new URL('./side-store-worker.mjs', import.meta.url), {
                workerData: { ...fixture.connection, application_name: 'qa-roster-reader', options: '-c role=pg_database_owner' }
            })
            async function restrictedRead() {
                const { port1, port2 } = new MessageChannel()
                try {
                    const reply = once(port1, 'message')
                    columnReader.postMessage({ request: { scope: 'queue', op: 'readHarnessRecord', key: entry }, port: port2 }, [port2])
                    return (await reply)[0]
                } finally {
                    port1.close()
                }
            }
            await writer.query('BEGIN')
            await writer.query(`UPDATE ${table} SET content=$1 WHERE entry=$2`, [JSON.stringify(replacement), entry])
            const columnRead = restrictedRead()
            await waitForLock('transactionid')
            await writer.query('COMMIT')
            assert.deepEqual(JSON.parse((await columnRead).value), replacement)
            assert.deepEqual(JSON.parse((await restrictedRead()).value), replacement)

            await writer.query(`REVOKE UPDATE (content) ON ${table} FROM pg_database_owner`)
            // The existing connection now has SELECT only. A fresh execution worker has the same access.
            assert.deepEqual(JSON.parse((await restrictedRead()).value), replacement)
            await columnReader.terminate()
            columnReader = new Worker(new URL('./side-store-worker.mjs', import.meta.url), {
                workerData: { ...fixture.connection, application_name: 'qa-roster-reader', options: '-c role=pg_database_owner' }
            })
            assert.deepEqual(JSON.parse((await restrictedRead()).value), replacement)

            for (const change of ['rollback', 'revoke', 'replacement']) {
                await writer.query('BEGIN')
                await writer.query('SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))', [schema])
                await writer.query(`DELETE FROM ${table} WHERE entry=$1`, [entry])
                const pending = restrictedRead()
                await waitForLock('advisory')
                if (change === 'replacement') await insert(original)
                await writer.query(change === 'rollback' ? 'ROLLBACK' : 'COMMIT')
                const expected = { rollback: replacement, revoke: null, replacement: original }
                const reply = await pending
                assert.equal(reply.error, undefined)
                assert.deepEqual(JSON.parse(reply.value), expected[change])
            }

            // A direct SQL writer does not take the publication lock. As on the released
            // read-only path, readers see its old committed row until the new one commits.
            await writer.query('BEGIN')
            await writer.query(`UPDATE ${table} SET content=$1 WHERE entry=$2`, [JSON.stringify(replacement), entry])
            assert.deepEqual(JSON.parse((await restrictedRead()).value), original)
            await writer.query('COMMIT')
            assert.deepEqual(JSON.parse((await restrictedRead()).value), replacement)
            // PostgreSQL also applies the row's UPDATE policy to SELECT FOR SHARE.
            await writer.query(`GRANT UPDATE (content) ON ${table} TO pg_database_owner`)
            await writer.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
            await writer.query(`CREATE POLICY qa_roster_visible ON ${table} FOR SELECT TO pg_database_owner USING (true)`)
            assert.deepEqual(JSON.parse((await restrictedRead()).value), replacement)
            await writer.query(`ALTER POLICY qa_roster_visible ON ${table} USING (false)`)
            assert.deepEqual(await restrictedRead(), { value: null })
            await writer.query(`REVOKE SELECT ON ${table} FROM pg_database_owner`)
            const denied = await restrictedRead()
            assert.equal(denied.error?.code, '42501')
            assert.equal(denied.value, undefined)
        } finally {
            await writer.end()
            await columnReader?.terminate()
            await reader?.terminate()
            configureHarnessPostgres(undefined)
            await observer.end()
            await fixture.cleanup()
        }
    })
}

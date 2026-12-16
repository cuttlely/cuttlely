// Saved rosters and staged canvas deletions share one namespace on every web and worker instance.
import fs from 'node:fs'
import path from 'node:path'
import { harnessStoreDir } from './paths.mjs'
import { harnessUsesPostgres, harnessRecordDatabase } from './side-store-postgres.mjs'
import { assertStorageReady } from './side-store-maintenance.mjs'
import { HarnessError } from './errors.mjs'

export const recordEntry = /^[A-Za-z][A-Za-z0-9_-]{0,63}\.json(?:\.deleting)?$/
const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK } = fs.constants

function validateEntry(entry) {
    if (typeof entry !== 'string' || !recordEntry.test(entry)) throw new Error('Invalid harness record name.')
}

function localRoot() {
    const root = path.resolve(harnessStoreDir())
    // An operator can select a different data directory, but its harnesses child must be a real directory.
    const directory = fs.lstatSync(root, { throwIfNoEntry: false })
    if (directory && !directory.isDirectory()) throw new Error('The harness record directory must be a real directory.')
    return root
}

function localFile(entry) {
    const root = localRoot()
    const location = path.resolve(root, entry)
    if (!location.startsWith(root + path.sep)) throw new Error('Invalid harness record path.')
    return location
}

function withRegularFile(location, flags, use, mode) {
    // Keep the final open atomic on systems that support O_NOFOLLOW. The fallback still rejects an existing link.
    if (!O_NOFOLLOW) {
        const existing = fs.lstatSync(location, { throwIfNoEntry: false })
        if (existing && !existing.isFile()) throw new Error('The harness record must be a regular file.')
    }
    const fd = fs.openSync(location, flags | (O_NOFOLLOW || 0) | (O_NONBLOCK || 0), mode)
    try {
        const stat = fs.fstatSync(fd)
        if (!stat.isFile()) throw new Error('The harness record must be a regular file.')
        return use(fd, stat)
    } finally {
        fs.closeSync(fd)
    }
}

export function recordEntries() {
    if (harnessUsesPostgres())
        return harnessRecordDatabase()
            .prepare('SELECT entry FROM harness_records ORDER BY entry')
            .all()
            .map((r) => r.entry)
    return fs.readdirSync(localRoot())
}

export function readRecord(entry) {
    validateEntry(entry)
    if (harnessUsesPostgres()) return harnessRecordDatabase().readHarnessRecord(entry)
    try {
        return withRegularFile(localFile(entry), O_RDONLY, (fd) => fs.readFileSync(fd, 'utf8'))
    } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
    }
}

export function recordExists(entry) {
    validateEntry(entry)
    if (harnessUsesPostgres()) return Boolean(harnessRecordDatabase().prepare('SELECT 1 FROM harness_records WHERE entry=?').get(entry))
    return Boolean(fs.lstatSync(localFile(entry), { throwIfNoEntry: false }))
}

// Compare the bytes used for the ownership check with the live row in the same write.
export function writeRecord(entry, content, previous) {
    assertStorageReady()
    validateEntry(entry)
    if (!harnessUsesPostgres()) {
        const location = localFile(entry)
        fs.mkdirSync(path.dirname(location), { recursive: true })
        // An explicit absent snapshot is a creation precondition, just as
        // INSERT ... ON CONFLICT below is for a shared PostgreSQL store.
        withRegularFile(location, O_WRONLY | O_CREAT | (previous === null ? O_EXCL : 0), (fd) => {
            fs.ftruncateSync(fd, 0)
            fs.writeFileSync(fd, content)
        })
        return
    }
    const db = harnessRecordDatabase()
    db.exec('BEGIN')
    try {
        if (recordExists(entry + '.deleting')) throw new HarnessError('name_taken', 'The agent team is being deleted.', 409)
        const result =
            previous === null
                ? db.prepare('INSERT INTO harness_records(entry,content) VALUES(?,?) ON CONFLICT DO NOTHING').run(entry, content)
                : db.prepare('UPDATE harness_records SET content=? WHERE entry=? AND content=?').run(content, entry, previous)
        if (!result.changes) throw new HarnessError('name_taken', 'The agent team changed on another instance. Reload before saving.', 409)
        db.exec('COMMIT')
    } catch (error) {
        db.exec('ROLLBACK')
        throw error
    }
}

export function removeRecord(entry) {
    assertStorageReady()
    validateEntry(entry)
    if (harnessUsesPostgres()) harnessRecordDatabase().prepare('DELETE FROM harness_records WHERE entry=?').run(entry)
    else fs.rmSync(localFile(entry), { force: true })
}

export function stageRecord(name, expected) {
    assertStorageReady()
    const entry = name + '.json'
    validateEntry(entry)
    if (!harnessUsesPostgres()) return fs.renameSync(localFile(entry), localFile(entry + '.deleting'))
    const result = harnessRecordDatabase()
        .prepare('UPDATE harness_records SET entry=? WHERE entry=? AND content::jsonb=CAST(? AS jsonb)')
        .run(entry + '.deleting', entry, JSON.stringify(expected))
    if (!result.changes) throw new HarnessError('name_taken', 'The agent team changed on another instance. Reload before deleting.', 409)
}

export function restoreRecord(name) {
    assertStorageReady()
    const entry = name + '.json'
    const staged = entry + '.deleting'
    validateEntry(entry)
    if (!harnessUsesPostgres()) {
        const location = localFile(entry)
        const stagedLocation = localFile(staged)
        const { content, mode } = withRegularFile(stagedLocation, O_RDONLY, (fd, stat) => ({
            content: fs.readFileSync(fd),
            mode: stat.mode & 0o777
        }))
        try {
            withRegularFile(
                location,
                O_WRONLY | O_CREAT | O_EXCL,
                (fd) => {
                    try {
                        fs.writeFileSync(fd, content)
                    } catch (error) {
                        fs.rmSync(location, { force: true })
                        throw error
                    }
                },
                mode
            )
        } catch (error) {
            if (error.code !== 'EEXIST') throw error
        }
        fs.rmSync(stagedLocation, { force: true })
        return
    }
    const db = harnessRecordDatabase()
    db.exec('BEGIN')
    try {
        db.prepare(
            'INSERT INTO harness_records(entry,content) SELECT ?,content FROM harness_records WHERE entry=? ON CONFLICT DO NOTHING'
        ).run(entry, staged)
        db.prepare('DELETE FROM harness_records WHERE entry=?').run(staged)
        db.exec('COMMIT')
    } catch (error) {
        db.exec('ROLLBACK')
        throw error
    }
}

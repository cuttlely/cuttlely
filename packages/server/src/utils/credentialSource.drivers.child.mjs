// Proves credentialStampAsync reads the application repository for MySQL, MariaDB and
// default SQLite, even when SECRETKEY_PATH holds a different database file.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const requireFromHere = createRequire(import.meta.url)
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({
    module: 'commonjs',
    moduleResolution: 'node',
    esModuleInterop: true
})
requireFromHere('ts-node/register/transpile-only')
const { makeSource } = requireFromHere('./credentialSource.ts')

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'credential-drivers-'))
const secretPath = path.join(tempRoot, 'secret-path')
fs.mkdirSync(secretPath, { recursive: true })
const secretFile = path.join(secretPath, 'database.sqlite')
const stale = new DatabaseSync(secretFile)
stale.exec(
    'CREATE TABLE credential (id TEXT, name TEXT, credentialName TEXT, encryptedData TEXT, createdDate TEXT, updatedDate TEXT, workspaceId TEXT)'
)
stale
    .prepare(
        'INSERT INTO credential (id, name, credentialName, encryptedData, createdDate, updatedDate, workspaceId) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run('cred-app', 'stale', 'postgresApi', 'secret-bytes', '2026-01-01 00:00:00', 'from-secret-path', 'ws')
stale.close()

const previous = {
    DATABASE_TYPE: process.env.DATABASE_TYPE,
    SECRETKEY_PATH: process.env.SECRETKEY_PATH
}
process.env.SECRETKEY_PATH = secretPath

const storeUrl = pathToFileURL(path.resolve(import.meta.dirname, '../../../../packages/harness/credential-store.mjs')).href

const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
    }
    fs.rmSync(tempRoot, { recursive: true, force: true })
}

try {
    const { setCredentialSource, credentialStamp, credentialStampAsync } = await import(storeUrl)
    const cases = [
        { label: 'mysql', type: 'mysql', env: 'sqlite' },
        { label: 'mariadb', type: 'mariadb', env: 'postgres' },
        { label: 'default-sqlite', type: undefined, env: undefined }
    ]
    for (const item of cases) {
        if (item.env == null) delete process.env.DATABASE_TYPE
        else process.env.DATABASE_TYPE = item.env
        const updatedDate = new Date('2026-11-17T12:00:00.000Z')
        const rows = [{ id: 'cred-app', updatedDate }]
        const find = async () => rows
        const findOne = async () => ({ id: 'cred-app', credentialName: 'postgresApi', encryptedData: 'app-bytes' })
        const dataSource = { options: { type: item.type }, getRepository: () => ({ find, findOne }) }
        const source = makeSource(dataSource)
        assert.equal(source.dialect, item.type || 'sqlite')
        setCredentialSource(source)
        assert.equal(credentialStamp(['cred-app']), 'cred-app@from-secret-path')
        const stamp = await credentialStampAsync(['cred-app'])
        assert.equal(stamp, 'cred-app@2026-11-17T12:00:00.000Z')
        assert.equal(stamp.includes('from-secret-path'), false)
        const edited = new Date('2026-11-17T13:00:00.000Z')
        rows[0] = { id: 'cred-app', updatedDate: edited }
        assert.equal(await credentialStampAsync(['cred-app']), 'cred-app@2026-11-17T13:00:00.000Z')
        rows.length = 0
        assert.equal(await credentialStampAsync(['cred-app']), 'cred-app@missing')
        rows.push({ id: 'cred-app', updatedDate })
    }
    setCredentialSource(null)
    console.log('application credential driver assertions passed')
} finally {
    restore()
}

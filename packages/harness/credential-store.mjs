import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HarnessError } from './errors.mjs'

let pathOverride = null
let credentialSource = null

export function setFlowiseCredentialPaths(paths) {
    pathOverride = paths || null
}

export function setCredentialSource(source) {
    credentialSource = source || null
}

function appHome() {
    return process.env.SECRETKEY_PATH || path.join(os.homedir(), '.cuttlely')
}

function databasePath() {
    if (pathOverride?.database) return pathOverride.database
    if (process.env.CUTTLELY_FLOWISE_DB) return process.env.CUTTLELY_FLOWISE_DB
    return path.join(appHome(), 'database.sqlite')
}

function normalizedIds(credentialIds) {
    return [...new Set((credentialIds || []).map((id) => String(id || '').trim()).filter(Boolean))].sort()
}

function formatUpdatedDate(value) {
    if (value instanceof Date) return value.toISOString()
    return value
}

function formatStamp(ids, rows) {
    const dates = new Map(rows.map((row) => [row.id, formatUpdatedDate(row.updatedDate)]))
    return ids
        .map((id) => {
            // PostgreSQL returns UUID columns in canonical lowercase. Opaque IDs and SQLite text retain their spelling.
            const storedId =
                credentialSource?.dialect === 'postgres' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
                    ? id.toLowerCase()
                    : id
            return `${id}@${dates.get(storedId) ?? 'missing'}`
        })
        .join(',')
}

export function readCredentialRow(credentialId) {
    const file = databasePath()
    if (!fs.existsSync(file)) {
        throw new HarnessError('bad_credential', 'Credential store was not found.')
    }
    const db = new DatabaseSync(file, { readOnly: true })
    try {
        return db.prepare('SELECT id, credentialName, encryptedData FROM credential WHERE id = ?').get(credentialId) || null
    } finally {
        db.close()
    }
}

export function credentialStamp(credentialIds) {
    const ids = normalizedIds(credentialIds)
    if (!ids.length) return ''
    const file = databasePath()
    if (!fs.existsSync(file)) return ''
    const db = new DatabaseSync(file, { readOnly: true })
    try {
        const rows = db.prepare(`SELECT id, updatedDate FROM credential WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
        return ids.map((id) => `${id}@${rows.find((row) => row.id === id)?.updatedDate ?? 'missing'}`).join(',')
    } finally {
        db.close()
    }
}

function warnCredentialSourceFailed(ids, error) {
    const listed = Array.isArray(ids) ? ids.join(',') : String(ids || '')
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[harness] credential source failed for ${listed}: ${message}`)
}

export async function readCredentialRowAsync(id) {
    if (!credentialSource) return readCredentialRow(id)
    try {
        return await credentialSource.readRow(id)
    } catch (error) {
        warnCredentialSourceFailed(id, error)
        throw error
    }
}

export async function credentialStampAsync(ids) {
    const normalized = normalizedIds(ids)
    if (!normalized.length) return ''
    if (!credentialSource) return credentialStamp(normalized)
    try {
        const rows = await credentialSource.rows(normalized)
        return formatStamp(normalized, rows || [])
    } catch (error) {
        warnCredentialSourceFailed(normalized, error)
        return normalized.map((id) => `${id}@error`).join(',')
    }
}

export { flowiseNodeOptions } from './offline-options.mjs'

import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { createHash } from 'node:crypto'
import { DataSource, In, type EntityManager } from 'typeorm'
import { WorkspaceShared } from '../database/entities/identity/WorkspaceShared'
import { Credential } from '../database/entities/Credential'

// The server build targets CommonJS, and tsc rewrites import() into require().
// require() cannot load the ESM harness package, so keep a real dynamic import.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>

export type CredentialDialect = 'sqlite' | 'postgres' | 'mysql' | 'mariadb'

/** Unset and unknown types use the default SQLite application database. */
export function credentialDialect(databaseType: unknown): CredentialDialect {
    const type = String(databaseType ?? '')
        .trim()
        .toLowerCase()
    if (type === 'postgres' || type === 'mysql' || type === 'mariadb') return type
    return 'sqlite'
}

export function shouldRegisterCredentialSource(databaseType: unknown = process.env.DATABASE_TYPE): boolean {
    return ['sqlite', 'postgres', 'mysql', 'mariadb'].includes(credentialDialect(databaseType))
}

export function makeSource(dataSource: DataSource, CredentialEntity: typeof Credential = Credential) {
    const dialect = credentialDialect(dataSource.options?.type)
    return {
        dialect,
        async readRow(id: string) {
            const row = await dataSource.getRepository(CredentialEntity).findOne({
                where: { id },
                select: ['id', 'credentialName', 'encryptedData']
            })
            return row ? { id: row.id, credentialName: row.credentialName, encryptedData: row.encryptedData } : null
        },
        async rows(ids: string[]) {
            if (!ids.length) return []
            const found = await dataSource.getRepository(CredentialEntity).find({
                where: { id: In(ids) },
                select: ['id', 'updatedDate']
            })
            return found.map((row) => ({ id: row.id, updatedDate: row.updatedDate }))
        }
    }
}

async function loadCredentialStore() {
    let dir = __dirname
    for (let i = 0; i < 8; i += 1) {
        const candidates = [
            path.join(dir, 'packages', 'harness', 'credential-store.mjs'),
            path.join(dir, 'harness', 'credential-store.mjs')
        ]
        const candidate = candidates.find((item) => fs.existsSync(item))
        if (candidate) return importEsm(pathToFileURL(candidate).href)
        dir = path.dirname(dir)
    }
    throw new Error('Harness module credential-store.mjs was not found.')
}

export async function registerAppCredentialSource(dataSource: DataSource): Promise<void> {
    if (!shouldRegisterCredentialSource(dataSource.options?.type)) return
    const { setCredentialSource } = await loadCredentialStore()
    setCredentialSource(makeSource(dataSource))
}

export type ScopedCredential = Pick<Credential, 'id' | 'name' | 'credentialName' | 'workspaceId' | 'updatedDate'> & { revision?: string }

// Only return credentials already referenced by the locked target. Include same-name
// candidates in the ambiguity check, without loading their encrypted values.
export async function workspaceCredentialBindings(manager: EntityManager, workspaceId: string, ids: string[], hashContent = false) {
    if (!workspaceId || !ids.length || !manager.queryRunner?.isTransactionActive) throw new Error('Expected a locked credential scope.')
    const lock = manager.connection.options.type === 'postgres' ? { mode: 'pessimistic_read' as const } : undefined
    const shares = await manager
        .getRepository(WorkspaceShared)
        .find({ select: { sharedItemId: true }, where: { workspaceId, itemType: 'credential' }, lock })
    const sharedIds = new Set(shares.map((s) => s.sharedItemId))
    const repo = manager.getRepository(Credential)
    const granted = await repo.find({
        select: { id: true, name: true, credentialName: true, workspaceId: true, updatedDate: true, encryptedData: hashContent },
        where: [{ workspaceId, id: In(ids) }, { id: In(ids.filter((id) => sharedIds.has(id))) }],
        lock
    })
    const names = In(granted.map((row) => row.name))
    const visible = await repo.find({
        select: { id: true, name: true, credentialName: true },
        where: [
            { workspaceId, name: names },
            { id: In([...sharedIds]), name: names }
        ],
        lock
    })
    return {
        granted: granted.map(
            ({ encryptedData, ...row }): ScopedCredential =>
                hashContent ? { ...row, revision: createHash('sha256').update(encryptedData).digest('hex') } : row
        ),
        visible
    }
}

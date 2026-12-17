/**
 * Setup-code store against MySQL and MariaDB.
 * The suites that open a database run only when CUTTLELY_TEST_MYSQL_URL or
 * CUTTLELY_TEST_MARIADB_URL is set. Jest maps the typeorm package name to a stub,
 * so this file loads the real driver from its package path.
 */
import fs from 'fs'
import path from 'path'

// Use the same real TypeORM instance for DataSource and migration helpers such
// as TableColumn. The shared Jest stub lacks the migration constructors.
jest.mock('typeorm', () => {
    const fs = require('node:fs')
    const path = require('node:path')
    const { createRequire } = require('node:module')
    const candidates = [
        path.join(__dirname, '../../node_modules/typeorm/package.json'),
        path.join(__dirname, '../../../../node_modules/typeorm/package.json')
    ]
    const pkgPath = candidates.find((candidate) => fs.existsSync(candidate))
    if (!pkgPath) throw new Error('typeorm package was not found')
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { main?: string }
    const entry = path.join(path.dirname(pkgPath), pkg.main || 'index.js')
    return createRequire(pkgPath)(entry)
})

import { DataSource, Table, TableColumn, TableIndex } from 'typeorm'
import { mysqlMigrations } from '../database/migrations/mysql'
import { mariadbMigrations } from '../database/migrations/mariadb'
import { SqlIdentityStore, SqlSetupCodeStore } from './sqlStore'
import { SetupCodeRow } from './setupCode'
import { SetupCodeRejected } from './types'
import {
    consumeOidcTransaction,
    createOidcTransaction,
    createProviderLink,
    findProviderLink,
    migrateLegacyProviderLinks,
    oidcConfigurationFingerprint,
    readOidcConfiguration,
    saveOidcDraft
} from './oidcStore'

const SCRATCH = 'cuttlely_setup_code_live'
const HOUR = 60 * 60 * 1000

function hmac(char: string): string {
    return char.repeat(64)
}

function row(char: string, issuedAt: number, expiresAt: number): SetupCodeRow {
    return { codeHmac: hmac(char), issuedAt, expiresAt, consumedAt: null }
}

interface MysqlTarget {
    host: string
    port: number
    username: string
    password: string
}

function targetFrom(url: string): MysqlTarget {
    const parsed = new URL(url)
    return {
        host: parsed.hostname,
        port: Number(parsed.port || 3306),
        username: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password)
    }
}

describe('setup code sql', () => {
    it('loads the driver and migration constructors together even without database URLs', () => {
        for (const ctor of [DataSource, Table, TableColumn, TableIndex]) expect(typeof ctor).toBe('function')
    })

    it('writes MySQL and MariaDB setup rows in a transaction', () => {
        const source = fs.readFileSync(path.join(__dirname, 'sqlStore.ts'), 'utf8')
        expect(source.includes('@setup_keep')).toBe(false)
        expect(source.includes('INSERT IGNORE')).toBe(true)
        expect(source.includes('FOR UPDATE')).toBe(true)
        expect(source.includes('previousCodeHmac')).toBe(true)
        expect(source.includes('previousExpiresAt')).toBe(true)
    })
})

async function exercise(kind: 'mysql' | 'mariadb', url: string): Promise<void> {
    const target = targetFrom(url)
    const migrations = kind === 'mysql' ? mysqlMigrations : mariadbMigrations
    const common = {
        type: kind,
        host: target.host,
        port: target.port,
        username: target.username,
        password: target.password,
        charset: 'utf8mb4' as const,
        synchronize: false,
        migrationsRun: false,
        entities: [] as [],
        extra: { connectTimeout: 5000 }
    }
    const admin = new DataSource({ ...common, database: 'mysql' })
    await admin.initialize()
    let version = ''
    try {
        const versions: { version?: string; VERSION?: string }[] = await admin.query('SELECT VERSION() AS version')
        version = String(versions[0]?.version ?? versions[0]?.VERSION ?? '')
        console.info(`${kind} VERSION ${version}`)
        await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
        await admin.query(`CREATE DATABASE \`${SCRATCH}\` CHARACTER SET utf8mb4`)
    } finally {
        await admin.destroy()
    }

    const ds = new DataSource({ ...common, database: SCRATCH, migrations })
    const second = new DataSource({ ...common, database: SCRATCH })
    await ds.initialize()
    try {
        const applied = await ds.runMigrations()
        console.info(`${kind} migrations applied ${applied.length} of ${migrations.length}`)
        const tables: { name?: string }[] = await ds.query(
            `SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'identity_setup_code'`,
            [SCRATCH]
        )
        expect(tables.length).toBe(1)

        const cliColumns: { name: string }[] = await ds.query(
            `SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS name FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('chat_flow', 'flow_version_state', 'cli_flow_request')`,
            [SCRATCH]
        )
        expect(cliColumns.map(({ name }) => name)).toEqual(
            expect.arrayContaining([
                'chat_flow.liveGeneration',
                'chat_flow.liveIncarnation',
                'chat_flow.cliUnpublished',
                'flow_version_state.draftGeneration',
                'flow_version_state.cliDraftPrincipalId',
                'cli_flow_request.requestId',
                'cli_flow_request.policyHash'
            ])
        )

        const oidcTables: { name?: string }[] = await ds.query(
            `SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?, ?, ?)`,
            [
                SCRATCH,
                'identity_provider_link',
                'identity_oidc_configuration',
                'identity_oidc_transaction',
                'identity_provider_link_migration'
            ]
        )
        expect(oidcTables.map((table) => table.name).sort()).toEqual(
            [
                'identity_oidc_configuration',
                'identity_oidc_transaction',
                'identity_provider_link',
                'identity_provider_link_migration'
            ].sort()
        )

        const oidcInput = {
            issuer: 'https://id.example',
            clientId: 'mysql-family-client',
            clientSecretEnvVar: 'CUTTLELY_TEST_OIDC_CLIENT_SECRET',
            trustMissingEmailVerification: false,
            privateIssuerHosts: ['100.64.0.1'],
            fingerprint: '',
            discovery: null,
            health: 'unchecked' as const,
            healthError: null,
            checkedAt: null
        }
        oidcInput.fingerprint = oidcConfigurationFingerprint(oidcInput)
        await expect(saveOidcDraft(ds, oidcInput, 0)).resolves.toMatchObject({ version: 1, fingerprint: oidcInput.fingerprint })
        await expect(readOidcConfiguration(ds, 'draft')).resolves.toMatchObject({ privateIssuerHosts: ['100.64.0.1'] })

        await createOidcTransaction(ds, 'mysql-family-state', 'sealed-envelope', 1_000, 11_000)
        await expect(consumeOidcTransaction(ds, 'mysql-family-state', 2_000)).resolves.toBe('sealed-envelope')
        await expect(consumeOidcTransaction(ds, 'mysql-family-state', 2_001)).resolves.toBeNull()

        const providerLink = {
            providerKey: 'mysql-family-provider',
            subject: 'subject-1',
            userId: '00000000-0000-4000-8000-000000000099',
            emailAtLink: 'ada@example.com',
            assuranceBasis: 'email_verified'
        }
        await expect(createProviderLink(ds, providerLink, 3_000)).resolves.toBe('linked')
        await expect(findProviderLink(ds, providerLink.providerKey, providerLink.subject)).resolves.toMatchObject(providerLink)
        await expect(migrateLegacyProviderLinks(ds, { activeMethod: 'local', providerKey: null, warningKind: null })).resolves.toEqual({
            complete: true,
            migrated: 0,
            inert: 0,
            error: null
        })
        await expect(migrateLegacyProviderLinks(ds, { activeMethod: 'local', providerKey: null, warningKind: null })).resolves.toEqual({
            complete: true,
            migrated: 0,
            inert: 0,
            error: null
        })

        const store = new SqlSetupCodeStore(ds)
        const issuedAt = Date.parse('2026-10-20T12:00:00.000Z')
        const inserted = row('a', issuedAt, issuedAt + HOUR)
        expect(await store.save(inserted, null)).toBe('inserted')
        const blocked = row('b', issuedAt + 1, issuedAt + HOUR)
        expect(await store.save(blocked, hmac('c'))).toBe('kept')
        expect((await store.read())?.codeHmac).toBe(inserted.codeHmac)
        const replacedOwn = { ...inserted, expiresAt: issuedAt + 2 * HOUR }
        expect(await store.save(replacedOwn, inserted.codeHmac)).toBe('replaced')

        const staleIssued = replacedOwn.expiresAt
        const stale = row('d', staleIssued, staleIssued + 1000)
        expect(await store.save(stale, null)).toBe('replaced')

        await second.initialize()
        const copyA = new SqlSetupCodeStore(ds)
        const copyB = new SqlSetupCodeStore(second)
        await ds.query('DELETE FROM `identity_setup_code`')
        const emptyA = row('e', issuedAt, issuedAt + HOUR)
        const emptyB = row('f', issuedAt, issuedAt + HOUR)
        const emptyRace = (await Promise.all([copyA.save(emptyA, ''), copyB.save(emptyB, '')])).slice().sort()
        expect(emptyRace).toEqual(['inserted', 'kept'])
        const afterEmpty = await store.read()
        expect([emptyA.codeHmac, emptyB.codeHmac]).toContain(afterEmpty?.codeHmac)

        const expiredAt = Date.parse('2026-10-20T11:00:00.000Z')
        const held = await store.read()
        const expired = row('d', held!.expiresAt, expiredAt)
        expect(await store.save(expired, held!.codeHmac)).toBe('replaced')
        const left = row('1', expired.expiresAt, expired.expiresAt + HOUR)
        const right = row('2', expired.expiresAt, expired.expiresAt + HOUR)
        const expiryRace = (await Promise.all([copyA.save(left, ''), copyB.save(right, '')])).slice().sort()
        expect(expiryRace).toEqual(['kept', 'replaced'])
        const winner = await store.read()
        expect([left.codeHmac, right.codeHmac]).toContain(winner?.codeHmac)
        expect(winner?.consumedAt).toBeNull()

        const identity = new SqlIdentityStore(ds)
        const owner = await identity.createOwner(
            { email: 'owner@example.com', name: 'Owner', credential: 'fixture-credential', externalId: null },
            { consumeSetupHmac: winner!.codeHmac, now: winner!.issuedAt + 1 }
        )
        expect(owner.email).toBe('owner@example.com')
        expect((await store.read())?.consumedAt).toBe(winner!.issuedAt + 1)

        await ds.query('SET FOREIGN_KEY_CHECKS = 0')
        try {
            for (const table of [
                'workspace_user',
                'organization_user',
                'workspace',
                'role',
                'organization',
                'user',
                'identity_bootstrap'
            ]) {
                await ds.query(`DELETE FROM \`${table}\``)
            }
        } finally {
            await ds.query('SET FOREIGN_KEY_CHECKS = 1')
        }
        await expect(
            identity.createOwner(
                { email: 'owner@example.com', name: 'Owner', credential: 'fixture-credential', externalId: null },
                { consumeSetupHmac: winner!.codeHmac, now: winner!.issuedAt + 2 }
            )
        ).rejects.toBeInstanceOf(SetupCodeRejected)

        console.info(
            `${kind} RESULT version=${version} inserted kept replaced empty=${emptyRace.join(',')} expiry=${expiryRace.join(
                ','
            )} consumed=yes`
        )
    } finally {
        if (second.isInitialized) await second.destroy()
        if (ds.isInitialized) await ds.destroy()
        const cleanup = new DataSource({ ...common, database: 'mysql' })
        await cleanup.initialize()
        try {
            await cleanup.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
        } finally {
            await cleanup.destroy()
        }
    }
}

const mysqlUrl = process.env.CUTTLELY_TEST_MYSQL_URL
const mariadbUrl = process.env.CUTTLELY_TEST_MARIADB_URL

;(mysqlUrl ? describe : describe.skip)('mysql setup code store', () => {
    it('runs migrations and the setup-code paths', async () => {
        await exercise('mysql', mysqlUrl as string)
    }, 180_000)
})
;(mariadbUrl ? describe : describe.skip)('mariadb setup code store', () => {
    it('runs migrations and the setup-code paths', async () => {
        await exercise('mariadb', mariadbUrl as string)
    }, 180_000)
})

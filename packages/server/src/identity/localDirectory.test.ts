/**
 * Copyright 2026 The Cuttlely Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { builtInPermissionKeys, builtInPermissionJson, permissionsLowered } from './builtInRoles'
import { likeEscapeClause } from './likeEscape'
import { catalogKeys } from './permissionsCatalog'
import {
    DirectoryError,
    Sql,
    createEmailUser,
    createRole,
    deactivateUserInTransaction,
    deleteOrganizationUser,
    deleteRole,
    deleteWorkspace,
    deleteWorkspaceUser,
    endUserSession,
    endUserSessions,
    getWorkspace,
    listLocalUsers,
    listOrganizationUsers,
    listRoles,
    listUserSessions,
    listWorkspaceMemberships,
    listWorkspaces,
    pageFrom,
    setUserDisabled,
    updateOrganizationUser,
    updateRole,
    updateWorkspace,
    updateWorkspaceUserRole
} from './directory'

const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => {
        exec(sql: string): void
        close(): void
        prepare(sql: string): {
            all(...params: unknown[]): Record<string, unknown>[]
            get(...params: unknown[]): Record<string, unknown> | undefined
            run(...params: unknown[]): { changes: number }
        }
    }
}

const ORG = 'org-1'
const OWNER = 'owner-1'
const ADMIN = 'admin-user'
const TEAM = 'team-1'
const TEAM_B = 'team-2'

function memorySql(record?: string[]): { sql: Sql; db: InstanceType<typeof DatabaseSync> } {
    const db = new DatabaseSync(':memory:')
    const adminPermissions = builtInPermissionJson('admin')
    const builderPermissions = builtInPermissionJson('builder')
    const viewerPermissions = builtInPermissionJson('viewer')
    db.exec(`
        CREATE TABLE "user" (
            id text primary key, name text, email text unique, credential text, status text,
            "externalId" text, "createdBy" text, "updatedBy" text, "createdDate" text, "updatedDate" text,
            permissionVersion integer not null default 0
        );
        CREATE TABLE organization (id text primary key, name text);
        CREATE TABLE role (
            id text primary key, "organizationId" text, name text, description text, permissions text,
            "createdBy" text, "updatedBy" text, "updatedDate" text
        );
        CREATE TABLE workspace (
            id text primary key, name text, description text, "organizationId" text,
            "createdBy" text, "updatedBy" text, "updatedDate" text
        );
        CREATE TABLE organization_user (
            "organizationId" text, "userId" text, "roleId" text, status text,
            "createdBy" text, "updatedBy" text, "updatedDate" text,
            primary key ("organizationId", "userId")
        );
        CREATE TABLE workspace_user (
            "workspaceId" text, "userId" text, "roleId" text, status text, "lastLogin" text,
            "createdBy" text, "updatedBy" text, "updatedDate" text, primary key ("workspaceId", "userId")
        );
        CREATE TABLE identity_local_session (
            id text primary key, userId text, token text, expiresAt text, absoluteExpiresAt text,
            createdDate text, permissionVersion integer not null default 0
        );
        CREATE TABLE identity_action_link (
            id text primary key, tokenHash text unique, purpose text, organizationId text, workspaceId text,
            userId text, expiresAt text, usedAt text, consumeId text, createdBy text, createdDate text
        );
        CREATE TABLE identity_provider_link (
            providerKey text, subject text, userId text, emailAtLink text, assuranceBasis text, createdAt text,
            primary key (providerKey, subject)
        );
        CREATE TABLE audit_event (
            id text, type text, organizationId text, workspaceId text, userId text,
            actorId text, summary text, detail text, createdAt integer
        );
        CREATE TABLE identity_scim_user (
            id text primary key, organizationId text, userId text, deletedAt text
        );
        CREATE TABLE identity_scim_group (
            id text primary key, organizationId text, deletedAt text
        );
        CREATE TABLE identity_scim_mapping (
            id text primary key, organizationId text, groupId text, workspaceId text, roleId text
        );
        CREATE TABLE identity_scim_group_member (
            groupId text, scimUserId text, createdAt text, primary key (groupId, scimUserId)
        );
        CREATE TABLE identity_scim_assignment (
            mappingId text, userId text, workspaceId text, roleId text, createdAt text,
            primary key (mappingId, userId)
        );
        INSERT INTO organization (id, name) VALUES ('${ORG}', 'Cuttlely');
        INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES
            ('${OWNER}', 'Owner', 'owner@example.com', 'active', 0),
            ('${ADMIN}', 'Admin', 'admin@example.com', 'active', 0),
            ('member-1', 'Member', 'member@example.com', 'active', 0),
            ('viewer-1', 'Viewer', 'viewer@example.com', 'active', 0);
        INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
            ('role-owner', '${ORG}', 'owner', 'owner', '[]'),
            ('role-admin', NULL, 'admin', 'admin', '${adminPermissions}'),
            ('role-builder', NULL, 'builder', 'builder', '${builderPermissions}'),
            ('role-viewer', NULL, 'viewer', 'viewer', '${viewerPermissions}'),
            ('role-member', NULL, 'member', 'member', '[]');
        INSERT INTO workspace (id, name, "organizationId") VALUES
            ('${TEAM}', 'Default Workspace', '${ORG}'),
            ('${TEAM_B}', 'Other', '${ORG}');
        INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES
            ('${ORG}', '${OWNER}', 'role-owner', 'active'),
            ('${ORG}', '${ADMIN}', 'role-admin', 'active'),
            ('${ORG}', 'member-1', 'role-member', 'active'),
            ('${ORG}', 'viewer-1', 'role-viewer', 'active');
        INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES
            ('${TEAM}', '${OWNER}', 'role-owner', 'active'),
            ('${TEAM}', '${ADMIN}', 'role-admin', 'active'),
            ('${TEAM}', 'member-1', 'role-member', 'active'),
            ('${TEAM}', 'viewer-1', 'role-viewer', 'active'),
            ('${TEAM_B}', 'viewer-1', 'role-viewer', 'active');
    `)
    const query = async (statement: string, params: unknown[] = []) => {
        record?.push(statement)
        const prepared = db.prepare(statement)
        if (/^\s*(select|with)\b/i.test(statement)) return prepared.all(...params)
        prepared.run(...params)
        return []
    }
    let tail: Promise<unknown> = Promise.resolve()
    const sql: Sql = {
        type: 'sqlite',
        query,
        transaction: async (fn) => {
            const run = tail.then(() => fn(query))
            tail = run.then(
                () => undefined,
                () => undefined
            )
            return run
        }
    }
    return { sql, db }
}

const owner = { id: OWNER, organizationId: ORG, workspaceId: TEAM }
const admin = { id: ADMIN, organizationId: ORG, workspaceId: TEAM }

describe('built-in role permission matrix', () => {
    it('gives Owner and Admin the catalog, Builder a build set, and Viewer view keys', () => {
        const catalog = catalogKeys()
        const ownerKeys = builtInPermissionKeys('owner') || []
        const adminKeys = builtInPermissionKeys('admin') || []
        const builderKeys = builtInPermissionKeys('builder') || []
        const viewerKeys = builtInPermissionKeys('viewer') || []
        expect(ownerKeys).toEqual([...catalog].sort())
        expect(adminKeys).toEqual(ownerKeys)
        expect(adminKeys).toEqual(
            expect.arrayContaining(['users:manage', 'roles:manage', 'workspace:delete', 'logs:view', 'audit:view', 'chatflows:delete'])
        )
        expect(builderKeys).toEqual(expect.arrayContaining(['chatflows:view', 'chatflows:create', 'chatflows:update', 'chatflows:delete']))
        expect(builderKeys).not.toEqual(
            expect.arrayContaining(['users:manage', 'roles:manage', 'workspace:create', 'logs:view', 'audit:view'])
        )
        expect(viewerKeys.filter((key) => key !== 'dashflows:personal').every((key) => key.endsWith(':view'))).toBe(true)
        expect(viewerKeys).toContain('dashflows:view')
        expect(viewerKeys).toContain('dashflows:personal')
        expect(viewerKeys).toContain('chatflows:view')
        expect(viewerKeys).not.toContain('chatflows:create')
        expect(viewerKeys).not.toContain('logs:view')
        expect(viewerKeys).not.toContain('audit:view')
        for (const key of [...ownerKeys, ...builderKeys, ...viewerKeys]) expect(catalog).toContain(key)
        expect(permissionsLowered(['chatflows:view', 'chatflows:update'], ['chatflows:view'], false)).toBe(true)
        expect(permissionsLowered(['chatflows:view'], ['chatflows:view', 'chatflows:update'], false)).toBe(false)
        expect(permissionsLowered(['chatflows:view'], ['chatflows:view'], true)).toBe(true)
    })
})

describe('change a team role from User Management', () => {
    const roleOf = (db: InstanceType<typeof DatabaseSync>, userId: string, workspaceId = TEAM) =>
        db.prepare('SELECT "roleId" AS roleId FROM workspace_user WHERE "userId" = ? AND "workspaceId" = ?').all(userId, workspaceId)

    it('lets an admin change another person to a role they can grant', async () => {
        const { sql, db } = memorySql()
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-builder' })
        ).resolves.toEqual({
            id: 'member-1'
        })
        expect(roleOf(db, 'member-1')).toEqual([{ roleId: 'role-builder' }])
    })

    it('refuses the owner role from an admin', async () => {
        const { sql, db } = memorySql()
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-owner' })
        ).rejects.toMatchObject({ status: 403, message: 'Only an owner can assign the owner role' })
        expect(roleOf(db, 'member-1')).toEqual([{ roleId: 'role-member' }])
    })

    it('refuses a role with permissions the caller does not hold', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
                ('role-lead', '${ORG}', 'Lead', 'lead', '["workspace:update","users:manage","chatflows:view"]'),
                ('role-wide', '${ORG}', 'Wide', 'wide', '["chatflows:view","chatflows:delete"]');
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('lead-1', 'Avery Chen', 'avery.chen@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'lead-1', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', 'lead-1', 'role-lead', 'active');
        `)
        const lead = { id: 'lead-1', organizationId: ORG, workspaceId: TEAM }
        await expect(
            updateWorkspaceUserRole(sql, lead, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-wide' })
        ).rejects.toMatchObject({
            status: 403,
            message: 'You cannot grant a permission you do not have'
        })
        expect(roleOf(db, 'member-1')).toEqual([{ roleId: 'role-member' }])
    })

    it("refuses an admin change to the organization owner's role, even with a second owner", async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('owner-2', 'Second', 'second@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'owner-2', 'role-owner', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', 'owner-2', 'role-owner', 'active');
        `)
        for (const userId of [OWNER, 'owner-2']) {
            await expect(updateWorkspaceUserRole(sql, admin, { userId, workspaceId: TEAM, roleId: 'role-viewer' })).rejects.toMatchObject({
                status: 403,
                message: "The organization owner's role cannot be changed"
            })
            expect(roleOf(db, userId)).toEqual([{ roleId: 'role-owner' }])
        }
        expect(db.prepare('SELECT "roleId" AS roleId FROM organization_user WHERE "userId" = ?').all('owner-2')).toEqual([
            { roleId: 'role-owner' }
        ])
    })

    it("refuses a change to the caller's own row, owner or admin", async () => {
        const { sql, db } = memorySql()
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: ADMIN, workspaceId: TEAM, roleId: 'role-viewer' })
        ).rejects.toMatchObject({
            status: 403,
            message: 'You cannot change your own role'
        })
        await expect(updateWorkspaceUserRole(sql, owner, { userId: OWNER, workspaceId: TEAM, roleId: 'role-admin' })).rejects.toMatchObject(
            {
                status: 403,
                message: 'You cannot change your own role'
            }
        )
        expect(roleOf(db, ADMIN)).toEqual([{ roleId: 'role-admin' }])
        expect(roleOf(db, OWNER)).toEqual([{ roleId: 'role-owner' }])
    })

    const addLead = (db: InstanceType<typeof DatabaseSync>) => {
        db.exec(`
            INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
                ('role-lead', '${ORG}', 'Lead', 'lead', '["workspace:update","workspace:unlink-user","users:manage","chatflows:view"]');
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('lead-1', 'Avery Chen', 'avery.chen@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'lead-1', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', 'lead-1', 'role-lead', 'active');
        `)
        return { id: 'lead-1', organizationId: ORG, workspaceId: TEAM }
    }

    it('refuses a lead who tries to demote an admin, and still lets the lead change a member', async () => {
        const { sql, db } = memorySql()
        const lead = addLead(db)
        await expect(updateWorkspaceUserRole(sql, lead, { userId: ADMIN, workspaceId: TEAM, roleId: 'role-member' })).rejects.toMatchObject(
            {
                status: 403,
                message: 'You cannot change the role of someone with permissions you do not have'
            }
        )
        expect(roleOf(db, ADMIN)).toEqual([{ roleId: 'role-admin' }])
        await expect(updateWorkspaceUserRole(sql, lead, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-lead' })).resolves.toEqual({
            id: 'member-1'
        })
        expect(roleOf(db, 'member-1')).toEqual([{ roleId: 'role-lead' }])
    })

    it('refuses a lead who tries to remove an admin from the team, and still lets the lead remove a member', async () => {
        const { sql, db } = memorySql()
        const lead = addLead(db)
        await expect(deleteWorkspaceUser(sql, lead, TEAM, ADMIN)).rejects.toMatchObject({
            status: 403,
            message: 'You cannot remove someone with permissions you do not have'
        })
        expect(roleOf(db, ADMIN)).toEqual([{ roleId: 'role-admin' }])
        await expect(deleteWorkspaceUser(sql, lead, TEAM, 'member-1')).resolves.toEqual({ id: 'member-1' })
        expect(roleOf(db, 'member-1')).toEqual([])
    })

    it('refuses another team, a person not on the team, and a role from another organization', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO organization (id, name) VALUES ('org-2', 'Elsewhere');
            INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
                ('role-foreign', 'org-2', 'Foreign', 'foreign', '["chatflows:view"]');
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('only-b', 'Only B', 'only.b@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'only-b', 'role-viewer', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM_B}', 'only-b', 'role-viewer', 'active');
        `)
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'viewer-1', workspaceId: TEAM_B, roleId: 'role-builder' })
        ).rejects.toMatchObject({ status: 404, message: 'Team not found' })
        expect(roleOf(db, 'viewer-1', TEAM_B)).toEqual([{ roleId: 'role-viewer' }])
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'only-b', workspaceId: TEAM, roleId: 'role-builder' })
        ).rejects.toMatchObject({ status: 404, message: 'Workspace user not found' })
        expect(roleOf(db, 'only-b')).toEqual([])
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-foreign' })
        ).rejects.toMatchObject({ status: 400, message: 'Choose a role' })
        expect(roleOf(db, 'member-1')).toEqual([{ roleId: 'role-member' }])
    })
})

describe('local directory rules', () => {
    it('recovers a PostgreSQL transaction after an optional table is missing', async () => {
        const statements: string[] = []
        let aborted = false
        const query: Sql['query'] = async (statement) => {
            statements.push(statement)
            if (/^SAVEPOINT /i.test(statement)) return []
            if (/^ROLLBACK TO SAVEPOINT /i.test(statement)) {
                aborted = false
                return []
            }
            if (/^RELEASE SAVEPOINT /i.test(statement)) return []
            if (aborted) throw new Error('current transaction is aborted, commands ignored until end of transaction block')
            if (/UPDATE "apikey"/i.test(statement)) {
                aborted = true
                throw Object.assign(new Error('relation "apikey" does not exist'), { code: '42P01' })
            }
            if (/AS status FROM "organization_user"/i.test(statement)) return [{ status: 'disable' }]
            if (/SELECT "organizationId" AS organizationId FROM "organization_user"/i.test(statement)) return [{ organizationId: ORG }]
            if (/SELECT "userId" AS userId FROM "organization_user"/i.test(statement) && !/FOR UPDATE/i.test(statement)) {
                return [{ userId: 'member-1' }]
            }
            if (/SELECT ou\."userId" AS userId/i.test(statement)) return []
            return []
        }
        const sql: Sql = {
            type: 'postgres',
            query,
            transaction: async (fn) => fn((statement, params) => query(statement, params))
        }

        await sql.transaction(async (transactionQuery) => {
            await deactivateUserInTransaction(transactionQuery, sql, ORG, 'member-1')
            await transactionQuery('SELECT 1 AS continued')
        })

        const missingIndex = statements.findIndex((statement) => /UPDATE "apikey"/i.test(statement))
        const savepoint = statements[missingIndex - 1]
        const savepointName = savepoint.match(/^SAVEPOINT (identity_optional_[a-f0-9]+)$/i)?.[1]
        expect(savepointName).toBeTruthy()
        expect(statements.slice(missingIndex + 1, missingIndex + 3)).toEqual([
            `ROLLBACK TO SAVEPOINT ${savepointName}`,
            `RELEASE SAVEPOINT ${savepointName}`
        ])
        expect(statements).toContain('SELECT 1 AS continued')
    })

    it('rejects edits to built-in roles and a grant the caller does not hold', async () => {
        const { sql } = memorySql()
        await expect(updateRole(sql, admin, { id: 'role-admin', name: 'Admin2', permissions: '["chatflows:view"]' })).rejects.toMatchObject(
            {
                status: 403,
                message: 'Built-in roles cannot be changed'
            }
        )
        await expect(deleteRole(sql, admin, 'role-viewer', ORG)).rejects.toMatchObject({ status: 403 })
        await expect(updateRole(sql, admin, { id: 'role-owner', name: 'Owner2', permissions: '["chatflows:view"]' })).rejects.toMatchObject(
            {
                status: 403
            }
        )
        await expect(
            createRole(sql, admin, { name: 'admin', organizationId: ORG, permissions: '["chatflows:view"]' })
        ).rejects.toMatchObject({ status: 400 })
        const viewer = { id: 'viewer-1', organizationId: ORG, workspaceId: TEAM }
        await expect(
            createRole(sql, viewer, { name: 'Wide', organizationId: ORG, permissions: JSON.stringify(['users:manage']) })
        ).rejects.toMatchObject({ status: 403, message: 'You cannot grant a permission you do not have' })
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-owner' })
        ).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can assign the owner role'
        })
    })

    it('refuses unsafe updates and deletion for a mapped role while allowing an unrelated permission update', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO role (id, "organizationId", name, description, permissions)
                VALUES ('role-mapped', '${ORG}', 'mapped', 'mapped', '["chatflows:view"]');
            INSERT INTO identity_scim_group (id, organizationId, deletedAt) VALUES ('group-mapped', '${ORG}', NULL);
            INSERT INTO identity_scim_mapping (id, organizationId, groupId, workspaceId, roleId)
                VALUES ('mapping-role', '${ORG}', 'group-mapped', '${TEAM_B}', 'role-mapped');
        `)
        await expect(
            updateRole(sql, owner, {
                id: 'role-mapped',
                name: 'mapped',
                permissions: '["chatflows:view","authentication:manage"]'
            })
        ).rejects.toMatchObject({
            status: 409,
            message: 'This role is used by a SCIM mapping and cannot become an Owner or Auth / SSO administration role'
        })
        await expect(
            updateRole(sql, owner, {
                id: 'role-mapped',
                name: 'mapped',
                permissions: '["chatflows:view","chatflows:update"]'
            })
        ).resolves.toMatchObject({ id: 'role-mapped' })
        await expect(deleteRole(sql, owner, 'role-mapped', ORG)).rejects.toMatchObject({
            status: 409,
            message: 'Remove the SCIM mapping before deleting this role'
        })
        expect(
            db
                .prepare("SELECT COUNT(*) AS count FROM audit_event WHERE type = 'role_change' AND summary = 'SCIM-managed change refused'")
                .get()
        ).toMatchObject({ count: 2 })
    })

    it('refuses to disable, delete, unlink, or demote the last owner, including themselves', async () => {
        const { sql, db } = memorySql()
        await expect(setUserDisabled(sql, owner, OWNER, true)).rejects.toMatchObject({
            status: 409,
            message: 'The last owner cannot be removed'
        })
        await expect(setUserDisabled(sql, owner, owner.id, true)).rejects.toMatchObject({ status: 409 })
        await expect(deleteOrganizationUser(sql, owner, ORG, OWNER)).rejects.toMatchObject({ status: 409 })
        await expect(deleteWorkspaceUser(sql, owner, TEAM, OWNER)).rejects.toMatchObject({ status: 409 })
        await expect(updateWorkspaceUserRole(sql, owner, { userId: OWNER, workspaceId: TEAM, roleId: 'role-admin' })).rejects.toMatchObject(
            {
                status: 403
            }
        )
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion)
                VALUES ('owner-disabled', 'Disabled owner', 'disabled-owner@example.com', 'disable', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('${ORG}', 'owner-disabled', 'role-owner', 'disable');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status)
                VALUES ('${TEAM}', 'owner-disabled', 'role-owner', 'disable');
        `)
        const disabledOwner = { id: 'owner-disabled', organizationId: ORG, workspaceId: TEAM }
        await expect(
            updateWorkspaceUserRole(sql, disabledOwner, { userId: OWNER, workspaceId: TEAM, roleId: 'role-admin' })
        ).rejects.toMatchObject({ status: 409 })
        expect(db.prepare("SELECT COUNT(*) AS count FROM audit_event WHERE summary = 'Last owner change refused'").all()[0]).toMatchObject({
            count: 5
        })
        expect(db.prepare('SELECT status FROM organization_user WHERE "userId" = ?').all(OWNER)).toEqual([{ status: 'active' }])
    })

    it('keeps last-active-owner protection across removal paths when another owner is invited', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, email, status) VALUES ('pending-owner', 'pending@example.com', 'invited');
            INSERT INTO organization_user (organizationId, userId, roleId, status)
                VALUES ('${ORG}', 'pending-owner', 'role-owner', 'active');
            INSERT INTO workspace_user (workspaceId, userId, roleId, status)
                VALUES ('${TEAM}', 'pending-owner', 'role-owner', 'active');
        `)
        await expect(deleteOrganizationUser(sql, owner, ORG, OWNER)).rejects.toMatchObject({ status: 409 })
        await expect(deleteWorkspaceUser(sql, owner, TEAM, OWNER)).rejects.toMatchObject({ status: 409 })
        await expect(setUserDisabled(sql, owner, OWNER, true)).rejects.toMatchObject({ status: 409 })
        await expect(updateOrganizationUser(sql, owner, { organizationId: ORG, userId: OWNER, status: 'inactive' })).rejects.toMatchObject({
            status: 409
        })
        await expect(updateWorkspaceUserRole(sql, owner, { workspaceId: TEAM, userId: OWNER, roleId: 'role-admin' })).rejects.toMatchObject(
            { status: 403 }
        )
        expect(db.prepare('SELECT status FROM "user" WHERE id = ?').all(OWNER)).toEqual([{ status: 'active' }])
    })

    it('still removes an ordinary member from the organization and every team', async () => {
        const { sql, db } = memorySql()
        await expect(deleteOrganizationUser(sql, owner, ORG, 'viewer-1')).resolves.toEqual({ id: 'viewer-1' })
        expect(db.prepare('SELECT * FROM organization_user WHERE userId = ?').all('viewer-1')).toEqual([])
        expect(db.prepare('SELECT * FROM workspace_user WHERE userId = ?').all('viewer-1')).toEqual([])
        expect(db.prepare('SELECT status FROM "user" WHERE id = ?').all('viewer-1')).toEqual([{ status: 'deleted' }])
    })

    it('lets one of two overlapping owner disables succeed', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('owner-2', 'Second', 'second@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'owner-2', 'role-owner', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', 'owner-2', 'role-owner', 'active');
        `)
        const results = await Promise.allSettled([setUserDisabled(sql, owner, OWNER, true), setUserDisabled(sql, owner, 'owner-2', true)])
        const ok = results.filter((item) => item.status === 'fulfilled')
        const denied = results.filter((item) => item.status === 'rejected' && (item.reason as DirectoryError).status === 409)
        expect(ok).toHaveLength(1)
        expect(denied).toHaveLength(1)
        const active = db
            .prepare(`SELECT "userId" AS userId FROM organization_user WHERE LOWER(status) = 'active' AND "roleId" = 'role-owner'`)
            .all()
        expect(active).toHaveLength(1)
    })

    it('disables a member, ends sessions, bumps the version, and is idempotent', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO identity_local_session (id, userId, token, expiresAt, absoluteExpiresAt, createdDate, permissionVersion)
            VALUES ('sess-1', 'member-1', 'digest-secret', '2099-01-01', '2099-01-08', '2026-10-01', 0);
            INSERT INTO identity_action_link (id, tokenHash, purpose, organizationId, userId, expiresAt)
            VALUES
                ('link-1', 'digest-1', 'invite', '${ORG}', 'member-1', '2099-01-01'),
                ('link-2', 'digest-2', 'reset', 'another-org', 'member-1', '2099-01-01');
        `)
        const first = await setUserDisabled(sql, admin, 'member-1', true)
        expect(first).toEqual({ id: 'member-1', disabled: true })
        expect(db.prepare('SELECT id, token FROM identity_local_session').all()).toEqual([])
        expect(
            db.prepare('SELECT COUNT(*) AS count FROM identity_action_link WHERE userId = ? AND usedAt IS NOT NULL').all('member-1')[0]
        ).toMatchObject({
            count: 2
        })
        expect(db.prepare('SELECT permissionVersion, status FROM "user" WHERE id = ?').all('member-1')).toEqual([
            { permissionVersion: 1, status: 'disable' }
        ])
        const again = await setUserDisabled(sql, admin, 'member-1', true)
        expect(again.disabled).toBe(true)
        await setUserDisabled(sql, admin, 'member-1', false)
        expect(db.prepare('SELECT status FROM organization_user WHERE "userId" = ?').all('member-1')).toEqual([{ status: 'active' }])
        expect(db.prepare('SELECT status FROM "user" WHERE id = ?').all('member-1')).toEqual([{ status: 'active' }])
    })

    it('ends sessions when a role is lowered and hides session secrets', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            UPDATE workspace_user SET "roleId" = 'role-builder' WHERE "userId" = 'member-1';
            UPDATE organization_user SET "roleId" = 'role-builder' WHERE "userId" = 'member-1';
        `)
        db.exec(`
            INSERT INTO identity_local_session (id, userId, token, expiresAt, absoluteExpiresAt, createdDate, permissionVersion)
            VALUES ('sess-9', 'member-1', 'digest-secret', '2099-01-01', '2099-01-08', '2026-10-01', 0);
        `)
        await updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-viewer' })
        expect(db.prepare('SELECT id FROM identity_local_session WHERE userId = ?').all('member-1')).toEqual([])
        expect(db.prepare('SELECT permissionVersion FROM "user" WHERE id = ?').all('member-1')).toEqual([{ permissionVersion: 1 }])
        db.exec(`
            INSERT INTO identity_local_session (id, userId, token, expiresAt, absoluteExpiresAt, createdDate, permissionVersion)
            VALUES ('sess-2', 'viewer-1', 'another-digest', '2099-01-01', '2099-01-08', '2026-10-02', 0);
        `)
        const listed = await listUserSessions(sql, admin, 'viewer-1', pageFrom({}))
        expect(listed.total).toBe(1)
        expect(listed.sessions[0]).toEqual({
            id: 'sess-2',
            createdAt: '2026-10-02T00:00:00.000Z',
            idleExpiresAt: '2099-01-01T00:00:00.000Z',
            absoluteExpiresAt: '2099-01-08T00:00:00.000Z'
        })
        expect(JSON.stringify(listed)).not.toContain('another-digest')
        expect(JSON.stringify(listed)).not.toContain('token')
        await endUserSession(sql, admin, 'viewer-1', 'missing')
            .then(() => {
                throw new Error('expected 404')
            })
            .catch((error: unknown) => {
                expect(error).toMatchObject({ status: 404, message: 'Session not found' })
            })
        await endUserSession(sql, admin, 'viewer-1', 'sess-2')
        expect(await endUserSessions(sql, admin, 'viewer-1')).toEqual({ ended: 0 })
    })

    it('reads session expiry stored as integer milliseconds', async () => {
        const { sql, db } = memorySql()
        const idleMs = Date.parse('2099-06-01T00:00:00.000Z')
        const absoluteMs = Date.parse('2099-06-08T00:00:00.000Z')
        const createdMs = Date.parse('2026-10-03T00:00:00.000Z')
        db.exec(`
            INSERT INTO identity_local_session (id, userId, token, expiresAt, absoluteExpiresAt, createdDate, permissionVersion)
            VALUES ('sess-ms', 'viewer-1', 'ms-digest', ${idleMs}, ${absoluteMs}, ${createdMs}, 0);
        `)
        const stored = db.prepare('SELECT expiresAt, absoluteExpiresAt FROM identity_local_session WHERE id = ?').all('sess-ms')[0] as {
            expiresAt: unknown
            absoluteExpiresAt: unknown
        }
        expect(typeof stored.expiresAt === 'number' || /^\d+$/.test(String(stored.expiresAt))).toBe(true)
        const listed = await listUserSessions(sql, admin, 'viewer-1', pageFrom({}))
        expect(listed.sessions).toEqual([
            {
                id: 'sess-ms',
                createdAt: '2026-10-03T00:00:00.000Z',
                idleExpiresAt: '2099-06-01T00:00:00.000Z',
                absoluteExpiresAt: '2099-06-08T00:00:00.000Z'
            }
        ])
    })

    it('does not let an admin read another workspace', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('only-b', 'Only', 'only@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'only-b', 'role-viewer', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM_B}', 'only-b', 'role-viewer', 'active');
        `)
        await expect(listWorkspaceMemberships(sql, admin, { workspaceId: TEAM_B })).rejects.toMatchObject({
            status: 404,
            message: 'Team not found'
        })
        await expect(setUserDisabled(sql, admin, 'only-b', true)).rejects.toMatchObject({ status: 404, message: 'User not found' })
        const listed = await listLocalUsers(sql, owner, pageFrom({ q: 'member', limit: 10, offset: 0 }))
        expect(listed.users.map((user) => user.email)).toEqual(['member@example.com'])
        const otherTeam = await listLocalUsers(sql, { ...owner, workspaceId: TEAM_B }, pageFrom({}))
        expect(otherTeam.users.map((user) => user.email)).toContain('only@example.com')
    })

    it('rejects a bad page and a bad role id shape through status codes', async () => {
        expect(() => pageFrom({ limit: 500 })).toThrow(expect.objectContaining({ status: 400, message: 'limit must be from 1 to 100' }))
        expect(() => pageFrom({ offset: -1 })).toThrow(expect.objectContaining({ status: 400 }))
        expect(() => pageFrom({ sort: 'token' })).toThrow(expect.objectContaining({ status: 400 }))
        const { sql } = memorySql()
        await expect(
            updateWorkspaceUserRole(sql, admin, { userId: 'member-1', workspaceId: TEAM, roleId: 'missing-role' })
        ).rejects.toMatchObject({
            status: 400
        })
        await expect(setUserDisabled(sql, admin, 'nobody', true)).rejects.toMatchObject({ status: 404 })
    })

    it('counts an owner with no team and keeps a team role off the organization membership', async () => {
        const { sql, db } = memorySql()
        db.exec(`DELETE FROM workspace_user WHERE "userId" = '${OWNER}'`)
        await expect(updateOrganizationUser(sql, owner, { userId: OWNER, organizationId: ORG, status: 'inactive' })).rejects.toMatchObject({
            status: 409,
            message: 'The last owner cannot be removed'
        })
        const created = await createEmailUser(
            sql,
            { ...owner, workspaceId: TEAM },
            {
                user: { name: 'Ada Lovelace', email: 'ada@example.com' },
                workspace: { id: TEAM },
                role: { id: 'role-admin' }
            }
        )
        expect(db.prepare('SELECT "roleId" AS roleId FROM organization_user WHERE "userId" = ?').all(created.id)).toEqual([
            { roleId: 'role-member' }
        ])
        expect(db.prepare('SELECT "roleId" AS roleId FROM workspace_user WHERE "userId" = ?').all(created.id)).toEqual([
            { roleId: 'role-admin' }
        ])
        await updateWorkspaceUserRole(sql, owner, { userId: 'member-1', workspaceId: TEAM, roleId: 'role-viewer' })
        expect(db.prepare('SELECT "roleId" AS roleId FROM organization_user WHERE "userId" = ?').all('member-1')).toEqual([
            { roleId: 'role-member' }
        ])
        expect(
            db.prepare('SELECT "roleId" AS roleId FROM workspace_user WHERE "userId" = ? AND "workspaceId" = ?').all('member-1', TEAM)
        ).toEqual([{ roleId: 'role-viewer' }])
    })

    it('audits an administrator disable refused by another organization last-owner check', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO organization (id, name) VALUES ('org-2', 'Made Up Organization');
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('org-2', 'member-1', 'role-owner', 'active');
        `)

        await expect(
            updateOrganizationUser(sql, owner, { userId: 'member-1', organizationId: ORG, status: 'inactive' })
        ).rejects.toMatchObject({ status: 409, message: 'The last owner cannot be removed' })

        expect(db.prepare('SELECT status, permissionVersion FROM "user" WHERE id = ?').get('member-1')).toMatchObject({
            status: 'active',
            permissionVersion: 0
        })
        expect(
            db
                .prepare(
                    'SELECT "organizationId" AS organizationId, status FROM organization_user WHERE "userId" = ? ORDER BY "organizationId"'
                )
                .all('member-1')
        ).toEqual([
            { organizationId: ORG, status: 'active' },
            { organizationId: 'org-2', status: 'active' }
        ])
        expect(
            db.prepare("SELECT type, summary FROM audit_event WHERE userId = ? AND summary = 'Last owner change refused'").get('member-1')
        ).toMatchObject({ type: 'user_disable', summary: 'Last owner change refused' })
    })

    it('refuses a non-owner invite, disable, or delete in another team', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('only-b', 'Only', 'only-b@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'only-b', 'role-viewer', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM_B}', 'only-b', 'role-viewer', 'active');
        `)
        await expect(
            createEmailUser(sql, admin, {
                user: { name: 'New Person', email: 'new-person@example.com' },
                workspace: { id: TEAM_B },
                role: { id: 'role-viewer' }
            })
        ).rejects.toMatchObject({ status: 404, message: 'Team not found' })
        expect(db.prepare('SELECT id FROM "user" WHERE email = ?').all('new-person@example.com')).toEqual([])
        await expect(
            updateOrganizationUser(sql, admin, { userId: 'only-b', organizationId: ORG, status: 'inactive' })
        ).rejects.toMatchObject({
            status: 404,
            message: 'User not found'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'only-b')).rejects.toMatchObject({ status: 404, message: 'User not found' })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'member-1')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await deleteOrganizationUser(sql, owner, ORG, 'member-1')
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').all('member-1')).toEqual([])
    })

    it('lets an admin cancel an invited user and a pending owner, including an invite with no team', async () => {
        const { sql, db } = memorySql()
        db.prepare(`UPDATE role SET permissions = '[]' WHERE id = 'role-admin'`).run()
        const invited = await createEmailUser(sql, owner, {
            user: { name: 'Invited Person', email: 'invited@example.com' },
            workspace: { id: TEAM },
            role: { id: 'role-member' }
        })
        const pendingOwner = await createEmailUser(sql, owner, {
            user: { name: 'Pending Owner', email: 'pending-owner@example.com' },
            workspace: { id: TEAM },
            role: { id: 'role-owner' }
        })
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion)
                VALUES ('invite-noteam', 'No Team', 'noteam@example.com', 'invited', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('${ORG}', 'invite-noteam', 'role-member', 'active');
            INSERT INTO "user" (id, name, email, status, permissionVersion)
                VALUES ('invite-other', 'Other Team', 'other-team@example.com', 'invited', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('${ORG}', 'invite-other', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status)
                VALUES ('${TEAM_B}', 'invite-other', 'role-member', 'active');
            INSERT INTO identity_action_link (id, tokenHash, purpose, organizationId, workspaceId, userId) VALUES
                ('link-invited', 'hash-invited', 'invite', '${ORG}', '${TEAM}', '${invited.id}'),
                ('link-owner', 'hash-owner', 'invite', '${ORG}', '${TEAM}', '${pendingOwner.id}'),
                ('link-noteam', 'hash-noteam', 'invite', '${ORG}', NULL, 'invite-noteam'),
                ('link-other', 'hash-other', 'invite', '${ORG}', '${TEAM_B}', 'invite-other');
        `)

        await expect(deleteOrganizationUser(sql, admin, ORG, invited.id)).resolves.toEqual({ id: invited.id })
        await expect(deleteOrganizationUser(sql, admin, ORG, pendingOwner.id, { invitationOnly: true })).resolves.toEqual({
            id: pendingOwner.id
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'invite-noteam')).resolves.toEqual({ id: 'invite-noteam' })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'invite-other')).resolves.toEqual({ id: 'invite-other' })

        expect(
            db
                .prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" IN (?, ?, ?, ?)')
                .all(invited.id, pendingOwner.id, 'invite-noteam', 'invite-other')
        ).toEqual([])
        expect(
            db
                .prepare('SELECT "userId" AS userId FROM workspace_user WHERE "userId" IN (?, ?, ?)')
                .all(invited.id, pendingOwner.id, 'invite-other')
        ).toEqual([])
        expect(db.prepare('SELECT id, usedAt, consumeId FROM identity_action_link ORDER BY id').all()).toEqual([
            { id: 'link-invited', usedAt: expect.any(String), consumeId: 'revoked' },
            { id: 'link-noteam', usedAt: expect.any(String), consumeId: 'revoked' },
            { id: 'link-other', usedAt: expect.any(String), consumeId: 'revoked' },
            { id: 'link-owner', usedAt: expect.any(String), consumeId: 'revoked' }
        ])
        expect(db.prepare('SELECT status FROM "user" WHERE id = ?').get(OWNER)).toMatchObject({ status: 'active' })
    })

    it('refuses an invited removal when users:manage is gone before the locked check', async () => {
        const made = memorySql()
        const invited = await createEmailUser(made.sql, owner, {
            user: { name: 'Late Change', email: 'late-change@example.com' },
            workspace: { id: TEAM },
            role: { id: 'role-member' }
        })
        made.db
            .prepare(
                `INSERT INTO identity_action_link (id, tokenHash, purpose, organizationId, workspaceId, userId)
                 VALUES ('link-late', 'hash-late', 'invite', ?, ?, ?)`
            )
            .run(ORG, TEAM, invited.id)
        let eligibilityReads = 0
        const query = async (statement: string, params: unknown[] = []) => {
            const rows = await made.sql.query(statement, params)
            if (statement.includes('userStatus') && statement.includes('orgStatus') && statement.includes('teamStatus')) {
                eligibilityReads += 1
                if (eligibilityReads === 1) {
                    made.db.prepare(`UPDATE workspace_user SET "roleId" = 'role-viewer' WHERE "userId" = ?`).run(ADMIN)
                }
            }
            return rows
        }
        const wrapped: Sql = {
            type: 'sqlite',
            query,
            transaction: (fn) => made.sql.transaction(async () => fn(query))
        }
        await expect(deleteOrganizationUser(wrapped, admin, ORG, invited.id)).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        expect(eligibilityReads).toBe(2)
        expect(made.db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get(invited.id)).toEqual({
            userId: invited.id
        })
        expect(made.db.prepare('SELECT usedAt FROM identity_action_link WHERE id = ?').get('link-late')).toEqual({ usedAt: null })
    })

    it('cancels an invite when the passed list and the current role both include users:manage', async () => {
        const { sql, db } = memorySql()
        const invited = await createEmailUser(sql, owner, {
            user: { name: 'Listed Admin', email: 'listed-admin@example.com' },
            workspace: { id: TEAM },
            role: { id: 'role-member' }
        })
        const caller = { ...admin, permissions: ['users:manage'] }
        await expect(deleteOrganizationUser(sql, caller, ORG, invited.id)).resolves.toEqual({ id: invited.id })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get(invited.id)).toBeUndefined()
    })

    it('refuses a passed users:manage list when the locked role read no longer has it', async () => {
        const made = memorySql()
        const invited = await createEmailUser(made.sql, owner, {
            user: { name: 'Stale List', email: 'stale-list@example.com' },
            workspace: { id: TEAM },
            role: { id: 'role-member' }
        })
        made.db
            .prepare(
                `INSERT INTO identity_action_link (id, tokenHash, purpose, organizationId, workspaceId, userId)
                 VALUES ('link-stale', 'hash-stale', 'invite', ?, ?, ?)`
            )
            .run(ORG, TEAM, invited.id)
        const steps: { statement: string; params: unknown[] }[] = []
        let grantSnapshot: Record<string, unknown>[] | null = null
        let roleSnapshot: { name: unknown; permissions: unknown } | null = null
        const query = async (statement: string, params: unknown[] = []) => {
            steps.push({ statement, params })
            const locking = /\bFOR\s+UPDATE\b/i.test(statement)
            const grant = statement.includes('userStatus') && statement.includes('orgStatus') && statement.includes('teamStatus')
            const roleRead = /(?:`role`|"role")/i.test(statement) && statement.includes('permissions')
            if (!locking && grant && grantSnapshot) return grantSnapshot.map((row) => ({ ...row }))
            if (!locking && !grant && roleRead && roleSnapshot) return [{ ...roleSnapshot }]
            const rows = await made.sql.query(statement.replace(/\s+FOR\s+UPDATE\b/gi, ''), params)
            if (grant && !grantSnapshot) {
                grantSnapshot = rows.map((row) => ({ ...row }))
                roleSnapshot = { name: rows[0]?.name, permissions: rows[0]?.permissions }
                made.db.prepare(`UPDATE role SET name = 'clerk', permissions = '[]' WHERE id = 'role-admin'`).run()
            }
            return rows
        }
        const wrapped: Sql = {
            type: 'mysql',
            query,
            transaction: (fn) => made.sql.transaction(async () => fn(query))
        }
        const caller = { ...admin, permissions: ['users:manage'] }
        await expect(deleteOrganizationUser(wrapped, caller, ORG, invited.id)).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        const orgLock = steps.findIndex((step) => /FOR UPDATE/i.test(step.statement) && /organization_user/i.test(step.statement))
        const actorTeam = steps.findIndex(
            (step) => /FOR UPDATE/i.test(step.statement) && /workspace_user/i.test(step.statement) && step.params.includes(ADMIN)
        )
        const roleLock = steps.findIndex(
            (step) =>
                /FOR UPDATE/i.test(step.statement) &&
                /(?:`role`|"role")/i.test(step.statement) &&
                !/organization_user/i.test(step.statement) &&
                !/workspace_user/i.test(step.statement)
        )
        expect(orgLock).toBeGreaterThanOrEqual(0)
        expect(actorTeam).toBeGreaterThan(orgLock)
        expect(roleLock).toBeGreaterThan(actorTeam)
        expect(steps[roleLock]?.params).toContain('role-admin')
        expect(made.db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get(invited.id)).toEqual({
            userId: invited.id
        })
        expect(made.db.prepare('SELECT usedAt FROM identity_action_link WHERE id = ?').get('link-stale')).toEqual({ usedAt: null })
        expect(made.db.prepare('SELECT name FROM role WHERE id = ?').get('role-admin')).toEqual({ name: 'clerk' })
    })

    it('still refuses an admin removing an active or disabled person, themselves, or the last owner', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion)
                VALUES ('disabled-1', 'Disabled', 'disabled@example.com', 'disable', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('${ORG}', 'disabled-1', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status)
                VALUES ('${TEAM}', 'disabled-1', 'role-member', 'active');
            INSERT INTO "user" (id, name, email, status, permissionVersion)
                VALUES ('owner-2', 'Second', 'second@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status)
                VALUES ('${ORG}', 'owner-2', 'role-owner', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status)
                VALUES ('${TEAM}', 'owner-2', 'role-owner', 'active');
        `)

        await expect(deleteOrganizationUser(sql, admin, ORG, 'member-1')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'disabled-1')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, ADMIN)).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, OWNER)).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'owner-2')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, owner, ORG, 'owner-2')).resolves.toEqual({ id: 'owner-2' })
        await expect(deleteOrganizationUser(sql, owner, ORG, OWNER)).rejects.toMatchObject({
            status: 409,
            message: 'The last owner cannot be removed'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('member-1')).toEqual({
            userId: 'member-1'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('disabled-1')).toEqual({
            userId: 'disabled-1'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get(ADMIN)).toEqual({
            userId: ADMIN
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get(OWNER)).toEqual({
            userId: OWNER
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('owner-2')).toBeUndefined()
    })

    it('lets a role with users:manage cancel an invite and refuses a passed list, an unlink grant, a disabled admin, and a SCIM link', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
                ('role-lead', '${ORG}', 'Lead', 'lead', '["users:manage"]'),
                ('role-unlink', '${ORG}', 'Unlink', 'unlink', '["workspace:unlink-user"]');
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES
                ('lead-1', 'Lead', 'lead@example.com', 'active', 0),
                ('unlink-1', 'Unlink', 'unlink@example.com', 'active', 0),
                ('invite-lead', 'Invited Lead', 'invite-lead@example.com', 'invited', 0),
                ('invite-unlink', 'Invited Unlink', 'invite-unlink@example.com', 'invited', 0),
                ('invite-grant', 'Invited Grant', 'invite-grant@example.com', 'invited', 0),
                ('invite-scim', 'Invited SCIM', 'invite-scim@example.com', 'invited', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES
                ('${ORG}', 'lead-1', 'role-member', 'active'),
                ('${ORG}', 'unlink-1', 'role-member', 'active'),
                ('${ORG}', 'invite-lead', 'role-member', 'active'),
                ('${ORG}', 'invite-unlink', 'role-member', 'active'),
                ('${ORG}', 'invite-grant', 'role-member', 'active'),
                ('${ORG}', 'invite-scim', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES
                ('${TEAM}', 'lead-1', 'role-lead', 'active'),
                ('${TEAM}', 'unlink-1', 'role-unlink', 'active'),
                ('${TEAM}', 'invite-lead', 'role-member', 'active'),
                ('${TEAM}', 'invite-unlink', 'role-member', 'active'),
                ('${TEAM}', 'invite-grant', 'role-viewer', 'active'),
                ('${TEAM}', 'invite-scim', 'role-member', 'active');
            INSERT INTO identity_action_link (id, tokenHash, purpose, organizationId, workspaceId, userId) VALUES
                ('link-lead', 'hash-lead', 'invite', '${ORG}', '${TEAM}', 'invite-lead'),
                ('link-scim', 'hash-scim', 'invite', '${ORG}', '${TEAM}', 'invite-scim');
            INSERT INTO identity_scim_user (id, organizationId, userId, deletedAt)
                VALUES ('scim-invite', '${ORG}', 'invite-scim', NULL);
        `)
        const lead = { id: 'lead-1', organizationId: ORG, workspaceId: TEAM }
        const unlink = { id: 'unlink-1', organizationId: ORG, workspaceId: TEAM }
        const viewerGrant = { id: 'viewer-1', organizationId: ORG, workspaceId: TEAM, permissions: ['users:manage'] }

        await expect(deleteOrganizationUser(sql, unlink, ORG, 'invite-unlink')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        await expect(deleteOrganizationUser(sql, admin, ORG, 'invite-scim')).rejects.toMatchObject({
            status: 409,
            message: 'Delete this person in the identity provider, or remove the SCIM link, before removing them from the organization'
        })
        expect(db.prepare('SELECT usedAt FROM identity_action_link WHERE id = ?').get('link-scim')).toEqual({ usedAt: null })
        db.prepare(`UPDATE "user" SET status = 'disable' WHERE id = ?`).run(ADMIN)
        await expect(deleteOrganizationUser(sql, admin, ORG, 'invite-lead')).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        expect(db.prepare('SELECT usedAt FROM identity_action_link WHERE id = ?').get('link-lead')).toEqual({ usedAt: null })
        db.prepare(`UPDATE "user" SET status = 'active' WHERE id = ?`).run(ADMIN)

        await expect(deleteOrganizationUser(sql, lead, ORG, 'invite-lead')).resolves.toEqual({ id: 'invite-lead' })
        await expect(deleteOrganizationUser(sql, viewerGrant, ORG, 'invite-grant', { invitationOnly: true })).rejects.toMatchObject({
            status: 403,
            message: 'Only an owner can remove someone from every team'
        })
        expect(db.prepare('SELECT usedAt, consumeId FROM identity_action_link WHERE id = ?').get('link-lead')).toEqual({
            usedAt: expect.any(String),
            consumeId: 'revoked'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('invite-grant')).toEqual({
            userId: 'invite-grant'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('invite-unlink')).toEqual({
            userId: 'invite-unlink'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('invite-scim')).toEqual({
            userId: 'invite-scim'
        })
    })

    it('limits team list, open, and edit to the active team for a non-owner', async () => {
        const { sql } = memorySql()
        const listed = await listWorkspaces(sql, admin, ORG)
        expect(listed.map((team) => team.id)).toEqual([TEAM])
        await expect(getWorkspace(sql, admin, TEAM_B)).rejects.toMatchObject({ status: 404, message: 'Team not found' })
        await expect(updateWorkspace(sql, admin, { id: TEAM_B, name: 'Other Name' })).rejects.toMatchObject({ status: 404 })
        await expect(deleteWorkspace(sql, admin, TEAM_B)).rejects.toMatchObject({ status: 404 })
        const ownerTeams = await listWorkspaces(sql, owner, ORG)
        expect(ownerTeams.map((team) => team.id).sort()).toEqual([TEAM, TEAM_B].sort())
    })

    it('refuses to delete the team that is the last owner only team', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO workspace (id, name, "organizationId") VALUES ('team-solo', 'Field', '${ORG}');
            DELETE FROM workspace_user WHERE "userId" = '${OWNER}';
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('team-solo', '${OWNER}', 'role-owner', 'active');
        `)
        await expect(deleteWorkspace(sql, owner, 'team-solo')).rejects.toMatchObject({
            status: 409,
            message: 'The last owner cannot be removed'
        })
        expect(db.prepare('SELECT id FROM workspace WHERE id = ?').all('team-solo')).toEqual([{ id: 'team-solo' }])
        db.exec(
            `INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', '${OWNER}', 'role-owner', 'active')`
        )
        await deleteWorkspace(sql, owner, 'team-solo')
        expect(db.prepare('SELECT id FROM workspace WHERE id = ?').all('team-solo')).toEqual([])
        expect(db.prepare('SELECT "roleId" AS roleId FROM organization_user WHERE "userId" = ?').all(OWNER)).toEqual([
            { roleId: 'role-owner' }
        ])
    })

    it('refuses to delete a team referenced by a SCIM mapping', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO workspace (id, name, "organizationId") VALUES ('team-mapped', 'Mapped', '${ORG}');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status)
                VALUES
                    ('team-mapped', '${OWNER}', 'role-owner', 'active'),
                    ('team-mapped', 'member-1', 'role-member', 'active');
            INSERT INTO identity_scim_user (id, organizationId, userId, deletedAt)
                VALUES ('scim-team-member', '${ORG}', 'member-1', NULL);
            INSERT INTO identity_scim_group (id, organizationId, deletedAt) VALUES ('group-team', '${ORG}', NULL);
            INSERT INTO identity_scim_mapping (id, organizationId, groupId, workspaceId, roleId)
                VALUES ('mapping-team', '${ORG}', 'group-team', 'team-mapped', NULL);
        `)
        await expect(deleteWorkspace(sql, owner, 'team-mapped')).rejects.toMatchObject({
            status: 409,
            message: 'Remove the SCIM mapping first'
        })
        expect(db.prepare('SELECT id FROM workspace WHERE id = ?').get('team-mapped')).toEqual({ id: 'team-mapped' })
        expect(
            db
                .prepare("SELECT COUNT(*) AS count FROM audit_event WHERE type = 'role_change' AND summary = 'SCIM-managed change refused'")
                .get()
        ).toMatchObject({ count: 1 })
    })

    it('refuses direct organization removal for a current SCIM link and clears its tombstone references after SCIM deletion', async () => {
        const { sql, db } = memorySql()
        db.prepare('INSERT INTO identity_scim_user (id, organizationId, userId, deletedAt) VALUES (?, ?, ?, NULL)').run(
            'scim-member',
            ORG,
            'member-1'
        )
        await expect(deleteOrganizationUser(sql, owner, ORG, 'member-1')).rejects.toMatchObject({
            status: 409,
            message: 'Delete this person in the identity provider, or remove the SCIM link, before removing them from the organization'
        })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('member-1')).toEqual({
            userId: 'member-1'
        })
        expect(
            db
                .prepare(
                    "SELECT COUNT(*) AS count FROM audit_event WHERE type = 'user_disable' AND summary = 'SCIM-managed change refused'"
                )
                .get()
        ).toMatchObject({ count: 1 })
        db.prepare('UPDATE identity_scim_user SET deletedAt = ? WHERE id = ?').run('2026-10-31T12:00:00.000Z', 'scim-member')
        db.exec(`
            INSERT INTO identity_scim_group (id, organizationId, deletedAt) VALUES ('group-member', '${ORG}', NULL);
            INSERT INTO identity_scim_group_member (groupId, scimUserId, createdAt)
                VALUES ('group-member', 'scim-member', '2026-10-31T12:00:00.000Z');
            INSERT INTO identity_scim_mapping (id, organizationId, groupId, workspaceId, roleId)
                VALUES ('mapping-member', '${ORG}', 'group-member', '${TEAM}', 'role-member');
            INSERT INTO identity_scim_assignment (mappingId, userId, workspaceId, roleId, createdAt)
                VALUES ('mapping-member', 'member-1', '${TEAM}', 'role-member', '2026-10-31T12:00:00.000Z');
        `)
        await expect(deleteOrganizationUser(sql, owner, ORG, 'member-1')).resolves.toEqual({ id: 'member-1' })
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').get('member-1')).toBeUndefined()
        expect(db.prepare('SELECT id FROM identity_scim_user WHERE id = ?').get('scim-member')).toBeUndefined()
        expect(db.prepare('SELECT groupId FROM identity_scim_group_member WHERE scimUserId = ?').get('scim-member')).toBeUndefined()
        expect(db.prepare('SELECT mappingId FROM identity_scim_assignment WHERE userId = ?').get('member-1')).toBeUndefined()
    })

    it('matches percent and underscore in search as those characters', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES
                ('user-under', 'A_B Person', 'a_b@example.com', 'active', 0),
                ('user-x', 'AXB Person', 'axb@example.com', 'active', 0),
                ('user-pct', 'Percent Person', 'percent@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES
                ('${ORG}', 'user-under', 'role-member', 'active'),
                ('${ORG}', 'user-x', 'role-member', 'active'),
                ('${ORG}', 'user-pct', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES
                ('${TEAM}', 'user-under', 'role-member', 'active'),
                ('${TEAM}', 'user-x', 'role-member', 'active'),
                ('${TEAM}', 'user-pct', 'role-member', 'active');
        `)
        const under = await listLocalUsers(sql, admin, pageFrom({ q: 'a_b' }))
        expect(under.users.map((user) => user.email)).toEqual(['a_b@example.com'])
        const percent = await listLocalUsers(sql, admin, pageFrom({ q: '%' }))
        expect(percent.users).toEqual([])
    })

    it('uses a doubled LIKE escape on MySQL and MariaDB', async () => {
        expect(likeEscapeClause('mysql')).toBe("ESCAPE '\\\\'")
        expect(likeEscapeClause('mariadb')).toBe("ESCAPE '\\\\'")
        expect(likeEscapeClause('sqlite')).toBe("ESCAPE '\\'")
        expect(likeEscapeClause('postgres')).toBe("ESCAPE '\\'")
        const statements: string[] = []
        const sql: Sql = {
            type: 'mysql',
            query: async (statement) => {
                statements.push(statement)
                if (/count\(\*\)/i.test(statement)) return [{ count: 0 }]
                if (/FROM `workspace`/i.test(statement)) return [{ id: TEAM, name: 'Default Workspace', organizationId: ORG }]
                return []
            },
            transaction: async (fn) => fn(async (statement, params) => sql.query(statement, params))
        }
        await listLocalUsers(sql, admin, pageFrom({ q: 'a_b' }))
        const search = statements.find((statement) => statement.includes('LIKE')) || ''
        expect(search).toContain("ESCAPE '\\\\'")
        expect(search.includes("ESCAPE '\\'")).toBe(false)
    })

    it('reads the owner count before a plain organization write', async () => {
        const statements: string[] = []
        const { sql, db } = memorySql(statements)
        db.exec(`
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('owner-2', 'Second', 'second@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'owner-2', 'role-owner', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM}', 'owner-2', 'role-owner', 'active');
        `)
        statements.length = 0
        await setUserDisabled(sql, owner, 'owner-2', true)
        const disable = statements.find((statement) => /UPDATE\s+"organization_user"\s+SET\s+"status"/i.test(statement)) || ''
        expect(disable).not.toMatch(/SELECT/i)
        expect(statements.findIndex((statement) => /LOWER\(r\."name"\) = 'owner'/i.test(statement))).toBeGreaterThan(-1)
        expect(statements.findIndex((statement) => /LOWER\(r\."name"\) = 'owner'/i.test(statement))).toBeLessThan(
            statements.indexOf(disable)
        )

        statements.length = 0
        await updateWorkspaceUserRole(sql, owner, { userId: 'owner-2', workspaceId: TEAM, roleId: 'role-admin' })
        const demote = statements.find((statement) => /UPDATE\s+"organization_user"\s+SET\s+"roleId"/i.test(statement)) || ''
        expect(demote).not.toMatch(/SELECT/i)
        expect(db.prepare('SELECT "roleId" AS roleId FROM organization_user WHERE "userId" = ?').all('owner-2')).toEqual([
            { roleId: 'role-member' }
        ])

        statements.length = 0
        await deleteOrganizationUser(sql, owner, ORG, 'owner-2')
        const removed = statements.find((statement) => /DELETE FROM "organization_user"/i.test(statement)) || ''
        expect(removed).not.toMatch(/SELECT/i)
        expect(db.prepare('SELECT "userId" AS userId FROM organization_user WHERE "userId" = ?').all('owner-2')).toEqual([])
    })

    it('counts a role on the active team and still refuses a delete while another team has it', async () => {
        const { sql, db } = memorySql()
        db.exec(`
            INSERT INTO role (id, "organizationId", name, description, permissions) VALUES
                ('role-field', '${ORG}', 'Field', 'field', '["chatflows:view"]');
            INSERT INTO "user" (id, name, email, status, permissionVersion) VALUES ('field-b', 'Field', 'field-b@example.com', 'active', 0);
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', 'field-b', 'role-member', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES ('${TEAM_B}', 'field-b', 'role-field', 'active');
        `)
        const onActive = await listRoles(sql, admin, ORG)
        expect(onActive.find((role) => role.id === 'role-field')?.userCount).toBe(0)
        expect(onActive.find((role) => role.name === 'viewer')?.userCount).toBe(1)
        const onOther = await listRoles(sql, { ...owner, workspaceId: TEAM_B }, ORG)
        expect(onOther.find((role) => role.id === 'role-field')?.userCount).toBe(1)
        expect(onOther.find((role) => role.name === 'viewer')?.userCount).toBe(1)
        await expect(deleteRole(sql, owner, 'role-field', ORG)).rejects.toMatchObject({
            status: 400,
            message: 'Remove users with this role first'
        })
    })

    it('counts an owner across every team and a non-owner only on shared teams', async () => {
        const { sql, db } = memorySql()
        db.exec(
            `UPDATE workspace_user SET "lastLogin" = '2026-10-02T00:00:00.000Z' WHERE "userId" = 'viewer-1' AND "workspaceId" = '${TEAM_B}'`
        )
        const asAdmin = await listOrganizationUsers(sql, admin, ORG)
        expect(asAdmin.find((row) => row.userId === 'viewer-1')?.roleCount).toBe(1)
        expect(asAdmin.find((row) => row.userId === 'viewer-1')?.lastLogin).toBeNull()
        const asOwner = await listOrganizationUsers(sql, owner, ORG)
        expect(asOwner.find((row) => row.userId === 'viewer-1')?.roleCount).toBe(2)
        expect(asOwner.find((row) => row.userId === 'viewer-1')?.lastLogin).toBe('2026-10-02T00:00:00.000Z')
    })

    it('creates a role in the caller organization and ignores a body organization id', async () => {
        const { sql, db } = memorySql()
        const omitted = await createRole(sql, admin, { name: 'Field', permissions: '["chatflows:view"]' })
        expect(omitted.organizationId).toBe(ORG)
        const ignored = await createRole(sql, admin, {
            name: 'Other',
            organizationId: 'org-other',
            permissions: '["chatflows:view"]'
        })
        expect(ignored.organizationId).toBe(ORG)
        expect(db.prepare('SELECT "organizationId" AS organizationId FROM role WHERE id = ?').all(ignored.id)).toEqual([
            { organizationId: ORG }
        ])
    })

    it('lets only one of two connections remove the last owner from their two teams', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'owner-race-'))
        const file = join(dir, 'race.sqlite')
        const setup = new DatabaseSync(file)
        setup.exec(`
            PRAGMA busy_timeout = 8000;
            CREATE TABLE "user" (
                id text primary key, name text, email text, status text, permissionVersion integer not null default 0,
                "updatedDate" text
            );
            CREATE TABLE role (id text primary key, "organizationId" text, name text, permissions text, description text);
            CREATE TABLE workspace (id text primary key, name text, "organizationId" text, description text, "updatedDate" text);
            CREATE TABLE organization_user (
                "organizationId" text, "userId" text, "roleId" text, status text, "updatedDate" text,
                primary key ("organizationId", "userId")
            );
            CREATE TABLE workspace_user (
                "workspaceId" text, "userId" text, "roleId" text, status text, "updatedBy" text, "updatedDate" text,
                primary key ("workspaceId", "userId")
            );
            CREATE TABLE identity_local_session (
                id text primary key, userId text, token text, expiresAt text, absoluteExpiresAt text,
                createdDate text, permissionVersion integer not null default 0
            );
            CREATE TABLE identity_action_link (
                id text primary key, tokenHash text unique, purpose text, organizationId text, workspaceId text,
                userId text, expiresAt text, usedAt text, consumeId text, createdBy text, createdDate text
            );
            INSERT INTO "user" (id, name, email, status) VALUES ('${OWNER}', 'Owner', 'owner@example.com', 'active');
            INSERT INTO role (id, name, permissions) VALUES ('role-owner', 'owner', '[]'), ('role-member', 'member', '[]');
            INSERT INTO workspace (id, name, "organizationId") VALUES ('${TEAM}', 'Default Workspace', '${ORG}'), ('${TEAM_B}', 'Other', '${ORG}');
            INSERT INTO organization_user ("organizationId", "userId", "roleId", status) VALUES ('${ORG}', '${OWNER}', 'role-owner', 'active');
            INSERT INTO workspace_user ("workspaceId", "userId", "roleId", status) VALUES
                ('${TEAM}', '${OWNER}', 'role-owner', 'active'),
                ('${TEAM_B}', '${OWNER}', 'role-owner', 'active');
        `)
        setup.close()
        const run = (workspaceId: string) =>
            new Promise<{ ok: boolean; status?: number; message?: string }>((resolve, reject) => {
                const worker = new Worker(
                    `
                    const { workerData, parentPort } = require('worker_threads')
                    require('ts-node').register({
                        transpileOnly: true,
                        compilerOptions: { module: 'commonjs', esModuleInterop: true, experimentalDecorators: true, strict: false }
                    })
                    const { DatabaseSync } = require('node:sqlite')
                    const { deleteWorkspaceUser } = require(workerData.entry)
                    const db = new DatabaseSync(workerData.file)
                    db.exec('PRAGMA busy_timeout = 8000')
                    const query = async (statement, params = []) => {
                        const prepared = db.prepare(statement)
                        if (/^\\s*(select|with)\\b/i.test(statement)) return prepared.all(...params)
                        prepared.run(...params)
                        return []
                    }
                    const sql = {
                        type: 'sqlite',
                        query,
                        transaction: async (fn) => {
                            db.exec('BEGIN IMMEDIATE')
                            try {
                                const result = await fn(query)
                                db.exec('COMMIT')
                                return result
                            } catch (error) {
                                try { db.exec('ROLLBACK') } catch (rollbackError) { /* already closed */ }
                                throw error
                            }
                        }
                    }
                    deleteWorkspaceUser(sql, workerData.actor, workerData.workspaceId, workerData.userId)
                        .then(() => parentPort.postMessage({ ok: true }))
                        .catch((error) => parentPort.postMessage({ ok: false, status: error.status, message: error.message }))
                    `,
                    {
                        eval: true,
                        workerData: {
                            file,
                            entry: join(__dirname, 'directory.ts'),
                            workspaceId,
                            userId: OWNER,
                            actor: { id: OWNER, organizationId: ORG, workspaceId: TEAM }
                        }
                    }
                )
                worker.on('message', resolve)
                worker.on('error', reject)
            })
        const [first, second] = await Promise.all([run(TEAM), run(TEAM_B)])
        const ok = [first, second].filter((item) => item.ok)
        const denied = [first, second].filter((item) => !item.ok && item.status === 409)
        expect(ok).toHaveLength(1)
        expect(denied).toHaveLength(1)
        const check = new DatabaseSync(file)
        const left = check.prepare('SELECT "workspaceId" AS workspaceId FROM workspace_user').all()
        const stillOwner = check.prepare('SELECT "roleId" AS roleId FROM organization_user').all()
        check.close()
        expect(left).toHaveLength(1)
        expect(stillOwner).toEqual([{ roleId: 'role-owner' }])
    })
})

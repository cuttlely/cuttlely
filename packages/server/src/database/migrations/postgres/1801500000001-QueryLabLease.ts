import type { MigrationInterface, QueryRunner } from 'typeorm'

export class QueryLabLease1801500000001 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.query(`CREATE TABLE query_lab_lease (
            id uuid PRIMARY KEY,
            "workspaceId" text NOT NULL,
            "actorKey" text NOT NULL,
            "chatflowId" uuid NOT NULL,
            "credentialId" uuid,
            kind varchar(8) NOT NULL,
            "expiresAt" timestamptz NOT NULL
        )`)
        await runner.query('CREATE INDEX query_lab_lease_workspace_kind_expiry ON query_lab_lease ("workspaceId", kind, "expiresAt")')
        await runner.query('CREATE INDEX query_lab_lease_credential_expiry ON query_lab_lease ("credentialId", "expiresAt")')
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.query('DROP TABLE query_lab_lease')
    }
}

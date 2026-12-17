import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm'

export class AddCliFlowRequest1802000000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        const type = runner.connection.options.type
        const sqlite = type === 'sqlite'
        const postgres = type === 'postgres'
        const marker = runner.connection.driver.escape('cliUnpublished')
        // Native ALTER keeps SQLite expression indexes. Existing flows retain ordinary execution.
        if (!(await runner.hasColumn('chat_flow', 'cliUnpublished'))) {
            const column = postgres
                ? 'boolean NOT NULL DEFAULT false'
                : sqlite
                ? 'boolean NOT NULL DEFAULT 0'
                : 'tinyint(1) NOT NULL DEFAULT 0'
            await runner.query(`ALTER TABLE chat_flow ADD COLUMN ${marker} ${column}`)
        }
        if (!(await runner.hasColumn('flow_version_state', 'cliDraftPrincipalId'))) {
            const author = runner.connection.driver.escape('cliDraftPrincipalId')
            await runner.query(`ALTER TABLE flow_version_state ADD COLUMN ${author} varchar(64)`)
        }
        const text = (name: string, length = '36') => ({ name, type: 'varchar', length })
        await runner.createTable(
            new Table({
                name: 'cli_flow_request',
                columns: [
                    postgres
                        ? { name: 'id', type: 'uuid', isPrimary: true, default: 'uuid_generate_v4()' }
                        : { ...text('id'), isPrimary: true },
                    text('principalId'),
                    text('workspaceId'),
                    text('requestId', '128'),
                    text('operation', '16'),
                    text('digest', '64'),
                    text('flowId'),
                    text('liveIncarnation'),
                    text('policyHash', '64'),
                    {
                        name: 'createdDate',
                        type: postgres ? 'timestamp' : 'datetime',
                        precision: postgres || sqlite ? undefined : 6,
                        default: postgres ? 'now()' : sqlite ? "datetime('now')" : 'CURRENT_TIMESTAMP(6)'
                    }
                ],
                indices: [
                    new TableIndex({
                        name: 'uq_cli_flow_request_owner',
                        columnNames: ['workspaceId', 'principalId', 'requestId'],
                        isUnique: true
                    }),
                    new TableIndex({ name: 'uq_cli_flow_request_target', columnNames: ['flowId', 'liveIncarnation'], isUnique: true })
                ]
            })
        )
    }

    async down(runner: QueryRunner) {
        const marker = runner.connection.driver.escape('cliUnpublished')
        const author = runner.connection.driver.escape('cliDraftPrincipalId')
        if (
            (await runner.query(`SELECT 1 FROM flow_version_state WHERE ${author} IS NOT NULL LIMIT 1`)).length ||
            (await runner.query(`SELECT 1 FROM chat_flow WHERE ${marker} LIMIT 1`)).length ||
            (await runner.query('SELECT 1 FROM cli_flow_request LIMIT 1')).length
        )
            throw new Error('Cannot remove CLI publication safeguards while unpublished flows, draft authors or creation records exist.')
        await runner.dropTable('cli_flow_request')
        await runner.query(`ALTER TABLE flow_version_state DROP COLUMN ${author}`)
        await runner.query(`ALTER TABLE chat_flow DROP COLUMN ${marker}`)
    }
}

import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm'

export class AddQueryLabContracts1802100000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        const type = runner.connection.options.type
        const mysql = type === 'mysql' || type === 'mariadb'
        const text = mysql ? 'longtext' : 'text'
        const bool = (name: string) => ({
            name,
            type: 'boolean',
            default: type === 'postgres' ? false : 0
        })
        const id = (name: string, nullable = false) => ({ name, type: 'varchar', length: '36', isNullable: nullable })

        if (!(await runner.hasTable('query_lab_state'))) {
            await runner.createTable(
                new Table({
                    name: 'query_lab_state',
                    columns: [
                        { ...id('id'), isPrimary: true },
                        id('workspaceId'),
                        id('chatflowId'),
                        { name: 'revision', type: 'int', default: 0 },
                        bool('contractEnabled'),
                        bool('advisoryChecksEnabled'),
                        bool('expectedResultsEnabled'),
                        bool('lineageEnabled'),
                        id('activeContractId', true),
                        { name: 'activeRevision', type: 'int', isNullable: true }
                    ],
                    indices: [
                        new TableIndex({
                            name: 'uq_query_lab_state_harness',
                            columnNames: ['workspaceId', 'chatflowId'],
                            isUnique: true
                        })
                    ]
                })
            )
        }

        if (!(await runner.hasTable('query_lab_contract'))) {
            await runner.createTable(
                new Table({
                    name: 'query_lab_contract',
                    columns: [
                        { ...id('id'), isPrimary: true },
                        id('workspaceId'),
                        id('chatflowId'),
                        { name: 'revision', type: 'int', default: 0 },
                        { name: 'draftContent', type: text },
                        { name: 'draftContentIdentity', type: 'varchar', length: '64' },
                        id('draftUpdatedBy', true),
                        { name: 'draftUpdatedAt', type: 'varchar', length: '32', isNullable: true },
                        bool('draftProposed')
                    ],
                    indices: [
                        new TableIndex({
                            name: 'uq_query_lab_contract_harness',
                            columnNames: ['workspaceId', 'chatflowId'],
                            isUnique: true
                        })
                    ]
                })
            )
        }

        if (!(await runner.hasTable('query_lab_contract_revision'))) {
            await runner.createTable(
                new Table({
                    name: 'query_lab_contract_revision',
                    columns: [
                        { ...id('id'), isPrimary: true },
                        id('workspaceId'),
                        id('chatflowId'),
                        id('contractId'),
                        { name: 'revision', type: 'int' },
                        { name: 'schemaVersion', type: 'int' },
                        { name: 'content', type: text },
                        { name: 'contentIdentity', type: 'varchar', length: '64' },
                        id('ownerId'),
                        id('approverId'),
                        { name: 'approvedAt', type: 'varchar', length: '32' },
                        { name: 'sourceBindings', type: text },
                        { name: 'graphRevision', type: 'varchar', length: '128' }
                    ],
                    indices: [
                        new TableIndex({
                            name: 'uq_query_lab_contract_revision',
                            columnNames: ['contractId', 'revision'],
                            isUnique: true
                        }),
                        new TableIndex({
                            name: 'idx_query_lab_contract_revision_harness',
                            columnNames: ['workspaceId', 'chatflowId']
                        })
                    ]
                })
            )
        }
    }

    async down(runner: QueryRunner) {
        if (await runner.hasTable('query_lab_contract_revision')) await runner.dropTable('query_lab_contract_revision')
        if (await runner.hasTable('query_lab_contract')) await runner.dropTable('query_lab_contract')
        if (await runner.hasTable('query_lab_state')) await runner.dropTable('query_lab_state')
    }
}

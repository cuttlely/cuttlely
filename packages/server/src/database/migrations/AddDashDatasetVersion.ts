import { MigrationInterface, QueryRunner, Table } from 'typeorm'

export class AddDashDatasetVersion1801600000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'dash_dataset_version',
                columns: [
                    ...['workspaceId', 'harnessId', 'datasetId'].map((name) => ({ name, type: 'varchar', length: '36', isPrimary: true })),
                    { name: 'version', type: 'int', isPrimary: true },
                    ...['title', 'nodeId'].map((name) => ({ name, type: 'varchar', length: '160' })),
                    { name: 'guardHash', type: 'varchar', length: '64' },
                    {
                        name: 'specification',
                        type:
                            runner.connection.options.type === 'mysql' || runner.connection.options.type === 'mariadb' ? 'longtext' : 'text'
                    }
                ]
            })
        )
    }
    async down(runner: QueryRunner) {
        await runner.dropTable('dash_dataset_version')
    }
}

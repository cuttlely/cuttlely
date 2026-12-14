import { MigrationInterface, QueryRunner, Table } from 'typeorm'
export class AddDashUpload1801800000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'dash_upload',
                columns: [
                    ...['workspaceId', 'ownerId', 'id'].map((name) => ({ name, type: 'varchar', length: '36', isPrimary: true })),
                    { name: 'title', type: 'varchar', length: '120' },
                    { name: 'hash', type: 'varchar', length: '64' },
                    { name: 'importedAt', type: 'varchar', length: '32' },
                    { name: 'rowCount', type: 'int' },
                    { name: 'content', type: ['mysql', 'mariadb'].includes(runner.connection.options.type) ? 'longtext' : 'text' }
                ]
            })
        )
    }
    async down(runner: QueryRunner) {
        await runner.dropTable('dash_upload')
    }
}

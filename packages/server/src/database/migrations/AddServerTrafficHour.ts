import { MigrationInterface, QueryRunner, Table } from 'typeorm'

export class AddServerTrafficHour1801700000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.createTable(
            new Table({
                name: 'server_traffic_hour',
                columns: [
                    { name: 'bucket', type: 'varchar', length: '13', isPrimary: true, primaryKeyConstraintName: 'PK_server_traffic_hour' },
                    {
                        name: 'writerId',
                        type: 'varchar',
                        length: '36',
                        isPrimary: true,
                        primaryKeyConstraintName: 'PK_server_traffic_hour'
                    },
                    { name: 'payload', type: 'text' }
                ]
            })
        )
    }

    async down(runner: QueryRunner) {
        await runner.dropTable('server_traffic_hour')
    }
}

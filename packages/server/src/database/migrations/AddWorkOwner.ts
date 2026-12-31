import { MigrationInterface, QueryRunner } from 'typeorm'

export class AddWorkOwner1802200000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        const owner = runner.connection.driver.escape('workOwner')
        for (const table of ['execution', 'schedule_trigger_log']) {
            if (!(await runner.hasColumn(table, 'workOwner'))) await runner.query(`ALTER TABLE ${table} ADD COLUMN ${owner} varchar(128)`)
        }
    }

    async down(runner: QueryRunner) {
        const owner = runner.connection.driver.escape('workOwner')
        for (const table of ['execution', 'schedule_trigger_log']) await runner.query(`ALTER TABLE ${table} DROP COLUMN ${owner}`)
    }
}

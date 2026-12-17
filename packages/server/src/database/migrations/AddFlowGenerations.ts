import { randomUUID } from 'crypto'
import { MigrationInterface, QueryRunner } from 'typeorm'

export class AddFlowGenerations1801900000000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        const driver = runner.connection.driver
        const quote = (name: string) => driver.escape(name)
        // Native ALTER preserves SQLite expression indexes. MySQL DDL may survive a failed migration.
        const add = async (table: string, name: string, definition: string) => {
            if (!(await runner.hasColumn(table, name))) {
                await runner.query(`ALTER TABLE ${quote(table)} ADD COLUMN ${quote(name)} ${definition}`)
            }
        }
        await add('chat_flow', 'liveGeneration', 'INTEGER NOT NULL DEFAULT 1')
        await add('chat_flow', 'liveIncarnation', 'varchar(36)')
        await add('flow_version_state', 'draftGeneration', 'INTEGER NOT NULL DEFAULT 1')

        // A promoted flow can reuse a deleted flow's id. Give each existing row a distinct identity
        // without changing its last edit date, even on engines with ON UPDATE timestamps.
        const identity = quote('liveIncarnation')
        const date = quote('updatedDate')
        const rows: { id: string }[] = await runner.query(`SELECT id FROM chat_flow WHERE ${identity} IS NULL`)
        const setIdentity = `UPDATE chat_flow SET ${identity} = ${driver.createParameter('uuid', 0)}, ${date} = ${date}
            WHERE id = ${driver.createParameter('id', 1)} AND ${identity} IS NULL`
        for (const { id } of rows) await runner.query(setIdentity, [randomUUID(), id])
    }

    async down(runner: QueryRunner) {
        const quote = (name: string) => runner.connection.driver.escape(name)
        await runner.query(`ALTER TABLE flow_version_state DROP COLUMN ${quote('draftGeneration')}`)
        await runner.query(`ALTER TABLE chat_flow DROP COLUMN ${quote('liveIncarnation')}`)
        await runner.query(`ALTER TABLE chat_flow DROP COLUMN ${quote('liveGeneration')}`)
    }
}

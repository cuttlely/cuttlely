import type { MigrationInterface, QueryRunner } from 'typeorm'

export class ExecutionOwner1802200000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.query('ALTER TABLE execution ADD COLUMN "coordinatorPid" integer')
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.query('ALTER TABLE execution DROP COLUMN "coordinatorPid"')
    }
}

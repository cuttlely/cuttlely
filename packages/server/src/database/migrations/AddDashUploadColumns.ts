import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm'

export class AddDashUploadColumns1801800000001 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.addColumn(
            'dash_upload',
            new TableColumn({
                name: 'columns',
                type: ['mysql', 'mariadb'].includes(runner.connection.options.type) ? 'longtext' : 'text',
                isNullable: true
            })
        )
        // Read one bounded file at a time; preserve the original content and hash.
        const identities = await runner.manager
            .createQueryBuilder()
            .select(['workspaceId', 'ownerId', 'id'].map((name) => runner.connection.driver.escape(name)))
            .from('dash_upload', 'upload')
            .getRawMany()
        for (const identity of identities) {
            const row = await runner.manager
                .createQueryBuilder()
                .select('content')
                .from('dash_upload', 'upload')
                .where(identity)
                .getRawOne()
            let columns: unknown
            try {
                columns = JSON.parse(row.content).columns
                if (!Array.isArray(columns) || !columns.length || columns.length > 40) continue
                const names = new Set<string>()
                const valid = columns.every((column: any) => {
                    if (
                        !column ||
                        typeof column.name !== 'string' ||
                        !/^[a-z][a-z0-9_]{0,62}$/.test(column.name) ||
                        ['constructor', 'prototype'].includes(column.name) ||
                        names.has(column.name) ||
                        !['text', 'numeric', 'date'].includes(column.type)
                    )
                        return false
                    names.add(column.name)
                    return true
                })
                if (!valid) continue
            } catch {
                continue
            }
            await runner.manager
                .createQueryBuilder()
                .update('dash_upload')
                .set({ columns: JSON.stringify(columns) })
                .where(identity)
                .execute()
        }
    }
    async down(runner: QueryRunner) {
        await runner.dropColumn('dash_upload', 'columns')
    }
}

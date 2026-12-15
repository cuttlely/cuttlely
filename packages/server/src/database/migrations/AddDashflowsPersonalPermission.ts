import { MigrationInterface, QueryRunner } from 'typeorm'

const PERSONAL = 'dashflows:personal'
const VIEW = 'dashflows:view'

function quote(type: string, name: string): string {
    return type === 'mysql' || type === 'mariadb' ? '`' + name + '`' : '"' + name + '"'
}

function placeholder(type: string, index: number): string {
    return type === 'postgres' ? '$' + index : '?'
}

function cell(row: Record<string, unknown>, name: string): unknown {
    if (name in row) return row[name]
    const found = Object.keys(row).find((key) => key.toLowerCase() === name.toLowerCase())
    return found ? row[found] : undefined
}

function asRows(result: unknown): Record<string, unknown>[] {
    if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0])) return result[0] as Record<string, unknown>[]
    return Array.isArray(result) ? (result as Record<string, unknown>[]) : []
}

function permissionsOf(value: unknown): string[] | null {
    const parsed = typeof value === 'string' ? safeParse(value) : value
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) return null
    return parsed as string[]
}

function safeParse(value: string): unknown {
    try {
        return JSON.parse(value)
    } catch {
        return null
    }
}

async function rewrite(runner: QueryRunner, present: (permissions: string[]) => string[] | null): Promise<void> {
    const type = runner.connection.options.type
    const role = quote(type, 'role')
    const permissions = quote(type, 'permissions')
    const id = quote(type, 'id')
    const rows = asRows(await runner.query(`SELECT ${id} AS id, ${permissions} AS permissions FROM ${role}`))
    for (const row of rows) {
        const current = permissionsOf(cell(row, 'permissions'))
        const roleId = cell(row, 'id')
        if (!current || typeof roleId !== 'string') continue
        const next = present(current)
        if (!next) continue
        await runner.query(`UPDATE ${role} SET ${permissions} = ${placeholder(type, 1)} WHERE ${id} = ${placeholder(type, 2)}`, [
            JSON.stringify(next),
            roleId
        ])
    }
}

/** Roles that can open dashboards also receive personal dashboard management. */
export async function grantDashflowsPersonal(runner: QueryRunner): Promise<void> {
    await rewrite(runner, (permissions) => {
        if (!permissions.includes(VIEW) || permissions.includes(PERSONAL)) return null
        return [...permissions, PERSONAL]
    })
}

export async function revokeDashflowsPersonal(runner: QueryRunner): Promise<void> {
    await rewrite(runner, (permissions) =>
        permissions.includes(PERSONAL) ? permissions.filter((permission) => permission !== PERSONAL) : null
    )
}

export class AddDashflowsPersonalPermission1801900000000 implements MigrationInterface {
    public async up(runner: QueryRunner): Promise<void> {
        await grantDashflowsPersonal(runner)
    }

    public async down(runner: QueryRunner): Promise<void> {
        await revokeDashflowsPersonal(runner)
    }
}

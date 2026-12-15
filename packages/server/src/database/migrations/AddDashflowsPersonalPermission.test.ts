jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))
import { DataSource } from 'typeorm'
import { AddDashflowsPersonalPermission1801900000000 } from './AddDashflowsPersonalPermission'

let db: DataSource

beforeEach(async () => {
    db = new DataSource({ type: 'sqlite', database: ':memory:' })
    await db.initialize()
    await db.query('CREATE TABLE role (id varchar(36) primary key, permissions text not null)')
    await db.query(`INSERT INTO role (id, permissions) VALUES ('view', '["dashflows:view","chatflows:view"]')`)
    await db.query(`INSERT INTO role (id, permissions) VALUES ('plain', '["chatflows:view"]')`)
    await db.query(`INSERT INTO role (id, permissions) VALUES ('already', '["dashflows:view","dashflows:personal"]')`)
    await db.query(`INSERT INTO role (id, permissions) VALUES ('broken', 'not-json')`)
})
afterEach(async () => {
    await db.destroy()
})

async function permissions(id: string): Promise<string> {
    const rows = await db.query('SELECT permissions FROM role WHERE id = ?', [id])
    return String(rows[0].permissions)
}

it('adds personal dashboard management to roles that can view dashboards', async () => {
    const migration = new AddDashflowsPersonalPermission1801900000000()
    const runner = db.createQueryRunner()
    try {
        await migration.up(runner)
        expect(JSON.parse(await permissions('view'))).toEqual(['dashflows:view', 'chatflows:view', 'dashflows:personal'])
        expect(JSON.parse(await permissions('plain'))).toEqual(['chatflows:view'])
        expect(JSON.parse(await permissions('already'))).toEqual(['dashflows:view', 'dashflows:personal'])
        expect(await permissions('broken')).toBe('not-json')
        await migration.up(runner)
        expect(JSON.parse(await permissions('view')).filter((key: string) => key === 'dashflows:personal')).toHaveLength(1)
        await migration.down(runner)
        expect(JSON.parse(await permissions('view'))).toEqual(['dashflows:view', 'chatflows:view'])
        expect(JSON.parse(await permissions('already'))).toEqual(['dashflows:view'])
    } finally {
        await runner.release()
    }
})

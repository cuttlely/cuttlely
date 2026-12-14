import { connectionName, groupTables, sourceHelp } from './sqlSources'
it('shows each table once and keeps every connection choice distinct', () => {
    const a = { nodeId: 'a', label: 'Warehouse queries', relations: ['demo.sales', 'demo.sales', 'demo.churn'] }
    const b = { nodeId: 'health_pg', label: 'PostgreSQL MCP', relations: ['demo.sales'] }
    expect(groupTables([a, b])).toEqual([
        { relation: 'demo.churn', connections: [a] },
        { relation: 'demo.sales', connections: [a, b] }
    ])
    expect(connectionName(a)).toBe('Warehouse queries')
    expect(connectionName(b)).toBe('Health')
})
it('distinguishes a slow lookup, an uncertain save and a denied table', () => {
    expect(sourceHelp({ code: 'ECONNABORTED' })).toMatch(/too long/)
    expect(sourceHelp({ code: 'ECONNABORTED' }, true)).toMatch(/versions/)
    expect(sourceHelp({ response: { status: 403 } })).toMatch(/approval/)
})

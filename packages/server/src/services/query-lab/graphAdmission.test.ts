import { assertQueryLabGraphTransition } from './graphAdmission'

function managedGraph() {
    return {
        nodes: [
            {
                id: 'pg-1',
                data: {
                    name: 'postgreSQLMCP',
                    inputs: { mcpActions: ['query'] }
                }
            },
            {
                id: 'specialist-1',
                data: {
                    name: 'harnessSpecialist',
                    inputs: { specialistName: 'ZZ-TEST-summary-metrics' },
                    queryLab: {
                        version: 1,
                        bindings: [{ id: 'binding-1', postgresNodeId: 'pg-1', mode: 'inherit', relations: [], provenance: [] }]
                    }
                }
            }
        ],
        edges: [{ id: 'edge-1', source: 'pg-1', target: 'specialist-1' }]
    }
}

describe('Query Lab graph admission', () => {
    it('returns the stable 422 refusal without changing the submitted graph', () => {
        const previous = managedGraph()
        const next: any = structuredClone(previous)
        next.nodes[1].data.inputs.modules = [{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }]
        const before = JSON.stringify(next)
        expect(() => assertQueryLabGraphTransition(JSON.stringify(previous), JSON.stringify(next))).toThrow(
            expect.objectContaining({
                statusCode: 422,
                code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS',
                message:
                    'Query Lab Beta supports one PostgreSQL analyst connection per specialist. Use separate specialists for separate databases.'
            })
        )
        expect(JSON.stringify(next)).toBe(before)
    })
})

import { previewQueryLabSync } from './sync'

function postgres(inputs: Record<string, unknown> = {}) {
    return { id: 'pg-1', data: { id: 'pg-1', name: 'postgreSQLMCP', inputs: { mcpActions: ['query'], ...inputs } } }
}

function specialist(id: string, relation: string) {
    return {
        id,
        data: {
            name: 'harnessSpecialist',
            inputs: { specialistName: id },
            queryLab: {
                version: 1,
                bindings: [
                    { id: `${id}-binding`, postgresNodeId: 'pg-1', mode: 'inherit', relations: [{ name: relation }], provenance: [] }
                ]
            }
        }
    }
}

function request(graph: unknown) {
    return {
        configRevision: 1,
        catalogs: [],
        canvas: { flowData: JSON.stringify(graph), editorRevision: 1, base: { expectedDraftHash: null, expectedLiveUpdatedDate: 'token' } }
    }
}

describe('Query Lab sync preview', () => {
    it('returns the fixed saved-query split blocker', () => {
        const graph = {
            nodes: [
                postgres({ pinnedQueries: [{ id: 'pin-1', sql: 'select 1' }] }),
                specialist('ZZ-TEST-summary-metrics', 'public.metrics'),
                specialist('ZZ-TEST-detail-risk', 'public.risk')
            ],
            edges: [
                { id: 'one', source: 'pg-1', target: 'ZZ-TEST-summary-metrics' },
                { id: 'two', source: 'pg-1', target: 'ZZ-TEST-detail-risk' }
            ]
        }
        expect(() => previewQueryLabSync(request(graph))).toThrow(
            expect.objectContaining({ statusCode: 409, code: 'SHARED_NODE_HAS_PINS' })
        )
    })

    it('refuses multiple effective connections before producing a plan', () => {
        const managed = specialist('ZZ-TEST-summary-metrics', 'public.metrics')
        managed.data.inputs = {
            specialistName: managed.id,
            modules: [{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }]
        } as any
        const graph = { nodes: [postgres(), managed], edges: [{ id: 'one', source: 'pg-1', target: managed.id }] }
        expect(() => previewQueryLabSync(request(graph))).toThrow(
            expect.objectContaining({ statusCode: 422, code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS' })
        )
    })
})

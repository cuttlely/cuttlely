import { commitQueryLabPlan, inheritCatalogNodeIds, selectedRelationsFor, stageQueryLabBinding, toggleRelation } from './model'

const graph = {
    nodes: [
        {
            id: 'pg-1',
            data: {
                id: 'pg-1',
                name: 'postgreSQLMCP',
                credential: 'credential-1',
                inputs: { mcpActions: ['query'], analystRelations: ['public.old'] }
            }
        },
        { id: 'specialist-1', data: { id: 'specialist-1', name: 'harnessSpecialist', inputs: { specialistName: 'Metrics' } } }
    ],
    edges: [{ id: 'edge-1', source: 'pg-1', target: 'specialist-1' }]
}

describe('Query Lab manual mapping workbench model', () => {
    it('stages a catalog checkbox, previews it, and applies the reviewed graph through the dirty callback', () => {
        const selected = toggleRelation(selectedRelationsFor(graph.nodes[1], graph.nodes[0]), 'public.metrics', true)
        selected.delete('public.old')
        const staged = stageQueryLabBinding({
            ...graph,
            specialistId: 'specialist-1',
            nodeId: 'pg-1',
            relations: [{ name: 'public.metrics', schema: 'public', relation: 'metrics', kind: 'table' }],
            catalogFingerprint: 'catalog-1'
        })
        const binding = staged.nodes[1].data.queryLab.bindings[0]
        expect(binding).toMatchObject({ mode: 'inherit', postgresNodeId: 'pg-1' })
        expect(binding.relations.map((relation) => relation.name)).toEqual([...selected])

        const markDirty = jest.fn()
        const applied = commitQueryLabPlan(
            staged,
            {
                blockers: [],
                splits: [],
                changes: [
                    {
                        nodeId: 'pg-1',
                        sourceNodeId: 'pg-1',
                        before: { relations: ['public.old'], denyAll: false },
                        after: { relations: ['public.metrics'], denyAll: false },
                        ownerBindings: [{ specialistNodeId: 'specialist-1', bindingId: binding.id }],
                        invalidatePinIds: [],
                        credentialUpdatedDate: '2026-12-22T00:00:00.000Z',
                        materializedFingerprint: 'managed-1'
                    }
                ]
            },
            markDirty
        )

        expect(markDirty).toHaveBeenCalledTimes(1)
        expect(applied.nodes[0].data.inputs.analystRelations).toEqual(['public.metrics'])
        expect(applied.nodes[0].data.queryLabManaged).toMatchObject({
            version: 1,
            credentialUpdatedDate: '2026-12-22T00:00:00.000Z',
            materializedFingerprint: 'managed-1'
        })
    })
})

it('lists every inherit postgres node for preview catalogs', () => {
    const two = {
        nodes: [
            { id: 'pg-1', data: { name: 'postgreSQLMCP', credential: 'c1', inputs: { mcpActions: ['query'] } } },
            { id: 'pg-2', data: { name: 'postgreSQLMCP', credential: 'c2', inputs: { mcpActions: ['query'] } } },
            {
                id: 'specialist-1',
                data: {
                    name: 'harnessSpecialist',
                    queryLab: {
                        version: 1,
                        bindings: [
                            { id: 'b1', postgresNodeId: 'pg-1', mode: 'inherit', relations: [{ name: 'public.a' }], provenance: [] },
                            { id: 'b2', postgresNodeId: 'pg-2', mode: 'inherit', relations: [{ name: 'public.b' }], provenance: [] }
                        ]
                    }
                }
            }
        ],
        edges: [
            { id: 'e1', source: 'pg-1', target: 'specialist-1' },
            { id: 'e2', source: 'pg-2', target: 'specialist-1' }
        ]
    }
    expect(inheritCatalogNodeIds(two).sort()).toEqual(['pg-1', 'pg-2'])
})

import { reconcileLiveUpdatedDate } from '@/utils/queryLab'
import {
    commitQueryLabPlan,
    effectiveAnalystConnectionCount,
    inheritCatalogNodeIds,
    queryLabInventory,
    listHarnessSpecialists,
    removeUnavailableSelections,
    resolvePreviewCatalogs,
    selectedRelationsFor,
    stageQueryLabBinding,
    stageQueryLabBindings,
    mergeStagedRelationRefs,
    stageSuggestedRelations,
    toggleRelation,
    unavailableSelections
} from './model'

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

it.each([
    ['snowflakeQueryLab', 'REPORTING', 'ORDERS'],
    ['bigqueryQueryLab', 'sales', 'orders'],
    ['databricksQueryLab', 'sales', 'orders'],
    ['salesforceQueryLab', 'sfdc', 'Account']
])('maps %s through the shared connection inventory and blocks a second analyst connection', (tool, schema, relation) => {
    const remote = { id: 'remote', data: { name: tool, inputs: { analystRelations: ['unreviewed'] } } }
    const specialist = graph.nodes[1]
    const wire = { id: 'remote-wire', source: remote.id, target: specialist.id }
    const nodes = [remote, specialist]
    const edges = [wire]
    const inventory = queryLabInventory(nodes, edges)
    expect(inventory.connections).toEqual([remote])
    expect(inventory.pairs).toEqual([{ connection: remote, specialist, edge: wire }])
    expect([...selectedRelationsFor(specialist, remote)]).toEqual([])
    const name = `${schema}.${relation}`
    const staged = stageQueryLabBinding({
        nodes,
        edges,
        specialistId: specialist.id,
        nodeId: remote.id,
        relations: [{ name, schema, relation, kind: 'table' }],
        catalogFingerprint: 'catalog-1'
    })
    expect([...selectedRelationsFor(staged.nodes[1], remote)]).toEqual([name])
    const mixed = listHarnessSpecialists([...staged.nodes, graph.nodes[0]], [...edges, ...graph.edges])
    expect(mixed[0].status).toBe('multiple-connections')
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

it('refreshes once per shared credential after catalog expiry and reuses the fresh catalogId across nodes', async () => {
    const sharedGraph = {
        nodes: [
            { id: 'pg-1', data: { name: 'postgreSQLMCP', credential: 'cred-shared', inputs: { mcpActions: ['query'] } } },
            { id: 'pg-2', data: { name: 'postgreSQLMCP', credential: 'cred-shared', inputs: { mcpActions: ['query'] } } },
            { id: 'pg-3', data: { name: 'postgreSQLMCP', credential: 'cred-other', inputs: { mcpActions: ['query'] } } },
            {
                id: 'specialist-1',
                data: {
                    name: 'harnessSpecialist',
                    queryLab: {
                        version: 1,
                        bindings: [
                            { id: 'b1', postgresNodeId: 'pg-1', mode: 'inherit', relations: [{ name: 'public.a' }], provenance: [] },
                            { id: 'b2', postgresNodeId: 'pg-2', mode: 'inherit', relations: [{ name: 'public.b' }], provenance: [] },
                            { id: 'b3', postgresNodeId: 'pg-3', mode: 'inherit', relations: [{ name: 'public.c' }], provenance: [] }
                        ]
                    }
                }
            }
        ],
        edges: [
            { id: 'e1', source: 'pg-1', target: 'specialist-1' },
            { id: 'e2', source: 'pg-2', target: 'specialist-1' },
            { id: 'e3', source: 'pg-3', target: 'specialist-1' }
        ]
    }
    const now = 1_000_000
    const fetchCatalog = jest.fn(async ({ credentialId }) => ({
        catalogId: `fresh-${credentialId}`,
        catalogFingerprint: `fp-${credentialId}`,
        expiresAt: now + 60_000
    }))

    const { catalogs } = await resolvePreviewCatalogs({
        graph: sharedGraph,
        now,
        currentByNode: {
            'pg-1': { catalogId: 'old-1', catalogFingerprint: 'fp', expiresAt: now - 10 },
            'pg-2': { catalogId: 'old-2', catalogFingerprint: 'fp', expiresAt: now - 10 }
        },
        fetchCatalog
    })

    expect(fetchCatalog).toHaveBeenCalledTimes(2)
    expect(fetchCatalog).toHaveBeenNthCalledWith(1, { nodeId: 'pg-1', credentialId: 'cred-shared', refresh: true })
    expect(fetchCatalog).toHaveBeenNthCalledWith(2, { nodeId: 'pg-3', credentialId: 'cred-other', refresh: false })
    expect(catalogs).toEqual([
        { nodeId: 'pg-1', catalogId: 'fresh-cred-shared' },
        { nodeId: 'pg-2', catalogId: 'fresh-cred-shared' },
        { nodeId: 'pg-3', catalogId: 'fresh-cred-other' }
    ])
})

it('reuses a fresh sibling catalog for the same credential without triggering a refresh that evicts it', async () => {
    const sharedGraph = {
        nodes: [
            { id: 'pg-1', data: { name: 'postgreSQLMCP', credential: 'cred-shared', inputs: { mcpActions: ['query'] } } },
            { id: 'pg-2', data: { name: 'postgreSQLMCP', credential: 'cred-shared', inputs: { mcpActions: ['query'] } } },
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
    const now = 1_000_000
    const fetchCatalog = jest.fn()

    const { catalogs } = await resolvePreviewCatalogs({
        graph: sharedGraph,
        now,
        currentByNode: {
            'pg-1': { catalogId: 'still-fresh', catalogFingerprint: 'fp', expiresAt: now + 60_000 }
        },
        fetchCatalog
    })

    expect(fetchCatalog).not.toHaveBeenCalled()
    expect(catalogs).toEqual([
        { nodeId: 'pg-1', catalogId: 'still-fresh' },
        { nodeId: 'pg-2', catalogId: 'still-fresh' }
    ])
})

it('clears obsolete queryLabManaged from a preserved original node after splitting for a manual consumer', () => {
    const staged = {
        nodes: [
            {
                id: 'pg-1',
                data: {
                    id: 'pg-1',
                    name: 'postgreSQLMCP',
                    credential: 'credential-1',
                    inputs: { mcpActions: ['query'], analystRelations: ['public.metrics'] },
                    queryLabManaged: {
                        version: 1,
                        ownerBindings: [{ specialistNodeId: 'specialist-1', bindingId: 'b1' }],
                        sourceNodeId: 'pg-1',
                        materializedFingerprint: 'old-fp',
                        credentialUpdatedDate: '2026-12-22T00:00:00.000Z'
                    }
                }
            },
            {
                id: 'specialist-1',
                data: {
                    id: 'specialist-1',
                    name: 'harnessSpecialist',
                    queryLab: {
                        version: 1,
                        bindings: [
                            { id: 'b1', postgresNodeId: 'pg-1', mode: 'inherit', relations: [{ name: 'public.metrics' }], provenance: [] }
                        ]
                    }
                }
            },
            { id: 'manual-1', data: { id: 'manual-1', name: 'toolAgent', inputs: {} } }
        ],
        edges: [
            { id: 'e1', source: 'pg-1', target: 'specialist-1' },
            { id: 'e2', source: 'pg-1', target: 'manual-1' }
        ]
    }
    const markDirty = jest.fn()
    const applied = commitQueryLabPlan(
        staged,
        {
            blockers: [],
            splits: [
                {
                    sourceNodeId: 'pg-1',
                    newNodeId: 'pg-1_ql_clone',
                    consumerSpecialistNodeIds: ['specialist-1'],
                    reason: 'unmanaged-consumer'
                }
            ],
            changes: [
                {
                    nodeId: 'pg-1_ql_clone',
                    sourceNodeId: 'pg-1',
                    before: { relations: ['public.metrics'], denyAll: false },
                    after: { relations: ['public.metrics'], denyAll: false },
                    ownerBindings: [{ specialistNodeId: 'specialist-1', bindingId: 'b1' }],
                    invalidatePinIds: [],
                    credentialUpdatedDate: '2026-12-22T00:00:00.000Z',
                    materializedFingerprint: 'new-fp'
                }
            ]
        },
        markDirty
    )
    const preserved = applied.nodes.find((node) => node.id === 'pg-1')
    const cloneNode = applied.nodes.find((node) => node.id === 'pg-1_ql_clone')
    expect(preserved.data.queryLabManaged).toBeUndefined()
    expect(preserved.data.inputs.analystRelations).toEqual(['public.metrics'])
    expect(cloneNode.data.queryLabManaged.materializedFingerprint).toBe('new-fp')
})

it('counts only effective analyst connections so a pin-only second PostgreSQL node does not block mapping', () => {
    const mixed = {
        nodes: [
            { id: 'pg-analyst', data: { id: 'pg-analyst', name: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } } },
            { id: 'pg-pins', data: { id: 'pg-pins', name: 'postgreSQLMCP', inputs: { mcpActions: ['run_saved_query'] } } },
            { id: 'specialist-1', data: { id: 'specialist-1', name: 'harnessSpecialist', inputs: {} } }
        ],
        edges: [
            { id: 'e1', source: 'pg-analyst', target: 'specialist-1' },
            { id: 'e2', source: 'pg-pins', target: 'specialist-1' }
        ]
    }
    expect(effectiveAnalystConnectionCount(mixed.nodes, mixed.edges, 'specialist-1')).toBe(1)

    const twoAnalysts = {
        ...mixed,
        nodes: [
            mixed.nodes[0],
            { id: 'pg-pins', data: { id: 'pg-pins', name: 'postgreSQLMCP', inputs: { mcpActions: ['describe'] } } },
            mixed.nodes[2]
        ]
    }
    expect(effectiveAnalystConnectionCount(twoAnalysts.nodes, twoAnalysts.edges, 'specialist-1')).toBe(2)
})

it('stages multiple shared specialists together so a pinned shared node can adopt one identical scope without splitting', () => {
    const sharedPinned = {
        nodes: [
            {
                id: 'pg-1',
                data: {
                    id: 'pg-1',
                    name: 'postgreSQLMCP',
                    credential: 'cred-1',
                    inputs: { mcpActions: ['query'], pinnedQueries: [{ id: 'pin-1', sql: 'select 1' }] }
                }
            },
            { id: 'specialist-1', data: { id: 'specialist-1', name: 'harnessSpecialist', inputs: {} } },
            { id: 'specialist-2', data: { id: 'specialist-2', name: 'harnessSpecialist', inputs: {} } }
        ],
        edges: [
            { id: 'e1', source: 'pg-1', target: 'specialist-1' },
            { id: 'e2', source: 'pg-1', target: 'specialist-2' }
        ]
    }
    const staged = stageQueryLabBindings({
        ...sharedPinned,
        specialistIds: ['specialist-1', 'specialist-2'],
        nodeId: 'pg-1',
        relations: [{ name: 'public.metrics', schema: 'public', relation: 'metrics', kind: 'table' }],
        catalogFingerprint: 'fp-1'
    })
    expect(staged.nodes[1].data.queryLab.bindings[0]).toMatchObject({ mode: 'inherit', postgresNodeId: 'pg-1' })
    expect(staged.nodes[2].data.queryLab.bindings[0]).toMatchObject({ mode: 'inherit', postgresNodeId: 'pg-1' })
})

it('reconciles Canvas Live updatedDate when Query Lab settings advance chatflowUpdatedDate', () => {
    expect(reconcileLiveUpdatedDate('2026-12-22T05:00:00.000Z', '2026-12-22T05:01:00.000Z')).toBe('2026-12-22T05:01:00.000Z')
    expect(reconcileLiveUpdatedDate('2026-12-22T05:01:00.000Z', '2026-12-22T05:00:00.000Z')).toBe('2026-12-22T05:01:00.000Z')
    expect(reconcileLiveUpdatedDate('', '2026-12-22T05:01:00.000Z')).toBe('2026-12-22T05:01:00.000Z')
})

it('removes unavailable selections so switching to another PostgreSQL credential can be repaired and previewed', () => {
    const selected = new Set(['public.old_only', 'public.shared_metrics', 'analytics.missing'])
    const repaired = removeUnavailableSelections(selected, ['public.old_only', 'analytics.missing'])
    expect([...repaired]).toEqual(['public.shared_metrics'])
})

it('does not mark selections as unavailable while more catalog pages remain unloaded', () => {
    const selected = new Set(['public.on_page_1', 'public.on_page_2'])
    const page1 = [{ name: 'public.on_page_1' }]
    expect(unavailableSelections(selected, { nextCursor: 'cursor-2', complete: true }, page1)).toEqual([])
    expect(unavailableSelections(selected, { nextCursor: null, complete: false }, page1)).toEqual([])
    expect(unavailableSelections(selected, { nextCursor: null, complete: true }, page1)).toEqual(['public.on_page_2'])
})

it('stages suggested relations into local selection without removing existing choices or mutating the graph', () => {
    const initial = new Set(['public.existing'])
    const staged = stageSuggestedRelations(initial, ['public.orders', 'public.existing', ''])
    expect([...initial]).toEqual(['public.existing'])
    expect([...staged]).toEqual(['public.existing', 'public.orders'])
})

test('mergeStagedRelationRefs preserves off-page staged relations across successive suggestion responses until fingerprint changes', () => {
    const relA = { name: '"public"."archive_orders"', schema: 'public', relation: 'archive_orders', kind: 'table' }
    const relB = { name: '"public"."archive_invoices"', schema: 'public', relation: 'archive_invoices', kind: 'table' }

    let stagedRefs = { fingerprint: null, byName: {} }
    stagedRefs = mergeStagedRelationRefs(stagedRefs, 'fp-1', [{ relation: relA }], [relA.name])
    stagedRefs = mergeStagedRelationRefs(stagedRefs, 'fp-1', [{ relation: relB }], [relB.name])

    expect(stagedRefs.byName[relA.name]).toEqual(relA)
    expect(stagedRefs.byName[relB.name]).toEqual(relB)

    const afterRefresh = mergeStagedRelationRefs(stagedRefs, 'fp-2', [{ relation: relB }], [relB.name])
    expect(afterRefresh.byName[relA.name]).toBeUndefined()
    expect(afterRefresh.byName[relB.name]).toEqual(relB)
})

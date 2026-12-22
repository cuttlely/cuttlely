import test from 'node:test'
import assert from 'node:assert/strict'
import scope from './query-lab-scope.cjs'
import settings from './query-lab-settings.cjs'
import guard from './runtime/node-guard.cjs'
import { queryAnalystUrl } from './runtime/analyst-store.mjs'

function specialist(id, nodeId, relations, extra = {}) {
    return {
        id,
        data: {
            name: 'harnessSpecialist',
            inputs: { specialistName: id, ...(extra.inputs || {}) },
            queryLab: {
                version: 1,
                bindings: [{ id: `${id}-binding`, postgresNodeId: nodeId, mode: 'inherit', relations, provenance: [] }]
            }
        }
    }
}

function postgres(id, extra = {}) {
    return {
        id,
        data: {
            id,
            name: 'postgreSQLMCP',
            credential: 'credential-1',
            inputs: { mcpActions: ['query', 'describe'], analystRelations: ['public.old'], ...extra }
        }
    }
}

function edge(source, target) {
    return { id: `${source}-${target}`, source, target, sourceHandle: `${source}-output`, targetHandle: `${target}-tools` }
}

test('visibility requires a harness, explicit opt-in, and a complete model reference', () => {
    const llm = { provider: 'chatModel', model: 'small-model', credentialId: 'credential-1', temperature: 0 }
    assert.equal(settings.structurallyComplete(llm), true)
    assert.equal(settings.queryLabVisible('HARNESS', { version: 1, enabled: true, llm }), true)
    assert.equal(settings.queryLabVisible('HARNESS', { version: 1, enabled: false, llm }), false)
    assert.equal(settings.queryLabVisible('CHATFLOW', { version: 1, enabled: true, llm }), false)
})

test('a legacy graph remains unchanged when Query Lab metadata is absent', () => {
    const graph = { nodes: [postgres('pg-1')], edges: [] }
    const before = structuredClone(graph)
    assert.equal(scope.assertQueryLabScopeNormalForm(graph), true)
    assert.equal(scope.assertQueryLabTransition(graph, graph), true)
    assert.deepEqual(graph, before)
    assert.deepEqual(scope.planQueryLabScopes(graph, 'revision-1').changes, [])
})

test('an empty managed selection materializes a deny-all guard and nonempty scope omits it', () => {
    const graph = { nodes: [postgres('pg-1'), specialist('specialist-a', 'pg-1', [])], edges: [edge('pg-1', 'specialist-a')] }
    const plan = scope.planQueryLabScopes(graph, 'revision-1')
    const applied = scope.applyQueryLabScopePlan(graph, plan)
    const node = applied.nodes.find((item) => item.id === 'pg-1')
    assert.equal(node.data.inputs.analystDenyAll, true)
    assert.deepEqual(node.data.inputs.analystRelations, [])
    const next = structuredClone(graph)
    next.nodes[1].data.queryLab.bindings[0].relations = [{ name: 'public.metrics' }]
    const selected = scope.applyQueryLabScopePlan(next, scope.planQueryLabScopes(next, 'revision-2'))
    assert.equal('analystDenyAll' in selected.nodes[0].data.inputs, false)
})

test('deny-all is omitted from old guard shapes and refuses before opening a database', async () => {
    assert.equal('denyAll' in guard.nodeGuardSettings({ analystDenyAll: false }), false)
    assert.equal(guard.nodeGuardSettings({ analystDenyAll: true }).denyAll, true)
    await assert.rejects(queryAnalystUrl('not-a-database', { sql: 'select 1' }, { denyAll: true }), {
        message: 'No relations are selected for this specialist.'
    })
})

test('a shared pin-free node is split without changing its independent consumer', () => {
    const manual = { id: 'manual-specialist', data: { name: 'harnessSpecialist', inputs: { specialistName: 'ZZ-TEST-manual' } } }
    const graph = {
        nodes: [postgres('pg-1'), specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }]), manual],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics'), edge('pg-1', 'manual-specialist')]
    }
    const plan = scope.planQueryLabScopes(graph, 'revision-1')
    assert.equal(plan.splits.length, 1)
    const applied = scope.applyQueryLabScopePlan(graph, plan)
    assert.equal(applied.edges.find((item) => item.target === 'manual-specialist').source, 'pg-1')
    assert.notEqual(applied.edges.find((item) => item.target === 'ZZ-TEST-summary-metrics').source, 'pg-1')
})

test('a non-specialist consumer remains on the original node during a reviewed split', () => {
    const observer = { id: 'observer-1', data: { name: 'plainToolConsumer', inputs: {} } }
    const graph = {
        nodes: [postgres('pg-1'), specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }]), observer],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics'), edge('pg-1', 'observer-1')]
    }
    const applied = scope.applyQueryLabScopePlan(graph, scope.planQueryLabScopes(graph, 'revision-1'))
    assert.equal(applied.edges.find((item) => item.target === 'observer-1').source, 'pg-1')
    assert.deepEqual(applied.nodes.find((item) => item.id === 'pg-1').data.inputs.analystRelations, ['public.old'])
    assert.notEqual(applied.edges.find((item) => item.target === 'ZZ-TEST-summary-metrics').source, 'pg-1')
})

test('saved queries block a shared-node split before graph mutation', () => {
    const graph = {
        nodes: [
            postgres('pg-1', { pinnedQueries: [{ id: 'pin-1', sql: 'select 1' }] }),
            specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }]),
            specialist('ZZ-TEST-detail-risk', 'pg-1', [{ name: 'public.risk' }])
        ],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics'), edge('pg-1', 'ZZ-TEST-detail-risk')]
    }
    const plan = scope.planQueryLabScopes(graph, 'revision-1')
    assert.equal(plan.blockers[0].code, 'SHARED_NODE_HAS_PINS')
    assert.throws(() => scope.applyQueryLabScopePlan(graph, plan), { code: 'SHARED_NODE_HAS_PINS' })
    assert.equal(graph.nodes.length, 3)
})

test('a managed specialist with a second effective PostgreSQL source is refused', () => {
    const managed = specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }], {
        inputs: { modules: [{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }] }
    })
    const graph = { nodes: [postgres('pg-1'), managed], edges: [edge('pg-1', managed.id)] }
    assert.throws(() => scope.assertQueryLabConnectionCardinality(graph), {
        code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS',
        message: scope.MULTIPLE_MESSAGE
    })
})

test('a PostgreSQL source wrapped by an upstream tool still counts toward the managed limit', () => {
    const wrapper = { id: 'wrapper-1', data: { name: 'toolWrapper', inputs: {} } }
    const managed = specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }])
    const graph = {
        nodes: [postgres('pg-1'), postgres('pg-2'), wrapper, managed],
        edges: [edge('pg-1', managed.id), edge('pg-2', wrapper.id), edge(wrapper.id, managed.id)]
    }
    assert.throws(() => scope.assertQueryLabConnectionCardinality(graph), { code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS' })
})

test('removing authoring markers cannot bypass connection cardinality', () => {
    const previous = {
        nodes: [postgres('pg-1'), specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }])],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics')]
    }
    const next = structuredClone(previous)
    delete next.nodes[1].data.queryLab
    next.nodes[1].data.inputs.modules = [
        { nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } },
        { nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }
    ]
    assert.throws(() => scope.assertQueryLabTransition(previous, next), { code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS' })
})

test('portable inherit without ownership is allowed when drafts opt in', () => {
    const canvas = {
        nodes: [
            {
                id: 'pg-1',
                data: {
                    name: 'postgreSQLMCP',
                    inputs: { mcpActions: ['query'], analystRelations: ['public.metrics'] }
                }
            },
            {
                id: 'ZZ-TEST-summary-metrics',
                data: {
                    name: 'harnessSpecialist',
                    inputs: { specialistName: 'ZZ-TEST-summary-metrics' },
                    queryLab: {
                        version: 1,
                        bindings: [
                            {
                                id: 'binding-1',
                                postgresNodeId: 'pg-1',
                                mode: 'inherit',
                                relations: [{ name: 'public.metrics' }],
                                provenance: []
                            }
                        ]
                    }
                }
            }
        ],
        edges: [{ id: 'e1', source: 'pg-1', target: 'ZZ-TEST-summary-metrics' }]
    }
    assert.throws(() => scope.assertQueryLabScopeNormalForm(canvas), { code: 'QL_SYNC_REQUIRED' })
    assert.equal(scope.assertQueryLabScopeNormalForm(canvas, { allowUnverifiedInherit: true }), true)
    assert.equal(scope.assertQueryLabTransition(canvas, canvas, { allowUnverifiedInherit: true }), true)
})

test('managed ownership cannot be stripped into an unrestricted legacy connection', () => {
    const draft = {
        nodes: [postgres('pg-1'), specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }])],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics')]
    }
    const previous = scope.applyQueryLabScopePlan(draft, scope.planQueryLabScopes(draft, 'revision-1'))
    const next = structuredClone(previous)
    delete next.nodes.find((node) => node.id === 'pg-1').data.queryLabManaged
    delete next.nodes.find((node) => node.id === 'ZZ-TEST-summary-metrics').data.queryLab
    next.nodes.find((node) => node.id === 'pg-1').data.inputs.analystRelations = []
    delete next.nodes.find((node) => node.id === 'pg-1').data.inputs.analystDenyAll
    assert.throws(() => scope.assertQueryLabTransition(previous, next), { code: 'QL_MANAGED_SCOPE_REMOVED' })
})

test('an explicit manual detach preserves the reviewed restriction', () => {
    const draft = {
        nodes: [postgres('pg-1'), specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }])],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics')]
    }
    const previous = scope.applyQueryLabScopePlan(draft, scope.planQueryLabScopes(draft, 'revision-1'))
    const next = structuredClone(previous)
    next.nodes.find((node) => node.id === 'ZZ-TEST-summary-metrics').data.queryLab.bindings[0].mode = 'manual'
    delete next.nodes.find((node) => node.id === 'pg-1').data.queryLabManaged
    assert.equal(scope.assertQueryLabTransition(previous, next), true)
})

test('an unrelated unmarked specialist keeps its established connection behavior', () => {
    const managed = specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }])
    const established = {
        id: 'legacy-specialist',
        data: {
            name: 'harnessSpecialist',
            inputs: {
                specialistName: 'ZZ-TEST-detail-risk',
                modules: [
                    { nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } },
                    { nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }
                ]
            }
        }
    }
    const graph = {
        nodes: [postgres('pg-1'), managed, established],
        edges: [edge('pg-1', managed.id)]
    }
    assert.equal(scope.assertQueryLabConnectionCardinality(graph), true)
})

test('the harness compile gate reports the same connection-cardinality code', async () => {
    const { assertFlowLimits } = await import('./sync-from-flow.mjs')
    const managed = specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }], {
        inputs: { modules: [{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }] }
    })
    const graph = { nodes: [postgres('pg-1'), managed], edges: [edge('pg-1', managed.id)] }
    assert.throws(() => assertFlowLimits({ name: 'ZZ-TEST-query-lab', flowData: JSON.stringify(graph) }), {
        code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS'
    })
})

test('serialized JSON-string modules and mcpServers count toward the Beta single-connection limit', () => {
    for (const field of ['modules', 'mcpServers']) {
        const managed = specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }], {
            inputs: { [field]: JSON.stringify([{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }]) }
        })
        const graph = { nodes: [postgres('pg-1'), managed], edges: [edge('pg-1', managed.id)] }
        const plan = scope.planQueryLabScopes(graph, 'revision-1')
        assert.equal(plan.blockers[0].code, 'QL_MULTIPLE_POSTGRES_CONNECTIONS')
        assert.throws(() => scope.assertQueryLabConnectionCardinality(graph), { code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS' })
    }
})

test('splitting an already-managed node that gained a manual consumer clears obsolete queryLabManaged on the preserved original', () => {
    const original = postgres('pg-1', { analystRelations: ['public.metrics'] })
    original.data.queryLabManaged = {
        version: 1,
        ownerBindings: [{ specialistNodeId: 'ZZ-TEST-summary-metrics', bindingId: 'ZZ-TEST-summary-metrics-binding' }],
        sourceNodeId: 'pg-1',
        materializedFingerprint: 'old-fp',
        credentialUpdatedDate: '2026-12-22T00:00:00.000Z'
    }
    const manual = { id: 'ZZ-TEST-manual-agent', data: { id: 'ZZ-TEST-manual-agent', name: 'toolAgent', inputs: {} } }
    const graph = {
        nodes: [original, specialist('ZZ-TEST-summary-metrics', 'pg-1', [{ name: 'public.metrics' }]), manual],
        edges: [edge('pg-1', 'ZZ-TEST-summary-metrics'), edge('pg-1', manual.id)]
    }
    const plan = scope.planQueryLabScopes(graph, 'revision-2')
    assert.equal(plan.blockers.length, 0)
    assert.equal(plan.splits.length, 1)
    const applied = scope.applyQueryLabScopePlan(graph, plan)
    const preserved = applied.nodes.find((node) => node.id === 'pg-1')
    assert.equal(preserved.data.queryLabManaged, undefined)
    assert.deepEqual(preserved.data.inputs.analystRelations, ['public.metrics'])
    assert.equal(scope.assertQueryLabScopeNormalForm(applied), true)
})

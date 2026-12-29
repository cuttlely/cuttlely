jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
import queryLabApi from '@/api/queryLab'
import { generateExportFlowData } from '@/utils/genericHelper'
import {
    applyLocalScopePlan,
    buildLocalScopePlan,
    buildQueryLabConfigPayload,
    detachManagedPostgresNode,
    findUnavailableSelections,
    listHarnessSpecialists,
    mergeSuggestionProposals,
    queryLabVisible,
    serializeNodeGuardSettings,
    scopeRollback,
    mergeScopeRollback,
    revertScopeRollback,
    structurallyCompleteLlm
} from './model'

const makePgNode = (id, { credential = 'cred-pg-1', relations = [], denyAll = false, pins = [] } = {}) => ({
    id,
    position: { x: 100, y: 100 },
    data: {
        id,
        name: 'postgreSQLMCP',
        label: `PostgreSQL ${id}`,
        credential,
        inputParams: [{ name: 'analystRelations', type: 'json' }],
        inputs: {
            analystRelations: relations,
            ...(denyAll ? { analystDenyAll: true } : {}),
            ...(pins.length ? { pinnedQueries: pins } : {}),
            analystMaxRows: 500
        }
    }
})

const makeSpecialistNode = (id, specialistName, bindings = []) => ({
    id,
    position: { x: 400, y: 100 },
    data: {
        id,
        name: 'harnessSpecialist',
        label: specialistName,
        inputParams: [{ name: 'specialistName', type: 'string' }],
        inputs: {
            specialistName,
            routingSummary: `Handles ${specialistName}`
        },
        ...(bindings.length ? { queryLab: { version: 1, bindings } } : {})
    }
})

describe('Query Lab model — strict two-part gate & config payload', () => {
    const completeLlm = {
        provider: 'chatOpenAI',
        model: 'gpt-4o-mini',
        credentialId: 'cred-llm-1',
        temperature: 0
    }

    test('queryLabVisible enforces HARNESS + version=1 + enabled=true + complete llm', () => {
        expect(queryLabVisible('HARNESS', null)).toBe(false)
        expect(queryLabVisible('HARNESS', { version: 1, enabled: false, llm: completeLlm, revision: 1 })).toBe(false)
        expect(queryLabVisible('HARNESS', { version: 1, enabled: true, llm: { ...completeLlm, model: '' }, revision: 1 })).toBe(false)
        expect(queryLabVisible('HARNESS', { version: 1, enabled: true, llm: { ...completeLlm, temperature: 3 }, revision: 1 })).toBe(false)
        expect(queryLabVisible('CHATFLOW', { version: 1, enabled: true, llm: completeLlm, revision: 1 })).toBe(false)
        expect(queryLabVisible('HARNESS', { version: 1, enabled: true, llm: completeLlm, revision: 1 })).toBe(true)
    })

    test('structurallyCompleteLlm validates bounds and finite temperature', () => {
        expect(structurallyCompleteLlm(completeLlm)).toBe(true)
        expect(structurallyCompleteLlm({ ...completeLlm, temperature: 2 })).toBe(true)
        expect(structurallyCompleteLlm({ ...completeLlm, temperature: -0.1 })).toBe(false)
        expect(structurallyCompleteLlm({ ...completeLlm, temperature: Number.NaN })).toBe(false)
    })

    test('buildQueryLabConfigPayload strips unknown properties and queryLabApi rejects forbidden secret keys', () => {
        const payload = buildQueryLabConfigPayload({
            action: 'set',
            enabled: true,
            llm: { ...completeLlm, apiKey: 'sk-should-not-leak' },
            expectedConfigRevision: 1,
            expectedChatflowUpdatedDate: '2026-12-22T00:00:00.000Z'
        })
        expect(payload.llm).toEqual(completeLlm)
        expect(payload.llm.apiKey).toBeUndefined()

        expect(() => queryLabApi.saveConfig('cf-1', { action: 'set', enabled: true, apiKey: 'sk-test' })).toThrow(
            /Forbidden Query Lab configuration property/
        )
        expect(() => queryLabApi.testConfig('cf-1', { llm: { ...completeLlm, password: 'secret' } })).toThrow(
            /Forbidden Query Lab configuration property/
        )
    })
})

describe('Query Lab model — scope planning, SHARED_NODE_HAS_PINS, and fingerprint preservation', () => {
    const relA = {
        name: '"analytics"."mv_monthly_summary"',
        schema: 'analytics',
        relation: 'mv_monthly_summary',
        kind: 'materialized_view'
    }
    const relB = { name: '"analytics"."v_risk_events"', schema: 'analytics', relation: 'v_risk_events', kind: 'view' }

    test('dedicated node materializes analystRelations and omits analystDenyAll when false (legacy Dashflows fingerprint)', () => {
        const pg = makePgNode('pg_1')
        const sp = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics')
        const edges = [{ id: 'e1', source: 'pg_1', target: 'sp_1' }]
        const draft = {
            sp_1: [{ id: 'b1', postgresNodeId: 'pg_1', mode: 'inherit', relations: [relA], provenance: [] }]
        }

        const plan = buildLocalScopePlan([pg, sp], edges, draft)
        expect(plan.blockers).toEqual([])
        expect(plan.splits).toEqual([])
        expect(plan.changes).toHaveLength(1)

        const applied = applyLocalScopePlan([pg, sp], edges, plan, draft)
        const updatedPg = applied.nodes.find((n) => n.id === 'pg_1')
        expect(updatedPg.data.inputs.analystRelations).toEqual([relA.name])
        // Locked Amendment 2: analystDenyAll must be omitted when false/absent
        expect(Object.prototype.hasOwnProperty.call(updatedPg.data.inputs, 'analystDenyAll')).toBe(false)
        const serialized = serializeNodeGuardSettings(updatedPg.data.inputs)
        expect(Object.prototype.hasOwnProperty.call(serialized, 'analystDenyAll')).toBe(false)
        expect(serialized.analystRelations).toEqual([relA.name])
    })

    test('empty managed selection writes analystDenyAll=true instead of unrestricted empty access', () => {
        const pg = makePgNode('pg_1', { relations: [relA.name] })
        const sp = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics')
        const edges = [{ id: 'e1', source: 'pg_1', target: 'sp_1' }]
        const draft = {
            sp_1: [{ id: 'b1', postgresNodeId: 'pg_1', mode: 'inherit', relations: [], provenance: [] }]
        }

        const plan = buildLocalScopePlan([pg, sp], edges, draft)
        const applied = applyLocalScopePlan([pg, sp], edges, plan, draft)
        const updatedPg = applied.nodes.find((n) => n.id === 'pg_1')
        expect(updatedPg.data.inputs.analystRelations).toEqual([])
        expect(updatedPg.data.inputs.analystDenyAll).toBe(true)
        expect(serializeNodeGuardSettings(updatedPg.data.inputs).analystDenyAll).toBe(true)
    })

    test('Locked Amendment 1: refuses auto-split with 409 SHARED_NODE_HAS_PINS when shared node has pinnedQueries', () => {
        const pg = makePgNode('pg_shared', { pins: [{ id: 'pin-1', name: 'monthly_total', sql: 'SELECT 1' }] })
        const sp1 = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics')
        const sp2 = makeSpecialistNode('sp_2', 'ZZ-TEST-detail-risk')
        const edges = [
            { id: 'e1', source: 'pg_shared', target: 'sp_1' },
            { id: 'e2', source: 'pg_shared', target: 'sp_2' }
        ]
        const draft = {
            sp_1: [{ id: 'b1', postgresNodeId: 'pg_shared', mode: 'inherit', relations: [relA], provenance: [] }],
            sp_2: [{ id: 'b2', postgresNodeId: 'pg_shared', mode: 'inherit', relations: [relB], provenance: [] }]
        }

        const plan = buildLocalScopePlan([pg, sp1, sp2], edges, draft)
        expect(plan.blockers).toEqual(
            expect.arrayContaining([expect.objectContaining({ code: 'SHARED_NODE_HAS_PINS', status: 409, nodeId: 'pg_shared' })])
        )
        expect(plan.splits).toEqual([])
        expect(() => applyLocalScopePlan([pg, sp1, sp2], edges, plan, draft)).toThrow(/blocked/)
    })

    test('pin-free shared node produces reviewed Split by scope preserving non-secret inputs and unmanaged consumers', () => {
        const pg = makePgNode('pg_shared', { relations: ['"public"."legacy_table"'] })
        const sp1 = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics')
        const sp2 = makeSpecialistNode('sp_2', 'ZZ-TEST-detail-risk') // unmanaged consumer
        const edges = [
            { id: 'e1', source: 'pg_shared', target: 'sp_1' },
            { id: 'e2', source: 'pg_shared', target: 'sp_2' }
        ]
        const draft = {
            sp_1: [{ id: 'b1', postgresNodeId: 'pg_shared', mode: 'inherit', relations: [relA], provenance: [] }]
        }

        const plan = buildLocalScopePlan([pg, sp1, sp2], edges, draft)
        expect(plan.blockers).toEqual([])
        expect(plan.splits).toHaveLength(1)
        expect(plan.splits[0]).toMatchObject({
            sourceNodeId: 'pg_shared',
            consumerSpecialistNodeIds: ['sp_1'],
            reason: 'unmanaged-consumer'
        })

        const applied = applyLocalScopePlan([pg, sp1, sp2], edges, plan, draft)
        const cloned = applied.nodes.find((n) => n.id === plan.splits[0].newNodeId)
        expect(cloned).toBeDefined()
        expect(cloned.data.inputs.analystMaxRows).toBe(500)
        expect(cloned.data.inputs.analystRelations).toEqual([relA.name])
        // Unmanaged consumer edge stays on original pg_shared
        expect(applied.edges.find((e) => e.target === 'sp_2').source).toBe('pg_shared')
        expect(applied.edges.find((e) => e.target === 'sp_1').source).toBe(cloned.id)
    })

    test('multiple PostgreSQL nodes wired to one specialist emits 422 QL_MULTIPLE_POSTGRES_CONNECTIONS', () => {
        const pg1 = makePgNode('pg_1')
        const pg2 = makePgNode('pg_2')
        const sp = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics')
        const edges = [
            { id: 'e1', source: 'pg_1', target: 'sp_1' },
            { id: 'e2', source: 'pg_2', target: 'sp_1' }
        ]

        const specialists = listHarnessSpecialists([pg1, pg2, sp], edges)
        expect(specialists[0].status).toBe('multiple-connections')

        const untouchedPlan = buildLocalScopePlan([pg1, pg2, sp], edges, {})
        expect(untouchedPlan.blockers).toEqual([])

        const managedPlan = buildLocalScopePlan([pg1, pg2, sp], edges, {
            sp_1: [{ id: 'b1', postgresNodeId: 'pg_1', mode: 'inherit', relations: [] }]
        })
        expect(managedPlan.blockers).toEqual(
            expect.arrayContaining([expect.objectContaining({ code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS', status: 422, nodeId: 'sp_1' })])
        )
    })

    test('detachManagedPostgresNode, findUnavailableSelections, mergeSuggestionProposals, and sanitized export', () => {
        const pg = makePgNode('pg_1', { relations: [relA.name] })
        pg.data.queryLabManaged = { version: 1, ownerBindings: [{ specialistNodeId: 'sp_1', bindingId: 'b1' }] }
        const sp = makeSpecialistNode('sp_1', 'ZZ-TEST-summary-metrics', [
            {
                id: 'b1',
                postgresNodeId: 'pg_1',
                mode: 'inherit',
                relations: [relA],
                provenance: [{ name: relA.name, source: 'assistant', suggestionId: 'sug-123', catalogFingerprint: 'fp-1' }]
            }
        ])

        // Export strips provenance/suggestionId/catalogFingerprint while keeping non-secret relation intent
        const exported = generateExportFlowData({ nodes: [structuredClone(sp)], edges: [] })
        expect(exported.nodes[0].data.queryLab.bindings[0].relations).toEqual([relA])
        expect(exported.nodes[0].data.queryLab.bindings[0].provenance).toEqual([])

        // Detach to manual clears queryLabManaged and switches binding to manual without altering analystRelations
        const detached = detachManagedPostgresNode([pg, sp], 'pg_1')
        expect(detached.find((n) => n.id === 'pg_1').data.queryLabManaged).toBeUndefined()
        expect(detached.find((n) => n.id === 'pg_1').data.inputs.analystRelations).toEqual([relA.name])
        expect(detached.find((n) => n.id === 'sp_1').data.queryLab.bindings[0].mode).toBe('manual')

        // Unavailable selections stay visible rather than being pruned
        expect(findUnavailableSelections([relA, relB], [relA])).toEqual([relB])

        // Additive merge preserves manual selection; replace mode swaps cleanly
        const added = mergeSuggestionProposals({
            currentRelations: [relA],
            proposedRelations: [relB],
            mode: 'add',
            suggestionId: 'sug-1',
            catalogFingerprint: 'fp-1'
        })
        expect(added.relations.map((r) => r.name)).toEqual([relA.name, relB.name])

        const replaced = mergeSuggestionProposals({
            currentRelations: [relA],
            proposedRelations: [relB],
            mode: 'replace',
            suggestionId: 'sug-1',
            catalogFingerprint: 'fp-1'
        })
        expect(replaced.relations.map((r) => r.name)).toEqual([relB.name])
    })
})

describe('Query Lab scope rollback', () => {
    const relation = (name) => ({ name, schema: 'public', relation: name, kind: 'table' })
    const fixture = () => {
        const nodes = [makePgNode('pg'), makeSpecialistNode('sp', 'Summary'), makeSpecialistNode('manual', 'Manual')]
        const edges = [
            { id: 'original', source: 'pg', target: 'sp' },
            { id: 'manual-edge', source: 'pg', target: 'manual' }
        ]
        const draft = { sp: [{ id: 'b1', postgresNodeId: 'pg', mode: 'inherit', relations: [relation('orders')], provenance: [] }] }
        const plan = buildLocalScopePlan(nodes, edges, draft)
        return { nodes, edges, after: applyLocalScopePlan(nodes, edges, plan, draft) }
    }

    test('scopeRollback records only Query Lab fields', () => {
        const { nodes, edges } = fixture()
        nodes[0].data.queryLabManaged = { version: 1, sourceNodeId: 'pg', ownerBindings: [] }
        const draft = { sp: [{ id: 'b1', postgresNodeId: 'pg', mode: 'inherit', relations: [relation('orders')], provenance: [] }] }
        const after = applyLocalScopePlan(nodes, edges, buildLocalScopePlan(nodes, edges, draft), draft)
        const rollback = scopeRollback(nodes, edges, after)
        expect(Object.keys(rollback.nodes)).toEqual(['pg', 'sp'])
        expect(rollback.nodes.pg).toEqual({
            inputs: { analystRelations: [], analystDenyAll: undefined },
            queryLabManaged: nodes[0].data.queryLabManaged,
            queryLab: undefined
        })
        expect(rollback.nodes.sp).toEqual({
            inputs: { analystRelations: undefined, analystDenyAll: undefined },
            queryLabManaged: undefined,
            queryLab: undefined
        })
        expect(rollback.addedNodeIds).toEqual([after.nodes[3].id])
        expect(rollback.removedEdges).toEqual([edges[0]])
        expect(rollback.addedEdgeIds).toEqual([after.edges[0].id])
        expect(rollback.pins).toEqual({})
    })

    test('revertScopeRollback restores the saved tables and keeps other edits', () => {
        const { nodes, edges, after } = fixture()
        const rollback = scopeRollback(nodes, edges, after)
        const current = after.nodes.map((node) =>
            node.id === 'sp'
                ? {
                      ...node,
                      position: { x: 900, y: 800 },
                      data: { ...node.data, inputs: { ...node.data.inputs, routingSummary: 'Edited on Canvas' } }
                  }
                : node
        )
        const extra = makePgNode('other')
        const extraEdge = { id: 'extra', source: 'other', target: 'manual' }
        const reverted = revertScopeRollback([...current, extra], [...after.edges, extraEdge], rollback)
        expect(reverted.nodes.map((node) => node.id)).toEqual(['pg', 'sp', 'manual', 'other'])
        expect(reverted.nodes[0]).toBe(current[0])
        expect(reverted.nodes[2]).toBe(current[2])
        expect(reverted.nodes[3]).toBe(extra)
        expect(reverted.nodes[1].position).toBe(current[1].position)
        expect(reverted.nodes[1].data.inputs).toEqual(current[1].data.inputs)
        expect(reverted.nodes[1].data).not.toHaveProperty('queryLab')
        expect(reverted.edges).toEqual([edges[1], extraEdge, edges[0]])
        expect(reverted.edges[1]).toBe(extraEdge)
        // Missing nodes are never resurrected; edges to them are not restored.
        const deleted = revertScopeRollback(
            current.filter((node) => node.id !== 'sp'),
            after.edges,
            rollback
        )
        expect(deleted.edges).toEqual([edges[1]])
    })

    test('two applies roll back to the saved state, not the first apply', () => {
        const nodes = [makePgNode('pg', { relations: ['saved'], denyAll: true }), makeSpecialistNode('sp', 'Summary')]
        nodes[0].data.queryLabManaged = { version: 1, sourceNodeId: 'pg', materializedFingerprint: 'saved', ownerBindings: [] }
        nodes[1].data.queryLab = {
            version: 1,
            bindings: [{ id: 'saved', postgresNodeId: 'pg', mode: 'inherit', relations: [relation('saved')] }]
        }
        const edges = [{ id: 'e', source: 'pg', target: 'sp' }]
        const apply = (graph, name) => {
            const draft = { sp: [{ id: 'b1', postgresNodeId: 'pg', mode: 'inherit', relations: [relation(name)], provenance: [] }] }
            return applyLocalScopePlan(graph.nodes, graph.edges, buildLocalScopePlan(graph.nodes, graph.edges, draft), draft)
        }
        const first = apply({ nodes, edges }, 'first')
        const second = apply(first, 'second')
        const merged = mergeScopeRollback(scopeRollback(nodes, edges, first), scopeRollback(first.nodes, first.edges, second))
        expect(revertScopeRollback(second.nodes, second.edges, merged)).toEqual({ nodes, edges })
        const split = fixture()
        const splitRollback = scopeRollback(split.nodes, split.edges, split.after)
        expect(revertScopeRollback(split.after.nodes, split.after.edges, mergeScopeRollback(null, splitRollback))).toEqual({
            nodes: split.nodes,
            edges: [split.edges[1], split.edges[0]]
        })
        const restoredEdge = { nodes: {}, pins: {}, addedNodeIds: [], removedEdges: [], addedEdgeIds: ['original'] }
        expect(mergeScopeRollback(splitRollback, restoredEdge).removedEdges).toEqual([])
    })

    test('rollback gives tested pins their stamps back', () => {
        for (const asString of [true, false]) {
            const pins = [{ id: 'pin', sql: 'SELECT 1', testedStamp: { revision: 1 }, testedAt: '2026-12-22', testedBy: 'tester' }]
            const nodes = [makePgNode('pg', { pins: asString ? JSON.stringify(pins) : pins })]
            const after = applyLocalScopePlan(nodes, [], {
                changes: [{ nodeId: 'pg', after: { relations: ['orders'], denyAll: false }, invalidatePinIds: ['pin'] }]
            })
            const rollback = scopeRollback(nodes, [], after)
            const invalidated = asString ? JSON.parse(after.nodes[0].data.inputs.pinnedQueries) : after.nodes[0].data.inputs.pinnedQueries
            expect(invalidated[0]).toMatchObject({ needsRetest: true, retestReason: 'Relation scope changed' })
            expect(invalidated[0]).not.toHaveProperty('testedStamp')
            const reverted = revertScopeRollback(after.nodes, [], rollback)
            expect(reverted.nodes[0].data.inputs.pinnedQueries).toEqual(nodes[0].data.inputs.pinnedQueries)
            // A Canvas edit may change the serialization form after Apply; preserve the current form.
            const switched = after.nodes.map((node) => ({
                ...node,
                data: {
                    ...node.data,
                    inputs: {
                        ...node.data.inputs,
                        pinnedQueries: asString ? invalidated : JSON.stringify(invalidated)
                    }
                }
            }))
            const switchedValue = revertScopeRollback(switched, [], rollback).nodes[0].data.inputs.pinnedQueries
            expect(switchedValue).toEqual(asString ? pins : JSON.stringify(pins))
            const again = applyLocalScopePlan(after.nodes, [], {
                changes: [{ nodeId: 'pg', after: { relations: ['customers'], denyAll: false }, invalidatePinIds: ['pin'] }]
            })
            expect(revertScopeRollback(again.nodes, [], mergeScopeRollback(rollback, scopeRollback(after.nodes, [], again))).nodes).toEqual(
                nodes
            )
        }
    })

    test('rollback leaves a pin edited or re-tested after apply alone', () => {
        const pins = ['edited', 'tested', 'untouched', 'deleted'].map((id) => ({ id, sql: 'SELECT 1', testedStamp: 'original' }))
        const nodes = [makePgNode('pg', { pins })]
        const after = applyLocalScopePlan(nodes, [], {
            changes: [{ nodeId: 'pg', after: { relations: ['orders'], denyAll: false }, invalidatePinIds: pins.map((pin) => pin.id) }]
        })
        const rollback = scopeRollback(nodes, [], after)
        const currentPins = after.nodes[0].data.inputs.pinnedQueries
            .slice(0, 3)
            .map((pin) =>
                pin.id === 'edited' ? { ...pin, sql: 'SELECT 2' } : pin.id === 'tested' ? { ...pin, testedStamp: 'fresh' } : pin
            )
        currentPins.push({ id: 'added', sql: 'SELECT 3' })
        const current = [
            { ...after.nodes[0], data: { ...after.nodes[0].data, inputs: { ...after.nodes[0].data.inputs, pinnedQueries: currentPins } } }
        ]
        const reverted = revertScopeRollback(current, [], rollback).nodes[0].data.inputs.pinnedQueries
        expect(reverted).toEqual([currentPins[0], currentPins[1], pins[2], currentPins[3]])
        expect(reverted[0]).toBe(currentPins[0])
        expect(reverted[1]).toBe(currentPins[1])
        expect(reverted[2]).not.toHaveProperty('needsRetest')
        expect(reverted[2]).not.toHaveProperty('retestReason')
    })
})

jest.mock('@/store/constant', () => ({ uiBaseURL: 'http://localhost', baseURL: 'http://localhost' }))
import { applyLocalScopePlan, buildLocalScopePlan } from './model'

// Recheck for issue #830 item 4: diverging scopes on a shared node after an earlier unmanaged-consumer split.
const relA = { name: '"analytics"."mv_monthly_summary"', schema: 'analytics', relation: 'mv_monthly_summary', kind: 'materialized_view' }
const relB = { name: '"analytics"."v_risk_events"', schema: 'analytics', relation: 'v_risk_events', kind: 'view' }
const relC = { name: '"analytics"."fact_orders"', schema: 'analytics', relation: 'fact_orders', kind: 'table' }

const pgNode = (id, relations = []) => ({
    id,
    position: { x: 0, y: 0 },
    data: { id, name: 'postgreSQLMCP', label: id, credential: 'cred-pg-1', inputs: { analystRelations: relations } }
})
const specialist = (id, name, bindings = []) => ({
    id,
    position: { x: 300, y: 0 },
    data: {
        id,
        name: 'harnessSpecialist',
        label: name,
        inputs: { specialistName: name },
        ...(bindings.length ? { queryLab: { version: 1, bindings } } : {})
    }
})
const binding = (id, postgresNodeId, relations) => ({ id, postgresNodeId, mode: 'inherit', relations, provenance: [] })
const wiredPg = (graph, specialistId) => graph.edges.filter((e) => e.target === specialistId).map((e) => e.source)

describe('Split by scope recheck: diverging scopes after an unmanaged-consumer split', () => {
    it('offers Split by scope when diverging scopes are staged on a node both specialists still share', () => {
        const pg = pgNode('pg_shared')
        const summary = specialist('sp_1', 'ZZ-TEST-summary-metrics', [binding('b1', 'pg_shared', [relA])])
        const detail = specialist('sp_2', 'ZZ-TEST-detail-risk', [binding('b2', 'pg_shared', [relA])])
        const edges = [
            { id: 'e1', source: 'pg_shared', target: 'sp_1' },
            { id: 'e2', source: 'pg_shared', target: 'sp_2' }
        ]
        const plan = buildLocalScopePlan([pg, summary, detail], edges, { sp_2: [binding('b2', 'pg_shared', [relA, relB, relC])] })
        expect(plan.blockers).toEqual([])
        expect(plan.splits).toHaveLength(1)
        expect(plan.splits[0]).toMatchObject({ sourceNodeId: 'pg_shared', reason: 'different-scopes' })
    })

    it('does not offer another split for diverging scopes once the unmanaged-consumer split put the specialists on separate nodes', () => {
        // Start: both specialists wired to one unmanaged shared node.
        const pg = pgNode('pg_shared')
        const summary = specialist('sp_1', 'ZZ-TEST-summary-metrics')
        const detail = specialist('sp_2', 'ZZ-TEST-detail-risk')
        const edges = [
            { id: 'e1', source: 'pg_shared', target: 'sp_1' },
            { id: 'e2', source: 'pg_shared', target: 'sp_2' }
        ]

        // Step 1: map summary while detail is still an unmanaged consumer -> unmanaged-consumer split.
        const step1 = buildLocalScopePlan([pg, summary, detail], edges, { sp_1: [binding('b1', 'pg_shared', [relA, relB])] })
        expect(step1.splits).toHaveLength(1)
        expect(step1.splits[0]).toMatchObject({ consumerSpecialistNodeIds: ['sp_1'], reason: 'unmanaged-consumer' })
        const afterSplit = applyLocalScopePlan([pg, summary, detail], edges, step1, { sp_1: [binding('b1', 'pg_shared', [relA, relB])] })
        const cloneId = step1.splits[0].newNodeId
        expect(wiredPg(afterSplit, 'sp_1')).toEqual([cloneId])
        expect(wiredPg(afterSplit, 'sp_2')).toEqual(['pg_shared'])

        // Step 2: map detail to the same equal scope on the original node; the nodes stay separate.
        const detailEqual = { sp_2: [binding('b2', 'pg_shared', [relA, relB])] }
        const step2 = buildLocalScopePlan(afterSplit.nodes, afterSplit.edges, detailEqual)
        expect(step2.splits).toEqual([])
        const afterEqual = applyLocalScopePlan(afterSplit.nodes, afterSplit.edges, step2, detailEqual)
        expect(
            afterEqual.nodes
                .filter((n) => n.data.name === 'postgreSQLMCP')
                .map((n) => n.id)
                .sort()
        ).toEqual(['pg_shared', cloneId].sort())

        // Step 3: give detail a diverging scope. It is alone on pg_shared, so no shared node carries diverging scopes.
        const detailDiverging = { sp_2: [binding('b2', 'pg_shared', [relA, relB, relC])] }
        const step3 = buildLocalScopePlan(afterEqual.nodes, afterEqual.edges, detailDiverging)
        expect(step3.blockers).toEqual([])
        expect(step3.splits).toEqual([])
        const afterDiverging = applyLocalScopePlan(afterEqual.nodes, afterEqual.edges, step3, detailDiverging)
        expect(wiredPg(afterDiverging, 'sp_1')).toEqual([cloneId])
        expect(wiredPg(afterDiverging, 'sp_2')).toEqual(['pg_shared'])
        const scopeOf = (id) => afterDiverging.nodes.find((n) => n.id === id).data.inputs.analystRelations
        expect(scopeOf(cloneId)).toEqual([relA.name, relB.name])
        expect([...scopeOf('pg_shared')].sort()).toEqual([relA.name, relB.name, relC.name].sort())
    })
})

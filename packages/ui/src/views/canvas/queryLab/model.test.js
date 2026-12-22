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

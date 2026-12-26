import { createHash } from 'node:crypto'
import { previewQueryLabSync, narrowManagedDraft } from './sync'
import * as catalog from './catalog'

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
    it('returns the fixed saved-query split blocker', async () => {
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
        await expect(previewQueryLabSync(request(graph), 'workspace-1')).rejects.toEqual(
            expect.objectContaining({ statusCode: 409, code: 'SHARED_NODE_HAS_PINS' })
        )
    })

    it('refuses multiple effective connections before producing a plan', async () => {
        const managed = specialist('ZZ-TEST-summary-metrics', 'public.metrics')
        managed.data.inputs = {
            specialistName: managed.id,
            modules: [{ nodeName: 'postgreSQLMCP', inputs: { mcpActions: ['query'] } }]
        } as any
        const graph = { nodes: [postgres(), managed], edges: [{ id: 'one', source: 'pg-1', target: managed.id }] }
        await expect(previewQueryLabSync(request(graph), 'workspace-1')).rejects.toEqual(
            expect.objectContaining({ statusCode: 422, code: 'QL_MULTIPLE_POSTGRES_CONNECTIONS' })
        )
    })

    it('does not claim verified relations without an authorized catalog snapshot', async () => {
        const managed = specialist('ZZ-TEST-summary-metrics', 'public.metrics')
        const graph = { nodes: [postgres(), managed], edges: [{ id: 'one', source: 'pg-1', target: managed.id }] }
        await expect(previewQueryLabSync(request(graph), 'workspace-1')).rejects.toEqual(
            expect.objectContaining({ statusCode: 409, code: 'QL_SYNC_REQUIRED' })
        )
    })
})

it('only subtracts existing managed relations, keeps their metadata and forces affected pins through retest', async () => {
    const tool = postgres({
        analystRelations: ['public.a', 'public.b'],
        pinnedQueries: [{ id: 'p', sql: 'select 1', testedStamp: 'sample' }]
    })
    Object.assign(tool.data, {
        credential: 'cred',
        queryLabManaged: {
            version: 1,
            credentialUpdatedDate: 'current',
            materializedFingerprint: createHash('sha256')
                .update(
                    JSON.stringify({
                        analystDenyAll: false,
                        analystRelations: ['public.a', 'public.b'],
                        credentialId: 'cred',
                        credentialUpdatedDate: 'current',
                        version: 1
                    })
                )
                .digest('hex'),
            ownerBindings: [{ specialistNodeId: 's', bindingId: 's-binding' }]
        }
    })
    const seller = specialist('s', 'public.a')
    seller.data.queryLab.bindings[0].relations.push({ name: 'public.b' })
    const source = JSON.stringify({ nodes: [tool, seller], edges: [{ id: 'e', source: 'pg-1', target: 's' }] })
    const revision = jest.spyOn(catalog, 'lookupQueryLabCredentialRevision').mockResolvedValue('current')
    try {
        const run = (relations: string[]) => narrowManagedDraft(source, [{ relations }], {} as any, 'team')
        const { nodes } = JSON.parse(await run(['public.b']))
        expect(nodes[0].data.inputs.analystRelations).toEqual(['public.b'])
        expect(nodes[0].data.inputs.pinnedQueries[0].needsRetest).toBe(true)
        expect(nodes[1].data.queryLab.bindings[0].relations).toEqual([{ name: 'public.b' }])
        for (const selection of [[], ['public.c'], ['public.a', 'public.c'], ['public.b', 'public.b']])
            await expect(run(selection)).rejects.toMatchObject({ statusCode: 409 })
        for (const provider of ['snowflakeQueryLab', 'salesforceQueryLab', 'bigqueryQueryLab', 'databricksQueryLab']) {
            const stale = JSON.parse(source)
            stale.nodes[0].data.name = provider
            stale.nodes[0].data.queryLabManaged.materializedFingerprint = 'stale'
            await expect(narrowManagedDraft(JSON.stringify(stale), [{ relations: ['public.a'] }], {} as any, 'team')).rejects.toMatchObject(
                { statusCode: 409 }
            )
        }
        revision.mockResolvedValue('other')
        await expect(run(['public.a'])).rejects.toMatchObject({ statusCode: 409 })
    } finally {
        revision.mockRestore()
    }
})

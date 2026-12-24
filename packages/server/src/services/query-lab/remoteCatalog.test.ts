import { introspectQueryLabCatalog, resetQueryLabCatalogForTests, validateQueryLabCatalogSelections } from './catalog'
import { adapterForNode, catalogAdapters, postgresCatalog } from './catalogAdapter'

const mockFind = jest.fn()
const mockProvider = jest.fn()
const mockPermission = jest.fn()
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ AppDataSource: { getRepository: () => ({ findOneBy: mockFind }) } })
}))
jest.mock('../../utils', () => ({ databaseEntities: {} }))
jest.mock('../credentials', () => ({
    __esModule: true,
    default: { assertCredentialInWorkspace: (...args: unknown[]) => mockPermission(...args) }
}))
jest.mock('../flow-drafts', () => ({ __esModule: true, default: { flowDataForTestChat: async (flow: any) => flow.flowData } }))
jest.mock('./rateLimit', () => ({ withQueryLabLease: async (_ds: unknown, _flags: unknown, run: () => Promise<unknown>) => run() }))
jest.mock('@cuttlely/components', () => ({
    getCredentialData: async () => ({ fixture: true, accessToken: 'synthetic-secret', serviceAccount: 'synthetic-service-account' }),
    readRemoteCatalog: (...args: unknown[]) => mockProvider(...args)
}))
beforeEach(() => {
    resetQueryLabCatalogForTests()
    jest.restoreAllMocks()
    jest.resetAllMocks()
})
const relations: Record<string, string> = {
    postgres: 'public.orders',
    soql: 'sfdc.Account',
    snowflake: 'DB.ORDERS',
    bigquery: 'sales.orders',
    databricks: 'sales.orders'
}
it.each(catalogAdapters)(
    'routes $nodeName by workspace credential kind and checks the selected specialist scope',
    async ({ nodeName: name, dialect }) => {
        const relation = relations[dialect]
        expect(relation).toBeDefined()
        if (dialect === 'postgres') {
            jest.spyOn(postgresCatalog, 'resolve').mockResolvedValue('synthetic-url')
            jest.spyOn(postgresCatalog, 'read').mockImplementation(async (_url, schemas) =>
                mockProvider(
                    dialect,
                    { fixture: true, accessToken: 'synthetic-secret', serviceAccount: 'synthetic-service-account' },
                    schemas
                )
            )
        }
        const node = { id: 'node', data: { name, credential: 'cred' } }
        const canvas = { nodes: [node], edges: [] }
        const credential = { id: 'cred', updatedDate: new Date(), credentialName: adapterForNode(name)?.credentialName }
        const flow = {
            id: 'h',
            workspaceId: 'team',
            type: 'HARNESS',
            flowData: JSON.stringify(canvas),
            chatbotConfig: JSON.stringify({
                queryLab: {
                    version: 1,
                    enabled: true,
                    revision: 1,
                    llm: { provider: 'chatOpenAI', model: 'small-model', credentialId: 'llm', temperature: 0 }
                }
            })
        }
        mockFind.mockImplementation(async ({ id }: any) => (id === 'cred' ? credential : flow))
        mockPermission.mockImplementation(async (_id, workspace) => {
            if (workspace !== 'team') throw Error('unavailable')
        })
        const [schema, table] = relation.split('.')
        mockProvider.mockResolvedValue({
            relations: [{ name: relation, schema, relation: table, kind: 'table' }],
            details: new Map([[relation, { columns: [{ name: 'ID', type: 'string' }] }]])
        })
        const read = (ws: string) =>
            introspectQueryLabCatalog('h', ws, 'tester', { nodeId: 'node', credentialId: 'cred', configRevision: 1 })
        await expect(read('denied')).rejects.toMatchObject({ statusCode: 404 })
        const kind = credential.credentialName
        credential.credentialName = kind === 'PostgresUrl' ? 'SalesforceQueryLab' : 'PostgresUrl'
        await expect(read('team')).rejects.toMatchObject({ statusCode: 404 })
        expect(mockProvider).not.toHaveBeenCalled()
        credential.credentialName = kind
        const result = await read('team')
        expect(mockProvider).toHaveBeenCalledWith(
            dialect,
            { fixture: true, accessToken: 'synthetic-secret', serviceAccount: 'synthetic-service-account' },
            []
        )
        expect(JSON.stringify(result)).not.toMatch(/synthetic-secret|synthetic-service-account/)
        expect(result.relations).toMatchObject([{ name: relation }])
        const checkScope = (value: string | string[]) =>
            validateQueryLabCatalogSelections(
                'team',
                [{ nodeId: 'node', catalogId: result.catalogId }],
                canvas,
                [
                    {
                        nodeId: 'node',
                        after: { relations: Array.isArray(value) ? value : [value], denyAll: Array.isArray(value) && value.length === 0 }
                    }
                ],
                { chatflowId: 'h' }
            )
        await expect(checkScope(relation)).resolves.toBe(1)
        await expect(checkScope([])).resolves.toBe(0)
        await expect(checkScope('other.private')).rejects.toMatchObject({ code: 'QL_RELATION_UNAVAILABLE' })
        if (dialect === 'databricks') {
            for (const [code, statusCode, retryable] of [
                ['QL_SOURCE_PERMISSION', 403, false],
                ['QL_SOURCE_TIMEOUT', 504, true],
                ['QL_SOURCE_RESULT_BUDGET', 422, false]
            ] as const) {
                resetQueryLabCatalogForTests()
                mockProvider.mockRejectedValueOnce({ code, message: 'synthetic-secret' })
                const failure = await read('team').catch((error) => error)
                expect(failure).toMatchObject({ code, statusCode, retryable })
                expect(failure.message).not.toContain('synthetic-secret')
                if (code === 'QL_SOURCE_PERMISSION') expect(failure.message).toMatch(/service principal.*warehouse.*catalog.*schemas/)
            }
        }
    }
)

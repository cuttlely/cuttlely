import { introspectQueryLabCatalog, resetQueryLabCatalogForTests, validateQueryLabCatalogSelections } from './catalog'
import { adapterForNode } from './catalogAdapter'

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
    getCredentialData: async () => ({ fixture: true }),
    readRemoteCatalog: (...args: unknown[]) => mockProvider(...args)
}))
beforeEach(() => {
    resetQueryLabCatalogForTests()
    jest.resetAllMocks()
})
it.each([
    ['salesforceQueryLab', 'sfdc.Account', 'soql'],
    ['snowflakeQueryLab', 'DB.ORDERS', 'snowflake']
])('routes %s by workspace credential kind and checks the selected specialist scope', async (name, relation, dialect) => {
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
    const read = (ws: string) => introspectQueryLabCatalog('h', ws, 'tester', { nodeId: 'node', credentialId: 'cred', configRevision: 1 })
    await expect(read('denied')).rejects.toMatchObject({ statusCode: 404 })
    const kind = credential.credentialName
    credential.credentialName = 'PostgresUrl'
    await expect(read('team')).rejects.toMatchObject({ statusCode: 404 })
    expect(mockProvider).not.toHaveBeenCalled()
    credential.credentialName = kind
    const result = await read('team')
    expect(mockProvider).toHaveBeenCalledWith(dialect, { fixture: true }, [])
    expect(result.relations).toMatchObject([{ name: relation }])
    const checkScope = (value: string) =>
        validateQueryLabCatalogSelections(
            'team',
            [{ nodeId: 'node', catalogId: result.catalogId }],
            canvas,
            [{ nodeId: 'node', after: { relations: [value], denyAll: false } }],
            { chatflowId: 'h' }
        )
    await expect(checkScope(relation)).resolves.toBe(1)
    await expect(checkScope('other.private')).rejects.toMatchObject({ code: 'QL_RELATION_UNAVAILABLE' })
})

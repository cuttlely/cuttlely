import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import {
    readRemoteCatalog,
    readRemoteProjection,
    QueryLabScanBudgetError,
    BIGQUERY_SCAN_BUDGET_MESSAGE,
    QueryLabPermissionError,
    QUERY_LAB_PERMISSION_MESSAGE,
    QueryLabTimeoutError,
    QUERY_LAB_TIMEOUT_MESSAGE,
    QueryLabResultBudgetError,
    QUERY_LAB_RESULT_BUDGET_MESSAGE
} from '../../../src/queryLabRemote'
import { getCredentialData } from '../../../src/utils'
import { catalogAdapters } from '../../../../server/src/services/query-lab/catalogAdapter'
jest.mock('../../../src/queryLabRemote', () => ({
    ...jest.requireActual<typeof import('../../../src/queryLabRemote')>('../../../src/queryLabRemote'),
    readRemoteCatalog: jest.fn(),
    readRemoteProjection: jest.fn()
}))
jest.mock('../../../src/utils', () => ({ getCredentialData: jest.fn() }))
const cases = [
    [require('./SalesforceQueryLab').nodeClass, 'soql', 'sfdc.Account', 'SalesforceQueryLab'],
    [require('./SnowflakeQueryLab').nodeClass, 'snowflake', 'SALES.ORDERS', 'SnowflakeQueryLab'],
    [require('./BigQueryQueryLab').nodeClass, 'bigquery', 'sales.orders', 'BigQueryQueryLab'],
    [require('./DatabricksQueryLab').nodeClass, 'databricks', 'sales.orders', 'DatabricksQueryLab']
]
const data = { fixture: 'fake', accessToken: 'synthetic-secret', serviceAccount: 'synthetic-service-account' }
it('covers every remote source registered for Query Lab', () => {
    expect(cases.map(([, dialect]) => dialect).sort()).toEqual(
        catalogAdapters
            .filter((adapter) => adapter.dialect !== 'postgres')
            .map((adapter) => adapter.dialect)
            .sort()
    )
})
beforeEach(() => {
    jest.resetAllMocks()
    jest.mocked(getCredentialData).mockResolvedValue(data)
    jest.mocked(readRemoteProjection).mockResolvedValue([{ Id: 1 }])
})
describe.each(cases)('Managed remote tool %s', (Node, dialect, relation, name) => {
    const init = (inputs: Record<string, any> = {}, version = 'date') =>
        new Node().init(
            {
                queryLabScope: { version: 1, credentialUpdatedDate: 'date', materializedFingerprint: 'hash' },
                credential: 'credential-id',
                inputs: { mcpActions: ['query'], analystRelations: [relation], ...inputs }
            },
            '',
            {
                workspaceId: 'workspace',
                queryLabCredentialVersion: async (id: string, kind: string) => (id === 'credential-id' && kind === name ? version : '')
            }
        )
    it('accepts reselected actions stored by the canvas and rejects malformed actions', async () => {
        await expect(init({ mcpActions: '["query"]' })).resolves.toBeDefined()
        for (const mcpActions of ['query', '[]', '[', '["query","write"]']) await expect(init({ mcpActions })).rejects.toThrow()
    })
    it('exposes only selected metadata and bounded projections', async () => {
        const tool = await init()
        jest.mocked(readRemoteCatalog).mockResolvedValue({
            details: new Map([[relation, { columns: [{ name: 'Id', type: 'key' }] }]])
        } as any)
        expect(JSON.parse(await tool.invoke({ relation }))).toEqual({ relation, fields: [{ name: 'Id', type: 'key' }] })
        if (dialect === 'bigquery') expect(readRemoteCatalog).toHaveBeenCalledWith(dialect, data, [relation.split('.')[0]], relation)
        else expect(readRemoteCatalog).toHaveBeenCalledWith(dialect, data, [relation.split('.')[0]])
        expect(JSON.parse(await tool.invoke({ relation, fields: ['Id'], limit: 1 }))).toMatchObject({
            rows: [{ Id: 1 }],
            possiblyTruncated: true
        })
        expect(readRemoteProjection).toHaveBeenCalledWith(dialect, data, relation, ['Id'], 1)
        expect(await tool.invoke({ relation, fields: ['Id'], limit: 1 })).not.toMatch(/synthetic-secret|synthetic-service-account/)
    })
    it('asks to refresh the catalog when the selected relation is omitted', async () => {
        const tool = await init()
        jest.mocked(readRemoteCatalog).mockResolvedValue({ details: new Map() } as any)
        expect(await tool.invoke({ relation })).toBe('Refresh the catalog and check your selection.')
        expect(readRemoteProjection).not.toHaveBeenCalled()
    })
    it('keeps provider errors private and preserves actionable scan-budget guidance', async () => {
        const tool = await init()
        jest.mocked(readRemoteProjection).mockRejectedValueOnce(new Error(data.accessToken))
        expect(await tool.invoke({ relation, fields: ['Id'] })).not.toContain(data.accessToken)
        jest.mocked(readRemoteProjection).mockRejectedValueOnce(new QueryLabScanBudgetError())
        expect(await tool.invoke({ relation, fields: ['Id'] })).toBe(BIGQUERY_SCAN_BUDGET_MESSAGE)
        for (const [error, message] of [
            [new QueryLabPermissionError(), QUERY_LAB_PERMISSION_MESSAGE],
            [new QueryLabTimeoutError(), QUERY_LAB_TIMEOUT_MESSAGE],
            [new QueryLabResultBudgetError(), QUERY_LAB_RESULT_BUDGET_MESSAGE]
        ] as const) {
            jest.mocked(readRemoteProjection).mockRejectedValueOnce(error)
            expect(await tool.invoke({ relation, fields: ['Id'] })).toBe(message)
        }
    })
    it('refuses unmapped or denied scopes, excludes unrelated relations and catches rotation at tool time', async () => {
        for (const inputs of [{ analystRelations: [] }, { analystDenyAll: true }, { mcpActions: [] }])
            await expect(init(inputs)).rejects.toThrow()
        const tool = await init()
        await tool.invoke({ relation: relation.split('.')[0] + '.Private', fields: ['Id'] }).catch(() => undefined)
        expect(getCredentialData).not.toHaveBeenCalled()
        const rotated = await init({}, 'later')
        expect(await rotated.invoke({ relation, fields: ['Id'] })).toContain('credential changed')
        expect(readRemoteProjection).not.toHaveBeenCalled()
    })
})

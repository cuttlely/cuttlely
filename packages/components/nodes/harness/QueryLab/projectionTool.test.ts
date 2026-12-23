import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { readRemoteCatalog, readRemoteProjection } from '../../../src/queryLabRemote'
import { getCredentialData } from '../../../src/utils'
jest.mock('../../../src/queryLabRemote', () => ({ readRemoteCatalog: jest.fn(), readRemoteProjection: jest.fn() }))
jest.mock('../../../src/utils', () => ({ getCredentialData: jest.fn() }))
const cases = [
    [require('./SalesforceQueryLab').nodeClass, 'soql', 'sfdc.Account', 'SalesforceQueryLab'],
    [require('./SnowflakeQueryLab').nodeClass, 'snowflake', 'SALES.ORDERS', 'SnowflakeQueryLab']
]
const data = { fixture: 'fake' }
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
        expect(JSON.parse(await tool.invoke({ relation, fields: ['Id'], limit: 1 }))).toMatchObject({
            rows: [{ Id: 1 }],
            possiblyTruncated: true
        })
        expect(readRemoteProjection).toHaveBeenCalledWith(dialect, data, relation, ['Id'], 1)
    })
    it('refuses unmapped or denied scopes, excludes unrelated relations and catches rotation at tool time', async () => {
        for (const inputs of [{ analystRelations: [] }, { analystDenyAll: true }, { mcpActions: [] }])
            await expect(init(inputs)).rejects.toThrow()
        const tool = await init()
        await tool.invoke({ relation: 'sfdc.Private', fields: ['Id'] }).catch(() => undefined)
        expect(getCredentialData).not.toHaveBeenCalled()
        const rotated = await init({}, 'later')
        expect(await rotated.invoke({ relation, fields: ['Id'] })).toContain('credential changed')
        expect(readRemoteProjection).not.toHaveBeenCalled()
    })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareModule } from './bridge.mjs'

const binding = {
    nodeId: 'pg-1',
    nodeName: 'postgreSQLMCP',
    credential: 'credential-1',
    queryLabScope: { version: 1, credentialUpdatedDate: '2026-12-22T12:00:00.000Z' },
    inputs: { mcpActions: ['describe'] }
}

const options = (version) => ({
    flowOptions: { appDataSource: {}, queryLabCredentialVersion: async () => version },
    loadNode: async () =>
        class TestPostgresNode {
            async init() {
                return []
            }
        }
})

test('managed PostgreSQL preparation accepts the authenticated credential version', async () => {
    const prepared = await prepareModule(binding, '', options('2026-12-22T12:00:00.000Z'))
    assert.equal(prepared.nodeData.queryLabScope.credentialUpdatedDate, '2026-12-22T12:00:00.000Z')
})

test('managed PostgreSQL preparation fails closed after a credential update', async () => {
    await assert.rejects(prepareModule(binding, '', options('2026-12-22T12:01:00.000Z')), { code: 'QL_CREDENTIAL_CHANGED' })
})

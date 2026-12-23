jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({ AppDataSource: {} })
}))
jest.mock('../../services/flow-drafts', () => ({
    __esModule: true,
    default: { getDraftStatus: async () => ({ draft: null }) }
}))
jest.mock('../../services/query-lab/config', () => ({
    validateQueryLabModel: jest.fn(),
    updateQueryLabConfig: jest.fn()
}))
jest.mock('../../services/query-lab/catalog', () => ({
    introspectQueryLabCatalog: jest.fn(),
    describeQueryLabRelation: jest.fn()
}))
jest.mock('../../services/query-lab/sync', () => ({
    previewQueryLabSync: jest.fn()
}))
jest.mock('../../services/query-lab/validation', () => ({
    parseSettings: (value: string) => JSON.parse(value).queryLab,
    queryLabVisible: () => true
}))
jest.mock('../../services/query-lab/rateLimit', () => ({
    acquireQueryLabLease: async () => ({ release: async () => undefined })
}))

import queryLabController from '../../controllers/query-lab'

const { approveContract, features } = queryLabController

jest.mock('../../services/chatflows', () => ({
    __esModule: true,
    default: {
        getChatflowByIdForWorkspace: async (id: string, workspaceId: string) =>
            id === 'flow-1' && workspaceId === 'ws-1'
                ? {
                      id,
                      type: 'HARNESS',
                      workspaceId,
                      chatbotConfig: JSON.stringify({
                          queryLab: {
                              version: 1,
                              enabled: true,
                              revision: 1,
                              llm: { provider: 'chatOpenAI', model: 'small-model', credentialId: 'cred-1', temperature: 0 }
                          }
                      })
                  }
                : null
    }
}))
jest.mock('../../identity/rbac', () => ({
    hasAnyPermission: async (req: any, permission: string) => permission !== 'credentials:view' || !!req.user.hasCredentials
}))
jest.mock('../../services/pinned-queries/sql', () => ({
    updatePermissionFor: () => 'chatflows:update'
}))
jest.mock('../../services/query-lab/contracts', () => ({
    getQueryLabContract: jest.fn(async (_id, _workspace, includeSources) => ({
        revision: 1,
        ...(includeSources ? { lineage: ['underlying-table'] } : {})
    })),
    getQueryLabFeatures: jest.fn(async () => ({ contractsEffective: false, revision: 0 })),
    approveQueryLabContract: jest.fn(async () => ({ revision: 1 }))
}))
jest.mock('../../services/harnesses/apiAccess', () => ({
    harnessRateKey: () => 'user:owner',
    noteHarnessAudit: async () => undefined
}))
jest.mock('../../services/query-lab/audit', () => ({
    queryLabAuditDetail: (value: unknown) => value
}))

import { approveQueryLabContract, getQueryLabFeatures } from '../../services/query-lab/contracts'

function mockRes() {
    const res: any = {
        statusCode: 200,
        body: null,
        status(code: number) {
            this.statusCode = code
            return this
        },
        json(payload: unknown) {
            this.body = payload
            return this
        }
    }
    return res
}

async function invoke(handler: Function, req: any) {
    const res = mockRes()
    let error: any
    await handler(req, res, (err: unknown) => {
        error = err
    })
    return { res, error }
}

describe('Query Lab contract controller permissions', () => {
    it.each([false, true])('gates base relations with credentials:view (%s)', async (hasCredentials) => {
        const { res, error } = await invoke(queryLabController.readContract, {
            user: { id: 'owner', activeWorkspaceId: 'ws-1', hasCredentials },
            params: { chatflowId: 'flow-1' }
        })
        expect(error).toBeUndefined()
        expect(res.body.revision).toBe(1)
        expect(res.body.lineage).toEqual(hasCredentials ? ['underlying-table'] : undefined)
    })
    it('refuses API keys, missing workspace matches, and keeps approval person-only', async () => {
        const person = await invoke(features, {
            user: { id: 'owner', activeWorkspaceId: 'ws-1' },
            params: { chatflowId: 'flow-1' }
        })
        expect(person.error).toBeUndefined()
        expect(getQueryLabFeatures).toHaveBeenCalled()

        const missing = await invoke(features, {
            user: { id: 'owner', activeWorkspaceId: 'ws-1' },
            params: { chatflowId: 'flow-2' }
        })
        expect(missing.error).toMatchObject({ statusCode: 404 })

        const key = await invoke(features, {
            user: { id: 'owner', apiKeyId: 'key-1', activeWorkspaceId: 'ws-1' },
            params: { chatflowId: 'flow-1' }
        })
        expect(key.error).toMatchObject({ statusCode: 403 })

        const approve = await invoke(approveContract, {
            user: { id: 'owner', apiKeyId: 'key-1', activeWorkspaceId: 'ws-1' },
            params: { chatflowId: 'flow-1' },
            body: { expectedDraftRevision: 1 }
        })
        expect(approve.error).toMatchObject({ statusCode: 403 })
        expect(approveQueryLabContract).not.toHaveBeenCalled()
    })
})

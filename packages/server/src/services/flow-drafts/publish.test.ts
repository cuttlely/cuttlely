import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Request, Response } from 'express'
import { releaseTarget } from '../../controllers/flow-drafts/lifecycle'
import { realParts } from '../builder/testRealParts'
import { OPERATIONS, parsePolicy, type Operation } from '../accessKeys/policy'
import { postProcessHash, gateResultRecord } from './gate'
import { canvasHash, draftBase } from './index'
import { baseRevision } from './plan'
import { publishPortable } from './publish'

// Use the real publication controller, lock wrapper, contributor policy, revision comparison,
// gate parser and portable validator. Only admission, storage and identity lookups are simulated.
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => mockApp }))
jest.mock('../schedule', () => ({ resolveScheduleCron: jest.fn() }))
jest.mock('../accessKeys/authorization', () => ({
    accessContext: (req: any) => req.context,
    completeAccessKeyAdmission: (...args: unknown[]) => mockAdmit(...args)
}))
jest.mock('../accessKeys/rollout', () => ({ accessRollout: () => 'on' }))
jest.mock('../accessKeys/credentials', () => ({
    ...jest.requireActual('../accessKeys/credentials'),
    findCredential: () => ({ key: mockKeys.release, credential: { principalId: 'release' } })
}))
jest.mock('../accessKeys/creators', () => ({ creatorBinding: () => mockApproval }))
jest.mock('../../identity/rbac', () => ({
    resolveTeamAccess: (ownerId: string) => Promise.resolve({ owner: ownerId !== mockRemovedOwner })
}))
jest.mock('./checkInputs', () => ({ loadCheckInputs: (...args: unknown[]) => mockInputs(...args) }))
jest.mock('@cuttlely/versioning', () => ({
    isVersioningEnabled: () => mockEnabled,
    stageFlowPublication: (...args: unknown[]) => mockStage(...args)
}))

const mockStage = jest.fn()
const mockRefresh = jest.fn()
const mockInputs = jest.fn()
const mockAdmit = jest.fn()
const mockApproval = { datasetId: 'dataset', evaluatorId: 'evaluator' }
const inputs = { ...mockApproval, dependencyHash: canvasHash('dependencies'), contentHash: canvasHash('cases'), total: 2 }
const sha = 'a'.repeat(40)
const workspaceId = 'team'
const id = randomUUID()
const checkId = randomUUID()
const candidate = fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
const operations: Record<string, Operation[]> = {
    release: ['draft:publish'],
    creator: ['flow:create', 'draft:write', 'draft:check', 'api:read'],
    tester: ['draft:check'],
    author: ['draft:write']
}
type Row = Record<string, any>
type Snapshot = { flow: Row; state: Row; history: string[] }
let mockKeys: Record<string, Row>
let mockEnabled: boolean
let mockRemovedOwner: string
let grants: Set<string>
let committed: Snapshot
let staged: Snapshot
let creation: Row
let failAt: string
let duringStage: () => void
let events: string[]
let req: Request
let manager: Row

function transaction() {
    const runner = {
        isTransactionActive: false,
        isReleased: false,
        connect: async () => undefined,
        startTransaction: async () => {
            events.push('start')
            staged = structuredClone(committed)
            runner.isTransactionActive = true
        },
        commitTransaction: async () => {
            if (failAt === 'commit') throw new Error('commit failed')
            committed = staged
            runner.isTransactionActive = false
            events.push('commit')
        },
        rollbackTransaction: async () => {
            runner.isTransactionActive = false
            events.push('rollback')
        },
        release: async () => {
            runner.isReleased = true
            events.push('release')
        },
        get manager() {
            return manager
        }
    }
    manager = {
        queryRunner: runner,
        connection: mockApp.AppDataSource,
        query: jest.fn(),
        getRepository: ({ name }: { name: string }) => {
            const lookup = async (where: Row) => {
                if (name === 'ApiKey') return mockKeys[where.id]
                if (name === 'ApiKeyCredential') return { principalId: where[0].principalId }
                if (name === 'User') return { id: where.id, status: 'active' }
                if (name === 'OrganizationUser' || name === 'WorkspaceUser') return { userId: where.userId, roleId: 'owner' }
                if (name === 'Role') return { id: where.id }
                if (name === 'Workspace') return { id: workspaceId, organizationId: 'organization' }
                if (name === 'Organization') return { id: 'organization' }
                if (name === 'ApiKeyResource') {
                    events.push('grant:' + where.principalId)
                    return grants.has(where.principalId) && where.resourceType === 'AGENTFLOW' && where.resourceId === id ? where : null
                }
                if (name === 'CliFlowRequest') return Object.keys(where).every((key) => creation[key] === where[key]) ? creation : null
                throw new Error('Unexpected read: ' + name)
            }
            return {
                findOneBy: lookup,
                findOne: ({ where }: { where: Row }) => lookup(where),
                createQueryBuilder: () => {
                    const builder = {
                        addSelect: () => builder,
                        setLock: () => builder,
                        where: () => builder,
                        getOne: async () => structuredClone(name === 'ChatFlow' ? staged.flow : staged.state)
                    }
                    return builder
                },
                update: async (where: Row, patch: Row) => {
                    const live = name === 'ChatFlow'
                    const current = live ? staged.flow : staged.state
                    events.push('write:' + name)
                    if (failAt === name || !Object.keys(where).every((key) => current[key] === where[key])) return { affected: 0 }
                    const generation = live ? 'liveGeneration' : 'draftGeneration'
                    Object.assign(current, patch, { [generation]: current[generation] + 1 })
                    return { affected: 1 }
                }
            }
        }
    }
    return runner
}
const mockApp = {
    AppDataSource: { options: { type: 'postgres' }, createQueryRunner: transaction },
    nodesPool: { componentNodes: realParts(['startAgentflow', 'directReplyAgentflow']) }
}
function receipt(changes: Row = {}) {
    const { expectedLiveRevision: liveRevision, expectedDraftHash: draftHash } = req.body
    const verdict = JSON.parse(
        gateResultRecord({
            draftHash,
            checkId,
            datasetId: inputs.datasetId,
            evaluatorIds: [inputs.evaluatorId],
            threshold: 100,
            passRate: 100,
            passed: 2,
            failed: 0,
            errored: 0,
            verdict: 'passed',
            contentHash: inputs.contentHash,
            postProcessHash: postProcessHash(null)
        })
    )
    return JSON.stringify({
        ...verdict,
        portable: { checkId, owner: 'tester', draftHash, liveRevision, dependencyHash: inputs.dependencyHash, total: 2 },
        ...changes
    })
}
beforeEach(() => {
    jest.clearAllMocks()
    events = []
    failAt = ''
    duringStage = () => undefined
    mockEnabled = true
    mockRemovedOwner = ''
    mockKeys = Object.fromEntries(
        Object.entries(operations).map(([principal, scopes]) => [
            principal,
            {
                id: principal,
                workspaceId,
                ownerUserId: 'owner-' + principal,
                permissions: scopes.flatMap((scope) => [...OPERATIONS[scope]]),
                accessPolicy: parsePolicy({ scopes })
            }
        ])
    )
    grants = new Set(Object.keys(mockKeys))
    const flow = {
        id,
        name: 'Sample',
        workspaceId,
        type: 'AGENTFLOW',
        apiAccessMode: 'private',
        isPublic: false,
        cliUnpublished: true,
        deployed: false,
        liveIncarnation: randomUUID(),
        liveGeneration: 1,
        flowData: '{"nodes":[],"edges":[]}'
    }
    const state = {
        createdDate: new Date(),
        updatedDate: new Date(),
        id: randomUUID(),
        workspaceId,
        chatflowId: id,
        draftGeneration: 2,
        cliDraftPrincipalId: 'author',
        draftBaseHash: draftBase(flow),
        draftFlowData: candidate,
        publishInstantly: false,
        publishGate: true,
        publishGateThreshold: 100,
        publishGateDatasetId: inputs.datasetId,
        publishGateEvaluatorIds: JSON.stringify([inputs.evaluatorId])
    }
    committed = { flow, state, history: [] }
    creation = {
        id: state.id,
        workspaceId,
        flowId: id,
        liveIncarnation: flow.liveIncarnation,
        policyHash: inputs.dependencyHash,
        principalId: 'creator'
    }
    req = {
        params: { chatflowId: id },
        headers: {},
        body: { expectedLiveRevision: baseRevision(flow as any, state), expectedDraftHash: canvasHash(candidate), checkId },
        user: { apiKeyId: 'release', apiKeyOwnerUserId: 'owner-release', activeWorkspaceId: workspaceId },
        context: {
            key: mockKeys.release,
            admitted: new Set(['charged']),
            routeAdmission: { operation: 'draft:publish', workspaceId, resource: { resourceType: 'AGENTFLOW', resourceId: id } }
        }
    } as unknown as Request
    committed.state.publishGateResult = receipt()
    mockInputs.mockReset().mockResolvedValue(inputs)
    mockRefresh.mockReset().mockImplementation(async () => {
        events.push('refresh')
        if (failAt === 'refresh') throw new Error('cache unavailable')
    })
    mockStage.mockReset().mockImplementation(async () => {
        events.push('stage')
        staged.history.push(sha)
        if (failAt === 'history') throw new Error('storage details')
        duringStage()
        return { sha, refreshAfterCommit: mockRefresh }
    })
})

test('the release controller stages the exact draft, rechecks all actors, commits once, then refreshes', async () => {
    const res = { set: jest.fn(), json: jest.fn() }
    const next = jest.fn()
    await releaseTarget(req, res as unknown as Response, next)
    expect(next).not.toHaveBeenCalled()
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store')
    expect(res.json).toHaveBeenCalledWith({
        flowId: id,
        kind: 'AGENTFLOW',
        version: sha,
        publishedHash: req.body.expectedDraftHash,
        checkId,
        liveChanged: true,
        liveRevision: baseRevision(committed.flow as any, committed.state as any)
    })
    expect(mockAdmit).toHaveBeenCalledTimes(1)
    expect(mockStage).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ id, workspaceId, flowData: candidate }),
        canvasHash(candidate),
        expect.objectContaining({ id: 'release' })
    )
    expect(mockInputs).toHaveBeenCalledTimes(2)
    expect(mockInputs).toHaveBeenCalledWith(manager, expect.objectContaining({ id }), expect.objectContaining({ chatflowId: id }), true)
    const actors = ['grant:release', 'grant:tester', 'grant:author', 'grant:creator']
    expect(events).toEqual([
        'start',
        ...actors,
        'stage',
        ...actors,
        'write:ChatFlow',
        'write:FlowVersionState',
        'commit',
        'release',
        'refresh'
    ])
    expect(committed.history).toEqual([sha])
    expect(committed.flow).toMatchObject({ flowData: candidate, cliUnpublished: false, liveGeneration: 2 })
    expect(committed.state).toMatchObject({
        liveSha: sha,
        draftFlowData: null,
        cliDraftPrincipalId: null,
        publishGateResult: null,
        draftGeneration: 3
    })
})

test.each(['release', 'creator', 'author', 'tester'])(
    'loss of the %s grant while history is staging rolls back before Live writes',
    async (name) => {
        duringStage = () => {
            grants.delete(name)
        }
        await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 403 })
        expect(events).not.toContain('write:ChatFlow')
        expect(events).toContain('rollback')
        expect(committed.history).toEqual([])
        expect(mockRefresh).not.toHaveBeenCalled()
    }
)

test.each(['tester', 'author', 'creator'])('a release key cannot also act as the %s', async (contributor) => {
    const saved = JSON.parse(committed.state.publishGateResult)
    if (contributor === 'tester') committed.state.publishGateResult = receipt({ portable: { ...saved.portable, owner: 'release' } })
    if (contributor === 'author') {
        committed.state.cliDraftPrincipalId = 'release'
        req.body.expectedLiveRevision = baseRevision(committed.flow as any, committed.state as any)
        committed.state.publishGateResult = receipt()
    }
    if (contributor === 'creator') creation.principalId = 'release'
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 403 })
    expect(mockStage).not.toHaveBeenCalled()
})

test('a session, a mixed-scope principal, and a force option never stage a release', async () => {
    const active = req.user
    await expect(publishPortable({ ...req, user: { ...active, id: 'user' } } as Request)).rejects.toMatchObject({ statusCode: 403 })
    mockKeys.release.accessPolicy.scopes.push('draft:write')
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 403 })
    req.body.force = true
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 400 })
    expect(mockStage).not.toHaveBeenCalled()
})

test('only the current passing check and the original first-publication policy qualify', async () => {
    for (const change of [
        { checkId: randomUUID() },
        { verdict: 'failed' },
        { passed: 1, errored: 1 },
        { passed: 1 },
        { portable: undefined },
        { contentHash: 'stale' },
        { postProcessHash: 'changed' }
    ]) {
        committed.state.publishGateResult = receipt(change)
        await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 409 })
    }
    committed.state.publishGateResult = receipt()
    creation.policyHash = 'stale'
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 409 })
    expect(mockStage).not.toHaveBeenCalled()
})

test.each(['dataset', 'draft', 'receipt', 'versioning', 'permission'])(
    'a post-stage change to %s invalidates the transaction',
    async (what) => {
        duringStage = () => {
            if (what === 'dataset') mockInputs.mockResolvedValueOnce({ ...inputs, dependencyHash: 'updated' })
            if (what === 'draft') staged.state.draftGeneration++
            if (what === 'receipt') staged.state.publishGateResult = receipt({ checkId: randomUUID() })
            if (what === 'versioning') mockEnabled = false
            if (what === 'permission') mockKeys.release.permissions = []
        }
        await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: what === 'permission' ? 403 : 409 })
        expect(events).toContain('rollback')
        expect(committed.flow.cliUnpublished).toBe(true)
        expect(committed.history).toEqual([])
        expect(mockStage).toHaveBeenCalledTimes(1)
        expect(mockRefresh).not.toHaveBeenCalled()
    }
)

test.each(['history', 'ChatFlow', 'FlowVersionState', 'commit'])(
    'a failure at %s rolls back the entire operation with no refresh or second staging attempt',
    async (point) => {
        failAt = point
        const before = structuredClone(committed)
        await expect(publishPortable(req)).rejects.toThrow()
        expect(events.filter((value) => value === 'start' || value === 'rollback')).toEqual(['start', 'rollback'])
        expect(mockStage).toHaveBeenCalledTimes(1)
        expect(mockRefresh).not.toHaveBeenCalled()
        expect(committed).toEqual(before)
    }
)

test('a post-commit cache failure returns the durable version and consumes the check exactly once', async () => {
    failAt = 'refresh'
    await expect(publishPortable(req)).resolves.toMatchObject({ version: sha, historyRefreshPending: true, liveChanged: true })
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 409 })
    expect(mockStage).toHaveBeenCalledTimes(1)
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(committed.history).toEqual([sha])
})

test('post-stage removal of the release key owner’s workspace permissions invalidates the release', async () => {
    duringStage = () => {
        mockRemovedOwner = 'owner-release'
    }
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 403 })
    expect(events).toContain('rollback')
    expect(committed.history).toEqual([])
    expect(mockRefresh).not.toHaveBeenCalled()
})

test('admission failure returns through the controller without staging, writing, or retrying', async () => {
    const res = { set: jest.fn(), json: jest.fn() }
    const next = jest.fn()
    const refusal = new Error('admission refused')
    mockAdmit.mockRejectedValueOnce(refusal)
    await releaseTarget(req, res as unknown as Response, next)
    expect(next).toHaveBeenCalledWith(refusal)
    expect(res.json).not.toHaveBeenCalled()
    expect(mockAdmit).toHaveBeenCalledTimes(1)
    expect(events).toEqual([])
})

test('the body cannot substitute another check or provide its own candidate', async () => {
    req.body.checkId = randomUUID()
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 409 })
    req.body.checkId = checkId
    req.body.flowData = candidate
    await expect(publishPortable(req)).rejects.toMatchObject({ statusCode: 400 })
    expect(mockStage).not.toHaveBeenCalled()
})

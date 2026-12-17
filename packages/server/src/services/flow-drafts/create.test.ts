import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Request } from 'express'
import { AppError } from '../../errors/appError'
import { realParts } from '../builder/testRealParts'
import { createPortable } from './create'
import { canvasHash, draftBase } from './index'
import { baseRevision } from './plan'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => mockApp }))
jest.mock('../schedule', () => ({ resolveScheduleCron: jest.fn() }))
jest.mock('../accessKeys/authorization', () => ({ completeAccessKeyAdmission: (...args: unknown[]) => mockAdmission(...args) }))
jest.mock('../accessKeys/draftWrite', () => ({ recheckDraftCreate: (...args: unknown[]) => mockRecheck(...args) }))
jest.mock('../../utils/quotaUsage', () => ({ checkUsageLimit: (...args: unknown[]) => mockLimit(...args) }))
jest.mock('./checkInputs', () => ({ loadCheckInputs: (...args: unknown[]) => mockInputs(...args) }))

const mockAdmission = jest.fn()
const mockRecheck = jest.fn()
const mockLimit = jest.fn()
const mockInputs = jest.fn()
const auth = { principalId: 'creator', workspaceId: 'team', datasetId: 'set', evaluatorId: 'grader' }
const spec = { kind: 'AGENTFLOW', name: 'Synthetic Greeting', operation: 'create', requestId: randomUUID() }
const flowData = fs.readFileSync(path.resolve(__dirname, '../../../../cli/lib/templates/agentflow.json'), 'utf8')
const imported = { ...spec, operation: 'import', flowData }
const submit = (body: unknown) => createPortable({ body } as Request)
const query = jest.fn()
let failAt = ''
type Row = Record<string, any>
type Tables = Record<string, Row[]>
let tables: Tables

// Test the transaction boundary without using a network, a server or a real access key.
// A thrown callback discards all staged writes. Live and state are read via portableSnapshot.
function repository(name: string, pending: Tables) {
    const rows = pending[name]
    return {
        insert: async (entry: Row) => {
            if (name === failAt) throw new Error('PRIVATE SQL')
            rows.push({
                ...entry,
                ...(name === 'ChatFlow' ? { liveGeneration: 1 } : name === 'FlowVersionState' ? { draftGeneration: 1 } : {})
            })
        },
        findOne: async ({ where }: { where: Row }) =>
            rows.find((row) => Object.keys(where).every((key) => row[key] === where[key])) ?? null,
        findBy: async ({ organizationId }: Row) => rows.filter((row) => row.organizationId === organizationId),
        countBy: async ({ type, workspaceId }: Row) =>
            rows.filter((row) => row.type === type && workspaceId.value.includes(row.workspaceId)).length,
        createQueryBuilder: () => {
            let args: Row
            const builder = {
                addSelect: () => builder,
                setLock: () => builder,
                where: (_sql: string, values: Row) => {
                    args = values
                    return builder
                },
                getOne: async () =>
                    rows.find((row) =>
                        name === 'ChatFlow' ? row.id === args.id && row.workspaceId === args.workspaceId : row.chatflowId === args.id
                    ) ?? null,
                getCount: async () =>
                    rows.filter((row) => row.workspaceId === args.workspaceId && row.name.trim().toLowerCase() === args.name.toLowerCase())
                        .length
            }
            return builder
        }
    }
}
const options = { type: 'postgres' }
const transaction = jest.fn(async (_level: string, work: (manager: Row) => Promise<unknown>) => {
    const pending = structuredClone(tables)
    const value = await work({
        connection: { options },
        queryRunner: { isTransactionActive: true },
        query,
        getRepository: (entity: { name: string }) => repository(entity.name, pending)
    })
    tables = pending
    return value
})
const mockApp = {
    AppDataSource: { options, transaction },
    usageCacheManager: {},
    nodesPool: { componentNodes: realParts(['startAgentflow', 'directReplyAgentflow']) }
}

beforeEach(() => {
    jest.clearAllMocks()
    failAt = ''
    options.type = 'postgres'
    tables = {
        ChatFlow: [],
        FlowVersionState: [],
        ApiKeyResource: [],
        CliFlowRequest: [],
        Workspace: [
            { id: 'team', organizationId: 'org' },
            { id: 'peer', organizationId: 'org' }
        ],
        Organization: [{ id: 'org', subscriptionId: 'sub' }]
    }
    mockRecheck.mockResolvedValue(auth)
    mockInputs.mockResolvedValue({ dependencyHash: 'a'.repeat(64) })
})

test('creation accepts only explicit portable inputs and a caller-retained request ID', async () => {
    for (const body of [
        null,
        {},
        { ...spec, requestId: 'bad' },
        { ...spec, kind: 'HARNESS' },
        { ...spec, workspaceId: 'peer' },
        { ...spec, operation: 'import' },
        { ...spec, flowData },
        { ...spec, name: ' ' },
        { ...spec, name: '../outside' },
        { ...imported, flowData: '{}' },
        { ...imported, flowData: flowData.replace('directReplyAgentflow', 'other') }
    ])
        await expect(submit(body)).rejects.toMatchObject({ statusCode: 400 })
    expect(transaction).not.toHaveBeenCalled()
    expect(mockAdmission).not.toHaveBeenCalled()
})

test.each([spec, imported])('a $operation creates one scoped private shell and returns pinned recovery information', async (body) => {
    const result = await submit(body)
    const [flow] = tables.ChatFlow
    const [state] = tables.FlowVersionState
    const [entry] = tables.CliFlowRequest
    const draft = body.operation === 'import' ? flowData : null
    expect(flow).toMatchObject({
        id: result.flowId,
        workspaceId: 'team',
        name: body.name,
        type: body.kind,
        apiAccessMode: 'private',
        cliUnpublished: true,
        isPublic: false,
        deployed: false,
        webhookSecretConfigured: false,
        flowData: '{"nodes":[],"edges":[]}'
    })
    expect(flow.apikeyid).toBeUndefined()
    expect(state).toMatchObject({
        chatflowId: result.flowId,
        workspaceId: 'team',
        cliDraftPrincipalId: draft ? auth.principalId : null,
        draftFlowData: draft,
        draftBaseHash: draft ? draftBase(flow as any) : null,
        publishInstantly: false,
        publishGate: true,
        publishGateDatasetId: 'set',
        publishGateEvaluatorIds: '["grader"]',
        publishGateThreshold: 100
    })
    expect(tables.ApiKeyResource).toEqual([{ resourceId: result.flowId, resourceType: 'AGENTFLOW', principalId: 'creator' }])
    expect(entry).toMatchObject({
        requestId: spec.requestId,
        workspaceId: 'team',
        principalId: 'creator',
        liveIncarnation: flow.liveIncarnation,
        flowId: flow.id,
        policyHash: 'a'.repeat(64),
        digest: expect.stringMatching(/^[0-9a-f]{64}$/)
    })
    expect(result).toEqual({
        ...spec,
        operation: body.operation,
        flowId: flow.id,
        liveRevision: baseRevision(flow as any, state as any),
        draftHash: draft ? canvasHash(draft) : null,
        liveChanged: false
    })
    expect(JSON.stringify([result, entry])).not.toContain('directReplyAgentflow')
    expect(query).toHaveBeenCalledWith('LOCK TABLE chat_flow IN SHARE ROW EXCLUSIVE MODE')
    expect(mockAdmission).toHaveBeenCalledTimes(1)
    expect(mockRecheck).toHaveBeenCalledTimes(2)
    expect(mockInputs).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), true)
    expect(await submit(body)).toEqual(result)
    expect(tables.ChatFlow).toHaveLength(1)
    expect(tables.ApiKeyResource).toHaveLength(1)
    expect(mockLimit).toHaveBeenCalledTimes(1)
})

test('a retry cannot change the body, replace a named flow, or replay a deleted grant', async () => {
    const result = await submit(imported)
    for (const changed of [
        spec,
        { ...imported, flowData: flowData + ' ' },
        { ...imported, name: 'Other' },
        { ...imported, name: spec.name.toUpperCase(), requestId: randomUUID() }
    ])
        await expect(submit(changed)).rejects.toMatchObject({ statusCode: 409 })
    tables.FlowVersionState[0].draftGeneration++
    await expect(submit(imported)).rejects.toThrow(result.flowId)
    tables.ApiKeyResource = []
    await expect(submit(imported)).rejects.not.toThrow(result.flowId)
    expect(tables.ApiKeyResource).toHaveLength(0)
    tables.ChatFlow = []
    await expect(submit(imported)).rejects.toMatchObject({ statusCode: 409 })
    expect(tables.ChatFlow).toHaveLength(0)
    expect(tables.CliFlowRequest).toHaveLength(1)
})

test('replaced resources and policy changes invalidate recovery even if the body is identical', async () => {
    const result = await submit(spec)
    mockInputs.mockResolvedValueOnce({ dependencyHash: 'b'.repeat(64) })
    await expect(submit(spec)).rejects.toThrow(result.flowId)
    tables.FlowVersionState[0].id = randomUUID()
    await expect(submit(spec)).rejects.toThrow(result.flowId)
    tables.ChatFlow[0].liveIncarnation = randomUUID()
    await expect(submit(spec)).rejects.not.toThrow(result.flowId)
})

test.each(['ChatFlow', 'FlowVersionState', 'ApiKeyResource', 'CliFlowRequest'])(
    'a failure at %s commits no partial state',
    async (stage) => {
        failAt = stage
        await expect(submit(imported)).rejects.toMatchObject({ statusCode: 503 })
        for (const table of ['ChatFlow', 'FlowVersionState', 'ApiKeyResource', 'CliFlowRequest']) expect(tables[table]).toEqual([])
        failAt = ''
        await expect(submit(imported)).resolves.toMatchObject({ requestId: spec.requestId })
    }
)

test('rejects unsupported storage, quota exhaustion, unavailable policy and last-moment revocation', async () => {
    options.type = 'sqlite'
    await expect(submit(spec)).rejects.toMatchObject({ statusCode: 409 })
    expect(transaction).not.toHaveBeenCalled()
    options.type = 'postgres'
    tables.ChatFlow.push({ workspaceId: 'peer', name: spec.name, type: 'AGENTFLOW' })
    mockLimit.mockRejectedValueOnce(new AppError(429, 'Quota'))
    await expect(submit(imported)).rejects.toMatchObject({ statusCode: 429 })
    expect(mockLimit).toHaveBeenCalledWith('flows', 'sub', mockApp.usageCacheManager, 2)
    mockInputs.mockRejectedValueOnce(new AppError(409, 'Unavailable'))
    await expect(submit(spec)).rejects.toMatchObject({ statusCode: 409 })
    mockRecheck.mockResolvedValueOnce(auth).mockResolvedValueOnce({ ...auth, principalId: 'replacement' })
    await expect(submit(spec)).rejects.toMatchObject({ statusCode: 403 })
    expect(tables.ChatFlow).toHaveLength(1)
    expect(tables.ApiKeyResource).toEqual([])
    expect(tables.CliFlowRequest).toEqual([])
})

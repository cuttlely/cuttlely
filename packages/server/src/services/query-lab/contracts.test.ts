jest.mock('typeorm', () => jest.requireActual('typeorm/index.js'))

const managerRef: { current: any } = { current: null }

jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({
        AppDataSource: {
            get manager() {
                return managerRef.current
            }
        }
    })
}))

jest.mock('../flow-drafts', () => ({
    __esModule: true,
    withChatflowLock: async (_id: string, fn: (manager: any) => Promise<unknown>) => fn(managerRef.current),
    default: {
        getDraftStatus: async () => ({ draft: null }),
        flowDataForTestChat: async (flow: any) => flow.flowData
    }
}))

jest.mock('./config', () => ({
    checkedQueryLabModel: jest.fn(async () => ({ nodeName: 'chatOpenAI', modelName: 'small-model', credential: 'cred-llm' }))
}))
jest.mock('../dashflows/designerModel', () => ({
    modelConfig: () => ({ nodeName: 'chatOpenAI', credential: 'cred-llm', inputs: {} })
}))
jest.mock('../harnesses', () => ({
    contextFor: jest.fn(async () => ({ componentNodes: { chatOpenAI: { category: 'Chat Models' } }, flowOptions: {} }))
}))
const invokeModel = jest.fn()
jest.mock('../builder/model', () => ({
    chatModelInvokeWithOptions: (...args: unknown[]) => invokeModel(...args)
}))

import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataSource } from 'typeorm'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { QueryLabContract } from '../../database/entities/QueryLabContract'
import { QueryLabContractRevision } from '../../database/entities/QueryLabContractRevision'
import { QueryLabState } from '../../database/entities/QueryLabState'
import * as catalog from './catalog'
import { resetQueryLabCatalogForTests, seedQueryLabCatalogSnapshotForTest } from './catalog'
import type { ContractDocumentV1 } from './contractValidation'
import {
    readProjectContract,
    validateProjectContractDraft,
    saveProjectContractDraft,
    evaluateContractPin,
    verifiedPinLineage,
    prepareNativeReview,
    approveQueryLabContract,
    copyUnapprovedQueryLabContract,
    deactivateQueryLabContract,
    getQueryLabContract,
    getQueryLabFeatures,
    proposeQueryLabContract,
    saveQueryLabContractDraft,
    setContractCatalogLookupForTest,
    setContractEvidenceLookupForTest,
    setContractOwnerLookupForTest,
    updateQueryLabFeatures
} from './contracts'

const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherWorkspace = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ownerId = '11111111-1111-4111-8111-111111111111'
const chatflowId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const llm = { provider: 'chatOpenAI', model: 'small-model', credentialId: 'cred-llm', temperature: 0 }

const flowData = JSON.stringify({
    nodes: [
        {
            id: 'pg_1',
            data: {
                name: 'postgreSQLMCP',
                credential: 'cred-pg',
                inputs: {
                    analystRules: 'keep-me',
                    pinnedQueries: [
                        {
                            id: 'pin-1',
                            version: 1,
                            name: 'pq_net',
                            purpose: 'Net sales',
                            params: [],
                            sql: 'SELECT SUM(orders.amount-orders.refund_amount) AS net FROM zz_test.orders LIMIT 100'
                        }
                    ]
                }
            }
        },
        { id: 'sp_1', data: { name: 'harnessSpecialist', inputs: { specialistName: 'ZZ-TEST-analyst' } } }
    ],
    edges: [{ source: 'pg_1', target: 'sp_1' }]
})

const document = (): ContractDocumentV1 => ({
    schemaVersion: 1,
    ownerId,
    terms: [
        {
            id: 'completed-order',
            label: 'Completed order',
            definition: 'Completed orders only.',
            specialistIds: ['sp_1']
        }
    ],
    metrics: [
        {
            id: 'net-revenue',
            label: 'Net revenue',
            definition: 'Completed amounts after refunds. Additive by day.',
            specialistIds: ['sp_1'],
            dialect: 'postgres',
            connectionAlias: 'pg_1',
            relations: [{ catalog: null, schema: 'zz_test', name: 'orders' }],
            expression: 'SUM(orders.amount - orders.refund_amount)',
            filters: [],
            grain: { entityKeys: ['orders.id'], dimensions: [], timeZone: 'UTC' },
            unit: 'USD',
            nullPolicy: 'Unavailable when refunds are null.',
            allowedJoinIds: []
        }
    ],
    joins: []
})

let directory: string
let db: DataSource
let updatedDate: Date

async function seed(enabled = true) {
    updatedDate = new Date('2026-12-23T00:00:00.000Z')
    await db.getRepository(ChatFlow).insert({
        id: chatflowId,
        name: 'ZZ-TEST-261-Harness',
        workspaceId,
        type: 'HARNESS',
        flowData,
        chatbotConfig: JSON.stringify({
            theme: 'light',
            queryLab: enabled ? { version: 1, enabled: true, revision: 1, llm } : { version: 1, enabled: false, revision: 1, llm }
        }),
        updatedDate
    } as any)
}

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ql-contract-'))
    db = await new DataSource({
        type: 'sqlite',
        database: join(directory, 'test.db'),
        entities: [ChatFlow, QueryLabState, QueryLabContract, QueryLabContractRevision],
        synchronize: true
    }).initialize()
    managerRef.current = db.manager
    setContractOwnerLookupForTest([ownerId])
    setContractCatalogLookupForTest({ columnsFor: () => ['id', 'amount', 'refund_amount', 'status'] })
    setContractEvidenceLookupForTest(() => ({
        pg_1: {
            credentialId: 'cred-pg',
            credentialUpdatedDate: '2026-12-23T00:00:00.000Z',
            catalogId: 'cat-1',
            catalogFingerprint: 'fp-1'
        }
    }))
    invokeModel.mockReset()
})

afterEach(async () => {
    jest.restoreAllMocks()
    resetQueryLabCatalogForTests()
    setContractCatalogLookupForTest(undefined)
    setContractEvidenceLookupForTest(undefined)
    setContractOwnerLookupForTest(undefined)
    if (db?.isInitialized) await db.destroy()
    await rm(directory, { recursive: true, force: true })
})

const actor = { userId: ownerId, workspaceId, interactive: true }
const graphRevision = () => `${updatedDate.toISOString()}:live`
const approveBody = async (saved: { contentIdentity: string }, revision: number, draftRevision = 1) => ({
    expectedDraftRevision: draftRevision,
    expectedContentIdentity: saved.contentIdentity,
    expectedStateRevision: revision,
    expectedChatflowUpdatedDate: updatedDate.toISOString(),
    expectedGraphRevision: graphRevision(),
    expectedSourceIdentity: (await getQueryLabContract(chatflowId, workspaceId)).sourceIdentity
})

describe('semantic contract storage', () => {
    it.each(['bigquery', 'databricks'])('keeps %s contracts on the existing validation and person-approval path', async (dialect) => {
        await seed()
        const graph = JSON.parse(flowData)
        graph.nodes[0].data.name = dialect + 'QueryLab'
        graph.nodes[0].data.inputs = { mcpActions: ['query'], analystRelations: ['zz_test.orders'] }
        await db.getRepository(ChatFlow).update({ id: chatflowId }, { flowData: JSON.stringify(graph), updatedDate })
        const flags = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                expectedResultsEnabled: false,
                lineageEnabled: false,
                advisoryChecksEnabled: false
            },
            actor
        )
        const content = document()
        content.metrics[0].dialect = dialect
        content.metrics[0].expression = 'SUM(amount)'
        content.metrics[0].grain.entityKeys = ['id']
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId })
        const canvas = { flow, draftFlowData: null, draftHash: null }
        const validate = (candidate: unknown) => validateProjectContractDraft(db.manager, canvas, workspaceId, candidate)
        await expect(validate(content)).resolves.toBeUndefined()
        await expect(
            validate({
                ...content,
                joins: [
                    {
                        id: 'extra-join',
                        connectionAlias: content.metrics[0].connectionAlias,
                        left: content.metrics[0].relations[0],
                        right: { catalog: null, schema: 'zz_test', name: 'other' },
                        keys: [{ left: 'id', right: 'id' }],
                        joinTypes: ['inner'],
                        cardinality: 'many-to-one',
                        specialistIds: content.metrics[0].specialistIds
                    }
                ]
            })
        ).rejects.toMatchObject({
            code: 'QL_CONTRACT_INVALID',
            message: (dialect === 'databricks' ? 'Databricks' : 'BigQuery') + ' supports one relation per metric. Remove the join.'
        })
        for (const change of [
            { dialect: 'postgres' },
            { expression: 'SUM(missing)' },
            { filters: ['amount > 0'] },
            { relations: [...content.metrics[0].relations, { catalog: null, schema: 'zz_test', name: 'other' }] },
            { expression: 'SUM(amount); DELETE FROM orders' },
            { allowedJoinIds: ['unapproved'] }
        ]) {
            await expect(validate({ ...content, metrics: [{ ...content.metrics[0], ...change }] })).rejects.toMatchObject({
                statusCode: 422
            })
        }
        const disconnected = { ...canvas, draftFlowData: JSON.stringify({ ...graph, edges: [] }) }
        await expect(validateProjectContractDraft(db.manager, disconnected, workspaceId, content)).rejects.toMatchObject({
            statusCode: 422
        })
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content,
                expectedContractRevision: 0,
                expectedStateRevision: flags.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        expect((await getQueryLabContract(chatflowId, workspaceId)).activeRevision).toBeNull()
        await expect(
            approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, flags.revision), { ...actor, interactive: false })
        ).rejects.toMatchObject({ statusCode: 403 })
        await expect(
            approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, flags.revision), actor)
        ).resolves.toMatchObject({ revision: 1 })
    })

    it('validates CLI diff and save against the locked draft instead of rereading the Live graph', async () => {
        await seed()
        const flags = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                expectedResultsEnabled: false,
                lineageEnabled: false,
                advisoryChecksEnabled: false
            },
            actor
        )
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId, workspaceId })
        const canvas = { flow, draftFlowData: flowData.replaceAll('sp_1', 'sp_2'), draftHash: '2'.repeat(64) }
        setContractEvidenceLookupForTest(undefined)
        const revision = jest.spyOn(catalog, 'lookupQueryLabCredentialRevision').mockResolvedValue('v1')
        const changed = JSON.parse(JSON.stringify(document()).replaceAll('sp_1', 'sp_2'))
        const validate = (candidate: unknown) => validateProjectContractDraft(db.manager, canvas, workspaceId, candidate)
        const apply = (candidate: unknown) =>
            saveProjectContractDraft(db.manager, canvas, workspaceId, candidate, 0, flags.revision, ownerId)
        for (const invalid of [
            document(),
            { ...changed, ownerId: 'unknown' },
            { ...changed, metrics: [{ ...changed.metrics[0], expression: 'SUM(orders.missing)' }] },
            {
                ...changed,
                expectations: [
                    { id: 'sample', pinId: 'missing', metricId: 'net-revenue', specialistId: 'sp_2', sampleValues: {}, rows: [] }
                ]
            }
        ]) {
            await expect(validate(invalid)).rejects.toMatchObject({ statusCode: 422 })
            await expect(apply(invalid)).rejects.toMatchObject({ statusCode: 422 })
        }
        const disconnected = { ...canvas, draftFlowData: JSON.stringify({ ...JSON.parse(canvas.draftFlowData), edges: [] }) }
        await expect(validateProjectContractDraft(db.manager, disconnected, workspaceId, changed)).rejects.toMatchObject({
            statusCode: 422
        })
        const wrongDialect = JSON.parse(JSON.stringify(changed))
        wrongDialect.metrics[0].dialect = 'soql'
        await expect(validate(wrongDialect)).rejects.toMatchObject({ statusCode: 422 })
        await validate(changed)
        expect(revision).toHaveBeenCalledWith('cred-pg', workspaceId, db.manager)
        await expect(validateProjectContractDraft(db.manager, canvas, otherWorkspace, changed)).rejects.toMatchObject({ statusCode: 404 })
        await expect(
            saveProjectContractDraft(db.manager, canvas, otherWorkspace, changed, 0, flags.revision, ownerId)
        ).rejects.toMatchObject({ statusCode: 404 })
        expect(await db.getRepository(QueryLabContract).count()).toBe(0)
        await expect(apply(changed)).resolves.toMatchObject({ draftRevision: 1 })
        expect((await readProjectContract(db.manager, canvas, workspaceId)).draft?.metrics[0].specialistIds).toEqual(['sp_2'])
    })

    it('checks only current approved cases and attributes a receipt to the exact workspace, pin and specialist', async () => {
        await seed()
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                expectedResultsEnabled: true,
                lineageEnabled: true,
                advisoryChecksEnabled: true
            },
            actor
        )
        const content = document()
        content.expectations = [
            { id: 'net', pinId: 'pin-1', metricId: 'net-revenue', specialistId: 'sp_1', sampleValues: {}, rows: [{ net: '1' }] }
        ]
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content,
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        const request = { id: 'net', revision: 1 }
        const run = jest.fn(async () => ({ rows: [{ net: '1' }], truncated: false, possiblyTruncated: false, rowCount: 1 }))
        const execute = () => evaluateContractPin(chatflowId, workspaceId, request, actor, run)
        await expect(execute()).rejects.toMatchObject({ statusCode: 409 })
        await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        await expect(evaluateContractPin(chatflowId, workspaceId, { ...request, sql: 'select 1' }, actor, run)).rejects.toMatchObject({
            statusCode: 400
        })
        await expect(evaluateContractPin(chatflowId, workspaceId, request, { ...actor, interactive: false }, run)).rejects.toMatchObject({
            statusCode: 403
        })
        expect(run).not.toHaveBeenCalled()
        await expect(execute()).resolves.toMatchObject({ id: 'net', outcome: 'match', metricReviewed: true, actualCount: 1, revision: 1 })
        expect(run).toHaveBeenCalledWith(expect.objectContaining({ workspaceId }), expect.objectContaining({ id: 'pin-1' }), {})
        const source = {
            specialistName: 'ZZ-TEST-analyst',
            connectionAlias: 'pg_1',
            credentialId: 'cred-pg',
            pinId: 'pin-1',
            pinVersion: 1,
            pinName: 'pq_net',
            sql: JSON.parse(flowData).nodes[0].data.inputs.pinnedQueries[0].sql
        }
        expect((await getQueryLabContract(chatflowId, workspaceId)).lineage).toBeUndefined()
        expect((await getQueryLabContract(chatflowId, workspaceId, true)).lineage).toMatchObject([
            { id: 'net-revenue', sources: ['zz_test.orders'] }
        ])
        const read = {
            specialist: source.specialistName,
            nodeId: source.connectionAlias,
            credentialId: source.credentialId,
            sql: source.sql
        }
        const checks = await prepareNativeReview(workspaceId, chatflowId, flowData)
        expect(checks).not.toBeNull()
        checks!.review(read)
        expect(await checks!.results()).toEqual([])
        const outside = { ...read, sql: 'SELECT COUNT(*) FROM zz_test.orders' }
        checks!.review(outside)
        checks!.review(outside)
        expect(await checks!.results()).toEqual([{ specialist: read.specialist, revision: 1 }])
        expect(await prepareNativeReview(workspaceId, chatflowId, 'different canvas')).toBeNull()
        expect(await verifiedPinLineage(workspaceId, chatflowId, { ...source, selectedFlowData: 'stale graph' })).toBeNull()
        await expect(verifiedPinLineage(workspaceId, chatflowId, source)).resolves.toMatchObject({
            revision: 1,
            metricId: 'net-revenue',
            sources: ['zz_test.orders']
        })
        for (const override of [{ pinVersion: 2 }, { credentialId: 'other' }, { specialistName: 'other' }, { sql: 'SELECT 1' }])
            expect(await verifiedPinLineage(workspaceId, chatflowId, { ...source, ...override })).toBeNull()
        expect(await verifiedPinLineage(otherWorkspace, chatflowId, source)).toBeNull()
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId, workspaceId })
        const canvas = { flow, draftFlowData: null, draftHash: null }
        const state = await readProjectContract(db.manager, canvas, workspaceId)
        expect(state.draft?.expectations).toEqual(content.expectations)
        await expect(
            saveProjectContractDraft(db.manager, canvas, workspaceId, document(), state.draftRevision, state.stateRevision, ownerId)
        ).resolves.toEqual({ draftRevision: 2 })
        await expect(
            saveProjectContractDraft(db.manager, canvas, workspaceId, document(), state.draftRevision, state.stateRevision, ownerId)
        ).rejects.toMatchObject({ statusCode: 409 })
        expect((await getQueryLabContract(chatflowId, workspaceId)).approved?.expectations).toEqual(content.expectations)
        await expect(readProjectContract(db.manager, canvas, otherWorkspace)).rejects.toMatchObject({ statusCode: 404 })
        await deactivateQueryLabContract(chatflowId, workspaceId, { expectedStateRevision: state.stateRevision }, actor)
        expect(await verifiedPinLineage(workspaceId, chatflowId, source)).toBeNull()
        await expect(execute()).rejects.toMatchObject({ statusCode: 409 })
    })

    it('keeps existing harnesses without an active contract and treats missing flags as off', async () => {
        await seed(true)
        const features = await getQueryLabFeatures(chatflowId, workspaceId)
        expect(features.contractEnabled).toBe(false)
        expect(features.contractsEffective).toBe(false)
        await expect(getQueryLabContract(chatflowId, workspaceId)).rejects.toMatchObject({ statusCode: 404, code: 'QL_DISABLED' })
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId })
        expect(flow.flowData).toContain('analystRules')
        expect(await db.getRepository(QueryLabState).count()).toBe(0)
    })

    it('refuses contract routes when Query Lab is off', async () => {
        await seed(false)
        await expect(getQueryLabFeatures(chatflowId, workspaceId)).rejects.toMatchObject({ statusCode: 404, code: 'QL_DISABLED' })
    })

    it('saves a draft, refuses a stale revision, and requires a person to approve', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        expect(enabled.contractsEffective).toBe(true)
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        expect(saved.draftRevision).toBe(1)
        await expect(
            saveQueryLabContractDraft(
                chatflowId,
                workspaceId,
                {
                    content: document(),
                    expectedContractRevision: 0,
                    expectedStateRevision: enabled.revision,
                    expectedChatflowUpdatedDate: updatedDate.toISOString()
                },
                actor
            )
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CONTRACT_CHANGED' })

        await expect(
            approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), { ...actor, interactive: false })
        ).rejects.toMatchObject({ statusCode: 403, code: 'QL_FORBIDDEN' })

        await expect(
            approveQueryLabContract(
                chatflowId,
                workspaceId,
                {
                    expectedDraftRevision: 1,
                    expectedContentIdentity: saved.contentIdentity,
                    expectedStateRevision: enabled.revision,
                    expectedChatflowUpdatedDate: updatedDate.toISOString()
                },
                actor
            )
        ).rejects.toMatchObject({ statusCode: 400, code: 'QL_BAD_REQUEST' })

        const approved = await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        expect(approved.revision).toBe(1)
        const afterApprove = await getQueryLabFeatures(chatflowId, workspaceId)
        expect(afterApprove.revision).toBe(enabled.revision + 1)
        const current = await getQueryLabContract(chatflowId, workspaceId)
        expect(current.activeRevision).toBe(1)
        expect(current.approval?.approverId).toBe(ownerId)

        const edited = document()
        edited.metrics[0].unit = 'EUR'
        const next = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: edited,
                expectedContractRevision: 1,
                expectedStateRevision: afterApprove.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        const afterEdit = await getQueryLabContract(chatflowId, workspaceId)
        expect(afterEdit.activeRevision).toBe(1)
        expect(afterEdit.draft?.metrics[0].unit).toBe('EUR')
        expect(next.contentIdentity).not.toBe(saved.contentIdentity)
    })

    it('does not invoke a model until contract opt-in and request revisions are current', async () => {
        await seed()
        const propose = (state: number, draft: number) =>
            proposeQueryLabContract(
                chatflowId,
                workspaceId,
                {
                    prompt: 'Draft a metric',
                    expectedStateRevision: state,
                    expectedContractRevision: draft,
                    expectedChatflowUpdatedDate: updatedDate.toISOString()
                },
                actor
            )
        invokeModel.mockResolvedValue({ text: JSON.stringify(document()) })
        await expect(propose(0, 0)).rejects.toMatchObject({ code: 'QL_DISABLED' })
        await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        await expect(propose(0, 0)).rejects.toMatchObject({ code: 'QL_CONTRACT_CHANGED' })
        await expect(propose(1, 1)).rejects.toMatchObject({ code: 'QL_CONTRACT_CHANGED' })
        expect(invokeModel).not.toHaveBeenCalled()
    })

    it('rejects stale source reviews and never mixes a revised credential with cached columns', async () => {
        await seed()
        setContractCatalogLookupForTest(undefined)
        setContractEvidenceLookupForTest(undefined)
        const revision = jest.spyOn(catalog, 'lookupQueryLabCredentialRevision').mockResolvedValue('v1')
        const cache = (credentialUpdatedDate: string, fingerprint: string, columns: string[]) =>
            seedQueryLabCatalogSnapshotForTest({
                workspaceId,
                credentialId: 'cred-pg',
                credentialUpdatedDate,
                fingerprint,
                relations: [{ schema: 'zz_test', relation: 'orders', columns }]
            })
        const columns = ['id', 'amount', 'refund_amount']
        cache('v1', 'fp1', columns)
        await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: 1,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        const reviewed = await approveBody(saved, 1)
        const approve = (body: unknown) => approveQueryLabContract(chatflowId, workspaceId, body, actor)
        await expect(approve({ ...reviewed, expectedSourceIdentity: undefined })).rejects.toMatchObject({ statusCode: 400 })
        revision.mockResolvedValue('v2')
        await expect(approve(reviewed)).rejects.toMatchObject({ statusCode: 422 })
        cache('v2', 'fp1', columns)
        await expect(approve(reviewed)).rejects.toMatchObject({ statusCode: 409 })
        const reviewedV2 = await approveBody(saved, 1)
        cache('v2', 'fp2', columns)
        await expect(approve(reviewedV2)).rejects.toMatchObject({ statusCode: 409 })
        cache('v2', 'fp3', ['id'])
        await expect(approve(await approveBody(saved, 1))).rejects.toMatchObject({ statusCode: 422 })
        expect(await db.getRepository(QueryLabContractRevision).count()).toBe(0)
        cache('v2', 'fp4', columns)
        await expect(approve(await approveBody(saved, 1))).resolves.toMatchObject({ revision: 1 })
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(false)
    })

    it('stores a model proposal as an unapproved draft', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        invokeModel.mockResolvedValue({ text: JSON.stringify(document()) })
        const proposed = await proposeQueryLabContract(
            chatflowId,
            workspaceId,
            {
                prompt: 'Propose a completed-order metric',
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        const messages = invokeModel.mock.calls[0][3]
        expect(messages[0].content).toContain('allowedJoinIds')
        expect(JSON.parse(messages[1].content).connections).toEqual([
            { connectionAlias: 'pg_1', dialect: 'postgres', specialistIds: ['sp_1'] }
        ])
        expect(JSON.stringify(messages)).not.toMatch(/cred-pg|SELECT SUM|keep-me|pq_net/)
        expect(proposed.proposed).toBe(true)
        expect(proposed.approved).toBe(false)
        const current = await getQueryLabContract(chatflowId, workspaceId)
        expect(current.draftProposed).toBe(true)
        expect(current.activeRevision).toBeNull()
    })

    it('hides another workspace and copies only an unapproved draft', async () => {
        await seed(true)
        await expect(getQueryLabFeatures(chatflowId, otherWorkspace)).rejects.toMatchObject({ statusCode: 404 })
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        const afterApprove = await getQueryLabFeatures(chatflowId, workspaceId)
        expect(afterApprove.revision).toBe(enabled.revision + 1)
        await expect(
            deactivateQueryLabContract(chatflowId, workspaceId, { expectedStateRevision: enabled.revision }, actor)
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CONTRACT_CHANGED' })
        const copyId = randomUUID()
        await db.getRepository(ChatFlow).insert({
            id: copyId,
            name: 'ZZ-TEST-261-Copy',
            workspaceId,
            type: 'HARNESS',
            flowData,
            chatbotConfig: JSON.stringify({ queryLab: { version: 1, enabled: false, revision: 1 } }),
            updatedDate
        } as any)
        await copyUnapprovedQueryLabContract(chatflowId, copyId, workspaceId)
        const copyState = await db.getRepository(QueryLabState).findOneByOrFail({ chatflowId: copyId })
        expect(Boolean(copyState.contractEnabled)).toBe(false)
        expect(copyState.activeContractId).toBeNull()
        expect(await db.getRepository(QueryLabContractRevision).countBy({ chatflowId: copyId })).toBe(0)
        await deactivateQueryLabContract(chatflowId, workspaceId, { expectedStateRevision: afterApprove.revision }, actor)
        const after = await getQueryLabContract(chatflowId, workspaceId)
        expect(after.activeRevision).toBeNull()
    })

    it('keeps a draft editable without catalog metadata and requires a live snapshot before approval', async () => {
        await seed(true)
        setContractCatalogLookupForTest(undefined)
        resetQueryLabCatalogForTests()
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        await expect(
            approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        ).rejects.toMatchObject({
            statusCode: 422,
            code: 'QL_CONTRACT_INVALID'
        })
        setContractEvidenceLookupForTest(undefined)
        jest.spyOn(catalog, 'lookupQueryLabCredentialRevision').mockResolvedValue('test')
        seedQueryLabCatalogSnapshotForTest({
            workspaceId,
            credentialId: 'cred-pg',
            relations: [{ schema: 'zz_test', relation: 'orders', columns: ['id', 'amount', 'refund_amount', 'status'] }]
        })
        const approved = await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        expect(approved.revision).toBe(1)
        resetQueryLabCatalogForTests()
    })

    it('refuses approval when the reviewed graph revision is stale', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        await expect(
            approveQueryLabContract(
                chatflowId,
                workspaceId,
                { ...(await approveBody(saved, enabled.revision)), expectedGraphRevision: 'stale:live' },
                actor
            )
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_GRAPH_CHANGED' })
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId })
        expect(flow.flowData).toContain('analystRules')
        expect(await db.getRepository(QueryLabContractRevision).count()).toBe(0)
    })

    it('refuses approval when metric expressions or filters name columns missing from the catalog', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        const missing = document()
        missing.metrics[0].expression = 'SUM(orders.missing_amount)'
        missing.metrics[0].filters = ['orders.missing_status = 1']
        await expect(
            saveQueryLabContractDraft(
                chatflowId,
                workspaceId,
                {
                    content: missing,
                    expectedContractRevision: 1,
                    expectedStateRevision: enabled.revision,
                    expectedChatflowUpdatedDate: updatedDate.toISOString()
                },
                actor
            )
        ).rejects.toMatchObject({ statusCode: 422, code: 'QL_CONTRACT_INVALID' })
        setContractCatalogLookupForTest({ columnsFor: () => ['id', 'refund_amount', 'status'] })
        await expect(
            approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        ).rejects.toMatchObject({
            statusCode: 422,
            code: 'QL_CONTRACT_INVALID'
        })
        expect(await db.getRepository(QueryLabContractRevision).count()).toBe(0)
    })

    it('marks an approval stale when the credential revision or reviewed catalog identity changes', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: true,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        expect((await getQueryLabContract(chatflowId, workspaceId)).advisory).toBeUndefined()
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(false)

        expect((await getQueryLabContract(chatflowId, workspaceId)).advisory?.findings).toEqual([
            { connection: 'pg_1', specialist: 'sp_1', pin: 'pq_net', metric: 'Net revenue' }
        ])
        setContractEvidenceLookupForTest(() => ({
            pg_1: {
                credentialId: 'cred-pg',
                credentialUpdatedDate: '2026-12-23T01:00:00.000Z',
                catalogId: 'cat-1',
                catalogFingerprint: 'fp-1'
            }
        }))
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(true)
        expect((await getQueryLabContract(chatflowId, workspaceId)).advisory).toBeUndefined()

        setContractEvidenceLookupForTest(() => ({
            pg_1: {
                credentialId: 'cred-pg',
                credentialUpdatedDate: '2026-12-23T00:00:00.000Z',
                catalogId: 'cat-2',
                catalogFingerprint: 'fp-2'
            }
        }))
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(true)
        const flow = await db.getRepository(ChatFlow).findOneByOrFail({ id: chatflowId })
        expect(flow.flowData).toContain('analystRules')
    })

    it('keeps an approval current when a catalog refresh leaves the fingerprint unchanged', async () => {
        await seed(true)
        const enabled = await updateQueryLabFeatures(
            chatflowId,
            workspaceId,
            {
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            },
            actor
        )
        const saved = await saveQueryLabContractDraft(
            chatflowId,
            workspaceId,
            {
                content: document(),
                expectedContractRevision: 0,
                expectedStateRevision: enabled.revision,
                expectedChatflowUpdatedDate: updatedDate.toISOString()
            },
            actor
        )
        await approveQueryLabContract(chatflowId, workspaceId, await approveBody(saved, enabled.revision), actor)
        setContractEvidenceLookupForTest(() => ({
            pg_1: {
                credentialId: 'cred-pg',
                credentialUpdatedDate: '2026-12-23T00:00:00.000Z',
                catalogId: 'cat-refreshed',
                catalogFingerprint: 'fp-1'
            }
        }))
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(false)
        setContractEvidenceLookupForTest(() => ({
            pg_1: {
                credentialId: 'cred-pg',
                credentialUpdatedDate: '2026-12-23T00:00:00.000Z',
                catalogId: 'cat-changed',
                catalogFingerprint: 'fp-changed'
            }
        }))
        expect((await getQueryLabContract(chatflowId, workspaceId)).approval?.stale).toBe(true)
    })
})

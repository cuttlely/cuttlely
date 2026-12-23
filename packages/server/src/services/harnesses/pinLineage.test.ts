import type { Request } from 'express'
import { privateAnswerEvidence, privateDashboardEvidence } from './pinLineage'

// Use the actual pinned-source resolver and statement fingerprint. Only storage and
// the contract/permission providers are substituted. No SQL is executed.
const host = Object.getPrototypeOf(process.getBuiltinModule('module')).createRequire(__filename)
const runtime = host('../../../../harness/dashflows.mjs')
const permission = jest.fn()
const lookup = jest.fn()
const approve = jest.fn()
const verify = jest.fn()
jest.mock('../pinned-queries', () => ({ pinnedSourceVerifier: async () => verify }))
jest.mock('../../identity/rbac', () => ({ resolveTeamAccess: (...args: unknown[]) => permission(...args) }))
jest.mock('../query-lab/contracts', () => ({
    verifiedPinLineage: (...args: unknown[]) => approve(...args)
}))
jest.mock('.', () => ({
    __esModule: true,
    default: { getHarness: (...args: unknown[]) => lookup(...args) },
    loadHarness: async () => runtime
}))

const ws = 'test-team'
const pin = {
    name: 'pq_sales',
    id: 'p1',
    version: 2,
    sql: 'SELECT sum(amount) FROM public.orders LIMIT 100',
    params: [],
    testedStamp: 'synthetic'
}
const binding = { nodeId: 'pg', nodeName: 'postgreSQLMCP', credential: 'private-id', inputs: { pinnedQueries: [pin] } }
const roster = {
    name: 'test-harness',
    workspaceId: ws,
    chatflowId: 'canvas',
    updatedAt: '2026-01-01T00:00:00Z',
    specialists: [{ name: 'analyst', modules: [binding] }]
}
const req = { params: { name: roster.name }, user: { id: 'person', activeWorkspaceId: ws } } as unknown as Request
const key = 'analyst:0:p1'
const hash = runtime.sourceFor(roster, key).item.hash
const source = { harness: roster.name, pin: pin.name, id: pin.id, version: pin.version, hash }
const card = { cardId: 'total', source, fetchedAt: '2026-02-01T00:00:00Z' }
const row = {
    definition: { harness: roster.name, cards: [{ id: 'total', source: key, hash }] },
    snapshot: { cards: [card] }
}
const receipt = { specialist: 'analyst', pin: pin.name, hash, id: pin.id, version: pin.version }
const captures = { workspaceId: ws, chatflowId: 'canvas', updatedAt: roster.updatedAt, pins: [receipt] }
const lineage = { contractId: 'approved', revision: 3, metricId: 'm', metricLabel: 'Sales' }
const editor = { owner: false, permissions: ['chatflows:view', 'chatflows:update'] }

beforeEach(() => {
    jest.resetAllMocks()
    verify.mockReturnValue(true)
    permission.mockResolvedValue(editor)
    lookup.mockResolvedValue(roster)
    approve.mockResolvedValue({ ...lineage, sources: ['public.orders'], credential: 'secret', sql: pin.sql })
})

it('decorates only a private response, uses the exact tested binding, and keeps catalog names permission-scoped', async () => {
    const result = await privateDashboardEvidence(req, ws, row)
    expect(result.snapshot.cards[0].source).toEqual({ ...source, lineage })
    expect(row.snapshot.cards[0].source).not.toHaveProperty('lineage')
    expect(approve).toHaveBeenCalledWith(
        ws,
        'canvas',
        {
            specialistName: 'analyst',
            connectionAlias: 'pg',
            credentialId: 'private-id',
            pinId: pin.id,
            pinName: pin.name,
            pinVersion: pin.version,
            sql: pin.sql
        },
        expect.any(Map)
    )
    permission.mockResolvedValue({ ...editor, permissions: [...editor.permissions, 'credentials:view'] })
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({
        answerLineage: [{ ...lineage, specialist: 'analyst', pin: pin.name, version: 2, sources: ['public.orders'] }]
    })
})

it('does not infer access from dashboard-only privileges, a key or another team', async () => {
    permission.mockResolvedValue({ owner: false, permissions: ['dashflows:design', 'chatflows:view'] })
    expect(await privateDashboardEvidence(req, ws, row)).toBe(row)
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({})
    permission.mockResolvedValue(editor)
    const keyUser = { ...req, user: { ...req.user, apiKeyId: 'key' } } as Request
    expect(await privateDashboardEvidence(keyUser, ws, row)).toBe(row)
    expect(await privateAnswerEvidence(keyUser, ws, captures)).toEqual({})
    expect(await privateDashboardEvidence(req, 'other', row)).toBe(row)
    expect(await privateAnswerEvidence(req, ws, { ...captures, workspaceId: 'other' })).toEqual({})
    expect(lookup).not.toHaveBeenCalled()
    lookup.mockResolvedValue({ ...roster, workspaceId: 'other' })
    expect(await privateDashboardEvidence(req, ws, row)).toBe(row)
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({})
    expect(approve).not.toHaveBeenCalled()
})

it('omits stale, ambiguous, incomplete and unapproved mappings without losing the original result', async () => {
    for (const change of [{ hash: 'old' }, { pin: 'pq_other' }, { version: 3 }, { id: 'wrong' }]) {
        const stale = { ...row, snapshot: { cards: [{ ...card, source: { ...source, ...change } }] } }
        expect(await privateDashboardEvidence(req, ws, stale)).toEqual(stale)
        expect(await privateAnswerEvidence(req, ws, { ...captures, pins: [{ ...receipt, ...change }] })).toEqual({})
    }
    expect(await privateAnswerEvidence(req, ws)).toEqual({})
    expect(await privateAnswerEvidence(req, ws, { ...captures, chatflowId: 'unrelated' })).toEqual({})
    lookup.mockResolvedValueOnce({ ...roster, specialists: [{ name: 'analyst', modules: [binding, binding] }] })
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({})
    lookup.mockResolvedValue({ ...roster, updatedAt: '2026-03-01T00:00:00Z' })
    expect(await privateDashboardEvidence(req, ws, row)).toEqual(row)
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({})
    expect(approve).not.toHaveBeenCalled()
    lookup.mockResolvedValue(roster)
    approve.mockResolvedValue(null)
    expect(await privateAnswerEvidence(req, ws, captures)).toEqual({})
    approve.mockRejectedValue(new Error('sensitive error'))
    expect(await privateDashboardEvidence(req, ws, row)).toEqual(row)
})

it('omits lineage when the current stamp key no longer verifies the source', async () => {
    verify.mockReturnValue(false)
    const result = await privateDashboardEvidence(req, ws, row)
    expect(verify).toHaveBeenCalledWith(pin, binding.inputs, binding.credential)
    expect(approve).not.toHaveBeenCalled()
    expect(result.snapshot.cards[0].source).toEqual(source)
})

it('uses the admitted draft and keeps local query text out of the response', async () => {
    permission.mockResolvedValue({ ...editor, permissions: [...editor.permissions, 'credentials:view'] })
    const evidence = await privateAnswerEvidence(
        req,
        ws,
        { ...captures, warnings: [{ specialist: 'analyst', revision: 3 }] },
        { record: { ...roster, tryId: 'try' }, flowData: 'selected' }
    )
    expect(lookup).not.toHaveBeenCalled()
    expect(approve).toHaveBeenCalledWith(ws, 'canvas', expect.objectContaining({ selectedFlowData: 'selected' }), expect.any(Map))
    expect(evidence).toMatchObject({ queryReview: [{ specialist: 'analyst', revision: 3 }], answerLineage: [{ metricLabel: 'Sales' }] })
    expect(JSON.stringify(evidence)).not.toContain('private-')
})

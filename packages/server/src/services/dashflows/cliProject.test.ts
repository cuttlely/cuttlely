import type { Request } from 'express'
import { dashboardProject, dashboardLifecycle, createDashboardProject, dashboardProjectCatalog, initialDashboardState } from './cliProject'
import { AppError } from '../accessKeys/errors'
import path from 'node:path'

const host = Object.getPrototypeOf(process.getBuiltinModule('module')).createRequire(__filename)
const nativePg = host('../../../../harness/test/dashflows-pg.mjs')
let nativeStore: any, nativeMod: any, nativeRecord: any, nativeTransaction: any, nativeRead: any

const clone = (value: any) => JSON.parse(JSON.stringify(value))
const id = '02222222-4444-4567-8901-123456789123'
const token = 'ab222222-4444-4567-8901-123456789123'
const workspace = 'team-a'
const card = {
    id: 'metric',
    source: 'analyst:0:test',
    hash: 'a'.repeat(64),
    scope: 'one',
    params: { region: 'red' },
    kind: 'metric',
    valueField: 'amount',
    title: 'Revenue',
    x: 0,
    y: 0
}
const definition = { title: 'New', harness: 'example', intervalSeconds: 0, visibility: 'personal', cards: [card] }
const audience = { readers: [{ userId: 'reader' }] }
const record = { workspaceId: workspace, chatflowId: 'harness-id', name: 'example', version: 1 }
const snapshot = {
    id: 'snapshot',
    cards: [
        {
            cardId: card.id,
            source: { hash: card.hash, harness: definition.harness, scope: card.scope },
            rows: [{ amount: 'private-result' }]
        }
    ]
}
const manager = { connection: { options: { type: 'postgres' } }, queryRunner: { isTransactionActive: true } }
let state: any
let background: Promise<unknown>
let materialized: any
const grant = jest.fn(async (req: Request) => req.user!.apiKeyId!)
const contributor = jest.fn(async (..._args: unknown[]) => {})
const validate = jest.fn(async (d: any) => ({ ...clone(d), visibility: 'personal', intervalSeconds: 0 }))
const audit = jest.fn()
const credentials = jest.fn(async () => 'approved')
const catalogSource = {
    key: card.source,
    name: 'pq_test',
    hash: card.hash,
    columns: [{ name: 'amount', type: 'numeric' }],
    params: [{ name: 'region', type: 'text', required: true }]
}
const sources = jest.fn(async (..._args: unknown[]) => [catalogSource])
const store = {
    backend: 'postgres',
    createProject: jest.fn(async (_manager: unknown, _workspace: string, author: string, design: any) => {
        state = {
            owner: author,
            sequence: 11,
            receipt: null,
            publicationHash: 'new',
            row: {
                id,
                revision: 1,
                publicToken: null,
                definition: clone(design),
                lastEditor: author,
                published: false,
                snapshot: null,
                nextRefresh: null
            }
        }
        return state.row
    }),
    lockProject: jest.fn(
        async (): Promise<unknown> => ({
            ...clone(state),
            store,
            saveReceipt: async (receipt: any) => {
                state.receipt = receipt
            }
        })
    ),
    save: jest.fn(async (_id: string, _workspace: string, author: string, design: any) => {
        state.row.definition = clone(design)
        state.row.revision++
        state.row.lastEditor = author
        state.row.refreshProgress = null
        state.receipt = null
        return state.row
    }),
    claim: jest.fn(async () => {
        state.row.refreshing = true
        state.row.refreshProgress = { runId: token, status: 'running' }
        return { token, revision: state.row.revision, definition: clone(state.row.definition), resumeSince: 'previous' }
    }),
    assertActive: jest.fn(),
    settle: jest.fn(async (_id: string, _ws: string, _claim: any, data: any, error: string | null) => {
        state.row.snapshot = data || state.row.snapshot
        state.row.error = error
        state.row.refreshing = false
        state.row.refreshProgress = { runId: token, status: error ? 'failed' : 'completed' }
        return state.row
    }),
    archive: jest.fn(async (_id: string, _workspace: string, revision: number, archived: boolean) => {
        state.row.revision = revision + 1
        if (archived) state.row.definition = { ...state.row.definition, archived: true }
        else {
            const { archived: _, ...rest } = state.row.definition
            state.row.definition = rest
        }
        return state.row
    }),
    remove: jest.fn(async (_id: string, _workspace: string, revision: number) => {
        if (!state.row.definition.archived) throw Object.assign(new Error('Archive this dashboard before deleting it.'), { status: 409 })
        if (state.row.revision !== revision) throw Object.assign(new Error('Reload this dashboard before deleting it.'), { status: 409 })
        return { id, deleted: true }
    }),
    publish: jest.fn(async (_id: string, _workspace: string, _revision: number, _makePublic: boolean, options: any) => {
        state.row.published = true
        state.publicationHash = 'updated'
        state.receipt = null
        return {
            definition: { ...state.row.definition, audience: options?.audience || state.row.definition.audience },
            snapshot: state.row.snapshot,
            publicToken: null
        }
    })
}
const mod = {
    dashStore: () => nativeStore || store,
    validateDefinition: (d: any) => (nativeMod ? nativeMod.validateDefinition(d) : JSON.parse(JSON.stringify(d))),
    publicationLayout: (d: any) =>
        nativeMod ? nativeMod.publicationLayout(d) : { ...d, cards: d.cards.map(({ review: _, ...rest }: any) => rest) }
}
jest.mock('../flow-drafts/projectDiscovery', () => ({
    projectCredentialHash: () => credentials(),
    sources: (...args: unknown[]) => sources(...args)
}))
jest.mock('../accessKeys/authorization', () => ({ accessContext: () => ({ routeAdmission: { harnessIds: { example: 'harness-id' } } }) }))
jest.mock('../accessKeys/data', () => ({
    accessData: async () => ({
        transaction: async (fn: any) => {
            if (nativeTransaction) return nativeTransaction(fn)
            const prior = clone(state)
            try {
                return await fn(manager)
            } catch (error) {
                state = prior
                throw error
            }
        }
    })
}))
jest.mock('../accessKeys/projects', () => ({
    recheckProject: (...args: any[]) => grant(args[0]),
    recheckProjectContributor: (...args: unknown[]) => contributor(...args)
}))
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: async () => nativeRecord || clone(record) },
    loadHarness: async (name: string) =>
        nativeMod
            ? name === './dashflows.mjs'
                ? { ...nativeMod, dashStore: () => nativeStore }
                : host(path.resolve(__dirname, '../../../../harness', name))
            : { scopeReady: () => true }
}))
jest.mock('./audit', () => ({ auditDashboard: (...args: any[]) => audit(...args) }))
jest.mock('../../settings/runs', () => ({
    trackBackgroundRun: (run: Promise<unknown>) => {
        background = run.catch(() => {})
        return run
    },
    isDraining: () => false,
    isShuttingDown: () => false,
    onDrainStart: () => () => {}
}))
jest.mock('.', () => ({
    runtime: async () => (nativeMod ? { ...nativeMod, dashStore: () => nativeStore } : mod),
    validateDashboardJson: (d: any) =>
        nativeMod ? nativeMod.validateDefinition({ ...d, visibility: 'personal', intervalSeconds: 0 }) : validate(d),
    refreshDashboard: async (target: string, ws: string, start: any) => {
        if (nativeMod) return jest.requireActual('.').refreshDashboard(target, ws, start)
        expect(start.claim.resumeSince).toBeFalsy()
        try {
            return await start.store.settle(target, ws, start.claim, materialized, null)
        } catch (error) {
            await start.store.settle(target, ws, start.claim, null, 'failure')
            throw error
        }
    }
}))
jest.mock('./sourceResolution', () => ({
    resolveCardSources: async () => ({
        kind: 'harness',
        record: nativeRecord,
        items: nativeMod.catalog(nativeRecord),
        bindingFingerprints: new Map([['analyst:0', 'binding']]),
        connectionFingerprints: new Map([['analyst:0', 'synthetic-connection']])
    })
}))
jest.mock('./discovery', () => ({ dashboardReader: () => nativeRead }))
type Action = Parameters<typeof dashboardProject>[1]
const invoke = (action: Action, body?: any, checkId = token): Promise<any> =>
    dashboardProject(
        {
            user: { activeWorkspaceId: workspace, apiKeyId: action === 'publish' ? 'publisher' : action === 'draft' ? 'author' : 'tester' },
            params: { id, checkId },
            body
        } as unknown as Request,
        action
    )
const expected = (response: any) => ({ expectDraft: response.draftHash, expectLive: response.liveRevision })
const save = async () => expected(await invoke('draft', { definition, ...expected(await invoke('state')) }))
async function passed() {
    const revisions = await save()
    const result = await invoke('checks', revisions)
    expect(result).toMatchObject({
        status: 'running',
        checkId: token,
        draftHash: revisions.expectDraft,
        liveRevision: revisions.expectLive
    })
    await background
    expect(await invoke('check')).toMatchObject({ status: 'passed', checkId: token })
    return { ...revisions, checkId: token }
}
beforeEach(() => {
    jest.clearAllMocks()
    record.version = 1
    credentials.mockResolvedValue('approved')
    materialized = clone(snapshot)
    state = {
        sequence: 5,
        owner: 'owner',
        publicationHash: 'prior',
        receipt: null,
        row: {
            id,
            revision: 3,
            lastEditor: 'owner',
            published: true,
            publicationAudience: audience,
            publicToken: null,
            snapshot: clone(snapshot),
            definition: {
                ...definition,
                title: 'Old',
                intervalSeconds: 604800,
                refreshOnOpenSeconds: 3600,
                visibility: undefined,
                cards: [{ ...card, review: { messages: ['private-review'], resolved: false } }]
            }
        }
    }
})
it('plans without writes and binds the successful check and release to the saved revision, preserving reader scope and schedule', async () => {
    const before = await invoke('state')
    const plan = await invoke('plan', { definition })
    expect(plan).toMatchObject({ kind: 'DASHFLOW', changed: true, id, liveRevision: before.liveRevision, draftHash: before.draftHash })
    expect(store.save).not.toHaveBeenCalled()
    const request = await passed()
    expect(request.expectLive).not.toEqual(before.liveRevision)
    expect(state.row.definition).toMatchObject({ intervalSeconds: 604800, refreshOnOpenSeconds: 3600, title: 'New' })
    expect(state.row.definition.visibility).toBeUndefined()
    expect(state.row.definition.cards[0].review.messages).toContain('private-review')
    const published = await invoke('publish', request)
    expect(published).toMatchObject({ liveChanged: true, kind: 'DASHFLOW', id })
    expect(store.publish).toHaveBeenCalledWith(id, workspace, 4, false, expect.objectContaining({ audience }))
    expect(contributor).toHaveBeenCalledWith(manager, expect.anything(), 'tester', 'project:check', 'publisher')
    expect(contributor).toHaveBeenCalledWith(manager, expect.anything(), 'author', 'project:write', 'publisher')
    expect(audit).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([before, plan, published, await invoke('check')])).not.toMatch(
        /private-|reader|amount|analyst|harness|owner|rows/
    )
    await expect(invoke('publish', request)).rejects.toMatchObject({ statusCode: 409 })
})
it('does not save stale, ungranted or broadened inputs', async () => {
    const input = { ...expected(await invoke('state')), definition }
    for (const patch of [
        { expectLive: 'b'.repeat(64) },
        { expectDraft: 'b'.repeat(64) },
        { public: true },
        { definition: { ...definition, harness: 'other' } }
    ])
        await expect(invoke('draft', { ...input, ...patch })).rejects.toThrow()
    for (const change of [
        { params: { region: 'blue' } },
        { hash: 'b'.repeat(64) },
        { lookup: card },
        { scope: 'other' },
        { source: 'other' },
        { rowsPath: 'detail' }
    ])
        await expect(invoke('draft', { ...input, definition: { ...definition, cards: [{ ...card, ...change }] } })).rejects.toMatchObject({
            code: 'DASHFLOW_SOURCE_BINDING'
        })
    grant.mockRejectedValueOnce(new AppError(403, 'Denied.'))
    await expect(invoke('draft', input)).rejects.toMatchObject({ statusCode: 403 })
    expect(store.save).not.toHaveBeenCalled()
})
it.each([
    { publicToken: 'private-link' },
    { refreshing: true },
    { definition: { ...definition, visibility: 'personal' } },
    { definition: { ...definition, archived: true } }
])('refuses unsafe or busy dashboard writes', async (patch) => {
    const revisions = expected(await invoke('state'))
    Object.assign(state.row, patch)
    await expect(invoke('draft', { definition, ...revisions })).rejects.toThrow()
    expect(store.save).not.toHaveBeenCalled()
})
it('checks an existing Studio draft without allowing publication and masks invalid source diagnostics', async () => {
    const revisions = expected(await invoke('state'))
    await invoke('checks', revisions)
    await background
    expect((await invoke('check')).status).toBe('passed')
    await expect(invoke('publish', { ...revisions, checkId: token })).rejects.toMatchObject({ statusCode: 409 })
    expect(store.publish).not.toHaveBeenCalled()
    validate.mockRejectedValueOnce(new Error('private-result'))
    await expect(invoke('plan', { definition })).rejects.toThrow(/^(?!.*private-result)/)
})
it('invalidates a receipt on independent refresh, altered snapshot, or changed backing source', async () => {
    const input = await passed()
    for (const mutate of [
        () => {
            state.row.refreshProgress.runId = id
        },
        () => {
            state.row.snapshot.cards[0].rows = []
        },
        () => {
            state.row.error = 'private-result'
        },
        () => {
            record.version++
        }
    ]) {
        const before = clone(state)
        mutate()
        expect((await invoke('check')).status).not.toBe('passed')
        await expect(invoke('publish', input)).rejects.toMatchObject({ statusCode: 409 })
        state = before
    }
    expect(store.publish).not.toHaveBeenCalled()
})
it('a failed check cannot publish an earlier good snapshot', async () => {
    const revisions = await save()
    materialized.cards = []
    await invoke('checks', revisions)
    await background
    expect(await invoke('check')).toMatchObject({ status: 'failed', code: 'DASHFLOW_REFRESH_FAILED' })
    await expect(invoke('publish', { ...revisions, checkId: token })).rejects.toMatchObject({ statusCode: 409 })
    expect(store.publish).not.toHaveBeenCalled()
})
it('denies publication when a contributor loses authority', async () => {
    const input = await passed()
    contributor.mockRejectedValueOnce(new AppError(403, 'Revoked.'))
    await expect(invoke('publish', input)).rejects.toMatchObject({ statusCode: 403 })
    expect(store.publish).not.toHaveBeenCalled()
})
it('rejects field expansion for scoped readers and refuses mismatched publication audiences before saving', async () => {
    const restricted = { field: 'region', readers: [{ userId: 'reader', values: ['red'] }] }
    state.row.definition.audience = restricted
    state.row.publicationAudience = restricted
    const input = { ...expected(await invoke('state')), definition }
    await expect(
        invoke('draft', { ...input, definition: { ...definition, cards: [{ ...card, valueField: 'unapproved' }] } })
    ).rejects.toMatchObject({ code: 'DASHFLOW_SOURCE_BINDING' })
    state.row.publicationAudience = audience
    await expect(invoke('draft', input)).rejects.toMatchObject({ code: 'DASHFLOW_SOURCE_BINDING' })
    expect(store.save).not.toHaveBeenCalled()
})
it('invalidates a successful receipt after a credential rotation even when the Harness identifier did not change', async () => {
    const input = await passed()
    credentials.mockResolvedValue('rotated')
    expect(await invoke('check')).toMatchObject({ status: 'stale', code: 'DASHFLOW_STALE_CHECK' })
    await expect(invoke('publish', input)).rejects.toMatchObject({ statusCode: 409 })
    expect(store.publish).not.toHaveBeenCalled()
})
it('rolls back a staged save and a staged publication when final authorization fails', async () => {
    const input = { ...expected(await invoke('state')), definition }
    const prior = clone(state)
    grant.mockResolvedValueOnce('author').mockRejectedValueOnce(new AppError(403, 'Revoked.'))
    await expect(invoke('draft', input)).rejects.toMatchObject({ statusCode: 403 })
    expect(store.save).toHaveBeenCalledTimes(1)
    expect(state).toEqual(prior)
    const publication = await passed()
    const checked = clone(state)
    contributor.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new AppError(403, 'Revoked.'))
    await expect(invoke('publish', publication)).rejects.toMatchObject({ statusCode: 403 })
    expect(store.publish).toHaveBeenCalledTimes(1)
    expect(state).toEqual(checked)
    expect(audit).not.toHaveBeenCalled()
})
it('fails closed on stale source verification or oversized JSON, with no raw diagnostics', async () => {
    const revisions = expected(await invoke('state'))
    credentials.mockRejectedValueOnce(Object.assign(new AppError(409, 'private-result'), { code: 'source_changed' }))
    await expect(invoke('draft', { ...revisions, definition })).rejects.toMatchObject({
        code: 'DASHFLOW_SOURCE_BINDING',
        message: expect.not.stringContaining('private-result')
    })
    await expect(invoke('draft', { ...revisions, definition: { ...definition, title: 'x'.repeat(512 * 1024) } })).rejects.toMatchObject({
        code: 'DASHFLOW_INVALID_DESIGN'
    })
    expect(store.save).not.toHaveBeenCalled()
    expect(validate).toHaveBeenCalledTimes(1)
})
const refs = [{ id: record.chatflowId, name: record.name }]
const tx = manager as unknown as Parameters<typeof createDashboardProject>[0]
it('lists vetted destination pins only for explicitly granted Harness references', async () => {
    expect((await dashboardProjectCatalog(tx, workspace, [])).sources).toEqual([])
    expect(sources).not.toHaveBeenCalled()
    const catalog = await dashboardProjectCatalog(tx, workspace, refs)
    expect(sources).toHaveBeenCalledWith(manager, workspace, record.name, record.chatflowId)
    expect(catalog).toEqual({
        kind: 'DASHFLOW',
        sources: [{ ...catalogSource, harness: record.name }],
        models: [],
        credentials: [],
        nodes: []
    })
    expect(store.createProject).not.toHaveBeenCalled()
})
it('creates a team draft, rechecks the initial receipt, then admits an independent first publication', async () => {
    const created = await createDashboardProject(tx, workspace, 'author', 'First project', definition, refs)
    expect(created).toMatchObject({ kind: 'DASHFLOW', liveChanged: false, id })
    expect(state.row.definition).toMatchObject({ title: 'First project', intervalSeconds: 0, cards: definition.cards })
    for (const key of ['visibility', 'audience', 'delivery', 'refreshOnOpenSeconds']) expect(state.row.definition).not.toHaveProperty(key)
    expect(store.publish).not.toHaveBeenCalled()
    expect(store.claim).not.toHaveBeenCalled()
    expect(await initialDashboardState(tx, workspace, 'author', id, refs)).toEqual(created)
    await expect(initialDashboardState(tx, workspace, 'someone-else', id, refs)).rejects.toThrow()
    await expect(initialDashboardState(tx, workspace, 'author', id, [])).rejects.toThrow()
    expect(store.createProject).toHaveBeenCalledTimes(1)
    const revisions = expected(created)
    const check = await invoke('checks', revisions)
    await background
    expect(await invoke('check')).toMatchObject({ status: 'passed' })
    expect(await invoke('publish', { ...revisions, checkId: check.checkId })).toMatchObject({ liveChanged: true })
    expect(store.publish).toHaveBeenCalledWith(id, workspace, 1, false, {})
    expect(contributor).toHaveBeenCalledWith(manager, expect.anything(), 'author', 'project:write', 'publisher')
    await expect(initialDashboardState(tx, workspace, 'author', id, refs)).rejects.toThrow()
})
it('reads lifecycle for an archived dashboard and deletes only after archive', async () => {
    state.row.definition = { ...state.row.definition, archived: true, visibility: undefined }
    const req = (body: unknown, apiKeyId = 'reader') =>
        ({
            user: { activeWorkspaceId: workspace, apiKeyId },
            params: { id },
            body
        } as unknown as Request)
    await expect(dashboardLifecycle(req({}), 'lifecycle')).resolves.toMatchObject({
        id,
        title: 'Old',
        archived: true,
        revision: 3
    })
    await expect(dashboardLifecycle(req({ revision: 3 }), 'delete')).resolves.toEqual({ id, deleted: true })
    expect(store.remove).toHaveBeenCalledWith(id, workspace, 3)
    expect(audit).toHaveBeenCalledWith(expect.anything(), workspace, id, 'delete')
    state.row.definition = { ...state.row.definition, archived: undefined }
    await expect(dashboardLifecycle(req({ revision: 4 }), 'delete')).rejects.toMatchObject({
        statusCode: 409,
        message: 'Archive this dashboard before deleting it.'
    })
    expect(store.remove).toHaveBeenCalledTimes(2)
    await expect(dashboardLifecycle(req({ revision: 3, archived: true }), 'archive')).resolves.toMatchObject({
        archived: true,
        revision: 4
    })
    expect(audit).toHaveBeenCalledWith(expect.anything(), workspace, id, 'archive')
    await expect(dashboardLifecycle(req({ revision: 4, archived: false }), 'archive')).resolves.toMatchObject({
        archived: false,
        revision: 5
    })
    expect(audit).toHaveBeenCalledWith(expect.anything(), workspace, id, 'restore')
})
it('rejects ungranted, ambiguous, stale, unverified or empty creation before saving', async () => {
    for (const granted of [[], [...refs, ...refs], [{ id: 'ungranted', name: record.name }], [{ id: record.chatflowId, name: 'other' }]])
        await expect(createDashboardProject(tx, workspace, 'author', 'Demo', definition, granted)).rejects.toThrow()
    await expect(createDashboardProject(tx, 'other', 'author', 'Demo', definition, refs)).rejects.toThrow()
    await expect(createDashboardProject(tx, workspace, 'author', 'Demo', { ...definition, cards: [] }, refs)).rejects.toThrow()
    await expect(createDashboardProject(tx, workspace, 'author', 'Demo', { ...definition, audience }, refs)).rejects.toThrow()
    credentials.mockRejectedValueOnce(Object.assign(new AppError(409, 'private-result'), { code: 'source_changed' }))
    await expect(createDashboardProject(tx, workspace, 'author', 'Demo', definition, refs)).rejects.toMatchObject({
        code: 'DASHFLOW_SOURCE_BINDING'
    })
    expect(store.createProject).not.toHaveBeenCalled()
})
it('cannot recover a creation receipt after editing, credential rotation or a changed source', async () => {
    await createDashboardProject(tx, workspace, 'author', 'Demo', definition, refs)
    credentials.mockResolvedValueOnce('rotated')
    await expect(initialDashboardState(tx, workspace, 'author', id, refs)).rejects.toThrow()
    record.version++
    await expect(initialDashboardState(tx, workspace, 'author', id, refs)).rejects.toThrow()
    record.version--
    state.row.revision++
    await expect(initialDashboardState(tx, workspace, 'author', id, refs)).rejects.toThrow()
})
it('accepts Unicode card IDs but rejects characters PostgreSQL jsonb cannot read, before creation or save', async () => {
    const revisions = expected(await invoke('state'))
    for (const id of ['bad\0id', 'bad\ud800id', 'bad\udfffid']) {
        const bad = { ...definition, cards: [{ ...card, id }] }
        await expect(createDashboardProject(tx, workspace, 'author', 'Demo', bad, refs)).rejects.toMatchObject({
            code: 'DASHFLOW_INVALID_DESIGN'
        })
        await expect(invoke('draft', { ...revisions, definition: bad })).rejects.toMatchObject({ code: 'DASHFLOW_INVALID_DESIGN' })
    }
    expect(store.createProject).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
    const unusual = { ...definition, cards: [{ ...card, id: 'Q1 📊 — régions' }] }
    await createDashboardProject(tx, workspace, 'author', 'Demo', unusual, refs)
    expect(state.row.definition.cards[0].id).toBe('Q1 📊 — régions')
})
it.each([false, true])('project actions keep SQLite unsupported, including filtered definitions: %s', async (withFilters) => {
    const originalType = manager.connection.options.type,
        originalBackend = store.backend,
        originalLock = store.lockProject
    const design = {
        ...definition,
        ...(withFilters
            ? {
                  filters: [
                      {
                          id: 'region',
                          label: 'Region',
                          scope: 'dashboard',
                          control: 'value',
                          targets: [{ cardId: card.id, param: 'region' }]
                      }
                  ]
              }
            : {})
    }
    const revisions = expected(await invoke('state'))
    try {
        for (const mode of ['sqlite-connection', 'sqlite-store', 'no-transaction', 'no-lock']) {
            manager.connection.options.type = mode === 'sqlite-connection' ? 'sqlite' : 'postgres'
            manager.queryRunner.isTransactionActive = mode !== 'no-transaction'
            store.backend = mode === 'sqlite-store' ? 'sqlite' : 'postgres'
            store.lockProject = mode === 'no-lock' ? (undefined as any) : originalLock
            for (const [action, body] of [
                ['draft', { ...revisions, definition: design }],
                ['checks', revisions],
                ['check', {}],
                ['publish', { ...revisions, checkId: token }]
            ] as const)
                await expect(invoke(action, body)).rejects.toMatchObject({ statusCode: 409, code: 'DASHFLOW_STORE_REQUIRED' })
        }
        expect(store.save).not.toHaveBeenCalled()
        expect(store.publish).not.toHaveBeenCalled()
    } finally {
        manager.connection.options.type = originalType
        manager.queryRunner.isTransactionActive = true
        store.backend = originalBackend
        store.lockProject = originalLock
    }
})

const nativeProjectTest = nativePg.pgSkip ? it.skip : it
nativeProjectTest.each([false, true])(
    'real PostgreSQL project save, check, status and frozen publish preserve snapshot identity: filters=%s',
    async (withFilters) => {
        const database = await nativePg.freshDatabase('zz_interactive_cli')
        const { Pool } = host('pg')
        const pool = new Pool(database.config)
        const connection = { options: { type: 'postgres' } }
        const transaction = async (work: any) => {
            const client = await pool.connect()
            try {
                await client.query('BEGIN')
                const result = await work({
                    connection,
                    queryRunner: {
                        isTransactionActive: true,
                        query: async (sql: string, params: any[]) => ({ records: (await client.query(sql, params)).rows })
                    }
                })
                await client.query('COMMIT')
                return result
            } catch (error) {
                await client.query('ROLLBACK')
                throw error
            } finally {
                client.release()
            }
        }
        try {
            nativeMod = host('../../../../harness/dashflows.mjs')
            const pgStore = host('../../../../harness/dashflows-postgres.mjs')
            nativeStore = await pgStore.openPostgresDashStore({
                dialect: 'postgres',
                query: async (sql: string, params: any[]) => (await pool.query(sql, params)).rows,
                ownsConnection: (candidate: any) => candidate === connection,
                transaction: (work: any) =>
                    transaction((m: any) =>
                        work({ query: async (sql: string, params: any[]) => (await m.queryRunner.query(sql, params)).records })
                    )
            })
            // The store is loaded outside Jest's VM, so objects it parses carry the host Object prototype.
            // The project check compares receipts with isDeepStrictEqual, which also compares prototypes,
            // so receipts are re-parsed here into this test's realm. Production loads one realm only.
            const hostLockProject = nativeStore.lockProject.bind(nativeStore)
            nativeStore.lockProject = async (...args: any[]) => {
                const locked = await hostLockProject(...args)
                return { ...locked, receipt: locked.receipt ? JSON.parse(JSON.stringify(locked.receipt)) : locked.receipt }
            }
            const pins = [
                {
                    id: 'days',
                    name: 'pq_days',
                    version: 1,
                    testedStamp: 'synthetic',
                    sql: 'SELECT region, amount FROM synthetic_days WHERE day::date >= :start AND day::date < :end AND region = :region LIMIT 100',
                    params: [
                        { name: 'start', type: 'date', default: '2026-01-01' },
                        { name: 'end', type: 'date', default: '2027-01-01' },
                        { name: 'region', type: 'text', default: 'EMEA', allowedValues: ['EMEA', 'AMER'] }
                    ],
                    testedColumns: [
                        { name: 'region', type: 'text' },
                        { name: 'amount', type: 'numeric' }
                    ]
                },
                {
                    id: 'lookup',
                    name: 'pq_lookup',
                    version: 1,
                    testedStamp: 'synthetic',
                    sql: 'SELECT region, label FROM synthetic_regions WHERE fiscal = :fiscal LIMIT 100',
                    params: [{ name: 'fiscal', type: 'int8', default: '2026' }],
                    testedColumns: [
                        { name: 'region', type: 'text' },
                        { name: 'label', type: 'text' }
                    ]
                }
            ]
            nativeRecord = {
                ...record,
                specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: pins } }] }]
            }
            const items = nativeMod.catalog(nativeRecord)
            sources.mockImplementation(async () => items)
            nativeRead = async (item: any) => {
                const pin = nativeMod.sourceFor(nativeRecord, item.key).pin
                return {
                    rows: item.key === items[0].key ? [{ region: 'EMEA', amount: '17' }] : [{ region: 'EMEA', label: 'East' }],
                    truncated: false,
                    pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash }
                }
            }
            const draft = await nativeStore.save(null, workspace, 'owner', {
                title: 'Synthetic CLI dashboard',
                harness: record.name,
                intervalSeconds: 0,
                cards: [
                    {
                        id: 'table',
                        title: 'Days',
                        kind: 'table',
                        source: items[0].key,
                        hash: items[0].hash,
                        params: {},
                        scope: 'Synthetic scope',
                        columns: ['region', 'amount', 'region_name'],
                        x: 0,
                        y: 0,
                        lookup: {
                            source: items[1].key,
                            hash: items[1].hash,
                            params: {},
                            leftKey: 'region',
                            rightKey: 'region',
                            field: 'label',
                            alias: 'region_name'
                        }
                    }
                ],
                ...(withFilters
                    ? {
                          filters: [
                              {
                                  id: 'period',
                                  label: 'Period',
                                  scope: 'dashboard',
                                  control: 'date-range',
                                  targets: [{ cardId: 'table', param: 'start', endParam: 'end' }]
                              },
                              {
                                  id: 'region',
                                  label: 'Region',
                                  scope: 'card',
                                  control: 'value',
                                  targets: [{ cardId: 'table', param: 'region' }]
                              }
                          ]
                      }
                    : {})
            })
            nativeTransaction = transaction
            const call = (action: Action, body: any = {}, checkId?: string) =>
                dashboardProject(
                    {
                        user: {
                            activeWorkspaceId: workspace,
                            apiKeyId: action === 'publish' ? 'publisher' : action === 'draft' ? 'author' : 'tester'
                        },
                        params: { id: draft.id, ...(checkId ? { checkId } : {}) },
                        body
                    } as any,
                    action
                ) as Promise<any>
            const initial = await call('state')
            const next = { ...nativeMod.publicationLayout(draft.definition), title: 'Checked synthetic dashboard', visibility: 'personal' }
            const saved = await call('draft', { ...expected(initial), definition: next })
            const checking = await call('checks', expected(saved))
            await background
            expect(await call('check', {}, checking.checkId)).toMatchObject({ status: 'passed' })
            const stored = await nativeStore.get(draft.id, workspace)
            expect(stored.snapshot.cards[0].source.effectiveConnectionFingerprint).toBe('synthetic-connection')
            expect(stored.snapshot.cards[0].source.lookup.effectiveConnectionFingerprint).toBe('synthetic-connection')
            const result = await call('publish', { ...expected(saved), checkId: checking.checkId })
            expect(result.liveChanged).toBe(true)
            const published = await nativeStore.published(draft.id, workspace)
            expect(published.snapshot).toEqual(stored.snapshot)
            expect(published.definition.filters).toBeUndefined()
            expect(published.publicationId).toBeUndefined()
            // Publication consumes the prior check under the existing CLI contract.
            expect(await call('check', {}, checking.checkId)).toMatchObject({ status: 'stale', code: 'DASHFLOW_STALE_CHECK' })
            expect(nativeMod.publicationLayout((await nativeStore.get(draft.id, workspace)).definition).filters).toEqual(
                withFilters ? draft.definition.filters : undefined
            )
        } finally {
            nativeStore = nativeMod = nativeRecord = nativeTransaction = nativeRead = undefined
            sources.mockImplementation(async () => [catalogSource])
            await pool.end()
            await database.drop()
        }
    }
)

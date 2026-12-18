import path from 'node:path'
import { spawnSync } from 'node:child_process'
const claim: {
    token: string
    revision: number
    owner: string
    definition: { harness: string; visibility?: string; cards?: { source: string }[] }
} = { token: 'lease', revision: 1, owner: 'owner', definition: { harness: 'synthetic-contract' } }
const store = {
    assertActive: jest.fn(),
    heartbeat: jest.fn(() => true),
    cancel: jest.fn(),
    status: jest.fn(() => ({ refreshProgress: undefined })),
    progress: jest.fn(),
    queryCache: jest.fn(() => ({ get: jest.fn(), put: jest.fn() })),
    claim: jest.fn(() => claim),
    settle: jest.fn((..._args: unknown[]) => ({ snapshot: { id: 'new' } })),
    due: jest.fn(() => [])
}
const execute = jest.fn(async () => 'typed-source-result')
const queryName = (slug: string) => ['pq', slug].join('_')
const materialize = jest.fn(async (_definition, _record, invoke, _cache, _preferCache, progress) => {
    progress({ phase: 'views', completed: 12, total: 20, active: [] })
    await invoke({ specialist: 'analyst', name: queryName('test'), bindingIndex: 2 }, { month: '2026-10-01' })
    return { id: 'new' }
})
const access = jest.fn(async (..._args: unknown[]) => ({ owner: false, permissions: ['chatflows:update'] }))
const credentialRows = {
    stamp: async (ids: string[]) =>
        ids
            .map((id) => `${id}@t1`)
            .sort()
            .join(','),
    readable: async (_id?: string, _workspaceId?: string) => true
}
const draining = jest.fn(() => false)
const track = jest.fn((run: Promise<unknown>) => run)
const drainStart = jest.fn()
class DashFlowError extends Error {
    status = 422
}
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: jest.fn(async () => ({ name: 'synthetic-contract', workspaceId: 'team-a', chatflowId: 'harness-canvas-1' })) },
    contextFor: jest.fn(async () => ({ flowOptions: { workspaceId: 'team-a' } })),
    loadHarness: async (name: string) =>
        name === './dashflows.mjs'
            ? { dashStore: () => store, materializeCached: materialize, DashFlowError }
            : name === 'credential-store.mjs'
            ? {
                  credentialStampAsync: (ids: string[]) => credentialRows.stamp(ids),
                  credentialReadableAsync: (id: string, workspaceId: string) => credentialRows.readable(id, workspaceId)
              }
            : { executeSpecialistTool: execute }
}))
jest.mock('../../identity/rbac', () => ({ resolveTeamAccess: (...args: unknown[]) => access(...args) }))
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn() } }))
jest.mock('../../settings/runs', () => ({
    isDraining: () => draining(),
    isShuttingDown: () => false,
    trackBackgroundRun: (run: Promise<unknown>) => track(run),
    onDrainStart: (...args: unknown[]) => drainStart(...args)
}))
import { refreshDashboard, sourceChanged, startDashboardRefresh, startDashflowScheduler, tickDashflows } from '.'

const previousDashFlows = process.env.CUTTLELY_DASH_FLOWS
beforeEach(() => {
    jest.clearAllMocks()
    process.env.CUTTLELY_DASH_FLOWS = 'true'
    store.due.mockReturnValue([])
    draining.mockReturnValue(false)
    access.mockResolvedValue({ owner: false, permissions: ['chatflows:update'] })
    credentialRows.stamp = async (ids: string[]) =>
        ids
            .map((id) => `${id}@t1`)
            .sort()
            .join(',')
    credentialRows.readable = async () => true
})
afterAll(() => {
    if (previousDashFlows === undefined) delete process.env.CUTTLELY_DASH_FLOWS
    else process.env.CUTTLELY_DASH_FLOWS = previousDashFlows
})
it('routes a refresh through the exact harness specialist binding and preserves the workspace context', async () => {
    await refreshDashboard('dashboard', 'team-a')
    expect(store.progress).toHaveBeenCalledWith('dashboard', 'team-a', claim, { phase: 'views', completed: 12, total: 20, active: [] })
    expect(execute).toHaveBeenCalledWith(
        'synthetic-contract',
        'analyst',
        queryName('test'),
        { month: '2026-10-01' },
        {
            harness: { name: 'synthetic-contract', workspaceId: 'team-a', chatflowId: 'harness-canvas-1' },
            bindingIndex: 2,
            flowOptions: { workspaceId: 'team-a' },
            beforeCall: expect.any(Function),
            beforeRetry: expect.any(Function),
            assertCall: expect.any(Function)
        }
    )
    expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, { id: 'new' }, null)
})
it('keeps last-good data on failure without exposing raw source errors', async () => {
    materialize.mockRejectedValueOnce(new Error('private source detail'))
    await expect(refreshDashboard('dashboard', 'team-a')).rejects.toThrow('Check source availability')
    expect(store.settle.mock.calls[0][3]).toBeNull()
    expect(store.settle.mock.calls[0][4]).not.toContain('private source detail')
})
it('runs a scheduled refresh as the owner when the due row also names a last editor', async () => {
    store.due.mockReturnValueOnce([{ id: 'dashboard', workspace: 'team-a', owner: 'creator-1', lastEditor: 'editor-2' }] as never[])
    await tickDashflows()
    expect(access).toHaveBeenCalledTimes(3)
    expect(access).toHaveBeenCalledWith('creator-1', 'team-a')
    expect(track).toHaveBeenCalledTimes(1)
})
it('discards a refresh when the owner loses access before settle and denies a later read', async () => {
    const { authorizeDashboard } = await import('./policy')
    access.mockReset()
    access.mockResolvedValueOnce({ owner: false, permissions: ['chatflows:update'] })
    access.mockResolvedValueOnce({ owner: false, permissions: [] })
    const kept = { id: 'kept', refreshedAt: '2026-01-01T00:00:00.000Z' }
    store.settle.mockImplementation((...args: unknown[]) => ({
        snapshot: (args[3] as { id: string } | null) || kept
    }))
    const result = await refreshDashboard('dashboard', 'team-a')
    expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
    expect(result.snapshot).toEqual(kept)
    access.mockResolvedValue({ owner: false, permissions: [] })
    await expect(
        authorizeDashboard({ id: 'owner', workspaceId: 'team-a' }, { workspace: 'team-a', owner: 'owner', visibility: 'team' }, 'view')
    ).resolves.toMatchObject({ allowed: false, status: 403 })
    await expect(
        authorizeDashboard({ id: 'owner', workspaceId: 'team-a' }, { workspace: 'team-a', owner: 'owner', visibility: 'personal' }, 'view')
    ).resolves.toMatchObject({ allowed: false, status: 404 })
})
it('authorizes the owner again after the scheduled claim so a revocation cannot start source work', async () => {
    store.due.mockReturnValueOnce([{ id: 'dashboard', workspace: 'team-a', owner: 'owner' }] as never[])
    access.mockResolvedValueOnce({ owner: false, permissions: ['chatflows:update'] })
    access.mockResolvedValueOnce({ owner: false, permissions: [] })
    await tickDashflows()
    expect(store.claim).toHaveBeenCalledWith('dashboard', 'team-a')
    expect(execute).not.toHaveBeenCalled()
    expect(materialize).not.toHaveBeenCalled()
    expect(store.settle.mock.calls[0][3]).toBeNull()
    expect(store.settle.mock.calls[0][4]).toContain('current team access')
})
it('rechecks the owner before a scheduled refresh and skips revoked update access', async () => {
    store.due.mockReturnValueOnce([{ id: 'dashboard', workspace: 'team-a', owner: 'owner' }] as never[])
    access.mockResolvedValue({ owner: false, permissions: ['dashflows:view'] })
    await tickDashflows()
    expect(access).toHaveBeenCalledWith('owner', 'team-a')
    expect(execute).not.toHaveBeenCalled()
    expect(store.settle.mock.calls[0][4]).toContain('current team access')
})
it('runs the claimed refresh when access is denied before the claim and allowed after it', async () => {
    store.due.mockReturnValueOnce([{ id: 'dashboard', workspace: 'team-a', owner: 'former', visibility: 'team' }] as never[])
    store.claim.mockReturnValueOnce({
        ...claim,
        owner: 'owner',
        definition: { harness: 'synthetic-contract', visibility: 'team' }
    })
    access.mockImplementation(async (userId: unknown) =>
        userId === 'former' ? { owner: false, permissions: [] } : { owner: false, permissions: ['chatflows:update'] }
    )
    await tickDashflows()
    expect(store.claim).toHaveBeenCalledWith('dashboard', 'team-a')
    expect(access).toHaveBeenCalledWith('former', 'team-a')
    expect(access).toHaveBeenCalledWith('owner', 'team-a')
    expect(execute).toHaveBeenCalled()
    expect(store.settle.mock.calls.some((call) => String(call[4] || '').includes('current team access'))).toBe(false)
})
it('does not start scheduled work while draining', async () => {
    draining.mockReturnValue(true)
    await tickDashflows()
    expect(store.due).not.toHaveBeenCalled()
})
it('rechecks draining after scheduled owner access and leaves the refresh due', async () => {
    store.due.mockReturnValueOnce([{ id: 'dashboard', workspace: 'team-a', owner: 'owner' }] as never[])
    access.mockImplementationOnce(async () => {
        draining.mockReturnValue(true)
        return { owner: false, permissions: ['chatflows:update'] }
    })
    await tickDashflows()
    expect(store.claim).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalled()
})
it('rechecks draining after a manual claim before starting a background refresh', async () => {
    store.claim.mockImplementationOnce(() => {
        draining.mockReturnValue(true)
        return claim
    })
    await expect(startDashboardRefresh('dashboard', 'team-a')).rejects.toMatchObject({ statusCode: 503 })
    expect(store.cancel).toHaveBeenCalledWith('dashboard', 'team-a', claim.token)
    expect(track).not.toHaveBeenCalled()
    expect(materialize).not.toHaveBeenCalled()
})
it('does no scheduled work while Dashflows is off', async () => {
    process.env.CUTTLELY_DASH_FLOWS = '0'
    await tickDashflows()
    expect(store.due).not.toHaveBeenCalled()
    startDashflowScheduler(null)
    expect(drainStart).not.toHaveBeenCalled()
})
it('refuses a manual refresh while draining without claiming or starting work', async () => {
    draining.mockReturnValue(true)
    await expect(startDashboardRefresh('dashboard', 'team-a')).rejects.toMatchObject({
        statusCode: 503,
        message: 'Cuttlely is restarting. Try again in a minute.'
    })
    expect(store.claim).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalled()
    expect(materialize).not.toHaveBeenCalled()
})
it('claims a manual refresh and returns before materialization settles', async () => {
    let finish!: (value: { id: string }) => void
    materialize.mockImplementationOnce(() => new Promise<{ id: string }>((resolve) => (finish = resolve)))
    await expect(startDashboardRefresh('dashboard', 'team-a')).resolves.toEqual({ id: 'dashboard', refreshing: true })
    expect(store.claim).toHaveBeenCalledWith('dashboard', 'team-a')
    expect(track).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setImmediate(resolve))
    expect(store.settle).not.toHaveBeenCalled()
    finish({ id: 'later' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, { id: 'later' }, null)
})
it('invalidates its own refresh when a drain begins without cancelling another worker', async () => {
    let release: (value: any) => void = () => {}
    materialize.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve
            })
    )
    const running = refreshDashboard('dashboard', 'team-a')
    await new Promise((resolve) => setImmediate(resolve))
    const listener = drainStart.mock.calls[0][0] as () => void
    listener()
    expect(store.cancel).toHaveBeenCalledWith('dashboard', 'team-a', claim.token, 'interrupted')
    release({ id: 'late' })
    await running
})

it('keeps heartbeats running through a transient write failure and a query longer than the lease', async () => {
    jest.useFakeTimers()
    let release!: (value: any) => void
    materialize.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve
            })
    )
    store.heartbeat.mockImplementationOnce(() => {
        throw new Error('temporary database lock')
    })
    try {
        const running = refreshDashboard('dashboard', 'team-a')
        await jest.advanceTimersByTimeAsync(120000)
        expect(store.heartbeat).toHaveBeenCalledTimes(8)
        expect(store.settle).not.toHaveBeenCalled()
        release({ id: 'complete' })
        await running
        expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, { id: 'complete' }, null)
        await jest.advanceTimersByTimeAsync(15000)
        expect(store.heartbeat).toHaveBeenCalledTimes(8)
    } finally {
        jest.useRealTimers()
    }
})
it('passes the interrupted generation boundary to validated cache recovery', async () => {
    const resumed = { ...claim, resumeSince: '2026-11-06T12:00:00.000Z' }
    await refreshDashboard('dashboard', 'team-a', {
        store,
        claim: resumed,
        mod: { materializeCached: materialize, DashFlowError }
    })
    expect((materialize.mock.calls[0] as unknown[])[6]).toBe(resumed.resumeSince)
})

it('never executes a newer dashboard definition than the one admitted by an access key', async () => {
    // The guard checked revision 1; an editor saved a new Harness before the service claimed revision 2.
    store.claim.mockReturnValueOnce({ ...claim, revision: 2, definition: { harness: 'ungranted' } })
    await expect(startDashboardRefresh('dashboard', 'team-a', false, 1)).rejects.toMatchObject({ statusCode: 409 })
    expect(execute).not.toHaveBeenCalled()
    expect(materialize).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalled()
    expect(store.cancel).toHaveBeenCalledWith('dashboard', 'team-a', 'lease')
})

it('never executes a same-name Harness canvas that differs from the one admitted by an access key', async () => {
    const harnesses = jest.requireMock('../harnesses').default
    harnesses.getHarness.mockResolvedValueOnce({
        name: 'synthetic-contract',
        workspaceId: 'team-a',
        chatflowId: 'replacement-canvas'
    })
    await expect(startDashboardRefresh('dashboard', 'team-a', false, 1, 'harness-canvas-1')).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringContaining('Harness changed')
    })
    expect(execute).not.toHaveBeenCalled()
    expect(materialize).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalled()
    expect(store.cancel).toHaveBeenCalledWith('dashboard', 'team-a', 'lease')
})

it('materializes the pinned Harness canvas even if the name remaps before refresh runs', async () => {
    const harnesses = jest.requireMock('../harnesses').default
    const pinned = { name: 'synthetic-contract', workspaceId: 'team-a', chatflowId: 'harness-canvas-1' }
    const replacement = { name: 'synthetic-contract', workspaceId: 'team-a', chatflowId: 'replacement-canvas' }
    // First call: startDashboardRefresh pin check. Later calls would see the replacement if consulted.
    harnesses.getHarness.mockResolvedValueOnce(pinned).mockResolvedValue(replacement)
    await expect(startDashboardRefresh('dashboard', 'team-a', false, 1, 'harness-canvas-1')).resolves.toEqual({
        id: 'dashboard',
        refreshing: true
    })
    expect(track).toHaveBeenCalledTimes(1)
    await track.mock.results[0].value
    expect(materialize).toHaveBeenCalled()
    expect(materialize.mock.calls[0][1]).toEqual(pinned)
    expect(execute).toHaveBeenCalled()
    // Execution keeps the pinned canvas. Settlement reloads the current harness and discards a changed identity.
    expect(harnesses.getHarness).toHaveBeenCalledTimes(2)
    expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
})
it('discards an upload refresh when the private dataset changes or disappears before settle', async () => {
    const datasets = jest.requireActual('./datasets') as { openUpload: (...args: unknown[]) => Promise<unknown> }
    const spy = jest.spyOn(datasets, 'openUpload')
    const claimUpload = { owner: 'owner', definition: { harness: 'upload:11111111-1111-4111-8111-111111111111' } }
    spy.mockResolvedValueOnce({ item: { hash: 'first' } })
    await expect(sourceChanged('team-a', claimUpload, null, 'first')).resolves.toBe(false)
    spy.mockResolvedValueOnce({ item: { hash: 'second' } })
    await expect(sourceChanged('team-a', claimUpload, null, 'first')).resolves.toBe(true)
    spy.mockRejectedValueOnce(new Error('missing'))
    await expect(sourceChanged('team-a', claimUpload, null, 'first')).resolves.toBe(true)
    spy.mockRestore()
})
const ordinaryPin = {
    id: 'sample-pin',
    name: 'pq_monthly',
    version: 1,
    hash: 'pin-hash',
    statementHash: 'statement-hash',
    sql: 'SELECT region FROM demo',
    testedStamp: 'stamp'
}
const ordinaryClaim = {
    ...claim,
    definition: { harness: 'synthetic-contract', cards: [{ source: 'analyst:0:sample-pin', lookup: { source: 'analyst:0:sample-pin' } }] }
}
function ordinaryCanvas(pin: typeof ordinaryPin, binding: Record<string, unknown> = {}) {
    return {
        name: 'synthetic-contract',
        workspaceId: 'team-a',
        chatflowId: 'harness-canvas-1',
        specialists: [
            {
                name: 'analyst',
                modules: [
                    {
                        nodeName: 'postgreSQLMCP',
                        nodeId: 'node-1',
                        credential: 'cred-a',
                        inputs: { pinnedQueries: [pin], analystRelations: ['public.demo'] },
                        ...binding
                    }
                ]
            }
        ]
    }
}
function restoreHarness() {
    const harnesses = jest.requireMock('../harnesses').default
    harnesses.getHarness.mockReset()
    harnesses.getHarness.mockImplementation(async () => ({
        name: 'synthetic-contract',
        workspaceId: 'team-a',
        chatflowId: 'harness-canvas-1'
    }))
}

it('discards a same-canvas refresh when an ordinary pin or its credential changes before settle', async () => {
    const harnesses = jest.requireMock('../harnesses').default
    const pinned = ordinaryCanvas(ordinaryPin)
    const saved = claim.definition
    claim.definition = ordinaryClaim.definition
    try {
        harnesses.getHarness
            .mockResolvedValueOnce(pinned)
            .mockResolvedValue(ordinaryCanvas({ ...ordinaryPin, sql: 'SELECT other FROM demo', statementHash: 'next' }))
        await refreshDashboard('dashboard', 'team-a')
        expect(materialize.mock.calls[0][1]).toEqual(pinned)
        expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
        store.settle.mockClear()
        materialize.mockClear()
        harnesses.getHarness.mockResolvedValueOnce(pinned).mockResolvedValue(ordinaryCanvas(ordinaryPin, { credential: 'cred-b' }))
        await refreshDashboard('dashboard', 'team-a')
        expect(materialize.mock.calls[0][1]).toEqual(pinned)
        expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
        store.settle.mockClear()
        materialize.mockClear()
        harnesses.getHarness
            .mockResolvedValueOnce(pinned)
            .mockResolvedValue(ordinaryCanvas(ordinaryPin, { nodeData: { credential: 'cred-b' } }))
        await refreshDashboard('dashboard', 'team-a')
        expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
        store.settle.mockClear()
        harnesses.getHarness.mockResolvedValue(pinned)
        await expect(sourceChanged('team-a', ordinaryClaim, pinned)).resolves.toBe(false)
        harnesses.getHarness.mockRejectedValueOnce(new Error('harness unreadable'))
        await expect(sourceChanged('team-a', ordinaryClaim, pinned)).resolves.toBe(true)
    } finally {
        claim.definition = saved
        restoreHarness()
    }
})
it.each(['ordinary', 'dataset'])(
    'keeps the previous snapshot when an %s source credential rotates, is edited, or disappears',
    async (kind) => {
        const harnesses = jest.requireMock('../harnesses').default
        const dataset = kind === 'dataset'
        const sourcePin = dataset ? { ...ordinaryPin, id: 'ds_abc_v1' } : ordinaryPin
        const pinned = dataset
            ? {
                  ...ordinaryCanvas(sourcePin),
                  specialists: [
                      {
                          name: 'dataset_ds_abc_v1',
                          dashboardDataset: true,
                          modules: [
                              {
                                  nodeName: 'postgreSQLMCP',
                                  nodeId: 'node-1',
                                  credential: 'cred-a',
                                  inputs: { pinnedQueries: [sourcePin] }
                              }
                          ]
                      }
                  ]
              }
            : ordinaryCanvas(ordinaryPin)
        const saved = claim.definition
        claim.definition = {
            harness: 'synthetic-contract',
            cards: [{ source: dataset ? 'dataset_ds_abc_v1:0:ds_abc_v1' : 'analyst:0:sample-pin' }]
        }
        const kept = { id: 'kept', refreshedAt: '2026-01-01T00:00:00.000Z' }
        store.settle.mockImplementation((...args: unknown[]) => ({ snapshot: (args[3] as { id: string } | null) || kept }))
        const phases = [
            ['2026-02-02T00:00:00.000Z', 'rotate'],
            ['2026-03-03T00:00:00.000Z', 'edit'],
            ['missing', 'delete']
        ] as const
        try {
            harnesses.getHarness.mockResolvedValue(pinned)
            for (const [mark] of phases) {
                let reads = 0
                credentialRows.stamp = async (ids: string[]) => {
                    reads += 1
                    const stamp = reads > 2 ? mark : '2026-01-01T00:00:00.000Z'
                    return ids
                        .map((id) => `${id}@${stamp}`)
                        .sort()
                        .join(',')
                }
                store.settle.mockClear()
                materialize.mockClear()
                const result = await refreshDashboard('dashboard', 'team-a')
                expect(materialize).toHaveBeenCalled()
                expect(result.snapshot).toEqual(kept)
                expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
            }
        } finally {
            claim.definition = saved
            store.settle.mockImplementation((..._args: unknown[]) => ({ snapshot: { id: 'new' } }))
            restoreHarness()
        }
    }
)
it('discards a settled refresh when the harness is orphaned after execution starts', async () => {
    const harnesses = jest.requireMock('../harnesses').default
    const pinned = { name: 'synthetic-contract', workspaceId: 'team-a', chatflowId: 'harness-canvas-1' }
    harnesses.getHarness.mockResolvedValueOnce(pinned).mockResolvedValue({ ...pinned, orphaned: true })
    await refreshDashboard('dashboard', 'team-a')
    expect(materialize.mock.calls[0][1]).toEqual(pinned)
    expect(store.settle).toHaveBeenCalledWith('dashboard', 'team-a', claim, null, expect.stringContaining('Last good snapshot'))
})

// Runs the refresh against the real tool bridge in a child Node process (see index.cancel-bridge.child.mjs), once per
// store: switch off (SQLite store, synchronous check behind an async method) and switch on (application-database store,
// awaited query).
const credentialRefresh = (mode: string) => {
    const child = path.join(__dirname, 'index.credential-refresh.child.mjs')
    const result = spawnSync(process.execPath, [child, mode], { encoding: 'utf8', env: process.env })
    if (result.status !== 0) throw new Error(`child exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
    return JSON.parse(result.stdout.trim().split('\n').pop() as string)
}
it.each(['sqlite', 'postgres'])(
    'keeps the saved snapshot and its refresh time when a credential rotates or disappears, %s store',
    (mode) => {
        const outcome = credentialRefresh(mode)
        if (outcome.skipped) {
            if (process.env.CUTTLELY_TEST_PG_REQUIRED === '1') throw new Error(outcome.reason)
            return
        }
        for (const name of ['rotate', 'delete'] as const) {
            expect(outcome[name].snapshotId).toBe('kept')
            expect(outcome[name].refreshedAt).toBe('2026-01-01T00:00:00.000Z')
        }
    }
)

const refreshThroughBridge = (mode: string, scenario: string) => {
    const child = path.join(__dirname, 'index.cancel-bridge.child.mjs')
    const result = spawnSync(process.execPath, [child, mode, scenario], { encoding: 'utf8', env: process.env })
    if (result.status !== 0) throw new Error(`child exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
    const outcome = JSON.parse(result.stdout.trim().split('\n').pop() as string)
    expect(outcome.mode).toBe(mode)
    expect(outcome.scenario).toBe(scenario)
    return outcome
}
// The cancel lands while the bridge is preparing the source node.
it.each(['sqlite', 'postgres'])('starts no source when the refresh is cancelled while a tool call is being prepared, %s store', (mode) => {
    const outcome = refreshThroughBridge(mode, 'prepare')
    expect(outcome.statusCode).toBe(409)
    // The store check saw the cancel; the question is only whether it came before the source started.
    expect(outcome.refusals).toBeGreaterThan(0)
    expect(outcome.sourceStarts).toBe(0)
    expect(outcome.settledSnapshot).toBeNull()
})

// The tool's first attempt fails schema validation and the bridge retries it with the next argument shape. A cancel
// that lands during the first attempt is seen by the awaited store check before the retry, so the source starts once.
it.each(['sqlite', 'postgres'])(
    'starts no retry of a tool call when the refresh is cancelled during its first attempt, %s store',
    (mode) => {
        const outcome = refreshThroughBridge(mode, 'retry-cancel')
        expect(outcome.statusCode).toBe(409)
        expect(outcome.refusals).toBeGreaterThan(0)
        expect(outcome.sourceStarts).toBe(1)
        expect(outcome.cachePuts).toBe(0)
        expect(outcome.settledSnapshot).toBeNull()
    }
)

it.each(['sqlite', 'postgres'])('retries a tool call with the next argument shape when the refresh is not cancelled, %s store', (mode) => {
    const outcome = refreshThroughBridge(mode, 'retry')
    expect(outcome.resolved).toBe(true)
    expect(outcome.refusals).toBe(0)
    expect(outcome.sourceStarts).toBe(2)
    expect(outcome.beforeRetryCalls).toBe(1)
    expect(outcome.cachePuts).toBe(1)
    expect(outcome.settledSnapshot).toEqual({ id: 'new' })
})

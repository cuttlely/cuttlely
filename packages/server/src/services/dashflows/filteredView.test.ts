import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
    filteredView as runFilteredView,
    resolveEffectiveParams,
    admitRawResult,
    sourceExecutionKey,
    subscribeSource,
    saveFilterDefaults
} from './filteredView'
import { Semaphore } from './queryPreviews'

const host = Object.getPrototypeOf(process.getBuiltinModule('module')).createRequire(__filename)
const filteredView: (...args: Parameters<typeof runFilteredView>) => Promise<any> = runFilteredView
const dash = host('../../../../harness/dashflows.mjs')
const query = host('../../../../harness/runtime/pinned-query.mjs')
let store: any, record: any, draft: any, publication: any, pin: any, directory: string
let connections: Map<string, string>, bindings: Map<string, string>, missing: Set<string>
const access = jest.fn<any, any>(),
    reader = jest.fn<any, any>(),
    save = jest.fn<any, any>()
const resolution = jest.fn<any, any>()
const drain = jest.fn(() => false)
jest.mock('../harnesses', () => ({
    loadHarness: async (name: string) => host(path.resolve(__dirname, '../../../../harness', name)),
    __esModule: true,
    default: {}
}))
jest.mock('./index', () => ({
    runtime: async () => ({ ...dash, dashStore: () => store }),
    ownerMayRunSources: (value: any) => jest.requireActual('./index').ownerMayRunSources(value),
    saveDashboardDefinition: (...args: any[]) => save(...args)
}))
jest.mock('./sourceResolution', () => ({ resolveCardSources: (...args: any[]) => resolution(...args) }))
jest.mock('./discovery', () => ({ dashboardReader: () => reader }))
jest.mock('../../identity/rbac', () => ({ resolveTeamAccess: (...args: any[]) => access(...args) }))
jest.mock('../../settings/runs', () => ({ isDraining: () => drain(), isShuttingDown: () => false }))
jest.mock('../../utils/logger', () => ({ default: { warn: jest.fn() } }))

const request = (body: any = {}, actor = 'reader') =>
    ({
        params: { id: draft.id },
        user: { id: actor },
        body: {
            publication: publication.publicationId,
            snapshot: publication.snapshot.id,
            generation: 1,
            selections: { region: 'EMEA' },
            ...body
        }
    } as any)
const raw = (item: any, params: any) => {
    const current = dash.sourceFor(record, item.key).pin
    const region = params.region ?? 'ALL'
    return {
        rows: (current.id === 'lookup'
            ? [
                  { region: 'EMEA', label: 'East' },
                  { region: 'APAC', label: 'Pacific' }
              ]
            : [
                  { region: 'EMEA', amount: '10' },
                  { region: 'APAC', amount: '20' }
              ]
        ).filter((r) => region === 'ALL' || region === r.region),
        truncated: false,
        pinned: { id: current.id, name: current.name, version: current.version, hash: item.hash }
    }
}
async function publish(audience?: any, freshnessSeconds = 300) {
    publication = await store.publish(draft.id, 'team', draft.revision, false, {
        interactive: { filters: draft.definition.filters.map((f: any) => f.id), freshnessSeconds },
        filterDescriptors: dash.resolveFilterDescriptors(
            draft.definition,
            draft.definition.filters.map((f: any) => f.id),
            dash.catalog(record)
        ),
        expectedSnapshot: draft.snapshot.id,
        ...(audience ? { audience } : {})
    })
}
async function seed(definition: any, audience?: any) {
    if (draft) await store.close()
    store = dash.openSqliteDashStore(path.join(directory, `${Math.random()}.sqlite`))
    draft = await store.save(null, 'team', 'publisher', definition)
    const claim = await store.claim(draft.id, 'team')
    const snapshot = await dash.materialize(
        draft.definition,
        record,
        async (item: any, params: any) => raw(item, params),
        undefined,
        undefined,
        { sourceConnection: () => 'connection-A' }
    )
    draft = await store.settle(draft.id, 'team', claim, snapshot, null)
    await publish(audience)
}
beforeEach(async () => {
    jest.clearAllMocks()
    draft = undefined
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'interactive-dashflow-'))
    pin = {
        id: 'regional',
        name: 'pq_regional',
        version: 1,
        testedStamp: 'synthetic',
        sql: 'SELECT region, amount FROM synthetic_totals WHERE region = :region AND month = :month LIMIT 100',
        params: [
            { name: 'region', type: 'text', default: 'ALL', allowedValues: ['ALL', 'EMEA', 'APAC'] },
            { name: 'month', type: 'date', default: '2026-01-01' }
        ],
        testedColumns: [
            { name: 'region', type: 'text' },
            { name: 'amount', type: 'numeric' }
        ]
    }
    record = {
        name: 'synthetic',
        chatflowId: 'canvas',
        specialists: [{ name: 'analyst', modules: [{ nodeName: 'postgreSQLMCP', inputs: { pinnedQueries: [pin] } }] }]
    }
    const item = dash.catalog(record)[0]
    const card = {
        id: 'a',
        title: 'Regional amounts',
        kind: 'table',
        source: item.key,
        hash: item.hash,
        params: {},
        scope: 'Saved query · Regional amounts · month = 2026-01-01',
        columns: ['region', 'amount'],
        x: 0,
        y: 0
    }
    connections = new Map([['analyst:0', 'connection-A']])
    bindings = new Map([['analyst:0', 'binding-A']])
    missing = new Set()
    resolution.mockImplementation(async () => ({
        kind: 'harness',
        record,
        items: dash.catalog(record).filter((i: any) => !missing.has(i.key)),
        connectionFingerprints: connections,
        bindingFingerprints: bindings
    }))
    reader.mockImplementation(async (item: any, params: any) => raw(item, params))
    access.mockResolvedValue({ owner: true, permissions: null })
    drain.mockReturnValue(false)
    await seed({
        title: 'Synthetic dashboard',
        harness: record.name,
        intervalSeconds: 0,
        cards: [
            card,
            {
                ...card,
                id: 'b',
                title: 'Total',
                kind: 'metric',
                columns: undefined,
                aggregateSql: 'SELECT SUM(amount) AS total FROM source',
                valueField: 'total'
            }
        ],
        filters: [
            {
                id: 'region',
                label: 'Region',
                scope: 'dashboard',
                control: 'value',
                targets: [
                    { cardId: 'a', param: 'region' },
                    { cardId: 'b', param: 'region' }
                ]
            },
            { id: 'local', label: 'Card region', scope: 'card', control: 'value', targets: [{ cardId: 'a', param: 'region' }] }
        ]
    })
})
afterEach(async () => {
    await store?.close()
    fs.rmSync(directory, { recursive: true, force: true })
})

it('deduplicates raw sources, materializes each card independently, and writes no dashboard state', async () => {
    const before = JSON.stringify(await store.get(draft.id, 'team'))
    const first = await filteredView(request(), 'team')
    expect(first.cards.map((c: any) => c.status)).toEqual(['ok', 'ok'])
    expect(first.cards[0].result.rows).toEqual([{ region: 'EMEA', amount: '10' }])
    expect(first.cards[1].result.rows).toEqual([{ total: '10' }])
    expect(reader).toHaveBeenCalledTimes(1)
    const second = await filteredView(request(), 'team')
    expect(second.cards.every((c: any) => c.cached)).toBe(true)
    expect(second.cards[1].result.rows).toEqual([{ total: '10' }])
    expect(reader).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(await store.get(draft.id, 'team'))).toBe(before)
    expect(first.cards[0].result.source.scope).toContain('Region: EMEA')
    expect(first.cards[0].result.source.scope).not.toContain('month =')
})

it('keeps explicit card overrides equal to the default, and following is absence only', async () => {
    const response = await filteredView(request({ cardOverrides: { a: { region: 'ALL' } } }), 'team')
    expect(response.cards[0].result.rows).toHaveLength(2)
    expect(response.cards[1].result.rows).toHaveLength(1)
    expect(response.cards[0].effective.every((e: any) => e.origin === 'card')).toBe(true)
    const following = await filteredView(request(), 'team')
    expect(following.cards[0].result.rows).toHaveLength(1)
    expect(following.cards[0].effective.every((e: any) => e.origin === 'dashboard')).toBe(true)
})

it.each([
    { selections: { local: 'ALL' } },
    { selections: { unknown: 'ALL' } },
    { selections: { region: 'OTHER' } },
    { cardOverrides: { unknown: { region: 'ALL' } } },
    { cardOverrides: { a: { month: '2026-01-01' } } },
    { cardOverrides: { a: { region: null } } }
])('rejects unpermitted values before cache access and execution: %j', async (body) => {
    const cache = jest.spyOn(store, 'viewCache')
    await expect(filteredView(request(body), 'team')).rejects.toMatchObject({ statusCode: 422 })
    expect(reader).not.toHaveBeenCalled()
    expect(cache).not.toHaveBeenCalled()
})

it('admission rechecks owner authority even with a warm cache and a frozen snapshot remains readable', async () => {
    await filteredView(request(), 'team')
    for (const permissions of [[], null, ['credentials:view']]) {
        access.mockResolvedValue({ owner: false, permissions })
        await expect(filteredView(request(), 'team')).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(reader).toHaveBeenCalledTimes(1)
    expect((await store.published(draft.id, 'team')).snapshot.id).toBe(publication.snapshot.id)
    for (const permissions of [['dashflows:design'], ['chatflows:update']]) {
        access.mockResolvedValue({ owner: false, permissions })
        expect((await filteredView(request(), 'team')).cards[0].status).toBe('ok')
    }
})

it('named readers get parameter-free effective scopes and independent audience cache identities', async () => {
    await publish({ readers: [{ userId: 'reader' }] })
    const initial = dash.readerPublication(await store.published(draft.id, 'team'), 'reader')
    expect(initial.definition.filters).toBeUndefined()
    expect(initial.definition.cards[0].params).toEqual({})
    expect(initial.snapshot.cards[0].source.scope).toBe('Saved query · Regional amounts')
    const response = await filteredView(request(), 'team')
    expect(response.cards[0].result.source.params).toEqual({})
    expect(JSON.stringify(response)).not.toContain('2026-01-01')
    await expect(filteredView(request({}, 'outsider'), 'team')).rejects.toMatchObject({ statusCode: 403 })
})

it('field-scoped readers get their own rows and each card projects its own columns', async () => {
    const definition = structuredClone(draft.definition)
    definition.cards = definition.cards.map((c: any) => ({
        ...definition.cards[0],
        id: c.id,
        columns: c.id === 'a' ? ['amount'] : ['region']
    }))
    await seed(definition, {
        field: 'region',
        readers: [
            { userId: 'reader', values: ['EMEA'] },
            { userId: 'other', values: ['APAC'] }
        ]
    })
    const response = await filteredView(request({ selections: { region: 'ALL' } }), 'team')
    expect(response.cards[0].result.rows).toEqual([{ amount: '10' }])
    expect(response.cards[1].result.rows).toEqual([{ region: 'EMEA' }])
    const second = await filteredView(request({ selections: { region: 'ALL' } }, 'other'), 'team')
    expect(second.cards[0].result.rows).toEqual([{ amount: '20' }])
    expect(reader).toHaveBeenCalledTimes(2)
    reader.mockResolvedValueOnce({ ...raw(dash.catalog(record)[0], { region: 'ALL' }), rows: [{ amount: '4' }] })
    expect((await filteredView(request({ refresh: true }), 'team')).cards.every((c: any) => c.status === 'unavailable')).toBe(true)
})

it('cache and in-flight identities include full pin, connection, binding and authorized scope', async () => {
    await filteredView(request(), 'team')
    pin.sql = pin.sql.replace('SELECT ', 'SELECT  ')
    pin.version = 2
    expect(dash.catalog(record)[0].hash).toBe(draft.definition.cards[0].hash)
    await filteredView(request(), 'team')
    expect(reader).toHaveBeenCalledTimes(2)
    pin.name = 'pq_current'
    await filteredView(request(), 'team')
    expect(reader).toHaveBeenCalledTimes(3)
    connections.set('analyst:0', 'connection-B')
    await filteredView(request(), 'team')
    expect(reader).toHaveBeenCalledTimes(4)
    bindings.set('analyst:0', 'binding-B')
    await filteredView(request(), 'team')
    expect(reader).toHaveBeenCalledTimes(5)
    missing.add(dash.catalog(record)[0].key)
    const unavailable = await filteredView(request(), 'team')
    expect(unavailable.cards.every((c: any) => c.status === 'unavailable')).toBe(true)
    expect(reader).toHaveBeenCalledTimes(5)
    missing.clear()
    connections.clear()
    expect((await filteredView(request(), 'team')).cards.every((c: any) => c.status === 'unavailable')).toBe(true)
    expect(reader).toHaveBeenCalledTimes(5)
})

it('a same-snapshot republish fences admission, asynchronous delivery, and obsolete cache writes', async () => {
    const old = request()
    await publish()
    expect(publication.snapshot.id).toBe(old.body.snapshot)
    await expect(filteredView(old, 'team')).rejects.toMatchObject({ statusCode: 409 })
    expect(reader).not.toHaveBeenCalled()
    let release!: () => void
    reader.mockImplementation(async (item, params) => {
        await new Promise<void>((r) => {
            release = r
        })
        return raw(item, params)
    })
    const running = filteredView(request(), 'team')
    while (!release) await new Promise((r) => setImmediate(r))
    await publish()
    release()
    await expect(running).rejects.toMatchObject({ statusCode: 409 })
    reader.mockImplementation(async (item, params) => raw(item, params))
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(false)
})

it.each(['unpublish', 'archive', 'transfer', 'remove'])('closed publications are 404 after %s during execution', async (operation) => {
    let release!: () => void
    reader.mockImplementation(async (item, params) => {
        await new Promise<void>((r) => {
            release = r
        })
        return raw(item, params)
    })
    const running = filteredView(request(), 'team')
    while (!release) await new Promise((r) => setImmediate(r))
    if (operation === 'unpublish') await store.unpublish(draft.id, 'team')
    if (operation === 'archive' || operation === 'remove') await store.archive(draft.id, 'team', draft.revision, true)
    if (operation === 'transfer') await store.transferOwner(draft.id, 'team', draft.revision, 'new-publisher')
    if (operation === 'remove') await store.remove(draft.id, 'team', draft.revision + 1)
    release()
    await expect(running).rejects.toMatchObject({ status: 404 })
})

it.each([
    ['transport', 2],
    ['expected', 1],
    [undefined, 1]
])('resolved %s envelopes are generic failures, never cached, and recovery works immediately', async (outcome, calls) => {
    reader.mockResolvedValue(JSON.stringify({ error: 'private database detail', cuttlelyOutcome: outcome }))
    const response = await filteredView(request(), 'team')
    expect(response.cards.every((c: any) => c.status === 'failed')).toBe(true)
    expect(JSON.stringify(response)).not.toContain('private database detail')
    expect(reader).toHaveBeenCalledTimes(calls as number)
    reader.mockImplementation(async (item, params) => raw(item, params))
    const next = await filteredView(request(), 'team')
    expect(next.cards[0].status).toBe('ok')
    expect(next.cards[0].cached).toBe(false)
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(true)
})

it('raw admission rejects malformed, incomplete, changed-column and mismatched-receipt results', () => {
    const item = dash.catalog(record)[0],
        valid = raw(item, {})
    for (const value of [
        'not json',
        [],
        {},
        { ...valid, truncated: true },
        { ...valid, cursor: 'next' },
        { ...valid, columnsChanged: true },
        { ...valid, pinned: { ...valid.pinned, version: 99 } }
    ])
        expect(admitRawResult(dash, { value }, pin, item, {})).toEqual({ ok: false, kind: 'rejected' })
    expect(admitRawResult(dash, { value: JSON.stringify(valid) }, pin, item, {})).toMatchObject({ ok: true, raw: valid })
    expect(admitRawResult(dash, { reason: { cuttlelyOutcome: 'transport' } }, pin, item, {})).toEqual({ ok: false, kind: 'transport' })
})

it('refresh bypasses cache, a failed refresh preserves valid entries, and zero freshness never stores', async () => {
    await filteredView(request(), 'team')
    reader.mockResolvedValueOnce('{"error":"private detail","cuttlelyOutcome":"expected"}')
    expect((await filteredView(request({ refresh: true }), 'team')).cards[0].status).toBe('failed')
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(true)
    await publish(undefined, 0)
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(false)
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(false)
    expect(reader).toHaveBeenCalledTimes(4)
})

it('draft describe executes nothing, and revision changes fence draft execution', async () => {
    const body = { revision: draft.revision, snapshot: draft.snapshot.id, describe: true }
    const response = await filteredView({ ...request(), body }, 'team', { draft: true })
    expect(response.filterDescriptors).toHaveLength(2)
    expect(reader).not.toHaveBeenCalled()
    const normal = await filteredView(
        { ...request(), body: { ...body, describe: false, generation: 1, selections: { region: 'APAC' } } },
        'team',
        { draft: true }
    )
    expect(normal.cards[0].status).toBe('ok')
    await expect(filteredView({ ...request(), body: { ...body, revision: 0 } }, 'team', { draft: true })).rejects.toMatchObject({
        statusCode: 409
    })
})

it('save-defaults uses the shared resolution and params-only save, without a reader or cache', async () => {
    save.mockResolvedValueOnce({ revision: 2 })
    const req = {
        ...request(),
        body: { revision: draft.revision, selections: { region: 'EMEA' }, cardOverrides: { a: { region: 'ALL' } } }
    }
    expect(await saveFilterDefaults(req, 'team')).toEqual({ revision: 2 })
    const next = save.mock.calls[0][2]
    expect(next.cards[0].params).toEqual({ region: 'ALL' })
    expect(next.cards[1].params).toEqual({ region: 'EMEA' })
    expect(next.filters).toEqual(draft.definition.filters)
    expect(save.mock.calls[0][4]).toEqual({ paramsOnly: true })
    expect(reader).not.toHaveBeenCalled()
    await expect(saveFilterDefaults({ ...req, body: { ...req.body, unexpected: true } }, 'team')).rejects.toMatchObject({ statusCode: 422 })
})

it('precedes execution with the order-independent effective-range gate for every affected card', async () => {
    const start = {
        name: 'start',
        type: 'date',
        default: '2026-11-01',
        comparison: { bound: 'lower-inclusive', operandType: 'date', dayOperand: true }
    }
    const end = {
        name: 'end',
        type: 'date',
        default: '2026-12-02',
        comparison: { bound: 'upper-exclusive', operandType: 'date', dayOperand: true }
    }
    for (const params of [
        [start, end],
        [end, start]
    ]) {
        const item = { ...dash.catalog(record)[0], params }
        const definition = {
            ...draft.definition,
            cards: [draft.definition.cards[0]],
            filters: [
                {
                    id: 'range',
                    label: 'Period',
                    scope: 'dashboard',
                    control: 'date-range',
                    targets: [{ cardId: 'a', param: 'start', endParam: 'end' }]
                },
                { id: 'start', label: 'Start', scope: 'card', control: 'value', targets: [{ cardId: 'a', param: 'start' }] }
            ]
        }
        const descriptors = dash.resolveFilterDescriptors(definition, ['range', 'start'], [item])
        const body = { selections: { range: { start: '2026-11-01', end: '2026-12-01' } }, cardOverrides: { a: { start: '2026-12-10' } } }
        await expect(resolveEffectiveParams(dash, definition, descriptors, [item], body)).rejects.toMatchObject({
            statusCode: 422,
            problems: [expect.objectContaining({ code: 'effective_range_inverted', filterIds: ['range', 'start'] })]
        })
        const effective = await resolveEffectiveParams(dash, definition, descriptors, [item], {
            ...body,
            cardOverrides: { a: { start: '2026-11-15' } }
        })
        expect(effective.get('a')?.params).toEqual({ start: '2026-11-15', end: '2026-12-02' })
    }
    expect(reader).not.toHaveBeenCalled()
})

it('API keys and draining servers never execute', async () => {
    await expect(filteredView({ ...request(), user: { id: 'key', apiKeyId: 'key' } }, 'team')).rejects.toMatchObject({ statusCode: 403 })
    drain.mockReturnValue(true)
    await expect(filteredView(request(), 'team')).rejects.toMatchObject({ statusCode: 503 })
    expect(reader).not.toHaveBeenCalled()
})

it('key builder isolates full pin identity, connection, publication, canvas and authorized scope', () => {
    const base = {
        workspace: 'team',
        dashboardId: 'dashboard',
        publication: 'publication',
        canvasId: 'canvas',
        item: dash.catalog(record)[0],
        bindingFingerprint: 'binding-A',
        effectiveConnectionFingerprint: 'connection-A',
        canonicalParams: new Map([['region', 'ALL']]),
        authorizedDataScope: 'team'
    }
    const key = sourceExecutionKey(base)
    for (const patch of [
        { workspace: 'other' },
        { dashboardId: 'other' },
        { publication: 'other' },
        { canvasId: 'other' },
        { bindingFingerprint: 'other' },
        { effectiveConnectionFingerprint: 'other' },
        { authorizedDataScope: 'readers' },
        { item: { ...base.item, version: 2 } },
        { item: { ...base.item, name: 'pq_current' } }
    ])
        expect(sourceExecutionKey({ ...base, ...patch })).not.toBe(key)
})

it('shared execution cancellation belongs to subscribers, and the process permit waits for settlement', async () => {
    const semaphore = new Semaphore(1),
        a = new AbortController(),
        b = new AbortController()
    let finish!: (value: any) => void,
        executionSignal!: AbortSignal,
        probeStarted = false
    const run = jest.fn((signal: AbortSignal) => {
        executionSignal = signal
        return new Promise((r) => {
            finish = r
        })
    })
    const one = subscribeSource('synthetic-shared-a', a.signal, run, semaphore)
    const two = subscribeSource('synthetic-shared-a', b.signal, run, semaphore)
    await new Promise((r) => setImmediate(r))
    const probe = subscribeSource(
        'synthetic-probe-a',
        new AbortController().signal,
        async () => {
            probeStarted = true
            return 'probe'
        },
        semaphore
    )
    const rejection = expect(one).rejects.toThrow('aborted')
    a.abort()
    await rejection
    expect(executionSignal.aborted).toBe(false)
    expect(probeStarted).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
    finish('rows')
    await expect(two).resolves.toBe('rows')
    await expect(probe).resolves.toBe('probe')
    expect(probeStarted).toBe(true)
})

it('the final subscriber aborts synchronously and does not release the permit before the reader settles', async () => {
    const semaphore = new Semaphore(1),
        controller = new AbortController()
    let finish!: () => void,
        execSignal!: AbortSignal,
        probeStarted = false
    const running = subscribeSource(
        'synthetic-final',
        controller.signal,
        (signal) => {
            execSignal = signal
            return new Promise((r) => {
                finish = () => r('obsolete')
            })
        },
        semaphore
    )
    await new Promise((r) => setImmediate(r))
    const rejection = expect(running).rejects.toThrow('aborted')
    controller.abort()
    expect(execSignal.aborted).toBe(true)
    await rejection
    const late = subscribeSource(
        'synthetic-final',
        new AbortController().signal,
        async () => {
            probeStarted = true
            return 'new'
        },
        semaphore
    )
    await new Promise((r) => setImmediate(r))
    expect(probeStarted).toBe(false)
    finish()
    await expect(late).resolves.toBe('new')
})

it('lookup sources keep their own Layer 1 identity and audience projection clears their parameters', async () => {
    const lookupPin = {
        id: 'lookup',
        name: 'pq_lookup',
        version: 1,
        testedStamp: 'synthetic',
        sql: 'SELECT region, label FROM synthetic_regions WHERE fiscal_year = :fiscal_year LIMIT 100',
        params: [{ name: 'fiscal_year', type: 'int8', default: '2026' }],
        testedColumns: [
            { name: 'region', type: 'text' },
            { name: 'label', type: 'text' }
        ]
    }
    record.specialists[0].modules[0].inputs.pinnedQueries.push(lookupPin)
    const lookup = dash.catalog(record).find((i: any) => i.name === 'pq_lookup')
    const definition = structuredClone(draft.definition)
    definition.cards[0].lookup = {
        source: lookup.key,
        hash: lookup.hash,
        params: { fiscal_year: '2026' },
        leftKey: 'region',
        rightKey: 'region',
        field: 'label',
        alias: 'region_name'
    }
    definition.cards[0].columns.push('region_name')
    await seed(definition, { readers: [{ userId: 'reader' }] })
    const initial = dash.readerPublication(await store.published(draft.id, 'team'), 'reader')
    expect(initial.definition.cards[0].lookup.params).toEqual({})
    expect(initial.snapshot.cards[0].source.lookup.params).toEqual({})
    const response = await filteredView(request(), 'team')
    expect(response.cards[0].status).toBe('ok')
    expect(response.cards[0].result.rows[0].region_name).toBe('East')
    expect(response.cards[0].result.source.lookup.params).toEqual({})
    expect(response.cards[0].result.source.lookup.scope).toBe(response.cards[0].result.source.scope)
    expect(JSON.stringify(response)).not.toContain('fiscal_year')
    expect(reader).toHaveBeenCalledTimes(2)
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(true)
})

it('primary and lookup executions on the same source keep distinct effective parameters', async () => {
    const definition = structuredClone(draft.definition),
        item = dash.catalog(record)[0]
    definition.cards[0].lookup = {
        source: item.key,
        hash: item.hash,
        params: { region: 'ALL' },
        leftKey: 'region',
        rightKey: 'region',
        field: 'amount',
        alias: 'all_amount'
    }
    definition.cards[0].columns.push('all_amount')
    await seed(definition)
    const response = await filteredView(request(), 'team')
    expect(response.cards[0].status).toBe('ok')
    expect(response.cards[0].result.rows).toEqual([{ region: 'EMEA', amount: '10', all_amount: '10' }])
    expect(reader).toHaveBeenCalledTimes(2)
})

it('ranges save per-target scalars and default selections round-trip through inclusive days', async () => {
    const template = draft.definition.cards[0]
    const makePin = (op: string, id: string) => ({
        id,
        name: `pq_${id}`,
        version: 1,
        testedStamp: 'synthetic',
        sql: `SELECT region, amount FROM synthetic_days WHERE day::date >= :start AND day::date ${op} :end LIMIT 100`,
        params: [
            { name: 'start', type: 'date', default: '2026-01-01', min: '2026-01-01', max: '2026-12-31' },
            {
                name: 'end',
                type: 'date',
                default: op === '<' ? '2027-01-01' : '2026-12-31',
                min: op === '<' ? '2026-01-02' : '2026-01-01',
                max: op === '<' ? '2027-01-01' : '2026-12-31'
            }
        ],
        testedColumns: pin.testedColumns
    })
    record.specialists[0].modules[0].inputs.pinnedQueries = [makePin('<', 'exclusive'), makePin('<=', 'inclusive')]
    const items = dash.catalog(record)
    const cards = items.map((item: any, index: number) => ({
        ...template,
        id: index === 0 ? 'a' : 'b',
        source: item.key,
        hash: item.hash,
        params: {}
    }))
    await seed({
        ...draft.definition,
        cards,
        filters: [
            {
                id: 'period',
                label: 'Period',
                control: 'date-range',
                scope: 'dashboard',
                targets: cards.map((c: any) => ({ cardId: c.id, param: 'start', endParam: 'end' }))
            }
        ]
    })
    const selection = { period: { start: '2026-10-01', end: '2026-12-31' } }
    const response = await filteredView(request({ selections: selection }), 'team')
    expect(response.cards.every((c: any) => c.status === 'ok')).toBe(true)
    expect(reader.mock.calls.map((c) => c[1])).toEqual([
        { start: '2026-10-01', end: '2027-01-01' },
        { start: '2026-10-01', end: '2026-12-31' }
    ])
    await saveFilterDefaults({ ...request(), body: { revision: draft.revision, selections: selection } }, 'team')
    expect(save.mock.calls[0][2].cards.map((c: any) => c.params)).toEqual(reader.mock.calls.map((c) => c[1]))
    reader.mockClear()
    save.mockClear()
    for (const days of [
        { start: '2025-12-31', end: '2026-12-31' },
        { start: '2026-01-01', end: '2027-01-01' },
        { start: '2026-12-01', end: '2026-01-01' }
    ]) {
        await expect(filteredView(request({ selections: { period: days } }), 'team')).rejects.toMatchObject({ statusCode: 422 })
        await expect(
            saveFilterDefaults({ ...request(), body: { revision: draft.revision, selections: { period: days } } }, 'team')
        ).rejects.toMatchObject({ statusCode: 422 })
    }
    expect(reader).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
})

it('all affected cards pass validation even when the request asks to render only a valid sibling', async () => {
    const item = dash.catalog(record)[0]
    const definition = structuredClone(draft.definition)
    item.params = [{ name: 'region', type: 'text', default: 'ALL', allowedValues: ['ALL', 'EMEA'] }]
    const descriptors = publication.filterDescriptors
    await expect(
        resolveEffectiveParams(dash, definition, descriptors, [item], { selections: { region: 'APAC' }, cards: ['a'] })
    ).rejects.toMatchObject({ statusCode: 422 })
    expect(reader).not.toHaveBeenCalled()
})

it('the source request ceiling is enforced after effective precedence and before cache access', async () => {
    pin.sql = 'SELECT region, amount FROM synthetic_totals WHERE region = :region AND bucket = :bucket LIMIT 100'
    pin.params = [
        { name: 'region', type: 'text', default: 'ALL', allowedValues: ['ALL', 'EMEA'] },
        { name: 'bucket', type: 'int8', default: '0' }
    ]
    const item = dash.catalog(record)[0],
        template = draft.definition.cards[0]
    const cards = Array.from({ length: 25 }, (_, i) => ({
        ...template,
        id: i === 0 ? 'a' : `card-${i}`,
        page: `Page ${Math.floor(i / 10)}`,
        hash: item.hash,
        params: { bucket: String(Math.max(0, i - 1)) }
    }))
    await seed({
        ...draft.definition,
        cards,
        filters: [
            {
                id: 'region',
                label: 'Region',
                control: 'value',
                scope: 'dashboard',
                targets: cards.map((c) => ({ cardId: c.id, param: 'region' }))
            },
            { id: 'local', label: 'Bucket', control: 'value', scope: 'card', targets: [{ cardId: 'a', param: 'bucket' }] }
        ]
    })
    const cache = jest.spyOn(store, 'viewCache')
    await expect(filteredView(request({ cardOverrides: { a: { bucket: '50' } } }), 'team')).rejects.toMatchObject({ statusCode: 422 })
    expect(reader).not.toHaveBeenCalled()
    expect(cache).not.toHaveBeenCalled()
})

it('deadline cancellation rejects every subscriber and retains the process permit until settlement', async () => {
    jest.useFakeTimers()
    try {
        const semaphore = new Semaphore(1)
        let finish!: (value: any) => void,
            signal!: AbortSignal,
            probe = false
        const first = subscribeSource(
            'synthetic-deadline',
            new AbortController().signal,
            (s) => {
                signal = s
                return new Promise((r) => {
                    finish = r
                })
            },
            semaphore,
            15000
        )
        const second = subscribeSource(
            'synthetic-deadline',
            new AbortController().signal,
            async () => {
                throw new Error('Must share')
            },
            semaphore,
            15000
        )
        const rejected = Promise.all([
            expect(first).rejects.toThrow('Could not update'),
            expect(second).rejects.toThrow('Could not update')
        ])
        await jest.advanceTimersByTimeAsync(15000)
        await rejected
        expect(signal.aborted).toBe(true)
        const late = subscribeSource(
            'synthetic-deadline',
            new AbortController().signal,
            async () => {
                probe = true
                return 'new'
            },
            semaphore
        )
        await Promise.resolve()
        expect(probe).toBe(false)
        finish('old')
        await expect(late).resolves.toBe('new')
    } finally {
        jest.useRealTimers()
    }
})

it('an aborted queued execution calls no reader and releases no permit it never held', async () => {
    const semaphore = new Semaphore(1),
        waiting = new AbortController()
    await semaphore.acquire()
    const run = jest.fn(async () => 'rows')
    const pending = subscribeSource('synthetic-queued', waiting.signal, run, semaphore)
    const rejected = expect(pending).rejects.toThrow('aborted')
    waiting.abort()
    await rejected
    expect(run).not.toHaveBeenCalled()
    semaphore.release()
    const next = await subscribeSource('synthetic-queued', new AbortController().signal, run, semaphore)
    expect(next).toBe('rows')
    expect(run).toHaveBeenCalledTimes(1)
})

it.each([true, false])('boolean filter values stay native through execution and save-defaults: default=%s', async (defaultValue) => {
    pin.sql = 'SELECT region, amount FROM synthetic_totals WHERE include_archived = :flag LIMIT 100'
    pin.params = [{ name: 'flag', type: 'bool', default: defaultValue, allowedValues: [true, false] }]
    const item = dash.catalog(record)[0],
        definition = structuredClone(draft.definition)
    definition.cards = [{ ...definition.cards[0], hash: item.hash }]
    definition.filters = [
        { id: 'flag', label: 'Archived', scope: 'dashboard', control: 'value', targets: [{ cardId: 'a', param: 'flag' }] }
    ]
    await seed(definition)
    expect(publication.filterDescriptors[0].defaultValue).toBe(defaultValue)
    const response = await filteredView(request({ selections: { flag: !defaultValue } }), 'team')
    expect(response.cards[0].status).toBe('ok')
    expect(reader.mock.calls[0][1]).toEqual({ flag: !defaultValue })
    await saveFilterDefaults({ ...request(), body: { revision: draft.revision, selections: { flag: false } } }, 'team')
    expect(save.mock.calls[0][2].cards[0].params.flag).toBe(false)
    reader.mockClear()
    for (const value of ['true', 'false', 1, 0, null])
        await expect(filteredView(request({ selections: { flag: value } }), 'team')).rejects.toMatchObject({ statusCode: 422 })
    expect(reader).not.toHaveBeenCalled()
})

it('concurrent calls share an admitted execution and a retry without sharing card transformations', async () => {
    let release!: () => void
    reader.mockImplementationOnce(async () => {
        await new Promise<void>((r) => {
            release = r
        })
        return '{"error":"private transport detail","cuttlelyOutcome":"transport"}'
    })
    const one = filteredView(request(), 'team'),
        two = filteredView(request({ cards: ['b'] }), 'team')
    while (!release) await new Promise((r) => setImmediate(r))
    release()
    const [first, second] = await Promise.all([one, two])
    expect(reader).toHaveBeenCalledTimes(2)
    expect(first.cards[0].result.rows).toEqual([{ region: 'EMEA', amount: '10' }])
    expect(second.cards[0].result.rows).toEqual([{ total: '10' }])
    expect((await filteredView(request(), 'team')).cards[0].cached).toBe(true)
})

it('one dashboard filter applies every distinct parameter target on the same card', async () => {
    const item = {
        ...dash.catalog(record)[0],
        params: [
            { name: 'region', type: 'text', default: 'ALL' },
            { name: 'comparison_region', type: 'text', default: 'ALL' }
        ]
    }
    const definition = {
        ...draft.definition,
        cards: [draft.definition.cards[0]],
        filters: [
            {
                id: 'region',
                label: 'Regions',
                scope: 'dashboard',
                control: 'value',
                targets: [
                    { cardId: 'a', param: 'region' },
                    { cardId: 'a', param: 'comparison_region' }
                ]
            }
        ]
    }
    const descriptors = dash.resolveFilterDescriptors(definition, ['region'], [item])
    const resolved = await resolveEffectiveParams(dash, definition, descriptors, [item], { selections: { region: 'EMEA' } })
    expect(resolved.get('a')?.params).toEqual({ region: 'EMEA', comparison_region: 'EMEA' })
})

it('bounds physical source concurrency to two per request and four per process', async () => {
    pin.sql = 'SELECT region, amount FROM synthetic_totals WHERE region = :region AND bucket = :bucket LIMIT 100'
    pin.params = [
        { name: 'region', type: 'text', default: 'ALL', allowedValues: ['ALL', 'EMEA', 'APAC'] },
        { name: 'bucket', type: 'int8', default: '0' }
    ]
    const item = dash.catalog(record)[0],
        template = draft.definition.cards[0]
    const cards = Array.from({ length: 6 }, (_, i) => ({ ...template, id: `card-${i}`, hash: item.hash, params: { bucket: String(i) } }))
    await seed({
        ...draft.definition,
        cards,
        filters: [
            {
                id: 'region',
                label: 'Region',
                scope: 'dashboard',
                control: 'value',
                targets: cards.map((c) => ({ cardId: c.id, param: 'region' }))
            }
        ]
    })
    const active: Record<string, number> = { EMEA: 0, APAC: 0 },
        peaks = { EMEA: 0, APAC: 0, total: 0 }
    const releases: Array<() => void> = []
    reader.mockImplementation(async (item, params) => {
        active[params.region]++
        peaks.EMEA = Math.max(peaks.EMEA, active.EMEA)
        peaks.APAC = Math.max(peaks.APAC, active.APAC)
        peaks.total = Math.max(peaks.total, active.EMEA + active.APAC)
        await new Promise<void>((resolve) => {
            releases.push(resolve)
        })
        active[params.region]--
        return raw(item, params)
    })
    let complete = false
    const running = Promise.all([
        filteredView(request(), 'team'),
        filteredView(request({ selections: { region: 'APAC' } }), 'team')
    ]).finally(() => {
        complete = true
    })
    while (releases.length < 4) await new Promise((r) => setImmediate(r))
    expect(peaks).toEqual({ EMEA: 2, APAC: 2, total: 4 })
    while (!complete) {
        for (const release of releases.splice(0)) release()
        await new Promise((r) => setImmediate(r))
    }
    const results = await running
    expect(results.every((r) => r.cards.every((c: any) => c.status === 'ok'))).toBe(true)
    expect(peaks).toEqual({ EMEA: 2, APAC: 2, total: 4 })
    expect(reader).toHaveBeenCalledTimes(12)
})

it('save-defaults refuses changed or unavailable named sources before saving any target', async () => {
    const req = { ...request(), body: { revision: draft.revision, selections: { region: 'EMEA' } } }
    pin.sql = pin.sql.replace('SELECT region', 'SELECT 1 AS marker, region')
    await expect(saveFilterDefaults(req, 'team')).rejects.toMatchObject({
        statusCode: 409,
        message: 'The tested source changed. Select it again.'
    })
    missing.add(draft.definition.cards[0].source)
    await expect(saveFilterDefaults(req, 'team')).rejects.toMatchObject({
        statusCode: 409,
        message: 'This tested source is no longer available. Select and test the source again.'
    })
    expect(save).not.toHaveBeenCalled()
    expect(reader).not.toHaveBeenCalled()
})

it('a valid non-midnight timestamp override still returns its filtered result', async () => {
    const template = draft.definition.cards[0]
    const timed = {
        id: 'timed',
        name: 'pq_timed',
        version: 1,
        testedStamp: 'synthetic',
        sql: 'SELECT region, amount FROM synthetic_events WHERE occurred_at::timestamp >= :start AND occurred_at::timestamp < :end LIMIT 100',
        params: [
            { name: 'start', type: 'timestamp', default: '2026-01-01T00:00:00' },
            { name: 'end', type: 'timestamp', default: '2027-01-01T00:00:00' }
        ],
        testedColumns: pin.testedColumns
    }
    record.specialists[0].modules[0].inputs.pinnedQueries = [timed]
    const item = dash.catalog(record)[0]
    const card = { ...template, id: 'a', source: item.key, hash: item.hash, params: {} }
    await seed({
        ...draft.definition,
        cards: [card],
        filters: [
            {
                id: 'period',
                label: 'Period',
                control: 'date-range',
                scope: 'dashboard',
                targets: [{ cardId: 'a', param: 'start', endParam: 'end' }]
            },
            {
                id: 'start',
                label: 'Start',
                control: 'value',
                scope: 'card',
                targets: [{ cardId: 'a', param: 'start' }]
            }
        ]
    })
    const response = await filteredView(request({ selections: {}, cardOverrides: { a: { start: '2026-11-15T12:00:00' } } }), 'team')
    expect(response.cards[0].status).toBe('ok')
    expect(response.cards[0].effective.some((e: any) => String(e.display).includes('2026-11-15T12:00:00'))).toBe(true)
    expect(response.cards[0].effective.some((e: any) => String(e.display).includes('2027-01-01'))).toBe(false)
    expect(response.cards[0].effective.some((e: any) => String(e.display).includes('2026-12-31'))).toBe(true)
})

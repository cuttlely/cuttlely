import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { eligibleRecord, effectiveConnectionFingerprint, resolveCardSources } from './sourceResolution'
import * as resolution from './sourceResolution'
import { sources, validateCard, saveDashboard, saveDashboardDefinition, checkedDashboard, previewCard, refreshDashboard } from '.'
import { listHarnessQueries, bindingFingerprintMap } from './queryCatalog'
import { clearQueryPreviewCache, previewHarnessQueries } from './queryPreviews'
import { setPinnedQueryDeps } from '../pinned-queries'

// Native loading exercises the shipped ESM contract, compiler and HMAC in Jest.
const host = Object.getPrototypeOf(process.getBuiltinModule('module')).createRequire(__filename)
const dash = host('../../../../harness/dashflows.mjs')
const stamp = host('../../../../harness/runtime/pinned-stamp.mjs')
const sql = host('../../../../harness/runtime/pinned-query.mjs')
const guard = host('../../../../harness/runtime/node-guard.cjs')
const signingKey = Buffer.alloc(32, 19)
const workspace = 'synthetic-team'
const t1 = '2026-12-01T00:00:00.000Z'
const t2 = '2026-12-02T00:00:00.000Z'
let record: any
let credentials: Map<string, { updatedDate: string; grants: Set<string> }>
let datasets: any[]
let upload: any
const revisionRead = jest.fn(async (id: string) => credentials.get(id)?.updatedDate || '')
const readable = jest.fn(async (id: string, ws: string) => !!credentials.get(id)?.grants.has(ws))
const verifier = jest.fn()
const sqlRunner = jest.fn()
const saved = jest.fn(async (_id, _workspace, _actor, definition) => ({ definition, revision: 1 }))
const store = {
    save: saved,
    get: jest.fn(),
    assertActive: jest.fn(),
    heartbeat: jest.fn(),
    cancel: jest.fn(),
    settle: jest.fn(async (_id, _ws, _claim, snapshot) => snapshot),
    queryCache: jest.fn(() => new Map()),
    progress: jest.fn()
}
const getHarness = jest.fn(async () => record)
const metadata = jest.fn(async () => ({ item: upload.item, importedAt: upload.importedAt, rowCount: upload.rows.length }))
const execution = jest.fn(async () => upload)
const augment = jest.fn(async (team: any) => ({ ...team, specialists: [...team.specialists, ...datasets] }))
const reader = jest.fn(async (item: any) => {
    const { pin } = dash.sourceFor(record, item.key)
    return {
        rows: [{ region: 'Synthetic North', amount: '17' }],
        truncated: false,
        pinned: { id: pin.id, name: pin.name, version: pin.version, hash: item.hash }
    }
})
const design = jest.fn(() => reader)
const discover = jest.fn(async (_mod, _record, _definition, items) => items)

jest.mock('../../utils/importEsm', () => ({ importEsm: async (url: string) => host(fileURLToPath(url)) }))
jest.mock('../pinned-queries', () => {
    const actual = jest.requireActual('../pinned-queries')
    return {
        ...actual,
        datasetCredentialReadable: (...args: any[]) => (readable as Function)(...args),
        pinnedSourceVerifier: (...args: any[]) => (verifier as Function)(...args)
    }
})
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: (...args: any[]) => (getHarness as Function)(...args) },
    loadHarness: async (file: string) =>
        file === './dashflows.mjs' ? { ...dash, dashStore: () => store } : host(path.resolve(__dirname, '../../../../harness', file)),
    queryLabCredentialVersion: () => revisionRead
}))
jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: () => ({ AppDataSource: {} }) }))
jest.mock('./datasets', () => ({
    withDatasetVersions: (...args: any[]) => (augment as Function)(...args),
    openUploadMetadata: (...args: any[]) => (metadata as Function)(...args),
    openUpload: (...args: any[]) => (execution as Function)(...args)
}))
jest.mock('./discovery', () => ({
    designReader: (...args: any[]) => (design as Function)(...args),
    dashboardReader: () => reader,
    resolveBindings: (...args: any[]) => (discover as Function)(...args)
}))
jest.mock('./audit', () => ({ auditDashboard: jest.fn() }))
jest.mock('../../identity/rbac', () => ({}))
jest.mock('../../settings/runs', () => ({ isDraining: () => false, isShuttingDown: () => false, onDrainStart: () => () => {} }))
jest.mock('../../utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }))

function payload(pin: any, binding: any, ws = workspace) {
    const settings = guard.nodeGuardSettings(binding.inputs)
    return stamp.stampPayload({
        workspaceId: ws,
        cred: binding.credential || '',
        statementHash: sql.compilePinned(pin).statementHash,
        params: pin.params,
        relations: settings.relations,
        allowedFunctions: settings.stampFunctions,
        testedColumns: pin.testedColumns
    })
}
function sign(binding: any) {
    for (const pin of binding.inputs.pinnedQueries) pin.testedStamp = stamp.computeStamp(signingKey, payload(pin, binding))
}
function binding(id = 'credential-a', suffix = '') {
    const result: any = {
        nodeName: 'postgreSQLMCP',
        credential: id,
        inputs: {
            analystRelations: ['example.summary'],
            pinnedQueries: [
                {
                    id: 'totals' + suffix,
                    name: 'pq_totals' + suffix,
                    version: 1,
                    sql: 'SELECT region, amount FROM example.summary LIMIT 100',
                    params: [],
                    testedColumns: [
                        { name: 'region', type: 'text' },
                        { name: 'amount', type: 'numeric' }
                    ]
                }
            ]
        }
    }
    sign(result)
    return result
}
function card(patch: any = {}) {
    return {
        id: 'card',
        kind: 'bar',
        title: 'Synthetic totals',
        source: 'analyst:0:totals',
        hash: dash.catalog(record)[0].hash,
        scope: 'Synthetic records',
        params: {},
        valueField: 'amount',
        labelField: 'region',
        x: 0,
        y: 0,
        ...patch
    }
}
function definition(cards = [card()]) {
    return { title: 'Synthetic board', harness: record.name, intervalSeconds: 0, cards }
}
function save(def = definition()) {
    return saveDashboard({ body: { definition: def }, params: {}, user: { id: 'author' } } as any, workspace)
}
async function catalog() {
    return listHarnessQueries(record.name, workspace, { current: 'analyst:0:totals', kind: 'bar' })
}
async function preview(key = 'analyst:0:totals') {
    return previewHarnessQueries(record.name, { keys: [key] }, workspace, 'author', { readerFactory: () => reader })
}
beforeEach(() => {
    jest.clearAllMocks()
    clearQueryPreviewCache()
    setPinnedQueryDeps({ queryAnalystUrl: sqlRunner })
    credentials = new Map(['credential-a', 'credential-b'].map((id) => [id, { updatedDate: t1, grants: new Set([workspace]) }]))
    datasets = []
    record = {
        name: 'synthetic-harness',
        workspaceId: workspace,
        chatflowId: 'canvas',
        specialists: [{ name: 'analyst', modules: [binding()] }]
    }
    verifier.mockImplementation(async () => (pin: any, inputs: any, cred: string) => {
        const b = { inputs, credential: cred }
        return !guard.nodeGuardSettings(inputs).denyAll && stamp.verifyStamp(signingKey, payload(pin, b), pin.testedStamp)
    })
    readable.mockImplementation(async (id, ws) => !!credentials.get(id)?.grants.has(ws))
    revisionRead.mockImplementation(async (id) => credentials.get(id)?.updatedDate || '')
})

afterEach(() => {
    expect(sqlRunner).not.toHaveBeenCalled()
    setPinnedQueryDeps(null)
})

it.each(['deleted credential', 'revoked share', 'credential changed', 'guard changed', 'functions changed', 'managed revision'])(
    '%s disappears on every configuration path before any cache or SQL read',
    async (change) => {
        const b = record.specialists[0].modules[0]
        if (change === 'managed revision') b.queryLabScope = { version: 1, credentialUpdatedDate: t1 }
        const current = card()
        const before = definition([current])
        expect((await sources(record.name, workspace)).sources).toHaveLength(1)
        expect((await catalog()).total).toBe(1)
        expect((await validateCard(record.name, current, workspace)).ok).toBe(true)
        await save(before)
        expect((await preview()).queries[0].status).toBe('ready')
        await preview()
        expect(reader).toHaveBeenCalledTimes(1)
        const oldPayload = payload(b.inputs.pinnedQueries[0], b)
        if (change === 'deleted credential') credentials.delete('credential-a')
        if (change === 'revoked share') credentials.get('credential-a')!.grants.delete(workspace)
        if (change === 'credential changed') b.credential = 'credential-b'
        if (change === 'guard changed') b.inputs.analystRelations = ['example.other']
        if (change === 'functions changed') b.inputs.analystAllowedFunctions = 'public.synthetic_fn'
        if (change === 'managed revision') {
            credentials.get('credential-a')!.updatedDate = t2
            expect(payload(b.inputs.pinnedQueries[0], b)).toBe(oldPayload)
            expect(await (await verifier())(b.inputs.pinnedQueries[0], b.inputs, b.credential)).toBe(true)
        }
        saved.mockClear()
        design.mockClear()
        expect((await sources(record.name, workspace)).sources).toEqual([])
        expect(await catalog()).toMatchObject({ total: 0, readyCount: 0, untestedCount: 0, currentMissing: true })
        expect(await validateCard(record.name, current, workspace)).toMatchObject({
            ok: false,
            problems: [expect.objectContaining({ code: 'source_missing' })]
        })
        for (const def of [
            before,
            { ...before, title: 'Layout edit' },
            definition([
                {
                    ...current,
                    source: 'missing',
                    lookup: {
                        source: current.source,
                        hash: current.hash,
                        params: {},
                        leftKey: 'region',
                        rightKey: 'region',
                        field: 'amount',
                        alias: 'linked'
                    }
                }
            ])
        ]) {
            await expect(save(def)).rejects.toMatchObject({ statusCode: 409 })
        }
        await expect(previewCard(record.name, current, workspace)).rejects.toMatchObject({ statusCode: 409 })
        const unavailable = await preview()
        expect(unavailable.queries[0]).toEqual({ key: current.source, status: 'unavailable', message: 'Saved query is not available.' })
        expect(JSON.stringify(unavailable)).not.toContain('Synthetic North')
        expect((await previewHarnessQueries(record.name, {}, workspace)).total).toBe(0)
        expect((await previewHarnessQueries(record.name, {}, workspace)).nextKeys).toEqual([])
        expect(saved).not.toHaveBeenCalled()
        expect(design).not.toHaveBeenCalled()
        expect(reader).toHaveBeenCalledTimes(1)
    }
)

it('managed revision recovery needs the matching scope update; unmanaged edits refresh the cache directly', async () => {
    const b = record.specialists[0].modules[0]
    b.queryLabScope = { version: 1, credentialUpdatedDate: t1 }
    await preview()
    credentials.get('credential-a')!.updatedDate = t2
    sign(b)
    expect((await preview()).queries[0].status).toBe('unavailable')
    b.queryLabScope.credentialUpdatedDate = t2
    expect((await validateCard(record.name, card(), workspace)).ok).toBe(true)
    await preview()
    await preview()
    expect(reader).toHaveBeenCalledTimes(2)
    delete b.queryLabScope
    credentials.get('credential-a')!.updatedDate = t1
    await preview()
    expect(reader).toHaveBeenCalledTimes(2)
    credentials.get('credential-a')!.updatedDate = '2026-12-03T00:00:00.000Z'
    await preview()
    expect(reader).toHaveBeenCalledTimes(3)
})

it('retesting a changed connection produces one fresh preview; an untouched binding keeps its cached rows', async () => {
    const b = record.specialists[0].modules[0]
    record.specialists[0].modules.push(binding('credential-b', '_other'))
    await preview()
    await preview('analyst:1:totals_other')
    b.credential = 'credential-b'
    expect((await preview()).queries[0].status).toBe('unavailable')
    sign(b)
    await preview()
    await preview()
    await preview('analyst:1:totals_other')
    expect(reader).toHaveBeenCalledTimes(3)
    b.inputs.syntheticConnectionOption = 'changed'
    await preview()
    expect(reader).toHaveBeenCalledTimes(4)
})

it('narrows primary and lookup keys, memoizes checks per call, preserves the input and binding identities', async () => {
    const b = record.specialists[0].modules[0]
    const other = binding('credential-a', '_other')
    record.specialists[0].mcpServers = [other]
    const before = structuredClone(record)
    const verify = jest.fn((pin, inputs, cred) =>
        stamp.verifyStamp(signingKey, payload(pin, { inputs, credential: cred }), pin.testedStamp)
    )
    verifier.mockResolvedValue(verify)
    const resolved = await resolveCardSources(record.name, workspace, {
        mode: 'metadata',
        cards: [{ source: 'analyst:1:totals_other', lookup: { source: 'analyst:0:totals' } }]
    })
    expect(resolved.items).toHaveLength(2)
    expect(readable).toHaveBeenCalledTimes(1)
    expect(revisionRead).toHaveBeenCalledTimes(1)
    expect(verifier).toHaveBeenCalledTimes(1)
    expect(record).toEqual(before)
    expect(resolved.bindingFingerprints).toEqual(bindingFingerprintMap(before))
    verify.mockClear()
    await eligibleRecord(record, workspace, ['analyst:1:totals_other'])
    expect(verify).toHaveBeenCalledTimes(1)
    expect(verify.mock.calls[0][0]).toBe(other.inputs.pinnedQueries[0])
    expect(readable).toHaveBeenCalledTimes(2)
    expect(revisionRead).toHaveBeenCalledTimes(2)
    expect(b.inputs.pinnedQueries).toEqual(before.specialists[0].modules[0].inputs.pinnedQueries)
})

it.each(['missing revision', 'empty revision', 'no credential', 'revision error', 'access error', 'verifier error', 'disabled'])(
    'fails closed for %s',
    async (reason) => {
        const b = record.specialists[0].modules[0]
        b.queryLabScope = { version: 1, credentialUpdatedDate: t1 }
        if (reason === 'missing revision') delete b.queryLabScope.credentialUpdatedDate
        if (reason === 'empty revision') b.queryLabScope.credentialUpdatedDate = ''
        if (reason === 'no credential') {
            delete b.credential
            sign(b)
        }
        if (reason === 'revision error') revisionRead.mockRejectedValue(new Error('synthetic failure'))
        if (reason === 'access error') readable.mockRejectedValue(new Error('synthetic failure'))
        if (reason === 'verifier error')
            verifier.mockResolvedValue(() => {
                throw new Error('synthetic failure')
            })
        if (reason === 'disabled') verifier.mockRejectedValue(new Error('disabled'))
        expect((await resolveCardSources(record.name, workspace, { mode: 'execute', record })).items).toEqual([])
    }
)

it('accepts server-default stamps only while no credential is attached and tracks default connection changes', async () => {
    const b = record.specialists[0].modules[0]
    delete b.credential
    sign(b)
    expect((await resolveCardSources(record.name, workspace, { mode: 'metadata' })).items).toHaveLength(1)
    expect(readable).not.toHaveBeenCalled()
    expect(revisionRead).not.toHaveBeenCalled()
    b.credential = 'credential-a'
    expect((await resolveCardSources(record.name, workspace, { mode: 'metadata' })).items).toEqual([])
})

it('hashes effective connection identity without exposing it through any configuration response', async () => {
    const b = record.specialists[0].modules[0]
    const c = { id: b.credential, updatedDate: t1 }
    const first = effectiveConnectionFingerprint(b, c)
    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(effectiveConnectionFingerprint(b, { ...c, id: 'other' })).not.toBe(first)
    expect(effectiveConnectionFingerprint({ ...b, inputs: { nested: { a: 1, b: 2 } } }, c)).toBe(
        effectiveConnectionFingerprint({ ...b, inputs: { nested: { b: 2, a: 1 } } }, c)
    )
    expect(effectiveConnectionFingerprint(b, { ...c, updatedDate: t2 })).not.toBe(first)
    expect(effectiveConnectionFingerprint({ ...b, inputs: { ...b.inputs, x: 1 } }, c)).not.toBe(first)
    expect(effectiveConnectionFingerprint({ ...b, inputs: { ...b.inputs, pinnedQueries: [] } }, c)).toBe(first)
    const url = 'postgres://synthetic.invalid/database_a'
    expect(effectiveConnectionFingerprint(b, c, { CUTTLELY_POSTGRES_URL: url })).toBe(first)
    const defaults = { ...b, credential: '' }
    expect(
        new Set(
            [undefined, url, 'postgres://synthetic.invalid/database_b'].map((CUTTLELY_POSTGRES_URL) =>
                effectiveConnectionFingerprint(defaults, null, { CUTTLELY_POSTGRES_URL })
            )
        ).size
    ).toBe(3)
    const results = [
        await sources(record.name, workspace),
        await catalog(),
        await validateCard(record.name, card(), workspace),
        await save(),
        await preview()
    ]
    const serialized = JSON.stringify(results)
    expect(serialized).not.toContain(first)
    expect(serialized).not.toContain(url)
    expect(serialized).not.toContain('connectionFingerprints')
})

it('returns the shared column roles, parameter controls and help, including native boolean choices', async () => {
    const b = record.specialists[0].modules[0]
    b.inputs.pinnedQueries[0].params = [
        { name: 'enabled', type: 'bool', allowedValues: [true, false], default: false },
        { name: 'limit', type: 'int8', min: '1', max: '10' }
    ]
    b.inputs.pinnedQueries[0].sql = 'SELECT region, amount FROM example.summary WHERE :enabled::bool OR :limit::int8 > 0 LIMIT 100'
    sign(b)
    const simple = (await sources(record.name, workspace)).sources[0]
    const listed = (await catalog()).queries[0]
    expect(simple.columns).toEqual(listed.columns)
    expect(simple.params).toEqual(listed.params)
    expect(listed.params[0]).toMatchObject({ control: 'boolean', default: false, help: expect.stringContaining('yes or no') })
    expect(listed.columns.map((column) => column.role)).toEqual(['text', 'number'])
    expect(listed.compatibility.compatible).toBe(true)
    expect(listed.current).toBe(true)
})

it('augments saved datasets before eligibility and uses the same source and hash on all paths', async () => {
    const b = binding()
    const pin = b.inputs.pinnedQueries[0]
    pin.id = 'ds_synthetic_v1'
    pin.name = 'pq_ds_synthetic_v1'
    sign(b)
    datasets = [{ name: 'dataset_' + pin.id, dashboardDataset: true, modules: [b] }]
    const key = 'dataset_' + pin.id + ':0:' + pin.id
    const result = await resolveCardSources(record.name, workspace, { mode: 'metadata', cards: [{ source: key }] })
    const c = card({ source: key, hash: result.items[0].hash })
    expect((await catalog()).queries.some((item) => item.key === key)).toBe(true)
    expect((await sources(record.name, workspace)).sources.some((item: any) => item.key === key)).toBe(true)
    expect((await validateCard(record.name, c, workspace)).ok).toBe(true)
    await save(definition([c]))
    credentials.delete('credential-a')
    expect((await resolveCardSources(record.name, workspace, { mode: 'execute', cards: [c] })).items).toEqual([])
})

it('uses explicit metadata mode for uploads and rejects an omitted or invalid mode at runtime', async () => {
    upload = {
        item: { key: 'upload:synthetic', hash: 'a'.repeat(64), columns: [{ name: 'amount', type: 'numeric' }], params: [] },
        importedAt: t1,
        rows: [{ amount: '1' }]
    }
    const result = await resolveCardSources(upload.item.key, workspace, { mode: 'metadata', actor: 'author' })
    expect(result).not.toHaveProperty('rows')
    if (result.kind !== 'upload') throw new Error('Expected upload metadata.')
    expect(result.upload).not.toHaveProperty('rows')
    expect(metadata).toHaveBeenCalledWith(workspace, 'author', upload.item.key)
    expect(execution).not.toHaveBeenCalled()
    expect(getHarness).not.toHaveBeenCalled()
    expect((await resolveCardSources(upload.item.key, workspace, { mode: 'execute', actor: 'author' })).kind).toBe('upload')
    await expect(resolveCardSources(record.name, workspace, undefined as any)).rejects.toMatchObject({ statusCode: 400 })
    await expect(resolveCardSources(record.name, workspace, { mode: 'invalid' } as any)).rejects.toMatchObject({ statusCode: 400 })
    // @ts-expect-error A source resolution mode is mandatory.
    const missingMode: Parameters<typeof resolveCardSources>[2] = {}
    void missingMode
})

it('isolated validation ignores navigation, preserves nested bindings, and reports output columns without running a reader', async () => {
    const current = card({ drilldown: { cardId: 'detail' } })
    const detail = card({ id: 'detail', kind: 'table' })
    expect(dash.validateDefinition(definition([current, detail])).cards[0].drilldown).toEqual(current.drilldown)
    const result = await validateCard(record.name, current, workspace)
    expect(result).toMatchObject({
        ok: true,
        nested: false,
        outputColumns: [
            { name: 'region', type: 'text', role: 'text' },
            { name: 'amount', type: 'numeric', role: 'number' }
        ]
    })
    expect(result).not.toHaveProperty('card')
    expect(JSON.stringify(result)).not.toContain('drilldown')
    await save(definition([current, detail]))
    expect(saved.mock.calls[0][3].cards[0].drilldown).toEqual(current.drilldown)
    const invalidDetail = { ...detail, kind: 'bar' }
    expect((await validateCard(record.name, invalidDetail, workspace)).ok).toBe(true)
    await expect(save(definition([current, invalidDetail]))).rejects.toThrow('Drill-down detail must be a table card.')
    const b = record.specialists[0].modules[0]
    b.inputs.pinnedQueries[0].testedColumns = [{ name: 'payload', type: 'jsonb' }]
    sign(b)
    const nested = card({ rowsPath: 'payload.rows', completePath: 'payload.complete', valueField: 'total', labelField: 'stage' })
    expect(await validateCard(record.name, nested, workspace)).toMatchObject({
        ok: true,
        nested: true,
        outputColumns: [{ name: 'payload', type: 'jsonb', role: 'other' }]
    })
    await save(definition([nested]))
    expect((await validateCard(record.name, { ...nested, rowsPath: 'absent.rows' }, workspace)).problems).toContainEqual(
        expect.objectContaining({ code: 'rows_path' })
    )
    expect((await validateCard(record.name, { ...nested, rowsPath: undefined }, workspace)).problems).toContainEqual(
        expect.objectContaining({ code: 'value_field_missing' })
    )
    expect(reader).not.toHaveBeenCalled()
})

it('warns for legacy column-less sources, checks shape, source hash, undeclared parameters and numeric fields', async () => {
    const current = card()
    expect((await validateCard(record.name, { ...current, hash: 'b'.repeat(64) }, workspace)).problems).toContainEqual(
        expect.objectContaining({ code: 'source_changed' })
    )
    for (const patch of [{ params: { unexpected: 1 } }, { valueField: 'region' }]) {
        expect((await validateCard(record.name, { ...current, ...patch }, workspace)).ok).toBe(false)
        await expect(save(definition([{ ...current, ...patch }]))).rejects.toMatchObject({ statusCode: 422 })
    }
    await expect(validateCard(record.name, {}, workspace)).rejects.toMatchObject({ status: 400 })
    delete record.specialists[0].modules[0].inputs.pinnedQueries[0].testedColumns
    sign(record.specialists[0].modules[0])
    const warning = await validateCard(record.name, card(), workspace)
    expect(warning).toMatchObject({ ok: true, warnings: [expect.objectContaining({ code: 'source_needs_retest' })] })
    expect(reader).not.toHaveBeenCalled()
})

it('every source consumer calls the resolver with an explicit mode', async () => {
    const spy = jest.spyOn(resolution, 'resolveCardSources')
    try {
        const current = card()
        await sources(record.name, workspace)
        await catalog()
        await preview()
        await validateCard(record.name, current, workspace)
        await save()
        const claim = { token: 'lease', definition: definition(), owner: 'author' }
        await refreshDashboard('dashboard', workspace, {
            mod: { ...dash, materializeCached: async () => ({ id: 'snapshot' }) },
            store,
            claim
        })
        expect(spy.mock.calls.map((call) => call[2].mode)).toEqual(['metadata', 'metadata', 'execute', 'metadata', 'execute', 'execute'])
    } finally {
        spy.mockRestore()
    }
})

it('catalog, resolution and contract modules stay independent of model composition services', () => {
    for (const file of [
        'sourceResolution.ts',
        'sourceMetadata.ts',
        'queryCatalog.ts',
        'index.ts',
        '../../../../harness/dashflow-card-contract.mjs'
    ]) {
        const content = fs.readFileSync(path.resolve(__dirname, file), 'utf8')
        expect(content).not.toMatch(/from\s+['"][^'"]*(?:proposal|designerModel)['"]|import\(['"][^'"]*(?:proposal|designerModel)['"]\)/)
    }
})

it.each([
    // eslint-disable-next-line no-loss-of-precision -- the unquoted literal is the rejected input
    { type: 'int8', values: ['9223372036854775807'], good: '9223372036854775807', bad: 9223372036854775807, code: 'param_type' },
    { type: 'numeric', values: ['0.10000000000000000001'], good: '0.10000000000000000001', bad: '0.2', code: 'param_not_allowed' },
    { type: 'int8', values: undefined, good: '2', bad: '0', min: '1', max: '3', code: 'param_range' },
    { type: 'int8', values: undefined, good: '2', bad: '4', min: '1', max: '3', code: 'param_range' },
    { type: 'bool', values: [true, false], good: false, bad: 'false', code: 'param_type' },
    { type: 'date', values: undefined, good: '2026-12-01', bad: 'invalid', code: 'param_type' }
])('validates $type parameters exactly on configuration, preview and save', async ({ type, values, good, bad, min, max }) => {
    const b = record.specialists[0].modules[0]
    const pin = b.inputs.pinnedQueries[0]
    pin.params = [{ name: 'selected', type, required: true, ...(values ? { allowedValues: values } : {}), ...(min ? { min, max } : {}) }]
    pin.sql = `SELECT region, amount FROM example.summary WHERE :selected::${type} IS NOT NULL LIMIT 100`
    sign(b)
    const current = card({ params: { selected: good } })
    expect((await validateCard(record.name, current, workspace)).ok).toBe(true)
    const result = await save(definition([current]))
    expect(JSON.parse(JSON.stringify(result)).definition.cards[0].params.selected).toBe(good)
    const invalid = { ...current, params: { selected: bad } }
    expect((await validateCard(record.name, invalid, workspace)).ok).toBe(false)
    await expect(save(definition([invalid]))).rejects.toMatchObject({ statusCode: 422 })
    await expect(previewCard(record.name, invalid, workspace)).rejects.toMatchObject({ statusCode: 422 })
    expect((await validateCard(record.name, { ...current, params: {} }, workspace)).ok).toBe(false)
    expect(reader).not.toHaveBeenCalled()
})

it('rejects an unavailable lookup on a healthy primary source and an unchanged layout save before discovery', async () => {
    const current = card()
    record.specialists[0].modules.push(binding('credential-b', '_other'))
    const primary = card({ source: 'analyst:1:totals_other' })
    const lookup = {
        source: current.source,
        hash: current.hash,
        params: {},
        leftKey: 'region',
        rightKey: 'region',
        field: 'amount',
        alias: 'linked'
    }
    const board = definition([{ ...primary, lookup }])
    expect((await validateCard(record.name, board.cards[0], workspace)).ok).toBe(true)
    await save(board)
    credentials.delete('credential-a')
    const problem = await validateCard(record.name, board.cards[0], workspace)
    expect(problem.problems).toContainEqual(expect.objectContaining({ field: 'lookup.source', code: 'source_missing' }))
    design.mockClear()
    saved.mockClear()
    store.get.mockResolvedValueOnce({ revision: 1, definition: board })
    await expect(
        saveDashboard(
            {
                params: { id: 'board' },
                body: { definition: { ...board, title: 'Layout only' }, revision: 1 },
                user: { id: 'author' }
            } as any,
            workspace
        )
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(design).not.toHaveBeenCalled()
    expect(saved).not.toHaveBeenCalled()
    expect((await resolveCardSources(record.name, workspace, { mode: 'metadata' })).items.map((item) => item.key)).toEqual([
        'analyst:1:totals_other'
    ])
})

it('metadata validation and source browsing never materialize upload rows; execution paths do', async () => {
    upload = {
        item: {
            key: 'upload:11111111-1111-4111-8111-111111111111',
            hash: 'c'.repeat(64),
            columns: [{ name: 'amount', type: 'numeric' }],
            params: [],
            name: 'Synthetic file'
        },
        importedAt: t1,
        rows: [{ amount: '1' }]
    }
    const c = card({ source: upload.item.key, hash: upload.item.hash, kind: 'table', valueField: undefined, labelField: undefined })
    expect((await sources(upload.item.key, workspace, 'author')).sources[0].columns[0].role).toBe('number')
    expect((await validateCard(upload.item.key, c, workspace, 'author')).ok).toBe(true)
    for (const patch of [{ rowsPath: 'amount.rows' }, { params: { extra: '1' } }])
        expect((await validateCard(upload.item.key, { ...c, ...patch }, workspace, 'author')).problems).toContainEqual(
            expect.objectContaining({ code: 'upload_unsupported' })
        )
    expect(execution).not.toHaveBeenCalled()
    expect(getHarness).not.toHaveBeenCalled()
    expect((await previewCard(upload.item.key, c, workspace, 'author')).rows).toEqual(upload.rows)
    const def = { ...definition([c]), harness: upload.item.key, visibility: 'personal' }
    await save(def)
    await refreshDashboard('board', workspace, {
        mod: { ...dash, materializeCached: jest.fn() },
        store,
        claim: { token: 'lease', definition: def, owner: 'author' }
    })
    expect(execution).toHaveBeenCalledTimes(3)
})

it('validates catalog kind and current, keeps an aliased current source visible under search, and hides unsafe pins', async () => {
    for (const params of [{ kind: 'other' }, { kind: ['bar'] }, { current: 'x'.repeat(301) }, { current: ['bad'] }])
        await expect(listHarnessQueries(record.name, workspace, params)).rejects.toMatchObject({ status: 422 })
    record.specialists.push({ name: 'copy', modules: [structuredClone(record.specialists[0].modules[0])] })
    const result = await listHarnessQueries(record.name, workspace, { kind: 'bar', current: 'copy:0:totals', q: 'does not match' })
    expect(result.queries).toHaveLength(1)
    expect(result.queries[0]).toMatchObject({ current: true, copies: 2, compatibility: { compatible: true } })
    const b = record.specialists[0].modules[0]
    b.inputs.pinnedQueries[0].needsRetest = true
    record.specialists[1].modules[0].inputs.pinnedQueries[0].params = [{ name: 'private', type: 'text', secure: true }]
    expect((await sources(record.name, workspace)).sources).toEqual([])
    const unavailable = {
        id: 'card',
        kind: 'bar',
        title: 'Synthetic totals',
        source: 'analyst:0:totals',
        hash: 'a'.repeat(64),
        scope: 'Synthetic records',
        params: {},
        valueField: 'amount',
        labelField: 'region',
        x: 0,
        y: 0
    }
    record.workspaceId = 'other'
    await expect(validateCard(record.name, unavailable, workspace)).rejects.toMatchObject({ statusCode: 404 })
})

it('validates filter-only edits against complete legacy metadata without discovering columns', async () => {
    const b = record.specialists[0].modules[0]
    const p = b.inputs.pinnedQueries[0]
    p.sql = 'SELECT region, amount FROM example.summary WHERE region = :region LIMIT 100'
    p.params = [{ name: 'region', type: 'text', default: 'EMEA', allowedValues: ['EMEA', 'AMER'] }]
    p.testedColumns = []
    sign(b)
    const previous = dash.validateDefinition(definition())
    const filters = [
        { id: 'region', label: 'Region', control: 'value', scope: 'dashboard', targets: [{ cardId: 'card', param: 'region' }] }
    ]
    const next = { ...previous, filters }
    await checkedDashboard(next, workspace, previous)
    expect(discover.mock.calls[0][2].cards).toEqual([])
    expect(reader).not.toHaveBeenCalled()
    await expect(
        checkedDashboard({ ...next, filters: [{ ...filters[0], targets: [{ cardId: 'card', param: 'absent' }] }] }, workspace, previous)
    ).rejects.toMatchObject({ statusCode: 422, problems: [expect.objectContaining({ code: 'filter_param_undeclared' })] })
    expect(reader).not.toHaveBeenCalled()
})

it('params-only saves preserve every binding and validate new arguments without any reader call', async () => {
    const b = record.specialists[0].modules[0],
        p = b.inputs.pinnedQueries[0]
    p.sql = 'SELECT region, amount FROM example.summary WHERE region = :region LIMIT 100'
    p.params = [{ name: 'region', type: 'text', default: 'EMEA', allowedValues: ['EMEA', 'AMER'] }]
    p.testedColumns = []
    sign(b)
    const previous = dash.validateDefinition({
        ...definition(),
        filters: [{ id: 'region', label: 'Region', control: 'value', scope: 'dashboard', targets: [{ cardId: 'card', param: 'region' }] }]
    })
    store.get.mockResolvedValue({ definition: previous, revision: 1 })
    const next = { ...previous, cards: previous.cards.map((c: any) => ({ ...c, params: { region: 'AMER' } })) }
    await saveDashboardDefinition({ params: { id: 'board' }, user: { id: 'author' } } as any, workspace, next, 1, { paramsOnly: true })
    expect((discover.mock.calls[0] as unknown[])[5]).toEqual({ skipColumnDiscovery: true })
    expect(discover.mock.calls[0][2].cards).toEqual([])
    expect(saved).toHaveBeenCalledWith('board', workspace, 'author', next, 1)
    expect(reader).not.toHaveBeenCalled()
    getHarness.mockClear()
    for (const patch of [
        { source: 'other' },
        { valueField: 'other' },
        {
            lookup: {
                source: 'other',
                hash: 'a'.repeat(64),
                params: {},
                leftKey: 'region',
                rightKey: 'region',
                field: 'amount',
                alias: 'other'
            }
        }
    ]) {
        await expect(
            checkedDashboard({ ...next, cards: [{ ...next.cards[0], ...patch }] }, workspace, previous, false, { paramsOnly: true })
        ).rejects.toMatchObject({ statusCode: 422 })
    }
    expect(getHarness).not.toHaveBeenCalled()
})

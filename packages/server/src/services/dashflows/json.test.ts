import { validateDashboardJson } from '.'

const harness = 'sample-sales'
const workspace = 'team-a'
const record = { name: harness, workspaceId: workspace, chatflowId: 'canvas', orphaned: false }
const source = { key: 'analyst:0:totals', hash: 'a'.repeat(64), columns: [{ name: 'amount', type: 'numeric' }] }
const lookup = { key: 'analyst:0:regions', hash: 'b'.repeat(64), columns: [{ name: 'region', type: 'text' }] }
const layout = { id: 'sales', title: 'Revenue', kind: 'metric', x: 0, y: 0 }
const binding = { id: layout.id, source: source.key, valueField: 'amount', params: { period: 'quarter' }, scope: 'All regions' }
const card = { ...layout, ...binding, hash: source.hash }
const definition = { title: 'Sales', harness, cards: [card] }
const bound = { harness, template: { format: 'cuttlely.dashflow-layout.v1', title: 'Sales', cards: [layout] }, bindings: [binding] }
const privateDesign = { ...definition, visibility: 'personal', intervalSeconds: 0 }
const getHarness = jest.fn(async (_name: string, _workspace: string) => record)
const versions = jest.fn(async (item: typeof record, _workspace: string, _cards?: unknown) => item)
const openUpload = jest.fn()
const read = jest.fn()
const resolve = jest.fn()
const mod = {
    catalogAsync: jest.fn(async (_record: typeof record, _options?: unknown) => [source, lookup]),
    validateDefinition: jest.fn((input: unknown) => input),
    bindLayoutTemplate: jest.fn(() => privateDesign),
    validateBindings: jest.fn((): Array<{ cardId: string; field: string; code: string; message: string }> => []),
    validateFilters: jest.fn(() => []),
    dashStore: jest.fn(),
    materialize: jest.fn(),
    materializeCached: jest.fn()
}

jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: (name: string, ws: string) => getHarness(name, ws) },
    loadHarness: async (file: string) => {
        if (file !== './dashflows.mjs') throw new Error('Unexpected execution bridge')
        return mod
    }
}))
jest.mock('./datasets', () => ({
    withDatasetVersions: (...args: Parameters<typeof versions>) => versions(...args),
    openUpload: (...args: unknown[]) => openUpload(...args)
}))
jest.mock('./discovery', () => ({ designReader: () => read, resolveBindings: (...args: unknown[]) => resolve(...args) }))
jest.mock('../../identity/rbac', () => ({}))
jest.mock('../../settings/runs', () => ({}))
jest.mock('../../utils/logger', () => ({}))
jest.mock('./audit', () => ({}))

beforeEach(() => jest.clearAllMocks())

// Even an invalid or dynamically shaped source must never fall through to preview, execution, save or publish.
afterEach(() => {
    for (const fn of [read, resolve, openUpload, mod.materialize, mod.materializeCached, mod.dashStore]) expect(fn).not.toHaveBeenCalled()
})

it('checks existing pins and arguments against the active workspace, defaulting to a private manual draft', async () => {
    const result = await validateDashboardJson(definition, workspace)
    expect(result).toEqual(privateDesign)
    expect(definition).not.toHaveProperty('visibility')
    expect(getHarness).toHaveBeenCalledWith(harness, workspace)
    expect(versions).toHaveBeenCalledWith(record, workspace, definition.cards)
    expect(mod.catalogAsync).toHaveBeenCalledWith(record, expect.objectContaining({ keys: [source.key] }))
    expect(mod.validateBindings).toHaveBeenCalledWith(privateDesign, [source, lookup], { filters: false })
    expect(mod.validateFilters).toHaveBeenCalledWith(privateDesign, [source, lookup])
})

it('binds a layout with the destination catalog then rechecks the pinned result', async () => {
    expect(await validateDashboardJson(bound, workspace)).toEqual(privateDesign)
    expect(mod.bindLayoutTemplate).toHaveBeenCalledWith(bound.template, harness, bound.bindings, [source, lookup])
    expect(mod.validateDefinition).toHaveBeenCalledWith(privateDesign)
    expect(mod.validateBindings).toHaveBeenCalledWith(privateDesign, [source, lookup], { filters: false })
    for (const [name, ws] of getHarness.mock.calls) expect([name, ws]).toEqual([harness, workspace])
})

it('declines sharing, schedules, uploads, external identities and records before opening any source', async () => {
    for (const input of [
        null,
        [],
        'text',
        { ...bound, workspaceId: 'team-b' },
        { ...definition, cards: [{ ...card, review: { resolved: true, messages: ['private'] } }] },
        { ...definition, blocks: [{ kind: 'image' }] },
        { ...definition, blocks: [{ kind: 'text', src: 'unexpected' }] },
        ...[
            { harness: '' },
            { harness: 'upload:private' },
            { harness: 'x'.repeat(301) },
            { intervalSeconds: 604800 },
            { refreshOnOpenSeconds: 3600 },
            { visibility: 'team' },
            { audience: {} },
            { delivery: 'weekly' },
            { rows: [] },
            { snapshot: {} },
            { sql: 'SELECT 1' },
            { ownerId: 'other' },
            { workspaceId: 'team-b' }
        ].map((patch) => ({ ...definition, ...patch }))
    ]) {
        await expect(validateDashboardJson(input, workspace)).rejects.toMatchObject({ statusCode: 422 })
    }
    expect(getHarness).not.toHaveBeenCalled()
    expect(mod.catalogAsync).not.toHaveBeenCalled()
})

it('does not retry a hidden harness or resolve another team’s catalog', async () => {
    for (const input of [definition, bound]) {
        getHarness.mockRejectedValueOnce(Object.assign(new Error('Team harness not found.'), { statusCode: 404 }))
        await expect(validateDashboardJson(input, 'team-b')).rejects.toMatchObject({ statusCode: 404 })
    }
    expect(getHarness.mock.calls).toEqual([
        [harness, 'team-b'],
        [harness, 'team-b']
    ])
    expect(versions).not.toHaveBeenCalled()
    expect(mod.catalogAsync).not.toHaveBeenCalled()
})

it('refuses orphaned and mismatched harness records before cataloging either import form', async () => {
    for (const input of [definition, bound]) {
        for (const team of [
            { ...record, orphaned: true },
            { ...record, workspaceId: 'team-b' }
        ]) {
            getHarness.mockResolvedValueOnce(team)
            await expect(validateDashboardJson(input, workspace)).rejects.toMatchObject({ statusCode: 404 })
        }
    }
    expect(versions).not.toHaveBeenCalled()
    expect(mod.catalogAsync).not.toHaveBeenCalled()
})

it('rejects missing and changed pins, including lookup sources', async () => {
    for (const patch of [
        { source: 'unknown' },
        { hash: 'c'.repeat(64) },
        { lookup: { source: lookup.key, hash: source.hash, params: {} } }
    ]) {
        await expect(validateDashboardJson({ ...definition, cards: [{ ...card, ...patch }] }, workspace)).rejects.toMatchObject({
            statusCode: 409
        })
    }
    expect(mod.validateBindings).not.toHaveBeenCalled()
})

it('requires tested columns on both the main and lookup source instead of running a discovery query', async () => {
    for (const missing of [source, lookup]) {
        mod.catalogAsync.mockResolvedValueOnce([source, lookup].map((item) => (item === missing ? { ...item, columns: [] } : item)))
        const linked = { ...card, lookup: { source: lookup.key, hash: lookup.hash, params: {} } }
        await expect(validateDashboardJson({ ...definition, cards: [linked] }, workspace)).rejects.toMatchObject({ statusCode: 422 })
    }
    expect(mod.validateBindings).not.toHaveBeenCalled()
})

it('preserves validation problems but does not echo arbitrary layout binding errors', async () => {
    const problems = [{ cardId: card.id, field: 'valueField', code: 'unknown', message: 'Choose a tested column.' }]
    mod.validateBindings.mockReturnValueOnce(problems)
    await expect(validateDashboardJson(definition, workspace)).rejects.toMatchObject({ statusCode: 422, problems })
    mod.bindLayoutTemplate.mockImplementationOnce(() => {
        throw new Error('private details')
    })
    await expect(validateDashboardJson(bound, workspace)).rejects.toMatchObject({
        statusCode: 422,
        message: expect.not.stringContaining('private details')
    })
})

it('accepts related dashboard links exported with the design and still rejects unknown properties', async () => {
    const links = [{ label: 'Renewals overview', url: '/dashboards/renewals-overview' }]
    const result = await validateDashboardJson({ ...definition, links }, workspace)
    expect(result).toEqual({ ...privateDesign, links })
    expect(mod.validateDefinition).toHaveBeenCalledWith({ ...privateDesign, links })
    await expect(validateDashboardJson({ ...definition, unexpected: true }, workspace)).rejects.toMatchObject({ statusCode: 422 })
})

it.each(['light', 'dark'])('accepts the meeting brief style %s exported with the design', async (briefStyle) => {
    const result = await validateDashboardJson({ ...definition, briefStyle }, workspace)
    expect(result).toEqual({ ...privateDesign, briefStyle })
    expect(mod.validateDefinition).toHaveBeenCalledWith({ ...privateDesign, briefStyle })
    await expect(validateDashboardJson({ ...definition, briefStyle, allowPublicCsvExport: true }, workspace)).rejects.toMatchObject({
        statusCode: 422
    })
})

it('rejects a meeting brief style outside light and dark', async () => {
    mod.validateDefinition.mockImplementationOnce(() => {
        throw new Error('Invalid meeting brief style.')
    })
    await expect(validateDashboardJson({ ...definition, briefStyle: 'neon' }, workspace)).rejects.toBeDefined()
})

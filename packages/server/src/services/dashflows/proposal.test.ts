import { proposeDashboard, suggestFileDesign, testDesigner } from './proposal'
import harnesses, { contextFor } from '../harnesses'
import { withDatasetVersions } from './datasets'
import { chatModelAsk } from '../builder/model'
jest.mock('../builder/model', () => ({ chatModelAsk: jest.fn() }))
const mockAssertCredential = jest.fn()
const mockListKeys = jest.fn()
jest.mock('../credentials', () => ({
    __esModule: true,
    default: { assertCredentialInWorkspace: mockAssertCredential, getAllCredentials: mockListKeys }
}))
jest.mock('./datasets', () => ({
    withDatasetVersions: jest.fn(),
    datasetSchema: jest.fn(),
    datasetEditor: jest.fn(),
    sameDatasetConnection: jest.fn()
}))
jest.mock('../harnesses', () => ({
    __esModule: true,
    default: { getHarness: jest.fn() },
    contextFor: jest.fn(async () => ({ componentNodes: {}, flowOptions: {} })),
    loadHarness: jest.fn(async () => mockEngine)
}))
const source = {
    key: 'local',
    hash: 'a'.repeat(64),
    columns: [
        { name: 'acv', type: 'numeric' },
        { name: 'region', type: 'text' }
    ],
    params: []
}
const legacy = {
    ...source,
    name: 'sales',
    specialist: 'analyst',
    bindingIndex: 1,
    columns: [] as typeof source.columns,
    purpose: 'Bookings'
}
const mockDesigner = jest.fn(async (_ws: string): Promise<any> => ({}))
const mockEngine = {
    dashStore: () => ({ designerSettings: mockDesigner }),
    describeAggregate: jest.fn(() => ({ field: 'acv', operation: 'SUM', alias: 'sum_acv' })),
    DashFlowError: class extends Error {
        constructor(message: string, public status: number) {
            super(message)
        }
    },
    catalog: () => [legacy],
    async catalogAsync(_record: unknown, options?: { requireColumns?: boolean }) {
        return options?.requireColumns ? this.eligibleCardSources() : this.catalog()
    },
    sourceFor: () => ({ pin: legacy }),
    checkSourceArguments: jest.fn(),
    discoverColumns: jest.fn((_result, _pin, _ref, fields) => fields),
    validateSnapshot: jest.fn(),
    executeSpecialistTool: jest.fn(async (_h, _s, _n, _p, options) => {
        options.flowOptions.captureDashflowColumns(source.columns)
        return { rows: [{ region: 'Private example', acv: 325 }], _cuttlelyTraceSql: 'SELECT private FROM synthetic' }
    }),
    materialize: jest.fn(async (_one, _record, read) => ({ cards: [await read(legacy, {})] })),
    eligibleCardSources: () => [source],
    validateDefinition: (d: any) => d,
    validateBindings: jest.fn(() => [])
}
const teamHarness = { name: 'fixture', workspaceId: 'A', chief: { model: { credential: 'team-model', nodeName: 'fixtureChat' } } }
const plan = { source: 0, title: 'Regional sales', operation: 'SUM', field: 'acv', dimension: 'region' }
const request = {
    harness: 'fixture',
    sources: [{ source: source.key, hash: source.hash, params: {} }],
    maxCards: 4,
    question: 'Total ACV by region and overall'
}
const response = (body: any) => {
    const model = jest.fn(async () => JSON.stringify(body))
    ;(chatModelAsk as jest.Mock).mockResolvedValue(model)
    return model
}
beforeEach(() => {
    jest.clearAllMocks()
    ;(harnesses.getHarness as jest.Mock).mockResolvedValue(teamHarness)
})
it('returns an editable validated multi-card dashboard with explicit metrics and no data reads', async () => {
    response({ title: 'Sales', cards: [plan, { ...plan, title: 'Overall', dimension: null }] })
    const r = await proposeDashboard(request, 'A')
    expect(withDatasetVersions).toHaveBeenCalledWith(teamHarness, 'A', request.sources)
    if (!('definition' in r)) throw new Error('Expected a dashboard proposal')
    expect(r.definition.cards[0].aggregateSql).toBe('SELECT region, SUM(acv) AS sum_acv FROM source GROUP BY region')
    expect(r.definition.cards[0].scope).toContain('SUM(acv) by region')
    expect(r.definition.cards[1].kind).toBe('metric')
    expect(mockEngine.validateBindings).toHaveBeenCalledTimes(2)
})
it('rejects cross-team and obsolete sources before asking the model', async () => {
    await expect(proposeDashboard(request, 'B')).rejects.toMatchObject({ statusCode: 404 })
    await expect(proposeDashboard({ ...request, sources: [{ ...request.sources[0], hash: 'stale' }] }, 'A')).rejects.toMatchObject({
        statusCode: 409
    })
    expect(chatModelAsk).not.toHaveBeenCalled()
})
it('bounds generation to one attempt, rejects unsupported actions and requests clarification', async () => {
    for (const invalid of [
        { ...plan, publish: true },
        { ...plan, field: 'another_dataset' },
        { ...plan, source: 1 }
    ]) {
        const ask = response({ title: 'Sales', cards: [invalid] })
        await expect(proposeDashboard(request, 'A')).rejects.toMatchObject({ statusCode: 422 })
        expect(ask).toHaveBeenCalledTimes(1)
    }
    const clarification = 'Which measure represents sales?'
    response({ clarification })
    await expect(proposeDashboard(request, 'A')).resolves.toEqual({ clarification })
})

it('proposes an office dashboard with source points, grouped median trend and a pipeline', async () => {
    response({
        title: 'Sales',
        theme: 'office',
        cards: [
            { ...plan, kind: 'trend', operation: 'MEDIAN' },
            { ...plan, kind: 'pipeline' },
            { ...plan, kind: 'scatter', operation: 'ROW', dimension: 'acv' },
            { ...plan, kind: 'table', operation: 'ROW', dimension: null, field: '*' }
        ]
    })
    const proposal = await proposeDashboard(request, 'A')
    if (!('definition' in proposal)) throw new Error('Expected a dashboard proposal')
    const { definition } = proposal
    expect(definition.theme).toBe('office')
    expect(definition.cards[0].aggregateSql).toContain('MEDIAN(acv)')
    expect(definition.cards.map((c: any) => c.kind)).toEqual(['trend', 'pipeline', 'scatter', 'table'])
    expect(definition.cards[2].aggregateSql).toBeUndefined()
    for (const invalid of [
        { ...plan, kind: 'scatter' },
        { ...plan, kind: 'pipeline', dimension: null }
    ]) {
        response({ title: 'Sales', cards: [invalid] })
        await expect(proposeDashboard(request, 'A')).rejects.toMatchObject({ statusCode: 422 })
    }
})

const editRequest = {
    mode: 'edit',
    harness: 'fixture',
    question: 'Make Regional totals full width',
    dashboard: { title: 'Sales', theme: 'office', cards: [{ title: 'Regional totals', kind: 'bar', size: 'standard', comparison: false }] }
}
it('plans edits using presentation metadata and the team model only', async () => {
    const edits = [
        { target: 0, field: 'size', value: 'full' },
        { target: 'dashboard', field: 'theme', value: 'light' }
    ]
    const ask = response({ edits })
    const card = { ...editRequest.dashboard.cards[0], params: { region: 'PRIVATE_VALUE' }, sql: 'PRIVATE_SQL' }
    await expect(proposeDashboard({ ...editRequest, dashboard: { ...editRequest.dashboard, cards: [card] } }, 'A')).resolves.toEqual({
        edits
    })
    expect(JSON.stringify(ask.mock.calls)).not.toMatch(/PRIVATE_VALUE|PRIVATE_SQL/)
    expect(withDatasetVersions).not.toHaveBeenCalled()
    await expect(proposeDashboard(editRequest, 'B')).rejects.toMatchObject({ statusCode: 404 })
    expect(ask).toHaveBeenCalledTimes(1)
})
it('rejects invalid targets, conflicting removals and changes outside presentation', async () => {
    for (const edits of [
        [{ target: 4, field: 'size', value: 'full' }],
        [{ target: 0, field: 'aggregateSql', value: 'changed' }],
        [{ target: 'dashboard', field: 'audience', value: 'everyone' }],
        [
            { target: 0, field: 'remove', value: true },
            { target: 0, field: 'title', value: 'Sales' }
        ],
        [{ target: 0, field: 'kind', value: 'scatter' }]
    ]) {
        response({ edits })
        await expect(proposeDashboard(editRequest, 'A')).rejects.toMatchObject({ statusCode: 422 })
    }
    response({ edits: [{ target: 0, field: 'kind', value: 'trend' }] })
    const comparison = { ...editRequest.dashboard.cards[0], comparison: true }
    await expect(
        proposeDashboard({ ...editRequest, dashboard: { ...editRequest.dashboard, cards: [comparison] } }, 'A')
    ).rejects.toMatchObject({ statusCode: 422 })
})
it('supports edits at the card limit and returns clarifications without edits', async () => {
    const dashboard = { ...editRequest.dashboard, cards: Array(12).fill(editRequest.dashboard.cards[0]) }
    const edits = [{ target: 11, field: 'remove', value: true }]
    response({ edits })
    await expect(proposeDashboard({ ...editRequest, dashboard }, 'A')).resolves.toEqual({ edits })
    response({ clarification: 'Which of the two Sales cards do you mean?' })
    await expect(proposeDashboard(editRequest, 'A')).resolves.toEqual({ clarification: expect.any(String) })
})

describe('harness discovery', () => {
    const auto = { ...request, sources: [], discover: true }
    const fallback = {
        name: 'exploratory_analyst',
        model: { credential: 'team-specialist', nodeName: 'fixtureChat', inputs: { reasoning: 'high' } }
    }
    const select = { sources: [{ source: 0, params: {} }] }
    const layout = {
        title: 'Sales',
        cards: [plan, { ...plan, title: 'Deal list', kind: 'table', field: '*', operation: 'ROW', dimension: null }]
    }
    beforeEach(() => {
        ;(withDatasetVersions as jest.Mock).mockResolvedValue(teamHarness)
    })
    it('reads a legacy pin once and keeps row values and SQL out of both model prompts', async () => {
        const ask = jest.fn().mockResolvedValueOnce(JSON.stringify(select)).mockResolvedValueOnce(JSON.stringify(layout))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        const draft = await proposeDashboard(auto, 'A')
        expect(draft).toMatchObject({
            definition: { title: 'Sales' },
            schemas: [{ columns: source.columns }],
            previews: [{ count: 1 }, { rows: [{ region: 'Private example', acv: 325 }] }]
        })
        expect(JSON.stringify(ask.mock.calls)).not.toMatch(/Private example|SELECT private|team-model/)
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledWith(
            'fixture',
            'analyst',
            'sales',
            {},
            expect.objectContaining({ bindingIndex: 1 })
        )
        expect(legacy.columns).toEqual([])
    })
    it('uses the authorized exploratory model when the first plan has a gap', async () => {
        ;(harnesses.getHarness as jest.Mock).mockResolvedValue({ ...teamHarness, specialists: [fallback] })
        const ask = jest
            .fn()
            .mockResolvedValueOnce(JSON.stringify({ clarification: 'Which source?' }))
            .mockResolvedValueOnce(JSON.stringify(select))
            .mockResolvedValueOnce(JSON.stringify(layout))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        expect(await proposeDashboard(auto, 'A')).toMatchObject({ assistedBy: 'exploratory_analyst' })
        expect((chatModelAsk as jest.Mock).mock.calls[1][0]).toMatchObject({ credential: 'team-specialist', inputs: { reasoning: 'high' } })
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
    })
    it('rejects invalid model choices and cross-workspace access before executing anything', async () => {
        await expect(proposeDashboard(auto, 'B')).rejects.toMatchObject({ statusCode: 404 })
        expect(chatModelAsk).not.toHaveBeenCalled()
        for (const choice of [{ source: 1 }, { source: 0, sql: 'SELECT 1' }, { source: 0, params: [] }]) {
            response({ sources: [choice] })
            await expect(proposeDashboard(auto, 'A')).rejects.toMatchObject({ status: 422 })
        }
        expect(mockEngine.executeSpecialistTool).not.toHaveBeenCalled()
    })
})

it('binds a single dropped card to its requested chart type, rejecting a mismatched response', async () => {
    ;(withDatasetVersions as jest.Mock).mockResolvedValue(teamHarness)
    const single = { ...request, discover: true, sources: [], maxCards: 1, cardKind: 'donut' }
    const ask = jest.fn()
    ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
    for (const kind of ['bar', 'donut']) {
        ask.mockResolvedValueOnce(JSON.stringify({ sources: [{ source: 0 }] })).mockResolvedValueOnce(
            JSON.stringify({ title: 'Sales', cards: [{ ...plan, kind }] })
        )
    }
    await expect(proposeDashboard(single, 'A')).rejects.toMatchObject({ statusCode: 422 })
    expect(await proposeDashboard(single, 'A')).toMatchObject({ definition: { cards: [{ kind: 'donut' }] } })
    expect(ask.mock.calls.every(([messages]) => JSON.parse(messages[1].content).requestedKind === 'donut')).toBe(true)
})

it('restricts AI meeting priorities to actual cards and avoids sending data rows', async () => {
    const model = response({ indices: [0, 0] })
    const brief = { ...request, mode: 'brief', cards: [{ title: 'Revenue', kind: 'metric', rows: [{ amount: 'not-for-the-model' }] }] }
    await expect(proposeDashboard(brief, 'A')).resolves.toEqual({ indices: [0] })
    expect(JSON.stringify(model.mock.calls)).not.toContain('not-for-the-model')
    response({ indices: [3] })
    await expect(proposeDashboard(brief, 'A')).rejects.toThrow('match')
    await expect(proposeDashboard(brief, 'B')).rejects.toThrow('Team harness')
})

it('only drafts a single bounded SQL suggestion after the approved schema is loaded', async () => {
    const { datasetSchema } = await import('./datasets')
    const { suggestSource } = await import('./proposal')
    const args = { nodeId: 'node', relation: 'demo.sales', question: 'Summarize revenue' }
    const model = response({ title: 'Revenue', sql: 'SELECT sum(amount) AS amount FROM demo.sales LIMIT 1' })
    ;(datasetSchema as jest.Mock)
        .mockRejectedValueOnce(new Error('Not granted'))
        .mockResolvedValue({ name: 'demo.sales', columns: ['amount'] })
    await expect(suggestSource('fixture', 'A', args)).rejects.toThrow('Not granted')
    expect(model).not.toHaveBeenCalled()
    await expect(suggestSource('fixture', 'B', args)).rejects.toThrow('Team harness')
    await expect(suggestSource('fixture', 'A', args)).resolves.toMatchObject({ title: 'Revenue' })
    response({ title: 'Invalid', sql: 'SELECT 1; SELECT 1 LIMIT 1' })
    await expect(suggestSource('fixture', 'A', args)).rejects.toThrow('read-only')
})
it('selects a source only within the approved connection inventory and rechecks it', async () => {
    const { datasetEditor, datasetSchema } = await import('./datasets')
    const { suggestSource } = await import('./proposal')
    ;(datasetEditor as jest.Mock).mockResolvedValue({ connections: [{ nodeId: 'approved', relations: ['demo.sales'] }] })
    ;(datasetSchema as jest.Mock).mockResolvedValue({ name: 'demo.sales', columns: ['amount'] })
    ;(chatModelAsk as jest.Mock).mockResolvedValueOnce(async () => JSON.stringify({ index: 8 }))
    await expect(suggestSource('fixture', 'A', { question: 'Sales' })).rejects.toThrow('Select a table')
    expect(datasetSchema).not.toHaveBeenCalled()
    ;(chatModelAsk as jest.Mock).mockResolvedValueOnce(async () => JSON.stringify({ index: 0 }))
    response({ title: 'Sales', sql: 'SELECT amount FROM demo.sales LIMIT 100' })
    await expect(suggestSource('fixture', 'A', { question: 'Sales' })).resolves.toMatchObject({
        nodeId: 'approved',
        relation: 'demo.sales'
    })
    expect(datasetSchema).toHaveBeenCalledWith(teamHarness, 'A', 'approved', 'demo.sales')
})

it('collapses duplicate tables in discovery but asks before choosing between different connections', async () => {
    const { datasetEditor, datasetSchema, sameDatasetConnection } = await import('./datasets')
    const { suggestSource } = await import('./proposal')
    ;(datasetEditor as jest.Mock).mockResolvedValue({
        connections: [
            { nodeId: 'a', relations: ['demo.sales'] },
            { nodeId: 'b', relations: ['demo.sales', 'demo.orders'] }
        ]
    })
    ;(sameDatasetConnection as jest.Mock).mockReturnValue(false)
    ;(chatModelAsk as jest.Mock).mockResolvedValueOnce(async () => JSON.stringify({ index: 0 }))
    await expect(suggestSource('fixture', 'A', { question: 'Sales' })).resolves.toMatchObject({
        clarification: expect.stringContaining('different connections')
    })
    expect(datasetSchema).not.toHaveBeenCalled()
    ;(datasetSchema as jest.Mock).mockResolvedValue({ name: 'demo.orders', columns: ['amount'] })
    ;(chatModelAsk as jest.Mock).mockResolvedValueOnce(async () => JSON.stringify({ index: 1 }))
    response({ title: 'Orders', sql: 'SELECT amount FROM demo.orders LIMIT 100' })
    await expect(suggestSource('fixture', 'A', { question: 'Totals' })).resolves.toMatchObject({ nodeId: 'b', relation: 'demo.orders' })
})

describe('Chromata guided exploration', () => {
    const auto = { ...request, discover: true, sources: [] }
    const assistant = { name: 'exploratory_analyst', model: { credential: 'specialist', nodeName: 'fixtureChat' } }
    beforeEach(() => {
        ;(harnesses.getHarness as jest.Mock).mockResolvedValue({ ...teamHarness, specialists: [assistant] })
        ;(withDatasetVersions as jest.Mock).mockResolvedValue(teamHarness)
    })
    it('tries another approved binding on a harness without a catch-all role, keeping failed reads visible', async () => {
        ;(harnesses.getHarness as jest.Mock).mockResolvedValue(teamHarness)
        const alternative = { ...legacy, key: 'other', name: 'backup' }
        const inventory = jest.spyOn(mockEngine, 'catalog').mockReturnValue([legacy, alternative])
        mockEngine.materialize.mockImplementationOnce(async (_one, _record, read) => ({ cards: [await read(alternative, {})] }))
        mockEngine.executeSpecialistTool.mockRejectedValueOnce(new Error('private failure detail'))
        const ask = jest
            .fn()
            .mockResolvedValueOnce(JSON.stringify({ sources: [{ source: 0 }] }))
            .mockResolvedValueOnce(JSON.stringify({ sources: [{ source: 1 }] }))
            .mockResolvedValueOnce(JSON.stringify({ title: 'Alternative', cards: [plan] }))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        try {
            const result: any = await proposeDashboard({ ...auto, question: 'Regional comparison' }, 'A')
            expect(result.definition.cards[0].source).toEqual('other')
            expect(result.review).toMatchObject({ reads: 2, recovered: 1 })
            expect(result.unavailable).toEqual(['sales'])
            expect(JSON.parse(ask.mock.calls[1][0][1].content).catalog.map((c: any) => c.name)).toEqual(['backup'])
            expect(JSON.stringify(ask.mock.calls)).not.toContain('private failure detail')
        } finally {
            inventory.mockRestore()
        }
    })
    it('keeps a working metric when another topic needs the specialist, deduplicates shared cards and never re-reads a binding', async () => {
        const choose = JSON.stringify({ sources: [{ source: 0 }] })
        const total = { ...plan, title: 'All revenue', dimension: null }
        const ask = jest
            .fn()
            .mockResolvedValueOnce(choose)
            .mockResolvedValueOnce(JSON.stringify({ title: 'Weekly review', cards: [total], uncovered: ['Regional distribution'] }))
            .mockResolvedValueOnce(choose)
            .mockResolvedValueOnce(JSON.stringify({ title: 'Analysis', cards: [{ ...total, title: 'Duplicate' }, plan] }))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        const result: any = await proposeDashboard(auto, 'A')
        expect(result.definition.title).toBe('Weekly review')
        expect(result.definition.cards.map((c: any) => c.title)).toEqual(['All revenue', 'Regional sales'])
        expect(result.previews.map((p: any) => p.cardId)).toEqual(result.definition.cards.map((c: any) => c.id))
        expect(new Set(result.previews.map((p: any) => p.cardId)).size).toBe(2)
        expect(result.schemas).toHaveLength(1)
        expect(result.assistedBy).toBe(assistant.name)
        expect(JSON.stringify(ask.mock.calls[2])).toContain('Regional distribution')
        expect(JSON.stringify(ask.mock.calls)).not.toMatch(/Private example|SELECT private|team-model/)
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
    })
    it('salvages independent cards if a sibling references a nonexistent field and the specialist cannot help', async () => {
        const ask = jest
            .fn()
            .mockResolvedValueOnce(JSON.stringify({ sources: [{ source: 0 }] }))
            .mockResolvedValueOnce(JSON.stringify({ title: 'Report', cards: [plan, { ...plan, title: 'Incorrect', field: 'bogus' }] }))
            .mockResolvedValueOnce(JSON.stringify({ clarification: 'No more sources' }))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        const result: any = await proposeDashboard(auto, 'A')
        expect(result.definition.cards.map((c: any) => c.title)).toEqual(['Regional sales'])
        expect(result.unavailable).toContain('Incorrect')
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
    })
    it('does not mask an access refusal during recovery', async () => {
        const ask = jest
            .fn()
            .mockResolvedValueOnce(JSON.stringify({ sources: [{ source: 0 }] }))
            .mockResolvedValueOnce(JSON.stringify({ title: 'Report', cards: [plan], uncovered: ['Outstanding renewals'] }))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        mockAssertCredential
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new mockEngine.DashFlowError('Denied', 403))
        await expect(proposeDashboard(auto, 'A')).rejects.toMatchObject({ status: 403 })
    })
})

describe('Explore a measure', () => {
    const card = {
        id: 'mine',
        kind: 'metric',
        title: 'Bookings',
        params: {},
        source: source.key,
        hash: source.hash,
        aggregateSql: 'SELECT SUM(acv) AS sum_acv FROM source',
        valueField: 'sum_acv'
    }
    const ask = { mode: 'breakdown', harness: 'fixture', question: 'Break that down by region', card }
    it('can only change the grouping and previews the pinned source once', async () => {
        const model = response({ dimension: 'region' })
        const r: any = await proposeDashboard(ask, 'A')
        expect(r.definition.cards[0]).toMatchObject({
            kind: 'bar',
            source: card.source,
            hash: card.hash,
            params: card.params,
            aggregateSql: 'SELECT region, SUM(acv) AS sum_acv FROM source GROUP BY region'
        })
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(model.mock.calls)).not.toMatch(/Private example|SELECT|325|params|sum_acv/)
    })
    it('blocks forged scope and stale sources before reading', async () => {
        await expect(proposeDashboard(ask, 'B')).rejects.toMatchObject({ statusCode: 404 })
        await expect(proposeDashboard({ ...ask, card: { ...card, hash: 'old' } }, 'A')).rejects.toMatchObject({ status: 409 })
        expect(mockEngine.executeSpecialistTool).not.toHaveBeenCalled()
        expect(chatModelAsk).not.toHaveBeenCalled()
    })
    it.each([{ dimension: 'secret' }, { dimension: 'region', sql: 'SELECT *' }, { dimension: 'region', params: {} }])(
        'refuses an untrusted grouping %j',
        async (choice) => {
            response(choice)
            await expect(proposeDashboard(ask, 'A')).rejects.toMatchObject({ statusCode: 422 })
            expect(mockEngine.materialize).not.toHaveBeenCalled()
        }
    )
})

describe('private file design', () => {
    const file = {
        question: 'Group by region',
        columns: source.columns.map((c) => ({ ...c, sample: 'excluded example' })),
        rows: [['private cell']]
    }
    const design = {
        title: 'Sales by region',
        cards: [
            { operation: 'SUM', measure: 'acv', group: 'region', chart: 'bar' },
            { operation: 'MEDIAN', measure: 'acv', group: null, chart: 'metric' }
        ]
    }
    const model = { nodeName: 'fixtureChat', credential: 'team-model', modelName: 'test-model' }
    const nodes = { componentNodes: { fixtureChat: { category: 'Chat Models', credential: { credentialNames: ['localKey'] } } } }
    it('checks the model with a synthetic prompt and keeps provider errors private', async () => {
        ;(contextFor as jest.Mock).mockResolvedValue({ ...nodes, flowOptions: {} })
        mockListKeys.mockResolvedValue([{ id: model.credential, credentialName: 'localKey' }])
        const ask = jest.fn().mockResolvedValueOnce('{"kind":"trend"}').mockRejectedValueOnce(new Error('private provider error'))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        await expect(testDesigner(model, 'A')).resolves.toBeUndefined()
        expect(ask.mock.calls[0][0][1].content).toEqual('For a chart showing sales over time, return exactly {"kind":"trend"}.')
        await expect(testDesigner(model, 'A')).rejects.toThrow(
            'The model did not return a valid test chart. Check the credential and model name.'
        )
    })
    it('sends only the question and typed headings using a compatible workspace model without a harness', async () => {
        ;(contextFor as jest.Mock).mockResolvedValueOnce(nodes)
        mockListKeys.mockResolvedValueOnce([{ id: model.credential, credentialName: 'localKey' }])
        const ask = response(design)
        expect(await suggestFileDesign({ ...file, model }, 'A')).toEqual(design)
        expect(mockAssertCredential).toHaveBeenCalledWith(model.credential, 'A')
        expect(mockListKeys).toHaveBeenCalledWith(undefined, 'A')
        expect(JSON.stringify(ask.mock.calls)).not.toMatch(/private cell|excluded example|team-model/)
        expect(harnesses.getHarness).not.toHaveBeenCalled()
    })
    it('sends Sol High for the workspace designer and synthetic model check without changing the harness model', async () => {
        const sol = { nodeName: 'chatOpenAI', credential: 'design-key', modelName: 'gpt-6.2-sol' }
        const components = { chatOpenAI: nodes.componentNodes.fixtureChat }
        ;(contextFor as jest.Mock).mockResolvedValue({ componentNodes: components, flowOptions: {} })
        mockListKeys.mockResolvedValue([{ id: sol.credential, credentialName: 'localKey' }])
        mockDesigner.mockResolvedValueOnce({ designerModel: sol })
        try {
            response({ kind: 'trend' })
            await testDesigner(sol, 'A')
            response({ title: 'Sales', cards: [plan] })
            await proposeDashboard(request, 'A')
            expect(chatModelAsk).toHaveBeenCalledTimes(2)
            for (const [config] of (chatModelAsk as jest.Mock).mock.calls) {
                expect(config).toEqual({
                    name: 'chatOpenAI',
                    credential: 'design-key',
                    inputs: { modelName: 'gpt-6.2-sol', reasoning: true, reasoningEffort: 'high' }
                })
            }
            expect(teamHarness.chief.model.credential).toBe('team-model')
        } finally {
            mockListKeys.mockReset()
        }
    })
    it('uses the owner model for both files and harness design, rechecking access without silent fallback', async () => {
        const override = { ...model, credential: 'design-key' }
        const settings = { designerModel: override }
        const options = { ...nodes, flowOptions: {} }
        mockDesigner
            .mockResolvedValueOnce(settings)
            .mockResolvedValueOnce(settings)
            .mockResolvedValueOnce(settings)
            .mockResolvedValueOnce(settings)
        ;(contextFor as jest.Mock).mockResolvedValue(options)
        mockListKeys.mockResolvedValue([{ id: 'design-key', credentialName: 'localKey' }])
        try {
            const ask = response(design)
            expect(await suggestFileDesign(file, 'A')).toEqual(design)
            expect(JSON.stringify(ask.mock.calls)).not.toMatch(/design-key|private cell/)
            expect(chatModelAsk).toHaveBeenCalledWith(
                { name: 'fixtureChat', credential: 'design-key', inputs: { modelName: 'test-model', temperature: 0 } },
                nodes.componentNodes,
                {}
            )
            response({ title: 'Sales', cards: [plan] })
            await proposeDashboard(request, 'A')
            expect(chatModelAsk).toHaveBeenLastCalledWith(expect.objectContaining({ credential: 'design-key' }), nodes.componentNodes, {})
            mockListKeys.mockResolvedValue([])
            await expect(proposeDashboard(request, 'A')).rejects.toMatchObject({ statusCode: 403 })
            expect(chatModelAsk).toHaveBeenCalledTimes(2)
            expect(mockDesigner.mock.calls.every(([ws]) => ws === 'A')).toBe(true)
        } finally {
            ;(contextFor as jest.Mock).mockResolvedValue({ componentNodes: {}, flowOptions: {} })
            mockListKeys.mockReset()
        }
    })
    it('rejects incompatible credentials before asking a model', async () => {
        ;(contextFor as jest.Mock).mockResolvedValueOnce(nodes)
        mockListKeys.mockResolvedValueOnce([{ id: model.credential, credentialName: 'otherKey' }])
        await expect(suggestFileDesign({ ...file, model }, 'A')).rejects.toThrow(/compatible workspace/)
        expect(chatModelAsk).not.toHaveBeenCalled()
    })
    it('checks a harness proposal against the selected columns', async () => {
        response({ ...design, cards: [{ ...design.cards[0], measure: 'missing' }] })
        await expect(suggestFileDesign({ ...file, harness: 'fixture' }, 'A')).rejects.toThrow(/selected columns/)
    })
})

it.each([
    { operation: 'SUM', measure: 'region', group: null, chart: 'metric' },
    { operation: 'MEDIAN', measure: 'acv', group: 'region', chart: 'donut' },
    { operation: 'SUM', measure: 'acv', group: 'region', chart: 'trend' },
    { operation: 'SUM', measure: 'acv', group: 'region', chart: 'bar', sql: 'untrusted' }
])('rejects a mixed design containing an invalid card', async (card) => {
    response({ title: 'Sales', cards: [{ operation: 'COUNT', measure: '*', group: null, chart: 'metric' }, card] })
    await expect(suggestFileDesign({ columns: source.columns, question: 'Design a dashboard', harness: 'fixture' }, 'A')).rejects.toThrow(
        /selected columns/
    )
})

describe('one-card intent', () => {
    const question = 'Add a donut graph of revenue at risk by region'
    const page = {
        title: 'Renewal risk',
        cards: [
            {
                title: 'At-risk ACV',
                source: legacy.key,
                hash: legacy.hash,
                params: { window: 'private-window' },
                aggregateSql: 'SELECT SUM(acv) AS sum_acv FROM source'
            }
        ]
    }
    const single = { mode: 'card', question, page, harness: 'fixture' }
    const layout = { title: 'Risk', cards: [{ ...plan, kind: 'donut', title: 'At-risk ACV by region' }] }
    function answers(...replies: any[]) {
        const ask = jest.fn()
        replies.forEach((reply) => ask.mockResolvedValueOnce(JSON.stringify(reply)))
        ;(chatModelAsk as jest.Mock).mockResolvedValue(ask)
        return ask
    }
    const originalRead = mockEngine.executeSpecialistTool.getMockImplementation()!
    const originalMaterialize = mockEngine.materialize.getMockImplementation()!
    beforeEach(() => {
        ;(withDatasetVersions as jest.Mock).mockResolvedValue(teamHarness)
        jest.spyOn(mockEngine, 'catalog').mockReturnValue([{ ...legacy, purpose: 'Only at-risk renewals', columns: source.columns }])
        mockEngine.executeSpecialistTool.mockImplementation(async () => ({
            rows: [{ region: 'Private example', acv: 325 }],
            _cuttlelyTraceSql: 'private'
        }))
        mockEngine.materialize.mockImplementation(async () => ({ cards: [{ rows: [{ region: 'North', sum_acv: '325' }] }] }))
    })
    afterEach(() => {
        mockEngine.executeSpecialistTool.mockImplementation(originalRead)
        mockEngine.materialize.mockImplementation(originalMaterialize)
        jest.restoreAllMocks()
    })
    it('requests a business decision before touching any data when the window is ambiguous', async () => {
        const clarification = 'Should I use the next 7, 30 or 90 days?'
        answers({ clarification })
        expect(await proposeDashboard(single, 'A')).toEqual({ clarification })
        expect(mockEngine.executeSpecialistTool).not.toHaveBeenCalled()
    })
    it('keeps account disambiguation in business terms', async () => {
        answers({ clarification: 'What is the verified Salesforce account ID?' })
        expect(await proposeDashboard(single, 'A')).toEqual({
            clarification: 'I could not verify the account. Which full account name or subsidiary should I use?'
        })
        expect(mockEngine.executeSpecialistTool).not.toHaveBeenCalled()
    })
    it('does not pass off total sales as risk, even if the chart title says risk', async () => {
        jest.spyOn(mockEngine, 'catalog').mockReturnValue([{ ...legacy, columns: source.columns }])
        answers({ sources: [{ source: 0 }], kind: 'donut' }, layout)
        expect(await proposeDashboard(single, 'A')).toMatchObject({ clarification: expect.stringMatching(/at-risk amount/) })
        expect(mockEngine.materialize).not.toHaveBeenCalled()
    })
    it('shows ranked amounts as bars even when both model steps suggest a donut', async () => {
        answers({ sources: [{ source: 0 }], kind: 'donut' }, layout)
        const result = await proposeDashboard({ ...single, question: 'Top 5 regions ranked by ACV at risk' }, 'A')
        expect(result).toMatchObject({ definition: { cards: [{ kind: 'bar', valueField: 'sum_acv' }] } })
    })
    it('can recover a failed report through a separately approved version with the same name', async () => {
        const first = { ...legacy, columns: source.columns }
        const other = { ...first, key: 'other', hash: 'b'.repeat(64), bindingIndex: 2 }
        jest.spyOn(mockEngine, 'catalog').mockReturnValue([first, other])
        mockEngine.executeSpecialistTool.mockRejectedValueOnce(new mockEngine.DashFlowError('synthetic sensitive failure detail', 422))
        const ask = answers({ sources: [{ source: 0 }] }, { sources: [{ source: 1 }] }, { title: 'Regional sales', cards: [plan] })
        const result = await proposeDashboard({ ...single, question: 'Sales by region' }, 'A')
        expect(result).toMatchObject({ definition: { cards: [{ source: 'other', hash: other.hash }] }, review: { reads: 2, recovered: 1 } })
        expect(JSON.parse(ask.mock.calls[1][0][1].content).catalog.map((c: any) => c.source)).toEqual([1])
        expect(JSON.stringify(ask.mock.calls)).not.toContain('synthetic sensitive failure detail')
    })
    it('carries an inferred chart across a layout that omitted its optional display type', async () => {
        answers({ sources: [{ source: 0 }], kind: 'donut' }, { title: 'Revenue at risk', cards: [plan] })
        expect(await proposeDashboard({ ...single, question: 'What share of revenue at risk belongs to each region?' }, 'A')).toMatchObject(
            { definition: { cards: [{ kind: 'donut' }] } }
        )
    })
    it('keeps an empty source from becoming a blank chart', async () => {
        mockEngine.materialize.mockResolvedValueOnce({ cards: [{ rows: [] }] })
        answers({ sources: [{ source: 0 }], kind: 'donut' }, layout)
        expect(await proposeDashboard(single, 'A')).toMatchObject({ clarification: expect.stringMatching(/no rows/) })
    })
    it('keeps the exact measure and inputs, using the default model without showing rows, SQL or input values', async () => {
        const ask = answers({ reuse: 0, kind: 'donut' }, layout)
        expect(await proposeDashboard(single, 'A')).toMatchObject({
            definition: {
                cards: [
                    {
                        kind: 'donut',
                        params: page.cards[0].params,
                        aggregateSql: 'SELECT region, SUM(acv) AS sum_acv FROM source GROUP BY region'
                    }
                ]
            },
            previews: [{ rows: [{ region: 'North', sum_acv: '325' }] }]
        })
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledWith(
            'fixture',
            'analyst',
            'sales',
            page.cards[0].params,
            expect.anything()
        )
        expect(mockEngine.executeSpecialistTool).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(ask.mock.calls)).not.toMatch(/private-window|Private example|SELECT SUM|team-model/)
        expect(JSON.parse(ask.mock.calls[0][0][1].content).page.cards[0].title).toBe('At-risk ACV')
        expect((chatModelAsk as jest.Mock).mock.calls.every(([model]) => model.credential === 'team-model')).toBe(true)
    })
    it('routes additions from Edit with AI to a checked preview without a second submission', async () => {
        answers({ addCard: true }, { sources: [{ source: 0 }], kind: 'donut' }, layout)
        expect(await proposeDashboard({ ...editRequest, question, page }, 'A')).toMatchObject({
            definition: { cards: [{ kind: 'donut' }] },
            previews: [{ count: 1 }]
        })
    })
    it('cannot reuse stale or unauthorized bindings, or change a pinned sum into a count', async () => {
        await expect(proposeDashboard(single, 'B')).rejects.toMatchObject({ statusCode: 404 })
        answers({ reuse: 0, kind: 'donut' })
        await expect(
            proposeDashboard({ ...single, page: { ...page, cards: [{ ...page.cards[0], hash: 'old' }] } }, 'A')
        ).rejects.toMatchObject({ statusCode: 409 })
        expect(mockEngine.executeSpecialistTool).not.toHaveBeenCalled()
        answers({ reuse: 0, kind: 'donut' }, { ...layout, cards: [{ ...layout.cards[0], operation: 'COUNT' }] })
        await expect(proposeDashboard(single, 'A')).rejects.toMatchObject({ statusCode: 422 })
    })
})

it('suggests regional Commit only on a granted connection and reuses its exact tested version for a donut', async () => {
    const { datasetEditor, datasetSchema } = await import('./datasets')
    const { suggestSource } = await import('./proposal')
    const { opportunityView } = await import('./regionalForecast')
    const question = 'Committed ACV broken up by region over the next 90 days. Include AMER, EMEA and APJ.'
    const body = { question, harness: 'fixture', mode: 'card', cardKind: 'donut', page: { title: 'Sales', cards: [] } }
    ;(withDatasetVersions as jest.Mock).mockResolvedValue(teamHarness)
    ;(datasetEditor as jest.Mock)
        .mockResolvedValueOnce({ connections: [] })
        .mockResolvedValue({ connections: [{ nodeId: 'granted', relations: [opportunityView] }] })
    ;(datasetSchema as jest.Mock).mockResolvedValue({
        name: opportunityView,
        columns:
            'forecast_category close_date total_acv reporting_region opportunity_theater source_deleted stage_name opportunity_name snapshot_refreshed_at opportunity_id'
                .split(' ')
                .map((c) => c + ' text')
    })
    await expect(suggestSource('fixture', 'A', { question })).rejects.toThrow('No approved tables')
    await expect(suggestSource('fixture', 'B', { question })).rejects.toThrow('Team harness')
    const suggestion: any = await suggestSource('fixture', 'A', { question })
    expect(suggestion.nodeId).toBe('granted')
    expect(datasetSchema).toHaveBeenCalledWith(teamHarness, 'A', 'granted', opportunityView)
    const selected = {
        ...source,
        key: 'dataset_ds_demo:0:ds_demo',
        columns: [
            { name: 'region', type: 'text' },
            { name: 'committed_acv', type: 'numeric' }
        ]
    }
    const catalog = jest.spyOn(mockEngine, 'catalog').mockReturnValue([{ ...legacy, name: 'pq_gtm_dash_forecast' }])
    const pin = jest.spyOn(mockEngine, 'sourceFor').mockReturnValue({ pin: { ...legacy, sql: suggestion.sql } as any })
    try {
        await expect(proposeDashboard(body, 'A')).resolves.toMatchObject({ clarification: expect.stringContaining('rolling forecast') })
        catalog.mockReturnValue([{ ...legacy, ...selected }])
        mockEngine.materialize.mockResolvedValueOnce({
            cards: [
                {
                    rows: [
                        { region: 'AMER', sum_committed_acv: '245' },
                        { region: 'APJ', sum_committed_acv: '390' }
                    ]
                }
            ]
        })
        await expect(proposeDashboard({ ...body, preferred: selected.key }, 'A')).resolves.toMatchObject({
            definition: { cards: [{ kind: 'donut', labelField: 'region', valueField: 'sum_committed_acv', source: selected.key }] }
        })
        mockEngine.materialize.mockResolvedValueOnce({ cards: [{ rows: [{ region: 'EMEA', sum_committed_acv: null }] }] })
        await expect(proposeDashboard(body, 'A')).resolves.toMatchObject({ clarification: expect.stringContaining('nonnegative') })
        expect(chatModelAsk).not.toHaveBeenCalled()
    } finally {
        catalog.mockRestore()
        pin.mockRestore()
    }
})

it('keeps the Grasp instructions with the task contract and refuses counting report containers', async () => {
    const catalog = jest
        .spyOn(mockEngine, 'catalogAsync')
        .mockResolvedValue([{ ...source, columns: [{ name: 'example_payload', type: 'jsonb' }] }])
    const ask = response({ title: 'Deals', cards: [{ source: 0, title: 'Deals', field: '*', operation: 'COUNT', dimension: null }] })
    try {
        await expect(proposeDashboard(request, 'A')).rejects.toThrow('reported count')
        expect(ask).toHaveBeenCalledWith([
            expect.objectContaining({
                role: 'system',
                content: expect.stringMatching(/packaged report[\s\S]*Task contract[\s\S]*editable dashboard/)
            }),
            expect.objectContaining({ role: 'user' })
        ])
    } finally {
        catalog.mockRestore()
    }
})

it('limits designer unit suggestions to typed measures and keeps counts numeric', async () => {
    const ask = response({
        title: 'Sales',
        cards: [
            { ...plan, unitHint: 'currency' },
            { ...plan, operation: 'COUNT', title: 'Records', unitHint: 'currency' },
            { ...plan, title: 'Other', operation: 'MAX', unitHint: '<img src=x>' }
        ]
    })
    const r = await proposeDashboard(request, 'A')
    if (!('definition' in r)) throw new Error('Expected a dashboard proposal')
    expect(r.definition.cards.map((c: any) => c.unitHint)).toEqual(['currency', undefined, undefined])
    expect(JSON.stringify(ask.mock.calls)).toContain('Never insert display symbols')
})

test('proposeEdits accepts a 72-card dashboard outline and rejects 73 cards', async () => {
    ;(harnesses.getHarness as jest.Mock).mockResolvedValue({
        id: 'h1',
        name: 'sales-harness',
        workspaceId: 'ws-1',
        visibility: 'team',
        chief: { model: { nodeName: 'chatOpenAI', credential: 'cred-1', inputs: { modelName: 'gpt-4o-mini' } } }
    })
    response({ clarification: 'Looks good.' })
    const makeCards = (count: number) =>
        Array.from({ length: count }, (_, i) => ({
            title: 'Card ' + i,
            kind: 'bar',
            size: 'standard',
            comparison: false
        }))
    const res72 = await proposeDashboard(
        {
            mode: 'edit',
            harness: 'sales-harness',
            question: 'Update the title',
            dashboard: { title: 'Mega Board', theme: 'default', cards: makeCards(72) }
        },
        'ws-1'
    )
    expect(res72).toEqual({ clarification: 'Looks good.' })
    await expect(
        proposeDashboard(
            {
                mode: 'edit',
                harness: 'sales-harness',
                question: 'Update the title',
                dashboard: { title: 'Too Big', theme: 'default', cards: makeCards(73) }
            },
            'ws-1'
        )
    ).rejects.toThrow(/Open a dashboard with cards to edit/)
})

test('proposeEdits applies a bulk edit across all 72 cards and bounds edit plans at 74 operations', async () => {
    ;(harnesses.getHarness as jest.Mock).mockResolvedValue({
        id: 'h1',
        name: 'sales-harness',
        workspaceId: 'ws-1',
        visibility: 'team',
        chief: { model: { nodeName: 'chatOpenAI', credential: 'cred-1', inputs: { modelName: 'gpt-4o-mini' } } }
    })
    const cards = Array.from({ length: 72 }, (_, i) => ({ title: 'Card ' + i, kind: 'bar', size: 'standard', comparison: false }))
    const request = (edits: unknown[]) => {
        response({ edits })
        return proposeDashboard(
            {
                mode: 'edit',
                harness: 'sales-harness',
                question: 'Make every chart wide',
                dashboard: { title: 'Mega Board', theme: 'default', cards }
            },
            'ws-1'
        )
    }
    const wide = Array.from({ length: 72 }, (_, i) => ({ target: i, field: 'size', value: 'full' }))
    await expect(request(wide)).resolves.toEqual({ edits: wide })
    const withDashboard = [
        ...wide,
        { target: 'dashboard', field: 'title', value: 'Wide Board' },
        { target: 'dashboard', field: 'theme', value: 'light' }
    ]
    await expect(request(withDashboard)).resolves.toEqual({ edits: withDashboard })
    await expect(request([...withDashboard, { target: 0, field: 'title', value: 'First' }])).rejects.toMatchObject({ statusCode: 422 })
})

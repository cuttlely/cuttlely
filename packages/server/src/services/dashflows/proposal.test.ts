import { proposeDashboard } from './proposal'
import harnesses from '../harnesses'
import { withDatasetVersions } from './datasets'
import { chatModelAsk } from '../builder/model'
jest.mock('../builder/model', () => ({ chatModelAsk: jest.fn() }))
jest.mock('../credentials', () => ({ __esModule: true, default: { assertCredentialInWorkspace: jest.fn() } }))
jest.mock('./datasets', () => ({ withDatasetVersions: jest.fn() }))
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
const mockEngine = { eligibleCardSources: () => [source], validateDefinition: (d: any) => d, validateBindings: jest.fn(() => []) }
const teamHarness = { workspaceId: 'A', chief: { model: { credential: 'team-model', nodeName: 'fixtureChat' } } }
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

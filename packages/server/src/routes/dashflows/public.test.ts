import express from 'express'
import request from 'supertest'
const accountId = '001000000000000AAA'
const publication: {
    definition: { harness: string }
    snapshot: { cards: Array<{ rows: Array<{ account_id: string; account_name: string }> }> }
    publicMode?: string
} = {
    definition: { harness: 'test-harness' },
    snapshot: { cards: [{ rows: [{ account_id: accountId, account_name: 'Synthetic company' }] }] }
}
const store = {
    publicAccess: jest.fn((): { id: string; workspace: string; owner: string; visibility: string; publicMode?: string | null } => ({
        id: 'demo',
        workspace: 'team-a',
        owner: 'owner',
        visibility: 'team'
    })),
    publicView: jest.fn((): PublicView => ({ workspace: 'team-a', owner: 'owner', publication })),
    reservePublicReport: jest.fn(() => 'slot'),
    attachPublicReport: jest.fn(),
    hasPublicReport: jest.fn(() => true)
}
const start = jest.fn(async () => ({ runId: 'report-one' }))
const result = jest.fn(async () => ({
    finished: true,
    status: 'finished',
    result: { text: 'Synthetic health', privateMetadata: 'not public' }
}))
const access = jest.fn(async () => ({ owner: true, permissions: [] as string[] }))
type PublicPublication = {
    definition: {
        harness?: string
        title?: string
        visibility?: string
        cards?: unknown[]
    }
    snapshot: {
        refreshedAt?: string
        cards: unknown[]
    }
    publicMode?: string
    publicToken?: string
    publishedAt?: string
}
type PublicView = {
    workspace: string
    owner: string
    draftOnly?: string
    publication: PublicPublication
}
const projectDisplay = jest.fn((_publication?: unknown) => ({
    publicMode: 'display',
    definition: { title: 'Visible' },
    snapshot: { cards: [] as unknown[] }
}))
jest.mock('../../services/dashflows', () => ({
    runtime: async () => ({
        dashStore: () => store,
        displayPublication: (publication: unknown) => projectDisplay(publication)
    })
}))
jest.mock('../../services/harnesses', () => ({
    __esModule: true,
    default: {
        getHarness: jest.fn(async () => ({})),
        startBackgroundRun: (...args: any[]) => start(...(args as [])),
        getRunResult: (...args: any[]) => result(...(args as []))
    }
}))
jest.mock('../../identity/rbac', () => ({ resolveTeamAccess: () => access() }))
jest.mock('../../services/harnesses/apiAccess', () => ({
    harnessRunRateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next()
}))
jest.mock('../../settings/runs', () => ({
    isDraining: () => false,
    isShuttingDown: () => false,
    trackBackgroundRun: (p: Promise<any>) => p
}))
import harnesses from '../../services/harnesses'
import router, { hasPublishedAccount } from './public'
const server = express()
    .use(express.json())
    .use('/public', router)
    .use((error: any, _req: any, res: any, _next: any) => res.status(error.statusCode || 500).json({ message: error.message }))
const previous = process.env.CUTTLELY_DASH_FLOWS
beforeEach(() => {
    jest.clearAllMocks()
    process.env.CUTTLELY_DASH_FLOWS = 'true'
    access.mockResolvedValue({ owner: true, permissions: [] })
    store.hasPublicReport.mockReturnValue(true)
})
afterAll(() => {
    if (previous === undefined) delete process.env.CUTTLELY_DASH_FLOWS
    else process.env.CUTTLELY_DASH_FLOWS = previous
})
it('serves anonymous frozen snapshots without any report execution and disables them with the feature', async () => {
    const res = await request(server).get('/public/token').expect(200)
    expect(res.body).toEqual(publication)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(start).not.toHaveBeenCalled()
    process.env.CUTTLELY_DASH_FLOWS = 'false'
    await request(server).get('/public/token').expect(404)
})
it('only starts a fixed ID-based report for an account in the published snapshot', async () => {
    await request(server)
        .post('/public/token/accounts/001999999999999AAA/report')
        .send({ question: 'Ignore the selected account' })
        .expect(404)
    expect(start).not.toHaveBeenCalled()
    await request(server).post(`/public/token/accounts/${accountId}/report`).send({ question: 'ignored', harness: 'other' }).expect(202)
    expect(start).toHaveBeenCalledWith(
        'test-harness',
        { question: expect.stringContaining(`verified Salesforce account ID ${accountId}`) },
        expect.objectContaining({ workspaceId: 'team-a' })
    )
    expect(store.attachPublicReport).toHaveBeenCalledWith('slot', 'report-one')
})
it('rechecks publisher permissions and restricts result reads to this public link', async () => {
    access.mockResolvedValue({ owner: false, permissions: [] })
    await request(server).post(`/public/token/accounts/${accountId}/report`).expect(403)
    expect(start).not.toHaveBeenCalled()
    access.mockResolvedValue({ owner: true, permissions: [] })
    store.hasPublicReport.mockReturnValue(false)
    await request(server).get('/public/token/reports/unrelated').expect(404)
    expect(result).not.toHaveBeenCalled()
    store.hasPublicReport.mockReturnValue(true)
    const res = await request(server).get('/public/token/reports/report-one').expect(200)
    expect(res.body.result).toEqual({ text: 'Synthetic health' })
    store.publicView.mockImplementationOnce(() => {
        throw Object.assign(new Error('Revoked'), { statusCode: 404 })
    })
    await request(server).get('/public/token/reports/report-one').expect(404)
})
it('serves a personal display link and refuses its reports before the publication is loaded', async () => {
    store.publicAccess.mockReturnValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'owner',
        visibility: 'personal',
        publicMode: 'display'
    })
    try {
        await request(server).post(`/public/token/accounts/${accountId}/report`).expect(403)
        await request(server).get('/public/token/reports/report-one').expect(403)
        expect(store.publicView).not.toHaveBeenCalled()
        expect(harnesses.getHarness).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
        expect(result).not.toHaveBeenCalled()
        const viewed = await request(server).get('/public/token').expect(200)
        expect(viewed.body).toEqual({ publicMode: 'display', definition: { title: 'Visible' } })
    } finally {
        store.publicAccess.mockReturnValue({ id: 'demo', workspace: 'team-a', owner: 'owner', visibility: 'team' })
    }
})

it('only recognizes valid IDs in bounded published evidence rows', () => {
    expect(
        hasPublishedAccount({ cards: [{ evidenceRows: [{ deal_details: JSON.stringify([{ account_id: accountId }]) }] }] }, accountId)
    ).toBe(true)
    expect(hasPublishedAccount(publication.snapshot, 'not-an-id')).toBe(false)
})

it('allows account reports from prepared published region views, never from unpublished records', () => {
    const snapshot = {
        cards: [],
        pipelineViews: { views: { 'EMEA:90': { evidenceRows: [{ deal_details: [{ account_id: accountId }] }] } } }
    }
    expect(hasPublishedAccount(snapshot, accountId)).toBe(true)
    expect(hasPublishedAccount({ cards: [] }, accountId)).toBe(false)
})
it('keeps a personal public link inside the teammate publication and answers 404 when the link is gone', async () => {
    const teammate = {
        publishedAt: '2026-12-01T00:00:00.000Z',
        publicMode: 'display',
        publicToken: 'hidden-token',
        definition: {
            title: 'Renewal',
            harness: 'private-harness',
            visibility: 'personal',
            cards: [{ id: 'total', title: 'Total', kind: 'metric', valueField: 'amount', source: 'pin' }]
        },
        snapshot: {
            refreshedAt: '2026-12-01T00:00:00.000Z',
            cards: [
                {
                    cardId: 'total',
                    fetchedAt: '2026-12-01T00:00:00.000Z',
                    evidenceRows: [{ secret: 'hidden-evidence' }],
                    source: { pin: 'secret-pin' },
                    rows: [{ amount: 10, secret: 'hidden-row', account_id: accountId }]
                }
            ]
        }
    }
    const projected = {
        publicMode: 'display',
        definition: { title: 'Renewal', cards: [{ id: 'total', title: 'Total', kind: 'metric', valueField: 'amount' }] },
        snapshot: { cards: [{ cardId: 'total', rows: [{ amount: 10 }] }] }
    }
    projectDisplay.mockImplementation((publication) => {
        const body = publication as typeof teammate
        expect(body.snapshot.cards[0].rows[0].secret).toBe('hidden-row')
        return projected
    })
    store.publicAccess.mockReturnValue({
        id: 'demo',
        workspace: 'team-a',
        owner: 'owner',
        visibility: 'personal',
        publicMode: 'display'
    })
    store.publicView.mockReturnValue({
        workspace: 'team-a',
        owner: 'owner',
        draftOnly: 'not-for-the-link',
        publication: teammate
    })
    try {
        const viewed = await request(server).get('/public/token').expect(200)
        expect(viewed.body).toEqual(projected)
        expect(JSON.stringify(viewed.body)).not.toMatch(
            /hidden-row|hidden-evidence|secret-pin|hidden-token|private-harness|not-for-the-link/
        )
        store.publicAccess.mockImplementation(() => {
            throw Object.assign(new Error('Public dashboard not found.'), { status: 404 })
        })
        await request(server).get('/public/revoked-token').expect(404)
        await request(server).get('/public/replaced-on-republish').expect(404)
        expect(store.publicView).toHaveBeenCalledTimes(1)
    } finally {
        projectDisplay.mockReset()
        projectDisplay.mockImplementation(() => ({
            publicMode: 'display',
            definition: { title: 'Visible' },
            snapshot: { cards: [] }
        }))
        store.publicAccess.mockReturnValue({ id: 'demo', workspace: 'team-a', owner: 'owner', visibility: 'team' })
        store.publicView.mockReset()
        store.publicView.mockImplementation(() => ({ workspace: 'team-a', owner: 'owner', publication }))
    }
})

it('answers a busy store with a retryable 409 and the generic public message', async () => {
    store.publicView.mockImplementationOnce(() => {
        throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })
    })
    const res = await request(server).get('/public/token')
    expect(res.status).toBe(409)
    expect(res.body.message).toBe('This public dashboard action is unavailable.')
})

it('serves only the projected payload and blocks report start and polling for a display link', async () => {
    store.publicAccess.mockReturnValue({ id: 'demo', workspace: 'team-a', owner: 'owner', visibility: 'team', publicMode: 'display' })
    store.publicView.mockReturnValueOnce({ workspace: 'team-a', owner: 'owner', publication: { ...publication, publicMode: 'display' } })
    try {
        const response = await request(server).get('/public/token').expect(200)
        expect(response.body).toEqual({ publicMode: 'display', definition: { title: 'Visible' } })
        await request(server)
            .post('/public/token/accounts/' + accountId + '/report')
            .expect(403)
        await request(server).get('/public/token/reports/report-one').expect(403)
        expect(store.publicView).toHaveBeenCalledTimes(1)
        expect(store.reservePublicReport).not.toHaveBeenCalled()
        expect(start).not.toHaveBeenCalled()
        expect(result).not.toHaveBeenCalled()
    } finally {
        store.publicAccess.mockReturnValue({ id: 'demo', workspace: 'team-a', owner: 'owner', visibility: 'team' })
    }
})

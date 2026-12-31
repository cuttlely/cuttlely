import { randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import express from 'express'
import request from 'supertest'
const accountId = '001000000000000AAA'
const publication = {
    definition: { harness: 'test-harness' },
    snapshot: { cards: [{ rows: [{ account_id: accountId, account_name: 'Synthetic company' }] }] }
}
const store = {
    publicView: jest.fn((_token?: string): any => ({ workspace: 'team-a', owner: 'owner', publication })),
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
const hashPw = (pw: string) => {
    const salt = randomBytes(16)
    const derived = scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 })
    return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}
const verifyPw = (pw: unknown, stored: unknown) => {
    if (typeof pw !== 'string' || typeof stored !== 'string') return false
    const match = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(stored)
    if (!match) return false
    const derived = scryptSync(pw, Buffer.from(match[1], 'hex'), 32, { N: 16384, r: 8, p: 1 })
    const expected = Buffer.from(match[2], 'hex')
    return derived.length === expected.length && timingSafeEqual(derived, expected)
}
const displayPublicationSpy = jest.fn((pub: any, opts?: { fullTableRows?: boolean }) =>
    pub?.snapshot?.id
        ? {
              ...pub,
              publicMode: 'display',
              snapshot: {
                  id: pub.snapshot.id,
                  refreshedAt: pub.snapshot.refreshedAt,
                  cards: (pub.snapshot.cards || []).map((c: any) => {
                      const defCard = (pub.definition?.cards || []).find((d: any) => d.id === c.cardId)
                      const cols: string[] = defCard?.columns || []
                      const limit = opts?.fullTableRows && defCard?.kind === 'table' ? (c.rows || []).length : 10
                      return {
                          ...c,
                          rows: (c.rows || [])
                              .slice(0, limit)
                              .map((r: any) => (cols.length ? Object.fromEntries(cols.map((k) => [k, r[k]])) : r))
                      }
                  })
              }
          }
        : { publicMode: 'display', definition: { title: 'Visible' } }
)
jest.mock('../../services/dashflows', () => ({
    runtime: async () => ({
        dashStore: () => store,
        externalDashflowPayload: (body: unknown) => body,
        displayPublication: displayPublicationSpy,
        verifyDashflowPassword: verifyPw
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
import router, { hasPublishedAccount, resetUnlockRateLimitForTests, setPublicDashflowUnlockSecretForTests } from './public'
const server = express()
    .use(express.json())
    .use('/public', router)
    .use((error: any, _req: any, res: any, _next: any) => res.status(error.statusCode || 500).json({ message: error.message }))
const previous = process.env.CUTTLELY_DASH_FLOWS
beforeEach(() => {
    jest.clearAllMocks()
    resetUnlockRateLimitForTests()
    setPublicDashflowUnlockSecretForTests('unit-test-dashflow-signing-secret-32b')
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
        expect.objectContaining({ workspaceId: 'team-a', caller: { via: 'session' } })
    )
    expect((start.mock.calls[0] as any)[2].caller.tryOwner).toBeUndefined()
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
it('answers a busy store with a retryable 409 and the generic public message', async () => {
    store.publicView.mockImplementationOnce(() => {
        throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })
    })
    const res = await request(server).get('/public/token')
    expect(res.status).toBe(409)
    expect(res.body.message).toBe('This public dashboard action is unavailable.')
})

it('serves only the projected payload and blocks report start and polling for a display link', async () => {
    const view = { workspace: 'team-a', owner: 'owner', publication: { ...publication, publicMode: 'display' } }
    store.publicView.mockReturnValueOnce(view).mockReturnValueOnce(view).mockReturnValueOnce(view)
    const response = await request(server).get('/public/token').expect(200)
    expect(response.body).toEqual({ publicMode: 'display', definition: { title: 'Visible' } })
    await request(server)
        .post('/public/token/accounts/' + accountId + '/report')
        .expect(403)
    await request(server).get('/public/token/reports/report-one').expect(403)
    expect(store.reservePublicReport).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(result).not.toHaveBeenCalled()
})

describe('password-protected public dashboards', () => {
    const fullRows = Array.from({ length: 15 }, (_, i) => ({
        account_id: i === 0 ? accountId : `00100000000000${String(i).padStart(4, '0')}`,
        account_name: `Synthetic account ${i + 1}`
    }))
    const protectedPublication = {
        id: 'dash-protected',
        passwordProtected: true,
        definition: { title: 'Quarterly metrics', harness: 'test-harness' },
        snapshot: { cards: [{ cardId: 'c1', rows: fullRows }] }
    }
    const makeProtectedView = (password: string, unlockVersion = 'ver-1') => ({
        workspace: 'team-a',
        owner: 'owner',
        passwordProtected: true,
        passwordHash: hashPw(password),
        unlockVersion: unlockVersion,
        publication: protectedPublication
    })

    it('gates GET and report endpoints with 401 and leaks zero snapshot or harness details', async () => {
        const view = makeProtectedView('exec-pass-1')
        store.publicView.mockReturnValue(view)

        const getRes = await request(server).get('/public/token-1').expect(401)
        expect(getRes.headers['cache-control']).toBe('no-store')
        expect(getRes.body).toEqual({ passwordRequired: true, title: 'Quarterly metrics' })
        expect(JSON.stringify(getRes.body)).not.toContain('test-harness')
        expect(JSON.stringify(getRes.body)).not.toContain('Synthetic account')

        const startRes = await request(server).post(`/public/token-1/accounts/${accountId}/report`).expect(401)
        expect(startRes.body).toEqual({ passwordRequired: true, message: 'Dashboard password required.' })
        expect(start).not.toHaveBeenCalled()

        const pollRes = await request(server).get('/public/token-1/reports/report-one').expect(401)
        expect(pollRes.body).toEqual({ passwordRequired: true, message: 'Dashboard password required.' })
        expect(result).not.toHaveBeenCalled()
    })

    it('unlocks with signed HttpOnly cookie, serves full snapshot and reports, and invalidates on rotation or unpublish', async () => {
        let view = makeProtectedView('exec-pass-1', 'ver-1')
        store.publicView.mockImplementation(() => view)

        // Wrong password and missing body -> 401
        await request(server).post('/public/token-2/unlock').send({ password: 'wrong-password' }).expect(401)
        await request(server).post('/public/token-2/unlock').send({}).expect(401)

        // Right password over HTTPS -> 200 + full snapshot + secure HttpOnly cookie
        const unlockRes = await request(server)
            .post('/public/token-2/unlock')
            .set('x-forwarded-proto', 'https')
            .send({ password: 'exec-pass-1' })
            .expect(200)
        expect(unlockRes.headers['cache-control']).toBe('private, no-store')
        expect(unlockRes.body.snapshot.cards[0].rows).toHaveLength(15)
        expect(unlockRes.body.passwordHash).toBeUndefined()
        expect(unlockRes.body.unlockVersion).toBeUndefined()

        const setCookie = String((unlockRes.headers['set-cookie'] as unknown as string[])?.[0] || '')
        expect(setCookie).toMatch(/^cuttlely_dashflow_unlock_[0-9a-f]{16}=/)
        expect(setCookie).toContain('HttpOnly')
        expect(setCookie).toContain('SameSite=Lax')
        expect(setCookie).toContain('Path=/api/v1/public-dashflows')
        expect(setCookie).toContain('Secure')
        const cookieHeader = setCookie.split(';')[0]

        // Subsequent GET returns full snapshot (not 10-row displayPublication)
        const getRes = await request(server).get('/public/token-2').set('Cookie', cookieHeader).expect(200)
        expect(getRes.headers['cache-control']).toBe('private, no-store')
        expect(getRes.body.snapshot.cards[0].rows).toHaveLength(15)

        // Report start and poll succeed with cookie
        await request(server).post(`/public/token-2/accounts/${accountId}/report`).set('Cookie', cookieHeader).expect(202)
        const reportRes = await request(server).get('/public/token-2/reports/report-one').set('Cookie', cookieHeader).expect(200)
        expect(reportRes.body.result).toEqual({ text: 'Synthetic health' })

        // Password rotation invalidates old cookie immediately
        view = makeProtectedView('exec-pass-2', 'ver-2')
        await request(server).get('/public/token-2').set('Cookie', cookieHeader).expect(401)
        await request(server).post(`/public/token-2/accounts/${accountId}/report`).set('Cookie', cookieHeader).expect(401)

        // Unpublishing revokes access
        store.publicView.mockImplementation(() => {
            throw Object.assign(new Error('Not found'), { statusCode: 404 })
        })
        await request(server).get('/public/token-2').set('Cookie', cookieHeader).expect(404)
    })

    it('preserves independent unlock cookies across multiple password-protected dashboards', async () => {
        const viewA = makeProtectedView('exec-pass-a', 'ver-a')
        const viewB = makeProtectedView('exec-pass-b', 'ver-b')
        store.publicView.mockImplementation((token?: string) => (token === 'token-a' ? viewA : viewB))

        const resA = await request(server).post('/public/token-a/unlock').send({ password: 'exec-pass-a' }).expect(200)
        const resB = await request(server).post('/public/token-b/unlock').send({ password: 'exec-pass-b' }).expect(200)
        const cookieA = String((resA.headers['set-cookie'] as unknown as string[])?.[0] || '').split(';')[0]
        const cookieB = String((resB.headers['set-cookie'] as unknown as string[])?.[0] || '').split(';')[0]
        expect(cookieA.split('=')[0]).not.toBe(cookieB.split('=')[0])

        const combined = `${cookieA}; ${cookieB}`
        await request(server).get('/public/token-a').set('Cookie', combined).expect(200)
        await request(server).get('/public/token-b').set('Cookie', combined).expect(200)
    })

    it('gates public CSV export behind password unlock, allowPublicCsvExport opt-in, snapshot concurrency, formula neutralization, and display projection', async () => {
        const makeCsvView = ({
            password,
            allowPublicCsvExport,
            publicMode
        }: {
            password?: string
            allowPublicCsvExport?: boolean
            publicMode?: string
        }) => {
            const base = password ? makeProtectedView(password, 'ver-csv') : makeProtectedView('unused', 'ver-csv')
            const pub = {
                ...base.publication,
                publicMode: publicMode || undefined,
                definition: {
                    ...base.publication.definition,
                    ...(allowPublicCsvExport ? { allowPublicCsvExport: true } : {}),
                    cards: [
                        {
                            id: 'card-1',
                            kind: 'table',
                            title: 'Accounts',
                            columns: ['account_name', 'amount']
                        }
                    ]
                },
                snapshot: {
                    id: 'snap-csv-ok',
                    refreshedAt: '2026-04-01T00:00:00Z',
                    cards: [
                        {
                            cardId: 'card-1',
                            rows: [
                                { account_name: '=SUM(A1:A2)', amount: 4200, secret_internal: 'TOP-SECRET' },
                                { account_name: 'Northwind', amount: 1500, secret_internal: 'HIDDEN' }
                            ],
                            source: {}
                        }
                    ]
                }
            }
            return {
                ...base,
                passwordProtected: Boolean(password),
                passwordHash: password ? base.passwordHash : null,
                unlockVersion: password ? base.unlockVersion : null,
                publication: pub
            }
        }

        // 1. Locked password-protected link -> 401
        store.publicView.mockReturnValue(makeCsvView({ password: 'csv-pass-1', allowPublicCsvExport: true }))
        const lockedRes = await request(server).get('/public/token-csv/cards/card-1/export?snapshot=snap-csv-ok').expect(401)
        expect(lockedRes.headers['cache-control']).toBe('no-store')

        // Unlock to get cookie
        const unlockRes = await request(server).post('/public/token-csv/unlock').send({ password: 'csv-pass-1' }).expect(200)
        const cookieHeader = String((unlockRes.headers['set-cookie'] as unknown as string[])?.[0] || '').split(';')[0]

        // 2. Unlocked but allowPublicCsvExport omitted/falsy -> 403
        store.publicView.mockReturnValue(makeCsvView({ password: 'csv-pass-1', allowPublicCsvExport: false }))
        await request(server).get('/public/token-csv/cards/card-1/export?snapshot=snap-csv-ok').set('Cookie', cookieHeader).expect(403)

        // 3. Missing or mismatched ?snapshot= -> 409
        store.publicView.mockReturnValue(makeCsvView({ password: 'csv-pass-1', allowPublicCsvExport: true }))
        await request(server).get('/public/token-csv/cards/card-1/export').set('Cookie', cookieHeader).expect(409)
        await request(server).get('/public/token-csv/cards/card-1/export?snapshot=wrong-id').set('Cookie', cookieHeader).expect(409)

        // 4. Unlocked + allowPublicCsvExport + matching snapshot -> 200 text/csv with formula neutralization
        const okRes = await request(server)
            .get('/public/token-csv/cards/card-1/export?snapshot=snap-csv-ok')
            .set('Cookie', cookieHeader)
            .expect(200)
        expect(okRes.headers['content-type']).toMatch(/text\/csv/)
        expect(okRes.headers['cache-control']).toBe('private, no-store')
        expect(okRes.text).toContain('"\'=SUM(A1:A2)"')
        expect(okRes.text).toContain('"Northwind"')

        // 5. display mode + allowPublicCsvExport -> 200 exporting ALL 250 rows with ONLY projected visible columns (zero hidden fields)
        const disp250: any = makeCsvView({ allowPublicCsvExport: true, publicMode: 'display' })
        disp250.publication.snapshot.cards[0].rows = Array.from({ length: 250 }, (_, idx) => ({
            account_name: idx === 0 ? '=SUM(A1:A2)' : 'Account ' + (idx + 1),
            amount: 1000 + idx,
            secret_internal: 'TOP-SECRET-' + idx
        }))
        store.publicView.mockReturnValue(disp250)
        const dispRes = await request(server).get('/public/token-disp/cards/card-1/export?snapshot=snap-csv-ok').expect(200)
        expect(dispRes.headers['content-type']).toMatch(/text\/csv/)
        expect(dispRes.text).toContain('"account_name","amount"')
        expect(dispRes.text).not.toContain('secret_internal')
        expect(dispRes.text).not.toContain('TOP-SECRET')
        const dispLines = dispRes.text
            .replace(/^\uFEFF/, '')
            .trim()
            .split('\r\n')
        expect(dispLines).toHaveLength(251)
        expect(dispLines[250]).toContain('Account 250')
        expect(displayPublicationSpy).toHaveBeenCalledWith(disp250.publication, { fullTableRows: true })

        // 6. Report-backed table_payload.complete_rows exports real table headers and rows (never raw JSON)
        const reportView: any = makeCsvView({ password: 'csv-pass-1', allowPublicCsvExport: true })
        reportView.publication.definition.cards = [{ id: 'card-report', kind: 'table', title: 'Report Table' }]
        reportView.publication.snapshot.cards = [
            {
                cardId: 'card-report',
                rows: [
                    {
                        table_payload: {
                            headers: ['Account', 'Renewal Amount'],
                            complete: true,
                            truncated: false,
                            total_rows: 2,
                            complete_rows: [
                                ['=Northwind', 5000],
                                ['Contoso', 3200]
                            ]
                        }
                    }
                ],
                source: {}
            }
        ]
        store.publicView.mockReturnValue(reportView)
        const repUnlock = await request(server).post('/public/token-rep/unlock').send({ password: 'csv-pass-1' }).expect(200)
        const repCookie = String((repUnlock.headers['set-cookie'] as unknown as string[])?.[0] || '').split(';')[0]
        const repCsv = await request(server)
            .get('/public/token-rep/cards/card-report/export?snapshot=snap-csv-ok')
            .set('Cookie', repCookie)
            .expect(200)
        expect(repCsv.text).toBe('"account_name","renewal_amount"\r\n"\'=Northwind","5000"\r\n"Contoso","3200"')
        expect(repCsv.text).not.toContain('table_payload')
    })

    it('rate limits unlock attempts per IP and token after 10 attempts', async () => {
        store.publicView.mockReturnValue(makeProtectedView('exec-pass-1', 'ver-1'))
        for (let i = 0; i < 10; i += 1) {
            await request(server).post('/public/token-rl/unlock').send({ password: 'wrong-password' }).expect(401)
        }
        const limited = await request(server).post('/public/token-rl/unlock').send({ password: 'exec-pass-1' }).expect(429)
        expect(limited.body.message).toMatch(/too many/i)
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
    })
})

it('public CSV export ignores selection query parameters and exports the published snapshot', async () => {
    const view = {
        workspace: 'team-a',
        owner: 'owner',
        publication: {
            definition: {
                harness: 'synthetic',
                allowPublicCsvExport: true,
                cards: [{ id: 'a', title: 'Regions', kind: 'table', columns: ['region', 'total'] }]
            },
            snapshot: { id: 'snapshot', cards: [{ cardId: 'a', rows: [{ region: 'EMEA', total: '12' }], source: {} }] }
        }
    }
    store.publicView.mockReturnValueOnce(view).mockReturnValueOnce(view)
    const plain = await request(server).get('/public/token/cards/a/export').query({ snapshot: 'snapshot' }).expect(200)
    const selected = await request(server)
        .get('/public/token/cards/a/export')
        .query({
            snapshot: 'snapshot',
            selections: JSON.stringify({ region: 'APAC' }),
            cardOverrides: JSON.stringify({ a: { region: 'ALL' } }),
            region: 'AMER'
        })
        .expect(200)
    expect(selected.status).toBe(plain.status)
    expect(selected.text).toBe(plain.text)
    expect(plain.text).toBe('"region","total"\r\n"EMEA","12"')
    expect(start).not.toHaveBeenCalled()
})

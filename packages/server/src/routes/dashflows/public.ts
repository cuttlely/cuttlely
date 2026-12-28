import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import fs from 'fs'
import { isIP } from 'net'
import os from 'os'
import path from 'path'
import express, { Request, Response, NextFunction } from 'express'
import { MemoryStore, rateLimit } from 'express-rate-limit'
import { runtime } from '../../services/dashflows'
import { dashFlowsEnabled } from '../../services/dashflows/enabled'
import harnessesService from '../../services/harnesses'
import { harnessRunRateLimit } from '../../services/harnesses/apiAccess'
import { authSecret } from '../../identity/authSecrets'
import { resolveTeamAccess } from '../../identity/rbac'
import { isDraining, isShuttingDown, trackBackgroundRun } from '../../settings/runs'
import { AppError } from '../../errors/appError'
import { publishedCardCsv } from '../../services/dashflows/export'
import { dashFlowsBusy } from '../../services/dashflows/busy'

const UNLOCK_COOKIE_PREFIX = 'cuttlely_dashflow_unlock_'
const UNLOCK_COOKIE_PATH = '/api/v1/public-dashflows'
const UNLOCK_TTL_MS = 24 * 60 * 60 * 1000
const UNLOCK_PURPOSE = 'cuttlely-public-dashflow-unlock-v1'
const UNLOCK_RATE_LIMIT_MAX = 10
const UNLOCK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

let secretOverride: string | undefined
let testFallbackSecret: string | undefined
const unlockRateLimitStore = new MemoryStore()

function unlockCookieName(token: string): string {
    return `${UNLOCK_COOKIE_PREFIX}${createHash('sha256').update(token).digest('hex').slice(0, 16)}`
}

export function setPublicDashflowUnlockSecretForTests(secret: string | undefined): void {
    secretOverride = secret
}

export function resetUnlockRateLimitForTests(): void {
    unlockRateLimitStore.resetAll()
}

function signingSecret(): string | undefined {
    if (secretOverride) return secretOverride
    try {
        return authSecret('TOKEN_HASH_SECRET')
    } catch {
        const fromEnv = process.env.TOKEN_HASH_SECRET?.trim()
        if (fromEnv) return fromEnv
        try {
            const dir = process.env.SECRETKEY_PATH || path.join(os.homedir(), '.cuttlely')
            const fromFile = fs.readFileSync(path.join(dir, 'token-hash.secret'), 'utf8').trim()
            if (fromFile) return fromFile
        } catch {
            // Fall through.
        }
        if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
            if (!testFallbackSecret) testFallbackSecret = randomBytes(32).toString('hex')
            return testFallbackSecret
        }
        return undefined
    }
}

function deriveKey(secret: string): Buffer {
    return createHmac('sha256', secret).update(UNLOCK_PURPOSE).digest()
}

function signUnlockCookie(token: string, grantVersion: string, now: number = Date.now()): string {
    const secret = signingSecret()
    if (!secret) throw new AppError(500, 'Public dashboard signing key is unavailable.')
    const payload = Buffer.from(JSON.stringify({ t: token, v: grantVersion, exp: now + UNLOCK_TTL_MS })).toString('base64url')
    const sig = createHmac('sha256', deriveKey(secret)).update(payload).digest('base64url')
    return `${payload}.${sig}`
}

function readCookieValue(req: Request, name: string): string | undefined {
    const parsed = (req.cookies as Record<string, string | undefined> | undefined)?.[name]
    if (typeof parsed === 'string' && parsed) return parsed
    const header = req.headers.cookie
    if (typeof header !== 'string' || !header) return undefined
    for (const part of header.split(';')) {
        const eq = part.indexOf('=')
        if (eq === -1) continue
        const key = part.slice(0, eq).trim()
        if (key !== name) continue
        const raw = part.slice(eq + 1).trim()
        try {
            return decodeURIComponent(raw)
        } catch {
            return raw
        }
    }
    return undefined
}

function hasValidUnlockCookie(req: Request, token: string, grantVersion: string | null | undefined, now: number = Date.now()): boolean {
    if (!grantVersion) return false
    const cookie = readCookieValue(req, unlockCookieName(token))
    if (!cookie || cookie.length > 1024) return false
    const dot = cookie.indexOf('.')
    if (dot <= 0 || dot !== cookie.lastIndexOf('.')) return false
    const payloadB64 = cookie.slice(0, dot)
    const sigB64 = cookie.slice(dot + 1)
    if (!payloadB64 || !sigB64) return false
    const secret = signingSecret()
    if (!secret) return false
    const expectedSig = Buffer.from(createHmac('sha256', deriveKey(secret)).update(payloadB64).digest('base64url'))
    const givenSig = Buffer.from(sigB64)
    if (expectedSig.length !== givenSig.length || !timingSafeEqual(expectedSig, givenSig)) return false
    try {
        const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
        return (
            Boolean(payload) &&
            typeof payload === 'object' &&
            payload.t === token &&
            payload.v === grantVersion &&
            typeof payload.exp === 'number' &&
            payload.exp > now
        )
    } catch {
        return false
    }
}

function isHttpsRequest(req: Request): boolean {
    if (req.secure) return true
    const forwarded = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase()
    return forwarded === 'https'
}

function clientIpKey(req: Request): string {
    for (const raw of [req.ip, req.socket?.remoteAddress]) {
        if (!raw) continue
        let ip = raw.trim()
        if (ip.startsWith('[')) {
            const end = ip.indexOf(']')
            if (end > 1) ip = ip.slice(1, end)
        } else {
            const colon = ip.lastIndexOf(':')
            if (colon > 0 && ip.indexOf(':') === colon && /^\d{1,5}$/.test(ip.slice(colon + 1)) && isIP(ip.slice(0, colon)) === 4) {
                ip = ip.slice(0, colon)
            }
        }
        if (ip.toLowerCase().startsWith('::ffff:')) {
            const mapped = ip.slice(7)
            if (isIP(mapped) === 4) ip = mapped
        }
        if (isIP(ip)) return ip
    }
    return 'unknown'
}

const unlockRateLimit = rateLimit({
    windowMs: UNLOCK_RATE_LIMIT_WINDOW_MS,
    max: UNLOCK_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    store: unlockRateLimitStore,
    keyGenerator: (req: Request) => `${clientIpKey(req)}:${req.params.token || ''}`,
    handler: (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Retry-After', String(Math.ceil(UNLOCK_RATE_LIMIT_WINDOW_MS / 1000)))
        res.status(429).json({ message: 'Too many password attempts. Try again later.' })
    }
})

const router = express.Router()
router.use(async (_req, res, next) => {
    try {
        const mod = await runtime(),
            json = res.json.bind(res)
        res.json = (body) => json(mod.externalDashflowPayload(body))
        next()
    } catch (error) {
        next(error)
    }
})
router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (!dashFlowsEnabled()) return next(new AppError(404, 'Public dashboard not found.'))
    next()
})
const action =
    (fn: (req: Request, res: Response, store: any, view: any) => Promise<unknown>) =>
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const mod = await runtime()
            const store = mod.dashStore()
            const view = await store.publicView(req.params.token)
            await harnessesService.getHarness(view.publication.definition.harness, view.workspace)
            if (view.passwordProtected) {
                if (!hasValidUnlockCookie(req, req.params.token, view.unlockVersion)) {
                    res.setHeader('Cache-Control', 'no-store')
                    if (req.route.path === '/:token') {
                        return res.status(401).json({
                            passwordRequired: true,
                            title: view.publication.definition?.title || 'Protected dashboard'
                        })
                    }
                    return res.status(401).json({
                        passwordRequired: true,
                        message: 'Dashboard password required.'
                    })
                }
                res.setHeader('Cache-Control', 'private, no-store')
                await fn(req, res, store, view)
                return
            }
            if (view.publication.publicMode === 'display') {
                if (req.route.path === '/:token') return res.json(mod.displayPublication(view.publication))
                if (req.route.path === '/:token/cards/:cardId/export' && view.publication.definition?.allowPublicCsvExport === true) {
                    await fn(req, res, store, view)
                    return
                }
                throw new AppError(403, 'This link is view-only.')
            }
            await fn(req, res, store, view)
        } catch (error) {
            const status = dashFlowsBusy(error) ? 409 : (error as any).status || (error as any).statusCode || 500
            next(
                new AppError(
                    status,
                    status === 429
                        ? 'Report limit reached. Try again later.'
                        : status === 404
                        ? 'Public dashboard not found.'
                        : 'This public dashboard action is unavailable.'
                )
            )
        }
    }
const reportAccess = async (view: any) => {
    const access = await resolveTeamAccess(view.owner, view.workspace)
    if (
        !access.owner &&
        !access.permissions?.some((p: string) => ['chatflows:create', 'chatflows:update', 'agentflows:create'].includes(p))
    )
        throw new AppError(403, 'Report access revoked.')
}
export function hasPublishedAccount(snapshot: any, id: string): boolean {
    if (!/^001[A-Za-z0-9]{15}$/.test(id)) return false
    const unpack = (v: any) => {
        try {
            return typeof v === 'string' ? JSON.parse(v) : v
        } catch {
            return null
        }
    }
    const prepared = Object.values(snapshot.pipelineViews?.views || {}).map((view: any) => ({ evidenceRows: view.evidenceRows }))
    for (const card of [...(snapshot.cards || []), ...prepared]) {
        for (const row of [...(card.rows || []), ...(card.evidenceRows || [])]) {
            if (row.account_id === id) return true
            const rows = unpack(row.deal_details) || unpack(unpack(row.risk_quarter_payload)?.inline_rows)
            if (Array.isArray(rows) && rows.slice(0, 100).some((r: any) => r?.account_id === id)) return true
        }
    }
    return false
}
router.post('/:token/unlock', unlockRateLimit, async (req: Request, res: Response, next: NextFunction) => {
    try {
        const mod = await runtime()
        const store = mod.dashStore()
        const view = await store.publicView(req.params.token)
        await harnessesService.getHarness(view.publication.definition.harness, view.workspace)
        if (!view.passwordProtected) {
            if (view.publication.publicMode === 'display') return res.json(mod.displayPublication(view.publication))
            return res.json(view.publication)
        }
        const password = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body.password : undefined
        if (!mod.verifyDashflowPassword(password, view.passwordHash)) {
            res.setHeader('Cache-Control', 'no-store')
            return res.status(401).json({ message: 'Incorrect password.' })
        }
        const cookieValue = signUnlockCookie(req.params.token, view.unlockVersion)
        res.cookie(unlockCookieName(req.params.token), cookieValue, {
            httpOnly: true,
            sameSite: 'lax',
            secure: isHttpsRequest(req),
            path: UNLOCK_COOKIE_PATH,
            maxAge: UNLOCK_TTL_MS
        })
        res.setHeader('Cache-Control', 'private, no-store')
        return res.status(200).json(view.publication)
    } catch (error) {
        const status = dashFlowsBusy(error) ? 409 : (error as any).status || (error as any).statusCode || 500
        next(new AppError(status, status === 404 ? 'Public dashboard not found.' : 'This public dashboard action is unavailable.'))
    }
})
router.get(
    '/:token',
    harnessRunRateLimit('read'),
    action(async (_req, res, _store, view) => res.json(view.publication))
)
router.post(
    '/:token/accounts/:accountId/report',
    harnessRunRateLimit('start', 3),
    action(async (req, res, store, view) => {
        if (isDraining() || isShuttingDown()) throw new AppError(503, 'Restarting.')
        await reportAccess(view)
        if (!hasPublishedAccount(view.publication.snapshot, req.params.accountId)) throw new AppError(404, 'Account not published.')
        const slot = await store.reservePublicReport(req.params.token)
        const started = await harnessesService.startBackgroundRun(
            view.publication.definition.harness,
            {
                question: `Run the full account health report for the verified Salesforce account ID ${req.params.accountId}. Use the ID-based full health source. Preserve exact source facts, dates, coverage and unknowns. Do not resolve or substitute a different account.`
            },
            // Never set tryOwner to view.owner: anonymous public visitors must not access the publisher's managed file workspace or upload receipts.
            { workspaceId: view.workspace, source: 'api', caller: { via: 'session' }, track: trackBackgroundRun }
        )
        await store.attachPublicReport(slot, started.runId)
        return res.status(202).json({ runId: started.runId })
    })
)
router.get(
    '/:token/reports/:runId',
    harnessRunRateLimit('read'),
    action(async (req, res, store, view) => {
        await reportAccess(view)
        if (!(await store.hasPublicReport(req.params.token, req.params.runId))) throw new AppError(404, 'Report not published.')
        const result = await harnessesService.getRunResult(view.publication.definition.harness, req.params.runId, view.workspace)
        return res.json({
            finished: result.finished,
            status: result.status,
            error: result.error ? 'Report failed.' : undefined,
            result: result.finished ? { text: result.result?.text || '' } : null
        })
    })
)
router.get(
    '/:token/cards/:cardId/export',
    harnessRunRateLimit('read'),
    action(async (req, res, _store, view) => {
        if (!view.publication.definition?.allowPublicCsvExport) throw new AppError(403, 'CSV export is not enabled for this public link.')
        const mod = await runtime()
        const pub =
            view.publication.publicMode === 'display' ? mod.displayPublication(view.publication, { fullTableRows: true }) : view.publication
        const csv = publishedCardCsv(pub, req.params.cardId, req.query)
        res.setHeader('Cache-Control', 'private, no-store')
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', 'attachment; filename="dashboard-card.csv"')
        res.send(csv)
    })
)

export default router

import express from 'express'
import cors from 'cors'
import request from 'supertest'
import {
    applyPublicPasswordChange,
    readPublicPassword,
    setPublicChatflowUnlockSecretForTests,
    signUnlockGrant,
    UNLOCK_HEADER,
    unlockCookieName
} from '../../utils/chatflowPassword'

const FLOW_ID = '11111111-1111-4111-8111-111111111111'
const UNPROTECTED_FLOW_ID = '22222222-2222-4222-8222-222222222222'
const PRIVATE_FLOW_ID = '33333333-3333-4333-8333-333333333333'
const WORKSPACE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const flowMap = new Map<string, any>()
const feedbackMap = new Map<string, any>()
const admittedMap = new WeakMap<any, Set<string>>()
const mockAuthenticateRequest = jest.fn()
const mockAuthorizeFlowKey = jest.fn()
const mockAccessRollout = jest.fn(() => 'off')
const mockConvertTTS = jest.fn()
const abortPool = new Map<string, AbortController>()
const mockStreamTTSAbortEvent = jest.fn()

jest.mock('../../services/chatflows', () => ({
    __esModule: true,
    default: {
        getChatflowById: jest.fn(async (id: string) => {
            const f = flowMap.get(id) ?? flowMap.get(String(id).toLowerCase())
            if (!f) throw new Error('Not found')
            return f
        }),
        getSinglePublicChatbotConfig: jest.fn(async (id: string) => {
            const f = flowMap.get(id)
            if (!f) throw new Error('Not found')
            return { title: 'Widget Title', uploads: { isImageUploadAllowed: false }, isTTSEnabled: false }
        }),
        checkIfChatflowIsValidForUploads: jest.fn(async (id: string) => {
            const f = flowMap.get(id)
            if (!f) throw new Error('Not found')
            return { isImageUploadAllowed: true }
        })
    }
}))

jest.mock('../../services/accessKeys/rollout', () => ({
    __esModule: true,
    accessRollout: () => mockAccessRollout()
}))

jest.mock('../../services/accessKeys/authorization', () => ({
    __esModule: true,
    authenticateRequest: (...args: any[]) => mockAuthenticateRequest(...args),
    authorizeFlowKey: async (req: any, flow: any, charge?: boolean) => {
        const allowed = await mockAuthorizeFlowKey(req, flow, charge)
        if (allowed && req?.headers?.authorization) {
            let verified = mockAccessRollout() === 'on'
            if (!verified) {
                const key = await mockAuthenticateRequest(req)
                verified = Boolean(key && flow.apikeyid && key.id === flow.apikeyid && key.workspaceId === flow.workspaceId)
            }
            if (verified) {
                let set = admittedMap.get(req)
                if (!set) {
                    set = new Set<string>()
                    admittedMap.set(req, set)
                }
                set.add(flow.id)
            }
        }
        return allowed
    },
    hasFlowKeyAdmission: (req: any, flowId: string) => Boolean(admittedMap.get(req)?.has(flowId)),
    probeFlowKeyAdmission: async (req: any, flow: any) => {
        if (admittedMap.get(req)?.has(flow.id)) return true
        if (!req?.headers?.authorization) return false
        try {
            if (mockAccessRollout() === 'on') {
                const ok = await mockAuthorizeFlowKey(req, flow, false)
                if (ok) {
                    let set = admittedMap.get(req)
                    if (!set) {
                        set = new Set<string>()
                        admittedMap.set(req, set)
                    }
                    set.add(flow.id)
                    return true
                }
                return false
            }
            const key = await mockAuthenticateRequest(req)
            if (key && flow.apikeyid && key.id === flow.apikeyid && key.workspaceId === flow.workspaceId) {
                let set = admittedMap.get(req)
                if (!set) {
                    set = new Set<string>()
                    admittedMap.set(req, set)
                }
                set.add(flow.id)
                return true
            }
            return false
        } catch {
            return false
        }
    },
    flowOperation: (req: any) => {
        const p = String(req.originalUrl || req.url || '').toLowerCase()
        if (p.includes('/feedback')) return req.method === 'GET' ? 'feedback:read' : 'feedback:write'
        if (p.includes('upload') || p.includes('attachment')) return 'upload'
        return 'predict'
    }
}))

jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({
        AppDataSource: {
            getRepository: (entity: any) => ({
                findOneBy: async ({ id }: { id: string }) => {
                    if (entity?.name === 'ChatMessageFeedback') return feedbackMap.get(id) ?? null
                    return flowMap.get(id) ?? flowMap.get(String(id).toLowerCase()) ?? null
                }
            })
        },
        abortControllerPool: {
            add: (id: string, ctrl: AbortController) => abortPool.set(id, ctrl),
            remove: (id: string) => abortPool.delete(id),
            abort: (id: string) => {
                const c = abortPool.get(id)
                if (c) c.abort()
                abortPool.delete(id)
            }
        },
        sseStreamer: {
            streamTTSAbortEvent: (...args: any[]) => mockStreamTTSAbortEvent(...args)
        }
    })
}))

jest.mock('@cuttlely/components', () => {
    const actual = jest.requireActual('@cuttlely/components')
    return {
        ...actual,
        convertTextToSpeechStream: (...args: any[]) => mockConvertTTS(...args)
    }
})

import publicChatflowsRouter, { resetChatflowUnlockRateLimitForTests } from './index'
import chatflowsController from '../../controllers/chatflows'
import textToSpeechController from '../../controllers/text-to-speech'
import { authorizeFlowAccess } from '../../utils/authorizeFlowAccess'
import { getCorsOptions } from '../../utils/XSS'

function buildProtectedFlow(overrides: Record<string, unknown> = {}) {
    const chatbotConfig = applyPublicPasswordChange({
        existingChatbotConfig: JSON.stringify({
            title: 'Bakery Chat',
            allowedOrigins: overrides.allowedOrigins ?? [''],
            allowedOriginsError: 'Site blocked'
        }),
        incomingChatbotConfig: undefined,
        makePublic: true,
        passwordInput: 'bakery-secret'
    })!
    return {
        id: FLOW_ID,
        name: 'Bakery Flow',
        isPublic: true,
        cliUnpublished: false,
        apiAccessMode: 'public',
        apikeyid: '',
        workspaceId: WORKSPACE_ID,
        chatbotConfig,
        textToSpeech: JSON.stringify({ openai: { status: true, credentialId: 'cred-1', voice: 'alloy', model: 'tts-1' } }),
        ...overrides
    }
}

function createTestApp(user?: any) {
    const app = express()
    app.use(cors(getCorsOptions()))
    app.use(express.json())
    if (user) {
        app.use((req, _res, next) => {
            ;(req as any).user = user
            next()
        })
    }
    app.use('/api/v1/public-chatflows', publicChatflowsRouter)
    app.get('/api/v1/public-chatbotConfig/:id', chatflowsController.getSinglePublicChatbotConfig)
    app.get('/api/v1/chatflows-uploads/:id', chatflowsController.checkIfChatflowIsValidForUploads)
    app.post(
        '/api/v1/prediction/:id',
        authorizeFlowAccess({ getChatflowId: (req) => req.params.id, keyOnly: true, checkOrigin: true, chatflowPasswordGate: true }),
        (_req, res) => res.json({ text: 'ok' })
    )
    app.get(
        '/api/v1/get-upload-file',
        authorizeFlowAccess({
            getChatflowId: (req) => String(req.query.chatflowId || ''),
            chatflowPasswordGate: true,
            signedAccess: (req) => req.query.signature === 'valid-sig'
        }),
        (_req, res) => res.status(200).send('file-bytes')
    )
    app.post(
        '/api/v1/feedback/:id',
        authorizeFlowAccess({ getChatflowId: (req) => req.params.id, sessionNeedsHeader: true, chatflowPasswordGate: true }),
        (_req, res) => res.json({ ok: true })
    )
    app.put('/api/v1/feedback/:id', (_req, res) => res.json({ ok: true }))
    app.post('/api/v1/text-to-speech/generate', textToSpeechController.generateTextToSpeech)
    app.post('/api/v1/text-to-speech/abort', textToSpeechController.abortTextToSpeech)
    app.use((err: any, _req: any, res: any, _next: any) => {
        res.status(err.statusCode || 500).json({ message: err.message })
    })
    return app
}

describe('public chatflow password unlock, gating, CORS, and TTS abort', () => {
    const savedCors = process.env.CORS_ORIGINS

    beforeEach(() => {
        flowMap.clear()
        abortPool.clear()
        jest.clearAllMocks()
        resetChatflowUnlockRateLimitForTests()
        setPublicChatflowUnlockSecretForTests('route-test-secret-1234567890')
        mockAccessRollout.mockReturnValue('off')
        mockAuthenticateRequest.mockResolvedValue(undefined)
        mockAuthorizeFlowKey.mockImplementation(async (req: any, flow: any) => {
            if (!req.headers.authorization) return flow.apiAccessMode === 'public' && !flow.apikeyid
            const key = await mockAuthenticateRequest(req)
            return (
                (flow.apiAccessMode === 'public' && !flow.apikeyid) ||
                Boolean(key && key.id === flow.apikeyid && key.workspaceId === flow.workspaceId)
            )
        })
        delete process.env.CORS_ORIGINS

        flowMap.set(FLOW_ID, buildProtectedFlow())
        flowMap.set(UNPROTECTED_FLOW_ID, {
            id: UNPROTECTED_FLOW_ID,
            name: 'Open Flow',
            isPublic: true,
            cliUnpublished: false,
            apiAccessMode: 'public',
            apikeyid: '',
            workspaceId: WORKSPACE_ID,
            chatbotConfig: JSON.stringify({ title: 'Open Chat' })
        })
        flowMap.set(PRIVATE_FLOW_ID, {
            id: PRIVATE_FLOW_ID,
            name: 'Private Flow',
            isPublic: false,
            cliUnpublished: false,
            apiAccessMode: 'private',
            apikeyid: '',
            workspaceId: WORKSPACE_ID,
            chatbotConfig: JSON.stringify({ title: 'Private Chat' })
        })
    })

    afterEach(() => {
        setPublicChatflowUnlockSecretForTests(undefined)
        if (savedCors === undefined) delete process.env.CORS_ORIGINS
        else process.env.CORS_ORIGINS = savedCors
    })

    test('unlock endpoint: 404 on missing/private, 200 on unprotected public, 401 on bad password, 429 on 11th attempt, 200 + cookie + token on valid password', async () => {
        const app = createTestApp()

        await request(app).post(`/api/v1/public-chatflows/${PRIVATE_FLOW_ID}/unlock`).send({ password: 'bakery-secret' }).expect(404)
        await request(app).post('/api/v1/public-chatflows/not-a-uuid/unlock').send({ password: 'bakery-secret' }).expect(404)

        const openRes = await request(app)
            .post(`/api/v1/public-chatflows/${UNPROTECTED_FLOW_ID}/unlock`)
            .send({ password: 'anything' })
            .expect(200)
        expect(openRes.body).toEqual({ unlocked: true })

        // Valid unlock sets cookie with flags and returns unlockToken
        const okRes = await request(app)
            .post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`)
            .set('x-forwarded-proto', 'https')
            .send({ password: 'bakery-secret' })
            .expect(200)
        expect(okRes.body.unlocked).toBe(true)
        expect(typeof okRes.body.unlockToken).toBe('string')
        expect(okRes.headers['cache-control']).toBe('private, no-store')
        const setCookie = (okRes.headers['set-cookie'] || [])[0] || ''
        expect(setCookie).toContain(`${unlockCookieName(FLOW_ID)}=`)
        expect(setCookie).toContain('HttpOnly')
        expect(setCookie).toContain('SameSite=Lax')
        expect(setCookie).toContain('Secure')
        expect(setCookie).toContain('Path=/api/v1')
        // Decoded token does not expose stored unlockVersion
        const lock = readPublicPassword(flowMap.get(FLOW_ID).chatbotConfig)!
        expect(okRes.body.unlockToken).not.toContain(lock.unlockVersion)

        // Rate limit: 10 attempts total per IP+flow (1 used above + 9 wrong = 10), 11th returns 429
        for (let i = 0; i < 9; i++) {
            const bad = await request(app).post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`).send({ password: 'wrong' }).expect(401)
            expect(bad.body).toEqual({ message: 'Incorrect password.' })
            expect(bad.headers['cache-control']).toBe('no-store')
        }
        const limited = await request(app)
            .post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`)
            .send({ password: 'bakery-secret' })
            .expect(429)
        expect(limited.body.message).toContain('Too many password attempts')
        expect(limited.headers['retry-after']).toBeTruthy()
        expect(limited.headers['cache-control']).toBe('no-store')
    })

    test('gated routes return 401 passwordRequired before unlock and succeed after unlock via cookie or header; rotation invalidates old grant', async () => {
        const app = createTestApp()

        // Locked responses on all routes
        for (const call of [
            request(app).get(`/api/v1/public-chatflows/${FLOW_ID}`),
            request(app).get(`/api/v1/public-chatbotConfig/${FLOW_ID}`),
            request(app).get(`/api/v1/chatflows-uploads/${FLOW_ID}`),
            request(app).post(`/api/v1/prediction/${FLOW_ID}`).send({ question: 'hi' }),
            request(app).post(`/api/v1/feedback/${FLOW_ID}`).send({ rating: 'THUMBS_UP' }),
            request(app).get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
        ]) {
            const res = await call.expect(401)
            expect(res.body).toEqual({ passwordRequired: true, title: 'Bakery Chat' })
            expect(res.headers['cache-control']).toBe('private, no-store')
        }

        // Signed-in workspace member opening /public-chatflows/:id of protected flow STILL gets 401 passwordRequired
        const signedInApp = createTestApp({ id: 'u1', activeWorkspaceId: WORKSPACE_ID })
        await request(signedInApp).get(`/api/v1/public-chatflows/${FLOW_ID}`).expect(401)
        await request(signedInApp).get(`/api/v1/public-chatbotConfig/${FLOW_ID}`).expect(401)
        // But owning workspace session is exempt on uploads config & feedback (with internal header)
        await request(signedInApp).get(`/api/v1/chatflows-uploads/${FLOW_ID}`).expect(200)
        await request(signedInApp)
            .post(`/api/v1/feedback/${FLOW_ID}`)
            .set('x-request-from', 'internal')
            .send({ rating: 'THUMBS_UP' })
            .expect(200)

        // Unlock
        const unlockRes = await request(app)
            .post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`)
            .send({ password: 'bakery-secret' })
            .expect(200)
        const token = unlockRes.body.unlockToken
        const cookie = unlockRes.headers['set-cookie'][0].split(';')[0]

        // Unlocked via cookie -> returns fresh unlockToken on summary & config + private, no-store
        const sumCookie = await request(app).get(`/api/v1/public-chatflows/${FLOW_ID}`).set('Cookie', cookie).expect(200)
        expect(sumCookie.body.passwordProtected).toBe(true)
        expect(typeof sumCookie.body.unlockToken).toBe('string')
        expect(sumCookie.headers['cache-control']).toBe('private, no-store')

        const cfgCookie = await request(app).get(`/api/v1/public-chatbotConfig/${FLOW_ID}`).set('Cookie', cookie).expect(200)
        expect(typeof cfgCookie.body.unlockToken).toBe('string')
        expect(cfgCookie.headers['cache-control']).toBe('private, no-store')

        // Unlocked via header on prediction, feedback, signed file link, uploads
        const predRes = await request(app)
            .post(`/api/v1/prediction/${FLOW_ID}`)
            .set(UNLOCK_HEADER, token)
            .send({ question: 'hi' })
            .expect(200)
        expect(predRes.headers['cache-control']).toBe('private, no-store')
        await request(app).post(`/api/v1/feedback/${FLOW_ID}`).set(UNLOCK_HEADER, token).send({ rating: 'THUMBS_UP' }).expect(200)
        await request(app)
            .get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
            .set(UNLOCK_HEADER, token)
            .expect(200)

        // Rotate password -> old token/cookie immediately rejected
        const rotatedCfg = applyPublicPasswordChange({
            existingChatbotConfig: flowMap.get(FLOW_ID).chatbotConfig,
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'rotated-secret-999'
        })!
        flowMap.get(FLOW_ID).chatbotConfig = rotatedCfg
        await request(app).post(`/api/v1/prediction/${FLOW_ID}`).set(UNLOCK_HEADER, token).send({ question: 'hi' }).expect(401)
        await request(app).get(`/api/v1/public-chatflows/${FLOW_ID}`).set('Cookie', cookie).expect(401)
    })

    test('bypass checks: invalid or unrelated key in off mode still gets 401 passwordRequired; verified key bypasses gate (including signed file link in on mode)', async () => {
        const app = createTestApp()

        // Invalid bearer on keyless protected flow in off mode -> 401 passwordRequired
        await request(app)
            .post(`/api/v1/prediction/${FLOW_ID}`)
            .set('Authorization', 'Bearer invalid')
            .send({ question: 'hi' })
            .expect(401)
            .expect((r) => {
                expect(r.body.passwordRequired).toBe(true)
            })

        // Unrelated valid legacy key on keyless protected flow in off mode -> 401 passwordRequired
        mockAuthenticateRequest.mockResolvedValue({ id: 'other-key', workspaceId: 'other-ws', accessPolicy: { legacy: true } })
        await request(app)
            .post(`/api/v1/prediction/${FLOW_ID}`)
            .set('Authorization', 'Bearer unrelated')
            .send({ question: 'hi' })
            .expect(401)
            .expect((r) => {
                expect(r.body.passwordRequired).toBe(true)
            })
        await request(app)
            .get(`/api/v1/public-chatbotConfig/${FLOW_ID}`)
            .set('Authorization', 'Bearer unrelated')
            .expect(401)
            .expect((r) => {
                expect(r.body.passwordRequired).toBe(true)
            })

        // Enforcement mode: signed file link + authorized key -> 200; signed file link + unauthorized key -> 401 passwordRequired
        mockAccessRollout.mockReturnValue('on')
        mockAuthorizeFlowKey.mockResolvedValueOnce(true)
        await request(app)
            .get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
            .set('Authorization', 'Bearer good-key')
            .expect(200)

        mockAuthorizeFlowKey.mockRejectedValueOnce(new Error('forbidden'))
        await request(app)
            .get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
            .set('Authorization', 'Bearer unauth-key')
            .expect(401)
            .expect((r) => {
                expect(r.body.passwordRequired).toBe(true)
            })
    })

    test('TTS generate and abort gate on protected flow (including mismatched body chatflowId)', async () => {
        const app = createTestApp()
        const lock = readPublicPassword(flowMap.get(FLOW_ID).chatbotConfig)!
        const grant = signUnlockGrant(FLOW_ID, lock.unlockVersion)

        // Anonymous locked TTS generate -> 401 passwordRequired
        await request(app)
            .post('/api/v1/text-to-speech/generate')
            .send({ chatflowId: FLOW_ID, chatId: 'c1', chatMessageId: 'm1', text: 'hello' })
            .expect(401)
            .expect((r) => expect(r.body.passwordRequired).toBe(true))

        // Start a TTS stream after unlocking (keep it pending until aborted)
        let releaseStream!: () => void
        mockConvertTTS.mockImplementationOnce(
            (_text: any, _cfg: any, _opts: any, _ctrl: any, _onStart: any, _onData: any, onEnd: () => Promise<void>) =>
                new Promise<void>((resolve) => {
                    releaseStream = () => {
                        void onEnd().then(resolve)
                    }
                })
        )
        const streamPromise = request(app)
            .post('/api/v1/text-to-speech/generate')
            .set(UNLOCK_HEADER, grant)
            .send({ chatflowId: FLOW_ID, chatId: 'c1', chatMessageId: 'm1', text: 'hello' })
            .then((res) => res)

        // Wait a tick for stream to register in abortControllerPool
        await new Promise((r) => setTimeout(r, 30))
        expect(abortPool.has('tts_c1_m1')).toBe(true)

        // Abort without grant -> 401 passwordRequired, stream stays active
        await request(app)
            .post('/api/v1/text-to-speech/abort')
            .send({ chatflowId: FLOW_ID, chatId: 'c1', chatMessageId: 'm1' })
            .expect(401)
            .expect((r) => expect(r.body.passwordRequired).toBe(true))
        expect(abortPool.has('tts_c1_m1')).toBe(true)
        expect(mockStreamTTSAbortEvent).not.toHaveBeenCalled()

        // Abort with unprotected flow id in body -> 500 mismatch, stream stays active
        await request(app)
            .post('/api/v1/text-to-speech/abort')
            .send({ chatflowId: UNPROTECTED_FLOW_ID, chatId: 'c1', chatMessageId: 'm1' })
            .expect(500)
        expect(abortPool.has('tts_c1_m1')).toBe(true)
        expect(mockStreamTTSAbortEvent).not.toHaveBeenCalled()

        // Abort with valid unlock header -> 200 and emits abort event
        await request(app)
            .post('/api/v1/text-to-speech/abort')
            .set(UNLOCK_HEADER, grant)
            .send({ chatflowId: FLOW_ID, chatId: 'c1', chatMessageId: 'm1' })
            .expect(200)
        expect(mockStreamTTSAbortEvent).toHaveBeenCalledWith('c1', 'm1')
        releaseStream()
        const streamRes = await streamPromise
        expect(streamRes.headers['cache-control']).toBe('private, no-store')
    })

    test('CORS enforces flow allowedOrigins on protected flows even when CORS_ORIGINS=* and returns 403 on unlock from disallowed origin', async () => {
        flowMap.set(FLOW_ID, buildProtectedFlow({ allowedOrigins: ['https://allowed.example.com'] }))
        process.env.CORS_ORIGINS = '*'
        const app = createTestApp()
        const lock = readPublicPassword(flowMap.get(FLOW_ID).chatbotConfig)!
        const grant = signUnlockGrant(FLOW_ID, lock.unlockVersion)

        // Disallowed origin gets no Access-Control-Allow-Origin AND 403 on unlock
        const badUnlock = await request(app)
            .post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`)
            .set('Origin', 'https://evil.example.com')
            .send({ password: 'bakery-secret' })
            .expect(403)
        expect(badUnlock.headers['access-control-allow-origin']).toBeUndefined()
        expect(badUnlock.body.message).toBe('Site blocked')

        // Allowed origin succeeds with ACAO
        const goodUnlock = await request(app)
            .post(`/api/v1/public-chatflows/${FLOW_ID}/unlock`)
            .set('Origin', 'https://allowed.example.com')
            .send({ password: 'bakery-secret' })
            .expect(200)
        expect(goodUnlock.headers['access-control-allow-origin']).toBe('https://allowed.example.com')

        // Disallowed origin on get-upload-file with unlock header refused even with CORS_ORIGINS=*
        const badFile = await request(app)
            .get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
            .set('Origin', 'https://evil.example.com')
            .set(UNLOCK_HEADER, grant)
        expect(badFile.headers['access-control-allow-origin']).toBeUndefined()

        // Allowed origin on get-upload-file with unlock header gets ACAO
        const goodFile = await request(app)
            .get(`/api/v1/get-upload-file?chatflowId=${FLOW_ID}&chatId=c1&fileName=a.png&signature=valid-sig`)
            .set('Origin', 'https://allowed.example.com')
            .set(UNLOCK_HEADER, grant)
            .expect(200)
        expect(goodFile.headers['access-control-allow-origin']).toBe('https://allowed.example.com')
    })

    test('TTS rejects an unrelated same-workspace API key even when req.user.activeWorkspaceId is populated', async () => {
        mockAccessRollout.mockReturnValue('on')
        mockAuthorizeFlowKey.mockResolvedValue(false)
        const app = createTestApp({ activeWorkspaceId: WORKSPACE_ID, apiKeyId: 'unrelated-key' })
        await request(app)
            .post('/api/v1/text-to-speech/generate')
            .set('Authorization', 'Bearer unrelated-key')
            .send({ chatflowId: FLOW_ID, chatId: 'c1', chatMessageId: 'm1', text: 'hello' })
            .expect(401)
            .expect((r) => expect(r.body.passwordRequired).toBe(true))
    })

    test('unlock rate limit normalizes UUID casing so uppercase/lowercase share one bucket', async () => {
        const app = createTestApp()
        for (let i = 0; i < 10; i++) {
            const idVariant = i % 2 === 0 ? FLOW_ID.toLowerCase() : FLOW_ID.toUpperCase()
            await request(app).post(`/api/v1/public-chatflows/${idVariant}/unlock`).send({ password: 'wrong-password' }).expect(401)
        }
        await request(app).post(`/api/v1/public-chatflows/${FLOW_ID.toUpperCase()}/unlock`).send({ password: 'bakery-secret' }).expect(429)
    })

    test('CORS for PUT /api/v1/feedback/:feedbackId and its OPTIONS preflight resolves the owning chatflow', async () => {
        const FEEDBACK_ID = '99999999-9999-4999-8999-999999999999'
        flowMap.set(FLOW_ID, buildProtectedFlow({ allowedOrigins: ['https://allowed.example.com'] }))
        feedbackMap.set(FEEDBACK_ID, { id: FEEDBACK_ID, chatflowid: FLOW_ID })
        process.env.CORS_ORIGINS = 'https://other.example.com'
        const app = createTestApp()

        // Preflight OPTIONS for PUT resolves FEEDBACK_ID -> FLOW_ID -> allowed origin gets ACAO
        const preflightAllowed = await request(app)
            .options(`/api/v1/feedback/${FEEDBACK_ID}`)
            .set('Origin', 'https://allowed.example.com')
            .set('Access-Control-Request-Method', 'PUT')
            .set('Access-Control-Request-Headers', UNLOCK_HEADER)
            .expect(204)
        expect(preflightAllowed.headers['access-control-allow-origin']).toBe('https://allowed.example.com')

        // Actual PUT from allowed origin gets ACAO
        const putAllowed = await request(app)
            .put(`/api/v1/feedback/${FEEDBACK_ID}`)
            .set('Origin', 'https://allowed.example.com')
            .set(UNLOCK_HEADER, 'dummy')
            .send({ rating: 'THUMBS_UP' })
            .expect(200)
        expect(putAllowed.headers['access-control-allow-origin']).toBe('https://allowed.example.com')

        // Disallowed origin gets no ACAO on PUT
        const putBlocked = await request(app)
            .put(`/api/v1/feedback/${FEEDBACK_ID}`)
            .set('Origin', 'https://evil.example.com')
            .set(UNLOCK_HEADER, 'dummy')
            .send({ rating: 'THUMBS_UP' })
            .expect(200)
        expect(putBlocked.headers['access-control-allow-origin']).toBeUndefined()
    })
})

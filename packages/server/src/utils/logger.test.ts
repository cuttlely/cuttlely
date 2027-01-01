import { EventEmitter } from 'events'
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals'

// ---------- mocks (must be hoisted) ----------
const mockExistsSync = jest.fn()
const mockMkdirSync = jest.fn()

jest.mock('fs', () => ({
    existsSync: (...args: any[]) => mockExistsSync(...args),
    mkdirSync: (...args: any[]) => mockMkdirSync(...args)
}))

function storageModule() {
    const winston = require('winston')
    return {
        StorageProviderFactory: {
            getProvider: jest.fn(() => ({
                getLoggerTransports: jest.fn(() => [new winston.transports.Console()])
            }))
        }
    }
}

jest.mock('../../src/utils/config', () => ({
    __esModule: true,
    default: {
        logging: { dir: '/tmp/flowise-test-logs' }
    }
}))

// ---------- load logger only after mocks (so our mocks are used) ----------
let logger: any
let expressRequestLogger: (req: any, res: any, next: any) => void
let auditLogger: any
let redactLoggedUrl: (url: string) => string
let redactLoggedHeaderValue: (value: unknown) => unknown
let redactLoggedCookies: (header: string) => string
let sanitizeLoggedObject: (value: unknown, seen?: WeakSet<object>, maskEmails?: boolean) => unknown
let suppressLoggedRequestBody: (method: string, url: string) => boolean

const ORIGINAL_ENV = process.env

describe('logger.ts', () => {
    beforeAll(() => {
        mockExistsSync.mockReturnValue(false) // so line 22 (mkdirSync) runs when module loads
        jest.resetModules()
        let mod!: typeof import('./logger')
        jest.isolateModules(() => {
            // Source-only and built workspaces resolve different module IDs. Install
            // the test storage provider on both before the logger opens any transport.
            let entry: string | undefined
            try {
                entry = require.resolve('@cuttlely/components')
            } catch {
                // No compiled component entry in the source-only test job.
            }
            if (entry) jest.doMock(entry, storageModule)
            jest.doMock('@cuttlely/components', storageModule, { virtual: true })
            mod = require('./logger')
        })
        logger = mod.default
        expressRequestLogger = mod.expressRequestLogger
        auditLogger = mod.auditLogger
        redactLoggedUrl = mod.redactLoggedUrl
        redactLoggedHeaderValue = mod.redactLoggedHeaderValue
        redactLoggedCookies = mod.redactLoggedCookies
        sanitizeLoggedObject = mod.sanitizeLoggedObject
        suppressLoggedRequestBody = mod.suppressLoggedRequestBody
        // Assert here so beforeEach's clearAllMocks() doesn't wipe call history
        expect(mockExistsSync).toHaveBeenCalled()
        expect(mockMkdirSync).toHaveBeenCalled()
    })

    beforeEach(() => {
        process.env = { ...ORIGINAL_ENV }
        jest.clearAllMocks()
    })

    afterEach(() => {
        process.env = ORIGINAL_ENV
    })

    describe('expressRequestLogger', () => {
        const next = jest.fn()

        it('calls next()', () => {
            const req = { url: '/api/v1/chatflows', method: 'GET', params: {} } as any
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
        })

        it('does not log when URL is in unwantedLogURLs (ping)', () => {
            const req = { url: '/api/v1/ping', method: 'GET', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
            expect(infoSpy).not.toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('does not log when URL is in unwantedLogURLs (node-icon)', () => {
            const req = { url: '/api/v1/node-icon/xyz', method: 'GET', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
            expect(infoSpy).not.toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('does not log when URL does not match /api/v1/', () => {
            const req = { url: '/health', method: 'GET', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
            expect(infoSpy).not.toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('does not write an API key from the chatflows or verify path', () => {
            const secret = 'super-secret-bearer-token'
            const chatflows = redactLoggedUrl(`/api/v1/chatflows/apikey/${secret}?keyonly=1`)
            const verify = redactLoggedUrl(`/api/v1/verify/apikey/${secret}`)
            expect(chatflows).toBe('/api/v1/chatflows/apikey/[redacted]?keyonly=1')
            expect(verify).toBe('/api/v1/verify/apikey/[redacted]')
            expect(chatflows).not.toContain(secret)
            expect(verify).not.toContain(secret)
        })

        it('does not write a one-time link token from the query or the fragment', () => {
            const secret = 'exampletokenexampletokenexampletoken12'
            const logged = redactLoggedUrl(`/api/v1/auth/local/accept?token=${secret}#token=${secret}`)
            expect(logged).toBe('/api/v1/auth/local/accept?token=[redacted]#token=[redacted]')
            expect(logged).not.toContain(secret)
        })

        it('logs only method, path, and status for first-run setup and owner routes', () => {
            process.env.DEBUG = 'true'
            const secret = 'setup-code-example-value'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const cases = [
                [`/cli-login?challenge=${secret}`, '/cli-login', 200],
                ['/api/v1/apikey/cli-approve', '/api/v1/apikey/cli-approve', 200],
                ['/api/v1/verify/apikey/cli-session', '/api/v1/verify/apikey/cli-session', 401],
                [`/api/v1/account/register?setupCode=${secret}&code=${secret}#code=${secret}`, '/api/v1/account/register', 201],
                [`/api/v1/server-setup/owner?code=${secret}#%63ode=${secret}`, '/api/v1/server-setup/owner', 200],
                [`/api/v1/server-setup/open?%2563ode=${secret}`, '/api/v1/server-setup/open', 200],
                [`/organization-setup?code=${secret}#code=${secret}`, '/organization-setup', 200],
                [`/server-setup?setupCode=${secret}`, '/server-setup', 200],
                [`/setup?code=${secret}#panel=1`, '/setup', 200]
            ] as const
            for (const [url, path, status] of cases) {
                infoSpy.mockClear()
                const res = new EventEmitter() as EventEmitter & { statusCode: number }
                res.statusCode = status
                const req = {
                    url,
                    method: 'POST',
                    params: {},
                    body: { setupCode: secret, code: secret, name: 'Rosa' },
                    query: { setupCode: secret, code: secret },
                    headers: {
                        cookie: `code=${secret}`,
                        referer: `http://127.0.0.1/server-setup?code=${secret}`,
                        'x-original-url': `%63ode=${secret}`
                    }
                } as any
                expressRequestLogger(req, res as any, next)
                expect(infoSpy).not.toHaveBeenCalled()
                res.emit('finish')
                expect(infoSpy).toHaveBeenCalledTimes(1)
                expect(infoSpy.mock.calls[0]).toEqual([`⬆️ POST ${path} ${status}`])
                const logged = JSON.stringify(infoSpy.mock.calls)
                expect(logged).not.toContain(secret)
                expect(logged).not.toContain('?')
                expect(logged).not.toContain('#')
                expect(logged).not.toContain('cookie')
                expect(logged).not.toContain('referer')
                expect(logged).not.toContain('Rosa')
            }
            infoSpy.mockRestore()
        })

        it('masks a parameter name only after it is fully percent-decoded', () => {
            const secret = 'setup-code-example-value'
            const kept = 'kept-encode-value'
            expect(redactLoggedUrl(`/api/v1/chatflows?%63ode=${secret}#code=${secret}&token=${secret}`)).toBe(
                `/api/v1/chatflows?%63ode=[redacted]#code=[redacted]&token=[redacted]`
            )
            expect(redactLoggedUrl(`/api/v1/chatflows?%2563ode=${secret}&lang=en#%63ode=${secret}`)).toBe(
                `/api/v1/chatflows?%2563ode=[redacted]&lang=en#%63ode=[redacted]`
            )
            expect(
                redactLoggedUrl(
                    `/api/v1/chatflows?setupCode=${secret}&code=${secret}&Code=${secret}#code=${secret}&setupCode=${secret}&encode=${kept}`
                )
            ).toBe(
                `/api/v1/chatflows?setupCode=[redacted]&code=[redacted]&Code=[redacted]#code=[redacted]&setupCode=[redacted]&encode=${kept}`
            )
            expect(redactLoggedHeaderValue(`%63ode=${secret}`)).toBe('%63ode=[redacted]')
            expect(redactLoggedHeaderValue(`%2563ode=${secret}`)).toBe('%2563ode=[redacted]')
            expect(redactLoggedHeaderValue(`http://127.0.0.1/organization-setup?code=${secret}#%63ode=${secret}`)).toBe(
                'http://127.0.0.1/organization-setup?code=[redacted]#%63ode=[redacted]'
            )
            expect(redactLoggedCookies(`theme=light; code=${secret}; %63ode=${secret}; SetupCode=${secret}`)).toBe(
                'theme=light; code=[redacted]; %63ode=[redacted]; SetupCode=[redacted]'
            )
            expect(redactLoggedCookies(`theme=light; cuttlely-setup=${secret}; Cuttlely-Setup=${secret}`)).toBe(
                'theme=light; cuttlely-setup=[redacted]; Cuttlely-Setup=[redacted]'
            )
            for (const value of [
                redactLoggedUrl(`/api/v1/chatflows?%2563ode=${secret}`),
                String(redactLoggedHeaderValue(`%63ode=${secret}`)),
                redactLoggedCookies(`code=${secret}`)
            ]) {
                expect(value).not.toContain(secret)
            }
        })

        it('does not write a setup code from any header that can carry a URL in the debug record', () => {
            process.env.DEBUG = 'true'
            const secret = 'setup-code-example-value'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/chatflows',
                method: 'POST',
                params: {},
                body: { name: 'Rosa' },
                query: {},
                headers: {
                    referer: `http://127.0.0.1/organization-setup?code=${secret}#%63ode=${secret}`,
                    origin: `http://127.0.0.1/server-setup#code=${secret}`,
                    'x-original-url': `/organization-setup?%63ode=${secret}&lang=en`,
                    'x-forwarded-uri': `/server-setup?setupCode=${secret}`,
                    'x-rewrite-url': [`/setup?Code=${secret}`],
                    'x-custom-note': `code=${secret}; lang=en`,
                    'x-bare-code': `%63ode=${secret}`,
                    'x-double-code': `%2563ode=${secret}`,
                    cookie: `theme=light; code=${secret}`,
                    'user-agent': 'example-agent/1.0'
                }
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain(secret)
            const meta = infoSpy.mock.calls[0][1] as { request: { headers: Record<string, unknown> } }
            expect(meta.request.headers.referer).toBe('http://127.0.0.1/organization-setup?code=[redacted]#%63ode=[redacted]')
            expect(meta.request.headers['x-original-url']).toBe('/organization-setup?%63ode=[redacted]&lang=en')
            expect(meta.request.headers['x-bare-code']).toBe('%63ode=[redacted]')
            expect(meta.request.headers['x-double-code']).toBe('%2563ode=[redacted]')
            expect(meta.request.headers.cookie).toBe('theme=light; code=[redacted]')
            expect(meta.request.headers['user-agent']).toBe('example-agent/1.0')
            infoSpy.mockRestore()
        })

        it('does not write the invite token or a session from the cookie header in the debug record', () => {
            process.env.DEBUG = 'true'
            const invite = 'exampleinvitetokenexampleinvitetoken99'
            const sealed = 'sealed-authkit-session-value'
            const local = 'local-session-value'
            const oidcBrowser = 'oidc-browser-binding-value'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/auth/callback?code=made-up',
                method: 'POST',
                params: {},
                body: { token: invite },
                query: {},
                headers: {
                    cookie: `theme=light; Cuttlely-Invite=${invite}; wos-session=${sealed}; cuttlely-local-session=${local}; cuttlely-oidc-browser=${oidcBrowser}; cuttlely-setup=${sealed}; code=${invite}`
                }
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            for (const secret of [invite, sealed, local, oidcBrowser]) expect(logged).not.toContain(secret)
            const meta = infoSpy.mock.calls[0][1] as { request: { headers: { cookie: string } } }
            expect(meta.request.headers.cookie).toBe(
                'theme=light; Cuttlely-Invite=[redacted]; wos-session=[redacted]; cuttlely-local-session=[redacted]; cuttlely-oidc-browser=[redacted]; cuttlely-setup=[redacted]; code=[redacted]'
            )
            infoSpy.mockRestore()
        })

        it('logs GET request (requestLogger.http path)', () => {
            const req = { url: '/api/v1/chatflows', method: 'GET', params: {} } as any
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
        })

        it('suppresses credential mutations and every Query Lab body regardless of URL decoration', () => {
            for (const method of ['POST', 'PUT', 'PATCH']) {
                expect(suppressLoggedRequestBody(method, '/api/v1/credentials')).toBe(true)
                expect(suppressLoggedRequestBody(method, '/api/v1/credentials/credential-1/?view=edit')).toBe(true)
            }
            expect(suppressLoggedRequestBody('POST', '/api/v1/query-lab/flow-1/catalog?refresh=true')).toBe(true)
            expect(suppressLoggedRequestBody('GET', '/api/v1/query-lab/flow-1/catalog/')).toBe(true)
            expect(suppressLoggedRequestBody('GET', '/api/v1/credentials/credential-1')).toBe(false)
        })

        it('recursively hides credential payloads and provider secret spellings without optional settings', () => {
            delete process.env.LOG_SANITIZE_BODY_FIELDS
            const secret = 'zz-synthetic-provider-key'
            const sanitized = sanitizeLoggedObject({
                plainDataObj: { harmless: 'value', apiKey: secret },
                nested: [
                    { ProviderApiKey: secret },
                    { client_secret: secret },
                    { safe: 'kept' },
                    [{ accessToken: secret }, { CALLBACK_SECRET: secret }, { providerSecretKey: secret }]
                ]
            }) as any
            expect(JSON.stringify(sanitized)).not.toContain(secret)
            expect(sanitized.plainDataObj).toBe('[redacted]')
            expect(sanitized.nested[2].safe).toBe('kept')
        })

        it('sanitizes circular Axios-style error graphs without overflowing the stack', () => {
            const request: any = { method: 'GET', path: '/api/v1/prediction' }
            const response: any = { status: 502, config: request }
            request.res = response
            response.request = request
            const error: any = { message: 'socket hang up', request, response, config: request }
            const sanitized = sanitizeLoggedObject(error) as any
            expect(sanitized.message).toBe('socket hang up')
            expect(sanitized.request).toBeDefined()
            // The first visit clones the nested graph; the back-edge becomes '[Circular]'.
            expect(
                sanitized.response === '[Circular]' || sanitized.request.res?.request === '[Circular]' || sanitized.request === '[Circular]'
            ).toBe(true)
        })

        it('preserves long error messages with package scopes when email masking is disabled for Winston entries', () => {
            const longMessage =
                'The installation encryption key could not be verified. ' +
                'at start (/workspace/node_modules/@cuttlely/server/dist/index.js:1:1) '.repeat(12)
            const sanitized = sanitizeLoggedObject(
                { level: 'error', message: longMessage, apiKey: 'zz-secret-value' },
                new WeakSet(),
                false
            ) as any
            expect(sanitized.message).toContain('The installation encryption key could not be verified.')
            expect(sanitized.apiKey).toBe('[redacted]')
        })

        it('does not emit a synthetic key from suppressed request bodies at debug level', () => {
            process.env.DEBUG = 'true'
            const secret = 'zz-synthetic-request-key'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            for (const req of [
                {
                    url: '/api/v1/credentials/?source=dialog',
                    originalUrl: '/api/v1/credentials/?source=dialog',
                    method: 'POST',
                    params: {},
                    query: {},
                    headers: {},
                    body: { plainDataObj: { apiKey: secret } }
                },
                {
                    url: '/api/v1/query-lab/flow-1/config/test?attempt=1',
                    originalUrl: '/api/v1/query-lab/flow-1/config/test?attempt=1',
                    method: 'POST',
                    params: {},
                    query: {},
                    headers: {},
                    body: { nested: { providerApiKey: secret } }
                },
                {
                    url: '/api/v1/credentials/credential-1',
                    originalUrl: '/api/v1/credentials/credential-1',
                    method: 'PUT',
                    params: {},
                    query: {},
                    headers: {},
                    body: { plainDataObj: { providerSecretKey: secret } }
                },
                {
                    url: '/api/v1/query-lab/flow-1/catalog',
                    originalUrl: '/api/v1/query-lab/flow-1/catalog',
                    method: 'POST',
                    params: {},
                    query: {},
                    headers: {},
                    body: { refused: { accessToken: secret } }
                },
                {
                    url: '/api/v1/query-lab/flow-1/suggestions',
                    originalUrl: '/api/v1/query-lab/flow-1/suggestions',
                    method: 'POST',
                    params: {},
                    query: {},
                    headers: {},
                    body: { failure: { clientSecret: secret } }
                }
            ])
                expressRequestLogger(req as any, {} as any, next)
            expect(JSON.stringify(infoSpy.mock.calls)).not.toContain(secret)
            for (const call of infoSpy.mock.calls) expect((call[1] as any).request.body).toBe('[redacted]')
            infoSpy.mockRestore()
        })

        it('does not write a question search on the check history request line', () => {
            const secret = 'do-you-have-rye-loaves'
            const logged = redactLoggedUrl(`/api/v1/flow-drafts/flow-1/check/history?limit=50&q=${secret}&source=chat`)
            expect(logged).toBe('/api/v1/flow-drafts/flow-1/check/history?limit=50&q=[redacted]&source=chat')
            expect(logged).not.toContain(secret)
        })

        it('does not write a question search or page cursor in the debug query record', () => {
            process.env.DEBUG = 'true'
            const search = 'do-you-have-rye-loaves'
            const token = 'signed-page-cursor-token'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: `/api/v1/flow-drafts/flow-1/check/history?limit=50&q=${search}&cursor=${token}`,
                method: 'POST',
                params: {},
                body: {},
                query: { limit: '50', q: search, cursor: token, Cursor: token },
                headers: {}
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain(search)
            expect(logged).not.toContain(token)
            const meta = infoSpy.mock.calls[0][1] as { request: { query: Record<string, string>; url: string } }
            expect(meta.request.query).toEqual({ limit: '50', q: '[redacted]', cursor: '[redacted]', Cursor: '[redacted]' })
            expect(meta.request.url).not.toContain(search)
            expect(meta.request.url).not.toContain(token)
            infoSpy.mockRestore()
        })

        it('masks an email-like query value and finishes a long repeated string', () => {
            process.env.DEBUG = 'true'
            const repeated = 'a'.repeat(20000)
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const started = performance.now()
            const req = {
                url: '/api/v1/chatflows',
                method: 'POST',
                params: {},
                body: {},
                query: {
                    note: `${repeated}@${repeated}.com`,
                    local: `${'a'.repeat(200)}@${'b'.repeat(200)}.com`,
                    remark: 'see jane@bakery.example today',
                    pair: 'a@b.co and c@d.co'
                },
                headers: {}
            } as any
            expressRequestLogger(req, {} as any, next)
            expect(performance.now() - started).toBeLessThan(1000)
            const query = (infoSpy.mock.calls[0][1] as { request: { query: Record<string, string> } }).request.query
            expect(query.note).toBe('**********')
            expect(query.local).toBe('**********')
            expect(query.remark).toBe('see ********** today')
            expect(query.pair).toBe('********** and **********')
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain(repeated.slice(0, 40))
            expect(logged).not.toContain('jane@bakery.example')
            infoSpy.mockRestore()
        })

        it('redacts bracketed search and cursor keys in the debug query record', () => {
            process.env.DEBUG = 'true'
            const search = 'do-you-have-rye-loaves'
            const token = 'signed-page-cursor-token'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/flow-drafts/flow-1/check/history?limit=50',
                method: 'POST',
                params: {},
                body: {},
                query: {
                    limit: '50',
                    'q[]': search,
                    'q[0]': search,
                    'cursor[]': token,
                    'cursor[0]': token,
                    '%71': search,
                    'q%5B0%5D': search
                },
                headers: {}
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain(search)
            expect(logged).not.toContain(token)
            const query = (infoSpy.mock.calls[0][1] as { request: { query: Record<string, string> } }).request.query
            expect(query.limit).toBe('50')
            expect(query['q[]']).toBe('[redacted]')
            expect(query['q[0]']).toBe('[redacted]')
            expect(query['cursor[]']).toBe('[redacted]')
            expect(query['cursor[0]']).toBe('[redacted]')
            expect(query['%71']).toBe('[redacted]')
            expect(query['q%5B0%5D']).toBe('[redacted]')
            infoSpy.mockRestore()
        })

        it('does not write a search or cursor under a bracketed or encoded name', () => {
            const search = 'do-you-have-rye-loaves'
            const token = 'signed-page-cursor-token'
            const cases = [
                [`q[]=${search}`, 'q[]=[redacted]'],
                [`q[0]=${search}`, 'q[0]=[redacted]'],
                [`%71=${search}`, '%71=[redacted]'],
                [`q%5B0%5D=${search}`, 'q%5B0%5D=[redacted]'],
                [`cursor[]=${token}`, 'cursor[]=[redacted]'],
                [`cursor[0]=${token}`, 'cursor[0]=[redacted]'],
                [`%63ursor=${token}`, '%63ursor=[redacted]'],
                [`cursor%5B%5D=${token}`, 'cursor%5B%5D=[redacted]']
            ]
            for (const [form, expected] of cases) {
                const logged = redactLoggedUrl(`/api/v1/flow-drafts/flow-1/check/history?limit=1&${form}&source=chat`)
                expect(logged).toBe(`/api/v1/flow-drafts/flow-1/check/history?limit=1&${expected}&source=chat`)
                expect(logged).not.toContain(search)
                expect(logged).not.toContain(token)
            }
        })

        it('does not write a history page cursor on the request line', () => {
            const token = 'signed-page-cursor-token'
            const logged = redactLoggedUrl(`/api/v1/flow-drafts/flow-1/check/history?cursor=${token}&limit=1`)
            expect(logged).toBe('/api/v1/flow-drafts/flow-1/check/history?cursor=[redacted]&limit=1')
            expect(logged).not.toContain(token)
            const later = redactLoggedUrl(`/api/v1/flow-drafts/flow-1/check/history?limit=1&Cursor=${token}`)
            expect(later).not.toContain(token)
            expect(later).toContain('Cursor=[redacted]')
        })

        it('does not write a client session id or session token on the request line', () => {
            process.env.DEBUG = 'true'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/prediction/flow?chatId=victim-session&sessionToken=sekret-token',
                method: 'POST',
                params: {},
                body: {
                    chatId: 'victim-session',
                    sessionToken: 'sekret-token',
                    overrideConfig: { sessionId: 'victim-session' }
                },
                query: { chatId: 'victim-session', sessionId: 'victim-session' },
                headers: { 'x-cuttlely-session-token': 'sekret-token' }
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain('victim-session')
            expect(logged).not.toContain('sekret-token')
            expect(logged).toContain('[redacted]')
            infoSpy.mockRestore()
        })

        it('does not write the GitHub token from a connect request body', () => {
            process.env.DEBUG = 'true'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/flow-versions/github',
                method: 'PUT',
                params: {},
                body: { repo: 'acme/flows', token: 'test-token-NOT-REAL-7f3a9c' },
                query: {},
                headers: {}
            } as any
            expressRequestLogger(req, {} as any, next)
            expect(JSON.stringify(infoSpy.mock.calls)).not.toContain('test-token-NOT-REAL')
            infoSpy.mockRestore()
        })

        it('does not write a local password or the local session cookie on a debug line', () => {
            process.env.DEBUG = 'true'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const password = 'Sup3r-Secret!'
            const nextPassword = 'An0ther-Secret!'
            const cookie = 'local-session-cookie-value'
            expressRequestLogger(
                {
                    url: '/api/v1/auth/local/login',
                    method: 'POST',
                    params: {},
                    body: { email: 'ada@example.com', Email: 'Ada@Localhost', profile: { email: 'nested@localhost' }, password },
                    query: {},
                    headers: { cookie: `cuttlely-local-session=${cookie}` }
                } as any,
                {} as any,
                next
            )
            expressRequestLogger(
                {
                    url: '/api/v1/auth/local/password',
                    method: 'POST',
                    params: {},
                    body: { currentPassword: password, newPassword: nextPassword },
                    query: {},
                    headers: { cookie: `other=1; cuttlely-local-session=${cookie}` }
                } as any,
                {} as any,
                next
            )
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain(password)
            expect(logged).not.toContain(nextPassword)
            expect(logged).not.toContain(cookie)
            expect(logged).not.toContain('ada@example.com')
            expect(logged).not.toContain('Ada@Localhost')
            expect(logged).not.toContain('nested@localhost')
            expect(logged).toContain('cuttlely-local-session=[redacted]')
            expect(logged).toContain('[redacted]')
            infoSpy.mockRestore()
        })

        it('logs POST request (requestLogger.info + logger.info path)', () => {
            const req = { url: '/api/v1/chatflows', method: 'POST', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
            expect(infoSpy).toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('logs PUT request', () => {
            const req = { url: '/api/v1/chatflows/1', method: 'PUT', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(infoSpy).toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('does not log a rejected server-settings body', () => {
            process.env.DEBUG = 'true'
            const secret = 'fake-langsmith-key-b3'
            const redis = 'redis://fake-user:fake-pass-b3@example.invalid:6399/0'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            const auditSpy = jest.spyOn(auditLogger, 'info').mockImplementation(() => {})
            const req = {
                url: '/api/v1/server-settings/read-only/LANGSMITH_API_KEY',
                method: 'PUT',
                params: { key: 'LANGSMITH_API_KEY' },
                body: { value: secret, redis },
                query: {},
                headers: {}
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls) + JSON.stringify(auditSpy.mock.calls)
            expect(logged).toContain('[redacted]')
            expect(logged).not.toContain(secret)
            expect(logged).not.toContain('fake-pass-b3')
            expect(logged).not.toContain('example.invalid')
            infoSpy.mockRestore()
            auditSpy.mockRestore()
        })

        it('logs DELETE request', () => {
            const req = { url: '/api/v1/chatflows/1', method: 'DELETE', params: {} } as any
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {})
            expressRequestLogger(req, {} as any, next)
            expect(infoSpy).toHaveBeenCalled()
            infoSpy.mockRestore()
        })

        it('when DEBUG=true runs sanitization (getSensitiveBodyFields, getSensitiveHeaderFields, sanitizeObject)', () => {
            process.env.DEBUG = 'true'
            process.env.LOG_SANITIZE_BODY_FIELDS = 'password,secret'
            process.env.LOG_SANITIZE_HEADER_FIELDS = 'authorization'

            const req = {
                url: '/api/v1/chatflows',
                method: 'POST',
                params: {},
                body: { password: 'mypass', user: 'john@example.com' },
                query: { token: 'x@y.z' },
                headers: { authorization: 'Bearer xxx', 'content-type': 'application/json' }
            } as any
            const res = {} as any

            expressRequestLogger(req, res, next)
            expect(next).toHaveBeenCalled()
        })

        it('when DEBUG=true and no sanitize env vars still includes body/query/headers', () => {
            process.env.DEBUG = 'true'
            delete process.env.LOG_SANITIZE_BODY_FIELDS
            delete process.env.LOG_SANITIZE_HEADER_FIELDS

            const req = {
                url: '/api/v1/chatflows',
                method: 'POST',
                params: {},
                body: { foo: 1 },
                query: {},
                headers: {}
            } as any

            expressRequestLogger(req, {} as any, next)
            expect(next).toHaveBeenCalled()
        })

        it('always redacts Authorization, X-API-Key, and X-IBM-THREAD-ID in the debug request log', () => {
            process.env.DEBUG = 'true'
            delete process.env.LOG_SANITIZE_HEADER_FIELDS
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            const req = {
                url: '/api/v1/orchestrate/flow-1',
                method: 'POST',
                params: {},
                body: { messages: [{ role: 'user', content: 'Hi' }] },
                query: {},
                headers: {
                    authorization: 'Bearer bakery-orchestrate-key',
                    'x-api-key': 'bakery-orchestrate-key',
                    'x-ibm-thread-id': 'Ada-thread-01'
                }
            } as any
            expressRequestLogger(req, {} as any, next)
            const logged = JSON.stringify(infoSpy.mock.calls)
            expect(logged).not.toContain('bakery-orchestrate-key')
            expect(logged).not.toContain('Ada-thread-01')
            expect(logged).toContain('[redacted]')
            infoSpy.mockRestore()
        })

        it('skips the body for Orchestrate and A2A paths at debug', () => {
            process.env.DEBUG = 'true'
            const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => logger)
            for (const url of ['/api/v1/orchestrate/flow-1', '/api/v1/a2a/flow-1']) {
                infoSpy.mockClear()
                const req = {
                    url,
                    method: 'POST',
                    params: {},
                    body: { question: 'secret-question-text', params: { message: { contextId: 'raw-context-id' } } },
                    query: {},
                    headers: {}
                } as any
                expressRequestLogger(req, {} as any, next)
                const logged = JSON.stringify(infoSpy.mock.calls)
                expect(logged).toContain('"[redacted]"')
                expect(logged).not.toContain('secret-question-text')
                expect(logged).not.toContain('raw-context-id')
            }
            infoSpy.mockRestore()
        })
    })

    describe('exports', () => {
        it('default logger has log methods', () => {
            expect(logger.info).toBeDefined()
            expect(logger.error).toBeDefined()
            expect(logger.warn).toBeDefined()
            expect(logger.debug).toBeDefined()
        })

        it('auditLogger is defined', () => {
            expect(auditLogger).toBeDefined()
            expect(typeof auditLogger.log).toBe('function')
        })
    })
})

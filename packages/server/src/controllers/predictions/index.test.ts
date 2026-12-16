// A HARNESS canvas on the public prediction route uses the harness runtime.
// A chatflow still builds through the prediction service. The route's own checks stay in front.
import express from 'express'
import request from 'supertest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { generateSecretHash } from '../../utils/apiKey'
import { configureSessionOwnershipForTests, createMemoryGrantStore, resetSessionOwnershipForTests } from '../../utils/sessionOwnership'

jest.setTimeout(30_000)

jest.mock('../../utils/logger', () => ({
    __esModule: true,
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}))

// Multipart files land on disk with a path, as in a deployment, so a refused upload can be checked for removal.
jest.mock('../../utils', () => {
    const multer = require('multer')
    const os = require('os')
    return { getMulterStorage: () => multer({ dest: os.tmpdir() }) }
})

const mockRemoveUpload = jest.fn(async (path: string) => require('fs').rmSync(path, { force: true }))
jest.mock('@cuttlely/components', () => ({
    ...jest.requireActual('@cuttlely/components'),
    removeSpecificFileFromUpload: (path: string) => mockRemoveUpload(path)
}))

const mockDb = { chatflows: new Map<string, Record<string, unknown>>() }
const mockStreamingChecks: string[] = []
jest.mock('../../utils/getRunningExpressApp', () => ({
    getRunningExpressApp: () => ({
        AppDataSource: {
            getRepository: () => ({
                findOneBy: async ({ id }: { id: string }) => mockDb.chatflows.get(id) ?? null
            })
        },
        sseStreamer: {
            addExternalClient: jest.fn(),
            streamMetadataEvent: jest.fn(),
            streamErrorEvent: jest.fn(),
            removeClient: jest.fn()
        }
    })
}))

jest.mock('../../services/chatflows', () => {
    const { AppError } = jest.requireActual('../../errors/appError')
    return {
        __esModule: true,
        default: {
            getChatflowById: async (id: string) => {
                const flow = mockDb.chatflows.get(id)
                if (!flow) throw new AppError(404, `Chatflow ${id} not found in the database!`)
                return flow
            },
            checkIfChatflowIsValidForStreaming: async (id: string) => {
                mockStreamingChecks.push(id)
                return { isStreaming: true }
            }
        }
    }
})

const mockBuildChatflow = jest.fn(async (..._args: unknown[]) => ({ text: 'ok', chatId: 'chat-1' }))
jest.mock('../../services/predictions', () => ({
    __esModule: true,
    default: {
        buildChatflow: (...args: unknown[]) => mockBuildChatflow(...args)
    }
}))

const mockStartCanvasRun = jest.fn()
const mockChatImages = jest.fn((..._args: unknown[]) => [] as unknown[])
jest.mock('../../services/harnesses', () => ({
    __esModule: true,
    default: {
        getHarness: async (name: string) => {
            const flow = [...mockDb.chatflows.values()].find((f) => f.type === 'HARNESS' && f.name === name)
            return flow ? { chatflowId: flow.id, workspaceId: flow.workspaceId } : undefined
        },
        startCanvasRun: (...args: unknown[]) => mockStartCanvasRun(...args),
        chatImages: (...args: unknown[]) => mockChatImages(...args)
    }
}))

const mockStored = new Map<string, { id: string; workspaceId: string; apiSecret: string; harnesses: string[] }>()
jest.mock('../../services/apikey', () => ({
    __esModule: true,
    default: {
        getApiKey: jest.fn(async (token: string) => require('../../utils/accessKeyTestFixtures').migratedKeyForToken(mockStored, token)),
        getApiKeyById: async (id: string) => mockStored.get(id) ?? null
    }
}))

import predictionsRouter from '../../routes/predictions'
import errorHandlerMiddleware from '../../middlewares/errors'

const HARNESS_ID = '33333333-3333-4333-8333-333333333333'
const OPEN_ID = '44444444-4444-4444-8444-444444444444'
const CHAT_ID = '22222222-2222-4222-8222-222222222222'
const STORED_ID = 'apikey-bakery'
const PRESENTED = 'bakery-prediction-token-0123456789abcd'
const WS = 'team-a'

const app = express()
app.use(express.json())
app.use('/api/v1/prediction', predictionsRouter)
app.use(errorHandlerMiddleware)

const canvas = (id: string, name: string, type: string, apikeyid: string) => ({
    id,
    name,
    type,
    flowData: '{"nodes":[{"data":{"name":"harnessChief"}}],"edges":[]}',
    workspaceId: WS,
    apikeyid
})

beforeAll(() => {
    mockStored.set(STORED_ID, {
        id: STORED_ID,
        workspaceId: WS,
        apiSecret: generateSecretHash(PRESENTED),
        harnesses: ['bakery-team']
    })
    mockDb.chatflows.set(HARNESS_ID, canvas(HARNESS_ID, 'bakery-team', 'HARNESS', STORED_ID))
    mockDb.chatflows.set(OPEN_ID, canvas(OPEN_ID, 'bakery-open', 'HARNESS', ''))
    mockDb.chatflows.set(CHAT_ID, canvas(CHAT_ID, 'greeter', 'CHATFLOW', ''))
})

afterEach(() => resetSessionOwnershipForTests())

beforeEach(() => {
    configureSessionOwnershipForTests({ secret: 'prediction-test-secret', grants: createMemoryGrantStore() })
    mockBuildChatflow.mockClear()
    mockRemoveUpload.mockClear()
    mockStartCanvasRun.mockClear()
    mockChatImages.mockClear()
    mockStreamingChecks.length = 0
    mockStartCanvasRun.mockImplementation(
        async (_flow: unknown, _body: { chatId: string }, opts?: { onEvent?: (event: { type: string }) => void }) => {
            opts?.onEvent?.({ type: 'route' })
            return { chatId: _body.chatId, run: { id: 'run-1' }, payload: { text: 'from the harness', artifacts: [] } }
        }
    )
})

describe('POST /api/v1/prediction/:id', () => {
    test.each([true, false])(
        'runtime down refuses a harness before HTTP streaming (%s), while an ordinary flow works',
        async (streaming) => {
            const previous = process.env.CUTTLELY_DATA_DIR
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-prediction-runtime-'))
            process.env.CUTTLELY_DATA_DIR = dir
            fs.writeFileSync(path.join(dir, 'hermes-supervisor.json'), JSON.stringify({ state: 'down' }))
            try {
                // The open canvas needs no key; the keyed canvas is checked with its own key.
                for (const [id, auth] of [
                    [OPEN_ID, false],
                    [HARNESS_ID, true]
                ] as const) {
                    const call = request(app).post(`/api/v1/prediction/${id}`)
                    if (auth) call.set('Authorization', `Bearer ${PRESENTED}`)
                    const res = await call.send({ question: 'hi', streaming })
                    expect(res.status).toBe(503)
                    expect(res.headers['retry-after']).toBe('5')
                    expect(res.headers['content-type']).toMatch(/application\/json/)
                    expect(res.body.code).toBe('RUNTIME_UNAVAILABLE')
                    expect(res.body.message).toMatch(/agent runtime is unavailable/i)
                }
                const unauthorized = await request(app).post(`/api/v1/prediction/${HARNESS_ID}`).send({ question: 'hi', streaming })
                expect(unauthorized.status).toBe(401)
                expect(mockStartCanvasRun).not.toHaveBeenCalled()
                expect((await request(app).post(`/api/v1/prediction/${CHAT_ID}`).send({ question: 'hi' })).status).toBe(200)
            } finally {
                if (previous === undefined) delete process.env.CUTTLELY_DATA_DIR
                else process.env.CUTTLELY_DATA_DIR = previous
                fs.rmSync(dir, { recursive: true, force: true })
            }
        }
    )

    test('a HARNESS canvas returns the harness result and does not build the graph', async () => {
        const res = await request(app)
            .post(`/api/v1/prediction/${HARNESS_ID}`)
            .set('Authorization', `Bearer ${PRESENTED}`)
            .send({ question: 'hi' })
        expect(res.status).toBe(200)
        expect(res.body).toEqual({
            chatId: expect.any(String),
            sessionToken: expect.any(String),
            run: { id: 'run-1' },
            text: 'from the harness',
            artifacts: []
        })
        expect(mockStartCanvasRun).toHaveBeenCalledWith(
            expect.objectContaining({ id: HARNESS_ID, name: 'bakery-team', type: 'HARNESS' }),
            { question: 'hi', chatId: res.body.chatId },
            {
                source: 'playground',
                canvas: 'live',
                caller: { via: 'api_key', apiKeyId: STORED_ID, harnesses: ['bakery-team'], harnessIds: { 'bakery-team': HARNESS_ID } },
                tryOwner: `api:${STORED_ID}`,
                recheckCanvasAccess: expect.any(Function),
                signal: expect.any(AbortSignal)
            }
        )
        expect(mockBuildChatflow).not.toHaveBeenCalled()
        expect(mockStreamingChecks).toEqual([])
    })

    test('a HARNESS canvas with nothing bound uses the flow caller and the harness path', async () => {
        const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'hi' })
        expect(res.status).toBe(200)
        expect(res.body).toEqual(
            expect.objectContaining({ text: 'from the harness', chatId: expect.any(String), sessionToken: expect.any(String) })
        )
        expect(mockStartCanvasRun).toHaveBeenCalledWith(
            expect.objectContaining({ id: OPEN_ID, name: 'bakery-open', type: 'HARNESS' }),
            { question: 'hi', chatId: res.body.chatId },
            { source: 'playground', canvas: 'live', caller: { via: 'flow' }, tryOwner: 'flow' }
        )
        expect(mockBuildChatflow).not.toHaveBeenCalled()
    })

    test('public harness sessions require their token to continue the bound chat id', async () => {
        const first = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'hi' })
        const { chatId, sessionToken } = first.body
        expect(chatId).toMatch(/^[0-9a-f-]{36}$/)
        expect(sessionToken).toEqual(expect.any(String))
        expect(sessionToken.length).toBeGreaterThan(0)
        for (const token of [sessionToken, undefined, 'wrong-token']) {
            const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'again', chatId, sessionToken: token })
            expect(res.status).toBe(200)
            if (token === sessionToken) {
                expect(res.body.chatId).toBe(chatId)
                expect(res.body.sessionToken).toBe(sessionToken)
            } else {
                expect(res.body.chatId).not.toBe(chatId)
                expect(res.body.chatId).toMatch(/^[0-9a-f-]{36}$/)
            }
            expect(mockStartCanvasRun.mock.calls.at(-1)?.[1].chatId).toBe(res.body.chatId)
        }
    })

    test('a HARNESS canvas refuses a multipart file before the run and removes the stored file', async () => {
        const res = await request(app)
            .post(`/api/v1/prediction/${OPEN_ID}`)
            .field('question', 'hi')
            .attach('files', Buffer.from('flour,price\nrye,4\n'), { filename: 'prices.csv', contentType: 'text/csv' })
        expect(res.status).toBe(400)
        expect(res.body.message).toBe('A harness canvas does not take file uploads. Send the question as text.')
        expect(mockStartCanvasRun).not.toHaveBeenCalled()
        expect(mockRemoveUpload).toHaveBeenCalledTimes(1)
        expect(require('fs').existsSync(mockRemoveUpload.mock.calls[0][0])).toBe(false)
    })

    test('a HARNESS canvas refuses body uploads before the run', async () => {
        const res = await request(app)
            .post(`/api/v1/prediction/${OPEN_ID}`)
            .send({ question: 'hi', uploads: [{ type: 'file', name: 'a.txt', mime: 'text/plain', data: 'data:text/plain;base64,aGk=' }] })
        expect(res.status).toBe(400)
        expect(mockStartCanvasRun).not.toHaveBeenCalled()
    })

    test('a protected HARNESS canvas is refused before the harness run', async () => {
        const res = await request(app).post(`/api/v1/prediction/${HARNESS_ID}`).send({ question: 'hi' })
        expect(res.status).toBe(401)
        expect(res.body.message).toBe('Unauthorized')
        expect(mockStartCanvasRun).not.toHaveBeenCalled()
        expect(mockBuildChatflow).not.toHaveBeenCalled()
    })

    test('a chatflow still builds through the prediction service', async () => {
        const res = await request(app).post(`/api/v1/prediction/${CHAT_ID}`).send({ question: 'hi' })
        expect(res.status).toBe(200)
        expect(res.body).toEqual({ text: 'ok', chatId: 'chat-1' })
        expect(mockBuildChatflow).toHaveBeenCalledTimes(1)
        expect(mockStartCanvasRun).not.toHaveBeenCalled()
        expect(mockStreamingChecks).toEqual([CHAT_ID])
    })

    test('a streamed HARNESS canvas uses the same events as the in-app route', async () => {
        const first = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'hi' })
        const { chatId, sessionToken } = first.body
        mockStartCanvasRun.mockClear()
        const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'hi', streaming: true, chatId, sessionToken })
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toMatch(/text\/event-stream/)
        expect(res.text).toContain(`message:\ndata:${JSON.stringify({ event: 'harness.route', data: { type: 'route' } })}\n\n`)
        expect(res.text).toContain(
            `message:\ndata:${JSON.stringify({ event: 'harness.recorded', data: { run: { id: 'run-1' }, chatId, sessionToken } })}\n\n`
        )
        expect(res.text).toContain(`message:\ndata:${JSON.stringify({ event: 'end', data: {} })}\n\n`)
        expect(mockBuildChatflow).not.toHaveBeenCalled()
        const opts = mockStartCanvasRun.mock.calls[0][2] as { source: string; caller: unknown; onEvent: unknown; signal: unknown }
        expect(opts.source).toBe('playground')
        expect(mockStartCanvasRun.mock.calls[0][2].canvas).toBe('live')
        expect(opts.caller).toEqual({ via: 'flow' })
        expect(typeof opts.onEvent).toBe('function')
        expect(opts.signal).toBeInstanceOf(AbortSignal)
    })

    test('verified SSE emits native bytes before the exact protected answer', async () => {
        const text = 'Attached file: verified.png\n\nScope: exact source.\n\n[r1]: https://example.org/record/1\n'
        mockStartCanvasRun.mockImplementationOnce(async (_flow: unknown, body: { chatId: string }, opts: any) => {
            opts.onEvent({ type: 'partial', phase: 'answer', text, trustedOutput: true })
            opts.onEvent({ type: 'final', text, trustedOutput: true })
            return {
                chatId: body.chatId,
                run: { id: 'verified-run' },
                payload: { text, trustedOutput: true, artifacts: [{ type: 'png', base64: 'iVBO' }] }
            }
        })
        mockChatImages.mockReturnValueOnce([{ type: 'png', data: 'data:image/png;base64,iVBO' }])
        const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'chart', streaming: true })
        const frames = res.text
            .split('\n\n')
            .filter((frame: string) => frame.includes('data:'))
            .map((frame: string) => JSON.parse(frame.slice(frame.indexOf('data:') + 5)))
        const delivery = frames.filter((frame: any) => ['artifacts', 'harness.partial', 'harness.final'].includes(frame.event))
        expect(delivery.map((frame: any) => frame.event)).toEqual(['artifacts', 'harness.partial', 'harness.final'])
        for (const frame of delivery.slice(1)) expect(frame.data).toMatchObject({ text, trustedOutput: true })
    })

    test.each([true, false])('verified response refuses expired delivery deadline (streaming %s)', async (streaming) => {
        const text = 'Attached file: expired.png'
        mockStartCanvasRun.mockImplementationOnce(async (_flow: unknown, body: { chatId: string }, opts: any) => {
            opts.onEvent?.({ type: 'partial', phase: 'answer', text, trustedOutput: true })
            opts.onEvent?.({ type: 'final', text, trustedOutput: true })
            return {
                chatId: body.chatId,
                run: { id: 'verified-run' },
                payload: { text, trustedOutput: true, trustedOutputDeadlineAt: Date.now() - 1, artifacts: [] }
            }
        })
        const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'chart', streaming })
        expect(res.text).toContain('turn budget expired')
        expect(res.text).not.toContain(text)
        expect(res.text).not.toContain('harness.partial')
        expect(res.text).not.toContain('harness.final')
    })

    test('verified SSE refuses missing native bytes before acknowledging a file', async () => {
        const text = 'Attached file: undelivered.png'
        mockStartCanvasRun.mockImplementationOnce(async (_flow: unknown, body: { chatId: string }, opts: any) => {
            opts.onEvent({ type: 'partial', phase: 'answer', text, trustedOutput: true })
            opts.onEvent({ type: 'final', text, trustedOutput: true })
            return {
                chatId: body.chatId,
                run: { id: 'verified-run' },
                payload: { text, trustedOutput: true, artifacts: [{ type: 'png' }] }
            }
        })
        mockChatImages.mockReturnValueOnce([])
        const res = await request(app).post(`/api/v1/prediction/${OPEN_ID}`).send({ question: 'chart', streaming: true })
        expect(res.text).toContain('Verified attachments could not be delivered')
        expect(res.text).not.toContain(text)
        expect(res.text).not.toContain('harness.partial')
        expect(res.text).not.toContain('harness.final')
    })
})

// Model the post-migration access store while preserving each transport's original storage spies.
jest.mock('../../services/accessKeys/data', () => ({
    accessData: async () => require('../../utils/accessKeyTestFixtures').fixtureAccessData(mockDb.chatflows)
}))
jest.mock('../../services/accessKeys/limiter', () => ({ consume: jest.fn(async () => undefined) }))
jest.mock('../../services/accessKeys/audit', () => ({ recordKeyUse: jest.fn(async () => undefined) }))

beforeEach(() => {
    for (const flow of mockDb.chatflows.values()) flow.apiAccessMode = flow.apikeyid ? 'private' : 'public'
})

test.each([true, false])('external prediction cannot reveal or dispatch a private CLI shell (streaming %s)', async (streaming) => {
    const id = '99999999-9999-4999-8999-999999999999'
    const shell = {
        ...canvas(id, 'private', 'AGENTFLOW', ''),
        apiAccessMode: 'private',
        cliUnpublished: true,
        flowData: '{"nodes":[],"edges":[]}'
    }
    mockDb.chatflows.set(id, shell)
    const response = await request(app)
        .post(`/api/v1/prediction/${id}`)
        .send({ question: 'hello', streaming, overrideConfig: { cliUnpublished: false }, replay: true })
    expect(response.status).toBe(404)
    expect(response.text).not.toContain('unpublished')
    expect(mockBuildChatflow).not.toHaveBeenCalled()
    expect(mockStartCanvasRun).not.toHaveBeenCalled()
    expect(mockStreamingChecks).toHaveLength(0)
})

const mockBlocked = jest.fn(() => false)
jest.mock('../utils/appStoreSource', () => ({ storageJobsBlocked: () => mockBlocked() }))
jest.mock('bullmq', () => ({
    Queue: jest.fn().mockImplementation(() => ({})),
    QueueEvents: jest.fn().mockImplementation(() => ({})),
    Worker: Object.assign(
        jest.fn(() => ({ on: jest.fn() })),
        { RateLimitError: jest.requireActual('bullmq').Worker.RateLimitError }
    )
}))
jest.mock('./RedisEventPublisher', () => ({
    RedisEventPublisher: jest.fn().mockImplementation(() => ({ connect: jest.fn().mockResolvedValue(undefined) }))
}))
jest.mock('../utils/logger', () => ({
    __esModule: true,
    default: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() }
}))
jest.mock('@cuttlely/components', () => ({ generateAgentflowv2: jest.fn() }), { virtual: true })
jest.mock('../utils', () => ({ databaseEntities: {} }))
jest.mock('../utils/executeCustomNodeFunction', () => ({ executeCustomNodeFunction: jest.fn() }))
jest.mock('../Interface', () => ({}), { virtual: true })
jest.mock('../utils/telemetry', () => ({ Telemetry: class Telemetry {} }))
jest.mock('../CachePool', () => ({ CachePool: class CachePool {} }))
jest.mock('../UsageCacheManager', () => ({ UsageCacheManager: class UsageCacheManager {} }))
jest.mock('../AbortControllerPool', () => ({ AbortControllerPool: class AbortControllerPool {} }))
jest.mock('../utils/buildChatflow', () => ({
    executeFlow: jest.fn()
}))
const notifyFirstSuccess = jest.fn()
jest.mock('../utils/itWorked', () => ({
    notifyFirstSuccess: (...args: unknown[]) => notifyFirstSuccess(...args)
}))

import { Worker } from 'bullmq'
import { PredictionQueue } from './PredictionQueue'
import { executeFlow } from '../utils/buildChatflow'

const mockExecuteFlow = executeFlow as jest.Mock

function queueWithoutAbortPool(): PredictionQueue {
    const queue = Object.create(PredictionQueue.prototype) as PredictionQueue
    ;(queue as any).redisPublisher = { connect: async () => undefined }
    ;(queue as any).appDataSource = {}
    ;(queue as any).telemetry = {}
    ;(queue as any).cachePool = {}
    ;(queue as any).usageCacheManager = {}
    ;(queue as any).componentNodes = {}
    return queue
}

const job = {
    chatflow: { id: 'flow-1' },
    chatId: 'chat-1'
} as any

describe('PredictionQueue processJob It worked prompt', () => {
    beforeEach(() => {
        mockExecuteFlow.mockReset()
        notifyFirstSuccess.mockReset()
    })

    it('notifies after a truthy executeFlow result', async () => {
        mockExecuteFlow.mockResolvedValue({ text: 'ok' })
        const result = await queueWithoutAbortPool().processJob(job)
        expect(result).toEqual({ text: 'ok' })
        await Promise.resolve()
        expect(notifyFirstSuccess).toHaveBeenCalledTimes(1)
    })

    it('does not notify when executeFlow returns a falsy result', async () => {
        mockExecuteFlow.mockResolvedValue(undefined)
        const result = await queueWithoutAbortPool().processJob(job)
        expect(result).toBeUndefined()
        await Promise.resolve()
        expect(notifyFirstSuccess).not.toHaveBeenCalled()
    })
})

it('does not dispatch a queued shell with internal replay flags', async () => {
    mockExecuteFlow.mockReset()
    const payload = { ...job, chatflow: { ...job.chatflow, cliUnpublished: true }, isInternal: true, replay: true }
    await expect(queueWithoutAbortPool().processJob(payload)).rejects.toMatchObject({ statusCode: 409 })
    expect(mockExecuteFlow).not.toHaveBeenCalled()
})

it('returns a late BullMQ fetch to waiting and performs its side effect once after replacement', async () => {
    const queue = queueWithoutAbortPool()
    ;(queue as any).queue = { name: 'prediction' }
    const effect = jest.spyOn(queue, 'processJob').mockResolvedValue('done')
    const processor = () => {
        queue.createWorker(1)
        return (Worker as unknown as jest.Mock).mock.calls.at(-1)[1]
    }
    const late = processor()
    mockBlocked.mockReturnValue(true)
    try {
        // Exercise BullMQ's actual disposition of the late claim without requiring a Redis service in Jest.
        const worker = Object.create(jest.requireActual('bullmq').Worker.prototype)
        Object.assign(worker, {
            trace: (_kind: string, _op: string, _name: string, run: () => Promise<void>) => run(),
            emit: jest.fn(),
            connection: {},
            callProcessJob: late,
            paused: true
        })
        const claim = { data: job, opts: {}, moveToWait: jest.fn(), moveToFailed: jest.fn(), moveToCompleted: jest.fn() }
        await worker.processJob(claim, 'claim', () => false, new Set())
        expect(claim.moveToWait).toHaveBeenCalledWith('claim')
        expect(claim.moveToFailed).not.toHaveBeenCalled()
        expect(claim.moveToCompleted).not.toHaveBeenCalled()
        expect(effect).not.toHaveBeenCalled()
    } finally {
        mockBlocked.mockReturnValue(false)
    }
    await expect(processor()({ data: job })).resolves.toBe('done')
    expect(effect).toHaveBeenCalledTimes(1)
})

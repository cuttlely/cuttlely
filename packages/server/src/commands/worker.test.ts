jest.mock('../settings/bootstrap', () => ({ startState: {} }))
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }))
jest.mock('../queue/QueueManager', () => ({ QueueManager: { getInstance: jest.fn() } }))
jest.mock('../DataSource', () => ({}))
jest.mock('../utils', () => ({}))
jest.mock('../utils/credentialSource', () => ({}))
jest.mock('../utils/appStoreSource', () => ({
    setCoordinatorFailureListener: jest.fn(),
    storageCoordinatorFailure: jest.fn(),
    closeSideStores: jest.fn()
}))
jest.mock('../utils/coordinatorRecovery', () => ({ coordinatorRecovery: jest.fn() }))
jest.mock('../utils/telemetry', () => ({}))
jest.mock('../NodesPool', () => ({}))
jest.mock('../CachePool', () => ({}))
jest.mock('../UsageCacheManager', () => ({}))
jest.mock('../identity/ossPlatform', () => ({}))
jest.mock('../metrics/tracing', () => ({ registerCuttlelyTraces: jest.fn(), shutdownCuttlelyTraces: jest.fn() }))
jest.mock('../settings/httpLocalhost', () => ({ installHttpLocalhostReader: jest.fn() }))
jest.mock('../settings/keyGuard', () => ({}))
jest.mock('bullmq', () => ({ QueueEvents: jest.fn(() => ({ on: jest.fn() })) }))

import Worker from './worker'
import { QueueManager } from '../queue/QueueManager'
import { closeSideStores, setCoordinatorFailureListener } from '../utils/appStoreSource'
import { coordinatorRecovery } from '../utils/coordinatorRecovery'

it('fences all BullMQ consumers before recovery and closes them once on operator stop', async () => {
    const consumers = ['prediction', 'upsert', 'schedule'].map((id) => ({
        id,
        pause: jest.fn(async () => {}),
        close: jest.fn(async () => {})
    }))
    const queue = {
        setupAllQueues: jest.fn(),
        getConnection: jest.fn(),
        getQueue: (name: string) => ({
            createWorker: () => consumers.find((c) => c.id === name),
            getQueueName: () => name
        })
    }
    ;(QueueManager.getInstance as jest.Mock).mockReturnValue(queue)
    const failed = jest.fn()
    const cancel = jest.fn()
    ;(coordinatorRecovery as jest.Mock).mockReturnValue({ failed, cancel })
    const worker = new Worker([], {} as any)
    const pauseForStorage = jest.fn()
    jest.spyOn(worker, 'prepareData').mockResolvedValue({ abortControllerPool: { pauseForStorage } } as any)
    const resume = jest.spyOn(process.stdin, 'resume').mockReturnThis()
    jest.spyOn(worker as any, 'gracefullyExit').mockResolvedValue(undefined)
    try {
        await worker.run()
        const failure = { code: 'coordinator_connection_lost' }
        ;(setCoordinatorFailureListener as jest.Mock).mock.calls[0][0](failure)
        expect(pauseForStorage).toHaveBeenCalledWith(true)
        expect(failed).toHaveBeenCalledWith(failure)
        for (const consumer of consumers) {
            expect(consumer.pause).toHaveBeenCalledWith(true)
            expect(consumer.pause.mock.invocationCallOrder[0]).toBeLessThan(failed.mock.invocationCallOrder[0])
        }
        await worker.stopProcess()
        await (coordinatorRecovery as jest.Mock).mock.calls[0][0].shutdown()
        expect(cancel).toHaveBeenCalled()
        for (const consumer of consumers) expect(consumer.close).toHaveBeenCalledTimes(1)
        expect(closeSideStores).toHaveBeenCalledTimes(1)
    } finally {
        resume.mockRestore()
    }
})

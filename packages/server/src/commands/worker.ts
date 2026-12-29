// First, before any module reads the environment: the admin settings file (settings/bootstrap.ts).
import '../settings/bootstrap'
import logger from '../utils/logger'
import { QueueManager } from '../queue/QueueManager'
import { BaseCommand } from './base'
import { getDataSource } from '../DataSource'
import { applicationFileStorage } from '../utils'
import {
    registerAppStoreSource,
    reconcileInterruptedSchedules,
    closeSideStores,
    setCoordinatorFailureListener,
    storageCoordinatorFailure
} from '../utils/appStoreSource'
import { registerAppCredentialSource } from '../utils/credentialSource'
import { logUnsupportedFlowiseUpgrade, runSupportedMigrations } from '../startup/flowiseUpgradeGuard'
import { Telemetry } from '../utils/telemetry'
import { NodesPool } from '../NodesPool'
import { CachePool } from '../CachePool'
import { Worker as QueueWorker, QueueEvents, QueueEventsListener } from 'bullmq'
import { AbortControllerPool } from '../AbortControllerPool'
import { UsageCacheManager } from '../UsageCacheManager'
import { ossIdentity } from '../identity/ossPlatform'
import { registerCuttlelyTraces, shutdownCuttlelyTraces } from '../metrics/tracing'
import { installHttpLocalhostReader } from '../settings/httpLocalhost'
import { verifyInstallationKey } from '../settings/keyGuard'
import { coordinatorRecovery, isRecoveryStart, recoveryRefusal, retryRecoveryStart } from '../utils/coordinatorRecovery'

interface CustomListener extends QueueEventsListener {
    abort: (args: { id: string }, id: string) => void
}

export default class Worker extends BaseCommand {
    private consumers: QueueWorker[] = []
    private closing?: Promise<void>
    private recovery = coordinatorRecovery({
        log: logger,
        shutdown: () => this.close()
    })

    async run(): Promise<void> {
        logger.info('Starting Cuttlely Worker...')
        registerCuttlelyTraces()
        installHttpLocalhostReader()

        const { appDataSource, telemetry, componentNodes, cachePool, abortControllerPool, usageCacheManager, identityManager } =
            await this.prepareData()

        setCoordinatorFailureListener((failure) => {
            abortControllerPool.pauseForStorage(true)
            // Stop fetching from all queues immediately, even if the database stays offline.
            for (const consumer of this.consumers) void consumer.pause(true).catch(() => consumer.close(true))
            void this.recovery.failed(failure)
        })
        if (storageCoordinatorFailure()) return
        const queueManager = QueueManager.getInstance()
        queueManager.setupAllQueues({
            componentNodes,
            telemetry,
            cachePool,
            appDataSource,
            abortControllerPool,
            usageCacheManager,
            identityManager
        })

        /** Prediction */
        const predictionQueue = queueManager.getQueue('prediction')
        const predictionWorker = predictionQueue.createWorker()
        this.consumers.push(predictionWorker)
        logger.info(`Prediction Worker ${predictionWorker.id} created`)

        const predictionQueueName = predictionQueue.getQueueName()
        const queueEvents = new QueueEvents(predictionQueueName, { connection: queueManager.getConnection() })

        queueEvents.on<CustomListener>('abort', async ({ id }: { id: string }) => {
            abortControllerPool.abort(id)
        })

        /** Upsertion */
        const upsertionQueue = queueManager.getQueue('upsert')
        const upsertionWorker = upsertionQueue.createWorker()
        this.consumers.push(upsertionWorker)
        logger.info(`Upsertion Worker ${upsertionWorker.id} created`)

        /** Schedule */
        const scheduleQueue = queueManager.getQueue('schedule')
        const scheduleWorker = scheduleQueue.createWorker()
        this.consumers.push(scheduleWorker)
        logger.info(`Schedule Worker ${scheduleWorker.id} created`)

        // Keep the process running
        process.stdin.resume()
    }

    async prepareData() {
        // Init database
        const appDataSource = getDataSource()
        await appDataSource.initialize()
        await verifyInstallationKey(appDataSource, (message) => logger.warn(message))
        if (appDataSource.options.type === 'postgres') {
            await registerAppStoreSource(appDataSource, logger, undefined, { worker: true, ...applicationFileStorage() })
        }
        await runSupportedMigrations(appDataSource)
        await reconcileInterruptedSchedules(appDataSource)
        await registerAppCredentialSource(appDataSource)

        // Initialize abortcontroller pool
        const abortControllerPool = new AbortControllerPool()

        // Init telemetry
        const telemetry = new Telemetry()

        // Initialize nodes pool
        const nodesPool = new NodesPool()
        await nodesPool.initialize()

        // Initialize cache pool
        const cachePool = new CachePool()

        // Initialize usage cache manager
        const usageCacheManager = await UsageCacheManager.getInstance()

        // Initialize identity manager
        const identityManager = ossIdentity()

        return {
            appDataSource,
            telemetry,
            componentNodes: nodesPool.componentNodes,
            cachePool,
            abortControllerPool,
            usageCacheManager,
            identityManager
        }
    }

    async catch(error: Error) {
        if (retryRecoveryStart(error)) {
            logger.warn('Worker database unavailable during coordinator recovery. Retrying startup.')
            await this.recovery.retryStart()
            return this.failExit()
        }
        if (isRecoveryStart()) {
            logger.error(recoveryRefusal(error))
            return this.failExit()
        }
        if (!logUnsupportedFlowiseUpgrade(error, logger) && error.stack) logger.error(error.stack)
        await new Promise((resolve) => {
            setTimeout(resolve, 1000)
        })
        await this.failExit()
    }

    private close() {
        return (this.closing ??= this.closeWorkers())
    }

    private async closeWorkers() {
        await Promise.all(this.consumers.map((worker) => worker.close()))
        await closeSideStores()
        await shutdownCuttlelyTraces()
    }

    async stopProcess() {
        this.recovery.cancel()
        try {
            await this.close()
        } catch (error) {
            logger.error('There was an error shutting down Cuttlely Worker...', error)
            return this.failExit()
        }
        await this.gracefullyExit()
    }
}

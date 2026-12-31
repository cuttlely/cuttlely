// First, before any module reads the environment: the admin settings file (settings/bootstrap.ts).
import '../settings/bootstrap'
import { retryRecoveryBoot } from '../settings/coordinatorRecovery'
import logger from '../utils/logger'
import { QueueManager } from '../queue/QueueManager'
import { BaseCommand } from './base'
import { getDataSource } from '../DataSource'
import { applicationFileStorage } from '../utils'
import { registerAppStoreSource, closeSideStores, settleInterruptedWork } from '../utils/appStoreSource'
import { registerAppCredentialSource } from '../utils/credentialSource'
import { logUnsupportedFlowiseUpgrade, runSupportedMigrations } from '../startup/flowiseUpgradeGuard'
import { Telemetry } from '../utils/telemetry'
import { NodesPool } from '../NodesPool'
import { CachePool } from '../CachePool'
import { QueueEvents, QueueEventsListener } from 'bullmq'
import { AbortControllerPool } from '../AbortControllerPool'
import { UsageCacheManager } from '../UsageCacheManager'
import { ossIdentity } from '../identity/ossPlatform'
import { registerCuttlelyTraces, shutdownCuttlelyTraces } from '../metrics/tracing'
import { installHttpLocalhostReader } from '../settings/httpLocalhost'
import { verifyInstallationKey } from '../settings/keyGuard'

interface CustomListener extends QueueEventsListener {
    abort: (args: { id: string }, id: string) => void
}

export default class Worker extends BaseCommand {
    predictionWorkerId: string
    upsertionWorkerId: string
    scheduleWorkerId: string

    async run(): Promise<void> {
        logger.info('Starting Cuttlely Worker...')
        registerCuttlelyTraces()
        installHttpLocalhostReader()

        const { appDataSource, telemetry, componentNodes, cachePool, abortControllerPool, usageCacheManager, identityManager } =
            await this.prepareData()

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
        this.predictionWorkerId = predictionWorker.id
        logger.info(`Prediction Worker ${this.predictionWorkerId} created`)

        const predictionQueueName = predictionQueue.getQueueName()
        const queueEvents = new QueueEvents(predictionQueueName, { connection: queueManager.getConnection() })

        queueEvents.on<CustomListener>('abort', async ({ id }: { id: string }) => {
            abortControllerPool.abort(id)
        })

        /** Upsertion */
        const upsertionQueue = queueManager.getQueue('upsert')
        const upsertionWorker = upsertionQueue.createWorker()
        this.upsertionWorkerId = upsertionWorker.id
        logger.info(`Upsertion Worker ${this.upsertionWorkerId} created`)

        /** Schedule */
        const scheduleQueue = queueManager.getQueue('schedule')
        const scheduleWorker = scheduleQueue.createWorker()
        this.scheduleWorkerId = scheduleWorker.id
        logger.info(`Schedule Worker ${this.scheduleWorkerId} created`)

        delete process.env.CUTTLELY_COORDINATOR_RECOVERY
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
        if (appDataSource.options.type === 'postgres') await settleInterruptedWork(appDataSource)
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
        retryRecoveryBoot(error)
        if (!logUnsupportedFlowiseUpgrade(error, logger) && error.stack) logger.error(error.stack)
        await new Promise((resolve) => {
            setTimeout(resolve, 1000)
        })
        await this.failExit()
    }

    async stopProcess() {
        try {
            const queueManager = QueueManager.getInstance()
            const predictionWorker = queueManager.getQueue('prediction').getWorker()
            logger.info(`Shutting down Cuttlely Prediction Worker ${this.predictionWorkerId}...`)
            await predictionWorker.close()

            const upsertWorker = queueManager.getQueue('upsert').getWorker()
            logger.info(`Shutting down Cuttlely Upsertion Worker ${this.upsertionWorkerId}...`)
            await upsertWorker.close()

            const scheduleWorker = queueManager.getQueue('schedule').getWorker()
            logger.info(`Shutting down Cuttlely Schedule Worker ${this.scheduleWorkerId}...`)
            await scheduleWorker.close()
        } catch (error) {
            logger.error('There was an error shutting down Cuttlely Worker...', error)
            await this.failExit()
        }

        await closeSideStores()
        await shutdownCuttlelyTraces()
        await this.gracefullyExit()
    }
}

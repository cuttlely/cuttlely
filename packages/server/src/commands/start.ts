// First, before any module reads the environment: the admin settings file (settings/bootstrap.ts).
import '../settings/bootstrap'
import * as Server from '../index'
import * as DataSource from '../DataSource'
import logger from '../utils/logger'
import { RESTART_EXIT_CODE, SETTINGS_FAILED_EXIT_CODE, setRestartHandler } from '../settings/restart'
import { startApplyWhenIdle } from '../settings/applyWhenIdle'
import { StartOutcome, finishStart } from '../settings/safeboot'
import { logUnsupportedFlowiseUpgrade } from '../startup/flowiseUpgradeGuard'
import { BaseCommand, startState } from './base'
import { coordinatorRecovery, isRecoveryStart, recoveryRefusal, retryRecoveryStart } from '../utils/coordinatorRecovery'
import { setCoordinatorFailureListener, storageProgress } from '../utils/appStoreSource'

export default class Start extends BaseCommand {
    private closing?: Promise<void>
    private recovery = coordinatorRecovery({
        log: logger,
        busy: () => Boolean(storageProgress().activity),
        shutdown: () => (this.closing ??= Server.shutdown(5000))
    })

    async run(): Promise<void> {
        logger.info('Starting Cuttlely...')
        if (startState.ignored) logger.warn('⚙️ [server]: Server settings file ignored (CUTTLELY_IGNORE_ADMIN_SETTINGS is on).')
        else if (startState.applied.length)
            logger.info(`⚙️ [server]: Server settings: ${startState.applied.length} value(s) from the settings file.`)
        for (const problem of startState.problems) logger.warn(`⚙️ [server]: Server settings: ${problem}`)
        await DataSource.init()
        // A start that cannot get ready with changed settings must not run half-started, and its settings must never
        // become the last good copy. It exits before listening so the start script tries again and safe boot counts it.
        Server.setInitFailureHandler(async () => {
            let outcome: StartOutcome = 'stay'
            try {
                if (!startState.ignored && startState.dir) outcome = finishStart(startState.dir, false)
            } catch {
                /* keep today's behavior when the settings folder can't be read */
            }
            if (outcome !== 'stop') {
                const app = Server.getInstance()
                // A partially initialized pool cannot prove that this replacement acquired membership.
                if (isRecoveryStart()) throw app?.initError ?? new Error('Coordinator recovery initialization failed.')
                return
            }
            logger.error(
                '⚙️ [server]: Server settings: Cuttlely could not get ready with the saved settings, so it stops instead of running half-started. After two starts like this, safe boot puts back the last settings that worked.'
            )
            await new Promise((resolve) => setTimeout(resolve, 300))
            process.exit(SETTINGS_FAILED_EXIT_CODE)
        })
        await Server.start()
        setCoordinatorFailureListener(this.recovery.failed)
        const ready = !Server.getInstance()?.initError
        if (!startState.ignored && startState.dir && ready) {
            try {
                finishStart(startState.dir, true)
            } catch (error) {
                logger.warn(`⚙️ [server]: Server settings: the last good copy could not be saved (${(error as Error).name}).`)
            }
        }
        setRestartHandler(async () => {
            logger.info('⚙️ [server]: Restarting to apply server settings...')
            setTimeout(() => process.exit(RESTART_EXIT_CODE), 30000).unref()
            try {
                const serverApp = Server.getInstance()
                if (serverApp) await serverApp.stopApp()
            } finally {
                process.exit(RESTART_EXIT_CODE)
            }
        })
        if (ready) startApplyWhenIdle(process.env, startState)
    }

    async catch(error: Error) {
        if (retryRecoveryStart(error)) {
            logger.warn('Database unavailable during coordinator recovery. Retrying startup.')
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

    async stopProcess() {
        this.recovery.cancel()
        try {
            logger.info(`Shutting down Cuttlely...`)
            await (this.closing ??= Server.shutdown())
        } catch (error) {
            logger.error('There was an error shutting down Cuttlely...', error)
            await this.failExit()
        }

        await this.gracefullyExit()
    }
}

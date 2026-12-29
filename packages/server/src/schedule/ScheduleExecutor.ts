/**
 * ScheduleExecutor
 *
 * Shared execution logic for scheduled agentflow jobs. Used by both
 * ScheduleBeat (non-queue / node-cron mode) and ScheduleQueue (BullMQ mode)
 * so that validation, execution, logging, and post-run updates live in one place.
 */

import { storageJobSignal } from '../settings/runs'
import { onAbort, runWithAbortSignal } from '../utils/clientAbort'
import { leaseScheduleOccurrence, storageCoordinatorFailure, storageJobsBlocked } from '../utils/appStoreSource'
import { assertPublishedFlow } from '../utils/unpublishedFlow'
import { DataSource } from 'typeorm'
import { ChatType, IComponentNodes, IncomingAgentflowInput } from '../Interface'
import { IServerSideEventStreamer } from '@cuttlely/components'
import { ScheduleRecord, ScheduleTriggerType } from '../database/entities/ScheduleRecord'
import { ScheduleTriggerStatus } from '../database/entities/ScheduleTriggerLog'
import { ChatFlow } from '../database/entities/ChatFlow'
import { Workspace } from '../database/entities/identity'
import { Organization } from '../database/entities/identity'
import { executeAgentFlow } from '../utils/buildAgentflow'
import { flowHarnessCaller } from '../utils/flowHarnessCaller'
import { checkPredictions, updatePredictionsUsage } from '../utils/quotaUsage'
import scheduleService from '../services/schedule'
import { Telemetry } from '../utils/telemetry'
import { CachePool } from '../CachePool'
import { UsageCacheManager } from '../UsageCacheManager'
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid'
import logger from '../utils/logger'
import { OSS_PRODUCT_ID, type OssIdentity } from '../identity/ossPlatform'

// ─── Types ─────────────────────────────────────────────────────────────────────

/**
 * Runtime dependencies required to execute a scheduled agentflow.
 * Both queue and non-queue modes supply these from their own context.
 */
export interface ScheduleExecutionContext {
    jobId?: string
    appDataSource: DataSource
    componentNodes: IComponentNodes
    telemetry: Telemetry
    cachePool: CachePool
    usageCacheManager: UsageCacheManager
    sseStreamer: IServerSideEventStreamer
    identityManager: OssIdentity
}

/**
 * Optional hooks for mode-specific side-effects during validation.
 * These let each mode handle cleanup its own way (e.g. removing a cron job
 * vs. removing a BullMQ job scheduler) without polluting the shared logic.
 */
export interface ScheduleExecutionCallbacks {
    /** Queue workers return a late claim to waiting. A local timer leaves the schedule due. */
    onStoragePaused?: () => void
    /** Called when the schedule record is not found or is disabled. */
    onRecordNotFoundOrDisabled?: (scheduleRecordId: string) => Promise<void> | void
    /** Called when the schedule has passed its endDate or has invalid input. */
    onRecordExpiredOrInvalid?: (record: ScheduleRecord) => Promise<void> | void
}

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * Validate and execute a single scheduled agentflow job.
 *
 * Pipeline:
 *  1. Load ScheduleRecord from DB
 *  2. Check enabled / endDate / defaultInput / nextRunAt  →  SKIPPED if invalid
 *  3. Prepare the flow and record the occurrence before dispatch
 *  4. Execute agentflow
 *  5. Update trigger log (SUCCEEDED / FAILED)
 *  6. Update schedule after run (lastRunAt, nextRunAt)
 *
 * @returns The agentflow execution result, or `undefined` if skipped.
 */
export async function executeScheduleJob(
    ctx: ScheduleExecutionContext,
    scheduleRecordId: string,
    callbacks?: ScheduleExecutionCallbacks
): Promise<any> {
    if (storageJobsBlocked()) return callbacks?.onStoragePaused?.()
    const scheduledAt = new Date()
    const { appDataSource } = ctx

    // ── 1. Load & validate record ──────────────────────────────────────────
    const scheduleRecord = await appDataSource.getRepository(ScheduleRecord).findOneBy({ id: scheduleRecordId })

    if (storageJobsBlocked()) return callbacks?.onStoragePaused?.()
    // If the record is missing entirely, log and skip without creating a trigger log.
    if (!scheduleRecord) {
        logger.warn(`[ScheduleExecutor]: Schedule ${scheduleRecordId} not found, skipping`)
        await callbacks?.onRecordNotFoundOrDisabled?.(scheduleRecordId)
        return undefined
    }
    // If the record exists but is disabled, record a SKIPPED trigger log with proper attribution.
    if (!scheduleRecord.enabled) {
        logger.warn(`[ScheduleExecutor]: Schedule ${scheduleRecordId} disabled, skipping`)
        await callbacks?.onRecordNotFoundOrDisabled?.(scheduleRecordId)
        await scheduleService.createTriggerLog({
            appDataSource,
            scheduleRecordId,
            triggerType: scheduleRecord.triggerType ?? ScheduleTriggerType.AGENTFLOW,
            targetId: scheduleRecord.targetId,
            status: ScheduleTriggerStatus.SKIPPED,
            scheduledAt,
            workspaceId: scheduleRecord.workspaceId
        })
        return undefined
    }

    // ── 2. End-date / input validation ─────────────────────────────────────
    const isInputValid =
        scheduleRecord.scheduleInputMode === 'text'
            ? scheduleService.isScheduleInputValid(scheduleRecord.scheduleInputMode, scheduleRecord.defaultInput)
            : true
    if ((scheduleRecord.endDate && scheduledAt >= scheduleRecord.endDate) || !isInputValid) {
        logger.debug(`[ScheduleExecutor]: Schedule ${scheduleRecordId} has passed end date or invalid input, disabling`)
        await callbacks?.onRecordExpiredOrInvalid?.(scheduleRecord)
        await scheduleService.createTriggerLog({
            appDataSource,
            scheduleRecordId,
            triggerType: scheduleRecord.triggerType ?? ScheduleTriggerType.AGENTFLOW,
            targetId: scheduleRecord.targetId,
            status: ScheduleTriggerStatus.SKIPPED,
            scheduledAt,
            workspaceId: scheduleRecord.workspaceId
        })
        return undefined
    }

    // ── 3. nextRunAt guard ─────────────────────────────────────────────────
    if (scheduleRecord.nextRunAt && scheduleRecord.nextRunAt > scheduledAt) {
        logger.debug(
            `[ScheduleExecutor]: Scheduled time ${scheduledAt.toISOString()} is before nextRunAt ` +
                `${scheduleRecord.nextRunAt.toISOString()} for schedule ${scheduleRecordId}, skipping`
        )
        await scheduleService.createTriggerLog({
            appDataSource,
            scheduleRecordId,
            triggerType: scheduleRecord.triggerType ?? ScheduleTriggerType.AGENTFLOW,
            targetId: scheduleRecord.targetId,
            status: ScheduleTriggerStatus.SKIPPED,
            scheduledAt,
            workspaceId: scheduleRecord.workspaceId
        })
        return undefined
    }

    // ── 4. Execute ─────────────────────────────────────────────────────────
    if (appDataSource.options?.type !== 'postgres') return _executeAgentflow(ctx, scheduleRecord, scheduledAt, callbacks)
    // BullMQ keeps the job id across deliveries. Local cron ticks have one-second resolution.
    const occurrence = ctx.jobId ? 'queue:' + ctx.jobId : 'cron:' + Math.floor(scheduledAt.getTime() / 1000)
    const id = uuidv5(scheduleRecord.id + ':' + occurrence, uuidv5.URL)
    const release = await leaseScheduleOccurrence(id)
    if (!release || storageJobsBlocked()) {
        await release?.()
        if (storageJobsBlocked()) return callbacks?.onStoragePaused?.()
        return
    }
    try {
        return await _executeAgentflow(ctx, scheduleRecord, scheduledAt, callbacks, id)
    } finally {
        if (!storageCoordinatorFailure()) await release()
    }
}

// ─── Internal ──────────────────────────────────────────────────────────────────

async function _executeAgentflow(
    ctx: ScheduleExecutionContext,
    record: ScheduleRecord,
    scheduledAt: Date,
    callbacks?: ScheduleExecutionCallbacks,
    occurrenceId?: string
): Promise<any> {
    const { appDataSource, componentNodes, telemetry, cachePool, usageCacheManager, sseStreamer } = ctx
    const startTime = Date.now()

    const entry = {
        ...(occurrenceId && { id: occurrenceId }),
        appDataSource,
        scheduleRecordId: record.id,
        triggerType: record.triggerType,
        targetId: record.targetId,
        status: ScheduleTriggerStatus.RUNNING,
        scheduledAt,
        workspaceId: record.workspaceId
    }
    // A claim paused during lookup must still be eligible for its first dispatch.
    let log = occurrenceId ? null : await scheduleService.createTriggerLog(entry)
    const controller = new AbortController()
    const detach = onAbort(storageJobSignal(), () => controller.abort())
    try {
        const chatflow = await appDataSource.getRepository(ChatFlow).findOneBy({ id: record.targetId })
        if (!chatflow) throw new Error(`ChatFlow ${record.targetId} not found`)
        assertPublishedFlow(chatflow)
        const isAgentFlow = chatflow.type === 'AGENTFLOW'
        if (!isAgentFlow) throw new Error(`ChatFlow ${record.targetId} is not of type AGENTFLOW`)

        const workspaceId = chatflow.workspaceId ?? record.workspaceId

        const workspace = await appDataSource.getRepository(Workspace).findOneBy({ id: workspaceId })
        if (!workspace) throw new Error(`Workspace ${workspaceId} not found`)
        const org = await appDataSource.getRepository(Organization).findOneBy({ id: workspace.organizationId })
        if (!org) throw new Error(`Organization ${workspace.organizationId} not found`)

        const orgId = org.id
        const subscriptionId = org.subscriptionId as string
        const productId = OSS_PRODUCT_ID

        await checkPredictions(org.id, subscriptionId, usageCacheManager)

        const chatId = uuidv4()
        const incomingInput: IncomingAgentflowInput = { chatId, streaming: false }
        if (record.scheduleInputMode === 'form') {
            try {
                incomingInput.form = record.defaultForm ? JSON.parse(record.defaultForm) : {}
            } catch (e) {
                logger.warn(`[ScheduleExecutor]: schedule ${record.id} defaultForm is not valid JSON, falling back to {}`)
                incomingInput.form = {}
            }
        } else if (record.scheduleInputMode === 'none') {
            // Use a single-space sentinel rather than an empty string, since some models do accept whitespace characters.
            incomingInput.question = ' '
        } else {
            incomingInput.question = record.defaultInput
        }

        const harnessCaller = await flowHarnessCaller(chatflow.apikeyid, workspaceId)
        if (storageJobsBlocked()) return callbacks?.onStoragePaused?.()
        if (occurrenceId) log = await scheduleService.createTriggerLog(entry)
        if (!log) return
        controller.signal.throwIfAborted()
        const result = await runWithAbortSignal(controller.signal, () =>
            executeAgentFlow({
                signal: controller,
                scheduleOccurrenceId: occurrenceId,
                componentNodes,
                incomingInput,
                chatflow,
                chatId,
                appDataSource,
                telemetry,
                cachePool,
                usageCacheManager,
                sseStreamer,
                baseURL: process.env.APP_URL ?? '',
                isInternal: true,
                // Internal, but no person is signed in: a Harness card runs for the flow's own key and that key's list.
                harnessCaller,
                chatType: ChatType.SCHEDULED,
                orgId,
                workspaceId,
                subscriptionId,
                productId
            })
        )

        // The workflow already ran. Never requeue it or write more results from a failed owner.
        if (storageCoordinatorFailure()) return result
        const elapsedTimeMs = Date.now() - startTime
        const executionId: string | undefined =
            result && typeof result === 'object' && 'executionId' in result ? (result as any).executionId : undefined

        await scheduleService.updateTriggerLog(appDataSource, log.id, {
            status: ScheduleTriggerStatus.SUCCEEDED,
            elapsedTimeMs,
            executionId
        })

        if (storageCoordinatorFailure()) return result
        await updatePredictionsUsage(orgId, subscriptionId, workspaceId, usageCacheManager)
        if (storageCoordinatorFailure()) return result
        await scheduleService.updateScheduleAfterRun(appDataSource, record.id, record.cronExpression, record.timezone ?? 'UTC')
        logger.debug(`[ScheduleExecutor]: Completed schedule ${record.id} (${elapsedTimeMs}ms)`)
        return result
    } catch (error) {
        const elapsedTimeMs = Date.now() - startTime
        if (storageJobsBlocked()) throw error
        const errMsg = error instanceof Error ? error.message : String(error)

        const failure = { status: ScheduleTriggerStatus.FAILED, elapsedTimeMs, error: errMsg }
        if (log) await scheduleService.updateTriggerLog(appDataSource, log.id, failure)
        else await scheduleService.createTriggerLog({ ...entry, ...failure })

        logger.error(`[ScheduleExecutor]: Schedule ${record.id} failed: ${errMsg}`)
        throw error
    } finally {
        detach()
    }
}

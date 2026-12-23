import { NextFunction, Request, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { getErrorMessage } from '../../errors/utils'
import { requireWorkspaceIdFromReq } from '../../identity/workspaceScope'
import { completeAccessKeyAdmission } from '../../services/accessKeys/authorization'
import harnessesService from '../../services/harnesses'
import { privateAnswerEvidence, type AnswerPins } from '../../services/harnesses/pinLineage'
import {
    callerApiKeyId,
    callerKeyHarnesses,
    harnessCallerFor,
    isApiKeyCaller,
    noteBackgroundRunSettled,
    noteBackgroundRunStarted,
    noteHarnessAudit,
    safeHarnessName,
    scheduleOwner
} from '../../services/harnesses/apiAccess'
import type { IHarnessCaller } from '../../Interface'
import { trackBackgroundRun } from '../../settings/runs'
import { chatImages } from '../../services/harnesses/chatImages'
import { watchClientDisconnect } from '../../utils/clientAbort'
import { assertVerifiedHarnessDelivery, isVerifiedAnswerEvent } from '../../utils/verifiedHarnessDelivery'
import { isStreamingRequest } from '../../utils/streaming'
import { assertSelectedHarnessAvailable } from '../../utils/runtimeAvailability'

// The caller's active team. An API key's user carries that key's workspace. A missing id is 400, not every harness.
function activeWorkspace(req: Request): string {
    return requireWorkspaceIdFromReq(req)
}

const listHarnesses = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const rows = await harnessesService.listHarnesses(activeWorkspace(req), { includeIncomplete: !isApiKeyCaller(req) })
        const allowed = await callerKeyHarnesses(req)
        return res.json(allowed === null ? rows : rows.filter((row: { name: string }) => allowed.includes(row.name)))
    } catch (error) {
        next(error)
    }
}

const getHarness = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await harnessesService.getHarness(req.params.name, activeWorkspace(req)))
    } catch (error) {
        next(error)
    }
}

const setHarnessCategory = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await harnessesService.setHarnessCategory(req.params.name, req.body?.category, activeWorkspace(req)))
    } catch (error) {
        next(error)
    }
}

const saveHarness = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await harnessesService.saveHarness(req.body, activeWorkspace(req)))
    } catch (error) {
        next(error)
    }
}

const deleteHarness = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await harnessesService.deleteHarness(req.params.name, activeWorkspace(req)))
    } catch (error) {
        next(error)
    }
}

const listRuns = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const runs = await harnessesService.listRuns(req.params.name, activeWorkspace(req), {
            apiKeyId: callerApiKeyId(req),
            sessionUserId: req.user?.id
        })
        await completeAccessKeyAdmission(req)
        return res.json(runs)
    } catch (error) {
        next(error)
    }
}

const getRun = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const run = await harnessesService.getRun(req.params.name, req.params.runId, activeWorkspace(req), {
            apiKeyId: callerApiKeyId(req),
            sessionUserId: req.user?.id
        })
        await completeAccessKeyAdmission(req)
        return res.json(run)
    } catch (error) {
        next(error)
    }
}

const getRunDiagnostics = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // Rejected claims are author diagnostics, never a public-chat or API-key response surface.
        if (isApiKeyCaller(req)) return res.status(StatusCodes.FORBIDDEN).json({ message: 'Diagnostics require a signed-in author.' })
        return res.json(
            await harnessesService.getRunDiagnostics(req.params.name, req.params.runId, activeWorkspace(req), {
                sessionUserId: req.user?.id
            })
        )
    } catch (error) {
        next(error)
    }
}

function writeSse(res: Response, event: string, data: unknown) {
    if (res.writableEnded) return
    res.write(`message:\ndata:${JSON.stringify({ event, data })}\n\n`)
}

const createRun = async (req: Request, res: Response, next: NextFunction) => {
    const source = req.get('x-request-from') === 'internal' ? 'playground' : 'api'
    let workspaceId = ''
    let caller: IHarnessCaller
    let expectedChatflowId: string | undefined
    try {
        workspaceId = activeWorkspace(req)
        caller = await harnessCallerFor(req)
        expectedChatflowId = caller.via === 'api_key' ? caller.harnessIds?.[req.params.name] : undefined
        const prepared = await harnessesService.assertRunRequest(req.params.name, req.body || {}, workspaceId, caller, {
            expectedChatflowId
        })
        await assertSelectedHarnessAvailable(req.params.name, { record: prepared.harness, question: prepared.question })
        await completeAccessKeyAdmission(req)
        caller = await harnessCallerFor(req)
    } catch (error) {
        next(error)
        return
    }
    const signal = watchClientDisconnect(res)
    let captures: AnswerPins | undefined
    const onAnswerPins = (receipt: AnswerPins) => {
        captures = receipt
    }
    const runOptions = {
        source,
        workspaceId,
        caller,
        expectedChatflowId,
        signal,
        sessionUserId: req.user?.id,
        ...(caller.via === 'session' && req.user?.id ? { onAnswerPins } : {})
    }
    if (!isStreamingRequest(req)) {
        try {
            const outcome = await harnessesService.startRun(req.params.name, req.body || {}, runOptions)
            const evidence = await privateAnswerEvidence(req, workspaceId, captures)
            assertVerifiedHarnessDelivery(outcome.payload, undefined, signal)
            return res.json({ chatId: outcome.chatId, run: outcome.run, ...outcome.payload, ...evidence })
        } catch (error) {
            next(error)
        }
        return
    }
    res.status(StatusCodes.OK)
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    const deferred: Array<{ type: string }> = []
    try {
        const outcome = await harnessesService.startRun(req.params.name, req.body || {}, {
            ...runOptions,
            onEvent: (event) => {
                // Keep the named run's original event order after its first protected answer.
                if (deferred.length || isVerifiedAnswerEvent(event)) deferred.push(event)
                else writeSse(res, `harness.${event.type}`, event)
            }
        })
        // Images a specialist made: the events named them, the chat shows them.
        const images = chatImages((outcome.payload as { artifacts?: unknown } | undefined)?.artifacts)
        const evidence = await privateAnswerEvidence(req, workspaceId, captures)
        assertVerifiedHarnessDelivery(outcome.payload, images.length, signal)
        for (const event of deferred) writeSse(res, `harness.${event.type}`, event)
        if (images.length) writeSse(res, 'artifacts', images)
        writeSse(res, 'harness.recorded', { run: outcome.run, chatId: outcome.chatId, ...evidence })
        res.end()
    } catch (error) {
        const recorded = (error as { harnessRun?: unknown }).harnessRun || null
        writeSse(res, 'error', { message: getErrorMessage(error), run: recorded })
        res.end()
    }
}

// Answers 202 with the run id. The run itself keeps going after the response.
const startBackgroundRun = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const workspaceId = activeWorkspace(req)
        const caller = await harnessCallerFor(req)
        const expectedChatflowId = caller.via === 'api_key' ? caller.harnessIds?.[req.params.name] : undefined
        const started = await harnessesService.startBackgroundRun(req.params.name, req.body || {}, {
            workspaceId,
            source: 'api',
            caller,
            sessionUserId: req.user?.id,
            admit: async () => {
                await completeAccessKeyAdmission(req)
                return harnessCallerFor(req)
            },
            expectedChatflowId,
            track: trackBackgroundRun,
            onSettled: (outcome) => noteBackgroundRunSettled(req.params.name, outcome)
        })
        await noteBackgroundRunStarted(req, started, workspaceId)
        const base = `/api/v1/harnesses/${encodeURIComponent(started.harness)}/runs/${started.runId}`
        return res.status(StatusCodes.ACCEPTED).json({ ...started, statusUrl: base, resultUrl: `${base}/result` })
    } catch (error) {
        next(error)
    }
}

const getRunResult = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.setHeader('Cache-Control', 'no-store')
        const result = await harnessesService.getRunResult(req.params.name, req.params.runId, activeWorkspace(req), {
            apiKeyId: callerApiKeyId(req),
            sessionUserId: req.user?.id
        })
        await completeAccessKeyAdmission(req)
        return res.json(result)
    } catch (error) {
        next(error)
    }
}

const getRunArtifact = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.setHeader('Cache-Control', 'no-store')
        const file = await harnessesService.getRunArtifact(req.params.name, req.params.runId, req.params.slot, activeWorkspace(req), {
            apiKeyId: callerApiKeyId(req),
            sessionUserId: req.user?.id
        })
        await completeAccessKeyAdmission(req)
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.attachment(file.name).type(file.mime).send(file.bytes)
    } catch (error) {
        next(error)
    }
}

const getSchedule = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(
            await harnessesService.getHarnessSchedule(req.params.name, activeWorkspace(req), { apiKeyCaller: isApiKeyCaller(req) })
        )
    } catch (error) {
        next(error)
    }
}

type ScheduleView = { schedule: Record<string, unknown> | null }

async function noteScheduleChange(req: Request, action: string, summary: string, view: ScheduleView | { deleted: boolean }) {
    const schedule = 'schedule' in view ? view.schedule : null
    await noteHarnessAudit(req, 'harness_schedule', summary, {
        harness: safeHarnessName(req.params.name),
        action,
        ...(schedule ? { cron: schedule.cron, timezone: schedule.timezone, status: schedule.status } : {})
    })
}

const saveSchedule = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const ownerId = scheduleOwner(req)
        const saved = await harnessesService.saveHarnessSchedule(req.params.name, req.body || {}, {
            workspaceId: activeWorkspace(req),
            ownerId
        })
        await noteScheduleChange(req, 'saved', 'Harness schedule saved', saved)
        return res.json(saved)
    } catch (error) {
        next(error)
    }
}

const pauseSchedule = async (req: Request, res: Response, next: NextFunction) => {
    try {
        scheduleOwner(req)
        const saved = await harnessesService.setHarnessScheduleStatus(req.params.name, 'paused', activeWorkspace(req))
        await noteScheduleChange(req, 'paused', 'Harness schedule paused', saved)
        return res.json(saved)
    } catch (error) {
        next(error)
    }
}

const resumeSchedule = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const ownerId = scheduleOwner(req)
        const saved = await harnessesService.setHarnessScheduleStatus(req.params.name, 'active', activeWorkspace(req), { ownerId })
        await noteScheduleChange(req, 'resumed', 'Harness schedule resumed', saved)
        return res.json(saved)
    } catch (error) {
        next(error)
    }
}

const deleteSchedule = async (req: Request, res: Response, next: NextFunction) => {
    try {
        scheduleOwner(req)
        const removed = await harnessesService.deleteHarnessSchedule(req.params.name, activeWorkspace(req))
        await noteScheduleChange(req, 'deleted', 'Harness schedule deleted', removed)
        return res.json(removed)
    } catch (error) {
        next(error)
    }
}

export default {
    setHarnessCategory,
    listHarnesses,
    getHarness,
    saveHarness,
    deleteHarness,
    listRuns,
    getRun,
    getRunDiagnostics,
    createRun,
    startBackgroundRun,
    getRunResult,
    getRunArtifact,
    getSchedule,
    saveSchedule,
    pauseSchedule,
    resumeSchedule,
    deleteSchedule
}

import { Request, Response } from 'express'
import { assertVerifiedHarnessDelivery, isVerifiedAnswerEvent } from '../../utils/verifiedHarnessDelivery'
import {
    assertFlowRuntimeAvailable,
    bundledExecutorAvailable,
    isNativeFileRequest,
    selectAgentEngine
} from '../../utils/runtimeAvailability'
import { StatusCodes } from 'http-status-codes'
import { removeSpecificFileFromUpload } from '@cuttlely/components'
import { AppError } from '../../errors/appError'
import { getErrorMessage } from '../../errors/utils'
import type { IHarnessCaller } from '../../Interface'
import harnessesService from '../../services/harnesses'
import type { AnswerPins } from '../../services/harnesses/pinLineage'
import flowDraftsService from '../../services/flow-drafts'
import { watchClientDisconnect } from '../../utils/clientAbort'
import { isStreamingRequest } from '../../utils/streaming'
import { tryOwnerFor } from '../../utils/tryOwner'

const hasBodyUploads = (uploads: unknown) =>
    uploads !== undefined && uploads !== null && uploads !== '' && !(Array.isArray(uploads) && uploads.length === 0)

// A harness canvas run takes the question as text and does not read attachments. A request with files or uploads is
// refused with 400 before the run, and the multipart files multer already stored are removed.
async function refuseUploads(req: Request) {
    const files = Array.isArray(req.files) ? (req.files as Array<{ path?: string; key?: string }>) : []
    if (!files.length && !hasBodyUploads((req.body as { uploads?: unknown } | undefined)?.uploads)) return
    for (const file of files) {
        const tempPath = file.path ?? file.key
        if (!tempPath) continue
        try {
            await removeSpecificFileFromUpload(tempPath)
        } catch {
            // Already gone.
        }
    }
    throw new AppError(StatusCodes.BAD_REQUEST, 'A harness canvas does not take file uploads. Send the question as text.')
}

// A harness canvas is not a chatflow. Building it looks for node.init and throws.
// The in-app chat and the public prediction route both hand the run here.
export async function runHarnessCanvasChat(
    req: Request,
    res: Response,
    chatflow: { id: string; name: string; flowData: string; workspaceId: string },
    caller: IHarnessCaller,
    options:
        | { canvas: 'draft'; sessionToken?: never; recheckCanvasAccess?: never }
        | { canvas: 'live'; sessionToken?: string; recheckCanvasAccess?: () => Promise<void> }
) {
    let selection: Awaited<ReturnType<typeof flowDraftsService.canvasForTestChat>> | undefined
    const tryOwner = tryOwnerFor(caller, req.user?.id)
    if (
        options.canvas === 'draft' &&
        caller.via === 'session' &&
        selectAgentEngine(chatflow.name) === 'native' &&
        (process.env.CUTTLELY_NATIVE_ROLE_POLICY === 'on-demand' ||
            (await isNativeFileRequest(req.body?.question)) ||
            (await bundledExecutorAvailable()))
    ) {
        selection = await flowDraftsService.selectOwnedHarnessDraft({ ...chatflow, type: 'HARNESS' }, tryOwner)
    }
    await assertFlowRuntimeAvailable(
        { ...chatflow, type: 'HARNESS' },
        undefined,
        options.canvas === 'draft'
            ? async () => {
                  selection ??= await flowDraftsService.canvasForTestChat(chatflow)
                  return { ...selection, tryOwner }
              }
            : undefined,
        req.body?.question
    )
    await refuseUploads(req)
    const streaming = isStreamingRequest(req)
    const source = 'playground'
    const recheckCanvasAccess = options.canvas === 'live' && caller.via === 'api_key' ? options.recheckCanvasAccess : undefined
    let local: { captures: AnswerPins; record: any; flowData: string } | undefined
    const onDraftEvidence = (captures: AnswerPins, record: any, flowData: string) => {
        if (captures.chatflowId === chatflow.id && captures.workspaceId === chatflow.workspaceId && record?.name === chatflow.name)
            local = { captures, record, flowData }
    }
    const evidence = async () => {
        if (!local || options.canvas !== 'draft' || caller.via !== 'session') return {}
        return (await import('../../services/harnesses/pinLineage')).privateAnswerEvidence(req, chatflow.workspaceId, local.captures, local)
    }
    const run = (extra: { signal?: AbortSignal; onEvent?: (event: { type: string }) => void } = {}) =>
        harnessesService.startCanvasRun(chatflow, req.body || {}, {
            source,
            caller,
            tryOwner,
            canvas: options.canvas,
            recheckCanvasAccess,
            ...(selection && { selection }),
            ...(options.canvas === 'draft' && caller.via === 'session'
                ? {
                      onDraftEvidence,
                      canReviewDraft: async () =>
                          (await import('../../services/harnesses/pinLineage')).canReviewDraft(req, chatflow.workspaceId)
                  }
                : {}),
            ...extra
        })
    if (!streaming) {
        const outcome = await run(recheckCanvasAccess ? { signal: watchClientDisconnect(res) } : {})
        const details = await evidence()
        assertVerifiedHarnessDelivery(outcome.payload)
        return res.json({
            chatId: outcome.chatId,
            run: outcome.run,
            ...outcome.payload,
            ...details,
            ...(options.sessionToken ? { sessionToken: options.sessionToken } : {})
        })
    }
    const signal = watchClientDisconnect(res)
    res.status(StatusCodes.OK)
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', res.locals?.chatflowPasswordProtected ? 'private, no-store' : 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    const write = (event: string, data: unknown) => {
        if (res.writableEnded) return
        res.write(`message:\ndata:${JSON.stringify({ event, data })}\n\n`)
    }
    const deferred: Array<{ type: string }> = []
    try {
        const outcome = await run({
            signal,
            onEvent: (event) => {
                if (isVerifiedAnswerEvent(event) || (selection && 'draftAuthority' in selection && event.type === 'final'))
                    deferred.push(event)
                else write(`harness.${event.type}`, event)
            }
        })
        const images = harnessesService.chatImages((outcome.payload as { artifacts?: unknown } | undefined)?.artifacts)
        const details = await evidence()
        if (signal.aborted) throw new AppError(StatusCodes.BAD_REQUEST, 'Run was cancelled.')
        assertVerifiedHarnessDelivery(outcome.payload, images.length, signal)
        if (images.length) write('artifacts', images)
        for (const event of deferred) write(`harness.${event.type}`, event)
        write('harness.recorded', {
            ...details,
            run: outcome.run,
            chatId: outcome.chatId,
            ...(options.sessionToken ? { sessionToken: options.sessionToken } : {})
        })
        write('end', {})
        res.end()
    } catch (error) {
        const recorded = (error as { harnessRun?: unknown }).harnessRun || null
        write('error', { message: getErrorMessage(error), run: recorded })
        write('end', {})
        res.end()
    }
}

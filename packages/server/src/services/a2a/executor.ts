import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import { accessContext } from '../accessKeys/authorization'
import { randomUUID } from 'crypto'
import { Request, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { MODE } from '../../Interface'
import { onAbort, watchClientDisconnect } from '../../utils/clientAbort'
import { ExternalAgentError } from '../../utils/externalAgentAuth'
import { threadChatId, threadLogHash } from '../../utils/externalThread'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import { errorEventDetails } from '../../utils/predictionErrors'
import { bindRequestSession } from '../../utils/sessionOwnership'
import { SSEEncoder } from '../../utils/SSEStreamer'
import predictionsServices from '../../services/predictions'
import { waitingForApproval } from '../../services/usage'
import { answerText } from '../../services/orchestrate/completion'
import {
    ArtifactLinker,
    dropAttachmentLinks,
    fileLinkContext,
    LinkedArtifact,
    makeArtifactLinker,
    resultArtifacts,
    withArtifactLinks
} from '../orchestrate/fileLinks'
import { flowHasMemory } from '../../services/orchestrate/mapRequest'
import { a2aSseData, makeA2aEncoder, silentA2aEncoder } from './a2aEncoder'
import {
    A2A_RPC_CODES,
    A2aRpcError,
    ContextSource,
    JsonRpcId,
    failedStatusText,
    humanInputStatusText,
    jsonRpcResult,
    parseMessageParams
} from './rpc'
import {
    A2A_FINAL_STATES,
    A2aMessage,
    A2aStoredTask,
    A2aTask,
    a2aCallerKey,
    a2aPublicTask,
    a2aTaskStore,
    a2aTaskTextMaxBytes,
    truncateA2aStoredAnswer,
    isoNow,
    utf8Bytes
} from './taskStore'

export type A2aLogState = {
    method: string
    stream: boolean
    ctxSrc: ContextSource | '-'
    context: string
    rpc: string
}

export const emptyA2aLog = (): A2aLogState => ({
    method: '-',
    stream: false,
    ctxSrc: '-',
    context: '-',
    rpc: '-'
})

const stripClientSession = (req: Request): void => {
    delete req.headers['x-cuttlely-session-token']
    delete req.headers['cookie']
    ;(req as Request & { cookies?: Record<string, unknown> }).cookies = {}
}

const noopSink = {
    write: () => true,
    flushHeaders: () => undefined,
    end: () => undefined,
    writableEnded: false,
    destroyed: false
} as unknown as Response

const writeIfOpen = (res: Response, chunk: string): void => {
    if (res.writableEnded || res.destroyed) return
    try {
        res.write(chunk)
    } catch {
        // Client already disconnected.
    }
}

export function agentStatusMessage(taskId: string, contextId: string, text: string): A2aMessage {
    return {
        kind: 'message',
        messageId: randomUUID(),
        role: 'agent',
        taskId,
        contextId,
        parts: [{ kind: 'text', text }]
    }
}

export function isHumanInputResult(result: unknown): boolean {
    if (!result || typeof result !== 'object' || Array.isArray(result)) return false
    return waitingForApproval((result as { action?: unknown }).action)
}

export function resolveContext(input: {
    flow: { id: string; apikeyid?: string | null }
    caller: string
    parsed: ReturnType<typeof parseMessageParams>
}): { contextId: string; ctxSrc: ContextSource } {
    if (input.parsed.contextId) return { contextId: input.parsed.contextId, ctxSrc: 'context' }
    if (input.parsed.taskId) {
        const named = a2aTaskStore.get(input.flow.id, input.caller, input.parsed.taskId)
        if (named) return { contextId: named.contextId, ctxSrc: 'task' }
    }
    if (input.parsed.referenceTaskIds) {
        for (const id of input.parsed.referenceTaskIds) {
            const named = a2aTaskStore.get(input.flow.id, input.caller, id)
            if (named) return { contextId: named.contextId, ctxSrc: 'ref' }
        }
    }
    return { contextId: randomUUID(), ctxSrc: 'new' }
}

const storedCanceled = (row: A2aStoredTask) => row.cancelRequested || row.task.status.state === 'canceled'

const clientGone = (signal: AbortSignal | undefined) => Boolean(signal?.aborted)

const historyFor = (flow: { id: string; apikeyid?: string | null; flowData?: string | null }, caller: string, contextId: string) => {
    if (flowHasMemory(flow)) return undefined
    const rows = a2aTaskStore.listCompletedHistory(flow.id, caller, contextId)
    if (!rows.length) return undefined
    const history: Array<{ role: 'userMessage' | 'apiMessage'; content: string }> = []
    for (const row of rows) {
        history.push({ role: 'userMessage', content: row.question })
        history.push({ role: 'apiMessage', content: row.answer })
    }
    return history
}

async function abortRunning(flowId: string, chatId: string): Promise<void> {
    const id = `${flowId}_${chatId}`
    const appServer = getRunningExpressApp()
    if (process.env.MODE === MODE.QUEUE) {
        await appServer.queueManager.getPredictionQueueEventsProducer().publishEvent({ eventName: 'abort', id })
        return
    }
    appServer.abortControllerPool.abort(id)
}

export async function cancelStoredTask(flowId: string, caller: string, taskId: string): Promise<A2aTask> {
    const result = a2aTaskStore.requestCancel(flowId, caller, taskId)
    if (!result.ok) {
        if (result.reason === 'not_found') throw new A2aRpcError(A2A_RPC_CODES.taskNotFound, 'Task not found')
        throw new A2aRpcError(A2A_RPC_CODES.taskNotCancelable, 'Task cannot be canceled')
    }
    await abortRunning(flowId, result.row.chatId)
    return a2aPublicTask(result.row)
}

const bindRun = (
    req: Request,
    res: Response,
    chatflow: { id: string; apikeyid?: string | null; flowData?: string | null },
    body: {
        question: string
        history?: Array<{ role: 'userMessage' | 'apiMessage'; content: string }>
        streaming: boolean
        chatId: string
        sessionToken: string
    }
) => {
    stripClientSession(req)
    req.body = { ...body }
    req.headers['x-cuttlely-session-token'] = body.sessionToken
    res.cookie = (() => res) as typeof res.cookie
    const owned = bindRequestSession(req, { chatflow, isInternal: false })
    ;(req.body as { sessionToken?: string }).sessionToken = body.sessionToken
    res.removeHeader('Set-Cookie')
    return owned
}

type RunOutcome =
    | { kind: 'canceled' }
    | { kind: 'disconnected' }
    | { kind: 'failed'; text: string }
    | { kind: 'completed'; text: string; tail?: string }

export function classifyOutcome(opts: { row: A2aStoredTask; signal?: AbortSignal; error?: unknown; result?: unknown }): RunOutcome {
    if (storedCanceled(opts.row)) return { kind: 'canceled' }
    if (clientGone(opts.signal)) return { kind: 'disconnected' }
    if (opts.error) {
        return { kind: 'failed', text: failedStatusText(errorEventDetails(opts.error).code) }
    }
    if (isHumanInputResult(opts.result)) {
        return { kind: 'failed', text: humanInputStatusText() }
    }
    return { kind: 'completed', text: answerText(opts.result) }
}

export async function executeMessage(opts: {
    req: Request
    res: Response
    chatflow: { id: string; apikeyid?: string | null; flowData?: string | null; workspaceId?: string | null }
    rpcId: JsonRpcId
    params: Record<string, unknown>
    stream: boolean
    log: A2aLogState
}): Promise<void> {
    const parsed = parseMessageParams(opts.params)
    const textLimit = a2aTaskTextMaxBytes()
    if (utf8Bytes(parsed.question) > textLimit) {
        throw new A2aRpcError(A2A_RPC_CODES.invalidParams, `Question exceeds the ${textLimit}-byte store limit`)
    }
    assertPublishedFlow(opts.chatflow)
    const caller = a2aCallerKey(opts.chatflow, accessContext(opts.req)?.key.id)
    const { contextId, ctxSrc } = resolveContext({ flow: opts.chatflow, caller, parsed })
    opts.log.ctxSrc = ctxSrc
    opts.log.context = threadLogHash(contextId)
    const boundIds = threadChatId(opts.chatflow, contextId, accessContext(opts.req)?.key.id)
    const history = historyFor(opts.chatflow, caller, contextId)
    const row = a2aTaskStore.create({
        flowId: opts.chatflow.id,
        caller,
        chatId: boundIds.chatId,
        contextId,
        question: parsed.question
    })

    bindRun(opts.req, opts.res, opts.chatflow, {
        question: parsed.question,
        history,
        streaming: opts.stream,
        chatId: boundIds.chatId,
        sessionToken: boundIds.sessionToken
    })

    const sseStreamer = getRunningExpressApp().sseStreamer
    const sink = opts.stream ? opts.res : noopSink
    let sentToken = false
    // Signed links for the files this run stores, scoped to this flow and this context's chat.
    const linker = makeArtifactLinker(await fileLinkContext(opts.req, opts.chatflow, boundIds.chatId))
    const streamEncoder = opts.stream
        ? makeA2aEncoder({ rpcId: opts.rpcId, taskId: row.task.id, contextId, artifactId: row.artifactId }, linker.collect)
        : undefined
    const inner: SSEEncoder = streamEncoder ?? silentA2aEncoder
    const encoder: SSEEncoder = (frame) => {
        const encoded = inner(frame)
        // A token may be held back by the attachment filter; it still counts as streamed (the flush sends it).
        if (streamEncoder && frame.kind === 'event' && frame.payload.event === 'token') sentToken = true
        return encoded
    }

    if (!sseStreamer.tryAddExternalClient(boundIds.chatId, sink, encoder)) {
        a2aTaskStore.remove(opts.chatflow.id, caller, row.task.id)
        throw new ExternalAgentError(StatusCodes.CONFLICT, 'thread_busy', 'conflict_error', 'A run on this thread is already in progress')
    }

    const signal = watchClientDisconnect(opts.res)
    try {
        opts.res.removeHeader('Set-Cookie')
    } catch {
        // Header may already have been sent.
    }

    if (opts.stream) {
        opts.res.setHeader('Content-Type', 'text/event-stream')
        opts.res.setHeader('Cache-Control', 'no-cache')
        opts.res.setHeader('Connection', 'keep-alive')
        opts.res.setHeader('X-Accel-Buffering', 'no')
        opts.res.flushHeaders()
        writeIfOpen(opts.res, a2aSseData(jsonRpcResult(opts.rpcId, row.task)))
        a2aTaskStore.markWorking(row)
        writeIfOpen(
            opts.res,
            a2aSseData(
                jsonRpcResult(opts.rpcId, {
                    kind: 'status-update',
                    taskId: row.task.id,
                    contextId,
                    status: { state: 'working', timestamp: isoNow() },
                    final: false
                })
            )
        )
    }

    const isQueueMode = process.env.MODE === MODE.QUEUE
    const stopWatchingClient = onAbort(signal, () => sseStreamer.removeClient(boundIds.chatId))
    let runError: unknown
    try {
        if (isQueueMode) {
            await getRunningExpressApp().redisSubscriber.subscribe(boundIds.chatId)
        }
        let outcome: RunOutcome
        try {
            const apiResponse = await predictionsServices.buildChatflow(opts.req)
            outcome = classifyOutcome({ row, signal, result: apiResponse })
            if (outcome.kind === 'completed')
                outcome = completedWithLinks(outcome.text, apiResponse, linker, sentToken, streamEncoder?.flush() ?? '')
        } catch (error) {
            outcome = classifyOutcome({ row, signal, error })
        }
        applyOutcome({
            row,
            outcome,
            sentToken,
            appended: streamEncoder?.started() ?? false,
            stream: opts.stream,
            res: opts.res,
            rpcId: opts.rpcId,
            signal
        })
        if (opts.log.rpc === '-') opts.log.rpc = 'ok'
    } catch (error) {
        runError = error
        if (!A2A_FINAL_STATES.has(row.task.status.state) && opts.res.headersSent) {
            applyOutcome({
                row,
                outcome: classifyOutcome({ row, signal, error }),
                sentToken,
                appended: streamEncoder?.started() ?? false,
                stream: opts.stream,
                res: opts.res,
                rpcId: opts.rpcId,
                signal
            })
        }
        if (!opts.res.headersSent) {
            throw error
        }
    } finally {
        if (!A2A_FINAL_STATES.has(row.task.status.state)) {
            const failed = classifyOutcome({ row, signal, error: runError ?? new Error('queue_subscribe_failed') })
            const text = failed.kind === 'failed' ? failed.text : failedStatusText('internal_error')
            a2aTaskStore.finalize(row, {
                state: 'failed',
                timestamp: isoNow(),
                message: agentStatusMessage(row.task.id, row.contextId, text)
            })
        }
        stopWatchingClient()
        if (isQueueMode) {
            try {
                await getRunningExpressApp().redisSubscriber.unsubscribe(boundIds.chatId)
            } catch {
                // Subscribe may have failed; still drop the client slot.
            }
        }
        sseStreamer.removeClient(boundIds.chatId)
    }
}

type Completed = { kind: 'completed'; text: string; tail?: string }

/**
 * The stored answer carries every file link, kept whole when the answer is cut to the task text limit. A streamed run
 * that already sent tokens gets the held-back token text and the files not yet sent as the last chunk (`tail`);
 * otherwise the final chunk replaces the stream and carries them all.
 */
export function completedWithLinks(
    text: string,
    result: unknown,
    linker: ArtifactLinker,
    sentToken: boolean,
    heldText = '',
    limit = a2aTaskTextMaxBytes()
): Completed {
    const rest = sentToken ? linker.take(resultArtifacts(result)) : ''
    const tail = heldText + (rest ? `\n\n${rest}` : '')
    const clean = dropAttachmentLinks(text).trimEnd()
    // Links use the room the answer leaves, and at least half the limit when the answer is long (the answer is then cut
    // to make room). A link that does not fit is left out whole; the others still go in.
    const linkBudget = Math.max(limit - utf8Bytes(clean), Math.floor(limit / 2))
    const links: LinkedArtifact[] = []
    let linkBytes = 0
    for (const link of linker.all(resultArtifacts(result))) {
        const size = utf8Bytes(link.markdown) + 2
        if (linkBytes + size > linkBudget) continue
        links.push(link)
        linkBytes += size
    }
    const body = truncateA2aStoredAnswer(clean, Math.max(0, limit - linkBytes))
    const full = withArtifactLinks(body, links)
    return { kind: 'completed', text: full, ...(tail ? { tail } : {}) }
}

function applyOutcome(opts: {
    row: A2aStoredTask
    outcome: RunOutcome
    sentToken: boolean
    /** An answer chunk was already sent (tokens held back by the filter send none), so the last one appends. */
    appended?: boolean
    stream: boolean
    res: Response
    rpcId: JsonRpcId
    signal?: AbortSignal
}): void {
    const { row, outcome, stream, res: response, rpcId } = opts
    const gone = clientGone(opts.signal) || response.writableEnded || response.destroyed
    if (outcome.kind === 'disconnected') {
        a2aTaskStore.finalize(row, { state: 'canceled', timestamp: isoNow() })
        return
    }
    if (outcome.kind === 'canceled') {
        a2aTaskStore.finalize(row, { state: 'canceled', timestamp: isoNow() })
        if (stream && !gone) {
            writeIfOpen(
                response,
                a2aSseData(
                    jsonRpcResult(rpcId, {
                        kind: 'status-update',
                        taskId: row.task.id,
                        contextId: row.contextId,
                        status: { state: 'canceled', timestamp: isoNow() },
                        final: true
                    })
                )
            )
        } else if (!stream && !gone) {
            writeSendResult(response, rpcId, a2aPublicTask(row))
        }
        return
    }
    if (outcome.kind === 'failed') {
        const message = agentStatusMessage(row.task.id, row.contextId, outcome.text)
        a2aTaskStore.finalize(row, { state: 'failed', timestamp: isoNow(), message })
        if (stream && !gone) {
            writeIfOpen(
                response,
                a2aSseData(
                    jsonRpcResult(rpcId, {
                        kind: 'status-update',
                        taskId: row.task.id,
                        contextId: row.contextId,
                        status: { state: 'failed', timestamp: isoNow(), message },
                        final: true
                    })
                )
            )
        } else if (!stream && !gone) {
            writeSendResult(response, rpcId, a2aPublicTask(row))
        }
        return
    }
    a2aTaskStore.finalize(row, { state: 'completed', timestamp: isoNow() }, { answer: outcome.text })
    const answer = row.answer ?? outcome.text
    if (stream && !gone) {
        if (opts.sentToken) {
            writeIfOpen(
                response,
                a2aSseData(
                    jsonRpcResult(rpcId, {
                        kind: 'artifact-update',
                        taskId: row.task.id,
                        contextId: row.contextId,
                        artifact: { artifactId: row.artifactId, name: 'answer', parts: [{ kind: 'text', text: outcome.tail ?? '' }] },
                        append: opts.appended ?? true,
                        lastChunk: true
                    })
                )
            )
        } else {
            writeIfOpen(
                response,
                a2aSseData(
                    jsonRpcResult(rpcId, {
                        kind: 'artifact-update',
                        taskId: row.task.id,
                        contextId: row.contextId,
                        artifact: { artifactId: row.artifactId, name: 'answer', parts: [{ kind: 'text', text: answer }] },
                        append: false,
                        lastChunk: true
                    })
                )
            )
        }
        writeIfOpen(
            response,
            a2aSseData(
                jsonRpcResult(rpcId, {
                    kind: 'status-update',
                    taskId: row.task.id,
                    contextId: row.contextId,
                    status: { state: 'completed', timestamp: isoNow() },
                    final: true
                })
            )
        )
    } else if (!stream && !gone) {
        writeSendResult(response, rpcId, a2aPublicTask(row))
    }
}

function writeSendResult(res: Response, rpcId: JsonRpcId, result: A2aTask): void {
    if (res.headersSent || res.writableEnded || res.destroyed) return
    try {
        res.removeHeader('Set-Cookie')
    } catch {
        // Header may already have been sent.
    }
    res.status(StatusCodes.OK).json(jsonRpcResult(rpcId, result))
}

export { resolveContext as resolveA2aContext }

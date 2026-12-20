import { FlowOriginPolicyError } from '../services/accessKeys/errors'
import { NextFunction, Request, RequestHandler, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { isPathTraversal, isValidUUID } from '@cuttlely/components'
import { ChatFlow } from '../database/entities/ChatFlow'
import { Workspace } from '../database/entities/identity'
import { AppError } from '../errors/appError'
import { validateFeedbackExists, validateMessageExists } from '../services/feedback/validation'
import { checkChatflowOrigin } from './domainValidation'
import { cookieMutationAllowed } from '../identity/sessionGuard'
import { verifyFileLink } from './fileLinkSignature'
import { getRunningExpressApp } from './getRunningExpressApp'
import { bindSuppliedChatId, callerIsSignedIn } from './sessionOwnership'
import { assertFlowRuntimeAvailable } from './runtimeAvailability'
import { getAPIOverrideConfig } from './replaceInputsWithConfig'
import { isStreamingRequest } from './streaming'
import { validateFlowAPIKey } from './validateKey'
import { flowOperation } from '../services/accessKeys/authorization'
import { accessRollout } from '../services/accessKeys/rollout'
import {
    isChatflowLockedFor,
    isChatflowPasswordProtected,
    recordVerifiedKeyAdmission,
    sendPasswordRequired,
    verifyFlowKeyForPasswordExemption
} from './chatflowPassword'

export interface FlowAccessOptions {
    /** Additional authorization on the resolved flow, before committed key admission. */
    beforeAdmission?: (req: Request, chatflow: ChatFlow) => void | Promise<void>
    /** Returns the chatflow id the request targets (for example a route param). */
    getChatflowId: (req: Request) => string | undefined | Promise<string | undefined>
    /** Returns other request values that end up in storage paths; each is checked for path traversal. */
    getPathValues?: (req: Request) => Array<string | undefined>
    /**
     * When true, only the flow's API key decides (`validateFlowAPIKey`; keyless flows still pass).
     * A logged-in session is not accepted. Used on `/prediction`, which never accepts a session.
     */
    keyOnly?: boolean
    /** When true, a session counts only with `x-request-from: internal`; see `FlowAccessCheck.sessionNeedsHeader`. */
    sessionNeedsHeader?: boolean
    /** The error for a request with no chatflow id. Defaults to 400 (invalid chatflow id). */
    missingIdError?: () => AppError
    /**
     * When true, after access is granted, the flow's allowed origins (`chatbotConfig.allowedOrigins`) are applied
     * to the Origin header: 403 with the flow's `allowedOriginsError`, as `/prediction` answers. A refused key is
     * still 401 whatever the origin.
     */
    checkOrigin?: boolean
    /**
     * A request that proves access by itself, such as a signed file link (it names one file and expires). When it
     * returns true the key and session are not needed; when false the usual key or session check applies.
     */
    signedAccess?: (req: Request, chatflow: ChatFlow) => boolean | Promise<boolean>
    /** When true, applies the optional public chatflow password gate after access & origin checks. */
    chatflowPasswordGate?: boolean
}

export interface FlowAccessCheck {
    charge?: boolean
    /** Skip the session branch; only the flow's API key decides. */
    keyOnly?: boolean
    /**
     * For a write on a path the sign-in gate lets through without its own header check: the session counts only
     * with `x-request-from: internal`, which a cross-site form cannot send. Without it the flow's key decides, so
     * keyless and key-holding (embedded) callers are unaffected.
     */
    sessionNeedsHeader?: boolean
}

/**
 * True when the caller may act on the flow as its owner or as a holder of the flow's key:
 * a logged-in session whose active workspace owns the flow, or the flow's API key
 * (`validateFlowAPIKey`, which also lets keyless flows through). With `keyOnly`, only the key decides.
 * The `x-request-from: internal` header is client-controlled: it never grants access, and only gates the session
 * with `sessionNeedsHeader`.
 */
export const hasFlowAccess = async (req: Request, chatflow: ChatFlow, check: FlowAccessCheck = {}): Promise<boolean> => {
    const sessionUsable =
        !check.keyOnly &&
        (!check.sessionNeedsHeader || cookieMutationAllowed(req.method || '', req.headers['x-request-from'] === 'internal'))
    if (sessionUsable && !req.user?.apiKeyId && chatflow.workspaceId && req.user?.activeWorkspaceId === chatflow.workspaceId) return true
    return validateFlowAPIKey(req, chatflow, check.charge)
}

/** The chatflow loaded by `authorizeFlowAccess` for this request, if it ran. */
export const getAuthorizedChatflow = (req: Request, chatflowId: string): ChatFlow | undefined => {
    const chatflow = req.res?.locals?.chatflow as ChatFlow | undefined
    return chatflow?.id === chatflowId ? chatflow : undefined
}

/**
 * Route middleware for whitelisted chatflow routes. Place it before any body parser or multer,
 * so a refused request is never written to storage or parsed.
 * 400 on a bad chatflow id or path characters (or `missingIdError` when there is no id), 404 when the flow
 * doesn't exist, 401 `Unauthorized` (as `/prediction` answers) without a session in the flow's workspace
 * or the flow's key (only the key with `keyOnly`), then 403 from a disallowed Origin with `checkOrigin`.
 * A refusal is answered before any stream starts.
 * On success the flow is stored on `res.locals.chatflow`.
 */
export const authorizeFlowAccess =
    (options: FlowAccessOptions): RequestHandler =>
    async (req: Request, res: Response, next: NextFunction) => {
        try {
            const chatflowId = await options.getChatflowId(req)
            if (!chatflowId && options.missingIdError) throw options.missingIdError()
            if (!chatflowId || !isValidUUID(chatflowId)) {
                throw new AppError(StatusCodes.BAD_REQUEST, 'Invalid chatflowId format - must be a valid UUID')
            }
            const pathValues = (options.getPathValues?.(req) ?? []).filter((value): value is string => !!value)
            if (isPathTraversal(chatflowId) || pathValues.some((value) => isPathTraversal(value))) {
                throw new AppError(StatusCodes.BAD_REQUEST, 'Invalid path characters detected')
            }

            const chatflow = await getRunningExpressApp().AppDataSource.getRepository(ChatFlow).findOneBy({ id: chatflowId })
            if (!chatflow || chatflow.cliUnpublished) {
                throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowId} not found`)
            }

            const signed = options.signedAccess ? (await options.signedAccess(req, chatflow)) === true : false
            res.locals.signedAccess = signed
            const sessionUsable =
                !options.keyOnly &&
                (!options.sessionNeedsHeader || cookieMutationAllowed(req.method || '', req.headers['x-request-from'] === 'internal'))
            const sessionAdmitted =
                !signed &&
                sessionUsable &&
                !req.user?.apiKeyId &&
                Boolean(chatflow.workspaceId && req.user?.activeWorkspaceId === chatflow.workspaceId)

            if (!signed && !sessionAdmitted) {
                const keyAllowed = await validateFlowAPIKey(req, chatflow, options.beforeAdmission ? false : undefined)
                if (!keyAllowed) {
                    throw new AppError(StatusCodes.UNAUTHORIZED, 'Unauthorized')
                }
                if (options.chatflowPasswordGate && req.headers.authorization) {
                    if (accessRollout() === 'on') {
                        recordVerifiedKeyAdmission(req, chatflow.id, flowOperation(req))
                    } else {
                        await verifyFlowKeyForPasswordExemption(req, chatflow)
                    }
                }
            } else if (signed && options.chatflowPasswordGate && req.headers.authorization) {
                await verifyFlowKeyForPasswordExemption(req, chatflow)
            }

            if (options.checkOrigin) {
                const origin = checkChatflowOrigin(chatflow.chatbotConfig, req.headers.origin)
                if (!origin.allowed) {
                    // Same answer as the controller: plain text for a (parsed) streaming request, else the JSON error.
                    if (isStreamingRequest(req)) return res.status(StatusCodes.FORBIDDEN).type('text/plain').send(origin.error)
                    throw new AppError(StatusCodes.FORBIDDEN, origin.error)
                }
            }

            if (options.chatflowPasswordGate && isChatflowPasswordProtected(chatflow)) {
                const op = flowOperation(req)
                if (isChatflowLockedFor(req, chatflow, { allowSession: sessionUsable, operation: op })) {
                    return sendPasswordRequired(res, chatflow)
                }
                res.locals.chatflowPasswordProtected = true
                res.setHeader('Cache-Control', 'private, no-store')
            }

            if (!signed && options.beforeAdmission) {
                await options.beforeAdmission(req, chatflow)
                if (!(await hasFlowAccess(req, chatflow, { keyOnly: options.keyOnly, sessionNeedsHeader: options.sessionNeedsHeader })))
                    throw new AppError(StatusCodes.UNAUTHORIZED, 'Unauthorized')
            }
            res.locals.chatflow = chatflow
            next()
        } catch (error) {
            if (error instanceof FlowOriginPolicyError && options.checkOrigin && isStreamingRequest(req))
                return res.status(403).type('text/plain').send(error.message)
            // No stream has started here, so the error handler answers with the JSON error (it only stays silent once headers are sent).
            next(error)
        }
    }

/** `POST /api/v1/attachments/:chatflowId/:chatId`: runs before multer. */
export const authorizeAttachmentUpload: RequestHandler = authorizeFlowAccess({
    getChatflowId: (req) => req.params.chatflowId,
    getPathValues: (req) => [req.params.chatId],
    sessionNeedsHeader: true,
    chatflowPasswordGate: true
})

/** After flow access, before multer. A chat id this caller does not own is replaced, so the file is not stored under it. */
export const bindAttachmentChatId: RequestHandler = (req, res, next) => {
    try {
        const chatflow = res.locals.chatflow as ChatFlow | undefined
        if (!chatflow) throw new AppError(StatusCodes.UNAUTHORIZED, 'Unauthorized')
        const owned = bindSuppliedChatId(req, {
            chatflow,
            isInternal: callerIsSignedIn(req),
            suppliedChatId: req.params.chatId,
            failClosed: false
        })
        req.params.chatId = owned.chatId
        res.setHeader('x-cuttlely-chat-id', owned.chatId)
        next()
    } catch (error) {
        next(error)
    }
}

/**
 * After flow access. A chat id this caller does not own is 403 and the file is not read. A signed file link already
 * names its chat id inside the signature (a changed chat id fails it), so it needs no session token for that chat.
 */
export const bindUploadFileChatId: RequestHandler = (req, res, next) => {
    try {
        const chatflow = res.locals.chatflow as ChatFlow | undefined
        if (!chatflow) throw new AppError(StatusCodes.UNAUTHORIZED, 'Unauthorized')
        if (res.locals.signedAccess === true) return next()
        const owned = bindSuppliedChatId(req, {
            chatflow,
            isInternal: callerIsSignedIn(req),
            suppliedChatId: req.query.chatId,
            failClosed: true
        })
        req.query.chatId = owned.chatId
        next()
    } catch (error) {
        next(error)
    }
}

/**
 * `POST /api/v1/prediction/:id`: runs after the rate limiter and before multer. Key only, because
 * `/prediction` never accepts a session (`utilBuildChatflow` runs with `isInternal = false`); the in-app
 * chat uses `/internal-prediction`. A missing id keeps the controller's 412 and message. The flow's allowed
 * origins are applied here too (403), so a valid key from a disallowed origin is refused before any upload.
 */
export const authorizePrediction: RequestHandler = authorizeFlowAccess({
    // A flow that needs the agent runtime is refused while it is down before the key is charged.
    beforeAdmission: (req, chatflow) =>
        // Multipart fields are still unknown. Runtime admission checks whether the saved flow permits overrides.
        assertFlowRuntimeAvailable(
            chatflow,
            req.is('multipart/form-data') && getAPIOverrideConfig(chatflow).apiOverrideStatus ? true : req.body?.overrideConfig,
            undefined,
            req.body?.question
        ),
    getChatflowId: (req) => req.params.id,
    keyOnly: true,
    checkOrigin: true,
    chatflowPasswordGate: true,
    missingIdError: () => new AppError(StatusCodes.PRECONDITION_FAILED, `Error: predictionsController.createPrediction - id not provided!`)
})

/** A single string value from the query or body; anything else (missing, an array, an object) is undefined. */
const singleString = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/**
 * `GET /api/v1/feedback/:id`: the id is the chatflow id. The flow's key or a session in its workspace.
 * A missing id keeps the controller's 412 and message.
 */
export const authorizeFeedbackRead: RequestHandler = authorizeFlowAccess({
    getChatflowId: (req) => req.params.id,
    chatflowPasswordGate: true,
    missingIdError: () =>
        new AppError(StatusCodes.PRECONDITION_FAILED, `Error: feedbackController.getAllChatMessageFeedback - id not provided!`)
})

/**
 * `POST /api/v1/feedback(/:id)`: access is checked on the flow that owns the rated message, never on an id the client
 * names, so a key for one flow can't rate another flow's messages. A body chatflow id that doesn't match the message
 * is still refused afterwards by `validateFeedbackForCreation` (400). No message id: 400; unknown message: 404.
 */
export const authorizeFeedbackCreate: RequestHandler = authorizeFlowAccess({
    beforeAdmission: async (req) => {
        await (await import('../services/feedback/validation')).validateFeedbackForCreation(req.body)
    },
    getChatflowId: async (req) => {
        const messageId = singleString(req.body?.messageId)
        if (!messageId) throw new AppError(StatusCodes.BAD_REQUEST, 'Message ID is required')
        return (await validateMessageExists(messageId)).chatflowid
    },
    sessionNeedsHeader: true,
    chatflowPasswordGate: true
})

/**
 * `PUT /api/v1/feedback/:id`: the id is the feedback id; access is checked on the flow that owns that feedback row.
 * `validateFeedbackForUpdate` refuses moving the row to another flow's message (400). Unknown feedback: 404;
 * a missing id keeps the controller's 412 and message.
 */
export const authorizeFeedbackUpdate: RequestHandler = authorizeFlowAccess({
    beforeAdmission: async (req) => {
        await (await import('../services/feedback/validation')).validateFeedbackForUpdate(req.params.id, req.body)
    },
    getChatflowId: async (req) => (req.params.id ? (await validateFeedbackExists(req.params.id)).chatflowid : undefined),
    missingIdError: () =>
        new AppError(StatusCodes.PRECONDITION_FAILED, `Error: feedbackController.updateChatMessageFeedbackForChatflow - id not provided!`),
    sessionNeedsHeader: true,
    chatflowPasswordGate: true
})

/**
 * `GET /api/v1/get-upload-file?chatflowId&chatId&fileName`: the file is read from that flow's storage, under the chat id,
 * so access is checked on that flow. The chat id is also checked for path characters. A link an Agent answer carries
 * may be signed (`expires` and `signature`, see fileLinkSignature.ts): a valid signature for exactly this flow, chat and
 * file opens it without the key or a session; an expired, changed or missing one falls back to the key or session.
 */
export const authorizeUploadFileRead: RequestHandler = authorizeFlowAccess({
    beforeAdmission: (req, chatflow) => {
        bindSuppliedChatId(req, { chatflow, isInternal: callerIsSignedIn(req), suppliedChatId: req.query.chatId, failClosed: true })
    },
    getChatflowId: (req) => singleString(req.query.chatflowId),
    getPathValues: (req) => [singleString(req.query.chatId)],
    chatflowPasswordGate: true,
    signedAccess: async (req, chatflow) => {
        // No signature: the usual key or session check, without a workspace lookup.
        if (!req.query.signature || !req.query.expires) return false
        // The link was signed with the organization of the flow's workspace; check against the same.
        const workspace = await getRunningExpressApp().AppDataSource.getRepository(Workspace).findOneBy({ id: chatflow.workspaceId })
        const orgId = typeof workspace?.organizationId === 'string' ? workspace.organizationId : undefined
        return (
            verifyFileLink(
                { orgId, chatflowId: chatflow.id, chatId: singleString(req.query.chatId), fileName: singleString(req.query.fileName) },
                req.query.expires,
                req.query.signature
            ) === 'valid'
        )
    }
})

/** `POST /api/v1/openai-assistants-file/download` with `{ chatflowId, chatId, fileName }`: same check as get-upload-file. */
export const authorizeAssistantFileDownload: RequestHandler = authorizeFlowAccess({
    getChatflowId: (req) => singleString(req.body?.chatflowId),
    getPathValues: (req) => [singleString(req.body?.chatId)],
    chatflowPasswordGate: true
})

import express, { Request, Response, NextFunction } from 'express'
import { MemoryStore, rateLimit } from 'express-rate-limit'
import { StatusCodes } from 'http-status-codes'
import { isValidUUID } from '@cuttlely/components'
import chatflowsController from '../../controllers/chatflows'
import chatflowsService from '../../services/chatflows'
import { checkChatflowOrigin } from '../../utils/domainValidation'
import {
    CHATFLOW_PASSWORD_MAX,
    UNLOCK_RATE_LIMIT_MAX,
    UNLOCK_RATE_LIMIT_WINDOW_MS,
    clientIpKey,
    readGrantVersion,
    readPublicPassword,
    setUnlockCookie,
    signUnlockGrant,
    verifyChatflowPassword
} from '../../utils/chatflowPassword'

const unlockRateLimitStore = new MemoryStore()

export function resetChatflowUnlockRateLimitForTests(): void {
    unlockRateLimitStore.resetAll()
}

const unlockRateLimit = rateLimit({
    windowMs: UNLOCK_RATE_LIMIT_WINDOW_MS,
    max: UNLOCK_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    store: unlockRateLimitStore,
    keyGenerator: (req: Request) => `${clientIpKey(req)}:${String(req.params.id || '').toLowerCase()}`,
    handler: (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Retry-After', String(Math.ceil(UNLOCK_RATE_LIMIT_WINDOW_MS / 1000)))
        res.status(StatusCodes.TOO_MANY_REQUESTS).json({ message: 'Too many password attempts. Try again later.' })
    }
})

const unlockPublicChatflow = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.setHeader('Cache-Control', 'no-store')
        const id = req.params.id
        if (!id || !isValidUUID(id)) {
            return res.status(StatusCodes.NOT_FOUND).json({ message: 'Chatflow not found' })
        }
        let chatflow
        try {
            chatflow = await chatflowsService.getChatflowById(id)
        } catch {
            return res.status(StatusCodes.NOT_FOUND).json({ message: 'Chatflow not found' })
        }
        if (!chatflow || chatflow.cliUnpublished || !chatflow.isPublic) {
            return res.status(StatusCodes.NOT_FOUND).json({ message: 'Chatflow not found' })
        }

        // Check for malformed chatbotConfig on a public flow (fail closed).
        if (chatflow.chatbotConfig) {
            try {
                const parsed = JSON.parse(chatflow.chatbotConfig)
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return res.status(StatusCodes.UNAUTHORIZED).json({ message: 'Incorrect password.' })
                }
            } catch {
                return res.status(StatusCodes.UNAUTHORIZED).json({ message: 'Incorrect password.' })
            }
        }

        const lock = readPublicPassword(chatflow.chatbotConfig)
        if (!lock) {
            return res.status(StatusCodes.OK).json({ unlocked: true })
        }

        // Enforce the flow's allowed origins server-side so a disallowed site cannot trade a password for a grant.
        const origin = checkChatflowOrigin(chatflow.chatbotConfig, req.headers.origin)
        if (!origin.allowed) {
            return res.status(StatusCodes.FORBIDDEN).json({ message: origin.error })
        }

        const candidate = req.body?.password
        if (
            typeof candidate !== 'string' ||
            candidate.length === 0 ||
            candidate.length > CHATFLOW_PASSWORD_MAX ||
            !verifyChatflowPassword(candidate, lock.passwordHash)
        ) {
            return res.status(StatusCodes.UNAUTHORIZED).json({ message: 'Incorrect password.' })
        }

        const grantVersion = readGrantVersion(chatflow.chatbotConfig)
        if (!grantVersion) {
            return res.status(StatusCodes.UNAUTHORIZED).json({ message: 'Incorrect password.' })
        }
        const grant = signUnlockGrant(chatflow.id, grantVersion)
        setUnlockCookie(req, res, chatflow.id, grant)
        res.setHeader('Cache-Control', 'private, no-store')
        return res.status(StatusCodes.OK).json({ unlocked: true, unlockToken: grant })
    } catch (error) {
        next(error)
    }
}

const router = express.Router()

// CREATE
router.post('/:id/unlock', unlockRateLimit, unlockPublicChatflow)

// READ
router.get(['/', '/:id'], chatflowsController.getSinglePublicChatflow)

// UPDATE

// DELETE

export default router

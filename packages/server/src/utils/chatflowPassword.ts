import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'crypto'
import fs from 'fs'
import { isIP } from 'net'
import os from 'os'
import path from 'path'
import { NextFunction, Request, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { authSecret } from '../identity/authSecrets'
import { cookieMutationAllowed } from '../identity/sessionGuard'
import { authenticateRequest, authorizeFlowKey, flowOperation } from '../services/accessKeys/authorization'
import { accessRollout } from '../services/accessKeys/rollout'
import { accessData } from '../services/accessKeys/data'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isValidUUID = (value: string): boolean => UUID_PATTERN.test(value)

class ChatflowPasswordError extends Error {
    statusCode: number
    constructor(statusCode: number, message: string) {
        super(message)
        this.statusCode = statusCode
    }
}

export interface ChatflowPasswordTarget {
    id: string
    name?: string
    isPublic?: boolean
    chatbotConfig?: string | null
    workspaceId?: string
    apikeyid?: string | null
    cliUnpublished?: boolean
}

export const CHATFLOW_PASSWORD_MIN = 6
export const CHATFLOW_PASSWORD_MAX = 128
export const UNLOCK_COOKIE_PREFIX = 'cuttlely_chatflow_unlock_'
export const UNLOCK_HEADER = 'x-cuttlely-chat-unlock'
export const UNLOCK_COOKIE_PATH = '/api/v1'
export const UNLOCK_TTL_MS = 24 * 60 * 60 * 1000
export const UNLOCK_PURPOSE = 'cuttlely-public-chatflow-unlock-v1'
export const UNLOCK_RATE_LIMIT_MAX = 10
export const UNLOCK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

const RESERVED_LOCK_KEY = 'publicPassword'
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 }
const HASH_PATTERN = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{64})$/

let secretOverride: string | null | undefined
let testFallbackSecret: string | undefined

export interface StoredPublicPassword {
    passwordHash: string
    unlockVersion: string
}

export interface ChatflowPasswordKeyAdmission {
    flowId: string
    operation: string
}

export interface ChatflowLockAdmission {
    allowSession?: boolean
    operation?: string
}

export function setPublicChatflowUnlockSecretForTests(secret: string | null | undefined): void {
    secretOverride = secret
}

export function hashChatflowPassword(secret: string): string {
    const salt = randomBytes(16)
    const derived = scryptSync(secret, salt, 32, SCRYPT_OPTIONS)
    return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function verifyChatflowPassword(candidate: unknown, storedHash: unknown): boolean {
    if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > CHATFLOW_PASSWORD_MAX) return false
    if (typeof storedHash !== 'string') return false
    const match = HASH_PATTERN.exec(storedHash)
    if (!match) return false
    const salt = Buffer.from(match[1], 'hex')
    const expected = Buffer.from(match[2], 'hex')
    const derived = scryptSync(candidate, salt, 32, SCRYPT_OPTIONS)
    return derived.length === expected.length && timingSafeEqual(derived, expected)
}

function parseConfigObject(chatbotConfig: string | null | undefined): { ok: true; obj: Record<string, unknown> } | { ok: false } {
    if (chatbotConfig === undefined || chatbotConfig === null || chatbotConfig === '') {
        return { ok: true, obj: {} }
    }
    if (typeof chatbotConfig !== 'string') return { ok: false }
    try {
        const parsed = JSON.parse(chatbotConfig)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false }
        return { ok: true, obj: parsed as Record<string, unknown> }
    } catch {
        return { ok: false }
    }
}

function extractLockEntry(obj: Record<string, unknown>): { hash: string; grantVersion: string } | null {
    const entry = obj[RESERVED_LOCK_KEY]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
    const rec = entry as Record<string, unknown>
    const hash = typeof rec.passwordHash === 'string' && rec.passwordHash.length > 0 ? rec.passwordHash : ''
    if (!hash) return null
    const grantVersion = typeof rec.unlockVersion === 'string' && rec.unlockVersion.length > 0 ? rec.unlockVersion : ''
    return { hash, grantVersion }
}

export function readPublicPassword(chatbotConfig: string | null | undefined): StoredPublicPassword | null {
    const parsed = parseConfigObject(chatbotConfig)
    if (!parsed.ok) return null
    const lock = extractLockEntry(parsed.obj)
    if (!lock) return null
    return { passwordHash: lock.hash, unlockVersion: lock.grantVersion }
}

export function isChatflowPasswordProtected(
    chatflow: Pick<ChatflowPasswordTarget, 'isPublic' | 'chatbotConfig'> | null | undefined
): boolean {
    if (!chatflow || !chatflow.isPublic) return false
    const parsed = parseConfigObject(chatflow.chatbotConfig)
    if (!parsed.ok) return true
    return extractLockEntry(parsed.obj) !== null
}

export function stripPublicPassword(chatbotConfig: string | null | undefined): {
    chatbotConfig: string | null | undefined
    passwordProtected: boolean
} {
    if (typeof chatbotConfig !== 'string' || !chatbotConfig) {
        return { chatbotConfig, passwordProtected: false }
    }
    const parsed = parseConfigObject(chatbotConfig)
    if (!parsed.ok) {
        return { chatbotConfig, passwordProtected: false }
    }
    if (!Object.prototype.hasOwnProperty.call(parsed.obj, RESERVED_LOCK_KEY)) {
        return { chatbotConfig, passwordProtected: false }
    }
    const lock = extractLockEntry(parsed.obj)
    const rest: Record<string, unknown> = { ...parsed.obj }
    delete rest[RESERVED_LOCK_KEY]
    return {
        chatbotConfig: JSON.stringify(rest),
        passwordProtected: lock !== null
    }
}

export function sanitizeChatflowResponse<T>(value: T): T {
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeChatflowResponse(item)) as unknown as T
    }
    if (!value || typeof value !== 'object') return value
    const record = value as Record<string, unknown>
    if (Array.isArray(record.data) && typeof record.total === 'number') {
        return {
            ...record,
            data: record.data.map((item) => sanitizeChatflowResponse(item))
        } as unknown as T
    }
    const stripped = stripPublicPassword(record.chatbotConfig as string | null | undefined)
    return {
        ...record,
        chatbotConfig: stripped.chatbotConfig,
        passwordProtected: stripped.passwordProtected
    } as unknown as T
}

export function stripReservedConfigKeyOnCreate(chatbotConfig: string | null | undefined): string | null | undefined {
    if (typeof chatbotConfig !== 'string' || !chatbotConfig) return chatbotConfig
    return stripPublicPassword(chatbotConfig).chatbotConfig
}

export function applyPublicPasswordChange(params: {
    existingChatbotConfig: string | null | undefined
    incomingChatbotConfig: string | null | undefined
    makePublic: boolean
    passwordInput: unknown
}): string | undefined {
    const { existingChatbotConfig, incomingChatbotConfig, makePublic, passwordInput } = params

    // Validate passwordInput type and length before anything else so invalid payloads always 400.
    let action: 'preserve' | 'remove' | 'set' = 'preserve'
    let nextPlaintext = ''
    if (passwordInput !== undefined) {
        if (passwordInput === null || passwordInput === '') {
            action = 'remove'
        } else if (typeof passwordInput !== 'string') {
            throw new ChatflowPasswordError(StatusCodes.BAD_REQUEST, 'Chatflow password must be a string.')
        } else if (
            passwordInput.trim().length === 0 ||
            passwordInput.length < CHATFLOW_PASSWORD_MIN ||
            passwordInput.length > CHATFLOW_PASSWORD_MAX
        ) {
            throw new ChatflowPasswordError(
                StatusCodes.BAD_REQUEST,
                `Chatflow password must be ${CHATFLOW_PASSWORD_MIN} to ${CHATFLOW_PASSWORD_MAX} characters and cannot be blank.`
            )
        } else {
            action = 'set'
            nextPlaintext = passwordInput
        }
    }

    const existingParsed = parseConfigObject(existingChatbotConfig)
    const existingLock = existingParsed.ok ? extractLockEntry(existingParsed.obj) : null

    let nextLock: StoredPublicPassword | null = null
    if (!makePublic) {
        nextLock = null
    } else if (action === 'remove') {
        nextLock = null
    } else if (action === 'set') {
        nextLock = {
            passwordHash: hashChatflowPassword(nextPlaintext),
            unlockVersion: randomUUID()
        }
    } else if (existingLock) {
        nextLock = {
            passwordHash: existingLock.hash,
            unlockVersion: existingLock.grantVersion || randomUUID()
        }
    }

    const hasIncomingConfig = incomingChatbotConfig !== undefined && incomingChatbotConfig !== null
    if (hasIncomingConfig) {
        if (incomingChatbotConfig === '') {
            if (!nextLock) return ''
            return JSON.stringify({ [RESERVED_LOCK_KEY]: nextLock })
        }
        const incomingParsed = parseConfigObject(incomingChatbotConfig)
        if (!incomingParsed.ok) {
            throw new ChatflowPasswordError(StatusCodes.BAD_REQUEST, 'Invalid chatbotConfig: expected a JSON object.')
        }
        const cleaned: Record<string, unknown> = { ...incomingParsed.obj }
        delete cleaned[RESERVED_LOCK_KEY]
        if (nextLock) {
            cleaned[RESERVED_LOCK_KEY] = nextLock
        }
        return JSON.stringify(cleaned)
    }

    // No incoming chatbotConfig: only write back if the lock state actually changed.
    const lockChanged =
        (existingLock === null && nextLock !== null) ||
        (existingLock !== null && nextLock === null) ||
        (existingLock !== null &&
            nextLock !== null &&
            (existingLock.hash !== nextLock.passwordHash || existingLock.grantVersion !== nextLock.unlockVersion))

    if (!lockChanged) {
        return undefined
    }

    if (!existingParsed.ok) {
        throw new ChatflowPasswordError(StatusCodes.BAD_REQUEST, 'Invalid chatbotConfig: expected a JSON object.')
    }
    const base: Record<string, unknown> = { ...existingParsed.obj }
    delete base[RESERVED_LOCK_KEY]
    if (nextLock) {
        base[RESERVED_LOCK_KEY] = nextLock
    }
    return JSON.stringify(base)
}

function signingSecret(): string | undefined {
    if (secretOverride === null) return undefined
    if (typeof secretOverride === 'string' && secretOverride.length > 0) return secretOverride
    try {
        return authSecret('TOKEN_HASH_SECRET')
    } catch {
        const fromEnv = process.env.TOKEN_HASH_SECRET?.trim()
        if (fromEnv) return fromEnv
        try {
            const dir = process.env.SECRETKEY_PATH || path.join(os.homedir(), '.cuttlely')
            const fromFile = fs.readFileSync(path.join(dir, 'token-hash.secret'), 'utf8').trim()
            if (fromFile) return fromFile
        } catch {
            // Fall through.
        }
        if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
            if (!testFallbackSecret) testFallbackSecret = randomBytes(32).toString('hex')
            return testFallbackSecret
        }
        return undefined
    }
}

function deriveKey(secret: string): Buffer {
    return createHmac('sha256', secret).update(UNLOCK_PURPOSE).digest()
}

export function deriveRevocationTag(chatflowId: string, grantVersion: string, secret?: string): string {
    const resolvedSecret = secret ?? signingSecret()
    if (!resolvedSecret) throw new ChatflowPasswordError(StatusCodes.INTERNAL_SERVER_ERROR, 'Public chatflow signing key is unavailable.')
    return createHmac('sha256', deriveKey(resolvedSecret)).update(`${chatflowId}:${grantVersion}`).digest('hex').slice(0, 32)
}

export function unlockCookieName(chatflowId: string): string {
    return `${UNLOCK_COOKIE_PREFIX}${createHash('sha256').update(chatflowId).digest('hex').slice(0, 16)}`
}

export function signUnlockGrant(chatflowId: string, grantVersion: string, now: number = Date.now()): string {
    const secret = signingSecret()
    if (!secret) throw new ChatflowPasswordError(StatusCodes.INTERNAL_SERVER_ERROR, 'Public chatflow signing key is unavailable.')
    const revocationTag = deriveRevocationTag(chatflowId, grantVersion, secret)
    const payload = Buffer.from(JSON.stringify({ t: chatflowId, v: revocationTag, exp: now + UNLOCK_TTL_MS })).toString('base64url')
    const sig = createHmac('sha256', deriveKey(secret)).update(payload).digest('base64url')
    return `${payload}.${sig}`
}

export function verifyUnlockGrant(
    grant: string | undefined,
    chatflowId: string,
    grantVersion: string | null | undefined,
    now: number = Date.now()
): boolean {
    if (!grant || !grantVersion || grant.length > 1024) return false
    const dot = grant.indexOf('.')
    if (dot <= 0 || dot !== grant.lastIndexOf('.')) return false
    const payloadB64 = grant.slice(0, dot)
    const sigB64 = grant.slice(dot + 1)
    if (!payloadB64 || !sigB64) return false
    const secret = signingSecret()
    if (!secret) return false
    const expectedSig = Buffer.from(createHmac('sha256', deriveKey(secret)).update(payloadB64).digest('base64url'))
    const givenSig = Buffer.from(sigB64)
    if (expectedSig.length !== givenSig.length || !timingSafeEqual(expectedSig, givenSig)) return false
    try {
        const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
        if (!payload || typeof payload !== 'object') return false
        if (payload.t !== chatflowId || typeof payload.v !== 'string') return false
        if (typeof payload.exp !== 'number' || payload.exp <= now) return false
        const expectedTag = Buffer.from(deriveRevocationTag(chatflowId, grantVersion, secret))
        const givenTag = Buffer.from(payload.v)
        return expectedTag.length === givenTag.length && timingSafeEqual(expectedTag, givenTag)
    } catch {
        return false
    }
}

function readCookieValue(req: Request, name: string): string | undefined {
    const parsed = (req.cookies as Record<string, string | undefined> | undefined)?.[name]
    if (typeof parsed === 'string' && parsed) return parsed
    const header = req.headers.cookie
    if (typeof header !== 'string' || !header) return undefined
    for (const part of header.split(';')) {
        const eq = part.indexOf('=')
        if (eq === -1) continue
        const key = part.slice(0, eq).trim()
        if (key !== name) continue
        const raw = part.slice(eq + 1).trim()
        try {
            return decodeURIComponent(raw)
        } catch {
            return raw
        }
    }
    return undefined
}

function readUnlockHeader(req: Request): string | undefined {
    const raw = req.headers[UNLOCK_HEADER]
    if (typeof raw === 'string' && raw.trim()) return raw.trim()
    if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim()
    return undefined
}

export function hasValidUnlockGrant(
    req: Request,
    chatflowId: string,
    grantVersion: string | null | undefined,
    now: number = Date.now()
): boolean {
    if (!grantVersion) return false
    const headerGrant = readUnlockHeader(req)
    if (headerGrant && verifyUnlockGrant(headerGrant, chatflowId, grantVersion, now)) return true
    const cookieGrant = readCookieValue(req, unlockCookieName(chatflowId))
    if (cookieGrant && verifyUnlockGrant(cookieGrant, chatflowId, grantVersion, now)) return true
    return false
}

export function isHttpsRequest(req: Request): boolean {
    if (req.secure) return true
    const forwarded = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase()
    return forwarded === 'https'
}

export function setUnlockCookie(req: Request, res: Response, chatflowId: string, grant: string): void {
    res.cookie(unlockCookieName(chatflowId), grant, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isHttpsRequest(req),
        path: UNLOCK_COOKIE_PATH,
        maxAge: UNLOCK_TTL_MS
    })
}

export function clientIpKey(req: Request): string {
    for (const raw of [req.ip, req.socket?.remoteAddress]) {
        if (!raw) continue
        let ip = raw.trim()
        if (ip.startsWith('[')) {
            const end = ip.indexOf(']')
            if (end > 1) ip = ip.slice(1, end)
        } else {
            const colon = ip.lastIndexOf(':')
            if (colon > 0 && ip.indexOf(':') === colon && /^\d{1,5}$/.test(ip.slice(colon + 1)) && isIP(ip.slice(0, colon)) === 4) {
                ip = ip.slice(0, colon)
            }
        }
        if (ip.toLowerCase().startsWith('::ffff:')) {
            const mapped = ip.slice(7)
            if (isIP(mapped) === 4) ip = mapped
        }
        if (isIP(ip)) return ip
    }
    return 'unknown'
}

export function recordVerifiedKeyAdmission(req: Request, flowId: string, operation: string): void {
    if (req.res?.locals) {
        req.res.locals.chatflowPasswordKeyAdmission = { flowId, operation } satisfies ChatflowPasswordKeyAdmission
    }
}

export function verifiedKeyCaller(req: Request, chatflowId?: string, operation?: string): boolean {
    const rec = req.res?.locals?.chatflowPasswordKeyAdmission as ChatflowPasswordKeyAdmission | undefined
    if (!rec) return false
    if (chatflowId && rec.flowId !== chatflowId) return false
    if (operation && rec.operation !== operation) return false
    return true
}

/**
 * Independently verifies whether an Authorization header on this request is authorized for the target flow
 * and operation without charging. Used on signed file links and gated controllers outside authorizeFlowAccess.
 */
export async function verifyFlowKeyForPasswordExemption(req: Request, chatflow: ChatflowPasswordTarget): Promise<boolean> {
    if (!req.headers.authorization) return false
    const mode = accessRollout()
    const op = flowOperation(req)
    if (mode === 'on') {
        try {
            const ok = await authorizeFlowKey(req, chatflow as any, false)
            if (ok) {
                recordVerifiedKeyAdmission(req, chatflow.id, op)
                return true
            }
            return false
        } catch {
            return false
        }
    }
    // off / shadow mode: only an authenticated legacy key bound to this flow counts as a verified key caller.
    try {
        const key = await authenticateRequest(req)
        if (
            key &&
            key.accessPolicy?.legacy &&
            chatflow.apikeyid &&
            key.id === chatflow.apikeyid &&
            key.workspaceId === chatflow.workspaceId
        ) {
            recordVerifiedKeyAdmission(req, chatflow.id, op)
            return true
        }
        return false
    } catch {
        return false
    }
}

export function isOwningWorkspaceSession(req: Request, chatflow: Pick<ChatflowPasswordTarget, 'workspaceId'>): boolean {
    return !req.user?.apiKeyId && Boolean(chatflow.workspaceId && req.user?.activeWorkspaceId === chatflow.workspaceId)
}

export function isChatflowLockedFor(
    req: Request,
    chatflow: Pick<ChatflowPasswordTarget, 'id' | 'isPublic' | 'chatbotConfig' | 'workspaceId'>,
    admission: ChatflowLockAdmission = {}
): boolean {
    if (!chatflow.isPublic) return false
    const parsed = parseConfigObject(chatflow.chatbotConfig)
    if (parsed.ok) {
        const lock = extractLockEntry(parsed.obj)
        if (!lock) return false
        if (verifiedKeyCaller(req, chatflow.id, admission.operation)) return false
        if (admission.allowSession && isOwningWorkspaceSession(req, chatflow)) return false
        return !hasValidUnlockGrant(req, chatflow.id, lock.grantVersion)
    }
    // Malformed chatbotConfig on a public flow fails closed for unauthenticated/public callers.
    if (verifiedKeyCaller(req, chatflow.id, admission.operation)) return false
    if (admission.allowSession && isOwningWorkspaceSession(req, chatflow)) return false
    return true
}

export function publicChatflowTitle(chatflow: Pick<ChatflowPasswordTarget, 'name' | 'chatbotConfig'>): string {
    const parsed = parseConfigObject(chatflow.chatbotConfig)
    if (parsed.ok && typeof parsed.obj.title === 'string' && parsed.obj.title.trim()) {
        return parsed.obj.title.trim()
    }
    if (typeof chatflow.name === 'string' && chatflow.name.trim()) {
        return chatflow.name.trim()
    }
    return 'Protected chat'
}

export function sendPasswordRequired(res: Response, chatflow: Pick<ChatflowPasswordTarget, 'name' | 'chatbotConfig'>): Response {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(StatusCodes.UNAUTHORIZED).json({
        passwordRequired: true,
        title: publicChatflowTitle(chatflow)
    })
}

export function issueFreshGrantIfProtected(
    req: Request,
    chatflow: Pick<ChatflowPasswordTarget, 'id' | 'isPublic' | 'chatbotConfig'>
): string | undefined {
    if (!chatflow.isPublic) return undefined
    const parsed = parseConfigObject(chatflow.chatbotConfig)
    if (!parsed.ok) return undefined
    const lock = extractLockEntry(parsed.obj)
    if (!lock || !lock.grantVersion) return undefined
    if (!hasValidUnlockGrant(req, chatflow.id, lock.grantVersion)) return undefined
    return signUnlockGrant(chatflow.id, lock.grantVersion)
}

export async function gateLeadCreatePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
    const rawId = typeof req.body?.chatflowid === 'string' ? req.body.chatflowid.trim() : ''
    if (!rawId || !isValidUUID(rawId)) return next()
    const dataSource = await accessData()
    const chatflow = (await dataSource.getRepository('ChatFlow').findOneBy({ id: rawId })) as ChatflowPasswordTarget | null
    if (!chatflow || chatflow.cliUnpublished || !isChatflowPasswordProtected(chatflow)) return next()
    if (req.headers.authorization) await verifyFlowKeyForPasswordExemption(req, chatflow)
    const sessionUsable = cookieMutationAllowed(req.method || '', req.headers['x-request-from'] === 'internal')
    if (isChatflowLockedFor(req, chatflow, { allowSession: sessionUsable })) {
        sendPasswordRequired(res, chatflow)
        return
    }
    res.setHeader('Cache-Control', 'private, no-store')
    next()
}

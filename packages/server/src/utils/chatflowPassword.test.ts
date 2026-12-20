import { Request, Response } from 'express'
import {
    applyPublicPasswordChange,
    deriveRevocationTag,
    hashChatflowPassword,
    hasValidUnlockGrant,
    isChatflowLockedFor,
    isChatflowPasswordProtected,
    readPublicPassword,
    sanitizeChatflowResponse,
    setPublicChatflowUnlockSecretForTests,
    signUnlockGrant,
    stripPublicPassword,
    UNLOCK_HEADER,
    unlockCookieName,
    verifyChatflowPassword,
    verifyUnlockGrant
} from './chatflowPassword'
import { hasFlowKeyAdmission, markFlowKeyAdmission } from '../services/accessKeys/authorization'
import { redactLoggedCookies } from './logger'

const FLOW_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_FLOW_ID = '22222222-2222-4222-8222-222222222222'

const makeReq = (overrides: Partial<Request> = {}): Request => {
    const res = { locals: {} } as unknown as Response
    return {
        headers: {},
        cookies: {},
        res,
        ...overrides
    } as unknown as Request
}

describe('chatflowPassword unit tests', () => {
    beforeEach(() => {
        setPublicChatflowUnlockSecretForTests('test-signing-secret-for-chatflow-password-unit')
    })

    afterEach(() => {
        setPublicChatflowUnlockSecretForTests(undefined)
    })

    test('scrypt hash and verify round trip, rejects wrong password, malformed hash, and length bounds', () => {
        const hash = hashChatflowPassword('correct-horse-battery')
        expect(hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
        expect(verifyChatflowPassword('correct-horse-battery', hash)).toBe(true)
        expect(verifyChatflowPassword('wrong-password', hash)).toBe(false)
        expect(verifyChatflowPassword('', hash)).toBe(false)
        expect(verifyChatflowPassword('a'.repeat(129), hash)).toBe(false)
        expect(verifyChatflowPassword(123456, hash)).toBe(false)
        expect(verifyChatflowPassword('correct-horse-battery', 'not-a-valid-hash')).toBe(false)
        expect(verifyChatflowPassword('correct-horse-battery', 'scrypt$short$short')).toBe(false)
    })

    test('applyPublicPasswordChange: set, rotate, preserve, remove, clear on unpublish, drop client-sent reserved key', () => {
        // Set password
        const setConfig = applyPublicPasswordChange({
            existingChatbotConfig: JSON.stringify({ title: 'Demo' }),
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'secret123'
        })!
        const setLock = readPublicPassword(setConfig)!
        expect(setLock).not.toBeNull()
        expect(verifyChatflowPassword('secret123', setLock.passwordHash)).toBe(true)
        expect(setLock.unlockVersion).toBeTruthy()

        // Preserve when omitted, even when incoming chatbotConfig rewrites fields or tries to forge publicPassword
        const preservedConfig = applyPublicPasswordChange({
            existingChatbotConfig: setConfig,
            incomingChatbotConfig: JSON.stringify({
                title: 'Updated Title',
                publicPassword: {
                    passwordHash:
                        'scrypt$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000',
                    unlockVersion: 'forged'
                }
            }),
            makePublic: true,
            passwordInput: undefined
        })!
        const preservedParsed = JSON.parse(preservedConfig)
        expect(preservedParsed.title).toBe('Updated Title')
        expect(preservedParsed.publicPassword).toEqual(setLock)

        // Rotate produces a new hash and a new unlockVersion
        const rotatedConfig = applyPublicPasswordChange({
            existingChatbotConfig: preservedConfig,
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'new-secret456'
        })!
        const rotatedLock = readPublicPassword(rotatedConfig)!
        expect(verifyChatflowPassword('new-secret456', rotatedLock.passwordHash)).toBe(true)
        expect(rotatedLock.unlockVersion).not.toBe(setLock.unlockVersion)

        // Remove on null or empty string
        const removedNull = applyPublicPasswordChange({
            existingChatbotConfig: rotatedConfig,
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: null
        })!
        expect(readPublicPassword(removedNull)).toBeNull()

        const removedEmpty = applyPublicPasswordChange({
            existingChatbotConfig: rotatedConfig,
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: ''
        })!
        expect(readPublicPassword(removedEmpty)).toBeNull()

        // Unpublish clears stored password
        const unpublished = applyPublicPasswordChange({
            existingChatbotConfig: rotatedConfig,
            incomingChatbotConfig: undefined,
            makePublic: false,
            passwordInput: undefined
        })!
        expect(readPublicPassword(unpublished)).toBeNull()
    })

    test('applyPublicPasswordChange rejects invalid type or length with 400', () => {
        for (const bad of [123, {}, [], 'short', '     ', 'x'.repeat(129)]) {
            expect(() =>
                applyPublicPasswordChange({
                    existingChatbotConfig: '{}',
                    incomingChatbotConfig: undefined,
                    makePublic: true,
                    passwordInput: bad
                })
            ).toThrow()
        }
    })

    test('stripPublicPassword and sanitizeChatflowResponse strip reserved key and set passwordProtected', () => {
        const cfg = applyPublicPasswordChange({
            existingChatbotConfig: JSON.stringify({ title: 'Hello' }),
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'secret123'
        })!
        const stripped = stripPublicPassword(cfg)
        expect(stripped.passwordProtected).toBe(true)
        expect(stripped.chatbotConfig).not.toContain('publicPassword')
        expect(stripped.chatbotConfig).not.toContain('passwordHash')
        expect(stripped.chatbotConfig).not.toContain('unlockVersion')
        expect(JSON.parse(stripped.chatbotConfig!).title).toBe('Hello')

        const cleanRaw = '{"title":"Plain"}'
        const untouched = stripPublicPassword(cleanRaw)
        expect(untouched.passwordProtected).toBe(false)
        expect(untouched.chatbotConfig).toBe(cleanRaw)

        const sanitized = sanitizeChatflowResponse({ id: FLOW_ID, name: 'Test', chatbotConfig: cfg })
        expect((sanitized as any).passwordProtected).toBe(true)
        expect(sanitized.chatbotConfig).not.toContain('publicPassword')
    })

    test('grant signing and verification: valid, tampered, wrong flow, old version, expired, missing key, and no raw unlockVersion in payload', () => {
        const now = 1_700_000_000_000
        const version = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        const grant = signUnlockGrant(FLOW_ID, version, now)

        // Decoded payload must hold revocationTag, never the raw stored unlockVersion.
        const [payloadB64, sigB64] = grant.split('.')
        const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
        expect(decoded.t).toBe(FLOW_ID)
        expect(decoded.v).toBe(deriveRevocationTag(FLOW_ID, version))
        expect(decoded.v).not.toBe(version)
        expect(grant).not.toContain(version)

        expect(verifyUnlockGrant(grant, FLOW_ID, version, now + 1000)).toBe(true)
        expect(verifyUnlockGrant(`${payloadB64}.${sigB64.slice(0, -2)}AA`, FLOW_ID, version, now + 1000)).toBe(false)
        expect(verifyUnlockGrant(grant, OTHER_FLOW_ID, version, now + 1000)).toBe(false)
        expect(verifyUnlockGrant(grant, FLOW_ID, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now + 1000)).toBe(false)
        expect(verifyUnlockGrant(grant, FLOW_ID, version, now + 25 * 60 * 60 * 1000)).toBe(false)

        // Missing signing key fails closed
        setPublicChatflowUnlockSecretForTests(null)
        expect(verifyUnlockGrant(grant, FLOW_ID, version, now + 1000)).toBe(false)
        expect(() => signUnlockGrant(FLOW_ID, version, now)).toThrow()
    })

    test('isChatflowLockedFor handles cookie, header, verified key, workspace session, and malformed config', () => {
        const cfg = applyPublicPasswordChange({
            existingChatbotConfig: '{}',
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'secret123'
        })!
        const lock = readPublicPassword(cfg)!
        const grant = signUnlockGrant(FLOW_ID, lock.unlockVersion)
        const flow = { id: FLOW_ID, isPublic: true, chatbotConfig: cfg, workspaceId: 'ws-1' }

        // Anonymous locked
        expect(isChatflowLockedFor(makeReq(), flow)).toBe(true)

        // Unlocked via header
        expect(isChatflowLockedFor(makeReq({ headers: { [UNLOCK_HEADER]: grant } }), flow)).toBe(false)
        expect(hasValidUnlockGrant(makeReq({ headers: { [UNLOCK_HEADER]: grant } }), FLOW_ID, lock.unlockVersion)).toBe(true)

        // Unlocked via cookie
        const cookieName = unlockCookieName(FLOW_ID)
        expect(isChatflowLockedFor(makeReq({ headers: { cookie: `${cookieName}=${grant}` } }), flow)).toBe(false)

        // Owning workspace session only exempt when allowSession is true
        const sessionReq = makeReq({ user: { id: 'u1', activeWorkspaceId: 'ws-1' } as any })
        expect(isChatflowLockedFor(sessionReq, flow, { allowSession: false })).toBe(true)
        expect(isChatflowLockedFor(sessionReq, flow, { allowSession: true })).toBe(false)

        // Verified key exempt only for the recorded flow id
        const keyReq = makeReq()
        markFlowKeyAdmission(keyReq, FLOW_ID)
        expect(hasFlowKeyAdmission(keyReq, FLOW_ID)).toBe(true)
        expect(isChatflowLockedFor(keyReq, flow)).toBe(false)
        expect(isChatflowLockedFor(keyReq, { ...flow, id: OTHER_FLOW_ID })).toBe(true)

        // Malformed chatbotConfig on public flow fails closed
        const malformedPublic = { id: FLOW_ID, isPublic: true, chatbotConfig: '{bad-json', workspaceId: 'ws-1' }
        expect(isChatflowPasswordProtected(malformedPublic)).toBe(true)
        expect(isChatflowLockedFor(makeReq(), malformedPublic)).toBe(true)
        expect(isChatflowPasswordProtected({ ...malformedPublic, isPublic: false })).toBe(false)
    })

    test('redactLoggedCookies redacts cuttlely_chatflow_unlock_ cookies by prefix', () => {
        const cookieName = unlockCookieName(FLOW_ID)
        const redacted = redactLoggedCookies(`foo=bar; ${cookieName}=secret.grant; baz=1`)
        expect(redacted).toContain(`${cookieName}=[redacted]`)
        expect(redacted).not.toContain('secret.grant')
        expect(redacted).toContain('foo=bar')
    })
    it('preserves existing password when incoming chatbotConfig is null and password is omitted', () => {
        const saved = applyPublicPasswordChange({
            existingChatbotConfig: JSON.stringify({ title: 'Bot' }),
            incomingChatbotConfig: undefined,
            makePublic: true,
            passwordInput: 'KeepSecret99'
        })!
        const afterNull = applyPublicPasswordChange({
            existingChatbotConfig: saved,
            incomingChatbotConfig: null,
            makePublic: true,
            passwordInput: undefined
        })
        expect(afterNull).toBeDefined()
        const lock = readPublicPassword(afterNull)
        expect(lock).not.toBeNull()
        expect(verifyChatflowPassword('KeepSecret99', lock!.passwordHash)).toBe(true)
    })
})

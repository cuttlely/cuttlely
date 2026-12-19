import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'

export const DASHFLOW_PASSWORD_MIN = 6
export const DASHFLOW_PASSWORD_MAX = 128
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 }
const HASH_PATTERN = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{64})$/

export function hashDashflowPassword(password) {
    const salt = randomBytes(16)
    const derived = scryptSync(password, salt, 32, SCRYPT_OPTIONS)
    return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function verifyDashflowPassword(password, storedHash) {
    if (typeof password !== 'string' || password.length === 0 || password.length > DASHFLOW_PASSWORD_MAX) return false
    if (typeof storedHash !== 'string') return false
    const match = HASH_PATTERN.exec(storedHash)
    if (!match) return false
    const salt = Buffer.from(match[1], 'hex')
    const expected = Buffer.from(match[2], 'hex')
    const derived = scryptSync(password, salt, 32, SCRYPT_OPTIONS)
    return derived.length === expected.length && timingSafeEqual(derived, expected)
}

export function resolvePublicationPassword(makePublic, passwordInput, existingPublished, fail) {
    if (makePublic !== true) return { passwordHash: null, passwordVersion: null }
    if (passwordInput === undefined) {
        if (existingPublished?.passwordHash) {
            return {
                passwordHash: existingPublished.passwordHash,
                passwordVersion: existingPublished.passwordVersion || randomUUID()
            }
        }
        return { passwordHash: null, passwordVersion: null }
    }
    if (passwordInput === null || passwordInput === '') return { passwordHash: null, passwordVersion: null }
    if (typeof passwordInput !== 'string') fail('Dashboard password must be a string.', 400)
    if (passwordInput.trim().length === 0 || passwordInput.length < DASHFLOW_PASSWORD_MIN || passwordInput.length > DASHFLOW_PASSWORD_MAX) {
        fail(`Dashboard password must be ${DASHFLOW_PASSWORD_MIN} to ${DASHFLOW_PASSWORD_MAX} characters and cannot be blank.`, 400)
    }
    return {
        passwordHash: hashDashflowPassword(passwordInput),
        passwordVersion: randomUUID()
    }
}

export function sanitizePublication(publication) {
    if (!publication || typeof publication !== 'object') return publication
    const { passwordHash, passwordVersion: _passwordVersion, ...rest } = publication
    return { ...rest, passwordProtected: Boolean(passwordHash) }
}

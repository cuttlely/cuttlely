import { BOX_MESSAGES } from './messages'

export type BoxErrorCode =
    | 'auth_failure'
    | 'access_denied'
    | 'not_found'
    | 'rate_limit'
    | 'unsupported'
    | 'unreadable'
    | 'encrypted'
    | 'conflict'
    | 'write_disabled'
    | 'outside_boundary'
    | 'scan_incomplete'
    | 'workspace_mismatch'
    | 'folder_boundary'
    | 'transient'
    | 'uncertain'
    | 'bad_input'
    | 'too_large'

export interface BoxAuditRecord {
    action: string
    targetId: string
    outcome: string
    identity: string
    workspaceId: string
}

const SECRET = /bearer\s+\S+|(?:access_token|refresh_token|client_secret|id_token)["']?\s*[:=]\s*["']?[^\s"',}&]+/gi

export function redactSecrets(text: string): string {
    return text.replace(SECRET, '[redacted]')
}

export class BoxOperationError extends Error {
    readonly code: BoxErrorCode
    readonly retryable: boolean
    readonly uncertain: boolean
    readonly retryAfterMs?: number
    readonly audit?: BoxAuditRecord

    constructor(
        code: BoxErrorCode,
        message: string,
        opts?: { retryable?: boolean; uncertain?: boolean; retryAfterMs?: number; audit?: BoxAuditRecord }
    ) {
        super(message)
        this.name = 'BoxOperationError'
        this.code = code
        this.retryable = opts?.retryable ?? false
        this.uncertain = opts?.uncertain ?? false
        this.retryAfterMs = opts?.retryAfterMs
        this.audit = opts?.audit
        Object.setPrototypeOf(this, new.target.prototype)
    }
}

export function asBoxError(error: unknown): BoxOperationError {
    if (error instanceof BoxOperationError) return error
    return new BoxOperationError('transient', BOX_MESSAGES.transient)
}

// A message is returned only when it is already one of ours, or a short refresh
// failure that does not carry a URL. Anything else becomes a fixed sentence.
export function publicBoxError(error: unknown): { code: string; message: string } {
    if (error instanceof BoxOperationError) {
        return { code: error.code, message: redactSecrets(error.message) }
    }
    const raw = error instanceof Error ? error.message : ''
    const cleaned = redactSecrets(raw)
    const known = Object.values(BOX_MESSAGES)
    if (cleaned && cleaned === raw && known.includes(raw)) return { code: 'auth_failure', message: raw }
    if (
        cleaned &&
        cleaned === raw &&
        raw.length < 180 &&
        !/https?:\/\//i.test(raw) &&
        raw === 'Failed to refresh access token. Please re-authorize the credential.'
    ) {
        return { code: 'auth_failure', message: raw }
    }
    return { code: 'transient', message: BOX_MESSAGES.transient }
}

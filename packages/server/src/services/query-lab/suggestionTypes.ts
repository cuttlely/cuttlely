import crypto from 'crypto'
import { AppError } from '../../errors/appError'

export type RelationKind = 'table' | 'view' | 'materialized_view'

export type RelationRef = {
    name: string
    schema: string
    relation: string
    kind: RelationKind
}

export type CatalogColumn = {
    name: string
    ordinal: number
    type: string
    nullable: boolean
    comment: string | null
    commentTruncated: boolean
}

export type CatalogRelation = RelationRef & {
    isPartition: boolean
    comment: string | null
    commentTruncated: boolean
    estimatedRows: number | null
    estimateSource: 'pg_class.reltuples' | null
    columnCount: number
}

export type CatalogRelationWithColumns = CatalogRelation & {
    columns: CatalogColumn[]
}

export type CatalogSnapshot = {
    catalogId: string
    catalogFingerprint: string
    fetchedAt: string
    relations: CatalogRelationWithColumns[]
    totalRelations?: number
}

export type QueryLabLlm = {
    provider: string
    model: string
    credentialId: string
    temperature: number
}

export type QueryLabSettingsV1 = {
    version: 1
    enabled: boolean
    catalogOnly?: true
    workspaceModel?: true
    llm?: QueryLabLlm
    revision: number
}

export type GraphBase = {
    expectedDraftHash: string | null
    expectedLiveUpdatedDate: string
}

export type EditorSnapshot = {
    flowData: string
    base: GraphBase
    editorRevision: number
}

export type SuggestionPurpose = 'question' | 'role'

export type SuggestionRequest = {
    nodeId: string
    credentialId: string
    specialistNodeId: string
    catalogId: string
    configRevision: number
    purpose: SuggestionPurpose
    question?: string
    canvas?: EditorSnapshot
}

export type SuggestionCitation = {
    relation: string
    columns: string[]
}

export type Suggestion = {
    relation: RelationRef
    rationale: string
    confidence: number
    citations: SuggestionCitation[]
}

export type SuggestionRejectionCode = 'unknown_relation' | 'unknown_column' | 'invalid_item'

export type SuggestionRejection = {
    code: SuggestionRejectionCode
    count: number
}

export type SuggestionResult = {
    suggestionId: string
    catalogId: string
    catalogFingerprint: string
    configRevision: number
    inputRevision: string
    suggestions: Suggestion[]
    rejected: SuggestionRejection[]
    starterQuestions: string[]
    model: { provider: string; model: string }
    usage: { inputTokens: number | null; outputTokens: number | null; estimatedInputTokens: number }
    catalogCoverage: { candidates: number; total: number; omitted: number }
    warnings: string[]
}

export type QueryLabFieldError = {
    path: string
    code: string
}

export type QueryLabFailure = {
    code: string
    message: string
    requestId: string
    retryable: boolean
    fields?: QueryLabFieldError[]
}

export type QueryLabErrorCode =
    | 'QL_BAD_REQUEST'
    | 'QL_FORBIDDEN'
    | 'QL_NOT_FOUND'
    | 'QL_DISABLED'
    | 'QL_CONFIG_CHANGED'
    | 'QL_GRAPH_CHANGED'
    | 'QL_CATALOG_STALE'
    | 'QL_CREDENTIAL_CHANGED'
    | 'QL_PAYLOAD_TOO_LARGE'
    | 'QL_CONFIG_INCOMPLETE'
    | 'QL_MODEL_UNSUPPORTED'
    | 'QL_MODEL_OUTPUT_INVALID'
    | 'QL_RATE_LIMIT'
    | 'QL_MODEL_UNAVAILABLE'
    | 'QL_BUSY'
    | 'QL_LIMITER_UNAVAILABLE'
    | 'QL_MODEL_TIMEOUT'

export class QueryLabError extends AppError {
    readonly code: QueryLabErrorCode
    readonly retryable: boolean
    readonly requestId: string
    readonly fields?: QueryLabFieldError[]

    constructor(
        statusCode: number,
        code: QueryLabErrorCode,
        message: string,
        options: {
            retryable?: boolean
            requestId?: string
            fields?: QueryLabFieldError[]
            retryAfterSeconds?: number
        } = {}
    ) {
        super(statusCode, message)
        this.code = code
        this.retryable = options.retryable ?? false
        this.requestId = options.requestId || crypto.randomUUID()
        if (options.fields && options.fields.length > 0) {
            this.fields = options.fields
        }
        if (typeof options.retryAfterSeconds === 'number' && Number.isFinite(options.retryAfterSeconds)) {
            this.retryAfterSeconds = Math.max(1, Math.ceil(options.retryAfterSeconds))
        }
    }

    toFailure(): QueryLabFailure {
        return {
            code: this.code,
            message: this.message,
            requestId: this.requestId,
            retryable: this.retryable,
            ...(this.fields ? { fields: this.fields } : {})
        }
    }
}

export const PROVIDER_RE = /^[\w-]{1,120}$/
export const MODEL_RE = /^[\w.:/-]{1,120}$/
export const MAX_EDITOR_FLOWDATA_BYTES = 2 * 1024 * 1024
export const MAX_QUESTION_CHARS = 2000

const FORBIDDEN_KEYS_LOWER = new Set([
    'apikey',
    'api_key',
    'password',
    'providerinputs',
    'endpoint',
    'baseurl',
    'base_url',
    'connectionstring',
    'connection_string',
    'plaindataobj',
    'encrypteddata',
    'secret',
    'clientsecret',
    'client_secret',
    'accesstoken',
    'access_token',
    'token',
    'filepath',
    'file_path',
    'dsn'
])

export function structurallyCompleteLlm(llm: unknown): llm is QueryLabLlm {
    if (!llm || typeof llm !== 'object' || Array.isArray(llm)) return false
    const record = llm as Record<string, unknown>
    const keys = Object.keys(record)
    if (keys.length !== 4) return false
    for (const k of keys) {
        if (k !== 'provider' && k !== 'model' && k !== 'credentialId' && k !== 'temperature') return false
    }
    if (typeof record.provider !== 'string' || !PROVIDER_RE.test(record.provider)) return false
    if (typeof record.model !== 'string' || !MODEL_RE.test(record.model) || record.model.includes('://')) return false
    if (typeof record.credentialId !== 'string' || !record.credentialId.trim() || record.credentialId.length > 160) return false
    if (
        typeof record.temperature !== 'number' ||
        !Number.isFinite(record.temperature) ||
        record.temperature < 0 ||
        record.temperature > 2
    ) {
        return false
    }
    return true
}

/**
 * Exact shared pure gating predicate (§3.2).
 */
export function queryLabVisible(flowType: unknown, settings: unknown): settings is QueryLabSettingsV1 & { llm: QueryLabLlm } {
    if (flowType !== 'HARNESS') return false
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false
    const s = settings as Record<string, unknown>
    if (s.version !== 1) return false
    if (s.enabled !== true) return false
    if (typeof s.revision !== 'number' || !Number.isInteger(s.revision) || s.revision < 1) return false
    return structurallyCompleteLlm(s.llm)
}

/**
 * Recursively scan an object/array for forbidden secret/config keys at any depth.
 * Returns fixed whitelisted field paths (never echoing offending values).
 */
export function findForbiddenKeys(value: unknown, prefix = '', depth = 0): QueryLabFieldError[] {
    if (depth > 16 || value === null || value === undefined || typeof value !== 'object') return []
    const found: QueryLabFieldError[] = []
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            found.push(...findForbiddenKeys(value[i], `${prefix}[${i}]`, depth + 1))
            if (found.length >= 10) break
        }
        return found
    }
    for (const key of Object.keys(value as Record<string, unknown>)) {
        const lower = key.toLowerCase()
        const path = prefix ? `${prefix}.${key}` : key
        if (FORBIDDEN_KEYS_LOWER.has(lower) || lower.endsWith('apikey') || lower.endsWith('_api_key') || lower.endsWith('secret')) {
            found.push({ path: sanitizeFieldPath(path), code: 'forbidden_key' })
        } else {
            found.push(...findForbiddenKeys((value as Record<string, unknown>)[key], path, depth + 1))
        }
        if (found.length >= 10) break
    }
    return found
}

const sanitizeFieldPath = (raw: string): string => {
    const clean = raw.replace(/[^A-Za-z0-9_.[\]]/g, '').slice(0, 80)
    return clean || 'body'
}

const SUGGESTION_REQUEST_KEYS = new Set([
    'nodeId',
    'credentialId',
    'specialistNodeId',
    'catalogId',
    'configRevision',
    'purpose',
    'question',
    'canvas'
])

const CANVAS_KEYS = new Set(['flowData', 'base', 'editorRevision'])
const GRAPH_BASE_KEYS = new Set(['expectedDraftHash', 'expectedLiveUpdatedDate'])

export const MAX_CATALOG_ID_BYTES = 4096

const isNonEmptyBoundedString = (v: unknown, maxLen: number): v is string =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= maxLen

export function validateSuggestionRequest(body: unknown, requestId?: string): SuggestionRequest {
    const reqId = requestId || crypto.randomUUID()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Request body must be a JSON object.', { requestId: reqId })
    }

    const forbidden = findForbiddenKeys(body)
    if (forbidden.length > 0) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Request contains forbidden fields.', {
            requestId: reqId,
            fields: forbidden
        })
    }

    const raw = body as Record<string, unknown>
    const unknownFields: QueryLabFieldError[] = []
    for (const key of Object.keys(raw)) {
        if (!SUGGESTION_REQUEST_KEYS.has(key)) {
            unknownFields.push({ path: sanitizeFieldPath(key), code: 'unknown_key' })
        }
    }
    if (unknownFields.length > 0) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Request contains unrecognized fields.', {
            requestId: reqId,
            fields: unknownFields
        })
    }

    const fieldErrors: QueryLabFieldError[] = []
    if (!isNonEmptyBoundedString(raw.nodeId, 160)) fieldErrors.push({ path: 'nodeId', code: 'invalid_value' })
    if (!isNonEmptyBoundedString(raw.credentialId, 160)) fieldErrors.push({ path: 'credentialId', code: 'invalid_value' })
    if (!isNonEmptyBoundedString(raw.specialistNodeId, 160)) fieldErrors.push({ path: 'specialistNodeId', code: 'invalid_value' })
    if (
        typeof raw.catalogId !== 'string' ||
        raw.catalogId.trim().length === 0 ||
        Buffer.byteLength(raw.catalogId, 'utf8') > MAX_CATALOG_ID_BYTES
    )
        fieldErrors.push({ path: 'catalogId', code: 'invalid_value' })
    if (typeof raw.configRevision !== 'number' || !Number.isInteger(raw.configRevision) || raw.configRevision < 1) {
        fieldErrors.push({ path: 'configRevision', code: 'invalid_value' })
    }
    if (raw.purpose !== 'question' && raw.purpose !== 'role') {
        fieldErrors.push({ path: 'purpose', code: 'invalid_value' })
    }

    if (raw.purpose === 'question') {
        if (typeof raw.question !== 'string' || raw.question.trim().length === 0 || raw.question.length > MAX_QUESTION_CHARS) {
            fieldErrors.push({ path: 'question', code: 'invalid_value' })
        }
    } else if (raw.purpose === 'role' && raw.question !== undefined) {
        fieldErrors.push({ path: 'question', code: 'unexpected_for_role' })
    }

    let canvas: EditorSnapshot | undefined
    if (raw.canvas !== undefined) {
        if (!raw.canvas || typeof raw.canvas !== 'object' || Array.isArray(raw.canvas)) {
            fieldErrors.push({ path: 'canvas', code: 'invalid_value' })
        } else {
            const c = raw.canvas as Record<string, unknown>
            for (const k of Object.keys(c)) {
                if (!CANVAS_KEYS.has(k)) {
                    fieldErrors.push({ path: `canvas.${sanitizeFieldPath(k)}`, code: 'unknown_key' })
                }
            }
            if (typeof c.flowData !== 'string') {
                fieldErrors.push({ path: 'canvas.flowData', code: 'invalid_value' })
            } else if (Buffer.byteLength(c.flowData, 'utf8') > MAX_EDITOR_FLOWDATA_BYTES) {
                throw new QueryLabError(413, 'QL_PAYLOAD_TOO_LARGE', 'Canvas snapshot exceeds the 2 MiB limit.', {
                    requestId: reqId,
                    fields: [{ path: 'canvas.flowData', code: 'too_large' }]
                })
            }
            if (typeof c.editorRevision !== 'number' || !Number.isInteger(c.editorRevision) || c.editorRevision < 0) {
                fieldErrors.push({ path: 'canvas.editorRevision', code: 'invalid_value' })
            }
            if (!c.base || typeof c.base !== 'object' || Array.isArray(c.base)) {
                fieldErrors.push({ path: 'canvas.base', code: 'invalid_value' })
            } else {
                const b = c.base as Record<string, unknown>
                for (const k of Object.keys(b)) {
                    if (!GRAPH_BASE_KEYS.has(k)) {
                        fieldErrors.push({ path: `canvas.base.${sanitizeFieldPath(k)}`, code: 'unknown_key' })
                    }
                }
                if (
                    b.expectedDraftHash !== null &&
                    (typeof b.expectedDraftHash !== 'string' || !b.expectedDraftHash.trim() || b.expectedDraftHash.length > 200)
                ) {
                    fieldErrors.push({ path: 'canvas.base.expectedDraftHash', code: 'invalid_value' })
                }
                if (!isNonEmptyBoundedString(b.expectedLiveUpdatedDate, 100)) {
                    fieldErrors.push({ path: 'canvas.base.expectedLiveUpdatedDate', code: 'invalid_value' })
                }
            }
            if (fieldErrors.length === 0) {
                const b = c.base as Record<string, unknown>
                canvas = {
                    flowData: c.flowData as string,
                    editorRevision: c.editorRevision as number,
                    base: {
                        expectedDraftHash: b.expectedDraftHash as string | null,
                        expectedLiveUpdatedDate: b.expectedLiveUpdatedDate as string
                    }
                }
            }
        }
    }

    if (fieldErrors.length > 0) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Invalid suggestion request.', {
            requestId: reqId,
            fields: fieldErrors
        })
    }

    return {
        nodeId: raw.nodeId as string,
        credentialId: raw.credentialId as string,
        specialistNodeId: raw.specialistNodeId as string,
        catalogId: raw.catalogId as string,
        configRevision: raw.configRevision as number,
        purpose: raw.purpose as SuggestionPurpose,
        ...(raw.purpose === 'question' ? { question: (raw.question as string).trim() } : {}),
        ...(canvas ? { canvas } : {})
    }
}

/**
 * Produce a fixed, secret-free summary for error logging.
 * Never includes raw error messages, stacks, causes, URLs, keys, or user text.
 */
export function safeLogSummary(
    error: unknown,
    fallbackRequestId?: string
): {
    code: string
    statusCode: number
    requestId: string
    retryable: boolean
} {
    if (error instanceof QueryLabError) {
        return {
            code: error.code,
            statusCode: error.statusCode,
            requestId: error.requestId,
            retryable: error.retryable
        }
    }
    return {
        code: 'QL_INTERNAL_ERROR',
        statusCode: 500,
        requestId: fallbackRequestId || crypto.randomUUID(),
        retryable: false
    }
}

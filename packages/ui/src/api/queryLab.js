import client from './client'

const FORBIDDEN_CONFIG_KEYS = new Set([
    'apiKey',
    'api_key',
    'password',
    'providerInputs',
    'endpoint',
    'baseURL',
    'baseUrl',
    'connectionString'
])

function assertNoForbiddenKeys(value, path = '') {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
        value.forEach((item, index) => assertNoForbiddenKeys(item, `${path}[${index}]`))
        return
    }
    for (const [key, nested] of Object.entries(value)) {
        if (FORBIDDEN_CONFIG_KEYS.has(key)) {
            throw new Error(`Forbidden Query Lab configuration property: ${path ? `${path}.` : ''}${key}`)
        }
        assertNoForbiddenKeys(nested, path ? `${path}.${key}` : key)
    }
}

export const normalizeQueryLabError = (error) => {
    const response = error?.response
    const status = typeof response?.status === 'number' ? response.status : null
    const data = response?.data && typeof response.data === 'object' ? response.data : null
    const headers = response?.headers || {}
    const retryAfterRaw = headers['retry-after'] ?? headers['Retry-After'] ?? null
    const retryAfterSeconds =
        retryAfterRaw !== null && retryAfterRaw !== undefined && Number.isFinite(Number(retryAfterRaw))
            ? Math.max(0, Number(retryAfterRaw))
            : null

    const code =
        typeof data?.code === 'string' && data.code.trim()
            ? data.code.trim()
            : status === 401
            ? 'QL_UNAUTHENTICATED'
            : status === 403
            ? 'QL_FORBIDDEN'
            : status === 404
            ? 'QL_NOT_FOUND'
            : status === 409
            ? 'QL_CONFLICT'
            : status === 422
            ? 'QL_VALIDATION_ERROR'
            : status === 429
            ? 'QL_RATE_LIMIT'
            : error?.code === 'ERR_CANCELED' || error?.name === 'AbortError' || error?.name === 'CanceledError'
            ? 'QL_CANCELLED'
            : 'QL_REQUEST_FAILED'

    const message =
        typeof data?.message === 'string' && data.message.trim()
            ? data.message.trim()
            : code === 'QL_CANCELLED'
            ? 'Request cancelled.'
            : status === 401
            ? 'Sign in again to use Query Lab.'
            : status === 403
            ? 'You do not have permission for this Query Lab action.'
            : 'Query Lab request failed. Retry in a moment.'

    const requestId = typeof data?.requestId === 'string' ? data.requestId : null
    const retryable =
        typeof data?.retryable === 'boolean' ? data.retryable : status === 429 || status === 502 || status === 503 || status === 504
    const fields = Array.isArray(data?.fields)
        ? data.fields
              .filter((f) => f && typeof f.path === 'string' && typeof f.code === 'string')
              .map((f) => ({ path: f.path, code: f.code }))
        : []

    return {
        status,
        code,
        message,
        requestId,
        retryable,
        retryAfterSeconds,
        fields
    }
}

const saveConfig = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.put(`/query-lab/${encodeURIComponent(chatflowId)}/config`, body, signal ? { signal } : undefined)
}

const testConfig = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.post(`/query-lab/${encodeURIComponent(chatflowId)}/config/test`, body, signal ? { signal } : undefined)
}

const fetchCatalog = (chatflowId, body, { signal } = {}) =>
    client.post(`/query-lab/${encodeURIComponent(chatflowId)}/catalog`, body, signal ? { signal } : undefined)

const fetchRelationDetail = (chatflowId, body, { signal } = {}) =>
    client.post(`/query-lab/${encodeURIComponent(chatflowId)}/catalog/relation`, body, signal ? { signal } : undefined)

const requestSuggestions = (chatflowId, body, { signal } = {}) =>
    client.post(`/query-lab/${encodeURIComponent(chatflowId)}/suggestions`, body, signal ? { signal } : undefined)

const previewSync = (chatflowId, body, { signal } = {}) =>
    client.post(`/query-lab/${encodeURIComponent(chatflowId)}/preview-sync`, body, signal ? { signal } : undefined)

const getFeatures = (chatflowId, { signal } = {}) =>
    client.get(`/query-lab/${encodeURIComponent(chatflowId)}/features`, signal ? { signal } : undefined)

const saveFeatures = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.put(`/query-lab/${encodeURIComponent(chatflowId)}/features`, body, signal ? { signal } : undefined)
}

const evaluate = (chatflowId, id, revision) => client.post(`/pinned-queries/${encodeURIComponent(chatflowId)}/evaluate`, { id, revision })

const getContract = (chatflowId, { signal } = {}) =>
    client.get(`/query-lab/${encodeURIComponent(chatflowId)}/contract`, signal ? { signal } : undefined)

const validateContract = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.post(`/query-lab/${encodeURIComponent(chatflowId)}/contract/validate`, body, signal ? { signal } : undefined)
}

const saveContractDraft = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.put(`/query-lab/${encodeURIComponent(chatflowId)}/contract/draft`, body, signal ? { signal } : undefined)
}

const proposeContract = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.post(`/query-lab/${encodeURIComponent(chatflowId)}/contract/propose`, body, signal ? { signal } : undefined)
}

const approveContract = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.post(`/query-lab/${encodeURIComponent(chatflowId)}/contract/approve`, body, signal ? { signal } : undefined)
}

const deactivateContract = (chatflowId, body, { signal } = {}) => {
    assertNoForbiddenKeys(body)
    return client.post(`/query-lab/${encodeURIComponent(chatflowId)}/contract/deactivate`, body, signal ? { signal } : undefined)
}

const modelPath = '/query-lab/workspace-model'
export default {
    workspaceModel: () => client.get(modelPath),
    workspaceModelStatus: () => client.get(modelPath + '/availability'),
    saveWorkspaceModel: (body) => client.put(modelPath, body),
    testWorkspaceModel: (body) => client.post(modelPath + '/test', body),
    saveConfig,
    testConfig,
    fetchCatalog,
    fetchRelationDetail,
    requestSuggestions,
    previewSync,
    getFeatures,
    saveFeatures,
    getContract,
    evaluate,
    validateContract,
    saveContractDraft,
    proposeContract,
    approveContract,
    deactivateContract,
    normalizeQueryLabError
}

import { setTimeout as delay } from 'node:timers/promises'

export class CliError extends Error {
    constructor(code, message, exit = 2, details = {}) {
        super(message)
        this.name = 'CliError'
        this.code = code
        this.exit = exit
        this.details = details
    }
}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const READ_DELAYS = [250, 500]
const MAX_RETRY_AFTER_MS = 30000
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504])

export function serverOrigin(server) {
    const invalid = new CliError(
        'invalid_server',
        'Use a bare HTTPS server URL without credentials, paths, query or fragment. HTTP is allowed only on loopback.'
    )
    // Check the supplied authority before URL normalizes dot segments, slashes and empty credentials.
    if (typeof server !== 'string' || !/^https?:\/\/[^\s/?#@\\%]+\/?$/i.test(server)) throw invalid
    let url
    try {
        url = new URL(server)
    } catch {
        throw invalid
    }
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
    if (url.protocol !== 'https:' && !loopback) throw invalid
    return url.origin
}

function route(path) {
    const invalid = new CliError('invalid_path', 'Expected a local API route.')
    if (typeof path !== 'string' || !path.startsWith('/')) throw invalid
    for (const part of path.slice(1).split('/')) {
        let decoded
        try {
            decoded = decodeURIComponent(part)
        } catch {
            throw invalid
        }
        if (!decoded || decoded === '.' || decoded === '..' || /[/\\?#%\p{Cc}]/u.test(decoded)) throw invalid
    }
    return '/api/v1' + path
}

function httpError(status, retryable) {
    const details = { status, retryable }
    if (status >= 300 && status < 400)
        return new CliError('redirect_refused', 'The server redirected the request. Use its final server URL.', 2, details)
    if (status === 401) return new CliError('authentication_failed', 'The server refused the API key.', 3, details)
    if (status === 403) return new CliError('permission_denied', 'The key does not have permission for this operation.', 3, details)
    if (status === 404) return new CliError('not_found', 'Resource unavailable or hidden by policy.', 4, details)
    if ([409, 412, 428].includes(status)) return new CliError('conflict', 'Check the current server state before trying again.', 5, details)
    if (status === 429) return new CliError('rate_limited', 'The server rate limit was reached. Try later.', 6, details)
    const recovery = !retryable && TRANSIENT.has(status) ? ' Check the operation status before trying again.' : ''
    return new CliError('http_error', 'The server returned HTTP ' + status + '.' + recovery, 2, details)
}

function retryDelay(value, fallback) {
    if (!value) return fallback
    const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
    return Number.isNaN(ms) ? fallback : Math.max(fallback, ms)
}

// Only documented machine codes can cross the project error boundary. Never
// relay server messages, tool output, query text or account data into an agent.
const projectHelp = new Map([
    ['project_name_taken', 'Choose an unused name for a new project. Confirm any earlier creation before submitting another request.'],
    [
        'project_request_conflict',
        'Check the original target and request. Recover only with the same kind, name, definition and request ID.'
    ],
    [
        'project_creation_policy',
        'Check the creator policy with the operator and use approved nodes, connections and sources from project catalog.'
    ],
    ['contract_scope_changed', 'Review specialist scope changes in Studio and export the contract again.'],
    ['contract_revision_changed', 'Export the current contract, review the differences and repeat contract-diff.'],
    ['invalid_binding', 'Choose an approved connection from project catalog for creation or project discover for edits.'],
    ['ambiguous_credential', 'Ask the owner to give the matching credentials unique names.'],
    ['missing_credential', 'Choose an approved named connection from project catalog for creation or project discover for edits.'],
    ['DASHFLOW_SOURCE_BINDING', 'Preserve the checked source and parameter scope. Review changes in Studio.'],
    ['DASHFLOW_INVALID_DESIGN', 'Check approved columns in project catalog for creation or project discover for edits.'],
    ['DASHFLOW_STALE_CHECK', 'Test the current saved dashboard before deployment.'],
    ['DASHFLOW_STALE_REVISION', 'Run project plan again to review the latest dashboard.'],
    ['DASHFLOW_CREATE_CONFLICT', 'Review the dashboard workspace and choose an unused title.'],
    ['DASHFLOW_STORE_REQUIRED', 'Dashboard projects require the application PostgreSQL store.'],
    ['DASHFLOW_NOT_FOUND', 'Dashboard not found.'],
    ['DASHFLOW_NOT_ARCHIVED', 'Archive this dashboard before deleting it.'],
    ['DASHFLOW_DELETE_STALE', 'Reload this dashboard before deleting it.'],
    ['DASHFLOW_ARCHIVE_STALE', 'Reload this dashboard before changing its archive state.']
])

function checkAbort(signal) {
    if (!signal?.aborted) return
    if (signal.reason instanceof CliError) throw signal.reason
    if (signal.reason === 'timeout' || signal.reason?.name === 'TimeoutError')
        throw new CliError('timeout', 'The request timed out. Remote work may still be running.')
    throw new CliError('interrupted', 'Interrupted. Remote work may still be running.', 130)
}

export function createRemote({ server, key, signal, fetch: fetchImpl = globalThis.fetch, sleep }) {
    const origin = serverOrigin(server)
    const pause = sleep ?? ((ms) => delay(ms, undefined, { signal }))

    async function request(path, { body, stream, auth = true, method } = {}) {
        const url = origin + route(path)
        const headers = { Accept: stream ? 'text/event-stream' : 'application/json' }
        if (auth) {
            if (!key) throw new CliError('missing_key', 'Set CUTTLELY_API_KEY to an approved access key.')
            if (typeof key !== 'string' || !/^[!-~]+$/.test(key))
                throw new CliError('invalid_key', 'Check CUTTLELY_API_KEY for invalid characters.')
            headers.Authorization = 'Bearer ' + key
        }
        const revoke = method === 'DELETE' && path === '/verify/apikey/cli-session' && body === undefined
        const remove = method === 'DELETE' && /^\/projects\/dashflow\/[a-f0-9-]{36}$/i.test(path) && body !== undefined
        const read = body === undefined && !revoke
        if (!revoke && !remove && method !== undefined && (read || method !== 'PUT'))
            throw new CliError('invalid_method', 'Expected a PUT with a JSON body.')
        const options = { method: read ? 'GET' : method ?? 'POST', headers, signal, redirect: 'manual' }
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json'
            try {
                options.body = JSON.stringify(body)
            } catch {
                throw new CliError('invalid_body', 'Expected a JSON request body.')
            }
            if (options.body === undefined) throw new CliError('invalid_body', 'Expected a JSON request body.')
        }
        for (let attempt = 0; ; attempt++) {
            checkAbort(signal)
            let response
            try {
                response = await fetchImpl(url, options)
            } catch {
                checkAbort(signal)
                if (!read || attempt >= READ_DELAYS.length) {
                    const message = read
                        ? 'Could not reach the server.'
                        : 'The request outcome is unknown. Check the server before trying again.'
                    throw new CliError('transport_error', message, 2, { retryable: read })
                }
            }
            checkAbort(signal)
            if (response?.ok) return response
            let ms = READ_DELAYS[attempt]
            if (response) {
                if (path.startsWith('/projects/') && [400, 403, 404, 409, 422].includes(response.status)) {
                    const failure = httpError(response.status, false)
                    const code = (await json(response).catch(() => null))?.code
                    checkAbort(signal)
                    if (projectHelp.has(code)) throw new CliError(code, projectHelp.get(code), failure.exit, failure.details)
                    throw failure
                }
                response.body?.cancel().catch(() => {})
                const retryable = read && TRANSIENT.has(response.status)
                if (!retryable || attempt >= READ_DELAYS.length) throw httpError(response.status, retryable)
                ms = retryDelay(response.headers.get('retry-after'), ms)
                // Never retry sooner than the server permits or sleep indefinitely.
                if (ms > MAX_RETRY_AFTER_MS) throw httpError(response.status, true)
            }
            try {
                await pause(ms)
            } catch {
                checkAbort(signal)
                throw new CliError('transport_error', 'Could not wait for the next read attempt.')
            }
        }
    }

    // Count actual decoded body bytes too. Content-Length may be absent or refer to compressed data.
    async function text(response) {
        checkAbort(signal)
        const tooLarge = new CliError('response_too_large', 'The server response exceeds 8 MiB.', 2, {
            status: response.status,
            retryable: false
        })
        if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
            response.body?.cancel().catch(() => {})
            throw tooLarge
        }
        if (!response.body) return ''
        const reader = response.body.getReader()
        const cancel = () => reader.cancel().catch(() => {})
        signal?.addEventListener('abort', cancel, { once: true })
        try {
            const decoder = new TextDecoder('utf-8', { fatal: true })
            let size = 0
            let result = ''
            for (;;) {
                const { done, value } = await reader.read()
                checkAbort(signal)
                if (done) return result + decoder.decode()
                size += value.byteLength
                if (size > MAX_RESPONSE_BYTES) throw tooLarge
                result += decoder.decode(value, { stream: true })
            }
        } catch (error) {
            cancel()
            checkAbort(signal)
            if (error === tooLarge) throw tooLarge
            throw new CliError('invalid_response', 'Could not read the server response.', 2, { status: response.status, retryable: false })
        } finally {
            signal?.removeEventListener('abort', cancel)
            reader.releaseLock()
        }
    }

    async function json(response) {
        const body = await text(response)
        try {
            return JSON.parse(body)
        } catch {
            throw new CliError('invalid_response', 'The server did not return valid JSON.', 2, {
                status: response.status,
                retryable: false
            })
        }
    }

    return { request, json, text, origin }
}

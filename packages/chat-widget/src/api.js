// Talks to the Cuttlely server's public chat endpoints. See README "Server API used".

import { trimTrailingSlashes } from './markdown.js'
import { createEventParser } from './sse.js'

export const UNLOCK_HEADER = 'x-cuttlely-chat-unlock'

export class ChatApiError extends Error {
    constructor(status, message, code, extra = {}) {
        super(message || `Request failed (${status})`)
        this.status = status
        this.code = code || ''
        this.passwordRequired = Boolean(extra.passwordRequired)
        this.title = typeof extra.title === 'string' ? extra.title : ''
    }
}

export function isLockedError(error) {
    return Boolean(error && error.status === 401 && error.passwordRequired === true)
}

async function readError(res) {
    let message = ''
    let code = ''
    let passwordRequired = false
    let title = ''
    try {
        const body = await res.text()
        try {
            const json = JSON.parse(body)
            message = typeof json?.message === 'string' ? json.message : typeof json?.error === 'string' ? json.error : ''
            code = typeof json?.code === 'string' ? json.code : ''
            passwordRequired = json?.passwordRequired === true
            title = typeof json?.title === 'string' ? json.title : ''
        } catch {
            message = body
        }
    } catch {
        // ignore
    }
    return new ChatApiError(res.status, String(message || '').slice(0, 300), code, { passwordRequired, title })
}

export function createClient({ apiHost, flowId, fetchImpl, getUnlockToken }) {
    const host = trimTrailingSlashes(apiHost || '')
    const id = encodeURIComponent(flowId)
    const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args))

    const unlockHeaders = () => {
        const token = typeof getUnlockToken === 'function' ? getUnlockToken() : ''
        return token ? { [UNLOCK_HEADER]: token } : {}
    }

    const resolveOrigin = () => {
        try {
            const fallback = typeof globalThis.location?.href === 'string' ? globalThis.location.href : 'http://localhost'
            return new URL(host || fallback, fallback).origin
        } catch {
            return ''
        }
    }

    const isFlowFileUrl = (rawUrl) => {
        if (typeof rawUrl !== 'string' || !rawUrl) return false
        try {
            const fallback = typeof globalThis.location?.href === 'string' ? globalThis.location.href : 'http://localhost'
            const base = host || fallback
            const parsed = new URL(rawUrl, base)
            const expectedOrigin = resolveOrigin()
            if (!expectedOrigin || parsed.origin !== expectedOrigin) return false
            const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '')
            if (pathname !== '/api/v1/get-upload-file') return false
            return parsed.searchParams.get('chatflowId') === flowId
        } catch {
            return false
        }
    }

    return {
        host,
        isFlowFileUrl,

        async unlock(password) {
            const res = await doFetch(`${host}/api/v1/public-chatflows/${id}/unlock`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ password })
            })
            if (!res.ok) throw await readError(res)
            const body = await res.text()
            try {
                return JSON.parse(body)
            } catch {
                return { unlocked: true }
            }
        },

        async loadConfig() {
            const res = await doFetch(`${host}/api/v1/public-chatbotConfig/${id}`, {
                headers: { Accept: 'application/json', ...unlockHeaders() }
            })
            if (!res.ok) throw await readError(res)
            const body = await res.text()
            try {
                return JSON.parse(body)
            } catch {
                return {}
            }
        },

        /**
         * Sends one turn. Streams when the flow can stream; otherwise the server answers with JSON.
         * handlers: onEvent({ event, data, ... }) for each stream event, onJson(body) for a JSON answer.
         */
        async send(body, handlers = {}, signal) {
            const files = Array.isArray(body.files) ? body.files : []
            const payload = { ...body, streaming: true }
            delete payload.files
            let init
            if (files.length) {
                const form = new FormData()
                for (const [key, value] of Object.entries(payload)) {
                    if (value === undefined || value === null) continue
                    form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
                }
                for (const file of files) form.append('files', file, file.name)
                init = {
                    method: 'POST',
                    body: form,
                    signal,
                    headers: { Accept: 'text/event-stream, application/json', ...unlockHeaders() }
                }
            } else {
                init = {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    signal,
                    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json', ...unlockHeaders() }
                }
            }
            const res = await doFetch(`${host}/api/v1/prediction/${id}`, init)
            if (!res.ok) throw await readError(res)
            const type = res.headers.get('content-type') || ''
            if (type.includes('text/event-stream') && res.body && typeof res.body.getReader === 'function') {
                const parser = createEventParser((evt) => handlers.onEvent?.(evt))
                const reader = res.body.getReader()
                const decoder = new TextDecoder()
                for (;;) {
                    const { value, done } = await reader.read()
                    if (done) break
                    parser.push(decoder.decode(value, { stream: true }))
                }
                parser.push(decoder.decode())
                parser.end()
                return
            }
            const text = await res.text()
            let json
            try {
                json = JSON.parse(text)
            } catch {
                json = { text }
            }
            handlers.onJson?.(json)
        },

        async feedback({ messageId, chatId, rating }) {
            const res = await doFetch(`${host}/api/v1/feedback/${id}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...unlockHeaders() },
                body: JSON.stringify({ chatflowid: flowId, chatId, messageId, rating })
            })
            if (!res.ok) throw await readError(res)
        },

        /** URL of a file the run saved for this chat (charts and other image artifacts). */
        fileUrl(chatId, name) {
            const fileName = String(name || '').replace(/^FILE-STORAGE::/, '')
            const params = new URLSearchParams({ chatflowId: flowId, chatId: chatId || '', fileName })
            return `${host}/api/v1/get-upload-file?${params.toString()}`
        },

        /** Reads a session or password-protected file with tokens in headers, for pages where cookies are not sent. */
        async fileBlob(url, sessionToken) {
            const headers = {
                ...(sessionToken ? { 'x-cuttlely-session-token': sessionToken } : {}),
                ...(isFlowFileUrl(url) ? unlockHeaders() : {})
            }
            let res = await doFetch(url, { headers })
            // A public chat token belongs to the public caller. On a signed-in, same-origin page the browser also
            // sends the user's cookie, which selects a different caller and makes this valid token return 403.
            // Retry just that conflict without the cookie; private workspace sessions keep the first response.
            if (res.status === 403 && sessionToken) res = await doFetch(url, { headers, credentials: 'omit' })
            if (!res.ok) throw await readError(res)
            return res.blob()
        }
    }
}

/** What to tell a visitor for a failed request. */
export function describeError(error, custom) {
    const status = error?.status
    const busyMessage = 'A reply is still in progress in this chat. Try again in a moment.'
    if ((status === 409 || error?.code === 'busy') && (error?.code === 'busy' || String(error?.message || '').endsWith(busyMessage)))
        return { kind: 'notice', message: busyMessage }
    if (status === 401) return { kind: 'private', message: 'This chat is private or needs a key.' }
    if (status === 403) return { kind: 'origin', message: 'This chat is not available on this site.' }
    if (status === 404) return { kind: 'missing', message: 'This chat could not be found.' }
    if (status === 429) return { kind: 'busy', message: 'Too many messages. Wait a moment and try again.' }
    if (error?.name === 'TypeError' || status === 0)
        return { kind: 'offline', message: 'Could not reach the chat. Check your connection and try again.' }
    return { kind: 'error', message: custom || 'Something went wrong. Try again.' }
}

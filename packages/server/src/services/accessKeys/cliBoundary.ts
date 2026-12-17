import type { RequestHandler } from 'express'

// A personal session may inspect approved projects and optionally edit their drafts.
// The regular project guard still checks the scope, current owner, grants and dependencies.
export function cliSessionPath(method: string, path: string): boolean {
    if (path === '/api/v1/verify/apikey/cli-session') return method === 'GET' || method === 'DELETE'
    const match = /^\/api\/v1\/projects\/(?:chatflow|harness|dashflow)\/[0-9a-f-]{36}\/(state|discovery|plan|draft)$/.exec(path)
    if (!match) return false
    return method === (match[1] === 'draft' ? 'PUT' : match[1] === 'plan' ? 'POST' : 'GET')
}

// Require the session installed by apiV1Auth, not just an API-key-shaped req.user.
export const cliBrowserOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    const site = req.get('sec-fetch-site')
    const browser = (req as typeof req & { cuttlelyIdentity?: boolean }).cuttlelyIdentity
    if (
        !browser ||
        !req.user?.id ||
        !req.user.activeWorkspaceId ||
        req.headers.authorization ||
        req.get('x-request-from') !== 'internal' ||
        (site && site !== 'same-origin')
    ) {
        res.status(403).json({ code: 'CLI_BROWSER_REQUIRED', message: 'Sign in to Studio to approve a terminal.' })
        return
    }
    if (req.method === 'POST') {
        const host = req.get('host')
        const origin = req.get('origin')
        const local = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host || '')
        if (!host || !req.is('application/json') || (origin !== 'https://' + host && !(local && origin === 'http://' + host))) {
            res.status(403).json({ code: 'CLI_ORIGIN_REQUIRED', message: 'Open the approval page on the same server as Studio.' })
            return
        }
    }
    next()
}

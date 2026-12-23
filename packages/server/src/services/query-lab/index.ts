import type { RequestHandler } from 'express'

// Avoid loading the application through the contract repositories during route registration.
let limiter: Promise<RequestHandler> | undefined
export const limitEvaluations: RequestHandler = (req, res, next) => {
    limiter ??= import('./rateLimit').then((module) => module.queryLabRateLimit('ql_conf', 10))
    return limiter.then((handler) => handler(req, res, next)).catch(next)
}

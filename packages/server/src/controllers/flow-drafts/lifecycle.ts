import type { Request, RequestHandler } from 'express'

const handle =
    (operation: (req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res, next) => {
        res.set('Cache-Control', 'no-store')
        try {
            res.json(await operation(req))
        } catch (error) {
            next(error)
        }
    }

// The lifecycle services depend on the running Express application. Resolve them
// only after the router has been mounted, never during router construction.
export const createTarget: RequestHandler = handle(async (req) => (await import('../../services/flow-drafts/create')).createPortable(req))
export const releaseTarget: RequestHandler = handle(async (req) =>
    (await import('../../services/flow-drafts/publish')).publishPortable(req)
)

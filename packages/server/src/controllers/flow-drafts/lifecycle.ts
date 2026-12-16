import type { Request, RequestHandler } from 'express'
import { createPortable } from '../../services/flow-drafts/create'
import { publishPortable } from '../../services/flow-drafts/publish'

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

export const createTarget: RequestHandler = handle(createPortable)
export const releaseTarget: RequestHandler = handle(publishPortable)

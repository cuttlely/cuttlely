import { NextFunction, Request, Response } from 'express'
import {
    suggestPinnedTypes,
    testPinnedQuery,
    testDatasetPin,
    pinnedSourceVerifier,
    PinnedRequestError
} from '../../services/pinned-queries'
import { cancelBulkPinnedTest, getBulkPinnedTestStatus, planBulkPinnedTests, startBulkPinnedTest } from '../../services/pinned-queries/bulk'

const suggest = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await suggestPinnedTypes(req))
    } catch (error) {
        next(error)
    }
}

const test = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await testPinnedQuery(req))
    } catch (error) {
        next(error)
    }
}

const planBulk = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await planBulkPinnedTests(req))
    } catch (error) {
        next(error)
    }
}

const startBulk = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await startBulkPinnedTest(req))
    } catch (error) {
        next(error)
    }
}

const bulkStatus = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await getBulkPinnedTestStatus(req))
    } catch (error) {
        next(error)
    }
}

const cancelBulk = async (req: Request, res: Response, next: NextFunction) => {
    try {
        return res.json(await cancelBulkPinnedTest(req))
    } catch (error) {
        next(error)
    }
}

const evaluate = async (req: Request, res: Response, next: NextFunction) => {
    try {
        res.set('Cache-Control', 'no-store')
        const { evaluateContractPin } = await import('../../services/query-lab/contracts')
        const workspaceId = String(req.user?.activeWorkspaceId || '')
        const actor = {
            workspaceId,
            userId: String(req.user?.id || ''),
            interactive: Boolean(workspaceId && req.user?.id && !req.user?.apiKeyId)
        }
        const comparison = await evaluateContractPin(
            req.params.chatflowId,
            workspaceId,
            req.body,
            actor,
            async (target, entry, sampleValues) => {
                const { data } = target.node
                const verify = await pinnedSourceVerifier(workspaceId).catch(() => null)
                if (
                    !verify ||
                    entry.needsRetest ||
                    entry.columnsChanged ||
                    entry.importedVerification === 'untrusted' ||
                    !verify(entry, data.inputs, data.credential)
                )
                    throw new PinnedRequestError(422, 'Re-test this saved query before evaluating it.')
                const { verifiedHere: _verified, importedVerification: _imported, ...clean } = entry
                try {
                    return await testDatasetPin(target, { entry: clean, sampleValues }, req.user)
                } catch {
                    throw new PinnedRequestError(
                        422,
                        'The saved query could not be evaluated. Check its inputs and scope, then re-test it.'
                    )
                }
            }
        )
        return res.json(comparison)
    } catch (error) {
        next(error)
    }
}

export default {
    evaluate,
    suggest,
    test,
    planBulk,
    startBulk,
    bulkStatus,
    cancelBulk
}

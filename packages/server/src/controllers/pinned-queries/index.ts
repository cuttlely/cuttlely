import { NextFunction, Request, Response } from 'express'
import { suggestPinnedTypes, testPinnedQuery } from '../../services/pinned-queries'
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

export default {
    suggest,
    test,
    planBulk,
    startBulk,
    bulkStatus,
    cancelBulk
}

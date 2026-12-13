import express, { type Request } from 'express'
import { availableParallelism } from 'node:os'
import { getStorageType, getVersion } from '@cuttlely/components'
import { composePing } from '../../controllers/ping'
import { AppError } from '../../errors/appError'
import { requireInstanceOperator } from '../../identity/instanceOperator'
import { requireOwner } from '../../identity/rbac'
import { questionOptions } from '../../services/server-metrics/questionInsights'
import { accessKeyReport, flowCatalog, questionPage, workspaceReport } from '../../services/server-metrics/report'
import { usageRange, utcDay } from '../../services/usage'
import { isDraining, runsInProgress } from '../../settings/runs'
import { getDatabaseHealth } from '../../startup/databaseHealth'
import { storageCoordinatorFailure } from '../../utils/appStoreSource'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'

const router = express.Router()
router.use(requireOwner(), requireInstanceOperator())

function filter(value: unknown, max: number) {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || value.length > max) throw new AppError(400, 'Invalid metrics filter.')
    return value.trim() || undefined
}

function option(value: unknown, allowed: readonly string[]) {
    const resolved = filter(value, 50)
    if (resolved && !allowed.includes(resolved)) throw new AppError(400, 'Invalid question filter.')
    return resolved
}

function workspace(req: Request) {
    const workspaceId = req.user?.activeWorkspaceId
    if (!workspaceId) throw new AppError(403, 'An active workspace is required.')
    return workspaceId
}

function scope(req: Request) {
    const parsed = usageRange(req.query)
    if (!parsed.ok) throw new AppError(400, parsed.message)
    const userId = req.user?.id
    if (!userId) throw new AppError(403, 'A signed-in operator is required.')
    return { workspaceId: workspace(req), userId, range: parsed.range, flowId: filter(req.query.flowId, 64) }
}

router.get('/catalog', async (req, res, next) => {
    try {
        res.json(await flowCatalog(getRunningExpressApp().AppDataSource, workspace(req)))
    } catch (error) {
        next(error)
    }
})

router.get('/workspace', async (req, res, next) => {
    try {
        const query = scope(req)
        const model = filter(req.query.model, 255)
        return res.json(await workspaceReport(getRunningExpressApp().AppDataSource, query, model))
    } catch (error) {
        next(error)
    }
})

router.get('/questions', async (req, res, next) => {
    try {
        const query = {
            ...scope(req),
            channel: option(req.query.channel, questionOptions.channels),
            theme: option(req.query.theme, questionOptions.themes),
            intent: option(req.query.intent, questionOptions.intents)
        }
        return res.json(await questionPage(getRunningExpressApp().AppDataSource, query, req.query.cursor))
    } catch (error) {
        next(error)
    }
})

router.get('/keys', async (req, res, next) => {
    try {
        const app = getRunningExpressApp()
        const [report, activity] = await Promise.all([
            accessKeyReport(app.AppDataSource, workspace(req), utcDay()),
            app.serverTraffic.keyActivity()
        ])
        res.json({
            ...report,
            history: activity.history,
            keys: report.keys.map((key) => {
                const observed = activity.keys.get(key.id)
                return {
                    ...key,
                    observedRequests: observed?.requests ?? 0,
                    observedFailures: observed?.failures ?? 0,
                    lastSeenAt: observed ? new Date(observed.lastSeenAt).toISOString() : null
                }
            })
        })
    } catch (error) {
        next(error)
    }
})

router.get('/installation', async (req, res, next) => {
    try {
        const hours = filter(req.query.hours, 3) ?? '24'
        if (!['6', '24', '72', '168', '336', '720'].includes(hours)) throw new AppError(400, 'hours must be 6, 24, 72, 168, 336, or 720.')
        const app = getRunningExpressApp()
        const health = composePing(process.env.CUTTLELY_DATA_DIR, false)
        const db = await getDatabaseHealth()?.check()
        const { version } = await getVersion()
        const traffic = await app.serverTraffic.snapshot(Number(hours))
        const region = [process.env.CUTTLELY_SERVER_REGION, process.env.RENDER_REGION].find(
            (value) => value && /^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(value)
        )
        res.json({
            traffic,
            infrastructure: {
                version,
                deploymentRegion: region ?? null,
                readiness: health.code === 200 && db?.ok && !storageCoordinatorFailure() && !isDraining() ? 'Ready' : 'Unavailable',
                runtime: health.header,
                analyst: health.analyst,
                database: { type: app.AppDataSource.options.type, health: db ? (db.ok ? 'Up' : 'Down') : 'Unknown' },
                storage: getStorageType(),
                activeRuns: runsInProgress(),
                logicalCpus: availableParallelism(),
                uptimeSeconds: Math.floor(process.uptime()),
                flowExecutionMode: process.env.MODE === 'queue' ? 'Queue' : 'Main process',
                harnessQueueMode:
                    process.env.CUTTLELY_HARNESS_QUEUE?.toLowerCase() === 'external'
                        ? 'External'
                        : process.env.CUTTLELY_HARNESS_QUEUE?.toLowerCase() === 'off'
                        ? 'Off'
                        : 'Inline'
            }
        })
    } catch (error) {
        next(error)
    }
})

export default router
